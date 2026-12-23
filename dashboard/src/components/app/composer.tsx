import { SendHorizonalIcon } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, type Ref, useState } from "react";
import { EmojiTextarea } from "@/components/app/emoji-textarea";
import { Button } from "@/components/ui/button";
import { useSignedOut } from "@/lib/api.ts";

// The last message each box sent, for the up arrow to bring back while the tab is open.
const lastSent = new Map<string, string>();

// A message box the way a chat app has one: Cmd+Enter sends, and the up arrow in an empty box brings
// back the last message sent from it, to change and send again. A refused send keeps the typing in
// the box and the caller says why it was refused. A closed box takes no more typing: it gives its
// reason, and stays only while it holds text to copy.
export function Composer({
  label,
  placeholder,
  limit,
  busy,
  disabled = false,
  closed,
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
  closed?: string;
  send: (body: string) => Promise<unknown>;
  submitLabel?: string;
  actions?: ReactNode;
  fieldRef?: Ref<HTMLTextAreaElement>;
  memory: string;
}) {
  const [body, setBody] = useState("");
  const lapsed = useSignedOut();
  const tooLong = new TextEncoder().encode(body).byteLength > limit;
  const ready = body.trim() !== "" && !tooLong && !busy && !disabled && !lapsed && closed === undefined;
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
  const reason = closed !== undefined && <p className="text-sm text-muted-foreground">{closed}</p>;
  if (reason && body === "") return reason;
  return (
    <form onSubmit={submit} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <EmojiTextarea
        ref={fieldRef}
        value={body}
        onValueChange={setBody}
        onKeyDown={key}
        rows={3}
        disabled={disabled}
        readOnly={closed !== undefined}
        placeholder={placeholder}
        aria-label={label}
        className="min-h-24 resize-y leading-relaxed"
      />
      {reason}
      {tooLong && (
        <p role="alert" className="text-sm text-destructive">
          Too long: at most {limit.toLocaleString("en-US")} bytes.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <span className="ml-auto hidden text-xs text-faint sm:inline">Cmd+Enter sends</span>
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
