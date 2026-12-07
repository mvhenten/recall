use crate::config::Config;
use crate::transcripts::Appended;
use anyhow::{Context, Result, bail};
use jiff::Timestamp;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use ureq::http::Response;
use ureq::{Agent, RequestBuilder};

/// A business date as `/v2` writes one: an instant carrying its offset. Everything this host keeps
/// is epoch milliseconds, so the two readings live here and nowhere else. A number no instant can
/// be read out of is corrupt local state: reading it as the epoch would archive 1970 as the date
/// the session ran, which nothing downstream could tell from a session that really did.
pub fn written(ms: i64) -> Result<String> {
    Ok(Timestamp::from_millisecond(ms)
        .with_context(|| format!("{ms} is no instant this host can write as a date"))?
        .to_string())
}

mod iso {
    use super::{Deserializer, Serializer, Timestamp, written};
    use serde::Deserialize;

    pub fn serialize<S: Serializer>(ms: &i64, out: S) -> Result<S::Ok, S::Error> {
        out.serialize_str(&written(*ms).map_err(serde::ser::Error::custom)?)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(read: D) -> Result<i64, D::Error> {
        let text = String::deserialize(read)?;
        text.parse::<Timestamp>()
            .map(|at| at.as_millisecond())
            .map_err(serde::de::Error::custom)
    }
}

/// The words `/v2` writes an enum in, and the ones this host has always read them as. A clap flag,
/// a markdown frontmatter and a memory file all say `project`, so the case the wire carries is
/// turned here rather than at every place that prints one.
fn capitalised(word: &str) -> String {
    let lowered = word.to_lowercase();
    let mut chars = lowered.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

fn lowered<'de, D: Deserializer<'de>>(read: D) -> Result<String, D::Error> {
    Ok(String::deserialize(read)?.to_lowercase())
}

/// How a session's mode reads on the wire, where "the host could not tell" is a word of its own
/// rather than an empty string.
fn mode_out(mode: &str) -> &'static str {
    match mode {
        "interactive" => "Interactive",
        "headless" => "Headless",
        _ => "Unknown",
    }
}

fn mode_in<'de, D: Deserializer<'de>>(read: D) -> Result<String, D::Error> {
    let mode = String::deserialize(read)?;
    Ok(match mode.as_str() {
        "Interactive" => "interactive".to_string(),
        "Headless" => "headless".to_string(),
        _ => String::new(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Memory {
    pub memory_id: String,
    #[serde(rename = "memoryName")]
    pub name: String,
    pub description: String,
    #[serde(rename = "type", deserialize_with = "lowered")]
    pub kind: String,
    pub body: String,
    pub tags: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub recall_count: i64,
}

#[derive(Debug, Serialize)]
pub struct SaveBody<'a> {
    pub description: &'a str,
    #[serde(rename = "type")]
    pub kind: &'a str,
    pub body: &'a str,
    pub tags: &'a [String],
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub memory: Memory,
    pub created: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub score: f64,
    pub memory: Memory,
    #[serde(default)]
    pub in_scope: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub memories: Vec<Memory>,
    pub next_cursor: String,
}

#[derive(Deserialize)]
struct Single {
    memory: Memory,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub name: String,
    pub url: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    pub description: String,
    pub read: String,
    pub write: String,
    pub file_count: i64,
    pub bytes: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_writer: String,
    /// The incarnation of the name, which a replace keeps and an unpublish and a recreate change.
    /// A service older than versions sends neither of these two.
    #[serde(default)]
    pub artifact_id: String,
    #[serde(default)]
    pub artifact_version: i64,
    #[serde(default)]
    pub share_count: i64,
    /// The artifact's live shares, present only where the listing was asked for them. It is what
    /// `recall shares` with no name reads, so sharing needs no collection of its own.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shares: Vec<Share>,
}

/// Who one share admits, read straight off the `mode` the service discriminates its union on. A
/// link share carries no address: the token is printed once by the call that mints it and the
/// service holds only its hash.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum Audience {
    Link,
    Email { address: String },
}

/// One grant of read access to one artifact.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Share {
    #[serde(flatten)]
    pub audience: Audience,
    pub share_id: String,
    pub name: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub last_used_at: i64,
    pub uses: i64,
}

/// What one share answers. `address` is the whole address a recipient opens, printed on this one
/// response; `replaced` says a link share was already there and its token is now dead, and
/// `renewed` says the address already held a live share and its expiry moved instead.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shared {
    pub share: Share,
    pub address: String,
    #[serde(default)]
    pub replaced: bool,
    #[serde(default)]
    pub renewed: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Shares {
    pub shares: Vec<Share>,
    #[serde(default)]
    pub invites: Vec<Invite>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Revoked {
    pub revoked: i64,
    pub shares: Vec<Share>,
    #[serde(default)]
    pub invites: Vec<Invite>,
}

/// One account invited to read and comment on an artifact through the API. Invites are listed
/// apart from shares, so a share count never includes them.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invite {
    pub artifact_invite_id: String,
    pub name: String,
    pub address: String,
    pub created_at: i64,
    pub expires_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Invited {
    pub invite: Invite,
    pub renewed: bool,
    pub invites: Vec<Invite>,
}

/// Which shares a revoke names, which is exactly one of the four.
#[derive(Debug)]
pub enum Unshare {
    Link,
    Email(String),
    Invite(String),
    All,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VersionFile {
    pub path: String,
    pub bytes: i64,
    pub content_type: String,
}

/// One kept version of an artifact, the current one included. The entry file comes first.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub name: String,
    pub artifact_version: i64,
    #[serde(rename = "type")]
    pub kind: String,
    pub files: Vec<VersionFile>,
    pub bytes: i64,
    pub last_writer: String,
    pub created_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Versions {
    pub versions: Vec<Version>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    pub artifact_comment_id: String,
    pub name: String,
    pub artifact_version: i64,
    pub body: String,
    pub author_user_id: String,
    pub author_email: String,
    pub author_device: String,
    pub status: String,
    pub reply_count: i64,
    pub reply_cursor: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// A quoted passage, as a W3C TextQuoteSelector on one file of the comment's version.
#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Quote {
    /// The file the passage is in.
    pub path: String,
    /// The passage itself.
    pub exact: String,
    /// The text just before the passage, or empty.
    pub prefix: String,
    /// The text just after the passage, or empty.
    pub suffix: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Anchor {
    pub artifact_comment_id: String,
    pub path: String,
    pub exact: String,
    pub prefix: String,
    pub suffix: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    pub artifact_comment_reply_id: String,
    pub artifact_comment_id: String,
    pub body: String,
    pub author_user_id: String,
    pub author_email: String,
    pub author_device: String,
    pub created_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentPage {
    pub comments: Vec<Comment>,
    pub anchors: Vec<Anchor>,
    pub replies: Vec<Reply>,
    pub next_cursor: String,
    pub total: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyPage {
    pub replies: Vec<Reply>,
    pub next_cursor: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CommentPosted {
    pub comment: Comment,
    pub anchors: Vec<Anchor>,
}

/// What a comment listing asks for. Each field passes straight to `GET .../comments`.
#[derive(Debug, Default)]
pub struct CommentQuery {
    pub version: Option<i64>,
    pub status: Option<String>,
    pub limit: Option<u32>,
    pub cursor: String,
}

/// One file of one version of one incarnation, and the byte range of it to read. Every field
/// but the name and the path is optional, and the service reads the current version without one.
#[derive(Debug, Default)]
pub struct FileRead<'a> {
    pub name: &'a str,
    pub path: &'a str,
    pub version: Option<i64>,
    pub artifact_id: Option<&'a str>,
    pub range: Option<(u64, u64)>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactPage {
    pub artifacts: Vec<Artifact>,
    pub next_cursor: String,
    pub total: i64,
    pub cut: bool,
}

#[derive(Debug, Deserialize)]
struct Adopted {
    adopted: i64,
}

/// What one publish sends. Every field is filled in by the caller rather than inferred by the
/// service, which is what makes a republish naming no title replace the old title with the name.
#[derive(Debug)]
pub struct PublishInput {
    pub name: String,
    pub kind: String,
    pub title: String,
    pub description: String,
    pub read: String,
    pub write: String,
    pub replace: bool,
    pub files: Vec<PathBuf>,
}

/// What a listing is asked for. Each field passes straight to `GET /v2/artifacts`.
#[derive(Debug, Default)]
pub struct ArtifactQuery {
    pub query: String,
    pub kind: String,
    pub sort: String,
    pub limit: Option<u32>,
    pub cursor: String,
    /// Returns each row's shares instead of its count, which is what `recall shares` with no name
    /// walks cursor to cursor.
    pub shares: bool,
}

/// What one publish answers. `owned_by_another` says the name belongs to another account of this
/// recall, which published it with `write: account`; the publish went through and rewrote that
/// artifact's title and both its permissions, so the caller is told whose name they wrote under
/// rather than reading a URL that looks like their own.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Published {
    pub artifact: Artifact,
    #[serde(default)]
    pub owned_by_another: bool,
}

/// What a search answers with. `count` and `scopes` cover every match; `results` is the first page
/// of the ranking. A caller reading a count in the hundreds narrows with a scope it was told about
/// rather than paging blind.
#[derive(Debug, Serialize, Deserialize)]
pub struct SearchResult {
    pub count: u32,
    pub results: Vec<Hit>,
    pub scopes: Vec<ScopeCount>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ScopeCount {
    pub scope: String,
    pub count: u32,
}

/// What the prompt hook asks for: a handful of memories, without their bodies, ranked with the
/// ambient scope first.
#[derive(Debug, Serialize, Deserialize)]
pub struct InjectResult {
    pub hits: Vec<Injected>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Injected {
    pub score: f64,
    #[serde(rename = "memoryName")]
    pub name: String,
    #[serde(rename = "type", deserialize_with = "lowered")]
    pub kind: String,
    pub tags: Vec<String>,
    pub description: String,
    pub in_scope: bool,
}

/// What a search asks for. An empty `scope` searches every memory, which is the default; an empty
/// `prefer_scope` ranks on score alone.
pub struct SearchRequest<'a> {
    pub query: &'a str,
    pub scope: &'a [String],
    pub prefer_scope: &'a [String],
    pub limit: u32,
    pub min_score: f64,
    pub mode: &'a str,
}

pub struct InjectRequest<'a> {
    pub query: &'a str,
    pub prefer_scope: &'a [String],
    pub limit: u32,
    pub min_score: f64,
}

pub const MAX_INBOX_ID: u64 = 9_007_199_254_740_991;

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct InboxPost {
    /// Nonblank caller-supplied label, never authorization; at most 64 UTF-8 bytes.
    #[schemars(length(min = 1, max = 64))]
    pub sender: String,
    /// Nonblank subject, at most 160 UTF-8 bytes.
    #[schemars(length(min = 1, max = 160))]
    pub subject: String,
    /// Nonblank body, at most 4096 UTF-8 bytes.
    #[schemars(length(min = 1, max = 4096))]
    pub body: String,
    /// Absolute HTTPS URL, at most 2048 UTF-8 bytes.
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "inbox_link")]
    #[schemars(
        with = "String",
        length(max = 2048),
        regex(pattern = "^[hH][tT][tT][pP][sS]://[^/\\s]+")
    )]
    pub link: Option<String>,
    /// A question is one an agent waits on an answer to. Defaults to message.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<InboxKind>,
    /// The caller's session for party resolution. On a question it is also the wake address.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(length(min = 1, max = 64))]
    pub session_id: Option<String>,
    /// The retained message this one replies to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 1, max = 9_007_199_254_740_991_u64))]
    pub reply_to: Option<u64>,
    /// Up to six answer texts offered by a question.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(length(max = 6), inner(length(min = 1, max = 200)))]
    pub options: Option<Vec<String>>,
    /// Whether a reply to a question is its answer or a reply. When omitted, a reply to an open, unanswered question is its answer when the caller is its target, or a chat agent on a question to You, and a reply otherwise.
    #[serde(default, rename = "as", skip_serializing_if = "Option::is_none")]
    pub as_: Option<InboxReplyAs>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
#[serde(rename_all = "lowercase")]
pub enum InboxKind {
    #[default]
    Message,
    Question,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
#[serde(rename_all = "lowercase")]
pub enum InboxReplyAs {
    Answer,
    Reply,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct InboxThreadQuery {
    /// The inbox message id.
    #[schemars(range(min = 1, max = 9_007_199_254_740_991_u64))]
    pub id: u64,
    /// The caller's session for party resolution.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(length(min = 1, max = 64))]
    pub session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ThreadArchive {
    /// Distinct question ids.
    #[schemars(length(min = 1, max = 100), inner(range(min = 1, max = 9_007_199_254_740_991_u64)), extend("uniqueItems" = true))]
    pub ids: Vec<u64>,
    pub archived: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(length(min = 1, max = 64))]
    pub session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ThreadDelete {
    /// Distinct question ids.
    #[schemars(length(min = 1, max = 100), inner(range(min = 1, max = 9_007_199_254_740_991_u64)), extend("uniqueItems" = true))]
    pub ids: Vec<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(length(min = 1, max = 64))]
    pub session_id: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ThreadListQuery {
    #[arg(long = "box", value_enum)]
    pub r#box: ThreadBox,
    #[arg(long)]
    pub about: Option<String>,
    #[arg(long, value_parser = ["You", "Session", "ChatAgent"])]
    pub target_kind: Option<String>,
    #[arg(long)]
    pub target_id: Option<String>,
    #[arg(long)]
    pub q: Option<String>,
    #[arg(long, num_args = 0..=1, default_missing_value = "true")]
    pub unread: Option<bool>,
    #[arg(long)]
    #[serde(rename = "session_id")]
    #[schemars(length(min = 1, max = 64))]
    pub session_id: Option<String>,
    #[arg(long)]
    #[schemars(length(max = 2048))]
    pub cursor: Option<String>,
    #[arg(long, value_parser = clap::value_parser!(u32).range(1..=100))]
    #[schemars(range(min = 1, max = 100))]
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
#[serde(rename_all = "kebab-case")]
pub enum ThreadBox {
    ToMe,
    FromMe,
    Answered,
    Archived,
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
#[value(rename_all = "PascalCase")]
pub enum ItemLevel {
    Epic,
    Story,
    Task,
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
#[value(rename_all = "PascalCase")]
pub enum ItemState {
    Open,
    Blocked,
    DoneMet,
    DoneDropped,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(deny_unknown_fields)]
pub struct ItemListQuery {
    #[arg(long, value_enum)]
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<ItemLevel>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(length(max = 2000))]
    q: Option<String>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<String>,
    #[arg(long, value_enum)]
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<ItemState>,
    #[arg(long, num_args = 0..=1, default_missing_value = "true")]
    #[serde(skip_serializing_if = "Option::is_none")]
    stalled: Option<bool>,
    #[arg(long, num_args = 0..=1, default_missing_value = "true")]
    #[serde(skip_serializing_if = "Option::is_none")]
    questions: Option<bool>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    project: Option<String>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(length(max = 2048))]
    cursor: Option<String>,
    /// Session context. Item lists are account-wide.
    #[arg(long)]
    #[serde(skip_serializing)]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateItemRequest {
    #[command(subcommand)]
    item: ItemCreate,
    #[arg(skip)]
    #[serde(skip_serializing_if = "Option::is_none")]
    assignment: Option<ItemAssignment>,
    /// Your session ID.
    #[arg(long, global = true)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Subcommand)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
enum ItemCreate {
    Epic {
        title: String,
        #[arg(long)]
        end_condition: String,
    },
    Story {
        title: String,
        #[arg(long)]
        outcome: String,
        #[arg(long, default_value = "", value_name = "EPIC_ID")]
        parent: StoryParent,
    },
    Task {
        title: String,
        #[arg(long)]
        definition_of_done: String,
        #[arg(long = "parent", help = "Parent story or epic ID")]
        parent_item_id: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum StoryParent {
    None,
    Epic { epic_item_id: String },
}

impl From<&str> for StoryParent {
    fn from(id: &str) -> Self {
        if id.is_empty() {
            Self::None
        } else {
            Self::Epic {
                epic_item_id: id.into(),
            }
        }
    }
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Subcommand)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum ItemAssignment {
    Owner {
        #[command(subcommand)]
        owner: AssignmentOwner,
    },
    Foreman {
        #[arg(id = "foreman-session")]
        session_id: String,
    },
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Subcommand)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum AssignmentOwner {
    You,
    Session {
        #[arg(id = "owner-session")]
        session_id: String,
    },
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemTransition {
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    #[arg(value_enum)]
    to: Transition,
    #[arg(required_if_eq_any([("to", "block"), ("to", "drop")]))]
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
    /// Your session ID.
    #[arg(long)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
enum Transition {
    #[serde(rename = "Blocked")]
    Block,
    #[serde(rename = "Open")]
    Unblock,
    #[serde(rename = "DoneMet")]
    Meet,
    #[serde(rename = "DoneDropped")]
    Drop,
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
#[value(rename_all = "PascalCase")]
pub enum NoteKind {
    Supervisor,
    Choice,
    #[value(skip)]
    Decision,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoteCreate {
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    #[arg(long, value_enum)]
    kind: NoteKind,
    #[arg(skip)]
    pub text: String,
    #[arg(value_name = "TEXT", num_args = 1..)]
    #[serde(skip)]
    pub words: Vec<String>,
    /// Your session ID.
    #[arg(long)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
#[value(rename_all = "PascalCase")]
pub enum ReferenceType {
    Implements,
    Blocks,
    Reviews,
    Mentions,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReferenceAdd {
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    #[arg(long = "type", value_enum)]
    #[serde(rename = "type")]
    reference_type: ReferenceType,
    #[command(subcommand)]
    target: ReferencePick,
    /// Your session ID.
    #[arg(long, global = true)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Subcommand)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
enum ReferencePick {
    Item { item_id: String },
    Artifact { name: String },
    Issue { url: String },
    PullRequest { url: String },
    Doc { url: String },
    File { url: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
#[value(rename_all = "PascalCase")]
enum ProjectState {
    Open,
    Archived,
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, clap::ValueEnum)]
#[value(rename_all = "PascalCase")]
enum TimelineEntryKind {
    Note,
    Transition,
    Edit,
    Assignment,
    Reference,
    Bind,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectListQuery {
    #[arg(long, value_enum)]
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<ProjectState>,
    #[arg(long, value_enum)]
    #[serde(skip_serializing_if = "Option::is_none")]
    level: Option<ItemLevel>,
    /// Session context. Work reads are account-wide.
    #[arg(long)]
    #[serde(rename = "session_id", skip_serializing)]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemQuery {
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    pub item_id: String,
    /// Session context. Work reads are account-wide.
    #[arg(long)]
    #[serde(rename = "session_id", skip_serializing)]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemDetailQuery {
    /// The item's ID.
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    /// The question's ID.
    #[arg(long = "question", value_name = "ID")]
    #[serde(rename(serialize = "question"), default, skip_serializing_if = "Option::is_none")]
    #[schemars(with = "u64", range(min = 1, max = 9_007_199_254_740_991_u64))]
    question_id: Option<u64>,
    /// Your session ID.
    #[arg(skip)]
    #[serde(rename = "session_id", default, skip_serializing)]
    #[schemars(with = "String")]
    _session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimelineQuery {
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    #[arg(long, value_enum)]
    #[serde(skip_serializing_if = "Option::is_none")]
    entry: Option<TimelineEntryKind>,
    #[arg(long, value_enum)]
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<NoteKind>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    cursor: Option<String>,
    /// Session context. Work reads are account-wide.
    #[arg(long)]
    #[serde(rename = "session_id", skip_serializing)]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReferenceTargetQuery {
    #[arg(value_name = "QUERY")]
    q: String,
    #[arg(long = "type", value_enum)]
    #[serde(rename = "type")]
    #[serde(skip_serializing_if = "Option::is_none")]
    reference_type: Option<ReferenceType>,
    /// Session context. Work reads are account-wide.
    #[arg(long)]
    #[serde(rename = "session_id", skip_serializing)]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateProjectRequest {
    #[arg(value_name = "NAME")]
    name: String,
    /// Your session ID.
    #[arg(long)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchiveProjectRequest {
    #[arg(value_name = "PROJECT")]
    #[serde(skip_serializing)]
    project_id: String,
    /// Your session ID.
    #[arg(long)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AddProjectItemsRequest {
    #[arg(value_name = "PROJECT")]
    #[serde(skip_serializing)]
    project_id: String,
    #[arg(value_name = "ITEM", num_args = 1..)]
    item_ids: Vec<String>,
    /// Your session ID.
    #[arg(long)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoveProjectItemRequest {
    #[arg(value_name = "PROJECT")]
    #[serde(skip_serializing)]
    project_id: String,
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    /// Your session ID.
    #[arg(long)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemPatch {
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    #[arg(long, value_enum)]
    kind: ItemLevel,
    #[arg(long)]
    item_version: i64,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    definition_of_done: Option<String>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    parent_item_id: Option<String>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    outcome: Option<String>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<StoryParent>,
    #[arg(long)]
    #[serde(skip_serializing_if = "Option::is_none")]
    end_condition: Option<String>,
    /// Your session ID.
    #[arg(long)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignItemRequest {
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    #[command(subcommand)]
    assignment: ItemAssignment,
    /// Your session ID.
    #[arg(long, global = true)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoveReferenceRequest {
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    #[arg(value_name = "REFERENCE")]
    #[serde(skip_serializing)]
    reference_id: String,
    /// Your session ID.
    #[arg(long)]
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WorkColumnsQuery {
    /// Your session ID.
    #[serde(rename = "session_id")]
    _session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemPlacement {
    /// The item's ID.
    #[serde(skip_serializing)]
    item_id: String,
    /// The board column's ID.
    column_id: String,
    /// The item's current version.
    item_version: i64,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnCreate {
    /// The column's name.
    #[schemars(length(min = 1, max = 40))]
    name: String,
    /// The class of items the column holds.
    holds: ColumnHolds,
    /// Insert after this column ID. Omit to insert first.
    #[serde(skip_serializing_if = "Option::is_none")]
    after: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub enum ColumnHolds {
    Open,
    Done,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnRename {
    /// The board column's ID.
    #[serde(skip_serializing)]
    pub column_id: String,
    /// The column's name.
    #[schemars(length(min = 1, max = 40))]
    name: String,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnHide {
    /// The board column's ID.
    #[serde(skip_serializing)]
    pub column_id: String,
    /// True to hide the column, false to show it.
    hidden: bool,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnsReorder {
    /// Every column ID exactly once, including hidden columns, in the new order.
    column_ids: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema, clap::Args)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AskQuestion {
    /// The item's ID.
    #[arg(value_name = "ITEM")]
    #[serde(skip_serializing)]
    item_id: String,
    #[arg(skip)]
    #[schemars(length(min = 1, max = 4096))]
    pub text: String,
    #[arg(value_name = "TEXT", num_args = 1..)]
    #[serde(skip)]
    pub words: Vec<String>,
    #[arg(long = "option")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(with = "Vec<String>", length(max = 6), inner(length(min = 1, max = 200)))]
    options: Option<Vec<String>>,
    #[arg(skip)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(with = "AskTarget")]
    target: Option<AskTarget>,
    /// Your session ID.
    #[arg(long)]
    #[serde(rename(deserialize = "session_id"), default, skip_serializing_if = "Option::is_none")]
    #[schemars(with = "String")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(tag = "kind", rename_all_fields = "camelCase", deny_unknown_fields)]
enum AskTarget {
    You,
    Session { session_id: String },
    ChatAgent { client_id: String, client_name: String },
    ItemOwner,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnswerQuestion {
    /// The item's ID.
    #[serde(skip_serializing)]
    item_id: String,
    /// The question's ID.
    #[serde(skip_serializing)]
    #[schemars(range(min = 1, max = 9_007_199_254_740_991_u64))]
    question_id: u64,
    #[schemars(length(min = 1, max = 4096))]
    text: String,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), default, skip_serializing_if = "Option::is_none")]
    #[schemars(with = "String")]
    session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WithdrawQuestion {
    /// The item's ID.
    #[serde(skip_serializing)]
    item_id: String,
    /// The question's ID.
    #[serde(skip_serializing)]
    #[schemars(range(min = 1, max = 9_007_199_254_740_991_u64))]
    question_id: u64,
    /// Your session ID.
    #[serde(rename(deserialize = "session_id"), default, skip_serializing_if = "Option::is_none")]
    #[schemars(with = "String")]
    session_id: Option<String>,
}

fn inbox_link<'de, D: Deserializer<'de>>(read: D) -> Result<Option<String>, D::Error> {
    String::deserialize(read).map(Some)
}

fn inbox_limit() -> u32 {
    10
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct InboxQuery {
    /// Unread ids greater than this cursor. Reconnect from 0 to recover the backlog.
    #[serde(default)]
    #[schemars(range(min = 0, max = 9_007_199_254_740_991_u64))]
    pub after: u64,
    #[serde(default = "inbox_limit")]
    #[schemars(range(min = 1, max = 20))]
    pub limit: u32,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(untagged, deny_unknown_fields)]
#[schemars(extend("type" = "object"))]
pub enum InboxRead {
    One {
        /// Positive JSON safe integer id to acknowledge.
        #[schemars(range(min = 1, max = 9_007_199_254_740_991_u64))]
        id: u64,
    },
    Through {
        /// Acknowledge retained unread ids at or below this JSON safe integer cursor.
        #[schemars(range(min = 0, max = 9_007_199_254_740_991_u64))]
        up_to: u64,
    },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxMessage {
    pub id: u64,
    pub sender: String,
    pub subject: String,
    pub body: String,
    pub link: Option<String>,
    #[serde(default)]
    pub kind: InboxKind,
    #[serde(default)]
    pub reply_to: Option<u64>,
    #[serde(default)]
    pub session_id: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
    pub read_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub answer_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub withdrawn_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archived: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reader_role: Option<InboxReaderRole>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unread: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize)]
pub enum InboxReaderRole {
    Sender,
    Target,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct InboxPosted {
    pub message: InboxMessage,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct InboxThread {
    pub message: InboxMessage,
    pub replies: Vec<InboxMessage>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkBrief {
    pub item_id: String,
    pub text: String,
    pub omitted_choice_notes: u32,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxPage {
    pub messages: Vec<InboxMessage>,
    pub next_cursor: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct InboxReadResult {
    pub updated: u32,
}

pub struct Client {
    agent: Agent,
    config: Config,
}

fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (byte as char).to_string(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

const MAX_NAME_LENGTH: usize = 100;

/// The cursor the service sends is what ends the walk through every share, so the walk is bounded
/// rather than trusting it to empty.
const MAX_SHARE_PAGES: usize = 100;

/// An artifact holds at most 1,000 comments and a comment 100 replies, so 50 a page reaches the
/// end of either well inside this many reads.
const MAX_REVIEW_PAGES: usize = 40;

/// The service names an artifact by a kebab-case slug of at most 100 characters: lower case, every run
/// of anything else a single dash.
fn slug(text: &str) -> String {
    let mut name = text
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .split('-')
        .filter(|part| !part.is_empty())
        .collect::<Vec<&str>>()
        .join("-");
    name.truncate(MAX_NAME_LENGTH);
    name.trim_end_matches('-').to_string()
}

/// An artifact is published under the name the caller gave, or the name of the first file it was
/// written to. Both go through the same slug, so neither reaches the service in a shape it refuses.
pub fn artifact_name(path: &Path, given: Option<&str>) -> Result<String> {
    let source = match given {
        Some(given) => given.to_string(),
        None if path.is_dir() => path
            .canonicalize()
            .ok()
            .and_then(|dir| dir.file_name().map(|name| name.to_string_lossy().into_owned()))
            .unwrap_or_default(),
        None => path.file_stem().unwrap_or_default().to_string_lossy().into_owned(),
    };
    let name = slug(&source);
    if name.is_empty() {
        bail!("{source:?} holds no letter or digit to name an artifact by");
    }
    Ok(name)
}

#[derive(Deserialize)]
struct Refusal {
    error: String,
}

/// The refusal the service named, where it named one. Every refusal it sends carries an `error`
/// the reader is meant to act on — which name is taken, when it was last written, what to pass
/// instead — and that string is printed as it stands rather than the JSON around it. A refusal
/// from the edge rather than the service names nothing, and reads as whatever it sent.
fn refused(text: &str) -> Option<String> {
    match serde_json::from_str::<Refusal>(text) {
        Ok(refusal) if !refusal.error.is_empty() => Some(refusal.error),
        _ => None,
    }
}

fn check(mut response: Response<ureq::Body>, what: &str) -> Result<Response<ureq::Body>> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let text = response.body_mut().read_to_string().unwrap_or_default();
    let named = refused(&text);
    let message = named.clone().unwrap_or_else(|| text.trim().to_string());
    if status.is_server_error() {
        bail!("{what} failed: the recall service had an error ({status}): {message}");
    }
    let hint = match status.as_u16() {
        300..=399 => "; Cloudflare Access redirected the call, check RECALL_ENDPOINT",
        401 | 403 if named.is_none() => "; run recall login",
        _ => "",
    };
    bail!("{what} failed with {status}: {message}{hint}")
}

/// The bytes one append crosses as, which is what the sender weighs against the ceiling the
/// service answers 413 with. It is built here and nowhere else because `send_json` writes pretty
/// JSON: a thousand records carry a line break and four spaces each that nothing on this side ever
/// counted, so an append weighed under the ceiling went over it on the wire and the service
/// refused a file that could never be sent any other way.
pub fn append_body(file: &str, from: i64, records: &[String], closed: bool) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({ "file": file, "from": from, "records": records, "closed": closed }))
        .expect("an append of strings serializes")
}

/// What a digest put on a peek did. The service takes one answer per peek, and only from the
/// device the session runs on, so a peek that already holds a digest and a peek that is no longer
/// there are both answers to the call rather than faults: the summariser has nothing left to do
/// either way, and a host that reports them as failures reports a working peek as a broken one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wrote {
    Digest,
    Held,
    Gone,
}

/// An artifact runs to 64 MB, and a long session's transcript to several; neither fits in the
/// twenty seconds every other call gets.
const PUBLISH_TIMEOUT: Duration = Duration::from_secs(300);

fn agent_config() -> ureq::config::ConfigBuilder<ureq::typestate::AgentScope> {
    Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_global(Some(Duration::from_secs(20)))
        .http_status_as_error(false)
        .max_redirects(0)
}

fn agent() -> Agent {
    agent_config().build().into()
}

#[derive(Debug, Deserialize)]
pub struct DeviceStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Deserialize)]
struct GrantError {
    error: String,
    #[serde(default)]
    error_description: String,
}

#[derive(Deserialize)]
struct Granted {
    access_token: String,
}

pub enum Poll {
    Granted(String),
    Pending,
    SlowDown,
    Denied,
    Expired,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub device_id: String,
    pub name: String,
    /// The machine this login was made from.
    pub host: String,
    /// The name to print for that machine: the label its owner gave it on the dashboard, and the
    /// machine's own name where it carries none. It is never empty.
    pub host_label: String,
    pub created_at: i64,
    pub last_used_at: i64,
    pub current: bool,
}

// The fields of a usage reading the markdown prints. `--json` prints the service's own document
// and never passes through these, so a field the service adds reaches it unchanged.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenSplit {
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_write_tokens: i64,
    pub total_tokens: i64,
    pub cache_hit_rate: f64,
}

#[derive(Deserialize)]
pub struct ModelUsage {
    pub model: String,
    #[serde(flatten)]
    pub split: TokenSplit,
    pub cost: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenReport {
    #[serde(flatten)]
    pub split: TokenSplit,
    pub cost: Option<f64>,
    pub cost_is_floor: bool,
    pub unpriced_models: Vec<String>,
}

#[derive(Deserialize)]
pub struct UsageCounts {
    #[serde(flatten)]
    pub report: TokenReport,
    pub turns: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageTotals {
    #[serde(flatten)]
    pub counts: UsageCounts,
    pub estimated_turn_ms: i64,
    pub open_ms: i64,
}

#[derive(Deserialize)]
pub struct UsageBucket {
    pub bucket: String,
    #[serde(flatten)]
    pub counts: UsageCounts,
}

#[derive(Deserialize)]
pub struct UsageRepo {
    pub repo: String,
    #[serde(flatten)]
    pub totals: UsageTotals,
}

#[derive(Deserialize)]
pub struct UsageReport {
    pub from: String,
    pub to: String,
    pub period: String,
    pub repo: Option<String>,
    pub totals: UsageTotals,
    pub buckets: Vec<UsageBucket>,
    pub repos: Vec<UsageRepo>,
    pub models: Vec<ModelUsage>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionUsage {
    pub session_id: String,
    pub name: String,
    pub host: String,
    pub cwd: String,
    pub repo: String,
    pub started_at: String,
    pub last_activity_at: String,
    pub estimated_turn_ms: Option<i64>,
    pub open_ms: Option<i64>,
    pub running: bool,
    pub turns: i64,
    #[serde(flatten)]
    pub report: TokenReport,
}

#[derive(Deserialize)]
pub struct SessionUsageList {
    pub from: String,
    pub to: String,
    pub repo: Option<String>,
    pub sessions: Vec<SessionUsage>,
}

/// The arguments the two usage readings share, each crossing only where it was given.
#[derive(Debug, Default, clap::Args)]
pub struct UsageWindow {
    #[arg(
        long,
        help = "First UTC day to count, as an ISO 8601 date or time, or epoch ms. Defaults to 30 days back. Omit both dates with session-usage to count whole sessions."
    )]
    pub from: Option<String>,
    #[arg(long, help = "Last UTC day to count, inclusive; defaults to today")]
    pub to: Option<String>,
    #[arg(
        long,
        help = "Count only this repository, as recorded (repo:github.com/owner/project) or by an unambiguous tail of it, such as owner/project"
    )]
    pub repo: Option<String>,
}

#[derive(Deserialize)]
struct Devices {
    devices: Vec<Device>,
}

/// A service too old to name a kind sends news, which is what every message was before orders.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    News,
    Order,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::News => "news",
            Kind::Order => "order",
        }
    }
}

/// What the service made of a send. News is published to whoever was attached and nothing more is
/// owed, which is a `Fanout`. An order names the session that took it, and `reason` is what the
/// sender is told when none did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Outcome {
    Fanout,
    #[serde(rename_all = "camelCase")]
    Taken {
        session_id: String,
    },
    Untaken {
        reason: String,
    },
}

/// `to_session_id` is the one session the message is addressed to, or empty for every session the
/// host has registered.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub message_id: String,
    #[serde(default)]
    pub kind: Kind,
    pub to_device_id: String,
    pub to_session_id: String,
    pub from_device_id: String,
    /// The sending host as its owner names it, its label first; empty from a service too old to
    /// name a sender, and the header then falls back to the device id.
    #[serde(default)]
    pub from_host: String,
    /// The handle of the session that sent it, which `recall send` takes back verbatim; empty when
    /// the sender named no session.
    #[serde(default)]
    pub from_name: String,
    pub body: String,
    pub created_at: i64,
}

/// `outcome` is absent from a service that predates orders, which is the only thing that tells
/// such a service apart from one that answered.
#[derive(Debug, Serialize, Deserialize)]
pub struct Sent {
    pub message: Message,
    #[serde(default)]
    pub outcome: Option<Outcome>,
}

/// Whether a peek holds the digest its host was asked for. The state is the digest read as one of
/// two words, so the two can never disagree.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PeekState {
    Pending,
    Ready,
}

/// One peek of one session. A request carries no digest and reads `Pending`; the summariser on the
/// host that session runs on writes the digest, and the peek reads `Ready` from then on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Peek {
    pub peek_id: String,
    pub state: PeekState,
    pub digest: String,
    #[serde(with = "iso")]
    pub requested_at: i64,
}

/// What asking for a peek answered: the peek the service wrote, and what the bus made of handing it
/// to the host. `outcome` is absent from a service that predates peeks.
#[derive(Debug, Deserialize)]
pub struct Asked {
    pub peek: Peek,
    #[serde(default)]
    pub outcome: Option<Outcome>,
}

#[derive(Deserialize)]
struct Peeks {
    peeks: Vec<Peek>,
}

/// What a peek of one session answered: the session the target resolved to, and the peek as it
/// stood when the read back ended. The session id is what the caller holds that session by from
/// then on, since it is what `recall sessions --find` answers for whatever the caller typed.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Peeked {
    pub session_id: String,
    pub peek: Peek,
}

/// How many times a peek is read back before the caller is told it is still pending, covering the
/// whole of what a summariser takes rather than the middle of it; a host slower than the window is
/// read again by the next command.
pub const PEEK_READS: usize = 12;

pub const PEEK_WAIT: Duration = Duration::from_secs(2);

/// The peek an ask left to read back. A peek no host took is the mailbox's own reason and an
/// error: nothing is kept for a host that starts listening later, so there is nothing to read back
/// and the asker is told why rather than handed a request that never answers.
pub fn taken(asked: Asked, to: &str) -> Result<Peek> {
    if let Some(Outcome::Untaken { reason }) = &asked.outcome {
        bail!("no host took the peek of {to}: {reason}");
    }
    Ok(asked.peek)
}

/// Reads one peek back until it holds a digest, at most `PEEK_READS` times. The wait comes first
/// each time, since the host starts the summariser as it reads the frame and the digest is never
/// there the instant the ask answers. The one ask that answers with a digest already is the one
/// the service answered off a peek the session already held, and that is read back without
/// waiting at all. The peek the ask wrote is what this gives back where the digest never lands, so
/// a request still pending reads as the request it is.
pub fn read_back(
    asked: Peek,
    mut peeks: impl FnMut() -> Result<Vec<Peek>>,
    mut wait: impl FnMut(Duration),
) -> Result<Peek> {
    if asked.state == PeekState::Ready {
        return Ok(asked);
    }
    let mut held = asked;
    for _ in 0..PEEK_READS {
        wait(PEEK_WAIT);
        let Some(read) = peeks()?.into_iter().find(|peek| peek.peek_id == held.peek_id) else {
            return Ok(held);
        };
        if read.state == PeekState::Ready {
            return Ok(read);
        }
        held = read;
    }
    Ok(held)
}

/// Asks one session what it is doing and reads the answer back. `to` names a session the way
/// `recall send` names one: its handle, the name Claude Code gave it, or its session id. A host
/// reaches every session on it, which is not a question one summariser can answer, so it is
/// refused here rather than at the service.
///
/// The peek this gives back is the digest where the host wrote one within the read back, and the
/// pending request where it did not. The ask answers off a peek the session already holds where it
/// has one young enough, so a peek of a session someone peeked a moment ago costs no summarise and
/// no wait, and one asked while a summariser is still working waits on that run rather than
/// starting a second.
pub fn peek_session(client: &Client, to: &str, wait: impl FnMut(Duration)) -> Result<Peeked> {
    let target = resolve_target(&client.devices()?, || client.sessions(), to)?;
    if target.session_id.is_empty() {
        bail!("{to} names a host, and a peek asks one session; name a session as recall sessions prints it");
    }
    let asked = taken(client.ask_peek(&target.session_id)?, to)?;
    let peek = read_back(asked, || client.peeks(&target.session_id), wait)?;
    Ok(Peeked {
        session_id: target.session_id,
        peek,
    })
}

/// What `recall post` resolves an address to. The vocabulary is `recall send`'s, with the one word
/// the bus has no use for: the fleet, which is every host signed in as this user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Board {
    Fleet,
    Host(String),
    Session(String),
}

/// The word that addresses every host on the account. It is read before the device listing, so a
/// host that answers to `fleet` is posted to by its label or its device id.
pub const FLEET: &str = "fleet";

/// `to` is read exactly as `recall send` reads it — a device id, a host's name or its label, or a
/// session handle — with `fleet` naming the whole account. A fleet post costs no listing at all.
pub fn resolve_board_target(
    devices: &[Device],
    sessions: impl FnOnce() -> Result<Vec<Session>>,
    to: &str,
) -> Result<Board> {
    if to == FLEET {
        return Ok(Board::Fleet);
    }
    let target = resolve_target(devices, sessions, to)?;
    if target.session_id.is_empty() {
        return Ok(Board::Host(target.device_id));
    }
    Ok(Board::Session(target.session_id))
}

/// One message on the board. `from_host` and `from_name` are resolved where it was posted and ride
/// with it, exactly as a bus message's do, so a session reading one looks nothing up.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardMessage {
    pub message_id: String,
    pub scope: String,
    pub target: String,
    pub from_device_id: String,
    pub from_host: String,
    pub from_name: String,
    pub body: String,
    pub created_at: i64,
    pub expires_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardTaker {
    pub session_id: String,
    pub device_id: String,
    pub host: String,
    pub picked_up_at: i64,
}

/// A message as the board shows it. One still waiting carries no taker at all, so nothing can print
/// an empty session as the one that took it.
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum BoardEntry {
    Waiting {
        message: BoardMessage,
    },
    #[serde(rename_all = "camelCase")]
    Taken {
        message: BoardMessage,
        taken_by: BoardTaker,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BoardPage {
    entries: Vec<BoardEntry>,
    next_cursor: String,
}

#[derive(Deserialize)]
struct PickedUp {
    messages: Vec<BoardMessage>,
}

/// How many pages of the board one listing walks.
const MAX_BOARD_PAGES: usize = 20;

/// One Claude Code session on one of the hosts signed in as this user, as the service holds it.
/// `name` is the handle `recall send` takes to reach this one session, so the listing doubles as
/// an address book.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub session_id: String,
    pub name: String,
    /// The name Claude Code gave the session, which is what its owner calls it. Empty for a
    /// session whose transcript the service has not read a name out of yet.
    #[serde(default)]
    pub agent_name: String,
    /// The name its owner gave the session with `recall sessions --label`, which leads the other
    /// two. Empty for a session carrying none, and from a service too old to answer with one.
    #[serde(default)]
    pub label: String,
    pub device_id: String,
    pub host: String,
    /// The name to print for that host: its label where it carries one, and the host itself
    /// otherwise. It is never empty.
    pub host_label: String,
    pub cwd: String,
    pub repo: String,
    pub branch: String,
    pub commit: String,
    #[serde(with = "iso")]
    pub started_at: i64,
    #[serde(with = "iso")]
    pub last_activity_at: i64,
    pub prompts: i64,
    pub focus: crate::sessions::Focus,
    #[serde(deserialize_with = "mode_in")]
    pub mode: String,
    pub permission_mode: String,
    pub pid: i64,
    pub current: bool,
}

/// One session the account has on record, running or long over, as a lookup or a search gives it
/// back. `name` is the handle `recall send` takes and `agent_name` the name Claude Code gave the
/// session; either addresses it, as does the session id itself.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PastSession {
    pub session_id: String,
    pub name: String,
    #[serde(default)]
    pub agent_name: String,
    #[serde(default)]
    pub label: String,
    pub host: String,
    pub host_label: String,
    pub cwd: String,
    pub repo: String,
    pub branch: String,
    #[serde(with = "iso")]
    pub started_at: i64,
    #[serde(with = "iso")]
    pub last_activity_at: i64,
    pub estimated_turn_ms: Option<i64>,
    pub open_ms: Option<i64>,
    pub prompts: i64,
    pub focus: crate::sessions::Focus,
    pub running: bool,
}

/// One session a search found, and the stretch of its transcript that answered. The excerpt is
/// what the session said, verbatim.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionHit {
    pub session: PastSession,
    pub score: f64,
    pub excerpt: Excerpt,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Excerpt {
    pub speaker: String,
    pub text: String,
    #[serde(with = "iso")]
    pub at: i64,
}

/// One session and the transcript files the archive holds of it, which is everything a host needs
/// to put the session back on disk.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredSession {
    pub session: PastSession,
    pub files: Vec<HeldFile>,
    /// What has been asked of this session, newest first. A service that predates peeks answers
    /// with none.
    #[serde(default)]
    pub peeks: Vec<Peek>,
    /// How many sessions the name answered for. A name recurs, so more than one is ordinary and
    /// the most recently active is what came back; a caller writing to disk off that pick is told
    /// there was a choice.
    #[serde(default = "one")]
    pub matches: i64,
}

fn one() -> i64 {
    1
}

#[derive(Deserialize)]
struct SessionHits {
    hits: Vec<SessionHit>,
}

#[derive(Debug, Clone, Copy)]
pub struct SessionBody<'a> {
    pub host: &'a str,
    pub cwd: &'a str,
    pub repo: &'a str,
    pub spine_item: Option<&'a str>,
    pub provider_session_id: Option<&'a str>,
    pub agent_name: Option<&'a str>,
    pub branch: &'a str,
    pub commit: &'a str,
    pub started_at: i64,
    pub last_activity_at: i64,
    pub prompts: i64,
    pub focus: &'a crate::sessions::Focus,
    pub mode: &'a str,
    pub permission_mode: &'a str,
    pub pid: i64,
}

impl SessionBody<'_> {
    /// The record as `/v2` takes one: the two dates carrying their offsets, and a mode that names
    /// the reading the host could not make rather than leaving the field blank.
    fn sent(&self, focus: &crate::sessions::Focus) -> Result<serde_json::Value> {
        let mut body = serde_json::json!({
            "host": self.host,
            "cwd": self.cwd,
            "repo": self.repo,
            "branch": self.branch,
            "commit": self.commit,
            "startedAt": written(self.started_at)?,
            "lastActivityAt": written(self.last_activity_at)?,
            "prompts": self.prompts,
            "focus": focus,
            "mode": mode_out(self.mode),
            "permissionMode": self.permission_mode,
            "pid": self.pid,
        });
        if let Some(spine_item) = self.spine_item {
            body["spineItem"] = spine_item.into();
        }
        if let Some(provider_session_id) = self.provider_session_id {
            body["providerSessionId"] = provider_session_id.into();
        }
        if let Some(agent_name) = self.agent_name {
            body["agentName"] = agent_name.into();
        }
        Ok(body)
    }
}

#[derive(Deserialize)]
struct Sessions {
    sessions: Vec<Session>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryIds {
    session_ids: Vec<String>,
    next_cursor: String,
}

/// One of a session's transcript files as the archive holds it, said apart by the path that wrote
/// it. The two answer in places of different kinds — a stretch names a byte of the file on disk
/// and a record names a line of it, which redaction cannot move — so which of them holds a file is
/// what says whether a reader weighs its own copy in bytes or in records.
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "held", rename_all = "camelCase")]
pub enum HeldFile {
    /// `bytes` is what the archive stores and `through` is how far into the file on disk that
    /// reaches; the two differ because a stretch goes up redacted. `named` is whether every key
    /// behind the reach names both ends of the span it holds, and reads as false where the service
    /// does not say — the reading that stops rather than the one that writes a local transcript
    /// over.
    Bytes {
        file: String,
        bytes: i64,
        through: i64,
        #[serde(default)]
        named: bool,
    },
    /// `bytes` is a length of the archive and no place in the file on disk, so a reader weighs its
    /// own copy against `records` and against nothing else.
    Records { file: String, bytes: i64, records: i64 },
}

impl HeldFile {
    pub fn file(&self) -> &str {
        match self {
            HeldFile::Bytes { file, .. } | HeldFile::Records { file, .. } => file,
        }
    }

    pub fn bytes(&self) -> i64 {
        match self {
            HeldFile::Bytes { bytes, .. } | HeldFile::Records { bytes, .. } => *bytes,
        }
    }
}

#[derive(Deserialize)]
struct HeldFiles {
    #[serde(default)]
    counted: Vec<String>,
}

/// The ordinal one file is waiting for, which is what an append answers with whether it landed or
/// was beaten to the place it was offered at. It is the only coordinate the two sides share.
#[derive(Deserialize)]
struct Waiting {
    next: i64,
}

/// The device a message is queued against, and the one session on it the message is for; an empty
/// `session_id` reaches every session that host has registered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub device_id: String,
    pub session_id: String,
}

impl Target {
    /// Where the message is addressed, in the one shape every `/v2` endpoint carries. A session is
    /// addressed by itself and the device it runs on is read off it, where `/v1` had the caller
    /// name both and an empty session id meant every session on the device.
    fn addressed(&self) -> serde_json::Value {
        if self.session_id.is_empty() {
            return serde_json::json!({ "scope": "host", "target": self.device_id });
        }
        serde_json::json!({ "scope": "session", "target": self.session_id })
    }
}

/// `to` is a device id, a host's name or the label it carries, any of which reach every session on
/// that host, or a session handle, a session id or the name the service resolved for a session,
/// any of which reach that one session. A device id is exact and answers before either listing is
/// read; every other name is weighed against both, since a host and a session are named by the
/// same owner out of the same vocabulary.
///
/// A machine signing in more than once holds a login per sign-in, all under the one host, so they
/// collapse to the most recently used rather than reading as a crowd. That is a last-seen mark and
/// not a liveness signal — a token baked into a container goes on moving it without a daemon
/// behind it — but it is the best of them the service holds. Two distinct hosts answering to one
/// name or label is the real ambiguity: that names them all rather than picking one, and only the
/// device id settles it on its own. A host and a session answering to one name is the same
/// ambiguity across the two listings, and is named the same way: a session labelled after a host
/// would otherwise be unreachable for as long as that host is signed in.
///
/// Case never settles a match, here or in the connector's own resolve: a name read aloud or handed
/// over by a harness comes back capitalised, and Sandbox has to reach the host called sandbox.
pub fn resolve_target(devices: &[Device], sessions: impl FnOnce() -> Result<Vec<Session>>, to: &str) -> Result<Target> {
    let host = |device_id: &str| {
        Ok(Target {
            device_id: device_id.to_string(),
            session_id: String::new(),
        })
    };
    let wanted = to.to_lowercase();
    let names = |value: &str| value.to_lowercase() == wanted;
    if let Some(device) = devices.iter().find(|device| names(&device.device_id)) {
        return host(&device.device_id);
    }
    let named: Vec<&Device> = devices
        .iter()
        .filter(|device| names(&device.name) || names(&device.host) || names(&device.host_label))
        .collect();
    let mut machines: Vec<&str> = named.iter().map(|device| device.host.as_str()).collect();
    machines.sort_unstable();
    machines.dedup();
    let listed = sessions()?;
    let addressed: Vec<&Session> = listed
        .iter()
        .filter(|session| names(&session.name) || names(&session.label) || names(&session.session_id))
        .collect();
    if !named.is_empty() && !addressed.is_empty() {
        let mut found: Vec<String> = named
            .iter()
            .map(|device| format!("{} ({})", device.name, device.device_id))
            .collect();
        found.extend(
            addressed
                .iter()
                .map(|session| format!("{} ({})", session.name, session.session_id)),
        );
        bail!(
            "ambiguous target {to}: it names {} hosts and {} sessions; pass one of these ids instead: {}",
            machines.len(),
            addressed.len(),
            found.join(", ")
        )
    }
    match machines.as_slice() {
        [_] => {
            let newest = named
                .iter()
                .max_by_key(|device| device.last_used_at)
                .expect("a named machine holds at least one login");
            return host(&newest.device_id);
        }
        [] => {}
        _ => {
            let candidates: Vec<String> = named
                .iter()
                .map(|device| format!("{} ({})", device.name, device.device_id))
                .collect();
            bail!(
                "ambiguous target {to}: it names {} hosts; pass one of these device ids instead: {}",
                machines.len(),
                candidates.join(", ")
            )
        }
    }
    match addressed.as_slice() {
        [session] => Ok(Target {
            device_id: session.device_id.clone(),
            session_id: session.session_id.clone(),
        }),
        [] => bail!(
            "no host or session named {to}; recall devices lists the hosts signed in as you with any label they carry and recall sessions the handle of each live session"
        ),
        many => {
            let ids: Vec<&str> = many.iter().map(|session| session.session_id.as_str()).collect();
            bail!(
                "ambiguous target {to}: {} sessions answer to it; pass one of these session ids instead: {}",
                many.len(),
                ids.join(", ")
            )
        }
    }
}

pub struct DeviceLogin {
    agent: Agent,
    endpoint: String,
}

impl DeviceLogin {
    pub fn new(endpoint: &str) -> DeviceLogin {
        DeviceLogin {
            agent: agent(),
            endpoint: endpoint.trim_end_matches('/').to_string(),
        }
    }

    pub fn start(&self, device_name: &str) -> Result<DeviceStart> {
        let response = self
            .agent
            .post(format!("{}/v2/device/code", self.endpoint))
            .send_json(serde_json::json!({ "device_name": device_name }))?;
        Ok(check(response, "starting the device login")?.body_mut().read_json()?)
    }

    pub fn poll(&self, device_code: &str) -> Result<Poll> {
        let mut response = self
            .agent
            .post(format!("{}/v2/device/token", self.endpoint))
            .send_json(serde_json::json!({
                "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
                "device_code": device_code,
            }))?;
        if response.status().as_u16() == 400 {
            let grant: GrantError = response.body_mut().read_json()?;
            return match grant.error.as_str() {
                "authorization_pending" => Ok(Poll::Pending),
                "slow_down" => Ok(Poll::SlowDown),
                "access_denied" => Ok(Poll::Denied),
                "expired_token" => Ok(Poll::Expired),
                _ => bail!("the device login failed: {} {}", grant.error, grant.error_description),
            };
        }
        let granted: Granted = check(response, "finishing the device login")?.body_mut().read_json()?;
        Ok(Poll::Granted(granted.access_token))
    }
}

fn work_query(input: &impl Serialize) -> Result<Vec<(String, String)>> {
    let serde_json::Value::Object(filters) = serde_json::to_value(input)? else {
        unreachable!("work filters serialize as an object")
    };
    Ok(filters
        .into_iter()
        .map(|(key, value)| {
            let text = match value {
                serde_json::Value::String(text) => text,
                scalar => scalar.to_string(),
            };
            (key, text)
        })
        .collect())
}

impl Client {
    pub fn work_items(&self, query: &ItemListQuery) -> Result<serde_json::Value> {
        let response = self
            .authed(
                self.agent
                    .get(self.url("/v2/work/items"))
                    .query_pairs(work_query(query)?),
            )
            .call()?;
        Ok(check(response, "listing work items")?.body_mut().read_json()?)
    }

    pub fn work_projects(&self, query: &ProjectListQuery) -> Result<serde_json::Value> {
        let response = self
            .authed(
                self.agent
                    .get(self.url("/v2/work/projects"))
                    .query_pairs(work_query(query)?),
            )
            .call()?;
        Ok(check(response, "listing work projects")?.body_mut().read_json()?)
    }

    pub fn work_reference_targets(&self, query: &ReferenceTargetQuery) -> Result<serde_json::Value> {
        let response = self
            .authed(
                self.agent
                    .get(self.url("/v2/work/reference-targets"))
                    .query_pairs(work_query(query)?),
            )
            .call()?;
        Ok(check(response, "searching work reference targets")?
            .body_mut()
            .read_json()?)
    }

    fn work_item_path(item: &str) -> String {
        let id = item
            .strip_prefix("https://")
            .and_then(|uri| uri.rsplit_once("/items/"))
            .map_or(item, |(_, id)| id);
        format!("/v2/work/items/{}", encode(id))
    }

    pub fn work_item(&self, query: &ItemDetailQuery) -> Result<serde_json::Value> {
        let path = Self::work_item_path(&query.item_id);
        let response = self
            .authed(self.agent.get(self.url(&path)).query_pairs(work_query(query)?))
            .call()?;
        Ok(check(response, "reading a work item")?.body_mut().read_json()?)
    }

    pub fn work_brief(&self, item: &str) -> Result<WorkBrief> {
        let path = format!("{}/brief", Self::work_item_path(item));
        let response = self.authed(self.agent.get(self.url(&path))).call()?;
        Ok(check(response, "reading a work brief")?.body_mut().read_json()?)
    }

    pub fn work_timeline(&self, query: &TimelineQuery) -> Result<serde_json::Value> {
        let path = format!("{}/timeline", Self::work_item_path(&query.item_id));
        let response = self
            .authed(self.agent.get(self.url(&path)).query_pairs(work_query(query)?))
            .call()?;
        Ok(check(response, "reading a work timeline")?.body_mut().read_json()?)
    }

    pub fn create_project(&self, input: &CreateProjectRequest) -> Result<serde_json::Value> {
        let response = self
            .authed(self.agent.post(self.url("/v2/work/projects")))
            .send_json(input)?;
        Ok(check(response, "creating a work project")?.body_mut().read_json()?)
    }

    pub fn archive_project(&self, input: &ArchiveProjectRequest) -> Result<serde_json::Value> {
        let path = format!("/v2/work/projects/{}/archive", encode(&input.project_id));
        let response = self.authed(self.agent.post(self.url(&path))).send_json(input)?;
        Ok(check(response, "archiving a work project")?.body_mut().read_json()?)
    }

    pub fn add_project_items(&self, input: &AddProjectItemsRequest) -> Result<serde_json::Value> {
        let path = format!("/v2/work/projects/{}/items", encode(&input.project_id));
        let response = self.authed(self.agent.post(self.url(&path))).send_json(input)?;
        Ok(check(response, "adding work project members")?.body_mut().read_json()?)
    }

    pub fn remove_project_item(&self, input: &RemoveProjectItemRequest) -> Result<serde_json::Value> {
        let path = format!(
            "/v2/work/projects/{}/items/{}",
            encode(&input.project_id),
            encode(&input.item_id)
        );
        let response = self
            .authed(self.agent.delete(self.url(&path)).force_send_body())
            .send_json(input)?;
        Ok(check(response, "removing a work project member")?
            .body_mut()
            .read_json()?)
    }

    pub fn create_item(&self, input: &CreateItemRequest) -> Result<serde_json::Value> {
        let response = self
            .authed(self.agent.post(self.url("/v2/work/items")))
            .send_json(input)?;
        Ok(check(response, "creating a work item")?.body_mut().read_json()?)
    }

    fn post_to_item(
        &self,
        item: &str,
        resource: &str,
        input: &impl Serialize,
        action: &str,
    ) -> Result<serde_json::Value> {
        let path = format!("{}/{resource}", Self::work_item_path(item));
        let response = self.authed(self.agent.post(self.url(&path))).send_json(input)?;
        Ok(check(response, action)?.body_mut().read_json()?)
    }

    pub fn transition_item(&self, input: &ItemTransition) -> Result<serde_json::Value> {
        self.post_to_item(&input.item_id, "transitions", input, "transitioning a work item")
    }

    pub fn append_note(&self, input: &NoteCreate) -> Result<serde_json::Value> {
        self.post_to_item(&input.item_id, "notes", input, "adding a work note")
    }

    pub fn add_reference(&self, input: &ReferenceAdd) -> Result<serde_json::Value> {
        self.post_to_item(&input.item_id, "references", input, "adding a work reference")
    }

    pub fn patch_item(&self, input: &ItemPatch) -> Result<serde_json::Value> {
        let path = Self::work_item_path(&input.item_id);
        let response = self.authed(self.agent.patch(self.url(&path))).send_json(input)?;
        Ok(check(response, "editing a work item")?.body_mut().read_json()?)
    }

    pub fn assign_item(&self, input: &AssignItemRequest) -> Result<serde_json::Value> {
        let path = format!("{}/assignment", Self::work_item_path(&input.item_id));
        let response = self.authed(self.agent.put(self.url(&path))).send_json(input)?;
        Ok(check(response, "assigning a work item")?.body_mut().read_json()?)
    }

    pub fn remove_reference(&self, input: &RemoveReferenceRequest) -> Result<()> {
        let path = format!(
            "{}/references/{}",
            Self::work_item_path(&input.item_id),
            encode(&input.reference_id)
        );
        let response = self
            .authed(self.agent.delete(self.url(&path)).force_send_body())
            .send_json(input)?;
        check(response, "removing a work reference")?;
        Ok(())
    }

    pub fn list_board_columns(&self) -> Result<serde_json::Value> {
        let response = self.authed(self.agent.get(self.url("/v2/work/columns"))).call()?;
        Ok(check(response, "listing board columns")?.body_mut().read_json()?)
    }

    pub fn create_column(&self, input: &ColumnCreate) -> Result<serde_json::Value> {
        let response = self
            .authed(self.agent.post(self.url("/v2/work/columns")))
            .send_json(input)?;
        Ok(check(response, "adding a board column")?.body_mut().read_json()?)
    }

    pub fn reorder_columns(&self, input: &ColumnsReorder) -> Result<serde_json::Value> {
        let response = self
            .authed(self.agent.put(self.url("/v2/work/columns/order")))
            .send_json(input)?;
        Ok(check(response, "reordering board columns")?.body_mut().read_json()?)
    }

    pub fn edit_column(&self, column_id: &str, field: &str, input: &impl Serialize) -> Result<serde_json::Value> {
        let path = format!("/v2/work/columns/{}/{field}", encode(column_id));
        let response = self.authed(self.agent.put(self.url(&path))).send_json(input)?;
        Ok(check(response, "editing a board column")?.body_mut().read_json()?)
    }

    pub fn place_item(&self, input: &ItemPlacement) -> Result<serde_json::Value> {
        let path = format!("/v2/work/items/{}/column", encode(&input.item_id));
        let response = self.authed(self.agent.put(self.url(&path))).send_json(input)?;
        Ok(check(response, "moving a card")?.body_mut().read_json()?)
    }

    pub fn inbox_post(&self, post: &InboxPost) -> Result<InboxPosted> {
        let response = self.authed(self.agent.post(self.url("/v2/inbox"))).send_json(post)?;
        Ok(check(response, "posting to the inbox")?.body_mut().read_json()?)
    }

    pub fn inbox_unread(&self, query: &InboxQuery) -> Result<InboxPage> {
        if query.after > MAX_INBOX_ID || !(1..=20).contains(&query.limit) {
            bail!("after must be a JSON safe integer and limit must be from 1 to 20");
        }
        let path = format!("/v2/inbox?after={}&limit={}", query.after, query.limit);
        let response = self.authed(self.agent.get(self.url(&path))).call()?;
        Ok(check(response, "reading the inbox")?.body_mut().read_json()?)
    }

    pub fn inbox_thread(&self, query: &InboxThreadQuery) -> Result<InboxThread> {
        let response = self
            .authed(
                self.agent
                    .get(self.url(&format!("/v2/inbox/{}", query.id)))
                    .query_pairs(query.session_id.as_deref().into_iter().map(|id| ("session_id", id))),
            )
            .call()?;
        Ok(check(response, "reading an inbox thread")?.body_mut().read_json()?)
    }

    pub fn inbox_withdraw(&self, input: &InboxThreadQuery) -> Result<serde_json::Value> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct WithdrawContext<'a> {
            #[serde(skip_serializing_if = "Option::is_none")]
            session_id: Option<&'a str>,
        }
        let path = format!("/v2/inbox/{}/withdraw", input.id);
        let response = self
            .authed(self.agent.post(self.url(&path)))
            .send_json(WithdrawContext {
                session_id: input.session_id.as_deref(),
            })?;
        Ok(check(response, "withdrawing an inbox question")?
            .body_mut()
            .read_json()?)
    }

    pub fn inbox_archive(&self, input: &ThreadArchive) -> Result<()> {
        let response = self
            .authed(self.agent.post(self.url("/v2/inbox/archive")))
            .send_json(input)?;
        check(response, "archiving inbox threads")?;
        Ok(())
    }

    pub fn inbox_delete(&self, input: &ThreadDelete) -> Result<()> {
        let response = self
            .authed(self.agent.post(self.url("/v2/inbox/delete")))
            .send_json(input)?;
        check(response, "deleting inbox threads")?;
        Ok(())
    }

    pub fn inbox_threads(&self, query: &ThreadListQuery) -> Result<serde_json::Value> {
        let unread = query.unread.map(|value| value.to_string());
        let limit = query.limit.map(|value| value.to_string());
        let pairs = [
            (
                "box",
                Some(match query.r#box {
                    ThreadBox::ToMe => "to-me",
                    ThreadBox::FromMe => "from-me",
                    ThreadBox::Answered => "answered",
                    ThreadBox::Archived => "archived",
                }),
            ),
            ("about", query.about.as_deref()),
            ("targetKind", query.target_kind.as_deref()),
            ("targetId", query.target_id.as_deref()),
            ("q", query.q.as_deref()),
            ("unread", unread.as_deref()),
            ("session_id", query.session_id.as_deref()),
            ("cursor", query.cursor.as_deref()),
            ("limit", limit.as_deref()),
        ]
        .into_iter()
        .filter_map(|(key, value)| value.map(|value| (key, value)));
        let response = self
            .authed(self.agent.get(self.url("/v2/inbox/threads")).query_pairs(pairs))
            .call()?;
        Ok(check(response, "listing inbox threads")?.body_mut().read_json()?)
    }

    pub fn inbox_thread_read(&self, input: &InboxThreadQuery) -> Result<()> {
        let body = input
            .session_id
            .as_ref()
            .map_or_else(|| serde_json::json!({}), |id| serde_json::json!({ "session_id": id }));
        let response = self
            .authed(self.agent.post(self.url(&format!("/v2/inbox/{}/read", input.id))))
            .send_json(body)?;
        check(response, "marking an inbox thread read")?;
        Ok(())
    }

    pub fn work_decisions(&self) -> Result<serde_json::Value> {
        let response = self.authed(self.agent.get(self.url("/v2/work/decisions"))).call()?;
        Ok(check(response, "reading the decision queue")?.body_mut().read_json()?)
    }

    pub fn ask_question(&self, input: &AskQuestion) -> Result<serde_json::Value> {
        self.post_to_item(&input.item_id, "questions", input, "asking a work item question")
    }

    pub fn answer_question(&self, input: &AnswerQuestion) -> Result<serde_json::Value> {
        let path = format!(
            "{}/questions/{}/answer",
            Self::work_item_path(&input.item_id),
            input.question_id
        );
        let response = self.authed(self.agent.put(self.url(&path))).send_json(input)?;
        Ok(check(response, "answering a work item question")?
            .body_mut()
            .read_json()?)
    }

    pub fn withdraw_question(&self, input: &WithdrawQuestion) -> Result<()> {
        let path = format!(
            "{}/questions/{}/withdraw",
            Self::work_item_path(&input.item_id),
            input.question_id
        );
        let response = self.authed(self.agent.post(self.url(&path))).send_json(input)?;
        check(response, "withdrawing a work item question")?;
        Ok(())
    }

    pub fn inbox_mark_read(&self, read: &InboxRead) -> Result<InboxReadResult> {
        let valid = match read {
            InboxRead::One { id } => (1..=MAX_INBOX_ID).contains(id),
            InboxRead::Through { up_to } => *up_to <= MAX_INBOX_ID,
        };
        if !valid {
            bail!("id must be positive and up_to nonnegative, both JSON safe integers");
        }
        let response = self
            .authed(self.agent.post(self.url("/v2/inbox/read")))
            .send_json(read)?;
        Ok(check(response, "acknowledging inbox messages")?
            .body_mut()
            .read_json()?)
    }

    pub fn new(config: Config) -> Client {
        Client { agent: agent(), config }
    }

    /// For the listener, which outlives the token it started with: each request is signed with the
    /// token `config::load` finds as it is sent, so a rotated connector token is used from the next
    /// request on. It is only ever sent to the endpoint the listener started with.
    pub fn current(config: Config) -> Client {
        let endpoint = config.endpoint.clone();
        let agent = agent_config()
            .middleware(
                move |mut request: ureq::http::Request<ureq::SendBody>, next: ureq::middleware::MiddlewareNext| {
                    let now = crate::config::load().map_err(|error| ureq::Error::Other(error.into()))?;
                    if now.endpoint != endpoint {
                        return Err(ureq::Error::Other(
                            "RECALL_ENDPOINT changed since the listener started; it no longer signs requests".into(),
                        ));
                    }
                    let token = now.token;
                    let value = ureq::http::HeaderValue::try_from(format!("Bearer {token}"))
                        .map_err(ureq::http::Error::from)?;
                    request.headers_mut().insert(ureq::http::header::AUTHORIZATION, value);
                    next.handle(request)
                },
            )
            .build()
            .into();
        Client { agent, config }
    }

    fn authed<B>(&self, request: RequestBuilder<B>) -> RequestBuilder<B> {
        request.header("authorization", format!("Bearer {}", self.config.token))
    }

    /// `GET /v2/usage`, the service's own JSON as it arrives, which is the document recall_usage
    /// answers. A report is read a buffer at a time, the way a transcript is, rather than gathered
    /// in memory first.
    pub fn usage(&self, window: &UsageWindow, period: Option<&str>) -> Result<ureq::BodyReader<'static>> {
        self.read_usage("/v2/usage", window, [("period", period)])
    }

    /// `GET /v2/usage/sessions`, answered as the document recall_session_usage answers.
    pub fn session_usage(
        &self,
        window: &UsageWindow,
        session: Option<&str>,
        limit: Option<&str>,
    ) -> Result<ureq::BodyReader<'static>> {
        self.read_usage("/v2/usage/sessions", window, [("session", session), ("limit", limit)])
    }

    fn read_usage<const N: usize>(
        &self,
        path: &str,
        window: &UsageWindow,
        extra: [(&str, Option<&str>); N],
    ) -> Result<ureq::BodyReader<'static>> {
        let given = [
            ("from", window.from.as_deref()),
            ("to", window.to.as_deref()),
            ("repo", window.repo.as_deref()),
        ];
        let pairs = given
            .into_iter()
            .chain(extra)
            .filter_map(|(key, value)| value.map(|value| (key, value)));
        let response = self.authed(self.agent.get(self.url(path)).query_pairs(pairs)).call()?;
        Ok(check(response, "reading usage")?.into_body().into_reader())
    }

    pub fn devices(&self) -> Result<Vec<Device>> {
        let response = self.authed(self.agent.get(self.url("/v2/devices"))).call()?;
        let devices: Devices = check(response, "listing devices")?.body_mut().read_json()?;
        Ok(devices.devices)
    }

    pub fn revoke_device(&self, device_id: &str) -> Result<bool> {
        let response = self
            .authed(
                self.agent
                    .delete(self.url(&format!("/v2/devices/{}", encode(device_id)))),
            )
            .call()?;
        if response.status().as_u16() == 404 {
            return Ok(false);
        }
        check(response, &format!("revoking device {device_id}"))?;
        Ok(true)
    }

    /// Revokes this host's own login, which it finds by reading its row off the listing. `/v1`
    /// answered a path segment that meant a different device depending on who sent the request,
    /// which is one nothing could be reasoned about from the outside.
    pub fn revoke_this_device(&self) -> Result<bool> {
        let Some(current) = self.devices()?.into_iter().find(|device| device.current) else {
            return Ok(false);
        };
        self.revoke_device(&current.device_id)
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.config.endpoint)
    }

    fn memory_path(name: &str) -> String {
        format!("/v2/memories/{}", encode(name))
    }

    /// Whether the save created the memory or replaced one is the status and no longer a field
    /// beside it: `/v1` answered 201 and `created: true` together, which is one reading written
    /// twice and two things to keep in step.
    pub fn save(&self, name: &str, body: &SaveBody) -> Result<Saved> {
        let response = self
            .authed(self.agent.put(self.url(&Self::memory_path(name))))
            .send_json(SaveBody {
                kind: &capitalised(body.kind),
                ..*body
            })?;
        let created = response.status().as_u16() == 201;
        let single: Single = check(response, &format!("saving {name}"))?.body_mut().read_json()?;
        Ok(Saved {
            memory: single.memory,
            created,
        })
    }

    pub fn get(&self, name: &str) -> Result<Option<Memory>> {
        let response = self.authed(self.agent.get(self.url(&Self::memory_path(name)))).call()?;
        self.read(name, response)
    }

    /// Recalling a memory is a write, so it is a POST of its own: `/v1` folded it into the GET
    /// behind a query parameter, and every reader had to decide whether it meant to count as one.
    pub fn recall(&self, name: &str) -> Result<Option<Memory>> {
        let response = self
            .authed(
                self.agent
                    .post(self.url(&format!("{}/recall", Self::memory_path(name)))),
            )
            .send_empty()?;
        self.read(name, response)
    }

    fn read(&self, name: &str, response: Response<ureq::Body>) -> Result<Option<Memory>> {
        if response.status().as_u16() == 404 {
            return Ok(None);
        }
        let single: Single = check(response, &format!("reading {name}"))?.body_mut().read_json()?;
        Ok(Some(single.memory))
    }

    pub fn delete(&self, name: &str) -> Result<bool> {
        let response = self
            .authed(self.agent.delete(self.url(&Self::memory_path(name))))
            .call()?;
        if response.status().as_u16() == 404 {
            return Ok(false);
        }
        check(response, &format!("deleting {name}"))?;
        Ok(true)
    }

    pub fn list(&self, tags: &[String], since: i64, cursor: &str, limit: u32) -> Result<Page> {
        let mut query = vec![format!("since={}", encode(&written(since)?)), format!("limit={limit}")];
        query.extend(tags.iter().map(|tag| format!("tags={}", encode(tag))));
        if !cursor.is_empty() {
            query.push(format!("cursor={}", encode(cursor)));
        }
        let response = self
            .authed(self.agent.get(self.url(&format!("/v2/memories?{}", query.join("&")))))
            .call()?;
        Ok(check(response, "listing memories")?.body_mut().read_json()?)
    }

    pub fn search(&self, request: &SearchRequest) -> Result<SearchResult> {
        let response = self
            .authed(self.agent.post(self.url("/v2/memories/search")))
            .send_json(serde_json::json!({
                "query": request.query,
                "scope": request.scope,
                "preferScope": request.prefer_scope,
                "limit": request.limit,
                "minScore": request.min_score,
                "mode": capitalised(request.mode),
            }))?;
        Ok(check(response, "searching")?.body_mut().read_json()?)
    }

    pub fn inject(&self, request: &InjectRequest) -> Result<InjectResult> {
        let response = self
            .authed(self.agent.post(self.url("/v2/memories/inject")))
            .send_json(serde_json::json!({
                "query": request.query,
                "preferScope": request.prefer_scope,
                "limit": request.limit,
                "minScore": request.min_score,
            }))?;
        Ok(check(response, "reading memories for a prompt")?
            .body_mut()
            .read_json()?)
    }

    fn session_path(session_id: &str) -> String {
        format!("/v2/sessions/{}", encode(session_id))
    }

    pub fn sessions(&self) -> Result<Vec<Session>> {
        let response = self.authed(self.agent.get(self.url("/v2/sessions"))).call()?;
        let listed: Sessions = check(response, "listing sessions")?.body_mut().read_json()?;
        Ok(listed.sessions)
    }

    /// Names one session, as the dashboard's Labels tab names a host. A label of no characters
    /// clears the one on record; `false` is a session this account does not hold.
    pub fn label_session(&self, session_id: &str, label: &str) -> Result<bool> {
        let path = format!("{}/label", Self::session_path(session_id));
        let response = self
            .authed(self.agent.put(self.url(&path)))
            .send_json(serde_json::json!({ "label": label }))?;
        if response.status().as_u16() == 404 {
            return Ok(false);
        }
        check(response, &format!("labelling session {session_id}"))?;
        Ok(true)
    }

    /// Every session this account has on record, read to the last page. A host sending its past
    /// sessions back needs the whole set before it starts, since a transcript says nothing about
    /// whether the service already holds the session it describes.
    pub fn session_history_ids(&self) -> Result<HashSet<String>> {
        let mut held = HashSet::new();
        let mut cursor = String::new();
        loop {
            let mut query = "/v2/history".to_string();
            if !cursor.is_empty() {
                query.push_str(&format!("?cursor={}", encode(&cursor)));
            }
            let response = self.authed(self.agent.get(self.url(&query))).call()?;
            let page: HistoryIds = check(response, "listing the sessions on record")?
                .body_mut()
                .read_json()?;
            held.extend(page.session_ids);
            if page.next_cursor.is_empty() {
                return Ok(held);
            }
            cursor = page.next_cursor;
        }
    }

    /// One session, by its session id, by the name Claude Code gave it, or by the handle
    /// `recall send` takes. A name that answers for more than one session gives back the most
    /// recently active of them, which is the one a caller typing a name from memory means.
    pub fn session(&self, target: &str) -> Result<Option<StoredSession>> {
        let response = self
            .authed(self.agent.get(self.url(&Self::session_path(target))))
            .call()?;
        if response.status().as_u16() == 404 {
            return Ok(None);
        }
        Ok(Some(
            check(response, &format!("reading session {target}"))?
                .body_mut()
                .read_json()?,
        ))
    }

    /// The sessions whose transcripts answer a query, across every host signed in as this user.
    pub fn search_sessions(&self, query: &str, limit: u32) -> Result<Vec<SessionHit>> {
        let path = format!("/v2/history?q={}&limit={limit}", encode(query));
        let response = self.authed(self.agent.get(self.url(&path))).call()?;
        let found: SessionHits = check(response, "searching sessions")?.body_mut().read_json()?;
        Ok(found.hits)
    }

    /// One of a session's transcript files, as it arrives. A transcript runs to megabytes, so it
    /// is read a buffer at a time rather than gathered in memory first.
    pub fn transcript_body(&self, session_id: &str, file: &str) -> Result<ureq::BodyReader<'static>> {
        let path = format!("{}/transcript?file={}", Self::session_path(session_id), encode(file));
        let request = self
            .agent
            .get(self.url(&path))
            .config()
            .timeout_global(Some(PUBLISH_TIMEOUT))
            .build();
        let response = self.authed(request).call()?;
        let body = check(response, &format!("reading {file} of session {session_id}"))?.into_body();
        Ok(body.into_reader())
    }

    /// One of a session's transcript files, written out as it arrives.
    pub fn read_transcript(&self, session_id: &str, file: &str, into: &mut impl std::io::Write) -> Result<u64> {
        Ok(std::io::copy(&mut self.transcript_body(session_id, file)?, into)?)
    }

    /// The focus line is the session's first prompt and its latest, which the host reads straight
    /// out of what the user typed. A key pasted into a prompt would otherwise reach the service
    /// and the dashboard in the clear, so it goes through the same reading every stretch of every
    /// transcript goes through. Both the hooks' sync and the backfill's send the record this way,
    /// so neither route carries one up.
    ///
    /// It is also where a prompt the harness wrote rather than the user is dropped, for the same
    /// reason: every write of a focus line passes through here, whether the record behind it was
    /// moved on by a hook or read off a transcript.
    pub fn sync_session(&self, session_id: &str, body: &SessionBody) -> Result<()> {
        let focus = crate::sessions::Focus {
            first: crate::redact::text(crate::sessions::user_written(&body.focus.first)),
            latest: crate::redact::text(crate::sessions::user_written(&body.focus.latest)),
        };
        let response = self
            .authed(self.agent.put(self.url(&Self::session_path(session_id))))
            .send_json(body.sent(&focus)?)?;
        check(response, &format!("syncing session {session_id}"))?;
        Ok(())
    }

    /// Sends what this host's registry says about one session. The record is the document, so the
    /// command the hooks start and the daemon's own tick send the same reading of it.
    pub fn sync_record(&self, session_id: &str, record: &crate::sessions::Record) -> Result<()> {
        self.sync_session(
            session_id,
            &SessionBody {
                host: &record.host,
                cwd: &record.cwd.to_string_lossy(),
                repo: &record.repo,
                spine_item: record.spine_item.as_deref(),
                provider_session_id: record.provider_session_id.as_deref(),
                agent_name: record.agent_name.as_deref(),
                branch: &record.branch,
                commit: &record.commit,
                started_at: record.started_at,
                last_activity_at: record.last_activity_at,
                prompts: record.prompts,
                focus: &record.focus,
                mode: &record.mode,
                permission_mode: &record.permission_mode,
                pid: i64::from(record.pid),
            },
        )
    }

    /// Sends every event of one stretch, with the host and the repo it was spent in. Those two
    /// ride along rather than being read from the session row, so a session that already ended
    /// still has its closing tokens counted under the host that spent them.
    ///
    /// The events are the hooks' own and nothing here reads a counter out of one, so a counter
    /// they learn to read needs no change in this binary. Two fields are this binary's: the
    /// instant, which `/v2` takes with its offset named rather than as a count of milliseconds,
    /// and whether the reading is durable, which a hook pass is not.
    pub fn post_usage(
        &self,
        session_id: &str,
        host: &str,
        repo: &str,
        files: &[String],
        events: &[serde_json::Value],
    ) -> Result<usize> {
        for event in events {
            let mut delta = event.clone();
            let Some(fields) = delta.as_object_mut() else {
                bail!("a usage delta of session {session_id} is no JSON object");
            };
            let at = fields.get("at").and_then(serde_json::Value::as_i64).unwrap_or_default();
            fields.insert("at".to_string(), written(at)?.into());
            fields.entry("durable").or_insert(false.into());
            fields.insert("host".to_string(), host.into());
            fields.insert("repo".to_string(), repo.into());
            fields.insert("files".to_string(), files.into());
            let response = self
                .authed(
                    self.agent
                        .post(self.url(&format!("{}/usage", Self::session_path(session_id)))),
                )
                .send_json(&delta)?;
            check(response, &format!("sending usage for session {session_id}"))?;
        }
        Ok(events.len())
    }

    /// Which of a session's transcript files have had their tokens counted. It answers only for a
    /// session the account already has on record, and it is a listing, so it is asked once per
    /// session. The files the archive holds move apart from these — a running session's records
    /// are archived on a beat of their own, with no counting pass behind them — so neither ever
    /// stands in for the other.
    pub fn counted_files(&self, session_id: &str) -> Result<HashSet<String>> {
        let response = self
            .authed(
                self.agent
                    .get(self.url(&format!("{}/files", Self::session_path(session_id)))),
            )
            .call()?;
        let held: HeldFiles = check(response, &format!("reading the archive of session {session_id}"))?
            .body_mut()
            .read_json()?;
        Ok(held.counted.into_iter().collect())
    }

    /// Appends a run of records to one of a session's transcript files and answers the ordinal the
    /// file waits at once they are in. The record at index `i` holds ordinal `from + i`, so an
    /// ordinal is a position and never a field, and `from` has to be the ordinal the file is
    /// waiting for: a run offered anywhere else is refused with the one it really waits at, which
    /// is where the next run begins.
    pub fn append_records(
        &self,
        session_id: &str,
        file: &str,
        from: i64,
        records: &[String],
        closed: bool,
    ) -> Result<Appended> {
        let mut response = self
            .authed(
                self.agent
                    .post(self.url(&format!("{}/records", Self::session_path(session_id))))
                    .header("content-type", "application/json"),
            )
            .send(&append_body(file, from, records, closed)[..])?;
        if response.status().as_u16() == 409 {
            // Every refusal of a run of records carries the ordinal to send from, because the only
            // thing a host can do with one is send again from there.
            let refused: serde_json::Value = response.body_mut().read_json()?;
            if let Some(next) = refused.get("next").and_then(serde_json::Value::as_i64) {
                return Ok(Appended::Refused(next));
            }
            let named = refused.get("error").and_then(serde_json::Value::as_str).unwrap_or("");
            bail!("archiving {file} of session {session_id} was refused: {named}");
        }
        let waiting: Waiting = check(response, &format!("archiving {file} of session {session_id}"))?
            .body_mut()
            .read_json()?;
        Ok(Appended::Written(waiting.next))
    }

    /// Asks the host running one session what that session is doing. The service writes the peek
    /// before it hands it over, so the row the summariser answers on is there the moment that host
    /// reads the frame, and answers with the peek and what the bus made of it.
    pub fn ask_peek(&self, session_id: &str) -> Result<Asked> {
        let path = format!("{}/peek", Self::session_path(session_id));
        let response = self.authed(self.agent.post(self.url(&path))).send_empty()?;
        Ok(check(response, &format!("asking session {session_id} for a peek"))?
            .body_mut()
            .read_json()?)
    }

    /// Every peek one session holds, newest first.
    pub fn peeks(&self, session_id: &str) -> Result<Vec<Peek>> {
        let path = format!("{}/peek", Self::session_path(session_id));
        let response = self.authed(self.agent.get(self.url(&path))).call()?;
        let read: Peeks = check(response, &format!("reading the peeks of session {session_id}"))?
            .body_mut()
            .read_json()?;
        Ok(read.peeks)
    }

    /// Puts the digest on one peek of one session. The service takes it from the device the
    /// session runs on and from nowhere else, and takes it once: a peek that already holds a
    /// digest is refused rather than written over, so the first answer is the one the asker reads.
    pub fn write_peek(&self, session_id: &str, peek_id: &str, digest: &str) -> Result<Wrote> {
        let path = format!("{}/peek/{}", Self::session_path(session_id), encode(peek_id));
        let response = self
            .authed(self.agent.put(self.url(&path)))
            .send_json(serde_json::json!({ "digest": digest }))?;
        match response.status().as_u16() {
            409 => Ok(Wrote::Held),
            404 => Ok(Wrote::Gone),
            _ => {
                check(
                    response,
                    &format!("writing the digest of peek {peek_id} on session {session_id}"),
                )?;
                Ok(Wrote::Digest)
            }
        }
    }

    pub fn end_session(&self, session_id: &str) -> Result<bool> {
        let response = self
            .authed(self.agent.delete(self.url(&Self::session_path(session_id))))
            .call()?;
        if response.status().as_u16() == 404 {
            return Ok(false);
        }
        check(response, &format!("ending session {session_id}"))?;
        Ok(true)
    }

    /// `from_session_id` is the session this send is running inside, which the service turns into
    /// the handle the delivered message tells its reader to answer on. It is empty where the
    /// sending process cannot say which session asked, and the header then names the host.
    pub fn send(&self, target: &Target, kind: Kind, from_session_id: &str, body: &str) -> Result<Sent> {
        let response = self
            .authed(self.agent.post(self.url("/v2/messages")))
            .send_json(serde_json::json!({
                "kind": kind.as_str(),
                "address": target.addressed(),
                "fromSessionId": from_session_id,
                "body": body,
            }))?;
        let sent: Sent = check(response, &format!("sending to {}", target.device_id))?
            .body_mut()
            .read_json()?;
        Ok(sent)
    }

    /// Puts one message on the board, where it waits for the first session that picks it up rather
    /// than for whoever is attached. `from_session_id` names the session posting it, as a send's
    /// does, and is empty where the posting process cannot say which session asked.
    pub fn post_board(&self, target: &Board, from_session_id: &str, body: &str) -> Result<BoardMessage> {
        let address = match target {
            Board::Fleet => serde_json::json!({ "scope": "fleet" }),
            Board::Host(device_id) => serde_json::json!({ "scope": "host", "target": device_id }),
            Board::Session(session_id) => serde_json::json!({ "scope": "session", "target": session_id }),
        };
        let posted = serde_json::json!({ "address": address, "fromSessionId": from_session_id, "body": body });
        let response = self.authed(self.agent.post(self.url("/v2/board"))).send_json(&posted)?;
        Ok(check(response, "posting to the board")?.body_mut().read_json()?)
    }

    /// The whole board, walked page to page so the listing prints all of it.
    pub fn board(&self) -> Result<Vec<BoardEntry>> {
        let mut entries: Vec<BoardEntry> = Vec::new();
        let mut cursor = String::new();
        for _ in 0..MAX_BOARD_PAGES {
            let query = if cursor.is_empty() {
                "/v2/board".to_string()
            } else {
                format!("/v2/board?cursor={}", encode(&cursor))
            };
            let response = self.authed(self.agent.get(self.url(&query))).call()?;
            let page: BoardPage = check(response, "reading the board")?.body_mut().read_json()?;
            entries.extend(page.entries);
            if page.next_cursor.is_empty() {
                return Ok(entries);
            }
            cursor = page.next_cursor;
        }
        bail!("reading the board did not reach its last page in {MAX_BOARD_PAGES} reads");
    }

    /// Takes this session's board messages, which is the acknowledgement: what comes back is what
    /// this session's own claim won, and no other session will ever be handed it.
    pub fn pickup(&self, session_id: &str) -> Result<Vec<BoardMessage>> {
        let response = self
            .authed(self.agent.post(self.url("/v2/board/pickup")))
            .send_json(serde_json::json!({ "sessionId": session_id }))?;
        let picked: PickedUp = check(response, "picking up the board")?.body_mut().read_json()?;
        Ok(picked.messages)
    }

    /// Publishes the files on disk, so their bytes travel from the file to the service without
    /// passing through whatever asked for it. The files land in the order they were named, which is
    /// the track order of an audio artifact, and the first of them is what the bare address serves.
    ///
    /// A name that already holds an artifact is refused unless `replace` says otherwise, and the
    /// refusal the service sends names what is there and is printed as it stands.
    pub fn publish(&self, input: &PublishInput) -> Result<Published> {
        let files = artifact_files(&input.files, &input.kind)?;
        let manifest = serde_json::json!({
            "type": input.kind,
            "title": input.title,
            "description": input.description,
            "read": input.read,
            "write": input.write,
            "files": files
                .iter()
                .map(|file| serde_json::json!({ "path": file.path, "bytes": file.bytes }))
                .collect::<Vec<_>>(),
        });
        let manifest = manifest.to_string();
        let boundary = boundary(&manifest, &files);
        let body = multipart(&boundary, &manifest, &files);
        let replace = if input.replace { "?replace=true" } else { "" };
        let request = self
            .agent
            .put(self.url(&format!("/v2/artifacts/{}{replace}", encode(&input.name))))
            .header("content-type", &format!("multipart/form-data; boundary={boundary}"))
            .config()
            .timeout_global(Some(PUBLISH_TIMEOUT))
            .build();
        let response = self.authed(request).send(&body[..])?;
        let published: Published = check(response, &format!("publishing {}", input.name))?
            .body_mut()
            .read_json()
            .with_context(|| format!("reading back where {} is published", input.name))?;
        Ok(published)
    }

    pub fn artifacts(&self, query: &ArtifactQuery) -> Result<ArtifactPage> {
        let mut params: Vec<String> = Vec::new();
        if !query.query.is_empty() {
            params.push(format!("q={}", encode(&query.query)));
        }
        if !query.kind.is_empty() {
            params.push(format!("type={}", encode(&query.kind)));
        }
        if !query.sort.is_empty() {
            params.push(format!("sort={}", encode(&query.sort)));
        }
        if let Some(limit) = query.limit {
            params.push(format!("limit={limit}"));
        }
        if !query.cursor.is_empty() {
            params.push(format!("cursor={}", encode(&query.cursor)));
        }
        if query.shares {
            params.push("shares=true".to_string());
        }
        let suffix = if params.is_empty() {
            String::new()
        } else {
            format!("?{}", params.join("&"))
        };
        let response = self
            .authed(self.agent.get(self.url(&format!("/v2/artifacts{suffix}"))))
            .call()?;
        Ok(check(response, "listing artifacts")?.body_mut().read_json()?)
    }

    /// Deletes the artifact and every one of its files. A name that holds none answers false, which
    /// is what the command reports rather than claiming it removed something.
    pub fn unpublish(&self, name: &str) -> Result<bool> {
        let response = self
            .authed(self.agent.delete(self.url(&format!("/v2/artifacts/{}", encode(name)))))
            .call()?;
        if response.status().as_u16() == 404 {
            return Ok(false);
        }
        check(response, &format!("unpublishing {name}"))?;
        Ok(true)
    }

    /// Pulls the artifacts published before a row carried their type into the listing. It is run
    /// once per deployment: a migration cannot read storage and nothing sweeps on a schedule.
    pub fn adopt_artifacts(&self) -> Result<i64> {
        let response = self
            .authed(self.agent.post(self.url("/v2/artifacts/adopt")))
            .send_empty()?;
        let adopted: Adopted = check(response, "adopting artifacts")?.body_mut().read_json()?;
        Ok(adopted.adopted)
    }

    /// Shares one artifact. `address` names an email share and its absence a link share, whose
    /// token the answer prints once and no later call reads back.
    pub fn share(&self, name: &str, address: Option<&str>) -> Result<Shared> {
        let body = match address {
            Some(address) => serde_json::json!({ "mode": "email", "address": address }),
            None => serde_json::json!({ "mode": "link" }),
        };
        let response = self
            .authed(
                self.agent
                    .post(self.url(&format!("/v2/artifacts/{}/shares", encode(name)))),
            )
            .send_json(&body)?;
        Ok(check(response, &format!("sharing {name}"))?.body_mut().read_json()?)
    }

    pub fn shares(&self, name: &str) -> Result<Vec<Share>> {
        let response = self
            .authed(
                self.agent
                    .get(self.url(&format!("/v2/artifacts/{}/shares", encode(name)))),
            )
            .call()?;
        let held: Shares = check(response, &format!("reading the shares on {name}"))?
            .body_mut()
            .read_json()?;
        Ok(held.shares)
    }

    /// Every share the account holds, grouped by artifact. The listing is walked cursor to cursor,
    /// so the whole of it prints and not only the first page.
    pub fn every_share(&self) -> Result<Vec<Artifact>> {
        let mut shared: Vec<Artifact> = Vec::new();
        let mut cursor = String::new();
        for _ in 0..MAX_SHARE_PAGES {
            let page = self.artifacts(&ArtifactQuery {
                sort: "name".to_string(),
                shares: true,
                cursor: cursor.clone(),
                ..ArtifactQuery::default()
            })?;
            shared.extend(
                page.artifacts
                    .into_iter()
                    .filter(|artifact| !artifact.shares.is_empty()),
            );
            if page.next_cursor.is_empty() {
                return Ok(shared);
            }
            cursor = page.next_cursor;
        }
        bail!("listing every share did not reach its last page in {MAX_SHARE_PAGES} reads");
    }

    pub fn unshare(&self, name: &str, scope: &Unshare) -> Result<Revoked> {
        let selector = match scope {
            Unshare::Link => "link".to_string(),
            Unshare::Email(address) => format!("email={}", encode(address)),
            Unshare::Invite(address) => format!("invite={}", encode(address)),
            Unshare::All => "all=true".to_string(),
        };
        let response = self
            .authed(
                self.agent
                    .delete(self.url(&format!("/v2/artifacts/{}/shares?{selector}", encode(name)))),
            )
            .call()?;
        Ok(check(response, &format!("revoking the shares on {name}"))?
            .body_mut()
            .read_json()?)
    }
}

fn artifact_path(name: &str, rest: &str) -> String {
    format!("/v2/artifacts/{}{rest}", encode(name))
}

fn query_string(params: &[(&str, String)]) -> String {
    if params.is_empty() {
        return String::new();
    }
    let joined: Vec<String> = params
        .iter()
        .map(|(key, value)| format!("{key}={}", encode(value)))
        .collect();
    format!("?{}", joined.join("&"))
}

impl Client {
    /// Invites the one account that signs in with `address` to read and comment on the artifact
    /// through the API for 30 days. Inviting it again renews the invite.
    pub fn invite(&self, name: &str, address: &str) -> Result<Invited> {
        let response = self
            .authed(self.agent.post(self.url(&artifact_path(name, "/shares"))))
            .send_json(serde_json::json!({ "mode": "invite", "address": address }))?;
        Ok(check(response, &format!("inviting {address} to {name}"))?
            .body_mut()
            .read_json()?)
    }

    pub fn versions(&self, name: &str) -> Result<Versions> {
        let response = self
            .authed(self.agent.get(self.url(&artifact_path(name, "/versions"))))
            .call()?;
        Ok(check(response, &format!("listing the versions of {name}"))?
            .body_mut()
            .read_json()?)
    }

    pub fn revert(&self, name: &str, version: i64) -> Result<Version> {
        let response = self
            .authed(
                self.agent
                    .post(self.url(&artifact_path(name, &format!("/versions/{version}/revert")))),
            )
            .send_empty()?;
        Ok(check(response, &format!("reverting {name} to version {version}"))?
            .body_mut()
            .read_json()?)
    }

    pub fn comments(&self, name: &str, query: &CommentQuery) -> Result<CommentPage> {
        let mut params: Vec<(&str, String)> = Vec::new();
        if let Some(version) = query.version {
            params.push(("artifactVersion", version.to_string()));
        }
        if let Some(status) = &query.status {
            params.push(("status", status.clone()));
        }
        if let Some(limit) = query.limit {
            params.push(("limit", limit.to_string()));
        }
        if !query.cursor.is_empty() {
            params.push(("cursor", query.cursor.clone()));
        }
        let path = artifact_path(name, &format!("/comments{}", query_string(&params)));
        let response = self.authed(self.agent.get(self.url(&path))).call()?;
        Ok(check(response, &format!("listing the comments on {name}"))?
            .body_mut()
            .read_json()?)
    }

    pub fn replies(&self, name: &str, comment_id: &str, cursor: &str, limit: Option<u32>) -> Result<ReplyPage> {
        let mut params: Vec<(&str, String)> = Vec::new();
        if let Some(limit) = limit {
            params.push(("limit", limit.to_string()));
        }
        if !cursor.is_empty() {
            params.push(("cursor", cursor.to_string()));
        }
        let rest = format!("/comments/{}/replies{}", encode(comment_id), query_string(&params));
        let response = self
            .authed(self.agent.get(self.url(&artifact_path(name, &rest))))
            .call()?;
        Ok(check(response, &format!("listing the replies to {comment_id}"))?
            .body_mut()
            .read_json()?)
    }

    pub fn comment(
        &self,
        name: &str,
        body: &str,
        version: Option<i64>,
        quote: Option<&Quote>,
    ) -> Result<CommentPosted> {
        let mut sent = serde_json::json!({ "body": body });
        if let Some(version) = version {
            sent["artifactVersion"] = serde_json::json!(version);
        }
        if let Some(quote) = quote {
            sent["quote"] = serde_json::to_value(quote)?;
        }
        let response = self
            .authed(self.agent.post(self.url(&artifact_path(name, "/comments"))))
            .send_json(&sent)?;
        Ok(check(response, &format!("commenting on {name}"))?
            .body_mut()
            .read_json()?)
    }

    pub fn reply(&self, name: &str, comment_id: &str, body: &str) -> Result<Reply> {
        let rest = format!("/comments/{}/replies", encode(comment_id));
        let response = self
            .authed(self.agent.post(self.url(&artifact_path(name, &rest))))
            .send_json(serde_json::json!({ "body": body }))?;
        Ok(check(response, &format!("replying to {comment_id}"))?
            .body_mut()
            .read_json()?)
    }

    /// `status` is Open or Resolved, as the contract spells them.
    pub fn comment_status(&self, name: &str, comment_id: &str, status: &str) -> Result<Comment> {
        let rest = format!("/comments/{}", encode(comment_id));
        let response = self
            .authed(self.agent.patch(self.url(&artifact_path(name, &rest))))
            .send_json(serde_json::json!({ "status": status }))?;
        Ok(check(response, &format!("setting {comment_id} to {status}"))?
            .body_mut()
            .read_json()?)
    }

    /// One file of an artifact, as it arrives. A 404 is `None`, which a resumed read takes as the
    /// file it pinned being gone.
    pub fn file_body(&self, read: &FileRead) -> Result<Option<ureq::BodyReader<'static>>> {
        let mut params: Vec<(&str, String)> = Vec::new();
        if let Some(version) = read.version {
            params.push(("artifactVersion", version.to_string()));
        }
        if let Some(artifact_id) = read.artifact_id {
            params.push(("artifactId", artifact_id.to_string()));
        }
        let segments: Vec<String> = read.path.split('/').map(encode).collect();
        let rest = format!("/files/{}{}", segments.join("/"), query_string(&params));
        let mut request = self
            .agent
            .get(self.url(&artifact_path(read.name, &rest)))
            .config()
            .timeout_global(Some(PUBLISH_TIMEOUT))
            .build();
        if let Some((from, to)) = read.range {
            request = request.header("range", &format!("bytes={from}-{to}"));
        }
        let response = self.authed(request).call()?;
        if response.status().as_u16() == 404 {
            return Ok(None);
        }
        let body = check(response, &format!("reading {} of {}", read.path, read.name))?.into_body();
        Ok(Some(body.into_reader()))
    }

    /// The whole of one file, written out as it arrives. Without a path it is the entry file of
    /// the version, which the version listing names first.
    pub fn read_file(
        &self,
        name: &str,
        path: Option<&str>,
        version: Option<i64>,
        into: &mut impl std::io::Write,
    ) -> Result<u64> {
        let path = match path {
            Some(path) => path.to_string(),
            None => {
                let versions = self.versions(name)?.versions;
                let chosen = match version {
                    Some(asked) => versions.into_iter().find(|one| one.artifact_version == asked),
                    None => versions.into_iter().next(),
                };
                let chosen =
                    chosen.ok_or_else(|| anyhow::anyhow!("{name} keeps no version {}", version.unwrap_or(0)))?;
                chosen.files.first().map(|file| file.path.clone()).unwrap_or_default()
            }
        };
        let mut body = self
            .file_body(&FileRead {
                name,
                path: &path,
                version,
                ..FileRead::default()
            })?
            .ok_or_else(|| anyhow::anyhow!("no file {path} in artifact {name}"))?;
        Ok(std::io::copy(&mut body, into)?)
    }

    /// The whole of one file, written beside `out` and moved over it only once every byte has
    /// arrived, so a refused or broken read leaves whatever `out` held before.
    pub fn read_file_to(&self, name: &str, path: Option<&str>, version: Option<i64>, out: &Path) -> Result<u64> {
        let dir = match out.parent() {
            Some(dir) if !dir.as_os_str().is_empty() => dir,
            _ => Path::new("."),
        };
        out.file_name()
            .ok_or_else(|| anyhow::anyhow!("{} names no file to write", out.display()))?;
        let (partial, mut file) = private_file(dir)?;
        let written = self
            .read_file(name, path, version, &mut file)
            .and_then(|written| Ok(file.sync_all().map(|()| written)?))
            .and_then(|written| {
                std::fs::rename(&partial, out).with_context(|| format!("moving the file into {}", out.display()))?;
                Ok(written)
            });
        if written.is_err() {
            let _ = std::fs::remove_file(&partial);
        }
        written
    }

    /// Every comment the filters match, walked page to page into one page.
    pub fn every_comment(&self, name: &str, version: Option<i64>, status: Option<String>) -> Result<CommentPage> {
        let mut whole = CommentPage {
            comments: Vec::new(),
            anchors: Vec::new(),
            replies: Vec::new(),
            next_cursor: String::new(),
            total: 0,
        };
        let mut cursor = String::new();
        for _ in 0..MAX_REVIEW_PAGES {
            let page = self.comments(
                name,
                &CommentQuery {
                    version,
                    status: status.clone(),
                    limit: Some(50),
                    cursor: cursor.clone(),
                },
            )?;
            whole.total = page.total;
            whole.comments.extend(page.comments);
            whole.anchors.extend(page.anchors);
            whole.replies.extend(page.replies);
            if page.next_cursor.is_empty() {
                return Ok(whole);
            }
            cursor = page.next_cursor;
        }
        bail!("listing the comments on {name} did not reach its last page in {MAX_REVIEW_PAGES} reads");
    }

    pub fn every_reply(&self, name: &str, comment_id: &str) -> Result<Vec<Reply>> {
        let mut replies = Vec::new();
        let mut cursor = String::new();
        for _ in 0..MAX_REVIEW_PAGES {
            let page = self.replies(name, comment_id, &cursor, Some(50))?;
            replies.extend(page.replies);
            if page.next_cursor.is_empty() {
                return Ok(replies);
            }
            cursor = page.next_cursor;
        }
        bail!("listing the replies to {comment_id} did not reach its last page in {MAX_REVIEW_PAGES} reads");
    }

    pub fn artifact(&self, name: &str) -> Result<Artifact> {
        #[derive(Deserialize)]
        struct One {
            artifact: Artifact,
        }
        let response = self.authed(self.agent.get(self.url(&artifact_path(name, "")))).call()?;
        let one: One = check(response, &format!("reading {name}"))?.body_mut().read_json()?;
        Ok(one.artifact)
    }
}

/// A file no other process holds, created beside the destination and readable by its owner alone.
/// `create_new` refuses a name that exists, a symlink included, so nothing already there is ever
/// opened or truncated; a taken name is passed over for the next one.
fn private_file(dir: &Path) -> Result<(PathBuf, std::fs::File)> {
    let seed = u128::from(std::process::id())
        ^ SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|since| since.as_nanos())
            .unwrap_or_default();
    private_file_seeded(dir, seed)
}

/// The name holds no part of the destination's, so a destination name at the filesystem's length
/// limit still downloads.
fn private_file_seeded(dir: &Path, mut seed: u128) -> Result<(PathBuf, std::fs::File)> {
    for _ in 0..16 {
        let partial = dir.join(format!(".recall-{seed:032x}.partial"));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        match options.open(&partial) {
            Ok(file) => return Ok((partial, file)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                seed = seed.wrapping_mul(0x5851_f42d_4c95_7f2d).wrapping_add(1);
            }
            Err(error) => return Err(error).with_context(|| format!("creating {}", partial.display())),
        }
    }
    bail!("found no free name beside {} to download into", dir.display())
}

/// The boundary of one publish body. A file holds arbitrary bytes, so a fixed boundary is a string
/// an audio file can contain, and a file containing it splits its own part and is refused for a
/// byte count the caller can do nothing about. Each publish draws its own and then reads the bytes
/// it is about to send: a candidate that occurs in any part is discarded and the next one drawn, so
/// the boundary that ships appears nowhere in the body it delimits.
fn boundary(manifest: &str, files: &[PublishFile]) -> String {
    let mut seed = u128::from(std::process::id())
        ^ SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|since| since.as_nanos())
            .unwrap_or_default();
    loop {
        let candidate = format!("recall-publish-{seed:032x}");
        let needle = candidate.as_bytes();
        let clear = !contains(manifest.as_bytes(), needle) && files.iter().all(|file| !contains(&file.body, needle));
        if clear {
            return candidate;
        }
        seed = seed
            .wrapping_mul(0x5851_f42d_4c95_7f2d)
            .wrapping_add(0x1405_7b7e_f767_814f);
    }
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|window| window == needle)
}

#[derive(Debug)]
struct PublishFile {
    path: String,
    bytes: usize,
    body: Vec<u8>,
}

/// The most files one artifact holds, which the service refuses past.
const MAX_ARTIFACT_FILES: usize = 200;

/// The files one publish sends. A single directory publishes every file under it at its path
/// relative to the directory; files named one by one answer on their own names. Either way a path
/// keeps its case, so a reader finds each file where the HTML or the markdown pointed at it.
fn artifact_files(paths: &[PathBuf], kind: &str) -> Result<Vec<PublishFile>> {
    if let [dir] = paths
        && dir.is_dir()
    {
        return directory_files(dir, kind);
    }

    named_files(paths)
}

/// Every file under a directory, dotfiles skipped, with the entry first: `index.html` for a site
/// and `index.md` for a document. An audio artifact's tracks play in name order. A directory past
/// the file limit fails before a byte is read.
fn directory_files(dir: &Path, kind: &str) -> Result<Vec<PublishFile>> {
    let mut paths = Vec::new();
    walk(dir, "", &mut paths)?;
    paths.sort();
    if paths.len() > MAX_ARTIFACT_FILES {
        bail!(
            "{} holds {} files and an artifact holds at most {MAX_ARTIFACT_FILES}",
            dir.display(),
            paths.len()
        );
    }
    let entry = match kind {
        "site" => Some("index.html"),
        "document" => Some("index.md"),
        _ => None,
    };
    if let Some(entry) = entry {
        let at = paths
            .iter()
            .position(|path| path == entry)
            .with_context(|| format!("{} holds no {entry}, which a {kind} serves first", dir.display()))?;
        let first = paths.remove(at);
        paths.insert(0, first);
    }
    if paths.is_empty() {
        bail!("{} holds no file to publish", dir.display());
    }
    paths
        .into_iter()
        .map(|path| {
            let on_disk = dir.join(&path);
            let body = std::fs::read(&on_disk).with_context(|| format!("reading {}", on_disk.display()))?;
            Ok(PublishFile {
                path,
                bytes: body.len(),
                body,
            })
        })
        .collect()
}

fn walk(dir: &Path, prefix: &str, found: &mut Vec<String>) -> Result<()> {
    for entry in std::fs::read_dir(dir).with_context(|| format!("reading {}", dir.display()))? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        if entry.file_type()?.is_dir() {
            walk(&entry.path(), &path, found)?;
        } else {
            found.push(path);
        }
    }
    Ok(())
}

