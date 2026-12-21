import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import {
  type ArtifactView,
  deleteKeys,
  MAX_ARTIFACT_BYTES,
  MAX_EPISODE_BYTES,
  parseManifest,
  RAW_INLINE_BYTES,
} from "../src/artifacts";
import { tenantStoreOf } from "../src/db";
import { viewCsp } from "../src/page";
import { signUploadToken } from "../src/site-tokens";
import { claimRevision } from "../src/store";
import { ARTIFACT_AUDIENCE, ARTIFACT_HOSTNAME, type Client, harness, ORIGIN, SITE_KEY, tenantRows } from "./harness";

const PAGE = `<!doctype html><html lang="en"><head><title>burn-up</title><style>body{color:#0f0}</style></head>
<body><h1>Burn-up</h1><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><script>document.title="drawn"</script></body></html>`;

const publisher = async () => {
  const h = await harness();
  const email = `alice-${crypto.randomUUID()}@example.com`;
  await h.invite(email);
  const alice: Client = h.clientWithToken(await h.login(email));
  const assertion = await h.assertionFor(email, ARTIFACT_AUDIENCE);
  return { h, email, alice, assertion };
};

const listed = async (
  alice: Client,
  query = "",
): Promise<{ artifacts: ArtifactView[]; total: number; cut: boolean; nextCursor: string }> => {
  const response = await alice.request("GET", `/v2/artifacts${query}`);
  expect(response.status).toBe(200);
  return response.json();
};

describe("publishing", () => {
  it("preserves site metadata and live shares when the connector replaces its HTML", async () => {
    const { h, email, alice } = await publisher();
    const published = await alice.publishArtifact("preserved", {
      title: "My title",
      description: "My description",
      read: "account",
      write: "account",
    });
    const { artifact: before }: { artifact: ArtifactView } = await published.json();
    const made = await alice.request("POST", "/v2/artifacts/preserved/shares", { mode: "link" });
    expect(made.status).toBe(200);
    const shares = await (await alice.request("GET", "/v2/artifacts/preserved/shares")).json();
    h.advance(1000);
    const mcp = await h.connector(email);
    const after = (await mcp.json("recall_publish", { name: "preserved", content: "<p>new</p>" })) as ArtifactView;
    expect(after).toMatchObject({ ...before, bytes: 10, shareCount: 1, updatedAt: h.now(), artifactVersion: 2 });
    expect(await (await alice.request("GET", "/v2/artifacts/preserved/shares")).json()).toEqual(shares);
  });

  it("refuses a connector replacement of a non-site without changing its revision", async () => {
    const { h, email, alice } = await publisher();
    await alice.publishArtifact("notes", { type: "document", files: [{ path: "notes.md", body: "# original" }] });
    const before = await listed(alice);
    const mcp = await h.connector(email);
    await expect(mcp.tool("recall_publish", { name: "notes", content: "<p>new</p>" })).rejects.toThrow(
      "notes holds a document; publish under another name",
    );
    expect(await listed(alice)).toEqual(before);
    expect(await (await alice.request("GET", "/v2/artifacts/notes/files/notes.md")).text()).toBe("# original");
  });

  it("redirects a site to a view address that serves the stored bytes in the sandbox", async () => {
    const { h, alice, assertion } = await publisher();
    expect((await alice.publish("burn-up", PAGE)).status).toBe(200);

    const redirect = await h.sendToArtifactHost("/a/burn-up", assertion);
    expect(redirect.status).toBe(302);
    const location = redirect.headers.get("location") ?? "";
    expect(location).toMatch(/^\/view\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/index\.html$/);
    const base = `https://${ARTIFACT_HOSTNAME}${location.slice(0, -"index.html".length)}`;

    const response = await h.sendToArtifactHost(location, null);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PAGE);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("private, max-age=43200, immutable");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("sandbox allow-scripts allow-downloads");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(`script-src 'unsafe-inline' ${base};`);
    expect(csp).toContain(`font-src data: ${base};`);
    expect(csp).toContain(`img-src data: blob: ${base};`);
  });

  it("records the type, the metadata and the permissions the manifest names", async () => {
    const { alice } = await publisher();
    const published = await alice.publishArtifact("q3-notes", {
      type: "document",
      title: "Q3 notes",
      description: "what the quarter did",
      read: "account",
      write: "account",
      files: [{ path: "notes.md", body: "# Q3\n\nIt went well.\n" }],
    });
    expect(published.status).toBe(200);
    const { artifact }: { artifact: ArtifactView } = await published.json();
    expect(artifact).toMatchObject({
      name: "q3-notes",
      type: "document",
      title: "Q3 notes",
      description: "what the quarter did",
      read: "account",
      write: "account",
      fileCount: 1,
      url: `https://${ARTIFACT_HOSTNAME}/a/q3-notes`,
    });

    const read = await alice.request("GET", "/v2/artifacts/q3-notes");
    expect(read.status).toBe(200);
    const found: { artifact: ArtifactView } = await read.json();
    expect(found.artifact.type).toBe("document");
    expect(found.artifact.lastWriter).toContain("@example.com");
  });

  it("refuses a type, a permission, a title and a path the service does not take", async () => {
    const { alice } = await publisher();
    const refusals = await Promise.all([
      alice.publishArtifact("a", { type: "slideshow" }),
      alice.publishArtifact("b", { read: "world" }),
      alice.publishArtifact("c", { write: "anyone" }),
      alice.publishArtifact("d", { title: "x".repeat(201) }),
      alice.publishArtifact("e", { files: [{ path: "../etc/passwd", body: "x" }] }),
      alice.publishArtifact("f", { files: [] }),
      alice.publishArtifact("g", { type: "audio", files: [{ path: "track.txt", body: "x" }] }),
      alice.publishArtifact("h", { type: "document", files: [{ path: "notes.txt", body: "x" }] }),
    ]);
    expect(refusals.map((one) => one.status)).toEqual([400, 400, 400, 400, 400, 400, 400, 400]);
    const [type, read] = await Promise.all([refusals[0]?.json(), refusals[1]?.json()]);
    expect((type as { error: string }).error).toContain("site, document, audio");
    expect((read as { error: string }).error).toContain("private, account");
  });

  it("refuses a second publish under one name and changes nothing", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publish("burn-up", PAGE);
    const again = await alice.publish("burn-up", "<p>redrawn</p>");
    expect(again.status).toBe(409);
    const refused: { error: string; artifact: { type: string; bytes: number } } = await again.json();
    expect(refused.error).toContain("burn-up already holds a site artifact");
    expect(refused.error).toContain("--replace");
    expect(refused.artifact.bytes).toBe(PAGE.length);
    expect(await (await h.openArtifact("/a/burn-up", assertion)).text()).toBe(PAGE);

    const replaced = await alice.publishArtifact("burn-up", {
      replace: true,
      files: [{ path: "index.html", body: "<p>redrawn</p>" }],
    });
    expect(replaced.status).toBe(200);
    expect(await (await h.openArtifact("/a/burn-up", assertion)).text()).toBe("<p>redrawn</p>");

    const page = await listed(alice);
    expect(page.artifacts).toHaveLength(1);
    expect(page.artifacts[0]?.bytes).toBe("<p>redrawn</p>".length);

    expect((await alice.request("DELETE", "/v2/artifacts/burn-up")).status).toBe(204);
    expect((await h.openArtifact("/a/burn-up", assertion)).status).toBe(404);
    expect((await alice.request("DELETE", "/v2/artifacts/burn-up")).status).toBe(404);
  });

  it("holds the files of a replacement under their own revision", async () => {
    const { h, alice, assertion } = await publisher();
    expect(
      (
        await alice.publishArtifact("deck", {
          type: "document",
          files: [
            { path: "deck.md", body: "# one\n" },
            { path: "style.css", body: "p{color:red}" },
          ],
        })
      ).status,
    ).toBe(200);
    const replaced = await alice.publishArtifact("deck", {
      type: "document",
      replace: true,
      files: [{ path: "deck.md", body: "# two\n" }],
    });
    expect(replaced.status).toBe(200);

    expect(await (await h.openArtifact("/a/deck", assertion)).text()).toContain("<h1>two</h1>");
    expect((await h.openArtifact("/a/deck/f/style.css", assertion)).status).toBe(404);
    const page = await listed(alice);
    expect(page.artifacts[0]?.fileCount).toBe(1);
  });

  it("hands two claims on one name revisions of their own", async () => {
    const { h, email } = await publisher();
    const userId = await h.userIdFor(email);
    const claimed = await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(userId)), (_instance, state) => {
      const db = tenantStoreOf(state.storage);
      return Promise.all([
        claimRevision(db, userId, "contested"),
        claimRevision(db, userId, "contested"),
        claimRevision(db, userId, "contested"),
      ]);
    });
    expect([...claimed].sort((left, right) => left - right)).toEqual([1, 2, 3]);
  });

  it("publishes a site of 200 files and refuses one of 201", async () => {
    const { alice } = await publisher();
    const files = (count: number) => [
      { path: "index.html", body: "<p>one</p>" },
      ...Array.from({ length: count - 1 }, (_, at) => ({ path: `img/photo-${at}.txt`, body: `${at}` })),
    ];
    expect((await alice.publishArtifact("two-hundred", { files: files(200) })).status).toBe(200);
    const refused = await alice.publishArtifact("two-hundred-one", { files: files(201) });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toBe("files must name 1 to 200 files");
  });
});

