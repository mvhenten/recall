// How a reader walks a transcript backwards. The page carries a manifest — the windows the chosen
// file opens at, how many records each holds and what they weigh — and these steps turn it into the
// window to fetch next.
//
// One number says where the walk has got to: the ordinal just older than the oldest record loaded.
// A record is one whole line verbatim, so a window of them parses on its own — there is no part line
// to carry between windows and nothing to join.
//
// A session still being written is followed the other way round: one cursor says how many records
// of the file have been read, and the windows past it are read forward.
//
// Nothing here touches a document or a network, so the whole of the arithmetic a wrong window
// hides in is read and exercised on its own.

// How many bytes of the file the browser pulls down at a time: once on opening the page, and once
// more each time the reader scrolls back past the top of the box. The bound is bytes and never
// turns, because the machinery a transcript is mostly made of — tool calls, results, file
// snapshots — is what the fetch pays for and the prose is what survives it.
export const TRANSCRIPT_STEP_BYTES = 65_536;

// How often the box asks a session still being written how far its file now reaches. A beat that
// finds nothing new costs one indexed row read and opens no object, so a turn shows within a second
// of the archive holding it.
export const TRANSCRIPT_FOLLOW_MS = 1_000;

// Where the box starts following a file still being written, and how often it beats. `from` is
// the end of the manifest the page was handed, counted in ordinals: a record is a line of the
// file, which redaction cannot move, so an ordinal is a count and a place at once.
export interface Follow {
  from: number;
  every: number;
}

// One window of a file a reader can open: the ordinal its first record carries, how many it holds,
// and what those weigh. Spans run on from one another, and each opens and ends where an append
// does, which is the only place the archive can be read from.
export interface RecordSpan {
  from: number;
  held: number;
  bytes: number;
}

// What a beat is answered with: whether anyone is still running the session, and the windows past
// what the reader has read.
export interface RecordReach {
  running: boolean;
  spans: RecordSpan[];
}

// What a session holds of one transcript file. A session with nothing archived and a session
// asked for a file it never wrote are different answers, and a reader says which rather than
// planning a walk over no objects.
export type TranscriptPlan =
  | { kind: "none" }
  | { kind: "missing"; file: string; files: string[] }
  | { kind: "records"; file: string; files: string[]; records: number; spans: RecordSpan[] };

// What one fetch takes of a file: the ordinal it opens at, the one past its last record, and what the
// records in it weigh.
export interface RecordWindow {
  from: number;
  through: number;
  bytes: number;
}

// The next window to fetch walking backwards; the walk carries on from its `from`. Whole spans are
// taken until the budget is spent, and at least one always is, so a walk cannot stall on a span
// weighing more than a step.
export const plannedRecords = (spans: readonly RecordSpan[], edge: number, step: number): RecordWindow => {
  let from = edge;
  let bytes = 0;
  for (const span of spans.filter((one) => one.from < edge).reverse()) {
    if (bytes >= step) break;
    from = span.from;
    bytes += span.bytes;
  }
  return { from, through: edge, bytes };
};

// The next window of a file a session is still writing, reading forward over the spans past where
// the reader has got to. It ends where a span does, so the next beat opens exactly where this one
// stopped.
export const followedRecords = (spans: readonly RecordSpan[], at: number, step: number): RecordWindow => {
  let through = at;
  let bytes = 0;
  for (const span of spans) {
    if (bytes >= step) break;
    through = span.from + span.held;
    bytes += span.bytes;
  }
  return { from: at, through, bytes };
};

// How far the walk has got, and how much of it the reader can see. `shown` is what keeps the note
// honest: a walk that read every byte and rendered no turn is the one answer the box must never
// give as success, since an empty box under "the whole of it is here" leaves the reader unable to
// tell an empty transcript from a broken page from the wrong file picked.
export interface Walk {
  file: string;
  /// How many bytes the file holds.
  bytes: number;
  /// How many of those have been read so far.
  loaded: number;
  /// How many turns stand in the box.
  shown: number;
  /// Bytes read since the last turn landed, and zero while the walk is still going.
  dry: number;
  /// Whether the walk has reached the start of the file.
  through: boolean;
}

// What a box following a session still being written has to say for itself. It is a line of its
// own under the box and never part of the walk's: the two read different objects and fail apart
// from each other, so a tail nobody can read says nothing about how far back the reader can walk,
// and a walk that has given up must not take the live news down with it.
export interface Tail {
  /// Turns that landed at the foot of the box while the reader was reading further up, and zero
  /// while the reader is at the foot and watching them arrive.
  newer: number;
  /// Whether the session the box was following has ended, so nothing more will land.
  ended: boolean;
}

const kb = (bytes: number): string => (bytes < 1_024 ? `${bytes} B` : `${Math.round(bytes / 1_024)} kB`);

// A reader who has scrolled back is told what arrived rather than being carried to it, and a
// session that has ended is said to have ended rather than leaving a box that simply stops moving.
export const tailNote = (tail: Tail): string => {
  if (tail.newer > 0) {
    return `${tail.newer} new ${tail.newer === 1 ? "turn" : "turns"} below.`;
  }
  return tail.ended ? "Session ended." : "";
};

// What the walk has to say for itself, so what the reader is told and what the reader can see
// cannot disagree.
export const walkNote = (walk: Walk): string => {
  const whole = `All of ${walk.file} loaded, ${kb(walk.bytes)}`;
  if (walk.through) {
    if (walk.shown > 0) return `${whole}.`;
    return `${whole}, no turns shown.`;
  }
  const read = `${kb(walk.loaded)} of ${kb(walk.bytes)}`;
  if (walk.shown === 0) {
    return `${read} of ${walk.file} read, no turns. Load earlier.`;
  }
  if (walk.dry > 0) {
    return `${read} read, last ${kb(walk.dry)} has no turns. Load earlier.`;
  }
  return `${read} read. Scroll up for more.`;
};
