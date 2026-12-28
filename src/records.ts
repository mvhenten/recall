// A session's transcript as the records it is written in, which is the one way prose enters the
// archive. A record is one redacted JSONL line verbatim, and its place in the file is its ordinal
// — the position it holds in the records of that file and nothing else.
//
// One object per append, under `records/<user id>/<session id>/<file>/<first ordinal>`. The count of
// lines in the object rides in its metadata, and says which key comes after it. How far a file
// reaches and where a reader can open it is on its row in `session_records`. Beside the count rides
// the one byte no ordinal accounts for: whether a line break closed the last record, which is what
// makes a readback the file to its final byte rather than one short of it.

import type { Bucket } from "./bucket";
import type { RecordSpan } from "./transcript-plan";

// One file of a session as `/v2` answers for it. `bytes` is a length of the archive and no place
// in the file on disk — a record goes up redacted and reads back at another length than the line
// the host wrote — so a reader weighs its own copy against `records`, which redaction cannot move.
//
// `held` says which path of the archive wrote the file. Only the record path does now, so the tag
// carries one value; it stays on the wire because every released host reads the answer by it.
export interface RecordedFile {
  held: "records";
  file: string;
  bytes: number;
  records: number;
}

// How many records one append may carry, and how many bytes of them. Both are the ceiling the
// endpoint answers 413 against. A record is one line and cannot be split, so the byte ceiling is
// also the longest line the archive can ever take: a `Read` of an image embeds base64 and runs to
// well over a megabyte, and a file holding one would never archive under a lower ceiling.
export const MAX_RECORDS_PER_APPEND = 1000;
export const MAX_RECORDS_BYTES = 5_242_880;

export const RECORDS_PREFIX = "records";

// What a record that is not valid UTF-8 opens with. A record crosses as a JSON string, so a line
// of a tool output holding bytes no encoding reads would go up corrupted and the archive would
// hold prose the host never wrote. Such a line carries its own bytes in base64 behind this marker
// and is decoded back here, so the object holds the bytes the host read and a readback is the file
// to the byte. A line that is valid UTF-8 and opens with the marker is sent the same way, which is
// what makes reading one unambiguous.
export const BINARY_RECORD = "\u0000base64:";

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

// Wide enough that an ordinal can never carry past it: a session writing a record a millisecond
// for a century reaches sixteen digits short of filling it.
const ORDINAL_DIGITS = 16;

// Where the count of lines an object holds is kept.
const HELD = "records";

// Whether a line break closes the last record of an object. A file is its objects laid end to end
// with that break between them, so the one byte no ordinal accounts for is the one that ends a
// record, and a tool output the session stopped writing part way through a line ends without it.
// It rides beside the count because the file it belongs to is read back as a stream of objects and
// nothing else in the archive says where its last line stopped.
const CLOSES = "closes";

// How many bytes the records of an object come to before compression. A body is stored gzipped, so
// the size R2 gives is no weight of the transcript; an object written before compression carries no
// such value and its size is the weight.
const RAW_BYTES = "bytes";

const BREAK = 10;

// A body that opens on the gzip magic bytes is stored compressed. A record is a line of JSON or
// text, so a body written before compression opens on anything but these two bytes.
const GZIP_MAGIC = [0x1f, 0x8b] as const;

const gzipped = (body: Uint8Array): boolean => body[0] === GZIP_MAGIC[0] && body[1] === GZIP_MAGIC[1];

const transformed = async (body: Uint8Array, through: CompressionStream | DecompressionStream): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(through)).arrayBuffer());

const compress = (body: Uint8Array): Promise<Uint8Array> => transformed(body, new CompressionStream("gzip"));

const bodyOf = async (object: R2ObjectBody): Promise<Uint8Array> => {
  const stored = new Uint8Array(await object.arrayBuffer());
  return gzipped(stored) ? transformed(stored, new DecompressionStream("gzip")) : stored;
};

