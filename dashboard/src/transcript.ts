// The transcript box's reader. One manifest says where every object of the file sits; windows of
// whole objects are read back from the newest; and a session a host still holds is followed forward
// off the reach past where the reader has got to. The arithmetic lives in transcript-plan and what
// counts as a turn lives in turns, which is the reader the index runs, so what the box shows and
// what the index holds cannot drift.
//
// The manifest, the walk back and the follow are each one query, keyed by session and file: a retry
// re-runs the query that failed, each has one read in flight at a time, and leaving the file
// cancels it.

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAIN_FILE } from "../../src/model";
import {
  followedRecords,
  listedSpans,
  plannedRecords,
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

// A turn as the box holds it, under a key of its own: turns only ever land at either end, so one
// counter running down for the walk back and up for the follow names each once.
export interface HeldTurn {
  key: number;
  turn: Turn;
}

const readWindow = (sessionId: string, file: string, from: number, through: number, signal?: AbortSignal) =>
  settled(
    api.GET("/dashboard/api/v2/sessions/{sessionId}/transcript", {
      params: { path: { sessionId }, query: { file, records: `${from}.${through}` } },
      parseAs: "text",
      signal,
    }),
  );

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// What one beat brings: the turns that landed past the reader, what they weigh, and whether the
// session has ended and the beat found nothing past the reader.
interface Beat {
  turns: Turn[];
  bytes: number;
  ended: boolean;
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
  // One snapshot of the file per open transcript: it is read once and never refetched (its key is
  // never stale, see app.tsx), so the walk back starts from one fixed end, and the follow owns every
  // record added after it.
  const manifest = useQuery({
    queryKey: ["manifest", sessionId, file],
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
  const spans = listing?.spans ?? [];
  const last = spans.at(-1);
  const end = last === undefined ? 0 : last.from + last.held;

  // The walk back: one page per window, newest first, each opening where the one before it ended.
  const walk = useInfiniteQuery({
    queryKey: ["walk", sessionId, file],
    enabled: listing !== null,
    gcTime: 0,
    initialPageParam: end,
    queryFn: async ({ pageParam, signal }) => {
      const window = plannedRecords(spans, pageParam, TRANSCRIPT_STEP_BYTES);
      const text =
        window.through > window.from ? await readWindow(sessionId, file, window.from, window.through, signal) : "";
      return { window, turns: readTurns(text, file) };
    },
    getNextPageParam: ({ window }) => {
      const next = plannedRecords(spans, window.from, TRANSCRIPT_STEP_BYTES);
      return next.through > next.from ? window.from : undefined;
    },
  });
  const pages = walk.data?.pages ?? [];
  const through = walk.data !== undefined && !walk.hasNextPage;

  // Turns only ever land at either end: the walk's keys run down from zero, the follow's up from one.
  let earlier = 0;
  const walked = pages.flatMap(({ turns }) => [...turns].reverse().map((turn) => ({ key: earlier--, turn }))).reverse();
  const [followed, setFollowed] = useState<HeldTurn[]>([]);
  const later = useRef(1);
  const [newer, setNewer] = useState(0);
  // Where the follow reads from, and what it has added to the file.
  const tailPlace = useRef<{ at: number | null; bytes: number }>({ at: null, bytes: 0 });

  // A stretch of windows with no prose is walked on its own, BLANK_STEPS at a time, and then said.
  let blank = 0;
  while (blank < pages.length && pages[pages.length - 1 - blank]?.turns.length === 0) blank += 1;
  const dry =
    blank > 0 && blank % BLANK_STEPS === 0
      ? pages.slice(-BLANK_STEPS).reduce((all, { window }) => all + window.bytes, 0)
      : 0;
  const { hasNextPage, isFetching, isError, fetchNextPage } = walk;
  const held = useRef<number | null>(null);
  // Rows about to land above: remember how far the reader sits from the bottom of the box.
  const anchor = useCallback(() => {
    if (box.current !== null) held.current = box.current.scrollHeight - box.current.scrollTop;
  }, [box]);
  const loadEarlier = useCallback(async (): Promise<void> => {
    if (!hasNextPage || isFetching || isError) return;
    anchor();
    await fetchNextPage();
  }, [hasNextPage, isFetching, isError, fetchNextPage, anchor]);
  useEffect(() => {
    if (blank > 0 && blank % BLANK_STEPS !== 0) void loadEarlier();
  }, [blank, loadEarlier]);

  // Keep the reader where they were as rows land above, and carry them to the foot on opening.
  useLayoutEffect(() => {
    if (pages.length === 0 || box.current === null) return;
    box.current.scrollTop = box.current.scrollHeight - (held.current ?? 0);
  }, [pages.length, box]);

  const note =
    walk.data === undefined
      ? `Reading ${file}…`
      : walkNote({
          file,
          bytes: (listing?.bytes ?? 0) + tailPlace.current.bytes,
          loaded: pages.reduce((all, { window }) => all + window.bytes, 0) + tailPlace.current.bytes,
          shown: walked.length + followed.length,
          dry,
          through,
        });

  // Following a file still being written: one query, beating every TRANSCRIPT_FOLLOW_MS until the
  // session has ended and a beat finds nothing new. Only the session's own file
  // keeps a mark cheap enough to beat against, a hidden tab does not beat, and a beat that fails
  // stops the follow and is said once.
  const follow = useQuery<Beat>({
    queryKey: ["follow", sessionId, file],
    enabled: listing !== null && running && file === MAIN_FILE,
    // A beat's turns are appended once; a remount starts from its own manifest, never a cached beat.
    gcTime: 0,
    refetchInterval: (query) =>
      query.state.status === "error" || query.state.data?.ended ? false : TRANSCRIPT_FOLLOW_MS,
    queryFn: async ({ signal }) => {
      const place = tailPlace.current;
      const at = place.at ?? end;
      const reach = await settled(
        api.GET("/dashboard/api/v2/sessions/{sessionId}/reach", {
          params: { path: { sessionId }, query: { file, since: at } },
          signal,
        }),
      );
      const window = followedRecords(reach.spans, at, TRANSCRIPT_STEP_BYTES);
      const text =
        window.through > window.from ? await readWindow(sessionId, file, window.from, window.through, signal) : "";
      place.at = window.through;
      place.bytes += window.bytes;
      return { turns: readTurns(text, file), bytes: window.bytes, ended: !reach.running && window.through === at };
    },
  });

  // Each beat's turns land at the foot once, carrying a reader who is there along with them.
  const beat = follow.data;
  useEffect(() => {
    if (beat === undefined || beat.turns.length === 0) return;
    const foot = atFoot(box.current);
    setFollowed((now) => [...now, ...beat.turns.map((turn) => ({ key: later.current++, turn }))]);
    setNewer((count) => (foot ? 0 : count + beat.turns.length));
    if (foot) {
      requestAnimationFrame(() => {
        if (box.current !== null) box.current.scrollTop = box.current.scrollHeight;
      });
    }
  }, [beat, box]);

  const ended = beat?.ended === true;
  const failure = manifest.error ? message(manifest.error) : walk.error ? message(walk.error) : "";
  const tail = follow.error ? `Following ${file} stopped: ${message(follow.error)}` : tailNote({ newer, ended });

  const retry = useCallback(() => {
    if (manifest.error) void manifest.refetch();
    else {
      anchor();
      void fetchNextPage();
    }
  }, [manifest, fetchNextPage, anchor]);

  const seenFoot = useCallback(() => {
    if (atFoot(box.current)) setNewer(0);
  }, [box]);

  return {
    listing,
    records: manifest.data?.records ?? 0,
    turns: [...walked, ...followed],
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