describe("the artifact hostname", () => {
  it("answers nothing but published artifacts", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publish("burn-up", PAGE);

    for (const path of ["/v2/memories", "/v2/artifacts", "/sessions", "/stats", "/device", "/"]) {
      const response = await h.openArtifact(path, assertion);
      expect([path, response.status]).toEqual([path, 404]);
    }
    expect((await h.openArtifact("/a/burn-up", assertion, { method: "DELETE" })).status).toBe(405);
  });

  it("takes an Access sign-in for its own application alone", async () => {
    const { h, email, alice, assertion } = await publisher();
    await alice.publish("burn-up", PAGE);

    expect((await h.openArtifact("/a/burn-up", null)).status).toBe(401);
    expect((await h.openArtifact("/a/burn-up", await h.assertionFor(email))).status).toBe(401);
    expect((await h.openArtifact("/a/burn-up", assertion)).status).toBe(200);
  });

  it("refuses an assertion that names a service token and no email", async () => {
    const { h, alice } = await publisher();
    await alice.publish("burn-up", PAGE);

    const response = await h.openArtifact("/a/burn-up", await h.serviceAssertionFor("robot.access", ARTIFACT_AUDIENCE));
    expect(response.status).toBe(401);
    const html = await response.text();
    expect(html).toContain("carries no email");
    expect(html).not.toContain("Burn-up");
  });

  it("names the email it has not invited", async () => {
    const { h, alice } = await publisher();
    await alice.publish("burn-up", PAGE);
    const stranger = `nobody-${crypto.randomUUID()}@example.com`;
    const response = await h.openArtifact("/a/burn-up", await h.assertionFor(stranger, ARTIFACT_AUDIENCE));
    expect(response.status).toBe(403);
    expect(await response.text()).toContain(stranger);
  });

  it("answers a refused read and a missing name alike", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publish("burn-up", PAGE);
    const bob = `bob-${crypto.randomUUID()}@example.com`;
    await h.invite(bob);
    const theirs = await h.assertionFor(bob, ARTIFACT_AUDIENCE);

    const refused = await h.openArtifact("/a/burn-up", theirs);
    const missing = await h.openArtifact("/a/no-such-thing", theirs);
    expect(refused.status).toBe(404);
    expect(await refused.text()).toBe(await missing.text());
    expect((await h.openArtifact("/a/burn-up", assertion)).status).toBe(200);
  });

  it("serves an account-readable artifact to another invited reader", async () => {
    const { h, alice } = await publisher();
    await alice.publishArtifact("shared-notes", {
      read: "account",
      files: [{ path: "index.html", body: "<p>shared</p>" }],
    });
    const bob = `bob-${crypto.randomUUID()}@example.com`;
    await h.invite(bob);
    const response = await h.openArtifact("/a/shared-notes", await h.assertionFor(bob, ARTIFACT_AUDIENCE));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<p>shared</p>");
  });

  it("renders a document, links its raw view and serves its own files", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publishArtifact("spec", {
      type: "document",
      title: "The spec",
      description: "what it does",
      files: [
        { path: "spec.md", body: "# Heading\n\nA [link](notes.md) and <b>markup</b>.\n" },
        { path: "notes.md", body: "# Notes\n" },
      ],
    });

    const rendered = await h.openArtifact("/a/spec", assertion);
    expect(rendered.status).toBe(200);
    const html = await rendered.text();
    expect(html).toContain("<h1>Heading</h1>");
    expect(html).toContain('href="/a/spec/f/notes.md"');
    expect(html).toContain("&lt;b&gt;markup&lt;/b&gt;");
    expect(html).toContain("The spec");
    expect(html).toContain("what it does");
    expect(html).not.toContain("<script");
    const csp = rendered.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("img-src 'self'");
    expect(csp).not.toContain("sandbox");

    const raw = await h.openArtifact("/a/spec?view=raw", assertion);
    expect(await raw.text()).toContain("# Heading");

    const file = await h.openArtifact("/a/spec/f/notes.md", assertion);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    const fileCsp = file.headers.get("content-security-policy") ?? "";
    expect(fileCsp).toContain("sandbox allow-scripts allow-downloads");
    expect(fileCsp).toContain("default-src 'none'");
    expect(await file.text()).toBe("# Notes\n");
  });

  it("lists an audio artifact's tracks in publish order and answers a range request", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publishArtifact("episode-12", {
      type: "audio",
      title: "Episode 12",
      files: [
        { path: "track-01.mp3", body: "first-track-bytes" },
        { path: "track-02.mp3", body: "second-track-bytes" },
      ],
    });

    const player = await h.openArtifact("/a/episode-12", assertion);
    expect(player.status).toBe(200);
    const html = await player.text();
    expect(html.indexOf("track-01.mp3")).toBeLessThan(html.indexOf("track-02.mp3"));
    expect(html).toContain("2 tracks");

    const whole = await h.openArtifact("/a/episode-12/f/track-01.mp3", assertion);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("audio/mpeg");
    expect(whole.headers.get("accept-ranges")).toBe("bytes");

    const part = await h.openArtifact("/a/episode-12/f/track-01.mp3", assertion, {
      headers: { range: "bytes=0-4" },
    });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 0-4/17");
    expect(await part.text()).toBe("first");
  });

  it("answers the raw view for a document too long to render, and says why", async () => {
    const { h, alice, assertion } = await publisher();
    const long = `# Long\n\n${"x".repeat(2 * 1024 * 1024)}`;
    await alice.publishArtifact("long-doc", {
      type: "document",
      files: [{ path: "long.md", body: long }],
    });

    const bare = await h.openArtifact("/a/long-doc", assertion);
    expect(bare.status).toBe(302);
    expect(bare.headers.get("location")).toBe("/a/long-doc?view=raw");

    const raw = await h.openArtifact("/a/long-doc?view=raw", assertion);
    expect(raw.status).toBe(200);
    const html = await raw.text();
    expect(html).toContain("too long to render");
    expect(html).toContain("2.0 MB");
  });

  it("inlines the start of a long source and points at the file for the rest", async () => {
    const { h, alice, assertion } = await publisher();
    const source = `# Long\n\n${"x".repeat(RAW_INLINE_BYTES)}the-very-end`;
    await alice.publishArtifact("capped-doc", { type: "document", files: [{ path: "capped.md", body: source }] });

    const html = await (await h.openArtifact("/a/capped-doc?view=raw", assertion)).text();
    expect(html).toContain("This view shows the start of the file.");
    expect(html).toContain('href="/a/capped-doc/f/capped.md"');
    expect(html).not.toContain("the-very-end");

    const whole = await h.openArtifact("/a/capped-doc/f/capped.md", assertion);
    expect(whole.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await whole.text()).toBe(source);
  });

  it("says when a document holds no text, and keeps both views", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publishArtifact("empty-doc", { type: "document", files: [{ path: "empty.md", body: "" }] });
    const html = await (await h.openArtifact("/a/empty-doc", assertion)).text();
    expect(html).toContain("empty-doc holds no text.");
    expect(html).toContain("Republish it with recall publish --replace");
    expect(html).toContain("?view=raw");
    expect(html).toContain(">Rendered<");
  });

  it("marks a track whose file storage no longer holds", async () => {
    const { h, email, alice, assertion } = await publisher();
    await alice.publishArtifact("gone-episode", {
      type: "audio",
      files: [
        { path: "track-01.mp3", body: "first" },
        { path: "track-02.mp3", body: "second" },
      ],
    });
    await h.dropArtifactFile(await h.userIdFor(email), "gone-episode", 1, "track-02.mp3");

    const html = await (await h.openArtifact("/a/gone-episode", assertion)).text();
    expect(html).toContain("UNAVAILABLE");
    expect(html).toContain("track-02.mp3. Storage holds no file at this path");
    expect((await h.openArtifact("/a/gone-episode/f/track-02.mp3", assertion)).status).toBe(404);
  });

  it("carries one link to the dashboard on the 404 and none on the 401", async () => {
    const { h } = await publisher();
    const owner = `alice-${crypto.randomUUID()}@example.com`;
    await h.invite(owner);
    const missing = await h.openArtifact("/a/no-such-thing", await h.assertionFor(owner, ARTIFACT_AUDIENCE));
    expect(missing.status).toBe(404);
    const page = await missing.text();
    expect(page).toContain(`href="${ORIGIN}/"`);
    expect(page).toContain('target="_blank"');

    const signedOut = await h.openArtifact("/a/no-such-thing", null);
    expect(signedOut.status).toBe(401);
    const refused = await signedOut.text();
    expect(refused).not.toContain(`href="${ORIGIN}/"`);
    expect(refused).toContain("Reload this page");
  });

  it("serves the player's script under the base, in a position no file can reach", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publishArtifact("episode-13", {
      type: "audio",
      files: [{ path: "player.js.mp3", body: "bytes" }],
    });

    const script = await h.openArtifact("/a/episode-13/player.js", assertion);
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect((await h.openArtifact("/player.js", assertion)).status).toBe(404);
  });
});

