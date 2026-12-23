import { DurableObject } from "cloudflare:workers";
import { announceWorkChange, createTenant, type TenantApi, type TenantCall, type TenantEnv } from "./app";
import { getArtifact } from "./artifact-store";
import type { ArtifactListInput, ArtifactRecord, ArtifactVersionRecord } from "./artifacts";
import { accountStoreOf, type TenantDb, tenantStoreOf } from "./db";
import type { Caller } from "./device";
import { migrateDurableObject } from "./durable-migrate";
import type { Env } from "./index";
import type { ToolCall, ToolResult } from "./mcp";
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
  type Commented,
  type CommentInput,
  type CommentPageInput,
  type CommitOutcome,
  type Cursor,
  claimRevision,
  commentPage,
  commitArtifact,
  type EmailShared,
  emailShare,
  finishDeletion,
  type LinkOutcome,
  linkShare,
  listArtifactPage,
  listArtifactVersions,
  markReleased,
  type PendingDeletion,
  pendingDeletion,
  postComment,
  postReply,
  type ReplaceOutcome,
  type ReplyInput,
  type ReplyPageInput,
  type ReviewOutcome,
  type ReviewTarget,
  readArtifactVersion,
  replyPage,
  retainRevisions,
  type ShareInput,
  type StatusInput,
  searchArtifacts,
  setCommentStatus,
} from "./store";
import { TENANT_MIGRATIONS } from "./tenant-migrations";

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
//
// An object in use keeps its old code for minutes after a deploy, so a Worker may call a method
// only after the release that added it, or changed what it takes or answers, has reached every
// object.
export class Tenant extends DurableObject<Env> {
  private readonly db: TenantDb;
  private lastTurn: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = tenantStoreOf(ctx.storage);
    // A tenant comes into being empty, so the first touch lays the schema down and every touch
    // after reads one row to find there is nothing to do.
    void ctx.blockConcurrencyWhile(async () => {
      migrateDurableObject(ctx.storage, TENANT_MIGRATIONS);
    });
  }

  async api(request: Request, caller: Caller, call: TenantCall): Promise<Response> {
    try {
      return await this.half(call).api(request, this.store(), caller);
    } finally {
      release(call);
    }
  }

  async tool(made: ToolCall, caller: Caller, call: TenantCall, origin: string): Promise<ToolResult> {
    try {
      return await this.half(call).tool(made, this.store(), caller, origin);
    } finally {
      release(call);
    }
  }

  // The artifact rows, which the Worker reads rather than the object's own halves. The collection
  // streams a publish straight into R2 and serves an artifact's bytes back out of it, and routing
  // that through here would carry sixty-four megabytes Worker to object to storage for nothing;
  // what the Worker cannot hold is the rows, so those and nothing else cross here. Every one
  // names the account it is for, and an id that is not this object's matches no row of it.
  async artifact(userId: string, name: string): Promise<ArtifactRecord | null> {
    return getArtifact(this.db, userId, name);
  }

  artifactPage(userId: string, input: ArtifactListInput, cursor: Cursor): Promise<ArtifactPage> {
    return listArtifactPage(this.db, userId, input, cursor);
  }

  artifactMatches(
    userId: string,
    type: string,
    sessionId: string,
    match: string,
    limit: number,
  ): Promise<ArtifactMatches> {
    return searchArtifacts(this.db, userId, type, sessionId, match, limit);
  }

  artifactTally(userId: string): Promise<ArtifactCounts> {
    return artifactCounts(this.db, userId);
  }

  claimArtifactRevision(userId: string, name: string): Promise<number> {
    return claimRevision(this.db, userId, name);
  }

  commitArtifact(commit: ArtifactCommit, from: ArtifactRecord | null): Promise<CommitOutcome> {
    return this.inTurn(() => commitArtifact(this.db, accountStoreOf(this.env.DB), commit, from));
  }

  // The two publish calls the Worker makes today, as short ways into `commitArtifact`.
  async createArtifact(commit: ArtifactCommit): Promise<ArtifactRecord | null> {
    const outcome = await this.commitArtifact(commit, null);
    return outcome.kind === "saved" ? outcome.record : null;
  }

  async replaceArtifact(commit: ArtifactCommit, from: ArtifactRecord): Promise<ReplaceOutcome> {
    const outcome = await this.commitArtifact(commit, from);
    return outcome.kind === "saved" ? { kind: "replaced", record: outcome.record } : { kind: "raced" };
  }

  linkShare(input: ShareInput, replace: boolean): Promise<LinkOutcome> {
    return this.inTurn(() => linkShare(this.db, accountStoreOf(this.env.DB), input, replace));
  }

  emailShare(input: ShareInput): Promise<EmailShared | null> {
    return this.inTurn(() => emailShare(this.db, accountStoreOf(this.env.DB), input));
  }

  beginUnpublish(userId: string, name: string, artifactId: string, rev: number, at: number): Promise<number[] | null> {
    return this.inTurn(() => beginUnpublish(this.db, userId, name, artifactId, rev, at));
  }

  pendingDeletion(userId: string, name: string): Promise<PendingDeletion | null> {
    return pendingDeletion(this.db, userId, name);
  }

  markReleased(userId: string, artifactId: string): Promise<void> {
    return markReleased(this.db, userId, artifactId);
  }

  retainRevisions(userId: string, artifactId: string, revs: number[]): Promise<void> {
    return retainRevisions(this.db, userId, artifactId, revs);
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

  async postComment(input: CommentInput): Promise<ReviewOutcome<ArtifactCommentPosted>> {
    return this.announced(input.userId, input.at, await postComment(this.db, input));
  }

  async postReply(input: ReplyInput): Promise<ReviewOutcome<ArtifactCommentReply>> {
    return this.announced(input.userId, input.at, await postReply(this.db, input));
  }

  // A comment wakes the session that published the version it is on, the way an answer wakes the
  // session that asked.
  private async announced<T>(
    userId: string,
    at: number,
    outcome: ReviewOutcome<Commented<T>>,
  ): Promise<ReviewOutcome<T>> {
    if (!outcome.ok) return outcome;
    const { posted, change } = outcome.value;
    if (change !== null) {
      await announceWorkChange(this.store(), userId, change, at, (promise) => this.ctx.waitUntil(promise));
    }
    return { ok: true, value: posted };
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
    return this.inTurn(() => adoptArtifacts(this.db, bucket, userId));
  }

  // Every write that decides which artifact is live, or ties a name or a share in the account
  // store to it, runs after the one before it has ended. The account store is another database, so
  // no transaction spans the two, and `blockConcurrencyWhile` would hold the account's every other
  // call behind it.
  private inTurn<T>(write: () => Promise<T>): Promise<T> {
    const turn = this.lastTurn.then(write, write);
    this.lastTurn = turn;
    return turn;
  }

  private store(): TenantEnv {
    return {
      DB: this.db,
      ACCOUNT: accountStoreOf(this.env.DB),
      MAILBOX: this.env.MAILBOX,
      TRANSCRIPTS: this.env.TRANSCRIPTS,
    };
  }

  private half(call: TenantCall): TenantApi {
    const bucket = this.env.ARTIFACTS;
    const siteKey = this.env.ARTIFACT_SITE_KEY;
    return createTenant({
      embedder: { embed: (texts: string[]): Promise<Float32Array[]> => call.embed(texts) },
      artifacts:
        call.artifacts === null || bucket === undefined || siteKey === undefined
          ? null
          : { ...call.artifacts, bucket, siteKey },

      now: (): number => call.now,
      waitUntil: (promise) => this.ctx.waitUntil(promise),
    });
  }
}
