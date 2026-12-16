import shortcodes from "emojibase-data/en/shortcodes/iamcal.json" with { type: "json" };

// Slack's shortcodes, as iamcal's emoji data names them, so :+1: and :tada: read as they do there.
// A lone character from the symbol blocks takes the emoji presentation selector, or it renders as
// a plain glyph.
const glyph = (hexcode: string): string => {
  const points = hexcode.split("-").map((hex) => Number.parseInt(hex, 16));
  const [only] = points;
  return String.fromCodePoint(
    ...points,
    ...(points.length === 1 && only !== undefined && only < 0x1f000 ? [0xfe0f] : []),
  );
};

export const EMOJI = new Map<string, string>(
  Object.entries(shortcodes as Record<string, string | string[]>).flatMap(([hexcode, names]) =>
    [names].flat().map((name): [string, string] => [name, glyph(hexcode)]),
  ),
);

const SHORTCODE = /:([a-z0-9_+-]+):/g;

export const emojify = (text: string): string =>
  text.replace(SHORTCODE, (whole, code: string) => EMOJI.get(code) ?? whole);

const CODES = [...EMOJI.keys()].sort();

export interface Asked {
  from: number;
  query: string;
}

// What the reader is typing a shortcode for: a colon at the start of a word, then at least two of its
// characters, up to the caret.
export const typing = (value: string, caret: number): Asked | null => {
  const found = /(^|\s):([a-z0-9_+-]{2,})$/.exec(value.slice(0, caret));
  if (found === null) return null;
  const query = found[2] ?? "";
  return { from: caret - query.length - 1, query };
};

// The codes the query starts, then the codes that hold it.
export const matching = (query: string): string[] => [
  ...CODES.filter((code) => code.startsWith(query)),
  ...CODES.filter((code) => !code.startsWith(query) && code.includes(query)),
];

// The text with the half-typed shortcode replaced by the whole one and a space, and where the caret
// goes after it.
export const completed = (value: string, asked: Asked, code: string): { text: string; caret: number } => {
  const end = asked.from + asked.query.length + 1;
  return { text: `${value.slice(0, asked.from)}:${code}: ${value.slice(end)}`, caret: asked.from + code.length + 3 };
};
