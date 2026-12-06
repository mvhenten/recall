// The transcript box's reader, which is the walk the session page has always run, now in the
// dashboard: one listing says where every object of the file sits, windows of whole objects are
// read back from the newest, and a session a host still holds is followed forward off the same
// listing past where the reader has got to. The arithmetic lives in transcript-plan and what counts
// as a turn lives in turns, which is the reader the index runs, so what the box shows and what the
// index holds cannot drift.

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

// How many beats in a row may fail before the box stops following and says so.
const FOLLOW_TRIES = 3;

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

export interface TranscriptState {
  listing: SpanListing | null;
  turns: HeldTurn[];
  note: string;
  tail: string;
  failure: string;
  through: boolean;
  /// How many records the file holds, of which the listing may name only the newest.
  records: number;
  /// Whether a host holds the session, so more may land.
  running: boolean;
  /// How many turns landed below while the reader was reading further up.
  newer: number;
}

const readWindow = (sessionId: string, file: string, from: number, through: number): Promise<string> =>
  settled(
    api.GET("/dashboard/api/v2/sessions/{sessionId}/transcript", {
      params: { path: { sessionId }, query: { file, records: `${from}-${through}` } },
      parseAs: "text",
    }),
  );

const readManifest = (sessionId: string, file: string) =>
  settled(
    api.GET("/dashboard/api/v2/sessions/{sessionId}/manifest", { params: { path: { sessionId }, query: { file } } }),
  );

const readReach = (sessionId: string, file: string, since: number) =>
  settled(
    api.GET("/dashboard/api/v2/sessions/{sessionId}/reach", {
      params: { path: { sessionId }, query: { file, since } },
    }),
  );

// How near the foot of the box counts as being at the foot. A reader watching the bottom is
// carried along; a reader who has scrolled back is left exactly where they are.
const atFoot = (element: HTMLElement | null): boolean =>
  element === null || element.scrollHeight - element.scrollTop - element.clientHeight < 32;

