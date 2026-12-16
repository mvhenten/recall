import { cn } from "cn";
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
import { Textarea } from "@/components/ui/textarea";
import { type Asked, completed, EMOJI, matching, typing } from "@/lib/emoji.ts";

// A text box that offers emoji as the reader types ":" and a few letters of a name. Up and down pick,
// Enter or Tab takes, Escape lets the typing stand. A key the list does not take goes to the box's own
// handler, so a composer keeps its own shortcuts.
export function EmojiTextarea({
  value,
  onValueChange,
  onKeyDown,
  ref,
  className,
  ...props
}: Omit<ComponentProps<"textarea">, "value" | "ref" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
  ref?: Ref<HTMLTextAreaElement | null>;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => field.current as HTMLTextAreaElement);
  const list = useId();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [pick, setPick] = useState(0);
  const found = asked === null ? [] : matching(asked.query);

  const take = (code: string): void => {
    if (asked === null) return;
    const done = completed(value, asked, code);
    onValueChange(done.text);
    setAsked(null);
    requestAnimationFrame(() => field.current?.setSelectionRange(done.caret, done.caret));
  };
  const change = (event: ChangeEvent<HTMLTextAreaElement>): void => {
    onValueChange(event.target.value);
    setAsked(typing(event.target.value, event.target.selectionStart));
    setPick(0);
  };
  const key = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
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
  return (
    <div className="relative min-w-0">
      <Textarea
        ref={field}
        {...props}
        value={value}
        onChange={change}
        onKeyDown={key}
        onBlur={() => setAsked(null)}
        role="combobox"
        aria-expanded={found.length > 0}
        aria-controls={list}
        aria-autocomplete="list"
        className={className}
      />
      {found.length > 0 && (
        <div
          id={list}
          role="listbox"
          aria-label="Emoji"
          className="absolute bottom-full left-0 z-40 mb-2 max-h-64 w-72 overflow-y-auto rounded-lg bg-popover p-1.5 shadow-float"
        >
          {found.map((code, index) => (
            <button
              key={code}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={index === pick}
              onMouseDown={(event) => {
                event.preventDefault();
                take(code);
              }}
              className={cn(
                "flex h-9 w-full items-center gap-2.5 rounded-sm px-2.5 text-left text-sm",
                index === pick && "bg-muted",
              )}
            >
              <span className="text-lg leading-none">{EMOJI.get(code)}</span>:{code}:
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
