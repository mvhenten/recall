// The transcript box's reader. One manifest says where every object of the file sits; windows of
// whole objects are read back from the newest; and a session a host still holds is followed forward
// off the reach past where the reader has got to. The arithmetic lives in transcript-plan and what
// counts as a turn lives in turns, which is the reader the index runs, so what the box shows and
// what the index holds cannot drift.
//
// The manifest and the follow are each one query, keyed by session and file: a retry re-runs the
// query that failed, a follow has one read in flight at a time, and leaving the file cancels it.

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { MAIN_FILE } from "../../src/model";
import {
  followedRecords,
  listedSpans,
  plannedRecords,
  type RecordSpan,
  type SpanListing,
  TRANSCRIPT_FOLLOW_MS,
  TRANSCRIPT_STEP_BYTES,
  tailNote,
  walkNote,
} from "../../src/transcript-plan";
import { readTurns, type Turn } from "../../src/turns";
import { api, settled } from "./api";

// How many windows in a row may come back with no prose before the reader stops and says so. A
// transcript is mostly machinery, and a stretch of nothing else would otherwise be walked to the
// head of the file one fetch at a time on opening.
const BLANK_STEPS = 4;

// The slowest the box beats. Each beat that brings nothing doubles the wait up to this, and the
// first that brings some puts it back to the quickest.
const FOLLOW_SLOWEST_MS = 60_000;

// A turn as the box holds it, under a key of its own: turns only ever land at either end, so one
// counter running down for the walk back and up for the follow names each once.
export interface HeldTurn {
  key: number;
  turn: Turn;
}

const keyed = (keys: { earlier: number; later: number }, turns: Turn[], end: "earlier" | "later"): HeldTurn[] => {
  if (end === "later") return turns.map((turn) => ({ key: keys.later++, turn }));
  keys.earlier -= turns.length;
  const first = keys.earlier;
  return turns.map((turn, index) => ({ key: first + index, turn }));
};

const readWindow = (sessionId: string, file: string, from: number, through: number, signal?: AbortSignal) =>
  settled(
    api.GET("/dashboard/api/v2/sessions/{sessionId}/transcript", {
      params: { path: { sessionId }, query: { file, records: `${from}.${through}` } },
      parseAs: "text",
      signal,
    }),
  );

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// What one beat brings: the turns that landed past the reader, what they weigh, and whether a host
// still holds the session.
interface Beat {
  turns: Turn[];
  bytes: number;
  running: boolean;
}

export interface Transcript {
  listing: SpanListing | null;
  records: number;
  turns: HeldTurn[];
  note: string;
  tail: string;
  /// What the last read of the file that failed said, and nothing while every read is answering.
  failure: string;
  /// Whether following the file stopped on a read that failed.
  followFailed: boolean;
  through: boolean;
  loadEarlier: () => Promise<void>;
  retry: () => void;
  retryFollow: () => void;
  seenFoot: () => void;
}

const atFoot = (element: HTMLElement | null): boolean =>
  element === null || element.scrollHeight - element.scrollTop - element.clientHeight < 32;

