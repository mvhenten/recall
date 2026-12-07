import { useMutation } from "@tanstack/react-query";
import { PencilIcon } from "lucide-react";
import { type ReactNode, type Ref, useLayoutEffect, useRef, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { Composer } from "../components/composer";
import { Note, PageHeader } from "../components/parts";
import { Button } from "../components/ui/button";
import { fieldClass, Input, NativeSelect } from "../components/ui/input";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";
import { cn } from "../lib";

type Field = "title" | "statement" | "status";
export type ItemEditing = {
  field: Field | null;
  setField: (field: Field | null) => void;
};

const WriteProblem = ({ error }: { error: Error }) => (
  <div role="alert">
    <Note tone="bad">{error.message}</Note>
  </div>
);

type Option = { value: string; label: string };
type DraftInput = {
  label: string;
  value: string;
  save: (value: string) => Promise<unknown>;
  close: (restoreFocus: boolean) => void;
  options?: Option[];
  type?: "textarea";
  maxLength?: number;
};

const InlineEditor = ({ label, value, save, close, options, type, maxLength }: DraftInput) => {
  // Keep the value and version from when editing started, even if a live event updates the item.
  const [original] = useState(() => ({ value, save }));
  const [draft, setDraft] = useState(value);
  const form = useRef<HTMLFormElement>(null);
  const signedOut = useSignedOut();
  const write = useMutation({
    mutationFn: ({ value }: { value: string; restoreFocus: boolean }) => original.save(value),
    onSuccess: (_data, { restoreFocus }, _result, { client }) => {
      close(restoreFocus && !!form.current?.contains(document.activeElement));
      return client.invalidateQueries({ queryKey: ["pm", "work-board"] });
    },
  });

  useLayoutEffect(() => {
    form.current?.querySelector<HTMLElement>("input, textarea, select")?.focus({ preventScroll: true });
  }, []);

  const submit = (restoreFocus: boolean) => {
    if (write.isPending || signedOut) return;
    if (draft === original.value) {
      close(restoreFocus);
    } else if (draft.trim()) {
      write.mutate({ value: draft, restoreFocus });
    }
  };

  const field = { "aria-label": label, value: draft, required: true };
  return (
    <form
      ref={form}
      className="grid min-w-0 gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit(true);
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget) || (write.isError && draft === write.variables?.value))
          return;
        submit(false);
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          if (!write.isPending) close(true);
        } else if (
          event.key === "Enter" &&
          !event.shiftKey &&
          (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement)
        ) {
          event.preventDefault();
          submit(true);
        }
      }}
    >
      {options ? (
        <NativeSelect
          {...field}
          className="w-full min-w-0 max-sm:h-11 max-sm:text-base"
          onChange={(event) => {
            if (!write.isPending) setDraft(event.target.value);
          }}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      ) : type === "textarea" ? (
        <textarea
          {...field}
          className={cn(fieldClass, "min-h-24 resize-y py-2 max-sm:text-base")}
          readOnly={write.isPending}
          maxLength={maxLength}
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : (
        <Input
          {...field}
          className="max-sm:h-11 max-sm:text-base"
          readOnly={write.isPending}
          maxLength={maxLength}
          onChange={(event) => setDraft(event.target.value)}
        />
      )}
      {write.error && <WriteProblem error={write.error} />}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" className="max-sm:h-11" aria-disabled={write.isPending || signedOut}>
          {write.isPending ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="max-sm:h-11"
          disabled={write.isPending}
          onClick={() => close(true)}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
};

export const InlineEdit = ({
  editing,
  field,
  display,
  editable = true,
  headingRef,
  save,
  ...input
}: Omit<DraftInput, "close" | "save"> & {
  save?: DraftInput["save"];
  editing: ItemEditing;
  field: Field;
  display: ReactNode;
  editable?: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
}) => {
  const trigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const signedOut = useSignedOut();
  const active = editing.field === field;
  useLayoutEffect(() => {
    if (!active && returnFocus.current) {
      returnFocus.current = false;
      trigger.current?.focus({ preventScroll: true });
    }
  }, [active]);
  const close = (restoreFocus: boolean) => {
    returnFocus.current = restoreFocus;
    editing.setField(null);
  };
  const displayValue = active ? (
    <span className="sr-only">{display}</span>
  ) : editable && save ? (
    <button
      ref={trigger}
      type="button"
      aria-label={headingRef ? `Edit title: ${input.value}` : `Edit ${input.label.toLowerCase()}`}
      aria-disabled={signedOut || editing.field !== null}
      onClick={() => {
        if (!signedOut && editing.field === null) editing.setField(field);
      }}
      className="group cursor-pointer rounded-pm-sm text-left wrap-anywhere hover:underline underline-offset-2 max-sm:min-h-11"
    >
      {display}{" "}
      <PencilIcon
        aria-hidden="true"
        className="inline size-3 text-muted-foreground sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-visible:opacity-100"
      />
    </button>
  ) : (
    display
  );
  return (
    <>
      {headingRef ? (
        <PageHeader
          title={displayValue}
          headingRef={headingRef}
          headingId="work-item-title"
          className={active ? "sr-only" : "mb-2"}
        />
      ) : (
        displayValue
      )}
      {active && save && <InlineEditor {...input} save={save} close={close} />}
    </>
  );
};

export const patchItem = (itemId: string, patch: Schemas["ItemPatch"]) =>
  settled(
    api.PATCH("/api/v2/work/items/{itemId}", {
      params: { path: { itemId } },
      body: patch,
    }),
  );

const ReasonAction = ({
  action,
  to,
  send,
  busy,
  available,
}: {
  action: "Block" | "Drop";
  to: "Blocked" | "DoneDropped";
  send: (transition: Schemas["ItemTransition"]) => Promise<Schemas["Item"]>;
  busy: boolean;
  available: boolean;
}) => {
  const [open, setOpen] = useState(false);
  const write = useMutation({
    mutationFn: (reason: string) => send({ to, reason }),
    onSuccess: (_data, _variables, _result, { client }) => {
      setOpen(false);
      return client.invalidateQueries({ queryKey: ["pm", "work-board"] });
    },
  });
  if (!available && !open) return null;
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (write.isPending) return;
        write.reset();
        setOpen(next);
      }}
    >
      <SheetTrigger asChild>
        <Button type="button" size="sm" variant="ghost" disabled={busy} className="max-sm:h-11">
          {action}
        </Button>
      </SheetTrigger>
      <SheetContent title={`${action} item`} aria-describedby={undefined}>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const reason = new FormData(event.currentTarget).get("reason") as string;
            if (!write.isPending && reason.trim()) write.mutate(reason);
          }}
        >
          <label className="grid gap-1.5 text-sm" htmlFor={`item-${to}-reason`}>
            Reason
            <Input id={`item-${to}-reason`} name="reason" required maxLength={1000} readOnly={write.isPending} />
          </label>
          {write.error && <WriteProblem error={write.error} />}
          <Button type="submit" className="w-fit max-sm:h-11" disabled={write.isPending}>
            {action}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
};

