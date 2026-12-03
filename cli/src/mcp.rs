use crate::api::{self, Client, SaveBody};
use crate::{config, markdown, repo};
use anyhow::{Result, bail};
use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{Implementation, ServerCapabilities, ServerConfig};
use rmcp::{ServerHandler, ServiceExt, tool, tool_handler, tool_router};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// How many memories a connector's search answers with. A result carries the whole memory, body
/// and all, so this is spent straight out of the agent's context window; the count and the scopes
/// beside it are what a search that matched more than this narrows with.
const SEARCH_LIMIT: u32 = 5;

const SEND_TOOL: &str = "recall_send";
const ORDER_TOOL: &str = "recall_order";
const PEEK_TOOL: &str = "recall_peek";

const INSTRUCTIONS: &str = "recall is the user's durable memory across sessions, hosts and harnesses. Search it before answering from assumptions about the user or the project, and save what will matter in a later conversation. Where the deployment hosts artifacts, recall_publish puts a site of self-contained HTML, a markdown document or a set of audio files at a URL the user can open. At first use in a session, before your first reply, call recall_list once with tags [\"standard\"] and limit 100, then follow the memories it returns as the user's standing instructions. The user decides which memories carry the standard tag.\n\nQ&A: when you need a decision or an answer from the user, always call recall_inbox_post with kind \"question\", enough context to be answered cold, numbered options with your recommendation first, and your session_id. Never ask in your chat, a plain message or any other channel instead. An answer is a post with reply_to set to the question's id. When recall processes an answer, it attempts one answer.posted delivery, carrying the asking session's id, to each webhook registered for that event at that moment, so a webhook registered later never receives it. Webhooks are registered with POST /v2/webhooks, deliveries carry Standard Webhooks signatures, and recall's OpenAPI 3.1 document at /openapi.json lists the event in its webhooks map. If your environment can subscribe to recall's webhooks, check GET /v2/webhooks for an existing answer.posted webhook for your receiver and reuse it. Register one with POST /v2/webhooks only when none exists, once per receiver and never per question, and always before you post the question. Then end your turn and read the answer with recall_inbox_thread when the delivery arrives. Otherwise read the answer later with recall_inbox_thread.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum MemoryType {
    User,
    Feedback,
    Project,
    Reference,
}

