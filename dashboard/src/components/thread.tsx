import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiFailure, api, type Schemas, settled, useSignedOut } from "../api";
import { decisionQueue } from "../decision-queries";
import { moment } from "../format";
import { MAX_INBOX_MESSAGE_BYTES } from "../limits";
import { Composer } from "./composer";
import { Note } from "./parts";
import { Button } from "./ui/button";

type Message = Schemas["InboxMessage"];
type Action = "answer" | "decide" | "reply" | "withdraw";

const targetName = (target: Message["target"]): string => {
  switch (target?.kind) {
    case "You":
      return "You";
    case "DriverSeat":
      return "Driver seat";
    case "ChatAgent":
      return target.clientName;
    case "Session":
      return target.sessionId;
    case "ItemOwner":
      return "Item owner";
    default:
      return "Unknown target";
  }
};

export const isOpen = (message: Message) => !message.answerId && !message.withdrawnAt;

export const ThreadConversation = ({ message, replies }: Schemas["InboxThread"]) => {
  const answer = replies.find((reply) => reply.id === message.answerId);
  const messages = [message, ...(answer ? [answer] : []), ...replies.filter((reply) => reply.id !== message.answerId)];
  return (
    <ol className="divide-y divide-border border-y border-border">
      {messages.map((entry) => (
        <li key={entry.id} className="grid gap-1.5 py-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-pm-label wrap-anywhere">{entry.sender}</span>
            <span className="text-muted-foreground wrap-anywhere">
              {entry === message ? `to ${targetName(message.target)}` : entry === answer ? "Answer" : "Reply"}
            </span>
            <time className="ml-auto text-muted-foreground" dateTime={new Date(entry.createdAt).toISOString()}>
              {moment(entry.createdAt)}
            </time>
          </div>
          <p className="whitespace-pre-wrap wrap-anywhere">{entry.body}</p>
          {entry.link && (
            <a className="text-link wrap-anywhere hover:underline" href={entry.link}>
              {entry.link}
            </a>
          )}
        </li>
      ))}
    </ol>
  );
};

export const ThreadActions = ({
  message,
  sender = false,
  participant,
  driver = false,
}: {
  message: Message;
  sender?: boolean;
  participant: boolean;
  driver?: boolean;
}) => {
  const signedOut = useSignedOut();
  const client = useQueryClient();
  const [reply, setReply] = useState(false);
  const id = message.id;
  const open = isOpen(message);
  const primary = open && (driver ? "decide" : message.target?.kind === "You" ? "answer" : null);
  const action = primary && !reply ? primary : "reply";
  const write = useMutation({
    mutationFn: async ({ action, body }: { action: Action; body: string }) => {
      const params = { path: { id } };
      if (action === "withdraw") {
        await settled(api.POST("/dashboard/api/v2/inbox/{id}/withdraw", { params }));
      } else if (action === "decide") {
        await settled(api.PUT("/dashboard/api/v2/inbox/{id}/decision", { params, body: { text: body } }));
      } else {
        await settled(
          api.POST("/dashboard/api/v2/inbox", {
            body: { sender: "You", subject: message.subject, body, reply_to: id, as: action },
          }),
        );
      }
    },
    onError: (error) => {
      if (error instanceof ApiFailure && error.status === 403 && message.target?.kind === "DriverSeat") {
        void client.refetchQueries({ queryKey: decisionQueue.queryKey });
      }
    },
  });
  const canPost = participant && !message.withdrawnAt;
  const label = { decide: "Decide", answer: "Answer", reply: "Reply" }[action];
  return (
    <div className="grid gap-3">
      {write.isError && (
        <Note tone="bad">
          <span role="alert" className="whitespace-pre-wrap wrap-anywhere">
            {write.error.message}
          </span>
        </Note>
      )}
      {message.withdrawnAt ? (
        <p className="text-muted-foreground">Withdrawn. This thread is closed.</p>
      ) : sender && open && message.target?.kind !== "You" ? (
        <p className="text-muted-foreground">Waiting on {targetName(message.target)}.</p>
      ) : null}
      {(canPost || write.isPending || write.isError) && (
        <Composer
          label={label}
          placeholder={action === "decide" ? "Write a decision" : "Write a message"}
          memory={`recall-thread-${id}`}
          limit={MAX_INBOX_MESSAGE_BYTES}
          busy={write.isPending}
          disabled={!canPost}
          send={(body) => write.mutateAsync({ action, body })}
          submitLabel={action === "reply" && primary ? "Send reply" : label}
          actions={
            sender &&
            open && (
              <Button
                className="h-11 sm:h-8"
                size="sm"
                variant="destructive"
                type="button"
                disabled={write.isPending || signedOut}
                onClick={() => write.mutate({ action: "withdraw", body: "" })}
              >
                Withdraw
              </Button>
            )
          }
        >
          {primary && canPost && (
            <fieldset className="flex gap-1">
              <legend className="sr-only">Message action</legend>
              {[
                { label: primary === "decide" ? "Decision" : "Answer", reply: false },
                { label: "Reply", reply: true },
              ].map((mode) => (
                <Button
                  key={mode.label}
                  type="button"
                  size="sm"
                  variant={mode.reply === reply ? "outline" : "ghost"}
                  className="h-11 sm:h-8"
                  aria-pressed={mode.reply === reply}
                  disabled={write.isPending}
                  onClick={() => setReply(mode.reply)}
                >
                  {mode.label}
                </Button>
              ))}
            </fieldset>
          )}
        </Composer>
      )}
    </div>
  );
};
