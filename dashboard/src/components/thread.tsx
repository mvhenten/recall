import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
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

export const isOpen = (message: Message) => message.kind === "question" && !message.answerId && !message.withdrawnAt;

export const isClosedThread = ({ message, replies }: Schemas["InboxThread"]) =>
  !isOpen(message) && !replies.some(isOpen);

export const isParticipant = ({ readerRole }: Message) => readerRole === "Sender" || readerRole === "Target";

export const firstLine = ({ body, subject }: Message) => body.trim().split("\n", 1)[0] || subject;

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

const defaultOptions = ["Yes", "No"];

export const ThreadActions = ({ message, inline = false }: { message: Message; inline?: boolean }) => {
  const signedOut = useSignedOut();
  const id = message.id;
  const open = isOpen(message);
  const sender = message.readerRole === "Sender";
  const primary =
    open && message.readerRole === "Target" ? (message.target?.kind === "DriverSeat" ? "decide" : "answer") : null;
  const [mode, setMode] = useState<Exclude<Action, "withdraw"> | null>(inline ? null : (primary ?? "reply"));
  const modeLabel = { answer: "Answer", decide: "Decide", reply: "Reply" };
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
  });
  const canPost = isParticipant(message) && !message.withdrawnAt;
  const disabled = write.isPending || signedOut;
  const primaryLabel = primary ? modeLabel[primary] : "Answer";
  if (inline && !canPost && !write.isError && !write.isPending) return null;
  return (
    <div className="grid gap-2">
      {write.isError && (
        <Note tone="bad">
          <span role="alert" className="whitespace-pre-wrap wrap-anywhere">
            {write.error.message}
          </span>
        </Note>
      )}
      {!inline &&
        (message.withdrawnAt ? (
          <p className="text-muted-foreground">Withdrawn. This thread is closed.</p>
        ) : sender && open ? (
          <p className="text-muted-foreground">Waiting on {targetName(message.target)}.</p>
        ) : null)}
      {canPost && inline && (
        <div className="flex flex-wrap items-center gap-1">
          {primary &&
            (message.options?.length ? [...new Set(message.options)] : defaultOptions).map((body) => (
              <Button
                key={body}
                size="sm"
                variant="outline"
                className="h-auto min-h-11 max-w-full whitespace-normal text-left wrap-anywhere sm:min-h-7 sm:px-2"
                disabled={disabled}
                aria-label={`${primaryLabel}: ${body}`}
                onClick={() => write.mutate({ action: primary, body })}
              >
                {body}
              </Button>
            ))}
          {primary && (
            <Button
              size="sm"
              variant="ghost"
              className="h-11 sm:h-7 sm:px-2"
              aria-pressed={mode === primary}
              disabled={disabled}
              onClick={() => setMode(mode === primary ? null : primary)}
            >
              {primaryLabel}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="h-11 sm:h-7 sm:px-2"
            aria-pressed={mode === "reply"}
            disabled={disabled}
            onClick={() => setMode(mode === "reply" ? null : "reply")}
          >
            Reply
          </Button>
          {sender && open && mode === null && (
            <Button
              size="sm"
              variant="ghost"
              className="h-11 sm:h-7 sm:px-2"
              disabled={disabled}
              onClick={() => write.mutate({ action: "withdraw", body: "" })}
            >
              Withdraw
            </Button>
          )}
        </div>
      )}
      {mode && (canPost || write.isPending || write.isError) && (
        <Composer
          label={modeLabel[mode]}
          placeholder={mode === "decide" ? "Write a decision" : "Write a message"}
          memory={`recall-thread-${id}`}
          limit={MAX_INBOX_MESSAGE_BYTES}
          busy={write.isPending}
          disabled={!canPost || (mode !== "reply" && mode !== primary)}
          send={(body) => write.mutateAsync({ action: mode, body })}
          submitLabel={mode === "reply" ? "Send reply" : modeLabel[mode]}
          actions={
            sender &&
            open && (
              <Button
                className="h-11 sm:h-8"
                size="sm"
                variant="destructive"
                type="button"
                disabled={disabled}
                onClick={() => write.mutate({ action: "withdraw", body: "" })}
              >
                Withdraw
              </Button>
            )
          }
        >
          {!inline && canPost && (primary || mode !== "reply") && (
            <fieldset className="flex gap-1">
              <legend className="sr-only">Message action</legend>
              {primary && (
                <Button
                  size="sm"
                  variant="ghost"
                  type="button"
                  aria-pressed={mode === primary}
                  className="h-11 sm:h-8"
                  disabled={disabled}
                  onClick={() => setMode(primary)}
                >
                  {primaryLabel}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                type="button"
                aria-pressed={mode === "reply"}
                className="h-11 sm:h-8"
                disabled={disabled}
                onClick={() => setMode("reply")}
              >
                Reply
              </Button>
            </fieldset>
          )}
        </Composer>
      )}
    </div>
  );
};
