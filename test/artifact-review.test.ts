import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import type { ArtifactRecord, ArtifactView } from "../src/artifacts";
import { READ_BYTES, utf8Cut } from "../src/mcp";
import type { ArtifactCommit } from "../src/store";
import type { Tenant } from "../src/tenant";
import openapi from "../typespec/generated/openapi.json";
import {
  type ArtifactCommentAnchorSchema,
  ArtifactCommentPageSchema,
  ArtifactCommentReplyPageSchema,
  type ArtifactCommentSchema,
  ArtifactVersionListSchema,
  ArtifactVersionSchema,
} from "../typespec/generated/schemas";
import { ARTIFACT_AUDIENCE, type Client, type HarnessOptions, harness, tenantRows } from "./harness";
import vectors from "./utf8-cut-vectors.json";

type Harness = Awaited<ReturnType<typeof harness>>;

interface Account {
  email: string;
  userId: string;
  client: Client;
}

// What the review routes answer, field by field. A test reads whichever of them its route sends.
interface Reply {
  error: string;
  adopted: number;
  artifact: ArtifactView;
  ownedByAnother: boolean;
  comment: z.infer<typeof ArtifactCommentSchema>;
  comments: Array<z.infer<typeof ArtifactCommentSchema>>;
  anchors: Array<z.infer<typeof ArtifactCommentAnchorSchema>>;
  invites: unknown[];
  shares: unknown[];
  address: string;
  revoked: number;
  status: string;
  artifactVersion: number;
  type: string;
  total: number;
  nextCursor: string;
}

interface Answer {
  status: number;
  body: Reply;
}

const unique = (base: string): string => `${base}-${crypto.randomUUID().slice(0, 8)}`;

const world = async (options: HarnessOptions = {}) => {
  const h = await harness(options);
  const account = async (label: string): Promise<Account> => {
    const email = await h.invite(`${label}-${crypto.randomUUID()}@example.com`);
    const userId = await h.userIdFor(email);
    return { email, userId, client: h.clientWithToken(await h.login(email), userId) };
  };
  return { h, account };
};

const call = async (who: Account, method: string, path: string, body?: unknown): Promise<Answer> => {
  const response = await who.client.request(method, path, body);
  const text = await response.text();
  return { status: response.status, body: text === "" ? null : JSON.parse(text) };
};

const fileText = async (who: Account, path: string): Promise<{ status: number; text: string }> => {
  const response = await who.client.request("GET", path);
  return { status: response.status, text: await response.text() };
};

const publishDoc = async (
  who: Account,
  name: string,
  body: string,
  extra: Record<string, unknown> = {},
): Promise<Answer> => {
  const response = await who.client.publishArtifact(name, {
    type: "document",
    files: [{ path: "notes.md", body }],
    replace: true,
    ...extra,
  });
  return { status: response.status, body: await response.json() };
};

const versionsOf = async (who: Account, name: string): Promise<number[]> => {
  const listed = await call(who, "GET", `/v2/artifacts/${name}/versions`);
  expect(listed.status).toBe(200);
  return ArtifactVersionListSchema.parse(listed.body).versions.map((version) => version.artifactVersion);
};

const keysUnder = async (userId: string, name: string): Promise<string[]> =>
  (await env.ARTIFACTS.list({ prefix: `${userId}/${name}/` })).objects.map((object) => object.key).sort();

const REVIEW_TABLES = [
  "artifact_versions",
  "artifact_comments",
  "artifact_comment_anchors",
  "artifact_comment_replies",
] as const;

const reviewRows = async (
  userId: string,
  artifactId: string,
): Promise<Record<(typeof REVIEW_TABLES)[number], number>> => {
  const counted = {
    artifact_versions: 0,
    artifact_comments: 0,
    artifact_comment_anchors: 0,
    artifact_comment_replies: 0,
  };
  for (const table of REVIEW_TABLES) {
    const [row] = await tenantRows<{ n: number }>(
      userId,
      `SELECT COUNT(*) AS n FROM ${table} WHERE artifact_id = ?`,
      artifactId,
    );
    counted[table] = row?.n ?? 0;
  }
  return counted;
};

const viewOf = async (who: Account, name: string): Promise<ArtifactView> =>
  (await call(who, "GET", `/v2/artifacts/${name}`)).body.artifact;

const invite = (owner: Account, name: string, address: string): Promise<Answer> =>
  call(owner, "POST", `/v2/artifacts/${name}/shares`, { mode: "invite", address });

// Every R2 delete answers this failure until the spy is restored.
const failDeletes = () => vi.spyOn(env.ARTIFACTS, "delete").mockRejectedValue(new Error("R2 answered 503"));

// One store call of whichever tenant object answers it runs `hook` first, or once it has
// answered, once. Calls the hook itself makes pass straight through.
const storeCall = (method: string, when: "before" | "after", hook: () => Promise<void>): void => {
  const get = env.TENANT.get.bind(env.TENANT);
  let done = false;
  vi.spyOn(env.TENANT, "get").mockImplementation((id) => {
    const stub = get(id);
    return new Proxy(stub, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (property !== method || done || typeof value !== "function") return value;
        return async (...args: unknown[]) => {
          done = true;
          if (when === "before") await hook();
          const answered = await Reflect.apply(value, target, args);
          if (when === "after") await hook();
          return answered;
        };
      },
    });
  });
};