describe("a write permission", () => {
  const twoUsers = async () => {
    const { h, alice, assertion } = await publisher();
    const bobEmail = `bob-${crypto.randomUUID()}@example.com`;
    await h.invite(bobEmail);
    const bob = h.clientWithToken(await h.login(bobEmail));
    return { h, alice, bob, assertion };
  };

  it("refuses another account's device token and names nothing stored", async () => {
    const { alice, bob } = await twoUsers();
    await alice.publishArtifact("owned-ledger", {
      read: "account",
      write: "owner",
      files: [{ path: "index.html", body: "<p>mine</p>" }],
    });
    const refused = await bob.publishArtifact("owned-ledger", {
      replace: true,
      files: [{ path: "index.html", body: "<p>theirs</p>" }],
    });
    expect(refused.status).toBe(403);
    const body: { error: string } = await refused.json();
    expect(body.error).toContain("owner");
    expect(body.error).not.toContain("site");
    expect((await bob.request("DELETE", "/v2/artifacts/owned-ledger")).status).toBe(403);
  });

  it("leaves another account its own first publish under an account-readable name", async () => {
    const { h, alice, bob, assertion } = await twoUsers();
    await alice.publishArtifact("notes", {
      read: "account",
      write: "owner",
      files: [{ path: "index.html", body: "<p>alice</p>" }],
    });
    const mine = await bob.publishArtifact("notes", { files: [{ path: "index.html", body: "<p>bob</p>" }] });
    expect(mine.status).toBe(200);
    expect(await (await h.openArtifact("/a/notes", assertion)).text()).toBe("<p>alice</p>");

    const bobEmail = (await bob.request("GET", "/v2/artifacts/notes")).json() as Promise<{ artifact: ArtifactView }>;
    expect((await bobEmail).artifact.bytes).toBe("<p>bob</p>".length);
  });

  it("answers an artifact shared with the caller the same way its files answer", async () => {
    const { alice, bob } = await twoUsers();
    await alice.publishArtifact("shared-spec", {
      read: "account",
      write: "owner",
      files: [{ path: "index.html", body: "<p>shared</p>" }],
    });
    const metadata = await bob.request("GET", "/v2/artifacts/shared-spec");
    const file = await bob.request("GET", "/v2/artifacts/shared-spec/files/index.html");
    expect([metadata.status, file.status]).toEqual([200, 200]);
    const { artifact }: { artifact: ArtifactView } = await metadata.json();
    expect(artifact.read).toBe("account");
  });

  it("says in the publish whether the name belongs to another account", async () => {
    const { alice, bob } = await twoUsers();
    await alice.publishArtifact("shared-board", {
      read: "account",
      write: "account",
      files: [{ path: "index.html", body: "<p>mine</p>" }],
    });
    const mine = await alice.publishArtifact("own-board", { files: [{ path: "index.html", body: "<p>mine</p>" }] });
    expect(await mine.json()).toMatchObject({ ownedByAnother: false });

    const theirs = await bob.publishArtifact("shared-board", {
      replace: true,
      read: "account",
      write: "account",
      files: [{ path: "index.html", body: "<p>theirs</p>" }],
    });
    expect(await theirs.json()).toMatchObject({ ownedByAnother: true });
  });

  it("lets another account replace an artifact written for the account", async () => {
    const { h, alice, bob, assertion } = await twoUsers();
    await alice.publishArtifact("shared-ledger", {
      read: "account",
      write: "account",
      files: [{ path: "index.html", body: "<p>mine</p>" }],
    });
    const replaced = await bob.publishArtifact("shared-ledger", {
      replace: true,
      read: "account",
      write: "account",
      files: [{ path: "index.html", body: "<p>theirs</p>" }],
    });
    expect(replaced.status).toBe(200);
    expect(await (await h.openArtifact("/a/shared-ledger", assertion)).text()).toBe("<p>theirs</p>");
  });
});

