import { Webhook as StandardWebhook } from "standardwebhooks";
import type { z } from "zod";
import {
  type AnswerPostedSchema,
  WebhookCreateSchema,
  type WebhookDeliverySchema,
  type WebhookSchema,
} from "../typespec/generated/schemas";
import { answerWithin } from "./answer-within";
import { DAY_MS, fail, type Parsed } from "./model";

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

export const WEBHOOK_DELIVERY_RETENTION_MS = 30 * DAY_MS;

// How long a receiver has to answer one delivery.
export const DELIVERY_LIMIT_MS = 10_000;

const SECRET_PREFIX = "whsec_";

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

export const parseWebhookCreate = (input: unknown): Parsed<WebhookCreate> => {
  const parsed = WebhookCreateSchema.safeParse(input);
  return parsed.success ? { ok: true, value: parsed.data } : fail(parsed.error.message);
};

// A Standard Webhooks secret: the prefix and the base64 of a random 32-byte key.
export const newWebhookSecret = (): string => `${SECRET_PREFIX}${base64(crypto.getRandomValues(new Uint8Array(32)))}`;

// A receiver that cannot be reached, or does not answer in time, has no HTTP response code.
export const sendDelivery = async (
  target: WebhookTarget,
  deliveryId: string,
  body: string,
  now: number,
): Promise<number | null> => {
  const signature = new StandardWebhook(target.secret).sign(deliveryId, new Date(now), body);
  const response = await answerWithin(DELIVERY_LIMIT_MS, (signal) =>
    fetch(target.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": deliveryId,
        "webhook-timestamp": String(Math.floor(now / 1000)),
        "webhook-signature": signature,
      },
      body,
      signal,
    }),
  ).catch(() => null);
  await response?.body?.cancel();
  return response?.status ?? null;
};
