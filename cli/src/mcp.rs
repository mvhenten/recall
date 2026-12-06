use crate::api::{self, Client, SaveBody, WorkMethod, work_item_path, work_project_path, work_reference_path};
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

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
enum WorkItemKind {
    Epic,
    Story,
    Task,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
enum WorkItemState {
    Open,
    Blocked,
    DoneMet,
    DoneDropped,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
enum WorkProjectState {
    Open,
    Archived,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
enum WorkEntryKind {
    Note,
    Transition,
    Edit,
    Assignment,
    Reference,
    Bind,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
enum WorkNoteKind {
    Supervisor,
    Choice,
    Decision,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
enum WorkReferenceType {
    Implements,
    Blocks,
    Reviews,
    Mentions,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
enum StoryParent {
    None,
    Epic { epic_item_id: String },
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
enum WorkItemCreate {
    Task {
        title: String,
        definition_of_done: String,
        parent_item_id: String,
    },
    Story {
        title: String,
        outcome: String,
        parent: StoryParent,
    },
    Epic {
        title: String,
        end_condition: String,
        review_at: String,
    },
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
enum WorkOwner {
    You,
    Session { session_id: String },
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
enum WorkAssignment {
    Owner { owner: WorkOwner },
    Foreman { session_id: String },
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
enum WorkReferenceTarget {
    Item { item_id: String },
    Artifact { name: String },
    Issue { url: String },
    PullRequest { url: String },
    Doc { url: String },
    File { url: String },
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkProjectsQuery {
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<WorkProjectState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    level: Option<WorkItemKind>,
    /// Your session ID.
    #[serde(rename = "session_id", skip_serializing)]
    _session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkItemsQuery {
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<WorkItemKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    q: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<WorkItemState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stalled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    questions: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    project: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cursor: Option<String>,
    /// Your session ID.
    #[serde(rename = "session_id", skip_serializing)]
    _session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkItemQuery {
    #[serde(skip_serializing)]
    item_id: String,
    /// Your session ID.
    #[serde(rename = "session_id", skip_serializing)]
    _session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkTimelineQuery {
    #[serde(skip_serializing)]
    item_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    entry: Option<WorkEntryKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<WorkNoteKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cursor: Option<String>,
    /// Your session ID.
    #[serde(rename = "session_id", skip_serializing)]
    _session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkTargetsQuery {
    q: String,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    reference_type: Option<WorkReferenceType>,
    /// Your session ID.
    #[serde(rename = "session_id", skip_serializing)]
    _session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkProjectCreate {
    name: String,
    starts_at: String,
    ends_at: String,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkProjectArchive {
    #[serde(skip_serializing)]
    project_id: String,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkProjectAdd {
    #[serde(skip_serializing)]
    project_id: String,
    item_ids: Vec<String>,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkProjectRemove {
    #[serde(skip_serializing)]
    project_id: String,
    #[serde(skip_serializing)]
    item_id: String,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkCreate {
    item: WorkItemCreate,
    #[serde(skip_serializing_if = "Option::is_none")]
    assignment: Option<WorkAssignment>,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkItemEdit {
    #[serde(skip_serializing)]
    item_id: String,
    kind: WorkItemKind,
    item_version: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    definition_of_done: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent_item_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    outcome: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<StoryParent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    end_condition: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    review_at: Option<String>,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkTransition {
    #[serde(skip_serializing)]
    item_id: String,
    to: WorkItemState,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkAssign {
    #[serde(skip_serializing)]
    item_id: String,
    assignment: WorkAssignment,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkNote {
    #[serde(skip_serializing)]
    item_id: String,
    kind: WorkNoteKind,
    text: String,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkReferenceAdd {
    #[serde(skip_serializing)]
    item_id: String,
    #[serde(rename = "type")]
    reference_type: WorkReferenceType,
    target: WorkReferenceTarget,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkReferenceRemove {
    #[serde(skip_serializing)]
    item_id: String,
    #[serde(skip_serializing)]
    reference_id: String,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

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

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ArtifactNameParams {
    /// The artifact's kebab-case name.
    pub name: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ReadParams {
    /// The artifact's kebab-case name.
    pub name: String,
    /// The file to read, as recall_versions lists it. Defaults to the version's entry file.
    pub path: Option<String>,
    /// A version number recall_versions lists. Omit for the current version.
    #[serde(rename = "artifactVersion")]
    pub artifact_version: Option<i64>,
    /// The nextCursor of the previous call.
    pub cursor: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RevertParams {
    /// The artifact's kebab-case name.
    pub name: String,
    /// The kept version to copy into a new version.
    #[serde(rename = "artifactVersion")]
    pub artifact_version: i64,
}

#[derive(Debug, Clone, Copy, Deserialize, JsonSchema)]
pub enum CommentStatus {
    Open,
    Resolved,
}

impl CommentStatus {
    fn as_str(self) -> &'static str {
        match self {
            CommentStatus::Open => "Open",
            CommentStatus::Resolved => "Resolved",
        }
    }
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CommentsParams {
    /// The artifact's kebab-case name.
    pub name: String,
    /// Only comments on this version.
    #[serde(rename = "artifactVersion")]
    pub artifact_version: Option<i64>,
    /// Only comments with this status.
    pub status: Option<CommentStatus>,
    /// At most this many comments, 1 to 50 (default 20).
    pub limit: Option<u32>,
    /// The nextCursor of the previous page.
    pub cursor: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RepliesParams {
    /// The artifact's kebab-case name.
    pub name: String,
    /// The artifactCommentId a listing shows.
    #[serde(rename = "artifactCommentId")]
    pub artifact_comment_id: String,
    /// At most this many replies, 1 to 50 (default 20).
    pub limit: Option<u32>,
    /// The nextCursor of the previous page, or a comment's replyCursor.
    pub cursor: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CommentParams {
    /// The artifact's kebab-case name.
    pub name: String,
    /// The comment, at most 8,000 characters.
    pub body: String,
    /// The version the comment is about. Omit for the current version.
    #[serde(rename = "artifactVersion")]
    pub artifact_version: Option<i64>,
    /// The passage the comment is about, as a W3C TextQuoteSelector on one file.
    pub quote: Option<api::Quote>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ReplyParams {
    /// The artifact's kebab-case name.
    pub name: String,
    /// The artifactCommentId a listing shows.
    #[serde(rename = "artifactCommentId")]
    pub artifact_comment_id: String,
    /// The reply, at most 8,000 characters.
    pub body: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct StatusParams {
    /// The artifact's kebab-case name.
    pub name: String,
    /// The artifactCommentId a listing shows.
    #[serde(rename = "artifactCommentId")]
    pub artifact_comment_id: String,
    /// Resolved closes the comment and Open reopens it.
    pub status: CommentStatus,
}

/// How much of a file one recall_read call returns. A tool result lands in the agent's context
/// whole, so a long file is read in windows.
pub const READ_BYTES: u64 = 65_536;

const READABLE_TYPES: [&str; 3] = ["text/", "application/json", "image/svg+xml"];

/// Where one window of a file ends. A window that stops inside a character ends before that
/// character, so the next window starts on it. None means the bytes are not UTF-8.
pub fn utf8_cut(bytes: &[u8], at_end: bool) -> Option<usize> {
    let mut cut = bytes.len();
    if !at_end && !bytes.is_empty() {
        let mut start = bytes.len() - 1;
        while start > 0 && start + 4 > bytes.len() && bytes[start] & 0xc0 == 0x80 {
            start -= 1;
        }
        let lead = bytes[start];
        let width = match lead {
            0xf0.. => 4,
            0xe0.. => 3,
            0xc0.. => 2,
            _ => 1,
        };
        if start + width > bytes.len() {
            cut = start;
        }
    }
    if cut == 0 && !bytes.is_empty() {
        return None;
    }
    std::str::from_utf8(&bytes[..cut]).ok().map(|_| cut)
}

/// Everything a resumed read needs, pinned on the first call: the incarnation, the version, the
/// file and how far into it the reader is.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReadCursor {
    artifact_id: String,
    artifact_version: i64,
    path: String,
    offset: u64,
    bytes: u64,
    content_type: String,
}

fn encode_cursor(cursor: &ReadCursor) -> Result<String> {
    use base64::Engine;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(serde_json::to_vec(cursor)?))
}

fn decode_cursor(text: &str) -> Result<ReadCursor> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(text)
        .map_err(|_| anyhow::anyhow!("cursor is malformed; pass the nextCursor of the previous call"))?;
    serde_json::from_slice(&bytes)
        .map_err(|_| anyhow::anyhow!("cursor is malformed; pass the nextCursor of the previous call"))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadPiece {
    pub name: String,
    pub path: String,
    pub artifact_version: i64,
    pub content_type: String,
    pub bytes: u64,
    pub offset: u64,
    pub text: String,
    pub next_cursor: String,
}

fn start_read(client: &Client, params: &ReadParams) -> Result<ReadCursor> {
    let artifact = client.artifact(&params.name)?;
    let asked = params.artifact_version.unwrap_or(artifact.artifact_version);
    let versions = client.versions(&params.name)?;
    let version = versions
        .versions
        .into_iter()
        .find(|version| version.artifact_version == asked)
        .ok_or_else(|| anyhow::anyhow!("{} keeps no version {asked}", params.name))?;
    let path = params
        .path
        .clone()
        .or_else(|| version.files.first().map(|file| file.path.clone()))
        .unwrap_or_default();
    let file = version
        .files
        .into_iter()
        .find(|file| file.path == path)
        .ok_or_else(|| anyhow::anyhow!("version {asked} of {} holds no file {path}", params.name))?;
    Ok(ReadCursor {
        artifact_id: artifact.artifact_id,
        artifact_version: asked,
        path: file.path,
        offset: 0,
        bytes: u64::try_from(file.bytes).unwrap_or(0),
        content_type: file.content_type,
    })
}

/// One window of one text file. The first call pins the incarnation and the version, and every
/// later call sends both pins with the next byte range, so a replace in between leaves the
/// reader on the bytes it started on and a trim or a recreate ends the read.
pub fn read_piece(client: &Client, params: &ReadParams) -> Result<ReadPiece> {
    let resuming = params.cursor.as_deref().is_some_and(|cursor| !cursor.is_empty());
    let pinned = match params.cursor.as_deref() {
        Some(cursor) if resuming => decode_cursor(cursor)?,
        _ => start_read(client, params)?,
    };
    // No read of an empty file hands out a cursor, so one naming size zero is not one this tool made.
    if resuming && pinned.bytes == 0 {
        bail!("cursor is malformed; pass the nextCursor of the previous call");
    }
    let name = &params.name;
    let unreadable = || {
        anyhow::anyhow!(
            "{} of {name} is {}, which this tool does not read as text; run recall read {name} {} --out FILE",
            pinned.path,
            pinned.content_type,
            pinned.path
        )
    };
    if !READABLE_TYPES.iter().any(|kind| pinned.content_type.starts_with(kind)) {
        return Err(unreadable());
    }
    let piece = |text: String, next: u64| -> Result<ReadPiece> {
        Ok(ReadPiece {
            name: name.clone(),
            path: pinned.path.clone(),
            artifact_version: pinned.artifact_version,
            content_type: pinned.content_type.clone(),
            bytes: pinned.bytes,
            offset: pinned.offset,
            text,
            next_cursor: if next < pinned.bytes {
                encode_cursor(&ReadCursor {
                    offset: next,
                    ..pinned.clone()
                })?
            } else {
                String::new()
            },
        })
    };
    if pinned.bytes > 0 && pinned.offset >= pinned.bytes {
        return piece(String::new(), pinned.bytes);
    }
    let end = (pinned.offset + READ_BYTES).min(pinned.bytes);
    // An empty file is still read, with both pins and no range, so a read whose artifact went away
    // since its metadata answers the error rather than empty text.
    let body = client.file_body(&api::FileRead {
        name,
        path: &pinned.path,
        version: Some(pinned.artifact_version),
        artifact_id: Some(&pinned.artifact_id),
        range: (pinned.bytes > 0).then(|| (pinned.offset, end - 1)),
    })?;
    let Some(mut body) = body else {
        if resuming {
            bail!(
                "{} of {name} changed since this read began; read it again from the start",
                pinned.path
            );
        }
        bail!("no file {} in artifact {name}", pinned.path);
    };
    // A file the pins still name never answers with more than the window asked for, so the read
    // stops one byte past it rather than buffering what it would drop.
    let limit = end - pinned.offset;
    let mut window = Vec::new();
    std::io::Read::read_to_end(&mut std::io::Read::take(&mut body, limit + 1), &mut window)?;
    if window.len() as u64 > limit {
        bail!(
            "{} of {name} changed since this read began; read it again from the start",
            pinned.path
        );
    }
    let at_end = pinned.offset + window.len() as u64 >= pinned.bytes;
    let cut = utf8_cut(&window, at_end).ok_or_else(unreadable)?;
    let text = String::from_utf8(window[..cut].to_vec()).map_err(|_| unreadable())?;
    piece(text, pinned.offset + cut as u64)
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

fn read_work(path: &str, filters: &impl Serialize) -> Result<String> {
    let filters = serde_json::to_value(filters)?;
    let fields = filters.as_object().expect("work filters are an object");
    let values: Vec<_> = fields
        .iter()
        .map(|(key, value)| {
            let text = value.as_str().map_or_else(|| value.to_string(), str::to_owned);
            (key.as_str(), text)
        })
        .collect();
    let pairs: Vec<_> = values.iter().map(|(key, value)| (*key, Some(value.as_str()))).collect();
    to_json(&client()?.work_read(path, &pairs)?)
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

/// How a tool reaches the service: the signed-in host's own config, or a test's listener.
pub type Connect = std::sync::Arc<dyn Fn() -> Result<Client> + Send + Sync>;

#[derive(Clone)]
pub struct Recall {
    tool_router: ToolRouter<Self>,
    connect: Connect,
}

#[tool_router]
impl Recall {
    pub fn new(messaging_enabled: bool) -> Recall {
        Recall::connected(messaging_enabled, std::sync::Arc::new(client))
    }

    pub fn connected(messaging_enabled: bool, connect: Connect) -> Recall {
        let mut tool_router = Self::tool_router();
        if !messaging_enabled {
            tool_router.remove_route(SEND_TOOL);
            tool_router.remove_route(ORDER_TOOL);
            tool_router.remove_route(PEEK_TOOL);
        }
        Recall { tool_router, connect }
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
        name = "recall_inbox_archive",
        description = "Dismiss inbox threads by archiving them for yourself and marking them read. The sender and target each manage their own archive. An open question waiting on you cannot be archived. Set archived to false to restore threads to your inbox."
    )]
    async fn inbox_archive(&self, Parameters(params): Parameters<api::ThreadArchive>) -> Result<String, String> {
        blocking(move || {
            client()?.inbox_archive(&params)?;
            Ok(r#"{"done":true}"#.to_owned())
        })
        .await
    }

    #[tool(
        name = "recall_inbox_delete",
        description = "Delete inbox threads for everyone. Only closed threads can be deleted. You may delete any closed thread, and other parties may delete the closed threads they sent."
    )]
    async fn inbox_delete(&self, Parameters(params): Parameters<api::ThreadDelete>) -> Result<String, String> {
        blocking(move || {
            client()?.inbox_delete(&params)?;
            Ok(r#"{"done":true}"#.to_owned())
        })
        .await
    }

    #[tool(
        name = "recall_inbox_threads",
        description = "List inbox threads you take part in. Filter by box, subject item, target, unread status or text in the question, replies and subject item's title."
    )]
    async fn inbox_threads(&self, Parameters(params): Parameters<api::ThreadListQuery>) -> Result<String, String> {
        blocking(move || to_json(&client()?.inbox_threads(&params)?)).await
    }

    #[tool(
        name = "recall_work_projects",
        description = "List projects with rollups and counters. Every party can read them."
    )]
    async fn work_projects(&self, Parameters(params): Parameters<WorkProjectsQuery>) -> Result<String, String> {
        blocking(move || read_work("/v2/work/projects", &params)).await
    }

    #[tool(
        name = "recall_work_items",
        description = "List item cards. Every party can read them. With kind set, parent matches descendants of that kind."
    )]
    async fn work_items(&self, Parameters(params): Parameters<WorkItemsQuery>) -> Result<String, String> {
        blocking(move || read_work("/v2/work/items", &params)).await
    }

    #[tool(
        name = "recall_work_item",
        description = "Read an item with its memberships, references and sessions. Every party can read it."
    )]
    async fn work_item(&self, Parameters(params): Parameters<WorkItemQuery>) -> Result<String, String> {
        blocking(move || read_work(&work_item_path(&params.item_id), &params)).await
    }

    #[tool(
        name = "recall_work_timeline",
        description = "Read an item's timeline, newest first. Every party can read it."
    )]
    async fn work_timeline(&self, Parameters(params): Parameters<WorkTimelineQuery>) -> Result<String, String> {
        blocking(move || read_work(&format!("{}/timeline", work_item_path(&params.item_id)), &params)).await
    }

    #[tool(
        name = "recall_work_brief",
        description = "Read an item's compiled brief. Every party can read it."
    )]
    async fn work_brief(&self, Parameters(params): Parameters<WorkItemQuery>) -> Result<String, String> {
        blocking(move || read_work(&format!("{}/brief", work_item_path(&params.item_id)), &params)).await
    }

    #[tool(
        name = "recall_work_targets",
        description = "Search item and artifact reference targets for a reference type. Every party can search."
    )]
    async fn work_targets(&self, Parameters(params): Parameters<WorkTargetsQuery>) -> Result<String, String> {
        blocking(move || read_work("/v2/work/reference-targets", &params)).await
    }

    #[tool(
        name = "recall_work_project_create",
        description = "Create a project with a date range. Only You or a chat agent may create a project."
    )]
    async fn work_project_create(&self, Parameters(params): Parameters<WorkProjectCreate>) -> Result<String, String> {
        blocking(move || to_json(&client()?.work_write(WorkMethod::Post, "/v2/work/projects", &params)?)).await
    }

    #[tool(
        name = "recall_work_project_archive",
        description = "Archive a project. Only You or a chat agent may archive a project."
    )]
    async fn work_project_archive(&self, Parameters(params): Parameters<WorkProjectArchive>) -> Result<String, String> {
        blocking(move || {
            to_json(&client()?.work_write(
                WorkMethod::Post,
                &format!("{}/archive", work_project_path(&params.project_id)),
                &params,
            )?)
        })
        .await
    }

    #[tool(
        name = "recall_work_project_add",
        description = "Add items to an open project. Only You or a chat agent may edit project membership."
    )]
    async fn work_project_add(&self, Parameters(params): Parameters<WorkProjectAdd>) -> Result<String, String> {
        blocking(move || {
            to_json(&client()?.work_write(
                WorkMethod::Post,
                &format!("{}/items", work_project_path(&params.project_id)),
                &params,
            )?)
        })
        .await
    }

    #[tool(
        name = "recall_work_project_remove",
        description = "Remove a direct member from an open project. Only You or a chat agent may edit project membership."
    )]
    async fn work_project_remove(&self, Parameters(params): Parameters<WorkProjectRemove>) -> Result<String, String> {
        blocking(move || {
            to_json(&client()?.work_write(
                WorkMethod::Delete,
                &format!(
                    "{}/items/{}",
                    work_project_path(&params.project_id),
                    api::encode(&params.item_id)
                ),
                &params,
            )?)
        })
        .await
    }

