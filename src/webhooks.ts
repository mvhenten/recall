import type { z } from "zod";
import { type AnswerPostedSchema, WebhookCreateSchema, type WebhookSchema } from "../typespec/generated/schemas";
import { type InboxResult, inboxRefusal } from "./inbox";

export type WebhookCreate = z.infer<typeof WebhookCreateSchema>;
export type AnswerPosted = z.infer<typeof AnswerPostedSchema>;

export type Webhook = z.infer<typeof WebhookSchema>;

// What a delivery needs and a listing never shows.
export interface WebhookTarget {
  id: string;
  url: string;
  secret: string;
}

export const SIGNATURE_HEADER = "Recall-Signature";

// One attempt, and a poster waits on it, so it is held short.
const DELIVERY_TIMEOUT_MS = 10_000;

export const parseWebhookCreate = (input: unknown): InboxResult<WebhookCreate> => {
  const parsed = WebhookCreateSchema.safeParse(input);
  if (!parsed.success) return inboxRefusal(400, parsed.error.message);
  const url = URL.parse(parsed.data.url);
  if (url === null || url.protocol !== "https:" || new TextEncoder().encode(parsed.data.url).length > 2048) {
    return inboxRefusal(400, "url must be an absolute HTTPS URL of at most 2048 UTF-8 bytes");
  }
  return { ok: true, value: parsed.data };
};

const hmacKey = (secret: string, usage: "sign" | "verify"): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);

const hex = (bytes: ArrayBuffer): string =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

// `t=<unix seconds>, v1=<hex HMAC-SHA256 of "<t>.<body>">`. The timestamp is inside what is signed,
// so a receiver that bounds its age turns a replayed delivery away.
export const signDelivery = async (secret: string, timestamp: number, body: string): Promise<string> => {
  const mac = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret, "sign"),
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
  return `t=${timestamp}, v1=${hex(mac)}`;
};

// What a receiver runs. Recall itself never calls it; it is the scheme written down once, and what
// the tests hold the signature to.
export const verifyDelivery = async (secret: string, header: string, body: string): Promise<boolean> => {
  const match = /^t=(\d+), v1=([0-9a-f]{64})$/.exec(header);
  if (match === null) return false;
  const [, timestamp = "", signature = ""] = match;
  const mac = new Uint8Array(signature.match(/../g)?.map((pair) => Number.parseInt(pair, 16)) ?? []);
  return crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret, "verify"),
    mac,
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
};

// One signed POST to each target, all at once, and no second attempt: an answer that was not
// delivered is still in the inbox, where the asking agent reads it by the question's id. A
// failure is logged and the post it follows still stands.
export const deliver = async (targets: readonly WebhookTarget[], payload: AnswerPosted, now: number): Promise<void> => {
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(now / 1000);
  await Promise.all(
    targets.map(async ({ id, url, secret }) => {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [SIGNATURE_HEADER]: await signDelivery(secret, timestamp, body),
        },
        body,
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      }).catch((failure: unknown) => failure);
      if (response instanceof Response) {
        await response.body?.cancel();
        if (response.ok) return;
      }
      console.error(
        JSON.stringify({
          error: response instanceof Response ? `answered ${response.status}` : String(response),
          delivering: payload.type,
          answerId: payload.answerId,
          webhook: id,
        }),
      );
    }),
  );
};