// Where the rows now are, and what the account store keeps of them. A name on the artifact
// hostname carries no user segment, so one row of `artifact_names` routes it to an account and
// that account's own object answers for what the name holds. Nothing reads another tenant's
// artifact rows, and the claim is what a second account-readable publish of one name is refused
// by.
describe("resolving a name across two tenants", () => {
  const twoAccounts = async () => {
    const { h, email, alice, assertion } = await publisher();
    const bobEmail = `bob-${crypto.randomUUID()}@example.com`;
    await h.invite(bobEmail);
    const bob = h.clientWithToken(await h.login(bobEmail));
    return {
      h,
      alice,
      bob,
      assertion,
      aliceId: await h.userIdFor(email),
      bobId: await h.userIdFor(bobEmail),
      bobAssertion: await h.assertionFor(bobEmail, ARTIFACT_AUDIENCE),
    };
  };

  const claims = (name: string): Promise<Array<{ user_id: string; read_perm: string }>> =>
    env.DB.prepare("SELECT user_id, read_perm FROM artifact_names WHERE name = ?")
      .bind(name)
      .all<{ user_id: string; read_perm: string }>()
      .then((read) => read.results);

  const heldBy = (userId: string, name: string): Promise<Array<{ name: string }>> =>
    tenantRows<{ name: string }>(userId, "SELECT name FROM artifacts WHERE user_id = ? AND name = ?", userId, name);

  it("routes an account-readable name through one claim and reads it out of the owner's object", async () => {
    const { h, alice, aliceId, bobId, bobAssertion } = await twoAccounts();
    await alice.publishArtifact("shared-plan", {
      read: "account",
      files: [{ path: "index.html", body: "<p>alice</p>" }],
    });

    expect(await claims("shared-plan")).toEqual([{ user_id: aliceId, read_perm: "account" }]);
    expect(await heldBy(aliceId, "shared-plan")).toEqual([{ name: "shared-plan" }]);
    expect(await heldBy(bobId, "shared-plan")).toEqual([]);

    const read = await h.openArtifact("/a/shared-plan", bobAssertion);
    expect(read.status).toBe(200);
    expect(await read.text()).toBe("<p>alice</p>");
  });

  it("answers another account's private artifact with the 404 an unpublished name answers", async () => {
    const { h, alice, aliceId, bobAssertion } = await twoAccounts();
    await alice.publishArtifact("private-plan", { files: [{ path: "index.html", body: "<p>alice</p>" }] });

    expect(await claims("private-plan")).toEqual([{ user_id: aliceId, read_perm: "private" }]);
    const refused = await h.openArtifact("/a/private-plan", bobAssertion);
    const missing = await h.openArtifact("/a/no-such-plan", bobAssertion);
    expect(refused.status).toBe(404);
    expect(await refused.text()).toBe(await missing.text());
    expect((await h.openArtifact("/a/private-plan/f/index.html", bobAssertion)).status).toBe(404);
  });

  it("refuses the second account-readable publish of one name and writes nothing for it", async () => {
    const { alice, bob, aliceId, bobId } = await twoAccounts();
    await alice.publishArtifact("one-address", {
      read: "account",
      files: [{ path: "index.html", body: "<p>alice</p>" }],
    });

    const refused = await bob.publishArtifact("one-address", {
      read: "account",
      files: [{ path: "index.html", body: "<p>bob</p>" }],
    });
    expect(refused.status).toBe(409);
    const body: { error: string } = await refused.json();
    expect(body.error).toContain("another account publishes one-address");
    expect(body.error).toContain("one address per name");

    expect(await claims("one-address")).toEqual([{ user_id: aliceId, read_perm: "account" }]);
    expect(await heldBy(bobId, "one-address")).toEqual([]);
  });

  it("hands the name back when its owner unpublishes it, and refuses nobody after that", async () => {
    const { alice, bob, bobId } = await twoAccounts();
    await alice.publishArtifact("handed-back", {
      read: "account",
      files: [{ path: "index.html", body: "<p>alice</p>" }],
    });
    expect((await alice.request("DELETE", "/v2/artifacts/handed-back")).status).toBe(204);
    expect(await claims("handed-back")).toEqual([]);

    const theirs = await bob.publishArtifact("handed-back", {
      read: "account",
      files: [{ path: "index.html", body: "<p>bob</p>" }],
    });
    expect(theirs.status).toBe(200);
    expect(await claims("handed-back")).toEqual([{ user_id: bobId, read_perm: "account" }]);
  });

  it("lets a name another account holds privately be claimed for the whole account to read", async () => {
    const { h, alice, bob, bobId, assertion, bobAssertion } = await twoAccounts();
    await alice.publishArtifact("ledger", { files: [{ path: "index.html", body: "<p>alice</p>" }] });
    const theirs = await bob.publishArtifact("ledger", {
      read: "account",
      files: [{ path: "index.html", body: "<p>bob</p>" }],
    });
    expect(theirs.status).toBe(200);
    expect(await claims("ledger")).toEqual([{ user_id: bobId, read_perm: "account" }]);

    // Each account still reads its own under that name, and the claim is what every other reader
    // of the hostname resolves to.
    expect(await (await h.openArtifact("/a/ledger", assertion)).text()).toBe("<p>alice</p>");
    expect(await (await h.openArtifact("/a/ledger", bobAssertion)).text()).toBe("<p>bob</p>");
  });

  it("opens a share link against the owner's object and never another account's name", async () => {
    const { h, alice, bob, bobId } = await twoAccounts();
    await alice.publishArtifact("report", {
      type: "document",
      files: [{ path: "notes.md", body: "# alice\n" }],
    });
    await bob.publishArtifact("report", { type: "document", files: [{ path: "notes.md", body: "# bob\n" }] });
    expect(await heldBy(bobId, "report")).toEqual([{ name: "report" }]);

    const made = await alice.request("POST", "/v2/artifacts/report/shares", { mode: "link" });
    expect(made.status).toBe(200);
    const { address }: { address: string } = await made.json();
    const page = await h.sendToSharePrefix(new URL(address).pathname, null);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("alice");
    expect(html).not.toContain("bob");
  });
});

describe("the main hostname", () => {
  it("never serves a published artifact at its own root", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publish("burn-up", PAGE);

    const response = await h.send("/burn-up", { headers: { "cf-access-jwt-assertion": assertion } });
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain("Burn-up");

    const file = await alice.request("GET", "/v2/artifacts/burn-up/files/index.html");
    expect(await file.text()).toBe(PAGE);
    expect(file.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });
});