    #[tool(
        name = "recall_work_item_create",
        description = "Create an open item. You or a chat agent may create any kind. A session may create a story under an epic it owns or a task under an item it owns or directs. An initial assignment follows the assignment rules."
    )]
    async fn work_item_create(&self, Parameters(params): Parameters<WorkCreate>) -> Result<String, String> {
        blocking(move || to_json(&client()?.work_write(WorkMethod::Post, "/v2/work/items", &params)?)).await
    }

    #[tool(
        name = "recall_work_item_edit",
        description = "Edit an item as its owner, foreman or the Driver. Omitted fields keep their values."
    )]
    async fn work_item_edit(&self, Parameters(params): Parameters<WorkItemEdit>) -> Result<String, String> {
        blocking(move || {
            to_json(&client()?.work_write(WorkMethod::Patch, &work_item_path(&params.item_id), &params)?)
        })
        .await
    }

    #[tool(
        name = "recall_work_transition",
        description = "Change an item's state as its owner, foreman or the Driver."
    )]
    async fn work_transition(&self, Parameters(params): Parameters<WorkTransition>) -> Result<String, String> {
        blocking(move || {
            to_json(&client()?.work_write(
                WorkMethod::Post,
                &format!("{}/transitions", work_item_path(&params.item_id)),
                &params,
            )?)
        })
        .await
    }

