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
