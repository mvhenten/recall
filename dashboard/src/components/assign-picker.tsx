import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { cn } from "../lib";
import { sessionList } from "../session-queries";
import { Loading, Note, Problem } from "./parts";
import { Button } from "./ui/button";
import { NativeSelect } from "./ui/input";

export const AssignPicker = ({
  itemId,
  foreman,
  close,
  className,
}: {
  itemId: string;
  foreman: boolean;
  close: () => void;
  className?: string;
}) => {
  const sessions = useQuery(sessionList);
  const signedOut = useSignedOut();
  const [picked, setPicked] = useState("");
  const id = useId();
  const write = useMutation({
    mutationFn: (assignment: Schemas["ItemAssignment"]) =>
      settled(
        api.PUT("/dashboard/api/v2/work/items/{itemId}/assignment", {
          params: { path: { itemId } },
          body: { assignment },
        }),
      ),
  });
  if (sessions.isPending) return <Loading />;
  if (sessions.isError && !sessions.data) return <Problem error={sessions.error} />;
  const live = sessions.data.sessions;
  const sessionId = live.find(({ sessionId }) => `session:${sessionId}` === picked)?.sessionId;
  const assignment: Schemas["ItemAssignment"] | undefined = sessionId
    ? foreman
      ? { kind: "Foreman", sessionId }
      : { kind: "Owner", owner: { kind: "Session", sessionId } }
    : !foreman && picked === "you"
      ? { kind: "Owner", owner: { kind: "You" } }
      : undefined;
  const disabled = signedOut || write.isPending;
  return (
    <form
      className={cn("grid gap-3", className)}
      onSubmit={(event) => {
        event.preventDefault();
        if (assignment && !disabled) write.mutate(assignment, { onSuccess: close });
      }}
    >
      {sessions.isError && <Problem error={sessions.error} />}
      {write.isError && (
        <Note tone="bad">
          <span role="alert" className="wrap-anywhere">
            {write.error.message}
          </span>
        </Note>
      )}
      {foreman && live.length === 0 ? (
        <p className="text-muted-foreground">No live sessions can be assigned as foreman.</p>
      ) : (
        <>
          <div className="grid min-w-0 gap-1.5">
            <label htmlFor={id}>{foreman ? "Foreman" : "Owner"}</label>
            <NativeSelect
              id={id}
              className="h-11 max-w-full sm:h-9"
              value={picked}
              disabled={disabled}
              onChange={(event) => setPicked(event.target.value)}
            >
              <option value="" disabled>
                Choose {foreman ? "a session" : "an owner"}
              </option>
              {!foreman && <option value="you">You</option>}
              {live.map((session) => (
                <option key={session.sessionId} value={`session:${session.sessionId}`}>
                  {session.label || session.sessionId} · {session.hostLabel}
                </option>
              ))}
            </NativeSelect>
          </div>
          <Button type="submit" size="sm" className="h-11 justify-self-start sm:h-8" disabled={disabled || !assignment}>
            Assign
          </Button>
        </>
      )}
    </form>
  );
};
