export type TrackState = "idle" | "buffering" | "playing" | "paused" | "ended" | "unavailable" | "refused" | "stalled";

// Nothing plays until a reader starts something, and nothing plays again once the list has run
// out, so `current` is null in both and no row index stands in for the absence of one.
// `loaded` marks each track whose metadata loaded once in this page, which is what tells a lapsed
// sign-in or a dropped connection apart from a file the browser cannot decode.
export interface PlayerState {
  tracks: TrackState[];
  current: number | null;
  loaded: boolean[];
}

// The manifest the player page carries into the browser: the base the page was served under, so a
// row's control addresses the file inside whatever address space the reader is in, and whether
// storage holds the file at all. A base rather than a name, because a player served under a share
// prefix cannot reach its files by the artifact's name.
export interface PlannedTrack {
  path: string;
  gone: boolean;
}

export interface PlayerPlan {
  base: string;
  artifactId: string;
  tracks: PlannedTrack[];
}

export type PlayerEvent =
  | { kind: "start"; track: number }
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "buffering" }
  | { kind: "playing" }
  | { kind: "ended" }
  | { kind: "loaded" }
  | { kind: "error" }
  | { kind: "next" }
  | { kind: "previous" };

const at = (tracks: TrackState[], index: number): TrackState => {
  const track = tracks[index];
  if (track === undefined) throw new RangeError(`the player holds no track at ${index}`);
  return track;
};

const released = (track: TrackState): TrackState => (track === "unavailable" || track === "refused" ? track : "idle");

const everyEnded = (tracks: TrackState[]): TrackState[] =>
  tracks.map((track) => (track === "unavailable" || track === "refused" ? track : "ended"));

const reachable = (tracks: TrackState[], from: number, by: 1 | -1): number | null => {
  for (let index = from + by; index >= 0 && index < tracks.length; index += by) {
    if (at(tracks, index) !== "unavailable") return index;
  }
  return null;
};

const started = (state: PlayerState, track: number): PlayerState => {
  if (at(state.tracks, track) === "unavailable") return state;
  const tracks = state.tracks.map(released);
  tracks[track] = "buffering";
  return { ...state, tracks, current: track };
};

const marked = (state: PlayerState, current: number, track: TrackState): PlayerState => {
  const tracks = [...state.tracks];
  tracks[current] = track;
  return { ...state, tracks, current };
};

const advanced = (state: PlayerState, tracks: TrackState[], from: number): PlayerState => {
  const next = reachable(tracks, from, 1);
  if (next === null) return { ...state, tracks, current: null };
  const playing = [...tracks];
  playing[next] = "buffering";
  return { ...state, tracks: playing, current: next };
};

const moved = (state: PlayerState, current: number, by: 1 | -1): PlayerState => {
  const to = reachable(state.tracks, current, by);
  if (to === null) return state;
  const tracks = [...state.tracks];
  tracks[current] = released(at(state.tracks, current));
  tracks[to] = "buffering";
  return { ...state, tracks, current: to };
};

export const step = (state: PlayerState, event: PlayerEvent): PlayerState => {
  if (event.kind === "start") return started(state, event.track);
  const { current } = state;
  if (current === null) return state;
  const track = at(state.tracks, current);
  switch (event.kind) {
    case "pause":
      if (track !== "playing" && track !== "buffering") return state;
      return marked(state, current, "paused");
    case "resume":
      if (track !== "paused" && track !== "stalled") return state;
      return marked(state, current, "playing");
    case "buffering":
      if (track !== "playing" && track !== "buffering") return state;
      return marked(state, current, "buffering");
    case "playing":
      if (track !== "buffering" && track !== "playing" && track !== "paused" && track !== "stalled") return state;
      return marked(state, current, "playing");
    case "ended": {
      const tracks = [...state.tracks];
      tracks[current] = "ended";
      const after = advanced(state, tracks, current);
      if (after.current !== null) return after;
      return { ...state, tracks: everyEnded(tracks), current: null };
    }
    case "loaded": {
      if (state.loaded[current] === true) return state;
      const loaded = [...state.loaded];
      loaded[current] = true;
      return { ...state, loaded };
    }
    // A track whose metadata loaded once in this page failed on its connection or its sign-in,
    // not its format, so it keeps its place and the player never moves past it, however many
    // retries fail. Only a track that never loaded is refused and skipped.
    case "error": {
      if (state.loaded[current] === true) return marked(state, current, "stalled");
      const tracks = [...state.tracks];
      tracks[current] = "refused";
      return advanced(state, tracks, current);
    }
    case "next":
      return moved(state, current, 1);
    case "previous":
      return moved(state, current, -1);
  }
};

// Where a browser keeps one episode's position. artifactId survives a replace and an append and
// changes on unpublish, so a name published afresh starts every episode over.
export const positionKey = (artifactId: string, path: string): string => `recall.position:${artifactId}:${path}`;

export const RESTART_WITHIN_SECONDS = 5;

// A saved position resumes, unless it sits so close to the end that resuming would end the track
// at once; then the track starts over.
export const resumeAt = (saved: number | null, duration: number): number => {
  if (saved === null || !Number.isFinite(saved) || saved <= 0) return 0;
  if (saved >= duration - RESTART_WITHIN_SECONDS) return 0;
  return saved;
};
