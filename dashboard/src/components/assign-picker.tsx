import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { sessionList } from "../session-queries";
import { Loading, Note, Problem } from "./parts";
import { Button } from "./ui/button";
import { NativeSelect } from "./ui/input";

const sessionValue = (sessionId: string) => `session:${sessionId}`;

export const SessionOptions = ({
  picked,
  error,
  children,
}: {
  picked: string;
  error: Error | null;
  children: (options: ReactNode[], sessionId: string | undefined) => ReactNode;
}) => {
  const sessions = useQuery(sessionList);
  if (sessions.isPending) return <Loading />;
  if (!sessions.data) return <Problem error={sessions.error} />;
  const live = sessions.data.sessions;
  const sessionId = live.find((session) => sessionValue(session.sessionId) === picked)?.sessionId;
  const options = live.map((session) => (
    <option key={session.sessionId} value={sessionValue(session.sessionId)}>
      {session.label || session.sessionId} · {session.hostLabel}
    </option>
  ));

  return (
    <>
      {sessions.error && <Problem error={sessions.error} />}
      {error && (
        <Note tone="bad">
          <span role="alert" className="wrap-anywhere">
            {error.message}
          </span>
        </Note>
      )}
      {children(options, sessionId)}
    </>
  );
};

export const AssignPicker = ({ itemId, close }: { itemId: string; close: () => void }) => {
  const signedOut = useSignedOut();
  const [picked, setPicked] = useState("");
  const id = useId();
  const write = useMutation({
    mutationFn: (assignee: Schemas["Assignee"]) =>
      settled(
        api.PUT("/api/v2/work/items/{itemId}/assignment", {
          params: { path: { itemId } },
          body: { assignee },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm", "work-board"] }),
  });
  const disabled = signedOut || write.isPending;

  return (
    <SessionOptions picked={picked} error={write.error}>
      {(options, sessionId) => {
        const assignee: Schemas["Assignee"] | undefined = sessionId
          ? { kind: "Session", sessionId }
          : picked === "you"
            ? { kind: "You" }
            : undefined;

        return (
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (assignee && !disabled) write.mutate(assignee, { onSuccess: close });
            }}
          >
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={id}>Assignee</label>
              <NativeSelect
                id={id}
                className="h-11 max-w-full sm:h-9"
                value={assignee ? picked : ""}
                disabled={disabled}
                onChange={(event) => setPicked(event.target.value)}
              >
                <option value="" disabled>
                  Choose an assignee
                </option>
                <option value="you">You</option>
                {options}
              </NativeSelect>
            </div>
            <Button type="submit" size="sm" className="h-11 justify-self-start sm:h-8" disabled={disabled || !assignee}>
              Assign
            </Button>
          </form>
        );
      }}
    </SessionOptions>
  );
};