export const ItemTransitions = ({
  item,
  editing,
  unblockRef,
}: {
  item: Schemas["Item"];
  editing: ItemEditing;
  unblockRef: Ref<HTMLButtonElement>;
}) => {
  const signedOut = useSignedOut();
  const send = (transition: Schemas["ItemTransition"]) =>
    settled(
      api.POST("/api/v2/work/items/{itemId}/transitions", {
        params: { path: { itemId: item.itemId } },
        body: transition,
      }),
    );
  const write = useMutation({
    mutationFn: send,
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm", "work-board"] }),
  });
  const state = item.state.state;

  const busy = signedOut || write.isPending || editing.field !== null;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-1">
        <ReasonAction action="Block" to="Blocked" busy={busy} send={send} available={state === "Open"} />
        {(state === "Open" || state === "Blocked") && (
          <Button
            ref={state === "Blocked" ? unblockRef : undefined}
            type="button"
            size="sm"
            variant="ghost"
            className={cn("max-sm:h-11", state === "Blocked" && "work-control-target")}
            disabled={busy}
            onClick={() => write.mutate({ to: state === "Open" ? "DoneMet" : "Open" })}
          >
            {state === "Open" ? "Meet" : "Unblock"}
          </Button>
        )}
        <ReasonAction
          action="Drop"
          to="DoneDropped"
          busy={busy}
          send={send}
          available={state === "Open" || state === "Blocked"}
        />
      </div>
      {write.error && <WriteProblem error={write.error} />}
    </div>
  );
};

export const ItemNote = ({ item, ownsItem }: { item: Schemas["Item"]; ownsItem: boolean }) => {
  const [kind, setKind] = useState<Schemas["NoteKind"]>();
  const selected = kind ?? (ownsItem ? "Choice" : "Supervisor");
  const write = useMutation({
    mutationFn: (text: string) =>
      settled(
        api.POST("/api/v2/work/items/{itemId}/notes", {
          params: { path: { itemId: item.itemId } },
          body: { kind: selected, text },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm", "work-board"] }),
  });
  return (
    <>
      {write.error && <WriteProblem error={write.error} />}
      <Composer
        memory={`item-note:${item.itemId}`}
        label="Note"
        placeholder="Write a note…"
        limit={20_000}
        busy={write.isPending}
        send={write.mutateAsync}
        submitLabel="Add note"
        actions={
          <NativeSelect
            aria-label="Note kind"
            value={selected}
            onChange={(event) => setKind(event.target.value as Schemas["NoteKind"])}
            className="h-11 sm:h-8"
            disabled={write.isPending}
          >
            <option>Supervisor</option>
            <option>Choice</option>
            <option>Decision</option>
          </NativeSelect>
        }
      />
    </>
  );
};