export const useTranscript = (
  sessionId: string,
  file: string,
  running: boolean,
  box: React.RefObject<HTMLElement | null>,
): Transcript => {
  // One snapshot of the file per open transcript: it is read once and never refetched, so the walk
  // back starts from one fixed end, and the follow owns every record added after it.
  const manifest = useQuery({
    queryKey: ["manifest", sessionId, file],
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    queryFn: ({ signal }) =>
      settled(
        api.GET("/dashboard/api/v2/sessions/{sessionId}/manifest", {
          params: { path: { sessionId }, query: { file } },
          signal,
        }),
      ),
  });
  const listing = manifest.data === undefined ? null : listedSpans(manifest.data.spans);
  const [turns, setTurns] = useState<HeldTurn[]>([]);
  const [walkFailure, setWalkFailure] = useState("");
  const [through, setThrough] = useState(false);
  const [note, setNote] = useState(`Reading ${file}…`);
  const [newer, setNewer] = useState(0);
  // The walk's own place, which a render never needs: the edge it has read back to, the ordinal the
  // follow reads from, and what both have loaded.
  const walk = useRef({
    spans: [] as RecordSpan[],
    first: 0,
    edge: 0,
    at: 0,
    bytes: 0,
    loaded: 0,
    busy: false,
    started: false,
  });
  const keys = useRef({ earlier: 0, later: 1 });
  const blanks = useRef({ count: 0, bytes: 0 });

  const loadEarlier = useCallback(async (): Promise<void> => {
    const place = walk.current;
    if (place.busy || !place.started) return;
    const window = plannedRecords(place.spans, place.edge, TRANSCRIPT_STEP_BYTES);
    if (window.through === window.from) {
      setThrough(true);
      return;
    }
    place.busy = true;
    const text = await readWindow(sessionId, file, window.from, window.through).catch((error: unknown) => {
      setWalkFailure(message(error));
      return null;
    });
    place.busy = false;
    if (text === null) return;
    setWalkFailure("");
    place.edge = window.from;
    place.loaded += window.bytes;
    const read = readTurns(text, file);
    const done = place.edge <= place.first;
    const blank = read.length === 0;
    blanks.current = blank
      ? { count: blanks.current.count + 1, bytes: blanks.current.bytes + window.bytes }
      : { count: 0, bytes: 0 };
    const held = box.current === null ? 0 : box.current.scrollHeight - box.current.scrollTop;
    const dry = blanks.current.count >= BLANK_STEPS ? blanks.current.bytes : 0;
    setTurns((now) => {
      setNote(
        walkNote({
          file,
          bytes: place.bytes,
          loaded: place.loaded,
          shown: now.length + read.length,
          dry,
          through: done,
        }),
      );
      return [...keyed(keys.current, read, "earlier"), ...now];
    });
    setThrough(done);
    // Keep the reader where they were: the rows land above, so the box grows by what they weigh.
    requestAnimationFrame(() => {
      if (box.current !== null) box.current.scrollTop = box.current.scrollHeight - held;
    });
    if (blank && !done && blanks.current.count < BLANK_STEPS) return loadEarlier();
    if (blanks.current.count >= BLANK_STEPS) blanks.current = { count: 0, bytes: 0 };
  }, [sessionId, file, box]);

  // The manifest landed: the walk starts at its end, reading back, and the reader is carried to the
  // foot.
  const spans = manifest.data?.spans;
  useEffect(() => {
    if (spans === undefined || walk.current.started) return;
    const listed = listedSpans(spans);
    const last = listed.spans.at(-1);
    const end = last === undefined ? 0 : last.from + last.held;
    walk.current = {
      spans: listed.spans,
      first: listed.spans[0]?.from ?? 0,
      edge: end,
      at: end,
      bytes: listed.bytes,
      loaded: 0,
      busy: false,
      started: true,
    };
    void loadEarlier().then(() =>
      requestAnimationFrame(() => {
        if (box.current !== null) box.current.scrollTop = box.current.scrollHeight;
      }),
    );
  }, [spans, loadEarlier, box]);

  // Following a file still being written: one query, beating at a pace of its own. Only the
  // session's own file keeps a mark cheap enough to beat against, a hidden tab does not beat, and a
  // beat that fails is retried with the query's bounded backoff and then said once.
  const pace = useRef(TRANSCRIPT_FOLLOW_MS);
  const follow = useQuery<Beat>({
    queryKey: ["follow", sessionId, file],
    enabled: manifest.data !== undefined && running && file === MAIN_FILE,
    retry: 2,
    // A beat's turns are appended once; a remount starts from its own manifest, never a cached beat.
    gcTime: 0,
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      if (query.state.status === "error" || query.state.data?.running === false) return false;
      return pace.current;
    },
    queryFn: async ({ signal }) => {
      const place = walk.current;
      const reach = await settled(
        api.GET("/dashboard/api/v2/sessions/{sessionId}/reach", {
          params: { path: { sessionId }, query: { file, since: place.at } },
          signal,
        }),
      );
      const window = followedRecords(reach.spans, place.at, TRANSCRIPT_STEP_BYTES);
      const text =
        window.through > window.from ? await readWindow(sessionId, file, window.from, window.through, signal) : "";
      place.at = window.through;
      place.bytes += window.bytes;
      place.loaded += window.bytes;
      const listed = reach.spans.at(-1);
      const behind = listed !== undefined && place.at < listed.from + listed.held;
      // refetchInterval reads 0 as off, so a follow still behind beats again after one millisecond.
      pace.current = behind
        ? 1
        : window.bytes > 0
          ? TRANSCRIPT_FOLLOW_MS
          : Math.min(pace.current * 2, FOLLOW_SLOWEST_MS);
      return { turns: readTurns(text, file), bytes: window.bytes, running: reach.running };
    },
  });

  // Each beat's turns land at the foot once, carrying a reader who is there along with them.
  const beat = follow.data;
  useEffect(() => {
    if (beat === undefined || beat.turns.length === 0) return;
    const foot = atFoot(box.current);
    setTurns((now) => [...now, ...keyed(keys.current, beat.turns, "later")]);
    setNewer((count) => (foot ? 0 : count + beat.turns.length));
    if (foot) {
      requestAnimationFrame(() => {
        if (box.current !== null) box.current.scrollTop = box.current.scrollHeight;
      });
    }
  }, [beat, box]);

  const ended = beat?.running === false;
  const failure = manifest.error ? message(manifest.error) : walkFailure;
  const tail = follow.error ? `Following ${file} stopped: ${message(follow.error)}` : tailNote({ newer, ended });

  const retry = useCallback(() => {
    if (manifest.error) void manifest.refetch();
    else if (walkFailure !== "") void loadEarlier();
    else if (follow.error) void follow.refetch();
  }, [manifest, walkFailure, loadEarlier, follow]);

  const seenFoot = useCallback(() => {
    if (atFoot(box.current)) setNewer(0);
  }, [box]);

  return {
    listing,
    records: manifest.data?.records ?? 0,
    turns,
    note,
    tail,
    failure,
    followFailed: follow.error !== null,
    through,
    loadEarlier,
    retry,
    retryFollow: () => void follow.refetch(),
    seenFoot,
  };
};
