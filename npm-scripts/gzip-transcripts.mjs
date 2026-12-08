#!/usr/bin/env node
// Rewrites every `records/` object stored plain as gzip under the same key, with the `bytes`
// metadata a reader weighs the file by. Run it only once the Worker that gunzips record bodies is
// deployed: an older Worker would hand the compressed bytes to a reader as the transcript.
// An object that already carries `bytes` or opens on the gzip magic bytes is left alone, so the
// script can be run again after it stops part way.

import { gzipSync } from "node:zlib";
import { eachLimited, r2 } from "./r2.mjs";

const bucket = await r2();

let rewritten = 0;
let skipped = 0;
let before = 0;
let after = 0;

for await (const page of bucket.listWithMetadata("records/")) {
  const plain = page.filter((object) => object.metadata.bytes === undefined);
  skipped += page.length - plain.length;
  await eachLimited(plain, 16, async ({ key }) => {
    const { body, contentType, etag, metadata } = await bucket.get(key);
    if (body[0] === 0x1f && body[1] === 0x8b) {
      skipped += 1;
      return;
    }
    const packed = gzipSync(body, { level: 9 });
    await bucket.replace(key, etag, packed, contentType, { ...metadata, bytes: String(body.length) });
    rewritten += 1;
    before += body.length;
    after += packed.length;
  });
  console.error(`rewrote ${rewritten}, skipped ${skipped}, ${before} bytes down to ${after}`);
}

console.log(JSON.stringify({ rewritten, skipped, before, after }, null, 2));
