import { DurableObject } from "cloudflare:workers";
import { createTenant, type TenantApi, type TenantCall, type TenantEnv } from "./app";
import type { ArtifactListInput, ArtifactRecord, ArtifactVersionRecord } from "./artifacts";
import { accountStoreOf, type TenantDb, tenantStoreOf } from "./db";
import type { Caller } from "./device";
import { migrateDurableObject } from "./durable-migrate";
import type { InboxMessage, InboxPage, InboxResult } from "./inbox";
import type { Env } from "./index";
import type { ToolCall, ToolResult } from "./mcp";
import { workDriverGrants } from "./schema/work";
import {
  type ArtifactComment,
  type ArtifactCommentPage,
  type ArtifactCommentPosted,
  type ArtifactCommentReply,
  type ArtifactCommentReplyPage,
  type ArtifactCommit,
  type ArtifactCounts,
  type ArtifactMatches,
  type ArtifactPage,
  adoptArtifacts,
  artifactCounts,
  beginUnpublish,
  type CommentInput,
  type CommentPageInput,
  type Cursor,
  claimRevision,
  commentPage,
  createArtifact,
  dropVersions,
  finishDeletion,
  getArtifact,
  listArtifactPage,
  listArtifactVersions,
  markInboxRead,
  markReleased,
  type PendingDeletion,
  pendingDeletion,
  pendingTrims,
  postComment,
  postInbox,
  postReply,
  type ReplaceOutcome,
  type ReplyInput,
  type ReplyPageInput,
  type ReviewOutcome,
  type ReviewTarget,
  readArtifactVersion,
  replaceArtifact,
  replyPage,
  type StatusInput,
  searchArtifacts,
  setCommentStatus,
  type TrimVersion,
  unreadInbox,
} from "./store";
import { TENANT_MIGRATIONS } from "./tenant-migrations";
import { bumpWorkChangeSeq } from "./work";

// The embedder comes over as a function, which RPC hands this object as a live capability back
// into the Worker's request. Held past the answer it keeps the session open until the request that
// owns it ends, and workerd books every such invocation a client disconnect, so the capability goes
// back the moment the call is answered. In process there is no stub and nothing to give back.
const release = (call: TenantCall): void => {
  const embed: unknown = call.embed;
  if (typeof embed !== "function" || !(Symbol.dispose in embed)) return;
  const dispose = embed[Symbol.dispose];
  if (typeof dispose === "function") dispose.call(embed);
};

