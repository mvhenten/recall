// An S3 client for the transcripts bucket, for the scripts that maintain it by hand. The
// Cloudflare REST API allows 1,200 calls in five minutes, too few for a bucket of a quarter of a
// million objects, so these scripts speak S3 to R2 with keys derived from an API token: the token
// id is the access key id and the SHA-256 of the token is the secret. The token is decrypted here
// and never reaches argv or stdout.

import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

export const BUCKET = "recall-transcripts";
const API = "https://api.cloudflare.com/client/v4";

const die = (message) => {
  console.error(message);
  process.exit(1);
};

const accountId = process.env.RECALL_ACCOUNT_ID ?? die("set RECALL_ACCOUNT_ID to the Cloudflare account id");

const apiToken = () => {
  const sealed = process.env.RECALL_TOKEN_AGE ?? join(homedir(), "development/dotfiles/secrets/account-bootstrap.age");
  const identity = process.env.RECALL_AGE_IDENTITY ?? join(homedir(), ".config/dotfiles-key/identity");
  const age = process.env.RECALL_AGE ?? join(homedir(), ".local/bin/age");
  const line = execFileSync(age, ["-d", "-i", identity, sealed], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  return line.slice(line.indexOf("=") + 1).trim();
};

const tokenId = async (token) => {
  for (const path of [`/accounts/${accountId}/tokens/verify`, "/user/tokens/verify"]) {
    const response = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } });
    if (response.ok) return (await response.json()).result.id;
  }
  return die("the Cloudflare API token did not verify as an account or a user token");
};

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
const encodeSegment = (segment) =>
  encodeURIComponent(segment).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (text) => text.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => entities[name]);
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map((m) => m[1]);

export const r2 = async () => {
  const token = apiToken();
  const keyId = await tokenId(token);
  const secret = sha256(token);
  const host = `${accountId}.r2.cloudflarestorage.com`;

  const request = async (method, key, { query = {}, body = new Uint8Array(0), headers = {} } = {}) => {
    const path = `/${BUCKET}${key === null ? "" : `/${key.split("/").map(encodeSegment).join("/")}`}`;
    const queryString = Object.keys(query)
      .sort()
      .map((name) => `${encodeSegment(name)}=${encodeSegment(query[name])}`)
      .join("&");
    const stamp = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
    const day = stamp.slice(0, 8);
    const signed = {
      ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), String(value)])),
      host,
      "x-amz-content-sha256": sha256(body),
      "x-amz-date": stamp,
    };
    const names = Object.keys(signed).sort();
    const canonical = [
      method,
      path,
      queryString,
      ...names.map((name) => `${name}:${signed[name].trim()}`),
      "",
      names.join(";"),
      signed["x-amz-content-sha256"],
    ].join("\n");
    const scope = `${day}/auto/s3/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonical)].join("\n");
    const signingKey = ["auto", "s3", "aws4_request"].reduce(
      (derived, part) => hmac(derived, part),
      hmac(`AWS4${secret}`, day),
    );
    const signature = createHmac("sha256", signingKey).update(toSign).digest("hex");
    const { host: _, ...sent } = signed;
    const response = await fetch(`https://${host}${path}${queryString === "" ? "" : `?${queryString}`}`, {
      method,
      headers: {
        ...sent,
        authorization: `AWS4-HMAC-SHA256 Credential=${keyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
      },
      body: method === "GET" || method === "HEAD" ? undefined : body,
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new Error(`${method} ${path} returned ${response.status}: ${await response.text()}`);
    return response;
  };

  return {
    // Every object under a prefix with its custom metadata, which only the REST listing carries.
    // A page holds 1,000 objects, so a walk of the bucket stays inside the REST rate limit.
    async *listWithMetadata(prefix) {
      let cursor;
      do {
        const query = new URLSearchParams({ prefix, per_page: "1000" });
        if (cursor !== undefined) query.set("cursor", cursor);
        const response = await fetch(`${API}/accounts/${accountId}/r2/buckets/${BUCKET}/objects?${query}`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(120_000),
        });
        if (!response.ok) throw new Error(`listing ${prefix} returned ${response.status}: ${await response.text()}`);
        const { result, result_info: info } = await response.json();
        yield result.map((object) => ({ key: object.key, size: object.size, metadata: object.custom_metadata ?? {} }));
        cursor = info?.is_truncated ? info.cursor : undefined;
      } while (cursor !== undefined);
    },

    // Every object under a prefix as its key and size, a page of up to 1,000 at a time.
    async *list(prefix) {
      let continuation;
      do {
        const query = { "list-type": "2", prefix, "max-keys": "1000" };
        if (continuation !== undefined) query["continuation-token"] = continuation;
        const xml = await (await request("GET", null, { query })).text();
        yield tags(xml, "Contents").map((entry) => ({
          key: unescapeXml(tags(entry, "Key")[0]),
          size: Number(tags(entry, "Size")[0]),
        }));
        continuation =
          tags(xml, "IsTruncated")[0] === "true" ? unescapeXml(tags(xml, "NextContinuationToken")[0]) : undefined;
      } while (continuation !== undefined);
    },

    // One object's body, content type and custom metadata.
    async get(key) {
      const response = await request("GET", key);
      const metadata = {};
      for (const [name, value] of response.headers) {
        if (name.startsWith("x-amz-meta-")) metadata[name.slice("x-amz-meta-".length)] = value;
      }
      return {
        body: new Uint8Array(await response.arrayBuffer()),
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
        etag: response.headers.get("etag"),
        metadata,
      };
    },

    // Writes a body over the object only while it is still the version read, so an object changed
    // in between is left as it is.
    async replace(key, etag, body, contentType, metadata) {
      const headers = { "content-type": contentType, "if-match": etag };
      for (const [name, value] of Object.entries(metadata)) headers[`x-amz-meta-${name}`] = value;
      await request("PUT", key, { body, headers });
    },

    // Deletes up to 1,000 keys in one call and throws if R2 refused any of them.
    async deleteMany(keys) {
      const xml = `<Delete><Quiet>true</Quiet>${keys
        .map(
          (key) =>
            `<Object><Key>${key.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</Key></Object>`,
        )
        .join("")}</Delete>`;
      const body = new TextEncoder().encode(xml);
      const md5 = createHash("md5").update(body).digest("base64");
      const answer = await (
        await request("POST", null, { query: { delete: "" }, body, headers: { "content-md5": md5 } })
      ).text();
      const refused = tags(answer, "Error");
      if (refused.length > 0) throw new Error(`R2 refused ${refused.length} deletes: ${refused[0]}`);
    },
  };
};

// Runs `work` over `items`, `width` at a time.
export const eachLimited = async (items, width, work) => {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane));
};
