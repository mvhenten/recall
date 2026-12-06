import shortcodes from "emojibase-data/en/shortcodes/iamcal.json";
import {
  type ChangeEvent,
  type ComponentProps,
  type KeyboardEvent,
  type Ref,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { cn } from "./lib";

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

const CODES = [...EMOJI.keys()].sort();

const SHORTCODE = /:([a-z0-9_+-]+):/g;

export const emojify = (text: string): string =>
  text.replace(SHORTCODE, (whole, code: string) => EMOJI.get(code) ?? whole);

export const EmojiText = ({ text }: { text: string }) => <>{emojify(text)}</>;

// What the reader is typing a shortcode for: a colon at the start of a word, then at least two of
// its characters, up to the caret.
const typing = (value: string, caret: number): { from: number; query: string } | null => {
  const found = /(^|\s):([a-z0-9_+-]{2,})$/.exec(value.slice(0, caret));
  if (found === null) return null;
  const query = found[2] ?? "";
  return { from: caret - query.length - 1, query };
};

const matching = (query: string): string[] => [
  ...CODES.filter((code) => code.startsWith(query)),
  ...CODES.filter((code) => !code.startsWith(query) && code.includes(query)),
];

type Field = HTMLTextAreaElement | HTMLInputElement;

// A text field that offers emoji as the reader types ":" and a few letters. Up and down pick,
// Enter or Tab takes, Escape lets the typing stand. A key the list does not take goes to the
// field's own handler, so a composer keeps its own shortcuts.
export const EmojiField = ({
  multiline = false,
  value,
  onValue,
  onKeyDown,
  className,
  ref,
  ...props
}: Omit<ComponentProps<"textarea">, "value" | "ref"> & {
  multiline?: boolean;
  value: string;
  onValue: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<Field>) => void;
  ref?: Ref<Field | null>;
}) => {
  const field = useRef<Field>(null);
  useImperativeHandle(ref, () => field.current as Field);
  const list = useId();
  const [asked, setAsked] = useState<{ from: number; query: string } | null>(null);
  const [pick, setPick] = useState(0);
  const found = asked === null ? [] : matching(asked.query);
  const take = (code: string) => {
    if (asked === null) return;
    const caret = asked.from + asked.query.length + 1;
    const next = `${value.slice(0, asked.from)}:${code}: ${value.slice(caret)}`;
    onValue(next);
    setAsked(null);
    const at = asked.from + code.length + 3;
    requestAnimationFrame(() => field.current?.setSelectionRange(at, at));
  };
  const change = (event: ChangeEvent<Field>) => {
    onValue(event.target.value);
    setAsked(typing(event.target.value, event.target.selectionStart ?? event.target.value.length));
    setPick(0);
  };
  const key = (event: KeyboardEvent<Field>) => {
    if (found.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setPick((pick + (event.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        take(found[pick] ?? "");
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setAsked(null);
        return;
      }
    }
    onKeyDown?.(event);
  };
  const shared = {
    value,
    onChange: change,
    onKeyDown: key,
    onBlur: () => setAsked(null),
    "data-draft": "",
    role: "combobox",
    "aria-expanded": found.length > 0,
    "aria-controls": list,
    "aria-autocomplete": "list" as const,
    className: cn(className),
  };
  return (
    <div className="relative min-w-0">
      {multiline ? (
        <textarea ref={field as Ref<HTMLTextAreaElement>} {...props} {...shared} />
      ) : (
        <input ref={field as Ref<HTMLInputElement>} {...(props as ComponentProps<"input">)} {...shared} />
      )}
      {found.length > 0 && (
        <div
          id={list}
          role="listbox"
          className="absolute bottom-full left-0 z-40 mb-2 max-h-64 w-72 overflow-y-auto rounded-[16px] bg-popover p-1.5 shadow-float"
        >
          {found.map((code, index) => (
            <div
              key={code}
              role="option"
              tabIndex={-1}
              aria-selected={index === pick}
              onMouseDown={(event) => {
                event.preventDefault();
                take(code);
              }}
              className={cn(
                "flex h-9 cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 text-sm",
                index === pick && "bg-muted",
              )}
            >
              <span className="text-lg leading-none">{EMOJI.get(code)}</span>:{code}:
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
