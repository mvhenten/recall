#!/usr/bin/env node
// Deletes the transcript objects of the byte-offset path, `<user>/<session>/<file>/<offset>`,
// which nothing reads or writes any more. A file goes only when the record path holds it too:
// its `records/` objects exist and weigh at least what its legacy objects weigh. Every other file
// is left in place and listed. A record object weighs its records before compression plus the
// break that closes its last one, which is what the legacy objects of the same file hold. `--dry-run` reports without deleting.

import { BUCKET, eachLimited, r2 } from "./r2.mjs";

const dryRun = process.argv.includes("--dry-run");
const bucket = await r2();

const recorded = new Map();
const legacy = new Map();
const unrecognised = [];

for await (const page of bucket.listWithMetadata("")) {
  for (const { key, size, metadata } of page) {
    const parts = key.split("/");
    if (parts[0] === "records") {
      const file = parts.slice(1, -1).join("/");
      const weight = Number(metadata.bytes ?? size) + (metadata.closes === "0" ? 0 : 1);
      recorded.set(file, (recorded.get(file) ?? 0) + weight);
      continue;
    }
    if (parts.length < 4 || !/^\d+$/.test(parts.at(-1))) {
      unrecognised.push(key);
      continue;
    }
    const file = parts.slice(0, -1).join("/");
    const held = legacy.get(file) ?? { keys: [], bytes: 0 };
    held.keys.push(key);
    held.bytes += size;
    legacy.set(file, held);
  }
}

const doomed = [];
const skipped = [];
let bytes = 0;
for (const [file, held] of legacy) {
  const recordBytes = recorded.get(file);
  if (recordBytes === undefined || recordBytes < held.bytes) {
    skipped.push({ file, legacyBytes: held.bytes, recordBytes: recordBytes ?? null });
    continue;
  }
  doomed.push(...held.keys);
  bytes += held.bytes;
}

const batches = [];
for (let at = 0; at < doomed.length; at += 1000) batches.push(doomed.slice(at, at + 1000));
if (!dryRun) await eachLimited(batches, 4, (batch) => bucket.deleteMany(batch));

console.log(
  JSON.stringify(
    {
      bucket: BUCKET,
      dryRun,
      legacyFiles: legacy.size,
      deletedObjects: doomed.length,
      deletedBytes: bytes,
      skipped,
      unrecognised,
    },
    null,
    2,
  ),
);
