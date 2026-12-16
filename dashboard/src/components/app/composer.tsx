import { SendHorizonalIcon } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, type Ref, useState } from "react";
import { EmojiTextarea } from "@/components/app/emoji-textarea";
import { Button } from "@/components/ui/button";
import { useSignedOut } from "@/lib/api.ts";

// The last message each box sent, for the up arrow to bring back while the tab is open.
const lastSent = new Map<string, string>();

// A message box the way a chat app has one: Cmd+Enter sends, and the up arrow in an empty box brings
// back the last message sent from it, to change and send again. A refused send keeps the typing in
// the box and the caller says why it was refused.
export function Composer({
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
  fieldRef?: Ref<HTMLTextAreaElement>;
  memory: string;
}) {
  const [body, setBody] = useState("");
  const lapsed = useSignedOut();
  const tooLong = new TextEncoder().encode(body).byteLength > limit;
  const ready = body.trim() !== "" && !tooLong && !busy && !disabled && !lapsed;
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!ready) return;
    const sending = body;
    const sent = await send(sending).then(
      () => true,
      () => false,
    );
    if (!sent) return;
    lastSent.set(memory, sending);
    setBody((now) => (now === sending ? "" : now));
  };
  const key = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
      return;
    }
    const last = lastSent.get(memory);
    if (event.key === "ArrowUp" && body === "" && last !== undefined) {
      event.preventDefault();
      setBody(last);
    }
  };
  return (
    <form onSubmit={submit} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <EmojiTextarea
        ref={fieldRef}
        value={body}
        onValueChange={setBody}
        onKeyDown={key}
        rows={3}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={label}
        className="min-h-24 resize-y leading-relaxed"
      />
      {tooLong && (
        <p role="alert" className="text-sm text-destructive">
          A message holds at most {limit.toLocaleString("en-US")} bytes, and this one is longer.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <span className="ml-auto hidden text-xs text-faint sm:inline">
          Cmd+Enter sends · Up brings back the last one · : offers emoji
        </span>
        {actions}
        <Button type="submit" disabled={!ready}>
          {submitLabel ?? (
            <>
              <SendHorizonalIcon /> Send
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