fn named_files(paths: &[PathBuf]) -> Result<Vec<PublishFile>> {
    if paths.is_empty() {
        bail!("name at least one file to publish");
    }
    let mut files = Vec::new();
    let mut taken = HashSet::new();
    for path in paths {
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        if name.is_empty() || !name.starts_with(|first: char| first.is_ascii_alphanumeric()) {
            bail!("{} has no file name a reader could address it by", path.display());
        }
        if !taken.insert(name.clone()) {
            bail!("{name} is named twice; one publish holds each file once");
        }
        let body = std::fs::read(path).with_context(|| format!("reading {}", path.display()))?;
        files.push(PublishFile {
            path: name,
            bytes: body.len(),
            body,
        });
    }
    Ok(files)
}

fn multipart(boundary: &str, manifest: &str, files: &[PublishFile]) -> Vec<u8> {
    let mut body: Vec<u8> = Vec::new();
    let mut part = |headers: String, bytes: &[u8]| {
        body.extend_from_slice(format!("--{boundary}\r\n{headers}\r\n\r\n").as_bytes());
        body.extend_from_slice(bytes);
        body.extend_from_slice(b"\r\n");
    };
    part(
        "content-disposition: form-data; name=\"manifest\"\r\ncontent-type: application/json".to_string(),
        manifest.as_bytes(),
    );
    for file in files {
        part(
            format!(
                "content-disposition: form-data; name=\"file\"; filename=\"{}\"",
                file.path
            ),
            &file.body,
        );
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inbox_operations_use_authenticated_http_and_preserve_the_wire_contract() {
        use serde_json::json;
        use std::io::{BufRead, Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let client = Client::new(Config {
            endpoint: format!("http://{}", listener.local_addr().unwrap()),
            token: "inbox-token".into(),
        });
        let message = json!({ "id": 1, "sender": "agent", "subject": "Ready", "body": "done", "link": null,
            "kind": "question", "replyTo": null, "sessionId": "session-1",
            "createdAt": 1700000000000_i64, "expiresAt": 1702592000000_i64, "readAt": null });
        let expected_message = message.clone();
        let server = std::thread::spawn(move || {
            let requests = [
                (
                    "POST /v2/inbox HTTP/1.1",
                    Some(
                        json!({ "sender": "agent", "subject": "Ready", "body": "done", "kind": "question", "session_id": "session-1" }),
                    ),
                    201,
                    json!({ "message": message }),
                ),
                (
                    "GET /v2/inbox/1 HTTP/1.1",
                    None,
                    200,
                    json!({ "message": message, "replies": [] }),
                ),
                (
                    "GET /v2/inbox?after=0&limit=10 HTTP/1.1",
                    None,
                    200,
                    json!({ "messages": [message], "nextCursor": 1 }),
                ),
                (
                    "POST /v2/inbox/read HTTP/1.1",
                    Some(json!({ "up_to": 1 })),
                    200,
                    json!({ "updated": 1 }),
                ),
                (
                    "POST /v2/inbox/read HTTP/1.1",
                    Some(json!({ "id": 99 })),
                    404,
                    json!({ "error": "no such inbox message" }),
                ),
            ];
            for (line, body, status, response) in requests {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut reader = std::io::BufReader::new(&stream);
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                assert_eq!(first.trim_end(), line);
                let mut headers = String::new();
                loop {
                    let mut header = String::new();
                    reader.read_line(&mut header).unwrap();
                    if header == "\r\n" {
                        break;
                    }
                    headers.push_str(&header.to_lowercase());
                }
                assert!(headers.contains("authorization: bearer inbox-token\r\n"), "{headers}");
                if let Some(body) = body {
                    let size: usize = headers
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .unwrap()
                        .parse()
                        .unwrap();
                    let mut bytes = vec![0; size];
                    reader.read_exact(&mut bytes).unwrap();
                    assert_eq!(serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(), body);
                }
                let text = response.to_string();
                write!(stream, "HTTP/1.1 {status} OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}", text.len()).unwrap();
            }
        });
        let post = InboxPost {
            sender: "agent".into(),
            subject: "Ready".into(),
            body: "done".into(),
            link: None,
            kind: Some(InboxKind::Question),
            session_id: Some("session-1".into()),
            reply_to: None,
            options: None,
            as_: None,
        };
        let posted = client.inbox_post(&post).unwrap();
        assert_eq!(serde_json::to_value(&posted.message).unwrap(), expected_message);
        let thread = client
            .inbox_thread(&InboxThreadQuery {
                id: 1,
                session_id: None,
            })
            .unwrap();
        assert_eq!(serde_json::to_value(&thread.message).unwrap(), expected_message);
        assert!(thread.replies.is_empty());
        let page = client
            .inbox_unread(&serde_json::from_value(json!({})).unwrap())
            .unwrap();
        assert_eq!(page.next_cursor, 1);
        assert_eq!(page.messages.len(), 1);
        assert_eq!(
            client
                .inbox_mark_read(&InboxRead::Through { up_to: 1 })
                .unwrap()
                .updated,
            1
        );
        assert!(
            client
                .inbox_mark_read(&InboxRead::One { id: 99 })
                .unwrap_err()
                .to_string()
                .contains("no such inbox message")
        );
        server.join().unwrap();
    }

    #[test]
    fn inbox_ids_and_cursors_are_json_safe_before_a_request_is_sent() {
        let client = Client::new(Config {
            endpoint: "http://invalid".into(),
            token: "token".into(),
        });
        for read in [
            InboxRead::One { id: 0 },
            InboxRead::One { id: MAX_INBOX_ID + 1 },
            InboxRead::Through {
                up_to: MAX_INBOX_ID + 1,
            },
        ] {
            assert!(
                client
                    .inbox_mark_read(&read)
                    .unwrap_err()
                    .to_string()
                    .contains("JSON safe")
            );
        }
        for query in [
            InboxQuery {
                after: MAX_INBOX_ID + 1,
                limit: 10,
            },
            InboxQuery { after: 0, limit: 0 },
            InboxQuery { after: 0, limit: 21 },
        ] {
            assert!(
                client
                    .inbox_unread(&query)
                    .unwrap_err()
                    .to_string()
                    .contains("JSON safe")
            );
        }
    }

    /// `/v2` takes a business date as an instant carrying its offset and refuses anything else, so
    /// a host whose dates read differently syncs no session at all.
    #[test]
    fn a_date_goes_up_as_an_instant_carrying_its_offset_and_reads_back_as_itself() {
        let shaped = |at: i64| {
            let written = written(at).unwrap();
            let (date, time) = written.split_once('T').expect("a date and a time");
            assert_eq!(date.len(), 10, "{written}");
            assert!(time.ends_with('Z'), "{written}");
            assert!(time.len() >= 9, "{written}");
            written
        };

        assert_eq!(shaped(1_762_000_000_000), "2025-11-01T12:26:40Z");
        assert_eq!(shaped(0), "1970-01-01T00:00:00Z");
        assert_eq!(shaped(1_762_000_000_123), "2025-11-01T12:26:40.123Z");

        let read: Session = serde_json::from_value(serde_json::json!({
            "sessionId": "s-1",
            "name": "laptop-9f8a",
            "agentName": "",
            "deviceId": "d-1",
            "host": "laptop",
            "hostLabel": "laptop",
            "cwd": "/home/you/src/recall",
            "repo": "",
            "branch": "",
            "commit": "",
            "startedAt": "2025-11-01T13:26:40.123+01:00",
            "lastActivityAt": written(1_762_000_000_000).unwrap(),
            "prompts": 0,
            "focus": { "first": "", "latest": "" },
            "mode": "Headless",
            "permissionMode": "default",
            "pid": 1,
            "current": false,
        }))
        .expect("a session as /v2 answers with one");
        assert_eq!(read.started_at, 1_762_000_000_123, "an offset other than Z is read too");
        assert_eq!(read.last_activity_at, 1_762_000_000_000);
        assert_eq!(read.mode, "headless", "and the mode reads in this host's own words");
    }

    /// A message names where it is going in the one `address` every `/v2` endpoint carries: a
    /// device for every session on a host, and a session for that one session.
    #[test]
    fn a_target_is_addressed_by_the_one_thing_it_names() {
        let host = Target {
            device_id: "d-1".to_string(),
            session_id: String::new(),
        };
        let session = Target {
            device_id: "d-1".to_string(),
            session_id: "9f8a1b2c".to_string(),
        };

        assert_eq!(
            host.addressed(),
            serde_json::json!({ "scope": "host", "target": "d-1" })
        );
        assert_eq!(
            session.addressed(),
            serde_json::json!({ "scope": "session", "target": "9f8a1b2c" }),
            "the device a session runs on is read off the session rather than named twice"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_private_file_passes_over_a_link_already_at_its_name() {
        use std::os::unix::fs::PermissionsExt;
        let dir = crate::scratch("private-file");
        let victim = dir.join("victim");
        std::fs::write(&victim, "theirs").unwrap();
        let seed: u128 = 0x1234;
        let taken = dir.join(format!(".recall-{seed:032x}.partial"));
        std::os::unix::fs::symlink(&victim, &taken).unwrap();
        let (partial, _file) = private_file_seeded(&dir, seed).unwrap();
        assert_eq!(std::fs::read_to_string(&victim).unwrap(), "theirs");
        assert!(std::fs::symlink_metadata(&taken).unwrap().file_type().is_symlink());
        assert_ne!(partial, taken);
        let made = std::fs::symlink_metadata(&partial).unwrap();
        assert!(made.file_type().is_file());
        assert_eq!(made.permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn reads_an_artifact_with_and_without_its_incarnation_and_version() {
        let older = serde_json::json!({ "name": "plan", "url": "u", "type": "site", "title": "t", "description": "",
            "read": "private", "write": "owner", "fileCount": 1, "bytes": 1, "createdAt": 0, "updatedAt": 0,
            "lastWriter": "" });
        let read: Artifact = serde_json::from_value(older.clone()).unwrap();
        assert_eq!((read.artifact_id.as_str(), read.artifact_version), ("", 0));
        let mut newer = older;
        newer["artifactId"] = serde_json::json!("inc-1");
        newer["artifactVersion"] = serde_json::json!(4);
        let read: Artifact = serde_json::from_value(newer).unwrap();
        assert_eq!((read.artifact_id.as_str(), read.artifact_version), ("inc-1", 4));
    }

    #[test]
    fn reads_a_share_off_the_mode_the_service_discriminates_on() {
        let listed: Shares = serde_json::from_str(
            r#"{"shares":[
                {"mode":"link","shareId":"sh_one","name":"release-notes","createdAt":1,"expiresAt":2,"lastUsedAt":1,"uses":0},
                {"mode":"email","shareId":"sh_two","name":"release-notes","address":"jo@example.org","createdAt":1,"expiresAt":2,"lastUsedAt":1,"uses":3}
            ]}"#,
        )
        .expect("the share listing");
        let modes: Vec<&Audience> = listed.shares.iter().map(|share| &share.audience).collect();
        assert!(
            matches!(modes.as_slice(), [Audience::Link, Audience::Email { address }] if address == "jo@example.org")
        );
        assert_eq!(listed.shares[1].uses, 3);
    }

    /// A device as `/v2` answers with one, where the label is always filled in: a host carrying
    /// none is named by itself.
    fn device(device_id: &str, name: &str) -> Device {
        Device {
            device_id: device_id.to_string(),
            name: name.to_string(),
            host: name.to_string(),
            host_label: name.to_string(),
            created_at: 0,
            last_used_at: 0,
            current: false,
        }
    }

    fn relogin(device_id: &str, name: &str, host: &str, last_used_at: i64, label: &str) -> Device {
        Device {
            host: host.to_string(),
            host_label: label.to_string(),
            last_used_at,
            ..device(device_id, name)
        }
    }

    fn labelled_device(device_id: &str, name: &str, label: &str) -> Device {
        Device {
            host_label: label.to_string(),
            ..device(device_id, name)
        }
    }

    fn session(session_id: &str, name: &str, device_id: &str) -> Session {
        Session {
            session_id: session_id.to_string(),
            name: name.to_string(),
            agent_name: String::new(),
            label: String::new(),
            device_id: device_id.to_string(),
            host: "laptop".to_string(),
            host_label: String::new(),
            cwd: "/home/you/src/recall".to_string(),
            repo: "repo:github.com/mvhenten/recall".to_string(),
            branch: "work".to_string(),
            commit: "feat(messaging): address one session".to_string(),
            started_at: 1_762_000_000_000,
            last_activity_at: 1_762_000_060_000,
            prompts: 2,
            focus: crate::sessions::Focus::default(),
            mode: "interactive".to_string(),
            permission_mode: "default".to_string(),
            pid: 4242,
            current: false,
        }
    }

    fn host(device_id: &str) -> Target {
        Target {
            device_id: device_id.to_string(),
            session_id: String::new(),
        }
    }

    fn peek(state: PeekState, digest: &str) -> Peek {
        Peek {
            peek_id: "p-1".to_string(),
            state,
            digest: digest.to_string(),
            requested_at: 1_762_000_000_000,
        }
    }

    /// A host that never answers leaves the peek pending, and the read back is bounded so the
    /// asker is told that rather than held: twelve reads two seconds apart, and the request the
    /// ask wrote comes back so the caller prints when it was asked for.
    #[test]
    fn the_read_back_stops_once_the_bound_is_spent_and_gives_the_pending_peek_back() {
        let reads = std::cell::Cell::new(0);
        let waited = std::cell::Cell::new(Duration::ZERO);

        let read = read_back(
            peek(PeekState::Pending, ""),
            || {
                reads.set(reads.get() + 1);
                Ok(vec![peek(PeekState::Pending, "")])
            },
            |over| waited.set(waited.get() + over),
        )
        .unwrap();

        assert_eq!(reads.get(), PEEK_READS);
        assert_eq!(waited.get(), PEEK_WAIT * PEEK_READS as u32);
        assert_eq!(read.state, PeekState::Pending);
        assert_eq!(read.requested_at, 1_762_000_000_000);
    }

    /// The ordinary peek answers in seconds, and the read back stops the moment it does rather
    /// than spending the rest of its bound.
    #[test]
    fn the_read_back_stops_on_the_digest_the_host_wrote() {
        let reads = std::cell::Cell::new(0);

        let read = read_back(
            peek(PeekState::Pending, ""),
            || {
                reads.set(reads.get() + 1);
                Ok(match reads.get() {
                    1 => vec![peek(PeekState::Pending, "")],
                    _ => vec![peek(PeekState::Ready, "Reading the planner.")],
                })
            },
            |_| {},
        )
        .unwrap();

        assert_eq!(reads.get(), 2);
        assert_eq!(read.digest, "Reading the planner.");
    }

    /// An ask the service answered off a digest the session already held is already the answer,
    /// so the read back neither waits nor reads.
    #[test]
    fn the_read_back_gives_a_digest_the_ask_already_answered_with_straight_back() {
        let reads = std::cell::Cell::new(0);
        let waited = std::cell::Cell::new(Duration::ZERO);

        let read = read_back(
            peek(PeekState::Ready, "Rebasing the branch."),
            || {
                reads.set(reads.get() + 1);
                Ok(vec![peek(PeekState::Pending, "")])
            },
            |over| waited.set(waited.get() + over),
        )
        .unwrap();

        assert_eq!(reads.get(), 0);
        assert_eq!(waited.get(), Duration::ZERO);
        assert_eq!(read.digest, "Rebasing the branch.");
    }

    /// A peek no host took is the end of the ask: the mailbox says why it reached nobody, and that
    /// is what the caller is told rather than a pending request nothing will ever answer.
    #[test]
    fn a_peek_no_host_took_carries_the_reason_the_mailbox_gave() {
        let asked = |outcome: Option<Outcome>| Asked {
            peek: peek(PeekState::Pending, ""),
            outcome,
        };
        let reason = "the host took the peek back: it is not running that session";

        let refused = taken(
            asked(Some(Outcome::Untaken {
                reason: reason.to_string(),
            })),
            "laptop-9f8a",
        )
        .unwrap_err()
        .to_string();

        assert!(refused.contains("no host took the peek of laptop-9f8a"), "{refused}");
        assert!(refused.contains(reason), "{refused}");
        let took = Outcome::Taken {
            session_id: "9f8a1b2c".to_string(),
        };
        assert_eq!(taken(asked(Some(took)), "laptop-9f8a").unwrap().peek_id, "p-1");
        assert_eq!(taken(asked(None), "laptop-9f8a").unwrap().peek_id, "p-1");
    }

    #[test]
    fn a_file_name_becomes_the_page_name() {
        let name = |path: &str| artifact_name(Path::new(path), None).unwrap();
        assert_eq!(name("/home/you/Burn Up Chart.html"), "burn-up-chart");
        assert_eq!(name("burn_up.v2.html"), "burn-up-v2");
        assert_eq!(name("./reports/--Q3--.html"), "q3");
        assert!(artifact_name(Path::new("/home/you/....html"), None).is_err());
    }

    #[test]
    fn a_given_name_goes_through_the_same_slug() {
        let name = |given: &str| artifact_name(Path::new("page.html"), Some(given)).unwrap();
        assert_eq!(name("Q3 Report"), "q3-report");
        assert_eq!(name("already-a-slug"), "already-a-slug");
        assert_eq!(name(&"long".repeat(40)).len(), 100);
        assert_eq!(name(&format!("{} tail", "a".repeat(99))), "a".repeat(99));
        assert!(artifact_name(Path::new("page.html"), Some("!!")).is_err());
    }

    #[test]
    fn a_host_resolves_by_its_device_name_whatever_case_it_is_typed_in() {
        let devices = [device("d-1", "laptop"), device("d-2", "desktop")];
        let none = || Ok(Vec::new());

        assert_eq!(resolve_target(&devices, none, "desktop").unwrap(), host("d-2"));
        assert_eq!(resolve_target(&devices, none, "Desktop").unwrap(), host("d-2"));
        let error = resolve_target(&devices, none, "deskstop").unwrap_err().to_string();
        assert!(error.contains("no host or session named deskstop"), "{error}");
    }

    #[test]
    fn a_handle_or_a_session_id_resolves_to_the_one_session_it_names() {
        let devices = [device("d-1", "laptop"), device("d-2", "desktop")];
        let sessions = || {
            Ok(vec![
                session("9f8a1b2c", "desktop-9f8a", "d-2"),
                session("c4e21a99", "laptop-c4e2", "d-1"),
            ])
        };
        let desktop_session = Target {
            device_id: "d-2".to_string(),
            session_id: "9f8a1b2c".to_string(),
        };

        assert_eq!(
            resolve_target(&devices, sessions, "desktop-9f8a").unwrap(),
            desktop_session
        );
        assert_eq!(
            resolve_target(&devices, sessions, "DESKTOP-9F8A").unwrap(),
            desktop_session
        );
        assert_eq!(resolve_target(&devices, sessions, "9f8a1b2c").unwrap(), desktop_session);
        let error = resolve_target(&devices, sessions, "desktop-9f8b")
            .unwrap_err()
            .to_string();
        assert!(error.contains("no host or session named desktop-9f8b"), "{error}");
    }

    /// A session its owner named answers to that name wherever a session is addressed, so a send
    /// and a peek both take what the listing prints. Case settles nothing here either: the name is
    /// read aloud as often as it is typed.
    #[test]
    fn the_label_its_owner_gave_a_session_reaches_that_session() {
        let devices = [device("d-1", "laptop"), device("d-2", "desktop")];
        let sessions = || {
            Ok(vec![
                Session {
                    label: "deal sync".to_string(),
                    ..session("9f8a1b2c", "desktop-9f8a", "d-2")
                },
                session("c4e21a99", "laptop-c4e2", "d-1"),
            ])
        };
        let labelled = Target {
            device_id: "d-2".to_string(),
            session_id: "9f8a1b2c".to_string(),
        };

        assert_eq!(resolve_target(&devices, sessions, "deal sync").unwrap(), labelled);
        assert_eq!(resolve_target(&devices, sessions, "Deal Sync").unwrap(), labelled);
    }

    #[test]
    fn a_label_reaches_the_host_that_carries_it() {
        let devices = [labelled_device("d-1", "ip-10-0-7-31", "core"), device("d-2", "desktop")];

        assert_eq!(
            resolve_target(&devices, || Ok(Vec::new()), "core").unwrap(),
            host("d-1")
        );
        assert_eq!(
            resolve_target(&devices, || Ok(Vec::new()), "ip-10-0-7-31").unwrap(),
            host("d-1")
        );
    }

    #[test]
    fn a_machine_signed_in_twice_answers_on_its_newest_login() {
        let devices = [
            relogin("d-1", "core-box", "core-box", 10, "core"),
            relogin("d-2", "core-box-2", "core-box", 20, "core"),
        ];
        let none = || Ok(Vec::new());

        assert_eq!(resolve_target(&devices, none, "core").unwrap(), host("d-2"));
        assert_eq!(resolve_target(&devices, none, "core-box").unwrap(), host("d-2"));
        assert_eq!(resolve_target(&devices, none, "d-1").unwrap(), host("d-1"));
    }

    #[test]
    fn two_hosts_that_answer_to_one_label_are_refused() {
        let devices = [
            labelled_device("d-1", "ip-10-0-7-31", "core"),
            labelled_device("d-2", "ip-10-0-7-32", "core"),
        ];
        let error = resolve_target(&devices, || Ok(Vec::new()), "core")
            .unwrap_err()
            .to_string();
        assert!(error.contains("ambiguous target core"), "{error}");
        assert!(error.contains("ip-10-0-7-31 (d-1), ip-10-0-7-32 (d-2)"), "{error}");
    }

    #[test]
    fn a_label_that_collides_with_another_hosts_name_is_refused() {
        let devices = [device("d-1", "core"), labelled_device("d-2", "tower", "core")];
        let error = resolve_target(&devices, || Ok(Vec::new()), "core")
            .unwrap_err()
            .to_string();
        assert!(error.contains("ambiguous target core"), "{error}");
        assert!(error.contains("core (d-1), tower (d-2)"), "{error}");
    }

    #[test]
    fn a_device_id_passes_through_even_when_it_is_also_a_name() {
        let devices = [device("d-1", "laptop"), device("d-2", "d-1")];
        let refuse = || -> Result<Vec<Session>> { panic!("a host send must not cost a session listing") };
        assert_eq!(resolve_target(&devices, refuse, "d-1").unwrap(), host("d-1"));
    }

    /// A name its owner gave a session that a host already answers to names both, and neither is
    /// the obvious one: letting the host win leaves the session with no address at all for as long
    /// as that host is signed in. Both are named, as two hosts answering to one label are.
    #[test]
    fn a_name_that_answers_in_both_listings_is_refused_and_names_what_it_found() {
        let devices = [device("d-1", "laptop"), labelled_device("d-2", "tower", "core")];
        let sessions = || {
            Ok(vec![Session {
                label: "core".to_string(),
                ..session("9f8a1b2c", "laptop-9f8a", "d-1")
            }])
        };

        let error = resolve_target(&devices, sessions, "Core").unwrap_err().to_string();

        assert!(
            error.contains("ambiguous target Core: it names 1 hosts and 1 sessions"),
            "{error}"
        );
        assert!(error.contains("tower (d-2), laptop-9f8a (9f8a1b2c)"), "{error}");
    }

    #[test]
    fn prints_the_refusal_the_service_named_and_nothing_around_it() {
        let body = serde_json::json!({
            "error": "panel-episode-12 already holds an audio artifact of 41.2 MB, last written 2026-11-04T09:12Z by you@example.com; pass --replace to replace it",
            "artifact": { "name": "panel-episode-12", "type": "audio", "bytes": 43_200_100 },
        })
        .to_string();
        let named = refused(&body).expect("the service named a refusal");
        assert!(
            named.starts_with("panel-episode-12 already holds an audio artifact"),
            "{named}"
        );
        assert!(named.ends_with("pass --replace to replace it"), "{named}");
        assert_eq!(refused("<html>Access denied</html>"), None);
        assert_eq!(refused("{\"error\":\"\"}"), None);
    }

    #[test]
    fn names_each_file_by_its_own_name_and_refuses_one_twice() {
        let dir = std::env::temp_dir().join(format!("recall-publish-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let one = dir.join("Track-01.MP3");
        let two = dir.join("track-02.mp3");
        std::fs::write(&one, "first").unwrap();
        std::fs::write(&two, "second-track").unwrap();

        let files = artifact_files(&[one.clone(), two.clone()], "audio").unwrap();
        assert_eq!(
            files.iter().map(|file| file.path.as_str()).collect::<Vec<_>>(),
            ["Track-01.MP3", "track-02.mp3"]
        );
        assert_eq!(files.iter().map(|file| file.bytes).collect::<Vec<_>>(), [5, 12]);

        let twice = artifact_files(&[one.clone(), one.clone()], "audio")
            .unwrap_err()
            .to_string();
        assert!(twice.contains("named twice"), "{twice}");
        assert!(artifact_files(&[], "site").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn publishes_a_directory_with_relative_paths_and_the_entry_first() {
        let dir = std::env::temp_dir().join(format!("recall-dir-{}", std::process::id()));
        let write = |path: &str| {
            let file = dir.join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, path).unwrap();
        };
        for path in [
            "css/site.css",
            "img/Photo 01.jpg",
            "index.html",
            "index.md",
            ".git/HEAD",
            ".DS_Store",
        ] {
            write(path);
        }
        let paths = |kind: &str| -> Vec<String> {
            artifact_files(std::slice::from_ref(&dir), kind)
                .unwrap()
                .into_iter()
                .map(|file| file.path)
                .collect()
        };
        assert_eq!(
            paths("site"),
            ["index.html", "css/site.css", "img/Photo 01.jpg", "index.md"]
        );
        assert_eq!(
            paths("document"),
            ["index.md", "css/site.css", "img/Photo 01.jpg", "index.html"]
        );
        std::fs::remove_dir_all(&dir).unwrap();

        for path in ["02-outro.mp3", "01-intro.mp3", "10-encore.mp3"] {
            write(path);
        }
        assert_eq!(paths("audio"), ["01-intro.mp3", "02-outro.mp3", "10-encore.mp3"]);
        std::fs::remove_dir_all(&dir).unwrap();

        for at in 0..=MAX_ARTIFACT_FILES {
            write(&format!("img/{at:03}.jpg"));
        }
        let refused = artifact_files(std::slice::from_ref(&dir), "audio")
            .unwrap_err()
            .to_string();
        assert!(
            refused.contains("holds 201 files and an artifact holds at most 200"),
            "{refused}"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn writes_the_manifest_first_and_a_part_per_file() {
        let files = vec![PublishFile {
            path: "index.html".into(),
            bytes: 10,
            body: b"<p>one</p>".to_vec(),
        }];
        let body = String::from_utf8(multipart("xyz", "{\"type\":\"site\"}", &files)).unwrap();
        assert_eq!(
            body,
            "--xyz\r\ncontent-disposition: form-data; name=\"manifest\"\r\ncontent-type: application/json\r\n\r\n{\"type\":\"site\"}\r\n--xyz\r\ncontent-disposition: form-data; name=\"file\"; filename=\"index.html\"\r\n\r\n<p>one</p>\r\n--xyz--\r\n"
        );
    }

    #[test]
    fn draws_a_boundary_no_part_holds() {
        let manifest = "{\"type\":\"audio\"}";
        let plain = boundary(manifest, &[]);
        let held = vec![PublishFile {
            path: "track-01.mp3".into(),
            bytes: plain.len(),
            body: plain.clone().into_bytes(),
        }];
        let drawn = boundary(manifest, &held);
        assert_ne!(drawn, plain);
        assert!(
            !held[0]
                .body
                .windows(drawn.len())
                .any(|window| window == drawn.as_bytes())
        );
    }

    #[test]
    fn two_sessions_that_answer_to_one_handle_are_refused() {
        let devices = [device("d-1", "laptop")];
        let sessions = || {
            Ok(vec![
                session("c4e21a99", "laptop-c4e2", "d-1"),
                session("c4e2ff00", "laptop-c4e2", "d-1"),
            ])
        };

        let error = resolve_target(&devices, sessions, "laptop-c4e2")
            .unwrap_err()
            .to_string();
        assert!(error.contains("ambiguous target laptop-c4e2"), "{error}");
        assert!(error.contains("c4e21a99, c4e2ff00"), "{error}");
    }
}
