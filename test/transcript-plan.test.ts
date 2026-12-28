import { describe, expect, it } from "vitest";
import {
  followedRecords,
  plannedRecords,
  type RecordSpan,
  tailNote,
  type Walk,
  walkNote,
} from "../src/transcript-plan";

describe("saying how the walk went", () => {
  const walk = (over: Partial<Walk>): Walk => ({
    file: "agent-7f21",
    bytes: 75_776,
    loaded: 75_776,
    shown: 4,
    dry: 0,
    through: true,
    ...over,
  });

  it("says the file was read whole, and what was in it, when something rendered", () => {
    expect(walkNote(walk({}))).toBe("All of agent-7f21 loaded, 74 kB.");
  });

  // The bug this is here for: a file read end to end that rendered no turn was reported as the
  // whole file being there, under a box with nothing in it.
  it("never reports a walk that rendered nothing as the whole file being here", () => {
    const note = walkNote(walk({ shown: 0 }));

    expect(note).toContain("agent-7f21");
    expect(note).toContain("74 kB");
    expect(note).toContain("no turns shown");
  });

  it("says the same of a walk still short of the start of the file", () => {
    const note = walkNote(walk({ loaded: 20_480, shown: 0, dry: 20_480, through: false }));

    expect(note).toBe("20 kB of 74 kB of agent-7f21 read, no turns. Load earlier.");
  });

  it("names the dry stretch only once something is on screen to read", () => {
    expect(walkNote(walk({ loaded: 40_960, dry: 20_480, through: false }))).toBe(
      "40 kB of 74 kB read, last 20 kB has no turns. Load earlier.",
    );
    expect(walkNote(walk({ loaded: 40_960, through: false }))).toBe("40 kB of 74 kB read. Scroll up for more.");
  });
});

describe("saying what following has to say", () => {
  // A reader who has scrolled back is not carried to the foot of the box, so the line is the only
  // thing that can tell them the session has said something since; a session that has ended says
  // so, rather than leaving a box that simply stops moving; and a reader at the foot watching
  // turns arrive is told nothing at all.
  it("counts what landed below a reader, and gives way to the end of the session", () => {
    expect(tailNote({ newer: 1, ended: false })).toBe("1 new turn below.");
    expect(tailNote({ newer: 2, ended: true })).toBe("2 new turns below.");
    expect(tailNote({ newer: 0, ended: true })).toBe("Session ended.");
    expect(tailNote({ newer: 0, ended: false })).toBe("");
  });
});

// A file as so many spans of so many records each. A record is one whole line, so a span weighs what
// its records weigh and the walk counts in both.
const spans = (sizes: number[], bytes: number): RecordSpan[] => {
  const written: RecordSpan[] = [];
  let from = 0;
  for (const held of sizes) {
    written.push({ from, held, bytes: held * bytes });
    from += held;
  }
  return written;
};

describe("planning a window of records", () => {
  it("takes whole spans walking backwards, and opens where the one it stopped at opens", () => {
    const written = spans([4, 4, 4], 10);

    const first = plannedRecords(written, 12, 100);
    expect(first).toEqual({ from: 0, through: 12, bytes: 120 });

    const held = plannedRecords(written, 12, 50);
    expect(held).toEqual({ from: 4, through: 12, bytes: 80 });
    expect(plannedRecords(written, held.from, 50)).toEqual({ from: 0, through: 4, bytes: 40 });
  });

  // A walk that could not take a span weighing more than a step would never reach the start of
  // a file one big append wrote, and the box would stop on a window it refetched for ever.
  it("takes one span however little budget is left", () => {
    expect(plannedRecords(spans([3], 1_000), 3, 10)).toEqual({ from: 0, through: 3, bytes: 3_000 });
  });

  it("reads forward from where the box has got to, and ends where a span does", () => {
    const written = spans([4, 4, 4, 4], 10).slice(1);

    expect(followedRecords(written, 4, 1_000)).toEqual({ from: 4, through: 16, bytes: 120 });
    const held = followedRecords(written, 4, 50);
    expect(held).toEqual({ from: 4, through: 12, bytes: 80 });
    expect(followedRecords(written.slice(2), held.through, 50)).toEqual({ from: 12, through: 16, bytes: 40 });
  });

  it("reads nothing forward where nothing has landed since the box last looked", () => {
    expect(followedRecords([], 4, 1_000)).toEqual({ from: 4, through: 4, bytes: 0 });
  });
});