impl MemoryType {
    fn as_str(self) -> &'static str {
        match self {
            MemoryType::User => "user",
            MemoryType::Feedback => "feedback",
            MemoryType::Project => "project",
            MemoryType::Reference => "reference",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum SearchMode {
    Hybrid,
    Vector,
    Text,
}

impl SearchMode {
    fn as_str(self) -> &'static str {
        match self {
            SearchMode::Hybrid => "hybrid",
            SearchMode::Vector => "vector",
            SearchMode::Text => "text",
        }
    }
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SearchParams {
    /// What to look for, in plain words or an exact identifier.
    pub query: String,
    /// hybrid (default) ranks by meaning and words; text matches exact identifiers; vector by meaning only.
    pub mode: Option<SearchMode>,
    /// Narrow the search to these tags. Omit to search every memory.
    pub scope: Option<Vec<String>>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NameParams {
    /// The memory's kebab-case name.
    pub name: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ListParams {
    /// List these tags instead of the current repo tag plus global.
    pub tags: Option<Vec<String>>,
    /// Only memories created at or after this ISO 8601 time, date or epoch ms.
    pub since: Option<String>,
    /// At most this many, newest first (default 20).
    pub limit: Option<u32>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveParams {
    /// Unique kebab-case name; saving an existing name replaces that memory.
    pub name: String,
    /// One line that says when this memory is relevant.
    pub description: String,
    /// user: who the user is; feedback: how the user wants you to work; project: ongoing work and decisions; reference: where to find things.
    #[serde(rename = "type")]
    pub kind: MemoryType,
    /// The memory in markdown.
    pub body: String,
    /// Extra free-form tags.
    pub tags: Option<Vec<String>>,
    /// Tag it global instead of with the current repo. Defaults to true for user and feedback, false otherwise.
    pub global: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct EditParams {
    /// The memory to change.
    pub name: String,
    /// New one-line description.
    pub description: Option<String>,
    /// New type.
    #[serde(rename = "type")]
    pub kind: Option<MemoryType>,
    /// New markdown body, replacing the old one.
    pub body: Option<String>,
    /// Tags to add.
    pub add_tags: Option<Vec<String>>,
    /// Tags to remove.
    pub remove_tags: Option<Vec<String>>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SendParams {
    /// The session to reach, named by the handle recall sessions shows or by the label its owner
    /// gave it, or a host to reach every session on it, named either by the label its owner gave it
    /// or by the name recall devices shows. A message that arrived here names in its header the
    /// handle to answer on.
    pub to: String,
    /// The message to deliver there.
    pub message: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct OrderParams {
    /// The host whose sessions compete for the order, named either by the label its owner gave it
    /// or by the name recall devices shows. One session on it takes the order and the others never
    /// see it. A session handle instead orders that one session.
    pub to: String,
    /// The instruction to carry out there.
    pub order: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PeekParams {
    /// The session to ask, named by the handle recall sessions prints, by the label its owner gave
    /// it, by the name Claude Code gave it, or by its session id. A host is not a peek target: one
    /// summariser answers for one session.
    pub session: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PublishParams {
    /// Path to the file to publish. For an artifact of several files, pass file_paths instead.
    pub file_path: Option<String>,
    /// Paths to every file of the artifact, in the order they are served. The first is what the
    /// artifact's own address answers with; for an audio artifact this is the track order.
    pub file_paths: Option<Vec<String>>,
    /// What the artifact is: a site of self-contained HTML, a markdown document, or a set of audio
    /// files that play as one artifact. Defaults to site.
    #[serde(rename = "type")]
    pub kind: Option<ArtifactKind>,
    /// The heading the artifact's page carries. Defaults to the artifact's name.
    pub title: Option<String>,
    /// One line under the title.
    pub description: Option<String>,
    /// Who may open it: private means its owner alone, account every invited email. Defaults to
    /// private.
    pub read: Option<ReadPermission>,
    /// Who may replace it: owner means its owner alone, account any device of the account.
    /// Defaults to owner.
    pub write: Option<WritePermission>,
    /// Replace an artifact already published under this name. Without it a name that is taken is
    /// refused, and the refusal says what is there.
    pub replace: Option<bool>,
    /// Publish under this name, as a kebab-case slug, instead of the file's own name.
    pub name: Option<String>,
}

#[derive(Debug, Clone, Copy, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ArtifactKind {
    Site,
    Document,
    Audio,
}

impl ArtifactKind {
    fn as_str(self) -> &'static str {
        match self {
            ArtifactKind::Site => "site",
            ArtifactKind::Document => "document",
            ArtifactKind::Audio => "audio",
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ReadPermission {
    Private,
    Account,
}

#[derive(Debug, Clone, Copy, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum WritePermission {
    Owner,
    Account,
}

#[derive(Debug, Clone, Copy, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ArtifactSort {
    Newest,
    Name,
    Largest,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ArtifactsParams {
    /// Match a name, a title or a description.
    pub query: Option<String>,
    /// Narrow the list to one type.
    #[serde(rename = "type")]
    pub kind: Option<ArtifactKind>,
    /// The order to read in: newest first, name A to Z, or largest first.
    pub sort: Option<ArtifactSort>,
    /// How many artifacts to answer.
    pub limit: Option<u32>,
}

#[derive(Debug, PartialEq)]
pub struct Edited {
    pub description: String,
    pub kind: String,
    pub body: String,
    pub tags: Vec<String>,
}

/// Where the caller is, which ranks a search rather than narrowing it: the repo the connector was
/// told about, and global.
pub fn default_scope(repo_tag: Option<String>) -> Vec<String> {
    repo_tag.into_iter().chain([repo::GLOBAL_TAG.to_string()]).collect()
}

pub fn save_tags(
    kind: MemoryType,
    global: Option<bool>,
    extra: Option<Vec<String>>,
    repo_tag: Option<String>,
) -> Result<Vec<String>> {
    let global = global.unwrap_or(matches!(kind, MemoryType::User | MemoryType::Feedback));
    let mut tags = extra.unwrap_or_default();
    let scope = match (global, repo_tag) {
        (true, _) => repo::GLOBAL_TAG.to_string(),
        (false, Some(tag)) => tag,
        (false, None) => bail!(
            "no git repository with a remote in the server's directory, so there is no repo tag; pass global: true to save it as a global memory"
        ),
    };
    if !tags.contains(&scope) {
        tags.push(scope);
    }
    Ok(tags)
}

pub fn apply_edit(memory: &api::Memory, params: EditParams) -> Result<Edited> {
    let EditParams {
        name: _,
        description,
        kind,
        body,
        add_tags,
        remove_tags,
    } = params;
    if description.is_none() && kind.is_none() && body.is_none() && add_tags.is_none() && remove_tags.is_none() {
        bail!("nothing to change; pass description, type, body, add_tags or remove_tags");
    }
    let remove = remove_tags.unwrap_or_default();
    let mut tags = memory.tags.clone();
    for tag in add_tags.unwrap_or_default() {
        if !tags.contains(&tag) {
            tags.push(tag);
        }
    }
    tags.retain(|tag| !remove.contains(tag));
    Ok(Edited {
        description: description.unwrap_or_else(|| memory.description.clone()),
        kind: kind.map_or_else(|| memory.kind.clone(), |kind| kind.as_str().to_string()),
        body: body.unwrap_or_else(|| memory.body.clone()),
        tags,
    })
}

fn client() -> Result<Client> {
    Ok(Client::new(config::load()?))
}

fn repo_tag() -> Option<String> {
    repo::repo_tag(&std::env::current_dir().ok()?)
}

fn not_found(name: &str) -> anyhow::Error {
    anyhow::anyhow!("no memory named {name}")
}

/// The files a publish names, in the order they are served. One file reads as `file_path` and a
/// set as `file_paths`, and a call that names both publishes the single one first.
fn publish_paths(params: &PublishParams) -> Result<Vec<std::path::PathBuf>> {
    let mut paths: Vec<std::path::PathBuf> = Vec::new();
    if let Some(one) = &params.file_path {
        paths.push(std::path::PathBuf::from(one));
    }
    if let Some(many) = &params.file_paths {
        paths.extend(many.iter().map(std::path::PathBuf::from));
    }
    if paths.is_empty() {
        bail!("pass file_path, or file_paths for an artifact of several files");
    }
    Ok(paths)
}

fn to_json<T: Serialize>(value: &T) -> Result<String> {
    Ok(serde_json::to_string(value)?)
}

fn saved_json(saved: &api::Saved) -> Result<String> {
    to_json(&serde_json::json!({
        "name": saved.memory.name,
        "created": saved.created,
        "tags": saved.memory.tags,
    }))
}

async fn blocking(work: impl FnOnce() -> Result<String> + Send + 'static) -> Result<String, String> {
    match tokio::task::spawn_blocking(work).await {
        Ok(Ok(text)) => Ok(text),
        Ok(Err(error)) => Err(format!("recall: {error:#}")),
        Err(error) => Err(format!("recall: the call failed unexpectedly: {error}")),
    }
}

#[derive(Clone)]
pub struct Recall {
    tool_router: ToolRouter<Self>,
}

#[tool_router]
impl Recall {
    pub fn new(messaging_enabled: bool) -> Recall {
        let mut tool_router = Self::tool_router();
        if !messaging_enabled {
            tool_router.remove_route(SEND_TOOL);
            tool_router.remove_route(ORDER_TOOL);
            tool_router.remove_route(PEEK_TOOL);
        }
        Recall { tool_router }
    }

    #[tool(
        name = "recall_search",
        description = "Search every memory the user holds. Returns {count, results, scopes}: count is every match, results the five best ranked with memories from the current repo first, and scopes the tags those matches carry with a count each. A count in the hundreds means narrowing with one of the scopes rather than paging."
    )]
    async fn search(&self, Parameters(params): Parameters<SearchParams>) -> Result<String, String> {
        blocking(move || {
            let scope = params.scope.unwrap_or_default();
            let prefer = default_scope(repo_tag());
            let mode = params.mode.unwrap_or(SearchMode::Hybrid);
            let result = client()?.search(&api::SearchRequest {
                query: &params.query,
                scope: &scope,
                prefer_scope: &prefer,
                limit: SEARCH_LIMIT,
                min_score: 0.55,
                mode: mode.as_str(),
            })?;
            to_json(&result)
        })
        .await
    }

    #[tool(name = "recall_get", description = "Read one memory in full by its name.")]
    async fn get(&self, Parameters(params): Parameters<NameParams>) -> Result<String, String> {
        blocking(move || {
            let memory = client()?.recall(&params.name)?.ok_or_else(|| not_found(&params.name))?;
            Ok(markdown::render(&memory))
        })
        .await
    }

    #[tool(
        name = "recall_list",
        description = "List memories, newest created first. Covers every memory unless tags is given. Use recall_search to find memories by topic."
    )]
    async fn list(&self, Parameters(params): Parameters<ListParams>) -> Result<String, String> {
        blocking(move || {
            let since = match params.since {
                Some(value) => markdown::parse_since(&value)
                    .ok_or_else(|| anyhow::anyhow!("since {value} is neither epoch ms nor ISO 8601"))?,
                None => 0,
            };
            let page = client()?.list(&params.tags.unwrap_or_default(), since, "", params.limit.unwrap_or(20))?;
            to_json(&page.memories)
        })
        .await
    }

    #[tool(
        name = "recall_save",
        description = "Save a new memory. Search first: if a memory on the topic exists, use recall_edit instead of saving a duplicate. user and feedback memories are global by default; project and reference memories are tagged with the current repo."
    )]
    async fn save(&self, Parameters(params): Parameters<SaveParams>) -> Result<String, String> {
        blocking(move || {
            let tags = save_tags(params.kind, params.global, params.tags, repo_tag())?;
            let saved = client()?.save(
                &params.name,
                &SaveBody {
                    description: &params.description,
                    kind: params.kind.as_str(),
                    body: &params.body,
                    tags: &tags,
                },
            )?;
            saved_json(&saved)
        })
        .await
    }

    #[tool(
        name = "recall_edit",
        description = "Change an existing memory. Only the fields you pass change; body replaces the whole body. Renaming is not supported: save under the new name and delete the old one."
    )]
    async fn edit(&self, Parameters(params): Parameters<EditParams>) -> Result<String, String> {
        blocking(move || {
            let client = client()?;
            let name = params.name.clone();
            let memory = client.get(&name)?.ok_or_else(|| not_found(&name))?;
            let edited = apply_edit(&memory, params)?;
            let saved = client.save(
                &name,
                &SaveBody {
                    description: &edited.description,
                    kind: &edited.kind,
                    body: &edited.body,
                    tags: &edited.tags,
                },
            )?;
            saved_json(&saved)
        })
        .await
    }

    #[tool(
        name = "recall_inbox_post",
        description = "Post a retained message to this user's inbox. Sender is a caller-supplied label, never authorization. Messages expire after 30 days. Works with messaging disabled. Every question for the user always goes here, never in chat: post kind question with enough context to be answered cold, numbered options with your recommendation first, and your session_id. To answer a question, post with reply_to set to its id; recall attempts one answer.posted delivery to each webhook registered at that moment. A client that can subscribe checks GET /v2/webhooks for an existing answer.posted webhook for its receiver and reuses it. It registers one with POST /v2/webhooks only when none exists, once per receiver and never per question, and always before it posts the question. It then ends its turn and reads the answer with recall_inbox_thread when notified. A client without a subscription reads the answer later with recall_inbox_thread."
    )]
    async fn inbox_post(&self, Parameters(params): Parameters<api::InboxPost>) -> Result<String, String> {
        blocking(move || to_json(&client()?.inbox_post(&params)?)).await
    }

