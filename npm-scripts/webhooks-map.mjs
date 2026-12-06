#!/usr/bin/env node
// Adds the top-level `webhooks` map to the generated OpenAPI 3.1 document, which TypeSpec has no
// way to write. Each event recall sends is one entry whose POST request body is the payload schema
// the contract defines, so the event catalog a client reads at /openapi.json is that contract.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "typespec", "generated", "openapi.json");
const document = JSON.parse(readFileSync(file, "utf8"));

const { WorkEventBellType, AnswerPosted, ArtifactCommented } = document.components.schemas;
const [answerPosted] = AnswerPosted.properties.type.enum;
const commented = ArtifactCommented.properties.type.enum;
const events = [...WorkEventBellType.enum, answerPosted, ...commented];
const payloadOf = (event) => {
  if (event === answerPosted) return "AnswerPosted";
  return commented.includes(event) ? "ArtifactCommented" : "WorkEventBell";
};

const header = (name, description) => ({ name, in: "header", required: true, description, schema: { type: "string" } });

document.webhooks = Object.fromEntries(
  events.map((event) => {
    const schema = payloadOf(event);

    const operationId = event.replace(/\.(\w)/, (_, letter) => letter.toUpperCase());
    return [
      event,
      {
        post: {
          operationId,
          description: `One ${event} delivery, signed per Standard Webhooks.`,
          parameters: [
            header("webhook-id", "The delivery id. A redelivery carries the same one."),
            header("webhook-timestamp", "Unix seconds the delivery was signed at."),
            header("webhook-signature", "v1,<base64 HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<body>`>"),
          ],
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: `#/components/schemas/${schema}` } } },
          },
          responses: { "2XX": { description: "The receiver took the delivery." } },
        },
      },
    ];
  }),
);

writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`);