const heldBy = (object: R2Object): number => {
  const held = Number(object.customMetadata?.[HELD]);
  if (!(held > 0)) throw new Error(`${object.key} does not say how many records it holds`);
  return held;
};

const ENCODER = new TextEncoder();

// One record as the bytes the host read it as. A record that opens with the marker carries those
// bytes in base64 and is decoded; anything else is the string itself.
const recordBytes = (record: string): Uint8Array => {
  if (!record.startsWith(BINARY_RECORD)) return ENCODER.encode(record);
  const raw = atob(record.slice(BINARY_RECORD.length));
  const bytes = new Uint8Array(raw.length);
  for (let at = 0; at < raw.length; at += 1) bytes[at] = raw.charCodeAt(at);
  return bytes;
};

// What is wrong with the first record of an append whose bytes the archive cannot read, and
// nothing where it can read every record. A marker with anything but base64 behind it is a host this archive cannot store for, and decoding it
// where it lands would leave the object holding whatever the decoder made of it; a marker with
// nothing behind it stands for no bytes at all, which is the one way a record the contract holds
// to a character could reach the archive empty.
export const recordsFault = (records: readonly string[]): string => {
  for (const [at, record] of records.entries()) {
    if (!record.startsWith(BINARY_RECORD)) continue;
    const encoded = record.slice(BINARY_RECORD.length);
    if (encoded === "") return `record ${at} carries no bytes behind its marker`;
    if (encoded.length % 4 !== 0 || !BASE64.test(encoded)) return `record ${at} carries no base64 behind its marker`;
  }
  return "";
};

// The body one append is stored as: its records as the host read them, one line break between two.
const recordsBody = (records: readonly string[]): Uint8Array => {
  const parts = records.map(recordBytes);
  const whole = new Uint8Array(parts.reduce((bytes, part) => bytes + part.length, records.length - 1));
  let at = 0;
  for (const [index, part] of parts.entries()) {
    if (index > 0) {
      whole[at] = BREAK;
      at += 1;
    }
    whole.set(part, at);
    at += part.length;
  }
  return whole;
};

// Whether the body already stored at an ordinal and the records a writer is offering there are
// the same prose as far as the shorter of them runs. It is weighed whole rather than record by
// record: a record carries the blank lines in front of it, so the breaks in a body do not divide
// it into the records it holds and nothing read back off one could be lined up against them.
export const recordsAgree = (stored: Uint8Array, records: readonly string[]): boolean => {
  const offered = recordsBody(records);
  const held = Math.min(stored.length, offered.length);
  for (let at = 0; at < held; at += 1) {
    if (stored[at] !== offered[at]) return false;
  }
  return true;
};

const ordinalName = (ordinal: number): string => String(ordinal).padStart(ORDINAL_DIGITS, "0");

const recordKey = (userId: string, sessionId: string, file: string, from: number): string =>
  `${RECORDS_PREFIX}/${userId}/${sessionId}/${file}/${ordinalName(from)}`;

// An object written before the archive kept this byte closes on a break: only whole lines were
// stored then.
const closed = (object: R2Object): boolean => object.customMetadata?.[CLOSES] !== "0";

// What an object weighs in the file it joins back to, counting the break that closes its last record.
const weightOf = (object: R2Object): number =>
  Number(object.customMetadata?.[RAW_BYTES] ?? object.size) + (closed(object) ? 1 : 0);

// How far the objects of a file run on unbroken from an ordinal one of them starts at, up to a bound,
// and what they weigh. A key is the ordinal of its first record, so each object says which key comes
// after it.
export const recordsReach = async (
  bucket: Bucket,
  userId: string,
  sessionId: string,
  file: string,
  from: number,
  through = Number.POSITIVE_INFINITY,
): Promise<{ next: number; bytes: number }> => {
  let next = from;
  let bytes = 0;
  while (next < through) {
    const object = await bucket.head(recordKey(userId, sessionId, file, next));
    if (object === null) break;
    next += heldBy(object);
    bytes += weightOf(object);
  }
  return { next, bytes };
};