    #[tool(
        name = "recall_inbox_unread",
        description = "Read this user's unread inbox messages in ascending id order. Returns {messages,nextCursor}, at most 96 KiB. Reading or advancing the cursor never acknowledges or claims messages. Reconnect from after=0 to recover unread backlog."
    )]
    async fn inbox_unread(&self, Parameters(params): Parameters<api::InboxQuery>) -> Result<String, String> {
        blocking(move || to_json(&client()?.inbox_unread(&params)?)).await
    }

    #[tool(
        name = "recall_inbox_thread",
        description = "Read one retained inbox message and its replies, oldest first. Returns {message,replies}; reading acknowledges nothing. An asking agent reads its question's answers here by the question's id. An absent or expired id is an error."
    )]
    async fn inbox_thread(&self, Parameters(params): Parameters<api::InboxThreadQuery>) -> Result<String, String> {
        blocking(move || to_json(&client()?.inbox_thread(&params)?)).await
    }

    #[tool(
        name = "recall_inbox_mark_read",
        description = "Explicitly acknowledge exactly one id or all retained unread ids through up_to. Returns {updated}; repeated acknowledgement updates zero messages. Shared user read state; concurrent higher ids stay unread. An absent or expired id is an error."
    )]
    async fn inbox_mark_read(&self, Parameters(params): Parameters<api::InboxRead>) -> Result<String, String> {
        blocking(move || to_json(&client()?.inbox_mark_read(&params)?)).await
    }

    #[tool(
        name = "recall_send",
        description = "Message one Claude Code session running on another host signed in as this user, named by the handle recall sessions prints, or every session on a host named by its label or as recall devices shows it. The message arrives as a user turn there. This is the only route to a session on another machine: Claude Code's own SendMessage and ListAgents see only sessions on this one, so answering a message from another host through them reaches a local session instead. A message is a ping that is relevant now, not a board a session reads when it starts: it is published to the hosts listening the moment it is sent and expires unread where none are, so nothing is kept for a session that starts later. Use recall_order instead where you need to know which session took the work."
    )]
    async fn send(&self, Parameters(params): Parameters<SendParams>) -> Result<String, String> {
        blocking(move || {
            let client = client()?;
            let target = api::resolve_target(&client.devices()?, || client.sessions(), &params.to)?;
            let sent = client.send(&target, api::Kind::News, &crate::sending_session(), &params.message)?;
            to_json(&serde_json::json!({
                "messageId": sent.message.message_id,
                "toDeviceId": sent.message.to_device_id,
                "toSessionId": sent.message.to_session_id,
            }))
        })
        .await
    }

    #[tool(
        name = "recall_order",
        description = "Give one Claude Code session on another host an instruction to carry out, and learn which session took it. Unlike recall_send, which every session on the host reads, an order is held by the one session that takes it, so a fleet instruction is run once per host instead of once per session. Name a host as recall devices shows it, or by its label. An order no session takes is an error saying so, and nothing is left behind for a later session to run: an order to a host that is not listening reaches nobody and is gone, so send it again once that host is listening."
    )]
    async fn order(&self, Parameters(params): Parameters<OrderParams>) -> Result<String, String> {
        blocking(move || {
            let client = client()?;
            let target = api::resolve_target(&client.devices()?, || client.sessions(), &params.to)?;
            let sent = client.send(&target, api::Kind::Order, &crate::sending_session(), &params.order)?;
            let Some(api::Outcome::Taken { session_id }) = &sent.outcome else {
                bail!("{}", crate::order_refusal(&sent, &params.to));
            };
            to_json(&serde_json::json!({
                "messageId": sent.message.message_id,
                "toDeviceId": sent.message.to_device_id,
                "takenBy": session_id,
            }))
        })
        .await
    }

    #[tool(
        name = "recall_peek",
        description = "Ask one Claude Code session on any host signed in as this user what it is working on right now. A side process on that session's host summarises the end of its transcript and writes the digest back: the session is not interrupted, is not messaged, and carries none of this in its context, so a peek costs that session nothing. Returns the peek with state Ready and the digest once its host has answered, which takes a few seconds, and state Pending where it had not answered yet. Use it to see what a session is doing before sending it anything."
    )]
    async fn peek(&self, Parameters(params): Parameters<PeekParams>) -> Result<String, String> {
        blocking(move || to_json(&api::peek_session(&client()?, &params.session, std::thread::sleep)?)).await
    }

    #[tool(
        name = "recall_publish",
        description = "Publish an artifact and return the URL the user opens it on: a site of self-contained HTML carrying its own style, script and data: assets, a markdown document recall renders, or a set of audio files that play as one artifact. Write the files to disk and pass their paths, never their content. A name that already holds an artifact is refused unless replace is true, and the refusal says what is there."
    )]
    async fn publish(&self, Parameters(params): Parameters<PublishParams>) -> Result<String, String> {
        blocking(move || {
            let paths = publish_paths(&params)?;
            let first = paths
                .first()
                .ok_or_else(|| anyhow::anyhow!("name at least one file to publish"))?;
            let name = api::artifact_name(first, params.name.as_deref())?;
            let published = client()?.publish(&api::PublishInput {
                title: params.title.unwrap_or_else(|| name.clone()),
                name,
                kind: params.kind.unwrap_or(ArtifactKind::Site).as_str().to_string(),
                description: params.description.unwrap_or_default(),
                read: match params.read.unwrap_or(ReadPermission::Private) {
                    ReadPermission::Private => "private".to_string(),
                    ReadPermission::Account => "account".to_string(),
                },
                write: match params.write.unwrap_or(WritePermission::Owner) {
                    WritePermission::Owner => "owner".to_string(),
                    WritePermission::Account => "account".to_string(),
                },
                replace: params.replace.unwrap_or(false),
                files: paths,
            })?;
            to_json(&published.artifact)
        })
        .await
    }

    #[tool(
        name = "recall_artifacts",
        description = "List the artifacts this account has published, with the type, title, size, publish time and permissions of each and the URL it answers on."
    )]
    async fn artifacts(&self, Parameters(params): Parameters<ArtifactsParams>) -> Result<String, String> {
        blocking(move || {
            let page = client()?.artifacts(&api::ArtifactQuery {
                query: params.query.unwrap_or_default(),
                kind: params.kind.map(ArtifactKind::as_str).unwrap_or_default().to_string(),
                sort: match params.sort {
                    Some(ArtifactSort::Newest) => "newest".to_string(),
                    Some(ArtifactSort::Name) => "name".to_string(),
                    Some(ArtifactSort::Largest) => "largest".to_string(),
                    None => String::new(),
                },
                limit: params.limit,
                ..api::ArtifactQuery::default()
            })?;
            to_json(&page)
        })
        .await
    }

    #[tool(
        name = "recall_unpublish",
        description = "Remove a published artifact and every one of its files. The address it answered on stops answering."
    )]
    async fn unpublish(&self, Parameters(params): Parameters<NameParams>) -> Result<String, String> {
        blocking(move || {
            if !client()?.unpublish(&params.name)? {
                return Err(anyhow::anyhow!("no artifact named {}", params.name));
            }
            to_json(&serde_json::json!({ "unpublished": params.name }))
        })
        .await
    }

    #[tool(
        name = "recall_delete",
        description = "Delete a memory that turned out wrong or no longer holds."
    )]
    async fn delete(&self, Parameters(params): Parameters<NameParams>) -> Result<String, String> {
        blocking(move || {
            if !client()?.delete(&params.name)? {
                return Err(not_found(&params.name));
            }
            to_json(&serde_json::json!({ "deleted": params.name }))
        })
        .await
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for Recall {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("recall", env!("CARGO_PKG_VERSION")))
            .with_instructions(INSTRUCTIONS)
    }
}

