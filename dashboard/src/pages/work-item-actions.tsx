import { useMutation } from "@tanstack/react-query";
import { type Ref, useId, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { AssignPicker, SessionOptions } from "../components/assign-picker";
import { Composer } from "../components/composer";
import { Button } from "../components/ui/button";
import { NativeSelect } from "../components/ui/input";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";
import { MAX_QUESTION_TEXT_BYTES } from "../limits";

const AskForm = ({ item, close }: { item: Schemas["Item"]; close: () => void }) => {
  const signedOut = useSignedOut();
  const id = useId();
  const [picked, setPicked] = useState("you");
  const { itemId } = item;
  const write = useMutation({
    mutationFn: (body: Schemas["AskInput"]) =>
      settled(
        api.POST("/api/v2/work/items/{itemId}/questions", {
          params: { path: { itemId } },
          body,
        }),
      ),
  });

  return (
    <SessionOptions picked={picked} error={write.error}>
      {(options, sessionId) => {
        const target: Schemas["AskInput"]["target"] = sessionId
          ? { kind: "Session", sessionId }
          : picked === "owner"
            ? { kind: "ItemOwner" }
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
              limit={MAX_QUESTION_TEXT_BYTES}
              busy={write.isPending}
              disabled={!target}
              memory={`ask:${itemId}`}
              send={(text) => write.mutateAsync({ text, target }, { onSuccess: close })}
              submitLabel="Send question"
            />
          </div>
        );
      }}
    </SessionOptions>
  );
};

export const AssignItemButton = ({ item, buttonRef }: { item: Schemas["Item"]; buttonRef: Ref<HTMLButtonElement> }) => {
  const [open, setOpen] = useState(false);
  const foreman = item.kind === "Story";
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button ref={buttonRef} size="sm" variant="outline" className="work-control-target ml-2 h-11 sm:h-8">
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