describe("adopting what was published before a row carried a type", () => {
  it("reads at its old address, then lists once the operator adopts it", async () => {
    const { h, email, alice, assertion } = await publisher();
    await h.writeLegacyArtifact(await h.userIdFor(email), "old-page", "<p>from before</p>");

    const served = await h.openArtifact("/a/old-page", assertion);
    expect(served.status).toBe(200);
    expect(await served.text()).toBe("<p>from before</p>");
    expect((await listed(alice)).artifacts).toHaveLength(0);

    const adopted = await alice.request("POST", "/v2/artifacts/adopt");
    expect(adopted.status).toBe(200);
    expect(await adopted.json()).toEqual({ adopted: 1 });

    const page = await listed(alice);
    expect(page.artifacts.map((one) => one.name)).toEqual(["old-page"]);
    expect(page.artifacts[0]?.type).toBe("site");
    const adoptedPage = await h.sendToArtifactHost("/a/old-page", assertion);
    expect(adoptedPage.status).toBe(200);
    expect(adoptedPage.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await adoptedPage.text()).toBe("<p>from before</p>");

    const again = await alice.request("POST", "/v2/artifacts/adopt");
    expect(await again.json()).toEqual({ adopted: 0 });
  });
});

describe("a site of several files", () => {
  const SITE = [
    {
      path: "index.html",
      body: '<link rel="stylesheet" href="css/site.css"><script type="module" src="js/app.mjs"></script><img src="img/Photo One.jpg"><a href="about/">about</a>',
    },
    { path: "css/site.css", body: "@font-face{font-family:x;src:url(../fonts/inter.woff2)}" },
    { path: "js/app.mjs", body: "export const ready = true;" },
    { path: "fonts/inter.woff2", body: new Uint8Array([119, 79, 70, 50]) },
    { path: "img/Photo One.jpg", body: new Uint8Array([255, 216, 255]) },
    { path: "about/index.html", body: "<p>about</p>" },
  ];

  const viewBase = async (h: Awaited<ReturnType<typeof harness>>, path: string, assertion: string) => {
    const redirect = await h.sendToArtifactHost(path, assertion);
    expect(redirect.status).toBe(302);
    const location = redirect.headers.get("location") ?? "";
    return location.slice(0, location.lastIndexOf("/") + 1);
  };

  it("serves the stylesheet, module script, font and images from their own paths", async () => {
    const { h, alice, assertion } = await publisher();
    expect((await alice.publishArtifact("mockup", { files: SITE })).status).toBe(200);
    const base = await viewBase(h, "/a/mockup", assertion);
    const served = async (path: string) => {
      const response = await h.sendToArtifactHost(`${base}${path}`, null);
      return [path, response.status, response.headers.get("content-type")];
    };
    expect(await served("css/site.css")).toEqual(["css/site.css", 200, "text/css; charset=utf-8"]);
    expect(await served("js/app.mjs")).toEqual(["js/app.mjs", 200, "text/javascript; charset=utf-8"]);
    expect(await served("fonts/inter.woff2")).toEqual(["fonts/inter.woff2", 200, "font/woff2"]);
    expect(await served("img/Photo%20One.jpg")).toEqual(["img/Photo%20One.jpg", 200, "image/jpeg"]);
    const about = await h.sendToArtifactHost(`${base}about/`, null);
    expect(await about.text()).toBe("<p>about</p>");
    const file = await h.sendToArtifactHost("/a/mockup/f/css/site.css", assertion);
    expect(file.status).toBe(302);
    expect(file.headers.get("location")).toMatch(/^\/view\/[^/]+\/css\/site\.css$/);
  });

  it("matches a path exactly, keeps its case and serves a declared content type", async () => {
    const { h, alice, assertion } = await publisher();
    const path = "Deck/Q3 Review/Slides/Assets/Chart Final.svg";
    const published = await alice.publishArtifact("deck-files", {
      files: [
        { path: "index.html", body: "<p>deck</p>" },
        { path, body: "<svg/>" },
        { path: "data/series", body: "1,2,3", contentType: "text/csv" },
      ],
    });
    expect(published.status).toBe(200);
    const encoded = path.split("/").map(encodeURIComponent).join("/");
    const read = await alice.request("GET", `/v2/artifacts/deck-files/files/${encoded}`);
    expect([read.status, await read.text()]).toEqual([200, "<svg/>"]);
    const lower = await alice.request("GET", `/v2/artifacts/deck-files/files/${encoded.toLowerCase()}`);
    expect(lower.status).toBe(404);
    const base = await viewBase(h, "/a/deck-files", assertion);
    expect((await h.sendToArtifactHost(`${base}data/series`, null)).headers.get("content-type")).toBe("text/csv");
  });

  it("refuses a path with an empty, a dot or a dot-dot segment, a leading slash or a control character", async () => {
    const { alice } = await publisher();
    for (const path of ["/index.html", "a//b.css", "./a.css", "a/../b.css", "a\u0007.css", `${"x".repeat(509)}.css`]) {
      const refused = await alice.publishArtifact("bad-path", {
        files: [
          { path: "index.html", body: "<p>x</p>" },
          { path, body: "p{}" },
        ],
      });
      expect([path, refused.status]).toEqual([path, 400]);
    }
  });

  it("refuses a forged, a mispurposed and an expired view token", async () => {
    const { h, alice, assertion } = await publisher();
    expect((await alice.publishArtifact("mockup", { files: SITE })).status).toBe(200);
    const base = await viewBase(h, "/a/mockup", assertion);
    const token = base.split("/")[2] ?? "";
    const [payload] = token.split(".");
    expect((await h.sendToArtifactHost(`/view/${payload}.AAAA/index.html`, null)).status).toBe(404);
    const upload = await signUploadToken(SITE_KEY, {
      userId: "x",
      clientId: "x",
      signInId: "x",
      name: "mockup",
      sessionId: null,
      expiresAt: h.now() + 60_000,
    });
    expect((await h.sendToArtifactHost(`/view/${upload}/index.html`, null)).status).toBe(404);
    h.advance(12 * 3_600_000);
    expect((await h.sendToArtifactHost(`${base}index.html`, null)).status).toBe(404);
  });

  it("keeps serving the pinned revision across a replace and stops after an unpublish", async () => {
    const { h, alice, assertion } = await publisher();
    expect((await alice.publishArtifact("mockup", { files: SITE })).status).toBe(200);
    const base = await viewBase(h, "/a/mockup", assertion);
    const replaced = await alice.publishArtifact("mockup", {
      replace: true,
      files: [{ path: "index.html", body: "<p>second</p>" }],
    });
    expect(replaced.status).toBe(200);
    expect(await (await h.sendToArtifactHost(`${base}css/site.css`, null)).text()).toContain("@font-face");
    expect((await alice.request("DELETE", "/v2/artifacts/mockup")).status).toBe(204);
    expect((await h.sendToArtifactHost(`${base}css/site.css`, null)).status).toBe(404);
  });

  it("stops serving a link share's view address on the next file after a revoke", async () => {
    const { h, alice } = await publisher();
    expect((await alice.publishArtifact("mockup", { files: SITE })).status).toBe(200);
    const made: { address: string } = await (
      await alice.request("POST", "/v2/artifacts/mockup/shares", { mode: "link" })
    ).json();
    const shared = new URL(made.address);
    const redirect = await h.sendToSharePrefix(shared.pathname, null);
    expect(redirect.status).toBe(302);
    const location = redirect.headers.get("location") ?? "";
    const base = location.slice(0, location.lastIndexOf("/") + 1);
    expect((await h.sendToArtifactHost(`${base}css/site.css`, null)).status).toBe(200);
    expect((await alice.request("DELETE", "/v2/artifacts/mockup/shares?link")).status).toBe(200);
    expect((await h.sendToArtifactHost(`${base}js/app.mjs`, null)).status).toBe(404);
  });

  it("lists every file of an artifact on its files view", async () => {
    const { h, alice, assertion } = await publisher();
    expect((await alice.publishArtifact("mockup", { files: SITE })).status).toBe(200);
    const page = await h.sendToArtifactHost("/a/mockup?view=files", assertion);
    expect(page.status).toBe(200);
    const html = await page.text();
    for (const file of SITE) expect(html).toContain(`>${file.path}</a>`);
    expect(html).toContain('href="/a/mockup/f/img/Photo%20One.jpg"');
  });

  it("keeps every version readable past ten", async () => {
    const { alice } = await publisher();
    for (let round = 1; round <= 12; round += 1) {
      const published = await alice.publishArtifact("history", {
        replace: round > 1,
        files: [{ path: "index.html", body: `<p>${round}</p>` }],
      });
      expect(published.status).toBe(200);
    }
    const listed: { versions: Array<{ artifactVersion: number }> } = await (
      await alice.request("GET", "/v2/artifacts/history/versions")
    ).json();
    expect(listed.versions).toHaveLength(12);
    const first = await alice.request("GET", "/v2/artifacts/history/files/index.html?artifactVersion=1");
    expect(await first.text()).toBe("<p>1</p>");
  });

  it("publishes one file of the whole 64 MB an artifact holds", async () => {
    const { alice } = await publisher();
    const big = new Uint8Array(MAX_ARTIFACT_BYTES);
    const published = await alice.publishArtifact("big", {
      files: [{ path: "index.html", body: big }],
    });
    expect(published.status).toBe(200);
  });

  it("stops serving an account reader's view address once the reader's account is removed", async () => {
    const { h, email, alice, assertion } = await publisher();
    expect((await alice.publishArtifact("mockup", { files: SITE })).status).toBe(200);
    const base = await viewBase(h, "/a/mockup", assertion);
    expect((await h.sendToArtifactHost(`${base}css/site.css`, null)).status).toBe(200);
    await env.DB.prepare("DELETE FROM principals WHERE email = ?").bind(email).run();
    expect((await h.sendToArtifactHost(`${base}css/site.css`, null)).status).toBe(404);
  });

  it("serves the account-readable site a reader opened when an invite names another artifact of that name", async () => {
    const h = await harness();
    const sign = async (label: string) => {
      const email = await h.invite(`${label}-${crypto.randomUUID()}@example.com`);
      return { email, client: h.clientWithToken(await h.login(email)) };
    };
    const name = `plan-${crypto.randomUUID().slice(0, 8)}`;
    const alice = await sign("alice");
    const carol = await sign("carol");
    const bob = await sign("bob");
    expect((await alice.client.publishArtifact(name, { read: "account", files: SITE })).status).toBe(200);
    await carol.client.publishArtifact(name, { type: "document", files: [{ path: "plan.md", body: "# carol" }] });
    const invited = await carol.client.request("POST", `/v2/artifacts/${name}/shares`, {
      mode: "invite",
      address: bob.email,
    });
    expect(invited.status).toBe(200);
    const opened = await h.openArtifact(
      `/a/${name}/f/css/site.css`,
      await h.assertionFor(bob.email, ARTIFACT_AUDIENCE),
    );
    expect([opened.status, await opened.text()]).toEqual([200, SITE[1]?.body]);
  });

  it("stops serving an account page's view address once the site goes private, invite or not", async () => {
    const h = await harness();
    const sign = async (label: string) => {
      const email = await h.invite(`${label}-${crypto.randomUUID()}@example.com`);
      return { email, client: h.clientWithToken(await h.login(email)) };
    };
    const name = `closing-${crypto.randomUUID().slice(0, 8)}`;
    const alice = await sign("alice");
    const bob = await sign("bob");
    expect((await alice.client.publishArtifact(name, { read: "account", files: SITE })).status).toBe(200);
    const invited = await alice.client.request("POST", `/v2/artifacts/${name}/shares`, {
      mode: "invite",
      address: bob.email,
    });
    expect(invited.status).toBe(200);
    const base = await viewBase(h, `/a/${name}`, await h.assertionFor(bob.email, ARTIFACT_AUDIENCE));
    expect((await h.sendToArtifactHost(`${base}css/site.css`, null)).status).toBe(200);
    const closed = await alice.client.publishArtifact(name, { replace: true, read: "private", files: SITE });
    expect(closed.status).toBe(200);
    expect((await h.sendToArtifactHost(`${base}css/site.css`, null)).status).toBe(404);
  });

  it("takes a manifest of 200 files with long paths", async () => {
    const { alice } = await publisher();
    const files = [
      { path: "index.html", body: "<p>x</p>" },
      ...Array.from({ length: 199 }, (_, at) => ({ path: `img/${"p".repeat(400)}-${at}.jpg`, body: "x" })),
    ];
    expect((await alice.publishArtifact("long-paths", { files })).status).toBe(200);
  });

  it("deletes the keys of an unpublish in batches of 1,000", async () => {
    const deleted = vi.spyOn(env.ARTIFACTS, "delete");
    await deleteKeys(
      env.ARTIFACTS,
      Array.from({ length: 2_000 }, (_, at) => `batch-test/${at}`),
    );
    expect(deleted).toHaveBeenCalledTimes(2);
    deleted.mockRestore();
  });
});

