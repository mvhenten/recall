import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { AssignPicker, SessionOptions } from "../components/assign-picker";
import { Composer } from "../components/composer";
import { Button } from "../components/ui/button";
import { NativeSelect } from "../components/ui/input";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";
import { MAX_INBOX_MESSAGE_BYTES } from "../limits";

const questionSubject = (title: string) => {
  // The inbox subject limit is 160 UTF-8 bytes, shorter than a work item title.
  const bytes = new Uint8Array(160);
  const { written } = new TextEncoder().encodeInto(title.trim(), bytes);
  return new TextDecoder().decode(bytes.subarray(0, written));
};

const AskForm = ({ item, close }: { item: Schemas["Item"]; close: () => void }) => {
  const signedOut = useSignedOut();
  const id = useId();
  const [picked, setPicked] = useState("you");
  const { itemId, title } = item;
  const write = useMutation({
    mutationFn: ({ body, target }: Pick<Schemas["InboxQuestionPost"], "body" | "target">) =>
      settled(
        api.POST("/dashboard/api/v2/inbox", {
          body: { kind: "question", sender: "You", subject: questionSubject(title), about: itemId, target, body },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["pm", "inbox"] }),
        client.invalidateQueries({ queryKey: ["pm", "decisions"] }),
      ]),
  });

  return (
    <SessionOptions picked={picked} error={write.error}>
      {(options, sessionId) => {
        const target: Schemas["QuestionTarget"] | undefined = sessionId
          ? { kind: "Session", sessionId }
          : picked === "owner"
            ? { kind: "ItemOwner", itemId }
            : picked === "you"
              ? { kind: "You" }
              : undefined;
        return (
          <div className="grid gap-3">
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={id}>Ask</label>
              <NativeSelect
                id={id}
                className="h-11 max-w-full sm:h-9"
                value={target ? picked : ""}
                disabled={write.isPending || signedOut}
                onChange={(event) => setPicked(event.target.value)}
              >
                {!target && (
                  <option value="" disabled>
                    Choose a recipient
                  </option>
                )}
                <option value="you">You</option>
                <option value="owner">{item.kind === "Story" ? "Item foreman" : "Item owner"}</option>
                {options}
              </NativeSelect>
            </div>
            <Composer
              label="Question"
              placeholder="Write your question…"
              limit={MAX_INBOX_MESSAGE_BYTES}
              busy={write.isPending}
              disabled={!target}
              memory={`ask:${itemId}`}
              send={(body) => write.mutateAsync({ body, target }, { onSuccess: close })}
              submitLabel="Send question"
            />
          </div>
        );
      }}
    </SessionOptions>
  );
};

export const AssignItemButton = ({ item }: { item: Schemas["Item"] }) => {
  const [open, setOpen] = useState(false);
  const foreman = item.kind === "Story";
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button size="sm" variant="outline" className="ml-2 h-11 sm:h-8">
          Assign
        </Button>
      </SheetTrigger>
      <SheetContent title={foreman ? "Assign a foreman" : "Assign an owner"} description={item.title}>
        <AssignPicker itemId={item.itemId} foreman={foreman} close={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
};

export const AskItemButton = ({ item }: { item: Schemas["Item"] }) => {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button size="sm" variant="outline" className="h-11 sm:h-8">
          Ask
        </Button>
      </SheetTrigger>
      <SheetContent title="Ask a question" description={item.title}>
        <AskForm item={item} close={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
};