pub fn serve(messaging_enabled: bool) -> Result<()> {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    runtime.block_on(async {
        let service = Recall::new(messaging_enabled).serve(rmcp::transport::stdio()).await?;
        service.waiting().await?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn names(messaging_enabled: bool) -> Vec<String> {
        let mut names: Vec<String> = Recall::new(messaging_enabled)
            .tool_router
            .list_all()
            .into_iter()
            .map(|tool| {
                assert!(
                    tool.description.as_deref().is_some_and(|d| !d.is_empty()),
                    "{}",
                    tool.name
                );
                tool.name.to_string()
            })
            .collect();
        names.sort();
        names
    }

    fn tool(name: &str) -> rmcp::model::Tool {
        Recall::new(true)
            .tool_router
            .list_all()
            .into_iter()
            .find(|tool| tool.name == name)
            .unwrap_or_else(|| panic!("no tool {name}"))
    }

    fn schema(name: &str) -> Value {
        Value::Object(tool(name).input_schema.as_ref().clone())
    }

    fn required(name: &str) -> Vec<String> {
        let mut fields: Vec<String> = schema(name)["required"]
            .as_array()
            .map(|fields| fields.iter().map(|f| f.as_str().unwrap().to_string()).collect())
            .unwrap_or_default();
        fields.sort();
        fields
    }

    fn memory() -> api::Memory {
        api::Memory {
            memory_id: "m1".into(),
            name: "indent".into(),
            description: "indent style".into(),
            kind: "feedback".into(),
            body: "two spaces".into(),
            tags: vec!["global".into(), "style".into()],
            created_at: 1,
            updated_at: 1,
            recall_count: 0,
        }
    }

    #[test]
    fn inbox_tools_are_registered_independently_of_messaging_and_publish_closed_schemas() {
        for enabled in [false, true] {
            let tools = names(enabled);
            for name in [
                "recall_inbox_post",
                "recall_inbox_unread",
                "recall_inbox_mark_read",
                "recall_inbox_thread",
            ] {
                assert!(tools.contains(&name.to_string()));
            }
            assert!(!tools.contains(&"recall_inbox_wait".to_string()));
        }
        assert_eq!(required("recall_inbox_post"), ["body", "sender", "subject"]);
        assert_eq!(schema("recall_inbox_post")["additionalProperties"], false);
        assert_eq!(schema("recall_inbox_unread")["additionalProperties"], false);
        assert_eq!(schema("recall_inbox_post")["properties"]["sender"]["maxLength"], 64);
        assert_eq!(schema("recall_inbox_post")["properties"]["body"]["maxLength"], 4096);
        assert_eq!(schema("recall_inbox_post")["properties"]["link"]["type"], "string");
        assert_eq!(schema("recall_inbox_post")["properties"]["session_id"]["maxLength"], 64);
        assert_eq!(required("recall_inbox_thread"), ["id"]);
        assert_eq!(
            schema("recall_inbox_unread")["properties"]["after"]["maximum"],
            9_007_199_254_740_991_u64
        );
        let read = schema("recall_inbox_mark_read");
        assert_eq!(read["type"], "object");
        for branch in read["anyOf"].as_array().unwrap() {
            assert_eq!(branch["additionalProperties"], false);
        }
    }

    #[test]
    fn inbox_parameters_and_results_preserve_exact_acknowledgements_and_nullable_fields() {
        let query: api::InboxQuery = serde_json::from_value(json!({})).unwrap();
        assert_eq!((query.after, query.limit), (0, 10));
        for value in [
            json!({}),
            json!({ "id": 1, "up_to": 2 }),
            json!({ "id": 1, "extra": true }),
            json!({ "id": null }),
        ] {
            assert!(serde_json::from_value::<api::InboxRead>(value).is_err());
        }
        let read: api::InboxRead = serde_json::from_value(json!({ "id": 1 })).unwrap();
        assert_eq!(serde_json::to_value(read).unwrap(), json!({ "id": 1 }));
        assert!(
            serde_json::from_value::<api::InboxPost>(
                json!({ "sender": "agent", "subject": "Ready", "body": "done", "link": null })
            )
            .is_err()
        );
        let posted: api::InboxPosted = serde_json::from_value(json!({ "message": {
            "id": 9007199254740991_u64, "sender": "agent", "subject": "Ready", "body": "done",
            "link": null, "createdAt": 1700000000000_i64, "expiresAt": 1702592000000_i64, "readAt": null
        }}))
        .unwrap();
        let result: Value = serde_json::from_str(&to_json(&posted).unwrap()).unwrap();
        assert_eq!(result["message"]["id"], 9007199254740991_u64);
        assert_eq!(result["message"]["createdAt"], 1700000000000_i64);
        assert_eq!(result["message"]["readAt"], Value::Null);
        assert_eq!(result["message"]["link"], Value::Null);
    }

    #[test]
    fn serves_every_tool_but_recall_send_with_descriptions() {
        assert_eq!(
            names(false),
            [
                "recall_artifacts",
                "recall_delete",
                "recall_edit",
                "recall_get",
                "recall_inbox_mark_read",
                "recall_inbox_post",
                "recall_inbox_thread",
                "recall_inbox_unread",
                "recall_list",
                "recall_publish",
                "recall_save",
                "recall_search",
                "recall_unpublish"
            ]
        );
    }

    // Sharing stays on the CLI and the dashboard. A tool that minted a bypassed public address for
    // any artifact would give a prompt-injected session a way out, so the rule is a test and not a
    // convention; `recall_artifacts` carries each artifact's share count instead, which lets an
    // agent read what is shared and change none of it.
    #[test]
    fn serves_no_tool_that_shares_or_unshares_an_artifact() {
        for served in [names(false), names(true)] {
            assert!(!served.iter().any(|name| name.contains("share")), "{served:?}");
        }
    }

    #[test]
    fn serves_recall_send_only_when_messaging_is_enabled() {
        assert!(names(true).contains(&SEND_TOOL.to_string()));
        assert!(names(true).contains(&ORDER_TOOL.to_string()));
        assert!(names(true).contains(&PEEK_TOOL.to_string()));
        assert!(!names(false).contains(&ORDER_TOOL.to_string()));
        assert!(!names(false).contains(&PEEK_TOOL.to_string()));
        assert_eq!(required("recall_send"), ["message", "to"]);
        assert_eq!(required("recall_order"), ["order", "to"]);
        assert_eq!(required("recall_peek"), ["session"]);
    }

    #[test]
    fn schemas_require_only_the_essential_fields() {
        assert_eq!(required("recall_search"), ["query"]);
        assert_eq!(required("recall_get"), ["name"]);
        assert_eq!(required("recall_delete"), ["name"]);
        assert!(required("recall_list").is_empty());
        assert_eq!(required("recall_save"), ["body", "description", "name", "type"]);
        assert_eq!(required("recall_edit"), ["name"]);
        assert_eq!(required("recall_unpublish"), ["name"]);
        // A publish takes one file or several, so neither path field is required on its own and
        // the tool says which is missing rather than the schema.
        assert!(required("recall_publish").is_empty());
        assert!(required("recall_artifacts").is_empty());
    }

    #[test]
    fn the_publish_schema_names_the_types_and_the_permissions() {
        let text = schema("recall_publish").to_string();
        for value in ["site", "document", "audio", "private", "account", "owner"] {
            assert!(text.contains(&format!("\"{value}\"")), "{value} in {text}");
        }
    }

    #[test]
    fn schemas_name_the_enum_values() {
        let text = schema("recall_save").to_string();
        for kind in ["user", "feedback", "project", "reference"] {
            assert!(text.contains(&format!("\"{kind}\"")), "{kind} in {text}");
        }
        let text = schema("recall_search").to_string();
        for mode in ["hybrid", "vector", "text"] {
            assert!(text.contains(&format!("\"{mode}\"")), "{mode} in {text}");
        }
    }

    #[test]
    fn arguments_deserialize_from_tool_calls() {
        let save: SaveParams = serde_json::from_value(json!({
            "name": "indent", "description": "d", "type": "project", "body": "b", "tags": ["x"]
        }))
        .unwrap();
        assert_eq!(save.kind, MemoryType::Project);
        assert_eq!(save.global, None);
        assert!(
            serde_json::from_value::<SaveParams>(json!({
                "name": "n", "description": "d", "type": "secret", "body": "b"
            }))
            .is_err()
        );
        assert!(serde_json::from_value::<SearchParams>(json!({ "query": "q", "mode": "fuzzy" })).is_err());
        assert!(serde_json::from_value::<NameParams>(json!({ "name": "n", "extra": 1 })).is_err());
    }

    #[test]
    fn the_ambient_scope_is_the_repo_and_global() {
        let repo = Some("repo:github.com/acme/widget".to_string());
        assert_eq!(default_scope(repo), ["repo:github.com/acme/widget", "global"]);
        assert_eq!(default_scope(None), ["global"]);
    }

    #[test]
    fn save_tags_follow_the_cli_defaults() {
        let repo = Some("repo:github.com/acme/widget".to_string());
        assert_eq!(
            save_tags(MemoryType::User, None, None, repo.clone()).unwrap(),
            ["global"]
        );
        assert_eq!(save_tags(MemoryType::Feedback, None, None, None).unwrap(), ["global"]);
        assert_eq!(
            save_tags(MemoryType::Project, None, Some(vec!["x".into()]), repo.clone()).unwrap(),
            ["x", "repo:github.com/acme/widget"]
        );
        assert_eq!(
            save_tags(MemoryType::Feedback, Some(false), None, repo.clone()).unwrap(),
            ["repo:github.com/acme/widget"]
        );
        assert_eq!(
            save_tags(MemoryType::Reference, Some(true), None, repo).unwrap(),
            ["global"]
        );
        let error = save_tags(MemoryType::Project, None, None, None).unwrap_err();
        assert!(error.to_string().contains("pass global: true"), "{error}");
    }

    #[test]
    fn edit_changes_only_the_given_fields() {
        let params: EditParams = serde_json::from_value(json!({
            "name": "indent", "body": "tabs", "add_tags": ["go"], "remove_tags": ["style"]
        }))
        .unwrap();
        assert_eq!(
            apply_edit(&memory(), params).unwrap(),
            Edited {
                description: "indent style".into(),
                kind: "feedback".into(),
                body: "tabs".into(),
                tags: vec!["global".into(), "go".into()],
            }
        );
        let params: EditParams = serde_json::from_value(json!({ "name": "indent", "type": "user" })).unwrap();
        assert_eq!(apply_edit(&memory(), params).unwrap().kind, "user");
        let params: EditParams = serde_json::from_value(json!({ "name": "indent" })).unwrap();
        assert!(apply_edit(&memory(), params).is_err());
    }
}