describe("the markdown editor", () => {
  it("opens for an account that can write a document it does not own", async () => {
    const h = await harness();
    const ownerEmail = await h.invite(`owner-${crypto.randomUUID()}@example.com`);
    const owner = h.clientWithToken(await h.login(ownerEmail));
    const writerEmail = await h.invite(`writer-${crypto.randomUUID()}@example.com`);
    const published = await owner.publishArtifact("team-notes", {
      type: "document",
      read: "account",
      write: "account",
      files: [{ path: "notes.md", body: "# notes" }],
    });
    expect(published.status).toBe(200);
    const editor = await h.sendToArtifactHost(
      "/a/team-notes?view=edit",
      await h.assertionFor(writerEmail, ARTIFACT_AUDIENCE),
    );
    expect(editor.status).toBe(200);
    expect(editor.headers.get("content-security-policy")).toContain("easymde");
  });
});

describe("a podcast", () => {
  const episode = (path: string, body: string | Uint8Array = `${path}-bytes`) => ({ path, body });

  const errorOf = async (response: Response): Promise<string> => ((await response.json()) as { error: string }).error;

  it("appends episodes after the ones it holds, in one new version", async () => {
    const { h, alice, assertion } = await publisher();
    const created = await alice.publishArtifact("show", {
      type: "podcast",
      files: [episode("01.mp3"), episode("02.mp3")],
    });
    expect(created.status).toBe(200);
    const appended = await alice.publishArtifact("show", {
      type: "podcast",
      append: true,
      files: [episode("03.mp3"), episode("04.mp3")],
    });
    expect(appended.status).toBe(200);
    const { artifact }: { artifact: ArtifactView } = await appended.json();
    expect(artifact).toMatchObject({ type: "podcast", fileCount: 4, artifactVersion: 2 });
    const html = await (await h.openArtifact("/a/show", assertion)).text();
    const order = ["01.mp3", "02.mp3", "03.mp3", "04.mp3"].map((path) => html.indexOf(`<span class="nm">${path}`));
    expect(order.every((at, index) => at > 0 && (index === 0 || at > (order[index - 1] ?? 0)))).toBe(true);
    expect(await (await h.openArtifact("/a/show/f/01.mp3", assertion)).text()).toBe("01.mp3-bytes");
    expect(await (await h.openArtifact("/a/show/f/04.mp3", assertion)).text()).toBe("04.mp3-bytes");
  });

  it("names a downloaded episode in the header with every reserved character escaped", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publishArtifact("show", { type: "podcast", files: [episode("it's (1)*.mp3")] });
    const saved = await h.openArtifact("/a/show/f/it's%20(1)*.mp3?download=1", assertion);
    expect(saved.status).toBe(200);
    expect(saved.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''it%27s%20%281%29%2A.mp3");
  });

  it("refuses each append it cannot take with its own status", async () => {
    const { alice } = await publisher();
    await alice.publishArtifact("show", { type: "podcast", files: [episode("01.mp3")] });
    await alice.publishArtifact("album", { type: "audio", files: [episode("01.mp3")] });
    const append = { type: "podcast", append: true, files: [episode("02.mp3")] };
    const missing = await alice.publishArtifact("nothing", append);
    expect(missing.status).toBe(404);
    const album = await alice.publishArtifact("album", append);
    expect(album.status).toBe(409);
    expect(await errorOf(album)).toBe("append adds episodes to a podcast only, and album holds the type audio");
    const taken = await alice.publishArtifact("show", { ...append, files: [episode("01.mp3")] });
    expect(taken.status).toBe(409);
    expect(await errorOf(taken)).toBe("show already holds an episode at 01.mp3; send it under a new path");
    const document = await alice.publishArtifact("show", { ...append, type: "document" });
    expect(document.status).toBe(409);
    expect(await errorOf(document)).toBe("append adds episodes to a podcast only, and this manifest names a document");
    expect((await alice.publishArtifact("show", { ...append, replace: true })).status).toBe(400);
    expect((await alice.publishArtifact("show", { ...append, type: "document", replace: true })).status).toBe(400);
    expect((await alice.publishArtifact("show", { ...append, kept: ["01.mp3"] })).status).toBe(400);
    const listing = await listed(alice);
    expect(listing.artifacts.find((one) => one.name === "show")).toMatchObject({ fileCount: 1, artifactVersion: 1 });
  });

  it("refuses the losing one of two racing appends, which lands when sent again", async () => {
    const { h, alice, assertion } = await publisher();
    await alice.publishArtifact("show", { type: "podcast", files: [episode("01.mp3")] });
    const second = { type: "podcast", append: true, files: [episode("02.mp3")] };
    const third = { type: "podcast", append: true, files: [episode("03.mp3")] };
    const [left, right] = await Promise.all([
      alice.publishArtifact("show", second),
      alice.publishArtifact("show", third),
    ]);
    expect([left.status, right.status].sort()).toEqual([200, 409]);
    const lost = left.status === 409 ? left : right;
    expect(await errorOf(lost)).toBe(
      "show was written by another request while this one was publishing; send the request again",
    );
    const again = await alice.publishArtifact("show", left.status === 409 ? second : third);
    expect(again.status).toBe(200);
    const { artifact }: { artifact: ArtifactView } = await again.json();
    expect(artifact.fileCount).toBe(3);
    const html = await (await h.openArtifact("/a/show", assertion)).text();
    expect(html.indexOf('<span class="nm">01.mp3')).toBeLessThan(html.indexOf('<span class="nm">02.mp3'));
    expect(html.indexOf('<span class="nm">01.mp3')).toBeLessThan(html.indexOf('<span class="nm">03.mp3'));
  });

  it("commits past the 64 MB artifact total and refuses an episode over 32 MB", async () => {
    const { alice } = await publisher();
    const half = new Uint8Array(MAX_EPISODE_BYTES);
    const full = await alice.publishArtifact("show", {
      type: "podcast",
      files: [episode("01.mp3", half), episode("02.mp3", half)],
    });
    expect(full.status).toBe(200);
    const past = await alice.publishArtifact("show", { type: "podcast", append: true, files: [episode("03.mp3")] });
    expect(past.status).toBe(200);
    const { artifact }: { artifact: ArtifactView } = await past.json();
    expect(artifact.bytes).toBeGreaterThan(MAX_ARTIFACT_BYTES);
    const over = await alice.publishArtifact("show", {
      type: "podcast",
      append: true,
      files: [episode("04.mp3", new Uint8Array(MAX_EPISODE_BYTES + 1))],
    });
    expect(over.status).toBe(413);
    expect(await errorOf(over)).toBe(`a podcast episode holds at most ${MAX_EPISODE_BYTES} bytes`);
  }, 30_000);

  it("refuses the 201st episode, whether one append or many bring it", async () => {
    const { alice } = await publisher();
    const files = Array.from({ length: 200 }, (_, at) => episode(`${String(at).padStart(3, "0")}.mp3`, "x"));
    expect((await alice.publishArtifact("show", { type: "podcast", files })).status).toBe(200);
    const full = await alice.publishArtifact("show", { type: "podcast", append: true, files: [episode("200.mp3")] });
    expect(full.status).toBe(413);
    expect((await alice.publishArtifact("small", { type: "podcast", files: [episode("01.mp3")] })).status).toBe(200);
    const flood = Array.from({ length: 201 }, (_, at) => episode(`new-${at}.mp3`, "x"));
    const past = await alice.publishArtifact("small", { type: "podcast", append: true, files: flood });
    expect(past.status).toBe(413);
  });

  it("keeps the 64 MB total on an audio artifact", async () => {
    const { alice } = await publisher();
    const half = new Uint8Array(MAX_EPISODE_BYTES);
    const refused = await alice.publishArtifact("album", {
      type: "audio",
      files: [episode("01.mp3", half), episode("02.mp3", half), episode("03.mp3", "x")],
    });
    expect(refused.status).toBe(413);
  }, 30_000);
});