// One file of a session as its row in `session_records` counts it.
export interface RecordRow {
  file: string;
  records: number;
  bytes: number;
  windows: [number, number][];
}

// The windows a reader can open past an ordinal. One opens at the ordinal itself, which is where a
// reader that took a window before stands, and weighs what its whole window does.
export const recordSpans = ({ records, bytes, windows }: RecordRow, since = 0): RecordSpan[] => {
  const spans: RecordSpan[] = [];
  let from = since;
  let before = 0;
  for (const [through, weighed] of [...windows, [records, bytes] as const]) {
    if (through > from) {
      spans.push({ from, held: through - from, bytes: weighed - before });
      from = through;
    }
    before = weighed;
  }
  return spans;
};

// The records of one file between two ordinals, as the bytes of the file they account for, or
// nothing where no append starts at the first. Each object says which key comes after it. A break
// goes between two objects, and the last says whether one closes it.
export const readRecords = async (
  bucket: Bucket,
  userId: string,
  sessionId: string,
  file: string,
  from: number,
  through: number,
): Promise<ReadableStream<Uint8Array> | null> => {
  const at = (ordinal: number) => bucket.get(recordKey(userId, sessionId, file, ordinal));
  const first = await at(from);
  if (first === null || from + heldBy(first) > through) return null;
  let object: R2ObjectBody | null = first;
  let next = from;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      object ??= await at(next);
      if (object === null) throw new Error(`the archive holds no ${file} of ${sessionId} at ${next}`);
      next += heldBy(object);
      if (next > through) throw new Error(`no append of ${file} of ${sessionId} ends at ${through}`);
      controller.enqueue(await bodyOf(object));
      if (next < through || closed(object)) controller.enqueue(new Uint8Array([BREAK]));
      if (next === through) controller.close();
      object = null;
    },
  });
};

// The same records as text, for the index, which reads what an append left behind its mark.
export const readRecordText = async (
  bucket: Bucket,
  userId: string,
  sessionId: string,
  file: string,
  from: number,
  through: number,
): Promise<string> => {
  if (from === through) return "";
  const records = await readRecords(bucket, userId, sessionId, file, from, through);
  if (records === null) throw new Error(`the archive holds no ${file} of ${sessionId} from ${from} to ${through}`);
  return new Response(records).text();
};

// One append read back as the bytes it is stored as, or null where the archive holds no object at
// that ordinal. It is what a writer beaten to its own key reads to find out whether the records
// already stored there are the ones it was sending.
export const readRecordAppend = async (
  bucket: Bucket,
  userId: string,
  sessionId: string,
  file: string,
  from: number,
): Promise<Uint8Array | null> => {
  const body = await bucket.get(recordKey(userId, sessionId, file, from));
  if (body === null) return null;
  return bodyOf(body);
};

// One append of one file, which lands only where nothing is yet. Two writers holding the same
// `from` both reach here and the conditional put settles which of them the archive keeps; the
// loser is answered `null` and told the real reach rather than writing over the records the
// winner stored. The winner is answered what its append weighs in the file.
export const putRecords = async (
  bucket: Bucket,
  userId: string,
  sessionId: string,
  file: string,
  from: number,
  records: readonly string[],
  closes: boolean,
): Promise<number | null> => {
  const body = recordsBody(records);
  const written = await bucket.put(recordKey(userId, sessionId, file, from), await compress(body), {
    httpMetadata: { contentType: "application/x-ndjson" },
    customMetadata: { [HELD]: String(records.length), [CLOSES]: closes ? "1" : "0", [RAW_BYTES]: String(body.length) },
    onlyIf: { etagDoesNotMatch: "*" },
  });
  return written === null ? null : body.length + (closes ? 1 : 0);
};