// The first D1 statement that inserts into `table` runs `hook` just before it executes, once.
const beforeD1Insert = (table: string, hook: () => Promise<void>): void => {
  const prepare = env.DB.prepare.bind(env.DB);
  let done = false;
  const held = (statement: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(statement, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (typeof value !== "function") return value;
        if (property === "bind") return (...args: unknown[]) => held(Reflect.apply(value, target, args));
        if (!["all", "raw", "run", "first"].includes(String(property))) return value.bind(target);
        return async (...args: unknown[]) => {
          if (!done) {
            done = true;
            await hook();
          }
          return Reflect.apply(value, target, args);
        };
      },
    });
  vi.spyOn(env.DB, "prepare").mockImplementation((query: string) => {
    const statement = prepare(query);
    return !done && new RegExp(`insert into "${table}"`, "i").test(query) ? held(statement) : statement;
  });
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("versions", () => {
  it("reads the current version, a kept version, and nothing under a wrong artifactId", async () => {
    const { account } = await world();
    const alice = await account("alice");
    const name = unique("notes");
    await publishDoc(alice, name, "# one");
    await publishDoc(alice, name, "# two");
    const { artifactId, artifactVersion } = await viewOf(alice, name);
    expect(artifactVersion).toBe(2);
    expect(artifactId).toMatch(/^[0-9a-f]{32}$/);
    expect((await fileText(alice, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# two");
    expect((await fileText(alice, `/v2/artifacts/${name}/files/notes.md?artifactVersion=1`)).text).toBe("# one");
    expect(
      (await fileText(alice, `/v2/artifacts/${name}/files/notes.md?artifactVersion=1&artifactId=${artifactId}`)).text,
    ).toBe("# one");
    expect((await fileText(alice, `/v2/artifacts/${name}/files/notes.md?artifactId=nope`)).status).toBe(404);
    expect((await fileText(alice, `/v2/artifacts/${name}/files/notes.md?artifactVersion=7`)).status).toBe(404);
  });

  it("keeps every version with its files, comments, anchors and replies past the 11th commit", async () => {
    const { account } = await world();
    const alice = await account("alice");
    const name = unique("notes");
    await publishDoc(alice, name, "# v1 text");
    const { artifactId } = await viewOf(alice, name);
    const posted = await call(alice, "POST", `/v2/artifacts/${name}/comments`, {
      body: "on one",
      quote: { path: "notes.md", exact: "v1", prefix: "# ", suffix: " text" },
    });
    expect(posted.status).toBe(201);
    await call(alice, "POST", `/v2/artifacts/${name}/comments/${posted.body.comment.artifactCommentId}/replies`, {
      body: "a reply",
    });
    for (let commit = 2; commit <= 10; commit += 1) await publishDoc(alice, name, `# v${commit}`);
    expect(await versionsOf(alice, name)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(await reviewRows(alice.userId, artifactId)).toMatchObject({
      artifact_comments: 1,
      artifact_comment_replies: 1,
    });

    await publishDoc(alice, name, "# v11");
    expect(await versionsOf(alice, name)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(await reviewRows(alice.userId, artifactId)).toEqual({
      artifact_versions: 10,
      artifact_comments: 1,
      artifact_comment_anchors: 1,
      artifact_comment_replies: 1,
    });
    const revs = new Set((await keysUnder(alice.userId, name)).map((key) => Number(key.split("/")[2])));
    expect([...revs].sort((left, right) => left - right)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("makes a version for a permission change and for the connector's own-site replace", async () => {
    const { h, account } = await world();
    const alice = await account("alice");
    const name = unique("page");
    await alice.client.publish(name, "<p>one</p>");
    const mcp = await h.connector(alice.email);
    await mcp.json("recall_share", { name, mode: "account" });
    expect(await versionsOf(alice, name)).toHaveLength(2);
    await mcp.json("recall_publish", { name, content: "<p>two</p>" });
    expect(await versionsOf(alice, name)).toHaveLength(3);
  });

  it("gives an adopted artifact an incarnation, an invite and versions, and keeps revision 0 by its bare key", async () => {
    const { h, account } = await world();
    const alice = await account("alice");
    const bob = await account("bob");
    const name = unique("legacy");
    await h.writeLegacyArtifact(alice.userId, name, "<p>legacy</p>");
    expect((await call(alice, "POST", "/v2/artifacts/adopt")).body.adopted).toBe(1);
    const adopted = await viewOf(alice, name);
    expect(adopted.artifactId).toMatch(/^[0-9a-f]{32}$/);
    expect((await invite(alice, name, bob.email)).status).toBe(200);
    expect((await fileText(bob, `/v2/artifacts/${name}/files/${name}`)).text).toBe("<p>legacy</p>");
    for (let commit = 1; commit <= 10; commit += 1) {
      expect(
        (
          await alice.client.publishArtifact(name, {
            files: [{ path: "index.html", body: `${commit}` }],
            replace: true,
          })
        ).status,
      ).toBe(200);
      if (commit === 1) expect(await versionsOf(alice, name)).toEqual([adopted.artifactVersion + 1, 0]);
    }
    expect(await env.ARTIFACTS.head(`${alice.userId}/${name}`)).not.toBeNull();
  });

  it("reverts to a kept version's type and files, keeps the metadata, and refuses a version it never held", async () => {
    const { account } = await world();
    const alice = await account("alice");
    const name = unique("mixed");
    await alice.client.publishArtifact(name, {
      type: "document",
      files: [
        { path: "notes.md", body: "# doc" },
        { path: "img.svg", body: "<svg/>" },
      ],
    });
    await alice.client.publishArtifact(name, {
      type: "site",
      title: "Later title",
      description: "later",
      read: "account",
      write: "account",
      files: [{ path: "index.html", body: "<p>site</p>" }],
      replace: true,
    });
    const reverted = await call(alice, "POST", `/v2/artifacts/${name}/versions/1/revert`);
    expect(reverted.status).toBe(200);
    expect(reverted.body).toMatchObject({ artifactVersion: 3, type: "document" });
    expect(ArtifactVersionSchema.parse(reverted.body).files.map((file) => file.path)).toEqual(["notes.md", "img.svg"]);
    expect(await viewOf(alice, name)).toMatchObject({
      type: "document",
      title: "Later title",
      description: "later",
      read: "account",
      write: "account",
      artifactVersion: 3,
    });
    expect((await fileText(alice, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# doc");
    expect(await versionsOf(alice, name)).toEqual([3, 2, 1]);
    for (let commit = 0; commit < 9; commit += 1) await publishDoc(alice, name, `# ${commit}`);
    expect((await call(alice, "POST", `/v2/artifacts/${name}/versions/1/revert`)).status).toBe(200);
    expect((await call(alice, "POST", `/v2/artifacts/${name}/versions/99/revert`)).status).toBe(404);
  });
});

describe("commits racing other writes", () => {
  it("lets only one of two new invites racing at the cap land", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# plan");
    const held: Account[] = [];
    for (let at = 0; at < 19; at += 1) {
      const reader = await account(`reader${at}`);
      await invite(owner, name, reader.email);
      held.push(reader);
    }
    const [left, right] = [await account("left"), await account("right")];
    const statuses: number[] = [];
    beforeD1Insert("artifact_invites", async () => {
      statuses.push((await invite(owner, name, right.email)).status);
    });
    const first = await invite(owner, name, left.email);
    vi.restoreAllMocks();
    expect([first.status, ...statuses].sort()).toEqual([200, 409]);
    expect((await call(owner, "GET", `/v2/artifacts/${name}/shares`)).body.invites).toHaveLength(20);
    expect((await invite(owner, name, held[0]?.email ?? "")).status).toBe(200);
  });

  it("rechecks the account read permission when that is the reader's only grant", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const reader = await account("reader");
    const name = unique("plan");
    await publishDoc(owner, name, "# shared", { read: "account" });
    storeCall("artifactVersions", "before", async () => {
      await publishDoc(owner, name, "# private now", { read: "private" });
    });
    expect((await call(reader, "GET", `/v2/artifacts/${name}/versions`)).status).toBe(404);
    vi.restoreAllMocks();
    await publishDoc(owner, name, "# shared again", { read: "account" });
    storeCall("postComment", "before", async () => {
      await publishDoc(owner, name, "# private again", { read: "private" });
    });
    expect((await call(reader, "POST", `/v2/artifacts/${name}/comments`, { body: "late" })).status).toBe(404);
  });
});

describe("read resolution", () => {
  it("resolves own, then invite, then the account claim, and stops at expiry, revoke and unpublish", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const reader = await account("reader");
    const third = await account("third");
    const name = unique("plan");
    await publishDoc(owner, name, "# owner's");
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(404);
    await invite(owner, name, reader.email);
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# owner's");
    await publishDoc(third, name, "# third's", { read: "account" });
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# owner's");
    await publishDoc(reader, name, "# reader's", { replace: false });
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# reader's");
    expect((await call(reader, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# owner's");

    await call(owner, "DELETE", `/v2/artifacts/${name}/shares?invite=${encodeURIComponent(reader.email)}`);
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# third's");
    await call(third, "DELETE", `/v2/artifacts/${name}`);
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(404);

    await invite(owner, name, reader.email);
    h.advance(31 * 86_400_000);
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(404);
    await invite(owner, name, reader.email);
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(200);
    await call(owner, "DELETE", `/v2/artifacts/${name}`);
    await publishDoc(owner, name, "# recreated");
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(404);

    await call(owner, "POST", `/v2/artifacts/${name}/shares`, { mode: "link" });
    await call(owner, "POST", `/v2/artifacts/${name}/shares`, { mode: "email", address: reader.email });
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(404);
  });

  it("answers 409 naming no account when two owners invite one reader, until one revokes", async () => {
    const { account } = await world();
    const first = await account("first");
    const second = await account("second");
    const reader = await account("reader");
    const name = unique("plan");
    await publishDoc(first, name, "# first");
    await publishDoc(second, name, "# second");
    expect((await invite(first, name, reader.email)).status).toBe(200);
    expect((await invite(second, name, reader.email)).status).toBe(200);
    const both = await call(reader, "GET", `/v2/artifacts/${name}`);
    expect(both.status).toBe(409);
    expect(both.body.error).toBe(`${name} is shared with you by 2 accounts; ask one owner to remove the invite`);
    expect((await call(reader, "GET", `/v2/artifacts/${name}/files/notes.md`)).status).toBe(409);
    await call(first, "DELETE", `/v2/artifacts/${name}/shares?invite=${encodeURIComponent(reader.email)}`);
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# second");
  });

  it("deletes exactly the stale invites one read looks at, and resolves the next one after", async () => {
    const { h, account } = await world();
    const reader = await account("reader");
    const name = unique("plan");
    const owners: Account[] = [];
    for (const label of ["a", "b", "c", "d"]) {
      const owner = await account(label);
      await publishDoc(owner, name, `# ${label}`);
      await invite(owner, name, reader.email);
      owners.push(owner);
      h.advance(1000);
    }
    const stale = owners.slice(1).map((owner) => owner.userId);
    for (const userId of stale) {
      await env.DB.prepare("UPDATE artifact_invites SET artifact_id = 'gone-' || user_id WHERE user_id = ?")
        .bind(userId)
        .run();
    }
    const held = async (): Promise<string[]> =>
      (
        await env.DB.prepare("SELECT user_id FROM artifact_invites WHERE invitee_user_id = ? ORDER BY created_at")
          .bind(reader.userId)
          .all<{ user_id: string }>()
      ).results.map((row) => row.user_id);
    expect(await held()).toHaveLength(4);
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(404);
    expect(await held()).toEqual([owners[0]?.userId]);
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# a");
  });

  it("gives an invitee no write: a replace publishes their own, and unpublish and revert answer 404", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const invitee = await account("invitee");
    const name = unique("plan");
    await publishDoc(owner, name, "# owner", { write: "account" });
    await publishDoc(owner, name, "# owner two", { write: "account" });
    await invite(owner, name, invitee.email);
    expect((await call(invitee, "POST", `/v2/artifacts/${name}/versions/1/revert`)).status).toBe(404);
    expect((await call(invitee, "DELETE", `/v2/artifacts/${name}`)).status).toBe(404);
    const replaced = await publishDoc(invitee, name, "# invitee");
    expect(replaced.status).toBe(200);
    expect(replaced.body.ownedByAnother).toBe(false);
    expect((await fileText(owner, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# owner two");
  });

  it("keeps an invitee's revert off another owner's account-writable artifact of the same name", async () => {
    const { account } = await world();
    const inviter = await account("inviter");
    const other = await account("other");
    const caller = await account("caller");
    const name = unique("plan");
    await publishDoc(inviter, name, "# inviter one");
    await publishDoc(inviter, name, "# inviter two");
    await invite(inviter, name, caller.email);
    await publishDoc(other, name, "# other one", { read: "account", write: "account" });
    await publishDoc(other, name, "# other two", { read: "account", write: "account" });
    const before = await viewOf(other, name);
    expect((await call(caller, "POST", `/v2/artifacts/${name}/versions/1/revert`)).status).toBe(404);
    expect(await viewOf(other, name)).toEqual(before);
  });
});

describe("invites", () => {
  it("invites and uninvites through the API and the connector without a share audience", async () => {
    const { h, account } = await world({ sharing: "off" });
    const owner = await account("owner");
    const reader = await account("reader");
    const name = unique("plan");
    await publishDoc(owner, name, "# plan");
    const made = await invite(owner, name, reader.email);
    expect(made.status).toBe(200);
    expect(made.body.invites).toHaveLength(1);
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# plan");
    const revoked = await call(
      owner,
      "DELETE",
      `/v2/artifacts/${name}/shares?invite=${encodeURIComponent(reader.email)}`,
    );
    expect(revoked.body).toMatchObject({ revoked: 1, invites: [] });
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(404);

    const mcp = await h.connector(owner.email);
    const shared = await mcp.json("recall_share", { name, mode: "invite", address: reader.email });
    expect(shared.invites).toHaveLength(1);
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(200);
    await mcp.json("recall_unshare", { name, mode: "invite", address: reader.email });
    expect((await call(reader, "GET", `/v2/artifacts/${name}`)).status).toBe(404);
    await expect(mcp.tool("recall_share", { name, mode: "invite" })).rejects.toThrow("mode invite needs an address");
    await expect(mcp.tool("recall_share", { name, mode: "link", address: reader.email })).rejects.toThrow(
      "mode link takes no address",
    );
    for (const body of [{ mode: "link" }, { mode: "email", address: reader.email }]) {
      expect((await call(owner, "POST", `/v2/artifacts/${name}/shares`, body)).status).toBe(404);
    }
    expect((await invite(owner, name, "nobody@example.com")).status).toBe(400);

    await invite(owner, name, reader.email);
    expect((await call(owner, "GET", `/v2/artifacts/${name}/shares`)).body).toMatchObject({
      shares: [],
      invites: [{ address: reader.email }],
    });
    await env.DB.prepare("UPDATE principals SET user_id = ? WHERE email = ?").bind("someone-else", reader.email).run();
    const moved = await call(
      owner,
      "DELETE",
      `/v2/artifacts/${name}/shares?invite=${encodeURIComponent(reader.email)}`,
    );
    expect(moved.body).toMatchObject({ revoked: 1, invites: [] });
    const gone = await account("gone");
    await invite(owner, name, gone.email);
    await env.DB.prepare("DELETE FROM principals WHERE email = ?").bind(gone.email).run();
    const left = await call(owner, "DELETE", `/v2/artifacts/${name}/shares?invite=${encodeURIComponent(gone.email)}`);
    expect(left.body).toMatchObject({ revoked: 1, invites: [] });

    const first = await account("first");
    const second = await account("second");
    await invite(owner, name, first.email);
    await invite(owner, name, second.email);
    await env.DB.prepare("UPDATE principals SET user_id = ? WHERE email = ?").bind(second.userId, first.email).run();
    const one = await call(owner, "DELETE", `/v2/artifacts/${name}/shares?invite=${encodeURIComponent(first.email)}`);
    expect(one.body).toMatchObject({ revoked: 1, invites: [{ address: second.email }] });
  });

  it("lists invites apart from shares and caps an artifact at 20", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# plan");
    await call(owner, "POST", `/v2/artifacts/${name}/shares`, { mode: "link" });
    for (let at = 0; at < 20; at += 1) {
      const reader = await account(`reader${at}`);
      expect((await invite(owner, name, reader.email)).status).toBe(200);
    }
    const listed = await call(owner, "GET", `/v2/artifacts/${name}/shares`);
    expect(listed.body.shares).toHaveLength(1);
    expect(listed.body.invites).toHaveLength(20);
    expect((await viewOf(owner, name)).shareCount).toBe(1);
    const late = await account("late");
    const refused = await invite(owner, name, late.email);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain("20 invites");
  });
});

describe("unpublish", () => {
  it("revokes the old link when a private recreation lands before the release", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# old");
    const minted = await call(owner, "POST", `/v2/artifacts/${name}/shares`, { mode: "link" });
    const address = minted.body.address;
    storeCall("beginUnpublish", "after", async () => {
      await publishDoc(owner, name, "# private recreation");
    });
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    vi.restoreAllMocks();
    expect((await h.sendToSharePrefix(new URL(address).pathname, null)).status).toBe(404);
    expect((await fileText(owner, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# private recreation");
  });

  it("unpublishes the row it found first, never one another account's write lets it reach after that", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const other = await account("other");
    const name = unique("plan");
    await publishDoc(owner, name, "# owner's");
    storeCall("artifact", "after", async () => {
      expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
      await publishDoc(other, name, "# other's", { read: "account", write: "account" });
    });
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(409);
    vi.restoreAllMocks();
    expect((await fileText(other, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# other's");
  });

  it("unpublishes from the connector only the row it read, never another account's writable artifact", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const other = await account("other");
    const name = unique("plan");
    await publishDoc(owner, name, "# owner's");
    const mcp = await h.connector(owner.email);
    storeCall("artifact", "after", async () => {
      expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
      await publishDoc(other, name, "# other's", { read: "account", write: "account" });
    });
    await expect(mcp.tool("recall_unpublish", { name })).rejects.toThrow("changed while unpublishing");
    vi.restoreAllMocks();
    expect((await fileText(other, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# other's");
  });

  it("deletes a bounded number of revisions a call and resumes from the journal", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("history");
    await publishDoc(owner, name, "# plan");
    const { artifactId, artifactVersion } = await viewOf(owner, name);
    await tenantRows(
      owner.userId,
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 250)
       INSERT INTO artifact_versions (artifact_id, rev, user_id, name, type, files, bytes, last_writer, created_at)
       SELECT ?, ? + i, ?, ?, 'document', '[]', 0, '', i FROM n`,
      artifactId,
      artifactVersion,
      owner.userId,
      name,
    );
    const first = await call(owner, "DELETE", `/v2/artifacts/${name}`);
    expect(first.status).toBe(503);
    expect(first.body.error).toContain("52 revisions remain");
    const journal = await tenantRows<{ keys: string }>(
      owner.userId,
      "SELECT keys FROM artifact_deletions WHERE user_id = ?",
      owner.userId,
    );
    expect(JSON.parse(journal[0]?.keys ?? "[]")).toHaveLength(52);
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    expect(await keysUnder(owner.userId, name)).toEqual([]);
  });

  it("finishes a partial unpublish before touching a newer artifact republished under the name", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# v1");
    await publishDoc(owner, name, "# v2");
    vi.spyOn(env.ARTIFACTS, "list").mockRejectedValueOnce(new Error("R2 answered 503"));
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(503);
    vi.restoreAllMocks();
    await publishDoc(owner, name, "# newer");
    const { artifactVersion } = await viewOf(owner, name);

    const retried = await call(owner, "DELETE", `/v2/artifacts/${name}`);
    expect(retried.status).toBe(409);
    expect(retried.body.error).toBe(
      `recall finished deleting the earlier ${name}; ${name} now holds a newer artifact, which is still published; run unpublish again to remove it`,
    );
    expect((await fileText(owner, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# newer");
    expect(await keysUnder(owner.userId, name)).toEqual([`${owner.userId}/${name}/${artifactVersion}/notes.md`]);

    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    expect(await keysUnder(owner.userId, name)).toEqual([]);
  });

  it("journals revision numbers and deletes every revision's prefix", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    for (let commit = 1; commit <= 3; commit += 1) await publishDoc(owner, name, `# v${commit}`);
    vi.spyOn(env.ARTIFACTS, "list").mockRejectedValueOnce(new Error("R2 answered 503"));
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(503);
    vi.restoreAllMocks();
    const journal = await tenantRows<{ keys: string }>(
      owner.userId,
      "SELECT keys FROM artifact_deletions WHERE user_id = ?",
      owner.userId,
    );
    expect(journal.map((row) => row.keys)).toEqual(["[0,1,2,3]"]);
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    expect(await keysUnder(owner.userId, name)).toEqual([]);
  });

  it("revokes a link minted while the unpublish was in flight, so it never opens a recreation", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# old");
    let address = "";
    storeCall("beginUnpublish", "before", async () => {
      h.advance(1000);
      const minted = await call(owner, "POST", `/v2/artifacts/${name}/shares`, { mode: "link" });
      address = minted.body.address;
    });
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    vi.restoreAllMocks();
    await publishDoc(owner, name, "# private recreation");
    expect((await h.sendToSharePrefix(new URL(address).pathname, null)).status).toBe(404);
  });

  it("answers 409 when a private recreate lands before the row is taken, and leaves the recreate intact", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const writer = await account("writer");
    const name = unique("plan");
    await publishDoc(owner, name, "# shared", { read: "account", write: "account" });
    storeCall("beginUnpublish", "before", async () => {
      expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
      await publishDoc(owner, name, "# private again");
    });
    const raced = await call(writer, "DELETE", `/v2/artifacts/${name}`);
    expect(raced.status).toBe(409);
    expect(raced.body.error).toBe(`${name} changed while unpublishing; run unpublish again`);
    vi.restoreAllMocks();
    expect((await fileText(owner, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# private again");
  });

  it("refuses a replace that commits after the row is taken, and deletes every listed key", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# one");
    await publishDoc(owner, name, "# two");
    const { artifactId } = await viewOf(owner, name);
    storeCall("commitArtifact", "before", async () => {
      expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    });
    expect((await publishDoc(owner, name, "# three")).status).toBe(409);
    vi.restoreAllMocks();
    expect((await reviewRows(owner.userId, artifactId)).artifact_versions).toBe(0);
    expect(await keysUnder(owner.userId, name)).toEqual([]);
  });

  it("answers 503 when R2 fails partway, hides the artifact everywhere, and finishes on the next unpublish", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("legacy");
    await h.writeLegacyArtifact(owner.userId, name, "<p>legacy</p>");
    await call(owner, "POST", "/v2/artifacts/adopt");
    await owner.client.publishArtifact(name, { files: [{ path: "index.html", body: "<p>new</p>" }], replace: true });
    const remove = env.ARTIFACTS.delete.bind(env.ARTIFACTS);
    vi.spyOn(env.ARTIFACTS, "delete")
      .mockImplementationOnce((keys) => remove(keys))
      .mockRejectedValueOnce(new Error("R2 answered 503"));
    const failed = await call(owner, "DELETE", `/v2/artifacts/${name}`);
    expect(failed.status).toBe(503);
    expect(failed.body.error).toBe(
      `recall failed to delete the files of ${name}; its owner runs unpublish again to finish`,
    );
    expect((await call(owner, "GET", `/v2/artifacts/${name}`)).status).toBe(404);
    const assertion = await h.assertionFor(owner.email, ARTIFACT_AUDIENCE);
    expect((await h.sendToArtifactHost(`/a/${name}`, assertion)).status).toBe(404);
    expect(await keysUnder(owner.userId, name)).not.toEqual([]);

    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    expect(await keysUnder(owner.userId, name)).toEqual([]);
    expect(await tenantRows(owner.userId, "SELECT * FROM artifact_deletions WHERE name = ?", name)).toEqual([]);
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(404);
  });

  it("deletes versions, review rows, shares, the claim and invites, and a late retry leaves a recreate alone", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const reader = await account("reader");
    const name = unique("plan");
    await publishDoc(owner, name, "# one", { read: "account" });
    await publishDoc(owner, name, "# two", { read: "account" });
    const { artifactId } = await viewOf(owner, name);
    const posted = await call(reader, "POST", `/v2/artifacts/${name}/comments`, {
      body: "hm",
      quote: { path: "notes.md", exact: "two", prefix: "", suffix: "" },
    });
    await call(owner, "POST", `/v2/artifacts/${name}/comments/${posted.body.comment.artifactCommentId}/replies`, {
      body: "ok",
    });
    await call(owner, "POST", `/v2/artifacts/${name}/shares`, { mode: "link" });
    await invite(owner, name, reader.email);

    failDeletes();
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(503);
    vi.restoreAllMocks();
    expect(await reviewRows(owner.userId, artifactId)).toEqual({
      artifact_versions: 0,
      artifact_comments: 0,
      artifact_comment_anchors: 0,
      artifact_comment_replies: 0,
    });
    for (const table of ["artifact_shares", "artifact_names"]) {
      const rows = await env.DB.prepare(`SELECT * FROM ${table} WHERE name = ?`).bind(name).all();
      expect(rows.results).toEqual([]);
    }
    expect(
      (await env.DB.prepare("SELECT * FROM artifact_invites WHERE artifact_id = ?").bind(artifactId).all()).results,
    ).toEqual([]);

    // This retry has read its pending deletion when a second retry finishes it and the owner
    // recreates the name for the account to read and shares it.
    storeCall("pendingDeletion", "after", async () => {
      expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
      await publishDoc(owner, name, "# recreated", { read: "account" });
      await call(owner, "POST", `/v2/artifacts/${name}/shares`, { mode: "link" });
    });
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(409);
    vi.restoreAllMocks();
    expect((await fileText(owner, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# recreated");
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# recreated");
    expect((await viewOf(owner, name)).shareCount).toBe(1);
  });

  it("finishes the caller's own pending deletion before reaching another account's writable artifact", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const other = await account("other");
    const name = unique("plan");
    await publishDoc(owner, name, "# owner's");
    failDeletes();
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(503);
    vi.restoreAllMocks();
    h.advance(1000);
    await publishDoc(other, name, "# other's", { read: "account", write: "account" });
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    expect((await fileText(other, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# other's");
    expect(await tenantRows(owner.userId, "SELECT * FROM artifact_deletions WHERE name = ?", name)).toEqual([]);
  });

  it("keeps an adopted revision 0 off the hostname and out of adoption while its delete is unfinished", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("legacy");
    await h.writeLegacyArtifact(owner.userId, name, "<p>legacy</p>");
    await call(owner, "POST", "/v2/artifacts/adopt");
    vi.spyOn(env.ARTIFACTS, "delete").mockRejectedValueOnce(new Error("R2 answered 503"));
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(503);
    vi.restoreAllMocks();
    const assertion = await h.assertionFor(owner.email, ARTIFACT_AUDIENCE);
    expect((await h.sendToArtifactHost(`/a/${name}`, assertion)).status).toBe(404);
    expect((await call(owner, "POST", "/v2/artifacts/adopt")).body.adopted).toBe(0);
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    expect(await env.ARTIFACTS.head(`${owner.userId}/${name}`)).toBeNull();
  });

  it("deletes an unadopted legacy key under the name when a newer artifact is unpublished", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("legacy");
    await h.writeLegacyArtifact(owner.userId, name, "<p>legacy</p>");
    await publishDoc(owner, name, "# newer");
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    expect(await env.ARTIFACTS.head(`${owner.userId}/${name}`)).toBeNull();
    const assertion = await h.assertionFor(owner.email, ARTIFACT_AUDIENCE);
    expect((await h.sendToArtifactHost(`/a/${name}`, assertion)).status).toBe(404);
  });
});

const failD1Insert = (table: string): void =>
  beforeD1Insert(table, async () => {
    throw new Error("D1 answered 503");
  });

const accountRows = async (name: string) => ({
  names: (await env.DB.prepare("SELECT * FROM artifact_names WHERE name = ?").bind(name).all()).results,
  shares: (await env.DB.prepare("SELECT * FROM artifact_shares WHERE name = ?").bind(name).all()).results,
});

// The rows as they were written before either table carried an id.
const emptyIds = async (name: string): Promise<void> => {
  await env.DB.prepare("UPDATE artifact_names SET artifact_id = '' WHERE name = ?").bind(name).run();
  await env.DB.prepare("UPDATE artifact_shares SET artifact_id = '' WHERE name = ?").bind(name).run();
};

describe("a name, a share and a cleanup belong to one artifact", () => {
  const linkTo = async (who: Account, name: string): Promise<string> => {
    const minted = await call(who, "POST", `/v2/artifacts/${name}/shares`, { mode: "link" });
    expect(minted.status).toBe(200);
    return new URL(minted.body.address).pathname;
  };

  const failCleanup = async (owner: Account, name: string): Promise<void> => {
    vi.spyOn(env.DB, "batch").mockRejectedValueOnce(new Error("D1 answered 503"));
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(503);
    vi.restoreAllMocks();
  };

  it("leaves the name and the link of a page published again before the cleanup runs", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const reader = await account("reader");
    const name = unique("plan");
    await publishDoc(owner, name, "# old", { read: "account" });
    const oldLink = await linkTo(owner, name);
    let newLink = "";
    storeCall("beginUnpublish", "after", async () => {
      expect((await publishDoc(owner, name, "# new", { read: "account" })).status).toBe(200);
      newLink = await linkTo(owner, name);
    });
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    vi.restoreAllMocks();
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# new");
    expect((await h.sendToSharePrefix(newLink, null)).status).toBe(200);
    expect((await h.sendToSharePrefix(oldLink, null)).status).toBe(404);
  });

  it("refuses a share whose artifact was replaced by a newer one since the request read it", async () => {
    const { account } = await world();
    const owner = await account("owner");
    for (const share of [{ mode: "link" }, { mode: "email", address: "reader@example.com" }]) {
      const name = unique("plan");
      await publishDoc(owner, name, "# old");
      storeCall("artifact", "after", async () => {
        expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
        expect((await publishDoc(owner, name, "# private")).status).toBe(200);
      });
      const refused = await call(owner, "POST", `/v2/artifacts/${name}/shares`, share);
      vi.restoreAllMocks();
      expect(refused.status).toBe(404);
      expect(refused.body.error).toBe(`no artifact named ${name}`);
      expect((await accountRows(name)).shares).toEqual([]);
    }
  });

  it("leaves a newer page's link to a revoke that read the artifact before it", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# old");
    let link = "";
    storeCall("artifact", "after", async () => {
      expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
      await publishDoc(owner, name, "# new");
      link = await linkTo(owner, name);
    });
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}/shares?all=true`)).body.revoked).toBe(0);
    vi.restoreAllMocks();
    expect((await h.sendToSharePrefix(link, null)).status).toBe(200);
  });

  it("keeps an old link shut and a newer page whole when the cleanup fails and is retried", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# old", { read: "account" });
    const oldLink = await linkTo(owner, name);
    await failCleanup(owner, name);
    await publishDoc(owner, name, "# private");
    expect((await h.sendToSharePrefix(oldLink, null)).status).toBe(404);
    const newLink = await linkTo(owner, name);
    const before = await accountRows(name);
    expect(before.names).toMatchObject([{ artifact_id: (await viewOf(owner, name)).artifactId }]);
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(409);
    expect(await accountRows(name)).toEqual(before);
    expect((await h.sendToSharePrefix(newLink, null)).status).toBe(200);
  });

  it("changes neither the name nor the shares when a publish is refused", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const other = await account("other");
    for (const [held, asked] of [
      ["account", "private"],
      ["private", "account"],
    ]) {
      const name = unique("plan");
      await publishDoc(owner, name, "# one", { read: held });
      await linkTo(owner, name);
      storeCall("claimArtifactRevision", "after", async () => {
        expect((await publishDoc(owner, name, "# two", { read: held })).status).toBe(200);
      });
      const before = await accountRows(name);
      expect((await publishDoc(owner, name, "# three", { read: asked })).status).toBe(409);
      vi.restoreAllMocks();
      expect(await accountRows(name)).toEqual(before);
      expect((await viewOf(owner, name)).read).toBe(held);
    }

    const name = unique("plan");
    await publishDoc(owner, name, "# mine");
    await linkTo(owner, name);
    let before = await accountRows(name);
    storeCall("claimArtifactRevision", "after", async () => {
      expect((await publishDoc(other, name, "# theirs", { read: "account" })).status).toBe(200);
      before = await accountRows(name);
    });
    const taken = await publishDoc(owner, name, "# mine for all", { read: "account" });
    vi.restoreAllMocks();
    expect(taken.status).toBe(409);
    expect(taken.body.error).toContain(`another account publishes ${name}`);
    expect(await accountRows(name)).toEqual(before);
    expect((await viewOf(owner, name)).read).toBe("private");
  });

  it("reads a row with no id as the live artifact's own", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const reader = await account("reader");
    const name = unique("plan");
    await publishDoc(owner, name, "# one", { read: "account" });
    h.advance(1000);
    const link = await linkTo(owner, name);
    await emptyIds(name);
    expect((await h.sendToSharePrefix(link, null)).status).toBe(200);
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# one");
    h.advance(1000);
    expect((await publishDoc(owner, name, "# two", { read: "account" })).status).toBe(200);
    expect((await h.sendToSharePrefix(link, null)).status).toBe(200);
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# two");

    await emptyIds(name);
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(204);
    expect(await accountRows(name)).toEqual({ names: [], shares: [] });
  });

  it("shuts a share with no id that is older than the live artifact", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await owner.client.publishArtifact(name, { files: [{ path: "index.html", body: "<p>plan</p>" }] });
    const link = await linkTo(owner, name);
    const file = (await h.sendToSharePrefix(link, null)).headers.get("location") ?? "";
    expect((await h.sendToArtifactHost(file, null)).status).toBe(200);
    await emptyIds(name);
    await env.DB.prepare("UPDATE artifact_shares SET created_at = created_at - 1 WHERE name = ?").bind(name).run();
    expect((await h.sendToSharePrefix(link, null)).status).toBe(404);
    expect((await h.sendToArtifactHost(file, null)).status).toBe(404);
  });

  it("gives an address a fresh share when its share with no id does not open the live artifact", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# plan");
    const share = () =>
      call(owner, "POST", `/v2/artifacts/${name}/shares`, { mode: "email", address: "reader@example.com" });
    const first = (await share()).body.address;
    await emptyIds(name);
    expect((await share()).body).toMatchObject({ address: first, renewed: true });
    await emptyIds(name);
    await env.DB.prepare("UPDATE artifact_shares SET created_at = created_at - 1 WHERE name = ?").bind(name).run();
    const before = await accountRows(name);
    failD1Insert("artifact_shares");
    expect((await share()).status).toBe(500);
    vi.restoreAllMocks();
    expect(await accountRows(name)).toEqual(before);
    const fresh = (await share()).body;
    expect(fresh).toMatchObject({ renewed: false });
    expect(fresh.address).not.toBe(first);
    const assertion = await h.shareAssertionFor("reader@example.com");
    expect((await h.sendToSharePrefix(new URL(first).pathname, assertion)).status).toBe(404);
    expect((await h.sendToSharePrefix(new URL(fresh.address).pathname, assertion)).status).toBe(200);
  });

  it("leaves the rows with no id to a newer live page when an unpublish is retried", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# old", { read: "account" });
    await failCleanup(owner, name);
    await publishDoc(owner, name, "# newer", { read: "account" });
    const link = await linkTo(owner, name);
    await emptyIds(name);
    const before = await accountRows(name);
    expect((await call(owner, "DELETE", `/v2/artifacts/${name}`)).status).toBe(409);
    expect(await accountRows(name)).toEqual(before);
    expect((await h.sendToSharePrefix(link, null)).status).toBe(200);
  });

  it("changes nothing when the account store fails during a publish", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const reader = await account("reader");
    const name = unique("plan");
    await publishDoc(owner, name, "# public", { read: "account" });
    await linkTo(owner, name);
    const before = await accountRows(name);
    failD1Insert("artifact_names");
    expect((await publishDoc(owner, name, "# private")).status).toBe(500);
    expect(await accountRows(name)).toEqual(before);
    expect((await fileText(reader, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# public");
  });

  it("lists and revokes by its id a share that a removed artifact left under the name", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    await publishDoc(owner, name, "# plan");
    const link = await linkTo(owner, name);
    await env.DB.prepare("UPDATE artifact_shares SET artifact_id = 'removed' WHERE name = ?").bind(name).run();
    expect((await h.sendToSharePrefix(link, null)).status).toBe(404);
    const path = `/v2/artifacts/${name}/shares`;
    const [share] = (await call(owner, "GET", path)).body.shares as { shareId: string }[];
    expect((await call(owner, "DELETE", `${path}/${share?.shareId}`)).body).toMatchObject({ revoked: 1, shares: [] });
  });
});

// A Worker of the release before or after may make these calls on this object, so what they take and
// answer is pinned here field by field.
describe("the tenant object's artifact writes", () => {
  const tenantOf = (userId: string): DurableObjectStub<Tenant> => env.TENANT.get(env.TENANT.idFromName(userId));

  const commitOf = (owner: Account, name: string, rev: number, read: "account" | "private"): ArtifactCommit => ({
    userId: owner.userId,
    name,
    rev,
    type: "document",
    title: name,
    description: "about it",
    read,
    write: "owner",
    files: [{ path: "notes.md", bytes: 6, contentType: "text/markdown" }],
    formOrigins: [],
    at: 1_000 + rev,
    writer: owner.email,
    sessionId: null,
  });

  const saved = async (owner: Account, commit: ArtifactCommit, from: ArtifactRecord | null) => {
    const outcome = await tenantOf(owner.userId).commitArtifact(commit, from);
    if (outcome.kind !== "saved") throw new Error(`the publish of ${commit.name} was ${outcome.kind}`);
    return outcome.record;
  };

  const shareOf = (record: ArtifactRecord, shareId: string, subject: string) => ({
    shareId,
    userId: record.ownerUserId,
    name: record.name,
    artifactId: record.artifactId,
    subject,
    at: 5_000,
    expiresAt: 9_000,
  });

  it("commitArtifact saves over what the request read, and a refusal changes no row", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const other = await account("other");
    const tenant = tenantOf(owner.userId);
    const name = unique("plan");
    const first = await tenant.commitArtifact(commitOf(owner, name, 1, "private"), null);
    const record = {
      name,
      rev: 1,
      type: "document",
      title: name,
      description: "about it",
      read: "private",
      write: "owner",
      entryPath: "notes.md",
      files: [{ path: "notes.md", bytes: 6, contentType: "text/markdown" }],
      formOrigins: [],
      fileCount: 1,
      bytes: 6,
      createdAt: 1_001,
      updatedAt: 1_001,
      ownerUserId: owner.userId,
      lastWriter: owner.email,
      artifactId: expect.stringMatching(/^[0-9a-f]{32}$/),
    };
    expect(first).toEqual({ kind: "saved", record });
    const made = await tenant.artifact(owner.userId, name);
    if (made === null) throw new Error("the publish saved no artifact");
    await tenant.linkShare(shareOf(made, "sh_link", unique("token")), true);
    const second = await saved(owner, commitOf(owner, name, 2, "account"), made);
    expect(second).toEqual({ ...made, rev: 2, read: "account", updatedAt: 1_002 });
    const rows = await accountRows(name);
    expect(rows).toMatchObject({
      names: [{ user_id: owner.userId, read_perm: "account", artifact_id: made.artifactId }],
      shares: [{ share_id: "sh_link", artifact_id: made.artifactId }],
    });

    for (const from of [null, made, { ...second, artifactId: "another" }]) {
      expect(await tenant.commitArtifact(commitOf(owner, name, 3, "private"), from)).toEqual({ kind: "raced" });
    }
    const theirs = await saved(other, commitOf(other, name, 1, "private"), null);
    const taking = commitOf(other, name, 2, "account");
    expect(await tenantOf(other.userId).commitArtifact(taking, theirs)).toEqual({ kind: "taken" });
    expect(await accountRows(name)).toEqual(rows);
    expect(await tenant.artifact(owner.userId, name)).toEqual(second);
    expect(await tenantOf(other.userId).artifact(other.userId, name)).toEqual(theirs);
  });

  it("commitArtifact clears what a removed artifact left under the name of a first publish", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    const old = await saved(owner, commitOf(owner, name, 1, "account"), null);
    const tenant = tenantOf(owner.userId);
    await tenant.linkShare(shareOf(old, unique("sh"), unique("token")), true);
    await tenant.beginUnpublish(owner.userId, name, old.artifactId, 1, 2_000);
    const { artifactId } = await saved(owner, commitOf(owner, name, 2, "private"), null);
    expect(await accountRows(name)).toMatchObject({ names: [{ artifact_id: artifactId }], shares: [] });
  });

  it("commitArtifact saves nothing when the account store fails", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    const made = await saved(owner, commitOf(owner, name, 1, "account"), null);
    const rows = await accountRows(name);
    failD1Insert("artifact_names");
    const answers = await runInDurableObject(tenantOf(owner.userId), (tenant: Tenant) =>
      Promise.allSettled([tenant.commitArtifact(commitOf(owner, name, 2, "private"), made)]),
    );
    expect(answers).toMatchObject([{ status: "rejected" }]);
    expect(await tenantOf(owner.userId).artifact(owner.userId, name)).toEqual(made);
    expect(await accountRows(name)).toEqual(rows);
  });

  it("linkShare writes one link to the live artifact, replaces it only when asked, and refuses a removed one", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const tenant = tenantOf(owner.userId);
    const made = await saved(owner, commitOf(owner, unique("plan"), 1, "private"), null);
    const { name, artifactId } = made;
    const share = (shareId: string, subject: string) => ({
      shareId,
      userId: owner.userId,
      name,
      mode: "link",
      subject,
      createdAt: 5_000,
      expiresAt: 9_000,
      lastUsedAt: 5_000,
      uses: 0,
      artifactId,
    });
    const [one, two] = [unique("token"), unique("token")];
    expect(await tenant.linkShare(shareOf(made, "sh_one", one), false)).toEqual({
      kind: "shared",
      share: share("sh_one", one),
    });
    expect(await tenant.linkShare(shareOf(made, "sh_two", two), false)).toEqual({ kind: "held" });
    expect(await tenant.linkShare(shareOf(made, "sh_two", two), true)).toEqual({
      kind: "shared",
      share: share("sh_two", two),
    });
    for (const state of ["artifact_id = 'another'", "artifact_id = '', created_at = 1"]) {
      await env.DB.prepare(`UPDATE artifact_shares SET share_id = 'sh_dead', ${state} WHERE name = ?`).bind(name).run();
      expect(await tenant.linkShare(shareOf(made, "sh_two", two), false)).toEqual({
        kind: "shared",
        share: share("sh_two", two),
      });
    }
    await emptyIds(name);
    expect(await tenant.linkShare(shareOf(made, "sh_three", unique("token")), false)).toEqual({ kind: "held" });
    const rows = await accountRows(name);
    const removed = { ...made, artifactId: "another" };
    expect(await tenant.linkShare(shareOf(removed, "sh_three", unique("token")), true)).toEqual({ kind: "gone" });
    expect(await accountRows(name)).toEqual(rows);
  });

  it("emailShare renews a share that opens the live artifact, makes a dead one anew, and refuses a removed one", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const tenant = tenantOf(owner.userId);
    const made = await saved(owner, commitOf(owner, unique("plan"), 1, "private"), null);
    const { name, artifactId } = made;
    const subject = "reader@example.com";
    const [one, two] = [unique("sh"), unique("sh")];
    const share = {
      shareId: one,
      userId: owner.userId,
      name,
      mode: "email",
      subject,
      createdAt: 5_000,
      expiresAt: 9_000,
      lastUsedAt: 5_000,
      uses: 0,
      artifactId,
    };
    expect(await tenant.emailShare(shareOf(made, one, subject))).toEqual({ share, renewed: false });
    await emptyIds(name);
    const later = { ...shareOf(made, two, subject), at: 6_000, expiresAt: 10_000 };
    const kept = { ...share, artifactId: "", expiresAt: 10_000 };
    expect(await tenant.emailShare(later)).toEqual({ share: kept, renewed: true });

    const fresh = { ...share, shareId: two, createdAt: 6_000, expiresAt: 10_000, lastUsedAt: 6_000 };
    const dead = ["artifact_id = '', created_at = 1", "artifact_id = 'another'", "expires_at = 6000"];
    for (const state of dead) {
      await env.DB.prepare(`UPDATE artifact_shares SET share_id = ?, uses = 3, ${state} WHERE name = ?`)
        .bind(one, name)
        .run();
      expect(await tenant.emailShare(later)).toEqual({ share: fresh, renewed: false });
    }

    await env.DB.prepare("UPDATE artifact_shares SET artifact_id = '', created_at = 1 WHERE name = ?").bind(name).run();
    const rows = await accountRows(name);
    failD1Insert("artifact_shares");
    const failed = await runInDurableObject(tenant, (object: Tenant) =>
      Promise.allSettled([object.emailShare({ ...later, shareId: unique("sh") })]),
    );
    expect(failed).toMatchObject([{ status: "rejected" }]);
    expect(await tenant.emailShare({ ...later, artifactId: "another" })).toBeNull();
    expect(await accountRows(name)).toEqual(rows);
  });

  it("runs the next write after one that was rejected", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const made = await saved(owner, commitOf(owner, unique("plan"), 1, "private"), null);
    failD1Insert("artifact_shares");
    const input = shareOf(made, "sh_queued", made.name);
    const answers = await runInDurableObject(tenantOf(owner.userId), (tenant: Tenant) =>
      Promise.allSettled([tenant.linkShare(input, true), tenant.linkShare(input, true)]),
    );
    expect(answers).toMatchObject([{ status: "rejected" }, { status: "fulfilled", value: { kind: "shared" } }]);
  });

  it("lands one of twelve first publishes at once, and the name row is that one's", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    const outcomes = await runInDurableObject(tenantOf(owner.userId), (tenant: Tenant) =>
      Promise.all(
        Array.from({ length: 12 }, (_, at) =>
          tenant.commitArtifact(commitOf(owner, name, at + 1, at % 2 === 0 ? "account" : "private"), null),
        ),
      ),
    );
    expect(outcomes.map((outcome) => outcome.kind).sort()).toEqual([...Array(11).fill("raced"), "saved"]);
    const live = await tenantOf(owner.userId).artifact(owner.userId, name);
    expect((await accountRows(name)).names).toEqual([
      { name, user_id: owner.userId, read_perm: live?.read, artifact_id: live?.artifactId },
    ]);
  });

  it("answers the publish calls of the release before without a write to the account store", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("plan");
    const calls = await runInDurableObject(tenantOf(owner.userId), async (tenant: Tenant) => {
      const prepare = vi.spyOn(env.DB, "prepare");
      const batch = vi.spyOn(env.DB, "batch");
      const made = await tenant.createArtifact(commitOf(owner, name, 1, "account"));
      if (made === null) throw new Error("the first publish was refused");
      expect(await tenant.createArtifact(commitOf(owner, name, 2, "account"))).toBeNull();
      const replaced = await tenant.replaceArtifact(commitOf(owner, name, 2, "private"), made);
      expect(replaced).toMatchObject({ kind: "replaced", record: { artifactId: made.artifactId, read: "private" } });
      expect(await tenant.replaceArtifact(commitOf(owner, name, 3, "account"), made)).toEqual({ kind: "raced" });
      return prepare.mock.calls.length + batch.mock.calls.length;
    });
    expect(calls).toBe(0);
  });
});

describe("comments past a hundred versions", () => {
  it("lists, replies to and resolves comments on an artifact holding 150 versions", async () => {
    const { account } = await world();
    const owner = await account("owner");
    const name = unique("history");
    await publishDoc(owner, name, "# plan");
    const posted = await call(owner, "POST", `/v2/artifacts/${name}/comments`, { body: "on version one" });
    expect(posted.status).toBe(201);
    const { artifactId, artifactVersion } = await viewOf(owner, name);
    await tenantRows(
      owner.userId,
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150)
       INSERT INTO artifact_versions (artifact_id, rev, user_id, name, type, files, bytes, last_writer, created_at)
       SELECT ?, ? + 1000 + i, ?, ?, 'document', '[]', 0, '', i FROM n`,
      artifactId,
      artifactVersion,
      owner.userId,
      name,
    );
    const id = posted.body.comment.artifactCommentId;
    expect((await call(owner, "GET", `/v2/artifacts/${name}/comments`)).body.total).toBe(1);
    expect((await call(owner, "POST", `/v2/artifacts/${name}/comments/${id}/replies`, { body: "ok" })).status).toBe(
      201,
    );
    expect((await call(owner, "PATCH", `/v2/artifacts/${name}/comments/${id}`, { status: "Resolved" })).status).toBe(
      200,
    );
    const kept = await call(owner, "GET", `/v2/artifacts/${name}/comments?artifactVersion=${artifactVersion + 1100}`);
    expect([kept.status, kept.body.total]).toEqual([200, 0]);
    expect((await call(owner, "GET", `/v2/artifacts/${name}/comments?artifactVersion=999999`)).status).toBe(404);
  });
});

describe("comments", () => {
  const commented = async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const reader = await account("reader");
    const third = await account("third");
    const name = unique("plan");
    await publishDoc(owner, name, "# the plan text");
    await invite(owner, name, reader.email);
    await invite(owner, name, third.email);
    return { h, owner, reader, third, name, account };
  };

  it("refuses a comment whose artifact was unpublished and recreated, and a comment id of another artifact", async () => {
    const { owner, reader, name } = await commented();
    storeCall("postComment", "before", async () => {
      await call(owner, "DELETE", `/v2/artifacts/${name}`);
      await publishDoc(owner, name, "# again");
    });
    expect((await call(owner, "POST", `/v2/artifacts/${name}/comments`, { body: "late" })).status).toBe(404);
    vi.restoreAllMocks();
    const other = unique("other");
    await publishDoc(owner, other, "# other");
    const elsewhere = await call(owner, "POST", `/v2/artifacts/${other}/comments`, { body: "there" });
    const id = elsewhere.body.comment.artifactCommentId;
    expect((await call(owner, "POST", `/v2/artifacts/${name}/comments/${id}/replies`, { body: "x" })).status).toBe(404);
    expect((await call(owner, "PATCH", `/v2/artifacts/${name}/comments/${id}`, { status: "Resolved" })).status).toBe(
      404,
    );
    expect((await call(reader, "GET", `/v2/artifacts/${name}/comments`)).status).toBe(404);
  });

  it("answers 400 one past each length and for a path outside the version, and 409 past each count", async () => {
    const { owner, name } = await commented();
    const post = (body: unknown) => call(owner, "POST", `/v2/artifacts/${name}/comments`, body);
    const quote = { path: "notes.md", exact: "plan", prefix: "", suffix: "" };
    expect(
      (
        await post({
          body: "x".repeat(32_768),
          quote: { ...quote, exact: "y".repeat(2000), prefix: "p".repeat(200), suffix: "s".repeat(200) },
        })
      ).status,
    ).toBe(201);
    for (const refused of [
      { body: "x".repeat(32_769) },
      { body: "x", quote: { ...quote, exact: "y".repeat(2001) } },
      { body: "x", quote: { ...quote, prefix: "p".repeat(201) } },
      { body: "x", quote: { ...quote, suffix: "s".repeat(201) } },
      { body: "x", quote: { ...quote, path: "p".repeat(513) } },
      { body: "x", quote: { ...quote, path: "other.md" } },
      { body: "" },
    ]) {
      expect((await post(refused)).status).toBe(400);
    }
    const { artifactId, artifactVersion } = await viewOf(owner, name);
    await tenantRows(
      owner.userId,
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 998)
       INSERT INTO artifact_comments (artifact_id, artifact_comment_id, rev, body, author_user_id, author_email, author_device, status, created_at, updated_at)
       SELECT ?, 'bulk-' || i, ?, 'b', ?, '', '', 'Open', i, i FROM n`,
      artifactId,
      artifactVersion,
      owner.userId,
    );
    const last = await post({ body: "the thousandth" });
    expect(last.status).toBe(201);
    const over = await post({ body: "one more" });
    expect(over.status).toBe(409);
    expect(over.body.error).toContain("1000 comments, the most one version takes");

    const id = last.body.comment.artifactCommentId;
    await tenantRows(
      owner.userId,
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 99)
       INSERT INTO artifact_comment_replies (artifact_id, artifact_comment_reply_id, artifact_comment_id, body, author_user_id, author_email, author_device, created_at)
       SELECT ?, 'reply-' || i, ?, 'r', ?, '', '', i FROM n`,
      artifactId,
      id,
      owner.userId,
    );
    const reply = (body: string) => call(owner, "POST", `/v2/artifacts/${name}/comments/${id}/replies`, { body });
    expect((await reply("the hundredth")).status).toBe(201);
    expect((await reply("one more")).status).toBe(409);
  });

  it("lets the author's account and the owner resolve and reopen, and refuses anyone else", async () => {
    const { owner, reader, third, name } = await commented();
    const posted = await call(reader, "POST", `/v2/artifacts/${name}/comments`, { body: "fix this" });
    const path = `/v2/artifacts/${name}/comments/${posted.body.comment.artifactCommentId}`;
    expect((await call(third, "PATCH", path, { status: "Resolved" })).status).toBe(403);
    expect((await call(reader, "PATCH", path, { status: "Resolved" })).body.status).toBe("Resolved");
    expect((await call(owner, "PATCH", path, { status: "Open" })).body.status).toBe("Open");
    expect((await call(owner, "PATCH", path, { status: "Closed" })).status).toBe(400);
    await call(third, "POST", `${path}/replies`, { body: "a reply leaves it open" });
    const listed = await call(owner, "GET", `/v2/artifacts/${name}/comments?status=Open`);
    expect(listed.body.comments[0]).toMatchObject({ status: "Open", replyCount: 1 });
  });

  it("pages comments oldest first with anchors and the first 10 replies, and resumes the replies", async () => {
    const { h, owner, reader, name } = await commented();
    const ids: string[] = [];
    for (let at = 0; at < 3; at += 1) {
      h.advance(1000);
      const posted = await call(reader, "POST", `/v2/artifacts/${name}/comments`, {
        body: `comment ${at}`,
        quote: { path: "notes.md", exact: "plan", prefix: "the ", suffix: " text" },
      });
      ids.push(String(posted.body.comment.artifactCommentId));
    }
    for (let at = 0; at < 11; at += 1) {
      h.advance(1000);
      await call(owner, "POST", `/v2/artifacts/${name}/comments/${ids[0]}/replies`, { body: `reply ${at}` });
    }
    const first = await call(reader, "GET", `/v2/artifacts/${name}/comments?limit=2`);
    const page = ArtifactCommentPageSchema.parse(first.body);
    expect(first.body.total).toBe(3);
    expect(page.comments.map((one) => one.artifactCommentId)).toEqual(ids.slice(0, 2));
    expect(first.body.anchors).toHaveLength(2);
    expect(page.replies).toHaveLength(10);
    expect(page.comments[0]).toMatchObject({ replyCount: 11 });
    expect(page.comments[0]?.replyCursor).not.toBe("");
    expect(page.comments[1]?.replyCursor).toBe("");
    const second = await call(
      reader,
      "GET",
      `/v2/artifacts/${name}/comments?limit=2&cursor=${encodeURIComponent(page.nextCursor)}`,
    );
    expect(ArtifactCommentPageSchema.parse(second.body).comments.map((one) => one.artifactCommentId)).toEqual([ids[2]]);
    expect(second.body.nextCursor).toBe("");
    const rest = await call(
      reader,
      "GET",
      `/v2/artifacts/${name}/comments/${ids[0]}/replies?cursor=${encodeURIComponent(page.comments[0]?.replyCursor ?? "")}`,
    );
    expect(ArtifactCommentReplyPageSchema.parse(rest.body).replies.map((one) => one.body)).toEqual(["reply 10"]);
    expect(rest.body.nextCursor).toBe("");
  });

  it("answers only the status codes the contract declares for each review route", async () => {
    const { h, owner, reader, third, name } = await commented();
    const paths = openapi.paths as Record<string, Record<string, { responses: Record<string, unknown> }>>;
    const declared = (method: string, template: string): string[] =>
      Object.keys(paths[template]?.[method.toLowerCase()]?.responses ?? {});
    const checked = async (who: Account, method: string, template: string, path: string, body?: unknown) => {
      const answered = await call(who, method, path, body);
      expect(declared(method, template), `${method} ${path} answered ${answered.status}`).toContain(
        String(answered.status),
      );
      return answered;
    };
    const base = `/v2/artifacts/${name}`;
    const versions = "/v2/artifacts/{name}/versions";
    const revert = "/v2/artifacts/{name}/versions/{artifactVersion}/revert";
    const comments = "/v2/artifacts/{name}/comments";
    const one = "/v2/artifacts/{name}/comments/{artifactCommentId}";
    const replies = "/v2/artifacts/{name}/comments/{artifactCommentId}/replies";
    await checked(reader, "GET", versions, `${base}/versions`);
    await checked(reader, "GET", versions, "/v2/artifacts/nothing-here/versions");
    await checked(owner, "POST", revert, `${base}/versions/1/revert`);
    await checked(owner, "POST", revert, `${base}/versions/99/revert`);
    await checked(reader, "POST", revert, `${base}/versions/1/revert`);
    const posted = await checked(reader, "POST", comments, `${base}/comments`, { body: "hi" });
    await checked(reader, "POST", comments, `${base}/comments`, { body: "" });
    await checked(reader, "POST", comments, `${base}/comments`, { body: "hi", artifactVersion: 50 });
    await checked(reader, "GET", comments, `${base}/comments?limit=0`);
    await checked(reader, "GET", comments, `${base}/comments`);
    const id = posted.body.comment.artifactCommentId;
    await checked(owner, "POST", replies, `${base}/comments/${id}/replies`, { body: "re" });
    await checked(owner, "POST", replies, `${base}/comments/nope/replies`, { body: "re" });
    await checked(owner, "GET", replies, `${base}/comments/${id}/replies?cursor=%%%`);
    await checked(owner, "GET", replies, `${base}/comments/${id}/replies`);
    await checked(third, "PATCH", one, `${base}/comments/${id}`, { status: "Resolved" });
    await checked(owner, "PATCH", one, `${base}/comments/${id}`, { status: "Resolved" });
    await checked(owner, "PATCH", one, `${base}/comments/${id}`, { status: "nope" });
    await checked(reader, "GET", versions, "/v2/artifacts/Not_A_Name/versions");
    await checked(owner, "POST", revert, "/v2/artifacts/Not_A_Name/versions/1/revert");
    for (const [method, template, path] of [
      ["GET", versions, `${base}/versions`],
      ["POST", revert, `${base}/versions/1/revert`],
      ["GET", comments, `${base}/comments`],
      ["POST", comments, `${base}/comments`],
      ["GET", replies, `${base}/comments/${id}/replies`],
      ["POST", replies, `${base}/comments/${id}/replies`],
      ["PATCH", one, `${base}/comments/${id}`],
    ] as const) {
      const signedOut = await h.send(path, { method });
      expect(signedOut.status).toBe(401);
      expect(declared(method, template)).toContain("401");
    }
  });
});

describe("review end to end", () => {
  it("lets an invitee read and comment, and the owner reply, resolve, republish and revert", async () => {
    const { account } = await world();
    const a = await account("a");
    const b = await account("b");
    const name = unique("plan");
    await publishDoc(a, name, "# First draft of the plan");
    await invite(a, name, b.email);
    expect((await fileText(b, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# First draft of the plan");
    const posted = await call(b, "POST", `/v2/artifacts/${name}/comments`, {
      body: "Say what draft means",
      quote: { path: "notes.md", exact: "draft", prefix: "First ", suffix: " of" },
    });
    expect(posted.status).toBe(201);
    const id = posted.body.comment.artifactCommentId;
    expect((await call(a, "POST", `/v2/artifacts/${name}/comments/${id}/replies`, { body: "Done" })).status).toBe(201);
    expect((await call(a, "PATCH", `/v2/artifacts/${name}/comments/${id}`, { status: "Resolved" })).status).toBe(200);
    await publishDoc(a, name, "# Second plan");
    expect((await call(a, "POST", `/v2/artifacts/${name}/versions/1/revert`)).status).toBe(200);
    expect((await fileText(b, `/v2/artifacts/${name}/files/notes.md?artifactVersion=2`)).text).toBe("# Second plan");
    expect((await fileText(b, `/v2/artifacts/${name}/files/notes.md`)).text).toBe("# First draft of the plan");
    const listed = await call(b, "GET", `/v2/artifacts/${name}/comments`);
    expect(listed.body.comments[0]).toMatchObject({ artifactVersion: 1, status: "Resolved", replyCount: 1 });
    expect(listed.body.anchors[0]).toMatchObject({ exact: "draft", prefix: "First ", suffix: " of" });
  });
});

describe("recall_read", () => {
  const readAll = async (
    mcp: Awaited<ReturnType<Harness["connector"]>>,
    args: Record<string, unknown>,
  ): Promise<string> => {
    let text = "";
    let next = await mcp.json("recall_read", args);
    text += next.text;
    while (next.nextCursor !== "") {
      next = await mcp.json("recall_read", { name: args.name, cursor: next.nextCursor });
      text += next.text;
    }
    return text;
  };

  it("pins the revision across a replace, keeps old versions readable, restarts after a new incarnation, and reads an empty file", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("long");
    const body = `${"é".repeat(40_000)}tail`;
    await publishDoc(owner, name, body);
    const mcp = await h.connector(owner.email);
    expect(await readAll(mcp, { name })).toBe(body);

    const first = await mcp.json("recall_read", { name });
    expect(first.text.length).toBe(READ_BYTES / 2);
    await publishDoc(owner, name, "# replaced");
    const resumed = await mcp.json("recall_read", { name, cursor: first.nextCursor });
    expect(first.text + resumed.text).toBe(body);

    const again = await mcp.json("recall_read", { name, artifactVersion: 1 });
    for (let commit = 0; commit < 9; commit += 1) await publishDoc(owner, name, `# ${commit}`);
    const kept = await mcp.json("recall_read", { name, cursor: again.nextCursor });
    expect(again.text + kept.text).toBe(body);

    await publishDoc(owner, name, body);
    const pinned = await mcp.json("recall_read", { name });
    await call(owner, "DELETE", `/v2/artifacts/${name}`);
    await publishDoc(owner, name, body);
    await expect(mcp.tool("recall_read", { name, cursor: pinned.nextCursor })).rejects.toThrow(
      "read it again from the start",
    );

    const empty = unique("empty");
    await publishDoc(owner, empty, "");
    expect(await mcp.json("recall_read", { name: empty })).toMatchObject({ text: "", nextCursor: "" });
    storeCall("artifactVersion", "before", async () => {
      expect((await call(owner, "DELETE", `/v2/artifacts/${empty}`)).status).toBe(204);
    });
    await expect(mcp.tool("recall_read", { name: empty })).rejects.toThrow("no file notes.md");
    vi.restoreAllMocks();

    const { artifactId: pinnedId } = await viewOf(owner, name);
    const forged = btoa(
      JSON.stringify({
        artifactId: pinnedId,
        artifactVersion: (await viewOf(owner, name)).artifactVersion,
        path: "notes.md",
        offset: 0,
        bytes: 0,
        contentType: "text/markdown; charset=utf-8",
      }),
    )
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    await expect(mcp.tool("recall_read", { name, cursor: forged })).rejects.toThrow("cursor is malformed");
  });

  it("never returns another owner's bytes when the name moves between calls", async () => {
    const { h, account } = await world();
    const first = await account("first");
    const second = await account("second");
    const reader = await account("reader");
    const name = unique("moved");
    await publishDoc(first, name, "a".repeat(100_000), { read: "account" });
    const mcp = await h.connector(reader.email);
    const opened = await mcp.json("recall_read", { name });
    await call(first, "DELETE", `/v2/artifacts/${name}`);
    await publishDoc(second, name, "b".repeat(100_000), { read: "account" });
    await expect(mcp.tool("recall_read", { name, cursor: opened.nextCursor })).rejects.toThrow(
      "read it again from the start",
    );
  });

  it("names the CLI command for a file it does not read as text", async () => {
    const { h, account } = await world();
    const owner = await account("owner");
    const name = unique("tracks");
    await owner.client.publishArtifact(name, { type: "audio", files: [{ path: "one.mp3", body: "ID3" }] });
    const mcp = await h.connector(owner.email);
    await expect(mcp.tool("recall_read", { name })).rejects.toThrow(`recall read ${name} one.mp3 --out FILE`);
  });

  it("cuts a window on the vectors the CLI shares", () => {
    for (const vector of vectors) {
      const tail = Uint8Array.from(vector.hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
      const whole = new Uint8Array(vector.prefix + tail.length);
      whole.fill(0x61, 0, vector.prefix);
      whole.set(tail, vector.prefix);
      const window = whole.subarray(0, Math.min(whole.length, vector.window));
      const cut = utf8Cut(window, whole.length <= vector.window);
      expect(cut?.cut ?? null, vector.name).toBe(vector.cut);
      if (cut !== null) expect(cut.text.startsWith(vector.startsWith), vector.name).toBe(true);
    }
  });
});