// One account's own rows, in one object addressed by its user id. The Worker proves who is asking
// and then calls in here; everything below the device token runs against this object's SQLite,
// which no other account can reach.
//
// It sits beside `Mailbox` rather than inside it. The bus holds a hibernating WebSocket per
// listening host in a single-threaded object, and a store read queued behind a socket event would
// be a listing waiting on somebody else's message.
export class Tenant extends DurableObject<Env> {
  private readonly db: TenantDb;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = tenantStoreOf(ctx.storage);
    // A tenant comes into being empty, so the first touch lays the schema down and every touch
    // after reads one row to find there is nothing to do.
    void ctx.blockConcurrencyWhile(async () => {
      migrateDurableObject(ctx.storage.sql, TENANT_MIGRATIONS);
    });
  }

  async api(request: Request, caller: Caller, call: TenantCall): Promise<Response> {
    try {
      return await this.half(call).api(request, this.store(), caller);
    } finally {
      release(call);
    }
  }

  async tool(made: ToolCall, caller: Caller, call: TenantCall): Promise<ToolResult> {
    try {
      return await this.half(call).tool(made, this.store(), caller);
    } finally {
      release(call);
    }
  }

  async grantDriver(grant: typeof workDriverGrants.$inferInsert): Promise<number> {
    return this.db.transaction((tx) => {
      tx.insert(workDriverGrants).values(grant).run();
      return bumpWorkChangeSeq(tx, grant.userId);
    });
  }

  // The artifact rows, which the Worker reads rather than the object's own halves. The collection
  // streams a publish straight into R2 and serves an artifact's bytes back out of it, and routing
  // that through here would carry sixty-four megabytes Worker to object to storage for nothing;
  // what the Worker cannot hold is the rows, so those and nothing else cross here. Every one
  // names the account it is for, and an id that is not this object's matches no row of it.
  artifact(userId: string, name: string): Promise<ArtifactRecord | null> {
    return getArtifact(this.db, userId, name);
  }

  artifactPage(userId: string, input: ArtifactListInput, cursor: Cursor): Promise<ArtifactPage> {
    return listArtifactPage(this.db, userId, input, cursor);
  }

  artifactMatches(userId: string, type: string, match: string, limit: number): Promise<ArtifactMatches> {
    return searchArtifacts(this.db, userId, type, match, limit);
  }

  artifactTally(userId: string): Promise<ArtifactCounts> {
    return artifactCounts(this.db, userId);
  }

  claimArtifactRevision(userId: string, name: string): Promise<number> {
    return claimRevision(this.db, userId, name);
  }

  createArtifact(commit: ArtifactCommit): Promise<ArtifactRecord | null> {
    return createArtifact(this.db, commit);
  }

  replaceArtifact(commit: ArtifactCommit, from: ArtifactRecord): Promise<ReplaceOutcome> {
    return replaceArtifact(this.db, commit, from);
  }

  pendingTrims(_userId: string, artifactId: string): Promise<TrimVersion[]> {
    return pendingTrims(this.db, artifactId);
  }

  dropVersions(_userId: string, artifactId: string, revs: number[]): Promise<void> {
    return dropVersions(this.db, artifactId, revs);
  }

  beginUnpublish(userId: string, name: string, artifactId: string, rev: number, at: number): Promise<string[] | null> {
    return beginUnpublish(this.db, userId, name, artifactId, rev, at);
  }

  pendingDeletion(userId: string, name: string): Promise<PendingDeletion | null> {
    return pendingDeletion(this.db, userId, name);
  }

  markReleased(userId: string, artifactId: string): Promise<void> {
    return markReleased(this.db, userId, artifactId);
  }

  finishDeletion(userId: string, artifactId: string): Promise<void> {
    return finishDeletion(this.db, userId, artifactId);
  }

  artifactVersions(target: ReviewTarget): Promise<ArtifactVersionRecord[] | null> {
    return listArtifactVersions(this.db, target);
  }

  artifactVersion(target: ReviewTarget, rev: number): Promise<ArtifactVersionRecord | null> {
    return readArtifactVersion(this.db, target, rev);
  }

  postComment(input: CommentInput): Promise<ReviewOutcome<ArtifactCommentPosted>> {
    return postComment(this.db, input);
  }

  postReply(input: ReplyInput): Promise<ReviewOutcome<ArtifactCommentReply>> {
    return postReply(this.db, input);
  }

  setCommentStatus(input: StatusInput): Promise<ReviewOutcome<ArtifactComment>> {
    return setCommentStatus(this.db, input);
  }

  commentPage(input: CommentPageInput): Promise<ReviewOutcome<ArtifactCommentPage>> {
    return commentPage(this.db, input);
  }

  replyPage(input: ReplyPageInput): Promise<ReviewOutcome<ArtifactCommentReplyPage>> {
    return replyPage(this.db, input);
  }

  // The one artifact call that reads storage, because the listing it walks is this account's own
  // prefix and what it writes is this object's rows.
  adoptArtifacts(userId: string): Promise<number> {
    const bucket = this.env.ARTIFACTS;
    if (bucket === undefined) throw new Error("this deployment binds no artifact bucket");
    return adoptArtifacts(this.db, bucket, userId);
  }

  inboxPost(userId: string, input: unknown, now: number): Promise<InboxResult<{ message: InboxMessage }>> {
    return postInbox(this.db, userId, input, now);
  }

  inboxUnread(userId: string, input: unknown, now: number): Promise<InboxResult<InboxPage>> {
    return unreadInbox(this.db, userId, input, now);
  }

  inboxMarkRead(userId: string, input: unknown, now: number): Promise<InboxResult<{ updated: number }>> {
    return markInboxRead(this.db, userId, input, now);
  }

  private store(): TenantEnv {
    return {
      DB: this.db,
      ACCOUNT: accountStoreOf(this.env.DB),
      TENANT: this.env.TENANT,
      MAILBOX: this.env.MAILBOX,
      TRANSCRIPTS: this.env.TRANSCRIPTS,
    };
  }

  private half(call: TenantCall): TenantApi {
    const bucket = this.env.ARTIFACTS;
    return createTenant({
      embedder: { embed: (texts: string[]): Promise<Float32Array[]> => call.embed(texts) },
      artifacts: call.artifacts === null || bucket === undefined ? null : { ...call.artifacts, bucket },
      now: (): number => call.now,
    });
  }
}
