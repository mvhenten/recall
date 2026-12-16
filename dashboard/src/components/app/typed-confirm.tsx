import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { typedMatches } from "@/lib/confirm.ts";

// A one-way action asks for friction: the reader types a word the action names before the button
// works. It sits where the action was, never in a modal.
export function TypedConfirm({
  word,
  action,
  disabled = false,
  onConfirm,
  onCancel,
}: {
  word: string;
  action: string;
  disabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState("");
  return (
    <form
      className="grid gap-2 rounded-lg border border-destructive/40 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (typedMatches(typed, word)) onConfirm();
      }}
    >
      <Field>
        <FieldLabel htmlFor={id}>
          Type <code className="rounded-sm bg-muted px-1">{word}</code> to confirm
        </FieldLabel>
        <Input id={id} value={typed} autoFocus autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
        <FieldDescription>This cannot be undone.</FieldDescription>
      </Field>
      <div className="flex gap-2">
        <Button type="submit" variant="destructive" size="sm" disabled={disabled || !typedMatches(typed, word)}>
          {action}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Keep it
        </Button>
      </div>
    </form>
  );
}