    #[tool(
        name = "recall_work_assign",
        description = "Assign a task owner as its owner, its parent's owner or foreman, or the Driver. An epic's owner or the Driver assigns its owner. Only the Driver assigns a story's foreman."
    )]
    async fn work_assign(&self, Parameters(params): Parameters<WorkAssign>) -> Result<String, String> {
        blocking(move || {
            to_json(&client()?.work_write(
                WorkMethod::Put,
                &format!("{}/assignment", work_item_path(&params.item_id)),
                &params,
            )?)
        })
        .await
    }

    #[tool(
        name = "recall_work_note",
        description = "Append a note to an item. Choice is for the owner or foreman, or the Driver on a Driver-owned item. Supervisor is for an ancestor's owner or foreman, the Driver on session-led items, or You or a chat agent on other items. Decision is for the Driver."
    )]
    async fn work_note(&self, Parameters(params): Parameters<WorkNote>) -> Result<String, String> {
        blocking(move || {
            to_json(&client()?.work_write(
                WorkMethod::Post,
                &format!("{}/notes", work_item_path(&params.item_id)),
                &params,
            )?)
        })
        .await
    }

    #[tool(
        name = "recall_work_reference_add",
        description = "Add a reference as You, a chat agent, or the item's owner or foreman."
    )]
    async fn work_reference_add(&self, Parameters(params): Parameters<WorkReferenceAdd>) -> Result<String, String> {
        blocking(move || {
            to_json(&client()?.work_write(
                WorkMethod::Post,
                &format!("{}/references", work_item_path(&params.item_id)),
                &params,
            )?)
        })
        .await
    }

    #[tool(
        name = "recall_work_reference_remove",
        description = "Remove a reference as You, a chat agent, or the item's owner or foreman."
    )]
    async fn work_reference_remove(
        &self,
        Parameters(params): Parameters<WorkReferenceRemove>,
    ) -> Result<String, String> {
        blocking(move || {
            to_json(&client()?.work_write(
                WorkMethod::Delete,
                &work_reference_path(&params.item_id, &params.reference_id),
                &params,
            )?)
        })
        .await
    }

    #[tool(
        name = "recall_work_columns",
        description = "List the board's columns. Every party can read them. Column edits are the Driver's."
    )]
    async fn work_columns(&self, Parameters(_): Parameters<api::WorkColumnsQuery>) -> Result<String, String> {
        blocking(move || to_json(&client()?.list_board_columns()?)).await
    }

    #[tool(
        name = "recall_work_place",
        description = "Move a card to a column as its owner, foreman, or the Driver. Column edits are the Driver's."
    )]
    async fn work_place(&self, Parameters(params): Parameters<api::ItemPlacement>) -> Result<String, String> {
        blocking(move || to_json(&client()?.place_item(&params)?)).await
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
        name = "recall_read",
        description = "Read one text file of an artifact: text/*, application/json or image/svg+xml, at most 65,536 bytes a call, cut on a UTF-8 character boundary. Returns {name, path, artifactVersion, contentType, bytes, offset, text, nextCursor}. Pass nextCursor alone with name to read on; an empty nextCursor ends the file. Each call checks access again, and a cursor stays on the version it started on."
    )]
    async fn read(&self, Parameters(params): Parameters<ReadParams>) -> Result<String, String> {
        let connect = self.connect.clone();
        blocking(move || to_json(&read_piece(&connect()?, &params)?)).await
    }

    #[tool(
        name = "recall_versions",
        description = "List an artifact's current version and up to 9 previous ones, newest first, each with its files. Returns {versions}."
    )]
    async fn versions(&self, Parameters(params): Parameters<ArtifactNameParams>) -> Result<String, String> {
        let connect = self.connect.clone();
        blocking(move || to_json(&connect()?.versions(&params.name)?)).await
    }

    #[tool(
        name = "recall_revert",
        description = "Copy a kept version's files into a new version of an artifact you can write. The title, description and permissions stay as they are. Returns the new current version."
    )]
    async fn revert(&self, Parameters(params): Parameters<RevertParams>) -> Result<String, String> {
        let connect = self.connect.clone();
        blocking(move || to_json(&connect()?.revert(&params.name, params.artifact_version)?)).await
    }

    #[tool(
        name = "recall_comments",
        description = "List the comments on an artifact's kept versions, oldest first. Returns {comments, anchors, replies, nextCursor, total}: each comment's quote is in anchors, and replies holds at most its first 10 replies. A comment whose replyCursor is not empty has more, which recall_comment_replies reads."
    )]
    async fn comments(&self, Parameters(params): Parameters<CommentsParams>) -> Result<String, String> {
        let connect = self.connect.clone();
        blocking(move || {
            let query = api::CommentQuery {
                version: params.artifact_version,
                status: params.status.map(|status| status.as_str().to_string()),
                limit: params.limit,
                cursor: params.cursor.unwrap_or_default(),
            };
            to_json(&connect()?.comments(&params.name, &query)?)
        })
        .await
    }

    #[tool(
        name = "recall_comment_replies",
        description = "List the replies to one comment, oldest first. Returns {replies, nextCursor}."
    )]
    async fn comment_replies(&self, Parameters(params): Parameters<RepliesParams>) -> Result<String, String> {
        let connect = self.connect.clone();
        blocking(move || {
            let cursor = params.cursor.unwrap_or_default();
            to_json(&connect()?.replies(&params.name, &params.artifact_comment_id, &cursor, params.limit)?)
        })
        .await
    }

    #[tool(
        name = "recall_comment",
        description = "Comment on one version of an artifact, optionally quoting a passage of one of its files. Returns {comment, anchors}."
    )]
    async fn comment(&self, Parameters(params): Parameters<CommentParams>) -> Result<String, String> {
        let connect = self.connect.clone();
        blocking(move || {
            to_json(&connect()?.comment(
                &params.name,
                &params.body,
                params.artifact_version,
                params.quote.as_ref(),
            )?)
        })
        .await
    }

    #[tool(
        name = "recall_comment_reply",
        description = "Reply to one comment on an artifact. A reply leaves the comment's status as it is."
    )]
    async fn comment_reply(&self, Parameters(params): Parameters<ReplyParams>) -> Result<String, String> {
        let connect = self.connect.clone();
        blocking(move || to_json(&connect()?.reply(&params.name, &params.artifact_comment_id, &params.body)?)).await
    }

    #[tool(
        name = "recall_comment_status",
        description = "Resolve or reopen one comment. Only the comment's author account or the artifact's owner can. Returns the comment."
    )]
    async fn comment_status(&self, Parameters(params): Parameters<StatusParams>) -> Result<String, String> {
        let connect = self.connect.clone();
        blocking(move || {
            to_json(&connect()?.comment_status(&params.name, &params.artifact_comment_id, params.status.as_str())?)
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

/// One document the way the service holds it: an incarnation, its current version and every
/// version it keeps, newest first. A test moves it on between reads.
#[cfg(test)]
pub(crate) struct Held {
    pub artifact_id: String,
    pub current: i64,
    pub versions: Vec<(i64, Vec<u8>)>,
}

/// A service holding the document `doc` with one file, `notes.md`, that answers the reads a
/// recall_read and a recall read make. A file read pinned to an incarnation or a version the
/// document no longer holds answers 404, as the Worker's file route does.
#[cfg(test)]
pub(crate) fn revision_service(held: std::sync::Arc<std::sync::Mutex<Held>>) -> String {
    use std::io::{BufRead, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut reader = std::io::BufReader::new(stream.try_clone().unwrap());
            let mut first = String::new();
            reader.read_line(&mut first).unwrap();
            let mut range: Option<(usize, usize)> = None;
            loop {
                let mut header = String::new();
                reader.read_line(&mut header).unwrap();
                if header == "\r\n" || header.is_empty() {
                    break;
                }
                if let Some(value) = header.to_lowercase().strip_prefix("range: bytes=") {
                    let (from, to) = value.trim().split_once('-').unwrap();
                    range = Some((from.parse().unwrap(), to.parse().unwrap()));
                }
            }
            let target = first.split(' ').nth(1).unwrap().to_string();
            let (path, query) = target.split_once('?').unwrap_or((&target, ""));
            let asked = |key: &str| {
                query
                    .split('&')
                    .find_map(|pair| pair.strip_prefix(&format!("{key}=")))
                    .map(str::to_string)
            };
            let held = held.lock().unwrap();
            let listed = |version: i64, bytes: usize| {
                serde_json::json!({ "name": "doc", "artifactVersion": version, "type": "document",
                    "files": [{ "path": "notes.md", "bytes": bytes, "contentType": "text/markdown; charset=utf-8" }],
                    "bytes": bytes, "lastWriter": "", "createdAt": 0 })
            };
            let (status, body): (u16, Vec<u8>) = match path {
                "/v2/artifacts/doc" => (
                    200,
                    serde_json::json!({ "artifact": { "name": "doc", "url": "", "type": "document", "title": "doc",
                        "description": "", "read": "private", "write": "owner", "fileCount": 1, "bytes": 0,
                        "createdAt": 0, "updatedAt": 0, "lastWriter": "", "artifactId": held.artifact_id,
                        "artifactVersion": held.current, "shareCount": 0 } })
                    .to_string()
                    .into_bytes(),
                ),
                "/v2/artifacts/doc/versions" => (
                    200,
                    serde_json::json!({ "versions": held.versions.iter()
                        .map(|(version, bytes)| listed(*version, bytes.len())).collect::<Vec<_>>() })
                    .to_string()
                    .into_bytes(),
                ),
                "/v2/artifacts/doc/files/notes.md" => {
                    let incarnation = asked("artifactId").is_none_or(|id| id == held.artifact_id);
                    let version = asked("artifactVersion").map_or(held.current, |version| version.parse().unwrap());
                    match held.versions.iter().find(|(kept, _)| *kept == version) {
                        Some((_, bytes)) if incarnation => match range {
                            Some((from, to)) => (206, bytes[from..=to].to_vec()),
                            None => (200, bytes.clone()),
                        },
                        _ => (
                            404,
                            serde_json::json!({ "error": "no file notes.md" })
                                .to_string()
                                .into_bytes(),
                        ),
                    }
                }
                _ => (
                    404,
                    serde_json::json!({ "error": "not found" }).to_string().into_bytes(),
                ),
            };
            drop(held);
            write!(
                stream,
                "HTTP/1.1 {status} OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            )
            .unwrap();
            stream.write_all(&body).unwrap();
        }
    });
    endpoint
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
                "recall_comment",
                "recall_comment_replies",
                "recall_comment_reply",
                "recall_comment_status",
                "recall_comments",
                "recall_delete",
                "recall_edit",
                "recall_get",
                "recall_inbox_archive",
                "recall_inbox_delete",
                "recall_inbox_mark_read",
                "recall_inbox_post",
                "recall_inbox_thread",
                "recall_inbox_threads",
                "recall_inbox_unread",
                "recall_list",
                "recall_publish",
                "recall_read",
                "recall_revert",
                "recall_save",
                "recall_search",
                "recall_unpublish",
                "recall_versions",
                "recall_work_assign",
                "recall_work_brief",
                "recall_work_columns",
                "recall_work_item",
                "recall_work_item_create",
                "recall_work_item_edit",
                "recall_work_items",
                "recall_work_note",
                "recall_work_place",
                "recall_work_project_add",
                "recall_work_project_archive",
                "recall_work_project_create",
                "recall_work_project_remove",
                "recall_work_projects",
                "recall_work_reference_add",
                "recall_work_reference_remove",
                "recall_work_targets",
                "recall_work_timeline",
                "recall_work_transition",
            ]
        );
    }

    // Sharing and inviting stay on the CLI, the dashboard and the connector. A tool that minted a
    // public address or invited another account would give a prompt-injected local session a way
    // out, so the rule is a test and not a convention; `recall_artifacts` carries each artifact's
    // share count instead, which lets an agent read what is shared and change none of it.
    #[test]
    fn serves_no_tool_that_shares_unshares_or_invites() {
        for served in [names(false), names(true)] {
            assert!(
                !served
                    .iter()
                    .any(|name| name.contains("share") || name.contains("invite")),
                "{served:?}"
            );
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

    #[derive(Deserialize)]
    struct Vector {
        name: String,
        prefix: usize,
        hex: String,
        window: usize,
        cut: Option<usize>,
        #[serde(rename = "startsWith")]
        starts_with: String,
    }

    #[test]
    fn cuts_a_window_on_the_vectors_the_connector_shares() {
        let vectors: Vec<Vector> = serde_json::from_str(include_str!("../../test/utf8-cut-vectors.json")).unwrap();
        for vector in vectors {
            let mut whole = vec![b'a'; vector.prefix];
            for at in (0..vector.hex.len()).step_by(2) {
                whole.push(u8::from_str_radix(&vector.hex[at..at + 2], 16).unwrap());
            }
            let window = &whole[..whole.len().min(vector.window)];
            let cut = utf8_cut(window, whole.len() <= vector.window);
            assert_eq!(cut, vector.cut, "{}", vector.name);
            if let Some(cut) = cut {
                assert!(
                    std::str::from_utf8(&window[..cut])
                        .unwrap()
                        .starts_with(&vector.starts_with),
                    "{}",
                    vector.name
                );
            }
        }
    }

    /// A service that knows two documents and answers the reads a recall_read and a recall read
    /// make, ranges included. Once `gone` is set the files answer 404, which is what a trim or a
    /// recreate looks like from here.
    fn file_service(
        files: Vec<(&'static str, Vec<u8>)>,
        gone: std::sync::Arc<std::sync::atomic::AtomicBool>,
    ) -> api::Client {
        use std::io::{BufRead, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut reader = std::io::BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                let mut range: Option<(usize, usize)> = None;
                loop {
                    let mut header = String::new();
                    reader.read_line(&mut header).unwrap();
                    if header == "\r\n" || header.is_empty() {
                        break;
                    }
                    if let Some(value) = header.to_lowercase().strip_prefix("range: bytes=") {
                        let (from, to) = value.trim().split_once('-').unwrap();
                        range = Some((from.parse().unwrap(), to.parse().unwrap()));
                    }
                }
                let target = first.split(' ').nth(1).unwrap().to_string();
                let (path, query) = target.split_once('?').unwrap_or((&target, ""));
                let segments: Vec<&str> = path.trim_start_matches("/v2/artifacts/").split('/').collect();
                let held = files.iter().find(|(name, _)| *name == segments[0]);
                let (status, body): (u16, Vec<u8>) = match (held, &segments[1..]) {
                    (Some((name, _)), []) => (
                        200,
                        json!({ "artifact": { "name": name, "url": "", "type": "document", "title": name,
                            "description": "", "read": "private", "write": "owner", "fileCount": 1, "bytes": 0,
                            "createdAt": 0, "updatedAt": 0, "lastWriter": "", "artifactId": "inc-1",
                            "artifactVersion": 3, "shareCount": 0 } })
                        .to_string()
                        .into_bytes(),
                    ),
                    (Some((name, bytes)), ["versions"]) => (
                        200,
                        json!({ "versions": [{ "name": name, "artifactVersion": 3, "type": "document",
                            "files": [{ "path": "notes.md", "bytes": bytes.len(),
                                "contentType": "text/markdown; charset=utf-8" }],
                            "bytes": bytes.len(), "lastWriter": "", "createdAt": 0 }] })
                        .to_string()
                        .into_bytes(),
                    ),
                    (Some(_), ["files", "notes.md"]) if gone.load(std::sync::atomic::Ordering::SeqCst) => {
                        (404, json!({ "error": "no file notes.md" }).to_string().into_bytes())
                    }
                    (Some((_, bytes)), ["files", "notes.md"]) => {
                        if query.contains("artifactId=") {
                            assert!(
                                query.contains("artifactId=inc-1") && query.contains("artifactVersion=3"),
                                "{query}"
                            );
                        }
                        match range {
                            Some((from, to)) => (206, bytes[from..=to].to_vec()),
                            None => (200, bytes.clone()),
                        }
                    }
                    _ => (404, json!({ "error": "not found" }).to_string().into_bytes()),
                };
                write!(
                    stream,
                    "HTTP/1.1 {status} OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                )
                .unwrap();
                stream.write_all(&body).unwrap();
            }
        });
        api::Client::new(crate::config::Config {
            endpoint,
            token: "read-token".into(),
        })
    }

    fn read_all(client: &api::Client, name: &str) -> Vec<u8> {
        let mut joined = Vec::new();
        let mut params = ReadParams {
            name: name.into(),
            path: None,
            artifact_version: None,
            cursor: None,
        };
        loop {
            let piece = read_piece(client, &params).unwrap();
            joined.extend_from_slice(piece.text.as_bytes());
            if piece.next_cursor.is_empty() {
                return joined;
            }
            params.cursor = Some(piece.next_cursor);
        }
    }

    #[test]
    fn the_pieces_of_a_read_join_into_the_bytes_recall_read_writes() {
        let mut long = "\u{feff}".as_bytes().to_vec();
        long.extend(std::iter::repeat_n(b'a', 65_531));
        long.extend("\u{1F600} and the tail".as_bytes());
        let gone = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let client = file_service(vec![("doc", long.clone()), ("empty", Vec::new())], gone.clone());
        let dir = crate::scratch("read-out");
        for name in ["doc", "empty"] {
            let out = dir.join(format!("{name}.md"));
            client.read_file_to(name, None, None, &out).unwrap();
            assert_eq!(read_all(&client, name), std::fs::read(&out).unwrap(), "{name}");
        }
        let first = read_piece(
            &client,
            &ReadParams {
                name: "doc".into(),
                path: None,
                artifact_version: None,
                cursor: None,
            },
        )
        .unwrap();
        assert_eq!(first.text.len(), 65_534);
        gone.store(true, std::sync::atomic::Ordering::SeqCst);
        let error = read_piece(
            &client,
            &ReadParams {
                name: "doc".into(),
                path: None,
                artifact_version: None,
                cursor: Some(first.next_cursor),
            },
        )
        .unwrap_err();
        assert!(error.to_string().contains("read it again from the start"), "{error}");

        let empty = ReadParams {
            name: "empty".into(),
            path: None,
            artifact_version: None,
            cursor: None,
        };
        let error = read_piece(&client, &empty).unwrap_err();
        assert!(error.to_string().contains("no file notes.md"), "{error}");
    }

    #[test]
    fn a_refused_read_leaves_the_out_file_as_it_was() {
        let gone = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
        let client = file_service(vec![("doc", b"new".to_vec())], gone);
        let dir = crate::scratch("read-refused");
        let out = dir.join("notes.md");
        std::fs::write(&out, "kept").unwrap();
        assert!(client.read_file_to("doc", Some("notes.md"), None, &out).is_err());
        assert_eq!(std::fs::read_to_string(&out).unwrap(), "kept");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    }

    #[test]
    fn a_destination_with_a_250_byte_name_downloads() {
        let gone = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let client = file_service(vec![("doc", b"served".to_vec())], gone);
        let dir = crate::scratch("read-long-name");
        let out = dir.join("n".repeat(250));
        client.read_file_to("doc", Some("notes.md"), None, &out).unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), b"served");
    }

    fn tool_over(endpoint: String) -> Recall {
        Recall::connected(
            false,
            std::sync::Arc::new(move || {
                Ok(api::Client::new(crate::config::Config {
                    endpoint: endpoint.clone(),
                    token: "read-token".into(),
                }))
            }),
        )
    }

    async fn read_call(tool: &Recall, version: Option<i64>, cursor: Option<String>) -> Result<Value, String> {
        let params = ReadParams {
            name: "doc".into(),
            path: None,
            artifact_version: version,
            cursor,
        };
        tool.read(Parameters(params))
            .await
            .map(|text| serde_json::from_str(&text).unwrap())
    }

    fn cursor_of(piece: &Value) -> Option<String> {
        Some(piece["nextCursor"].as_str().unwrap().to_string())
    }

    #[tokio::test]
    async fn the_read_tool_keeps_both_pins_across_replace_trim_recreate_and_a_new_owner() {
        let first: Vec<u8> = std::iter::repeat_n(b'a', 70_000).collect();
        let held = std::sync::Arc::new(std::sync::Mutex::new(Held {
            artifact_id: "inc-1".into(),
            current: 3,
            versions: vec![(3, first.clone())],
        }));
        let tool = tool_over(revision_service(held.clone()));

        let opened = read_call(&tool, None, None).await.unwrap();
        held.lock().unwrap().current = 4;
        held.lock().unwrap().versions.insert(0, (4, vec![b'b'; 70_000]));
        let rest = read_call(&tool, None, cursor_of(&opened)).await.unwrap();
        let joined = format!("{}{}", opened["text"].as_str().unwrap(), rest["text"].as_str().unwrap());
        assert_eq!(joined.as_bytes(), first.as_slice());
        assert_eq!(rest["nextCursor"], "");

        let kept = read_call(&tool, Some(3), None).await.unwrap();
        held.lock().unwrap().versions.retain(|(version, _)| *version != 3);
        let trimmed = read_call(&tool, None, cursor_of(&kept)).await.unwrap_err();
        assert!(trimmed.contains("read it again from the start"), "{trimmed}");

        let current = read_call(&tool, None, None).await.unwrap();
        *held.lock().unwrap() = Held {
            artifact_id: "inc-2".into(),
            current: 4,
            versions: vec![(4, vec![b'c'; 70_000])],
        };
        let recreated = read_call(&tool, None, cursor_of(&current)).await.unwrap_err();
        assert!(recreated.contains("read it again from the start"), "{recreated}");

        let mine = read_call(&tool, None, None).await.unwrap();
        *held.lock().unwrap() = Held {
            artifact_id: "inc-of-another-owner".into(),
            current: 4,
            versions: vec![(4, vec![b'x'; 70_000])],
        };
        let moved = read_call(&tool, None, cursor_of(&mine)).await.unwrap_err();
        assert!(
            moved.contains("read it again from the start") && !moved.contains('x'),
            "{moved}"
        );
    }

    #[tokio::test]
    async fn a_cursor_naming_an_empty_file_is_refused() {
        let held = std::sync::Arc::new(std::sync::Mutex::new(Held {
            artifact_id: "inc-1".into(),
            current: 1,
            versions: vec![(1, vec![b'a'; 100])],
        }));
        let tool = tool_over(revision_service(held));
        let forged = encode_cursor(&ReadCursor {
            artifact_id: "inc-1".into(),
            artifact_version: 1,
            path: "notes.md".into(),
            offset: 0,
            bytes: 0,
            content_type: "text/markdown".into(),
        })
        .unwrap();
        let refused = read_call(&tool, None, Some(forged)).await.unwrap_err();
        assert!(refused.contains("cursor is malformed"), "{refused}");
    }

    #[test]
    fn review_tools_take_the_contract_s_names() {
        assert_eq!(required("recall_read"), ["name"]);
        assert_eq!(required("recall_revert"), ["artifactVersion", "name"]);
        assert_eq!(required("recall_comment"), ["body", "name"]);
        assert_eq!(
            required("recall_comment_status"),
            ["artifactCommentId", "name", "status"]
        );
        let text = schema("recall_comment_status").to_string();
        for status in ["Open", "Resolved"] {
            assert!(text.contains(&format!("\"{status}\"")), "{status} in {text}");
        }
    }
}
