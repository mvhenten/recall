import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useSignedOut } from "@/lib/api.ts";

// A field that saves when it loses focus and shows nothing on success. While a save runs it looks
// unsaved; a failed save shows on the field, with a Retry that sends the same text again.
export function SaveField({
  label,
  description,
  value,
  placeholder,
  multiline = false,
  required = false,
  className,
  save,
}: {
  label: ReactNode;
  description?: string;
  value: string;
  placeholder?: string;
  multiline?: boolean;
  required?: boolean;
  className?: string;
  save: (text: string) => Promise<unknown>;
}) {
  const id = useId();
  const [text, setText] = useState(value);
  const signedOut = useSignedOut();
  const mutation = useMutation({ mutationFn: save });
  const send = (next: string): void => {
    if (next === value || (required && next.trim() === "")) return;
    mutation.mutate(next);
  };
  const Control = multiline ? Textarea : Input;
  return (
    <Field className={cn(className)} data-invalid={mutation.isError || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Control
        id={id}
        value={text}
        placeholder={placeholder}
        disabled={signedOut}
        aria-invalid={mutation.isError || undefined}
        className={cn(mutation.isPending && "opacity-60")}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => send(text)}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {mutation.isError && (
        <FieldError className="flex flex-wrap items-center gap-2">
          {mutation.error.message}. Nothing was saved.
          <Button size="xs" variant="secondary" onClick={() => send(text)}>
            Retry
          </Button>
        </FieldError>
      )}
    </Field>
  );
}
