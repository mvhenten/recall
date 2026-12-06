import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { AssignPicker } from "../components/assign-picker";
import { Composer } from "../components/composer";
import { Loading, Note, Problem } from "../components/parts";
import { Button } from "../components/ui/button";
import { NativeSelect } from "../components/ui/input";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";
import { MAX_INBOX_MESSAGE_BYTES } from "../limits";
import { sessionList } from "../session-queries";

const questionSubject = (title: string) => {
  // The inbox subject limit is 160 UTF-8 bytes, shorter than a work item title.
  const bytes = new Uint8Array(160);
  const { written } = new TextEncoder().encodeInto(title.trim(), bytes);
  return new TextDecoder().decode(bytes.subarray(0, written));
};

const AskForm = ({ item, close }: { item: Schemas["Item"]; close: () => void }) => {
  const sessions = useQuery(sessionList);
  const signedOut = useSignedOut();
  const id = useId();
  const [picked, setPicked] = useState("you");
  const { itemId, title } = item;
  const sessionId = sessions.data?.sessions.find(({ sessionId }) => `session:${sessionId}` === picked)?.sessionId;
  const target: Schemas["QuestionTarget"] | undefined = sessionId
    ? { kind: "Session", sessionId }
    : picked === "owner"
      ? { kind: "ItemOwner", itemId }
      : picked === "you"
        ? { kind: "You" }
        : undefined;
  const write = useMutation({
    mutationFn: (body: string) =>
      settled(
        api.POST("/dashboard/api/v2/inbox", {
          body: { kind: "question", sender: "You", subject: questionSubject(title), about: itemId, target, body },
        }),
      ),
  });

  if (sessions.isPending) return <Loading />;
  if (!sessions.data) return <Problem error={sessions.error} />;
  return (
    <Composer
      label="Question"
      placeholder="Write your question…"
      limit={MAX_INBOX_MESSAGE_BYTES}
      busy={write.isPending}
      disabled={!target}
      memory={`ask:${itemId}`}
      send={(body) => write.mutateAsync(body, { onSuccess: close })}
      submitLabel="Send question"
    >
      {sessions.error && <Problem error={sessions.error} />}
      {write.error && (
        <Note tone="bad">
          <span role="alert" className="wrap-anywhere">
            {write.error.message}
          </span>
        </Note>
      )}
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
          {sessions.data.sessions.map((session) => (
            <option key={session.sessionId} value={`session:${session.sessionId}`}>
              {session.label || session.sessionId} · {session.hostLabel}
            </option>
          ))}
        </NativeSelect>
      </div>
    </Composer>
  );
};

export const WorkItemActions = ({ item }: { item: Schemas["Item"] }) => {
  const [assigning, setAssigning] = useState(false);
  const [asking, setAsking] = useState(false);
  const foreman = item.kind === "Story";
  return (
    <>
      <Sheet open={assigning} onOpenChange={setAssigning}>
        <SheetTrigger asChild>
          <Button size="sm" variant="outline" className="h-11 sm:h-8">
            Assign
          </Button>
        </SheetTrigger>
        <SheetContent title={foreman ? "Assign a foreman" : "Assign an owner"} description={item.title}>
          <AssignPicker itemId={item.itemId} foreman={foreman} close={() => setAssigning(false)} />
        </SheetContent>
      </Sheet>
      <Sheet open={asking} onOpenChange={setAsking}>
        <SheetTrigger asChild>
          <Button size="sm" variant="outline" className="h-11 sm:h-8">
            Ask
          </Button>
        </SheetTrigger>
        <SheetContent title="Ask a question" description={item.title}>
          <AskForm item={item} close={() => setAsking(false)} />
        </SheetContent>
      </Sheet>
    </>
  );
};
