import { SendHorizonalIcon } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, type Ref, useState } from "react";
import { useSignedOut } from "../api";
import { EmojiField } from "../emoji";
import { cn } from "../lib";
import { Button } from "./ui/button";
import { fieldClass } from "./ui/input";

// The last message each box sent, for ↑ to bring back while the tab is open.
const lastSent = new Map<string, string>();

// A message box the way a chat app has one: ⌘Enter sends, ":" offers emoji, and ↑ in an empty box
// brings back the last message sent from it, to change and send again. Nothing recall sends can be
// edited once it is out, so "edit" here is a corrected copy, never a rewrite of the one delivered.
export const Composer = ({
  label,
  placeholder,
  limit,
  busy,
  disabled = false,
  send,
  memory,
  submitLabel,
  actions,
  fieldRef,
}: {
  label: string;
  placeholder: string;
  limit: number;
  busy: boolean;
  disabled?: boolean;
  send: (body: string) => Promise<unknown>;
  submitLabel?: string;
  actions?: ReactNode;
  fieldRef?: Ref<HTMLTextAreaElement | HTMLInputElement | null>;
  memory: string;
}) => {
  const [body, setBody] = useState("");
  const lapsed = useSignedOut();
  const tooLong = new TextEncoder().encode(body).byteLength > limit;
  const ready = body.trim() !== "" && !tooLong && !busy && !disabled && !lapsed;
  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    // A refused send keeps the typing in the box; the page says why it was refused.
    const sending = body;
    const sent = await send(sending).then(
      () => true,
      () => false,
    );
    if (!sent) return;
    lastSent.set(memory, sending);
    // The reader may have typed on while it was in flight; only the text that was sent is cleared.
    setBody((now) => (now === sending ? "" : now));
  };
  const key = (event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
      return;
    }
    if (event.key === "ArrowUp" && body === "") {
      const last = lastSent.get(memory);
      if (last !== undefined) {
        event.preventDefault();
        setBody(last);
      }
    }
  };
  return (
    <form onSubmit={onSubmit} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <EmojiField
        multiline
        ref={fieldRef}
        value={body}
        onValue={setBody}
        onKeyDown={key}
        rows={4}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={label}
        className={cn(fieldClass, "min-h-28 resize-y py-3 leading-relaxed")}
      />
      {tooLong && (
        <p className="text-sm text-destructive">
          A message holds at most {limit.toLocaleString("en-US")} bytes, and this one is longer.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <span className="ml-auto hidden text-xs text-faint sm:inline">⌘Enter sends · ↑ brings back the last one</span>
        {actions}
        <Button type="submit" disabled={!ready} className="h-11 sm:h-8">
          {submitLabel ?? (
            <>
              <SendHorizonalIcon /> Send
            </>
          )}
        </Button>
      </div>
    </form>
  );
};