export const useTranscript = (
  sessionId: string,
  file: string,
  running: boolean,
  box: React.RefObject<HTMLElement | null>,
) => {
  const [state, setState] = useState<TranscriptState>({
    listing: null,
    turns: [],
    note: `Reading ${file}…`,
    tail: "",
    failure: "",
    through: false,
    records: 0,
    running: false,
    newer: 0,
  });
  // The walk's own place, which a render never needs: the edge it has read back to, the ordinal
  // it follows from, and what it has loaded.
  const walk = useRef({ spans: [] as RecordSpan[], first: 0, edge: 0, at: 0, bytes: 0, loaded: 0, busy: false });
  const blanks = useRef({ count: 0, bytes: 0 });
  const keys = useRef({ earlier: 0, later: 1 });

  const loadEarlier = useCallback(async (): Promise<void> => {
    const place = walk.current;
    if (place.busy) return;
    const window = plannedRecords(place.spans, place.edge, TRANSCRIPT_STEP_BYTES);
    if (window.through === window.from) {
      setState((now) => ({ ...now, through: true }));
      return;
    }
    place.busy = true;
    const text = await readWindow(sessionId, file, window.from, window.through).catch((error: unknown) => {
      place.busy = false;
      setState((now) => ({ ...now, failure: error instanceof Error ? error.message : String(error) }));
      return null;
    });
    if (text === null) return;
    place.busy = false;
    place.edge = window.from;
    place.loaded += window.bytes;
    const turns = readTurns(text, file);
    const through = place.edge <= place.first;
    const blank = turns.length === 0;
    blanks.current = blank
      ? { count: blanks.current.count + 1, bytes: blanks.current.bytes + window.bytes }
      : { count: 0, bytes: 0 };
    const held = box.current === null ? 0 : box.current.scrollHeight - box.current.scrollTop;
    setState((now) => {
      const shown = turns.length + now.turns.length;
      const dry = blanks.current.count >= BLANK_STEPS ? blanks.current.bytes : 0;
      return {
        ...now,
        failure: "",
        turns: [...keyed(keys.current, turns, "earlier"), ...now.turns],
        through,
        note: walkNote({ file, bytes: place.bytes, loaded: place.loaded, shown, dry, through }),
      };
    });
    // Keep the reader where they were: the rows land above, so the box grows by what they weigh.
    requestAnimationFrame(() => {
      if (box.current !== null) box.current.scrollTop = box.current.scrollHeight - held;
    });
    if (blank && !through && blanks.current.count < BLANK_STEPS) return loadEarlier();
    if (blanks.current.count >= BLANK_STEPS) blanks.current = { count: 0, bytes: 0 };
  }, [sessionId, file, box]);

  // Opening the file: one listing, then the newest window and as many more as it takes to show
  // some prose, with the reader carried to the foot.
  useEffect(() => {
    let live = true;
    walk.current = { spans: [], first: 0, edge: 0, at: 0, bytes: 0, loaded: 0, busy: false };
    blanks.current = { count: 0, bytes: 0 };
    setState({
      listing: null,
      turns: [],
      note: `Reading ${file}…`,
      tail: "",
      failure: "",
      through: false,
      records: 0,
      running: false,
      newer: 0,
    });
    void readManifest(sessionId, file)
      .then(async (manifest) => {
        if (!live) return;
        const listing = listedSpans(manifest.spans);
        const last = listing.spans.at(-1);
        const end = last === undefined ? 0 : last.from + last.held;
        walk.current = {
          spans: listing.spans,
          first: listing.spans[0]?.from ?? 0,
          edge: end,
          at: end,
          bytes: listing.bytes,
          loaded: 0,
          busy: false,
        };
        setState((now) => ({ ...now, listing, records: manifest.records, running }));
        await loadEarlier();
        requestAnimationFrame(() => {
          if (box.current !== null) box.current.scrollTop = box.current.scrollHeight;
        });
      })
      .catch((error: unknown) => {
        if (live) setState((now) => ({ ...now, failure: error instanceof Error ? error.message : String(error) }));
      });
    return () => {
      live = false;
    };
  }, [sessionId, file, running, loadEarlier, box]);

  // Following a file still being written. Only the session's own file keeps a mark cheap enough to
  // beat against, only a tab someone is looking at beats, and the box stops and says so when the
  // session ends or a run of beats fails.
  const following = state.listing !== null && state.running && file === MAIN_FILE;
  useEffect(() => {
    if (!following) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let every = TRANSCRIPT_FOLLOW_MS;
    let misses = 0;
    let stopped = false;
    const rest = () => {
      if (stopped || document.hidden) return;
      timer = setTimeout(beat, every);
    };
    const beat = async (): Promise<void> => {
      timer = undefined;
      const place = walk.current;
      try {
        const reach = await readReach(sessionId, file, place.at);
        const window = followedRecords(reach.spans, place.at, TRANSCRIPT_STEP_BYTES);
        const text = window.through > window.from ? await readWindow(sessionId, file, window.from, window.through) : "";
        if (stopped) return;
        misses = 0;
        place.at = window.through;
        place.bytes += window.bytes;
        place.loaded += window.bytes;
        const listed = reach.spans.at(-1);
        const behind = listed !== undefined && place.at < listed.from + listed.held;
        every = behind ? 0 : window.bytes > 0 ? TRANSCRIPT_FOLLOW_MS : Math.min(every * 2, FOLLOW_SLOWEST_MS);
        const turns = readTurns(text, file);
        const foot = atFoot(box.current);
        setState((now) => {
          const newer = foot ? 0 : now.newer + turns.length;
          const shown = now.turns.length + turns.length;
          return {
            ...now,
            turns: turns.length === 0 ? now.turns : [...now.turns, ...keyed(keys.current, turns, "later")],
            newer,
            note:
              window.bytes > 0
                ? walkNote({ file, bytes: place.bytes, loaded: place.loaded, shown, dry: 0, through: now.through })
                : now.note,
            running: reach.running,
            tail: tailNote({ newer, ended: !reach.running }),
          };
        });
        if (foot) {
          requestAnimationFrame(() => {
            if (box.current !== null) box.current.scrollTop = box.current.scrollHeight;
          });
        }
        if (!reach.running) {
          stopped = true;
          return;
        }
      } catch (error) {
        misses += 1;
        if (misses >= FOLLOW_TRIES) {
          stopped = true;
          const why = error instanceof Error ? error.message : String(error);
          setState((now) => ({
            ...now,
            tail: `Following ${file} stopped: ${why}. Reload the page to follow it again.`,
          }));
          return;
        }
      }
      rest();
    };
    const shown = () => {
      if (document.hidden) {
        clearTimeout(timer);
        timer = undefined;
        return;
      }
      if (timer === undefined && !stopped) void beat();
    };
    document.addEventListener("visibilitychange", shown);
    rest();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [following, sessionId, file, box]);

  const seenFoot = useCallback(() => {
    setState((now) =>
      now.newer > 0 && atFoot(box.current)
        ? { ...now, newer: 0, tail: tailNote({ newer: 0, ended: !now.running }) }
        : now,
    );
  }, [box]);

  return { state, loadEarlier, seenFoot };
};
