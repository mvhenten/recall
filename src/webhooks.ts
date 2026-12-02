import type { z } from "zod";
import {
  type AnswerPostedSchema,
  WebhookCreateSchema,
  type WebhookDeliverySchema,
  type WebhookSchema,
} from "../typespec/generated/schemas";
import { fail, type Parsed } from "./model";

export type WebhookCreate = z.infer<typeof WebhookCreateSchema>;
export type Webhook = z.infer<typeof WebhookSchema>;
export type WebhookDelivery = z.infer<typeof WebhookDeliverySchema>;
export type AnswerPosted = z.infer<typeof AnswerPostedSchema>;

// What a delivery needs and a listing never shows.
export interface WebhookTarget {
  id: string;
  url: string;
  secret: string;
}

// Each client registers one webhook; the cap bounds how many endpoints one answer waits on.
export const WEBHOOK_LIMIT = 10;

// One attempt, the way GitHub makes one, and a poster waits on it.
const DELIVERY_TIMEOUT_MS = 10_000;

const SECRET_PREFIX = "whsec_";

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

export const parseWebhookCreate = (input: unknown): Parsed<WebhookCreate> => {
  const parsed = WebhookCreateSchema.safeParse(input);
  return parsed.success ? { ok: true, value: parsed.data } : fail(parsed.error.message);
};

// A Standard Webhooks secret: the prefix and the base64 of a random 32-byte key.
export const newWebhookSecret = (): string => `${SECRET_PREFIX}${base64(crypto.getRandomValues(new Uint8Array(32)))}`;

// The delivery id, which is the `webhook-id` a receiver deduplicates on.
export const newDeliveryId = (): string => `msg_${crypto.randomUUID().replaceAll("-", "")}`;

// One signed POST, per Standard Webhooks: `webhook-signature` is `v1,` and the base64 HMAC-SHA256,
// under the key the secret carries, of `<webhook-id>.<webhook-timestamp>.<body>`. The answer is
// the receiver's status, or null where it gave none in time; either way it goes into the delivery
// log, which is where a failure is kept for a redelivery.
export const sendDelivery = async (
  target: WebhookTarget,
  deliveryId: string,
  body: string,
  now: number,
): Promise<number | null> => {
  const timestamp = String(Math.floor(now / 1000));
  const key = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(target.secret.slice(SECRET_PREFIX.length)), (char) => char.charCodeAt(0)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${deliveryId}.${timestamp}.${body}`)),
  );
  const response = await fetch(target.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": deliveryId,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${base64(signed)}`,
    },
    body,
    signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
  }).catch(() => null);
  await response?.body?.cancel();
  return response?.status ?? null;
};