describe("a site's form origins", () => {
  const manifest = (fields: Record<string, unknown>) => ({
    type: "site",
    title: "Form",
    description: "",
    read: "private",
    write: "owner",
    files: [{ path: "index.html", bytes: 1 }],
    ...fields,
  });
  const ORIGINS_MESSAGE =
    "formOrigins lists at most 10 https origins such as https://github.com: scheme, lower-case host and optional port, nothing after it";

  it("reads an absent list as empty and keeps a listed one in order", () => {
    expect(parseManifest(manifest({}), false)).toMatchObject({ ok: true, value: { formOrigins: [] } });
    const listed = ["https://github.com", "https://ghe.example.com:8443"];
    expect(parseManifest(manifest({ formOrigins: listed }), false)).toMatchObject({
      ok: true,
      value: { formOrigins: listed },
    });
  });

  it("refuses anything but a scheme, a lower-case host and a port", () => {
    for (const formOrigins of [
      "https://github.com",
      ["http://github.com"],
      ["https://github.com/"],
      ["https://github.com/login"],
      ["https://GitHub.com"],
      ["https://localhost"],
      ["https://*.github.com"],
      ["https://user@github.com"],
      ["https://github.com:443"],
      ["https://github.com:70000"],
      ["https://github.com?x=1"],
      ["https://127.0.0.1"],
      ["https://10.0.0.1:8443"],
      ["https://github.com:08443"],
      [7],
      Array.from({ length: 11 }, (_none, at) => `https://host${at}.example.com`),
    ]) {
      expect(parseManifest(manifest({ formOrigins }), false)).toEqual({ ok: false, error: ORIGINS_MESSAGE });
    }
  });

  it("refuses a repeat and a non-empty list on any type but a site", () => {
    expect(parseManifest(manifest({ formOrigins: ["https://github.com", "https://github.com"] }), false)).toEqual({
      ok: false,
      error: "formOrigins must name each origin once",
    });
    const notes = { type: "document", files: [{ path: "notes.md", bytes: 1 }] };
    expect(parseManifest(manifest({ ...notes, formOrigins: ["https://github.com"] }), false)).toEqual({
      ok: false,
      error: "formOrigins applies to a site, and this manifest names a document",
    });
    expect(parseManifest(manifest({ ...notes, formOrigins: [] }), false)).toMatchObject({ ok: true });
  });

  it("serves the locked policy byte for byte to a site that names none", () => {
    const base = "https://a.example/view/t/";
    expect(viewCsp(base, [])).toBe(
      "sandbox allow-scripts allow-downloads; default-src 'none'; script-src 'unsafe-inline' https://a.example/view/t/; " +
        "style-src 'unsafe-inline' https://a.example/view/t/; img-src data: blob: https://a.example/view/t/; " +
        "font-src data: https://a.example/view/t/; media-src data: https://a.example/view/t/; " +
        "connect-src https://a.example/view/t/; frame-src https://a.example/view/t/; form-action 'none'; " +
        "frame-ancestors https://a.example/view/t/; base-uri 'none'",
    );
    expect(viewCsp(base, ["https://github.com", "https://forms.example.org:8443"])).toBe(
      "sandbox allow-scripts allow-downloads allow-forms; default-src 'none'; script-src 'unsafe-inline' https://a.example/view/t/; " +
        "style-src 'unsafe-inline' https://a.example/view/t/; img-src data: blob: https://a.example/view/t/; " +
        "font-src data: https://a.example/view/t/; media-src data: https://a.example/view/t/; " +
        "connect-src https://a.example/view/t/; frame-src https://a.example/view/t/; " +
        "form-action https://github.com https://forms.example.org:8443; frame-ancestors https://a.example/view/t/; base-uri 'none'",
    );
  });

  it("lets a published site post forms to its origins until a publish leaves them out", async () => {
    const { h, alice, assertion } = await publisher();
    const servedPolicy = async (): Promise<{ policy: string; base: string; cache: string }> => {
      const redirect = await h.sendToArtifactHost("/a/signup", assertion);
      const location = redirect.headers.get("location") ?? "";
      const served = await h.sendToArtifactHost(location, null);
      expect(served.status).toBe(200);
      return {
        policy: served.headers.get("content-security-policy") ?? "",
        cache: served.headers.get("cache-control") ?? "",
        base: `https://${ARTIFACT_HOSTNAME}${location.slice(0, -"index.html".length)}`,
      };
    };

    const opened = await alice.publishArtifact("signup", { formOrigins: ["https://github.com"] });
    expect(opened.status).toBe(200);
    const openedView: { artifact: ArtifactView } = await opened.json();
    expect(openedView.artifact.formOrigins).toEqual(["https://github.com"]);
    const open = await servedPolicy();
    expect(open.policy).toBe(viewCsp(open.base, ["https://github.com"]));
    expect(open.policy).toContain("sandbox allow-scripts allow-downloads allow-forms;");
    expect(open.policy).toContain(`; form-action https://github.com; frame-ancestors ${open.base}; base-uri 'none'`);
    expect(open.cache).toBe("private, no-store");

    const closed = await alice.publishArtifact("signup", { replace: true });
    expect(closed.status).toBe(200);
    const closedView: { artifact: ArtifactView } = await closed.json();
    expect(closedView.artifact.formOrigins).toEqual([]);
    const locked = await servedPolicy();
    expect(locked.policy).toBe(viewCsp(locked.base, []));
    expect(locked.policy).toContain("form-action 'none'");
    expect(locked.policy).not.toContain("allow-forms");
    expect(locked.cache).toBe("private, max-age=43200, immutable");
  });

  it("keeps a replaced document's files on the locked policy after an opted-in site replaces it", async () => {
    const { h, alice } = await publisher();
    const published = await alice.publishArtifact("mixed", {
      type: "document",
      files: [
        { path: "notes.md", body: "# n" },
        { path: "page.html", body: "<form action=https://github.com></form>" },
      ],
    });
    expect(published.status).toBe(200);
    const replaced = await alice.publishArtifact("mixed", { replace: true, formOrigins: ["https://github.com"] });
    expect(replaced.status).toBe(200);
    const listing = await alice.request("GET", "/v2/artifacts/mixed/versions");
    const { versions }: { versions: { artifactVersion: number; files: { path: string; url: string }[] }[] } =
      await listing.json();
    const kept = versions
      .find((version) => version.artifactVersion === 1)
      ?.files.find((file) => file.path === "page.html");
    if (kept === undefined) throw new Error("version 1 lists no page.html");
    const served = await h.sendToArtifactHost(new URL(kept.url).pathname, null);
    expect(served.status).toBe(200);
    const location = new URL(kept.url).pathname;
    const base = `https://${ARTIFACT_HOSTNAME}${location.slice(0, -"page.html".length)}`;
    expect(served.headers.get("content-security-policy")).toBe(viewCsp(base, []));
    expect(served.headers.get("cache-control")).toBe("private, max-age=43200, immutable");
  });

  it("clears the list when a revert restores a document", async () => {
    const { alice } = await publisher();
    await alice.publishArtifact("mixed", { type: "document", files: [{ path: "notes.md", body: "# n" }] });
    await alice.publishArtifact("mixed", { replace: true, formOrigins: ["https://github.com"] });
    expect((await alice.request("POST", "/v2/artifacts/mixed/versions/1/revert")).status).toBe(200);
    const read: { artifact: ArtifactView } = await (await alice.request("GET", "/v2/artifacts/mixed")).json();
    expect(read.artifact).toMatchObject({ type: "document", formOrigins: [] });
  });

  it("refuses a document that names origins and publishes one that names none", async () => {
    const { alice } = await publisher();
    const notes = { type: "document", files: [{ path: "notes.md", body: "# n" }] };
    const refused = await alice.publishArtifact("notes", { ...notes, formOrigins: ["https://github.com"] });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("formOrigins applies to a site, and this manifest names a document");
    expect((await alice.publishArtifact("notes", { ...notes, formOrigins: [] })).status).toBe(200);
  });

  it("answers 400 with the origin rule for a bad list", async () => {
    const { alice } = await publisher();
    const refused = await alice.publishArtifact("signup", { formOrigins: ["https://github.com:443"] });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain(ORIGINS_MESSAGE);
  });
});
