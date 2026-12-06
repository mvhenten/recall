import { SendHorizonalIcon } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, useState } from "react";
import { EmojiField } from "../emoji";
import { cn } from "../lib";
import { Button } from "./ui/button";
import { fieldClass } from "./ui/input";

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
  children,
  memory,
}: {
  label: string;
  placeholder: string;
  limit: number;
  busy: boolean;
  disabled?: boolean;
  send: (body: string) => Promise<unknown>;
  children?: ReactNode;
  memory: string;
}) => {
  const [body, setBody] = useState("");
  const tooLong = new TextEncoder().encode(body).byteLength > limit;
  const ready = body.trim() !== "" && !tooLong && !busy && !disabled;
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!ready) return;
    // A refused send keeps the typing in the box; the page says why it was refused.
    const sent = await send(body).then(
      () => true,
      () => false,
    );
    if (!sent) return;
    sessionStorage.setItem(memory, body);
    setBody("");
  };
  const key = (event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
      return;
    }
    if (event.key === "ArrowUp" && body === "") {
      const last = sessionStorage.getItem(memory);
      if (last !== null) {
        event.preventDefault();
        setBody(last);
      }
    }
  };
  return (
    <form onSubmit={submit} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      {children}
      <EmojiField
        multiline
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
        <Button type="submit" disabled={!ready}>
          <SendHorizonalIcon />
          Send
        </Button>
      </div>
    </form>
  );
};
