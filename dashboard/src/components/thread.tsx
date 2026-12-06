import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { moment } from "../format";
import { MAX_INBOX_MESSAGE_BYTES } from "../limits";
import { Composer } from "./composer";
import { Note } from "./parts";
import { type TriageCommand, useTriageCommands } from "./triage";
import { Button } from "./ui/button";

type Message = Schemas["InboxMessage"];
type Action = "answer" | "decide" | "reply" | "withdraw";

const targetName = (target: Message["target"]): string => {
  switch (target?.kind) {
    case "You":
      return "You";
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
const actionLabel = { answer: "Answer", decide: "Decide", reply: "Reply" };

const useThreadWrite = ({ id, subject }: Message) =>
  useMutation({
    mutationFn: async ({ action, body }: { action: Action; body: string }): Promise<unknown> => {
      const params = { path: { id } };
      if (action === "withdraw") return settled(api.POST("/dashboard/api/v2/inbox/{id}/withdraw", { params }));
      if (action === "decide") {
        return settled(api.PUT("/dashboard/api/v2/inbox/{id}/decision", { params, body: { text: body } }));
      }
      return settled(
        api.POST("/dashboard/api/v2/inbox", {
          body: { sender: "You", subject, body, reply_to: id, as: action },
        }),
      );
    },
  });

const WriteProblem = ({ error }: { error: Error }) => (
  <Note tone="bad">
    <span role="alert" className="whitespace-pre-wrap wrap-anywhere">
      {error.message}
    </span>
  </Note>
);

const optionCommands = (options: Message["options"], action: "answer" | "decide", send: (body: string) => void) => {
  const choices = options?.length ? [...new Set(options)] : defaultOptions;
  const buttons = choices.map((body, index) => ({
    body,
    label: `${actionLabel[action]}: ${body}`,
    keys: [
      ...(index < 6 ? [String(index + 1)] : []),
      ...(body.toLowerCase() === "yes" ? ["y"] : body.toLowerCase() === "no" ? ["n"] : []),
    ],
    run: () => send(body),
  }));
  const commands: TriageCommand[] = [
    ...buttons,
    ...defaultOptions.flatMap((body) =>
      choices.some((choice) => choice.toLowerCase() === body.toLowerCase())
        ? []
        : [{ label: `${actionLabel[action]}: ${body}`, keys: [body === "Yes" ? "y" : "n"], run: () => send(body) }],
    ),
  ];
  return { buttons, commands };
};

const OptionButtons = ({
  buttons,
  disabled,
}: Pick<ReturnType<typeof optionCommands>, "buttons"> & { disabled: boolean }) =>
  buttons.map(({ body, label, run }) => (
    <Button
      key={body}
      size="sm"
      variant="outline"
      className="h-auto min-h-11 max-w-full whitespace-normal text-left wrap-anywhere sm:min-h-7 sm:px-2"
      disabled={disabled}
      aria-label={label}
      onClick={run}
    >
      {body}
    </Button>
  ));

export const ThreadOptions = ({
  message,
  active,
  onPick,
}: {
  message: Message;
  active: boolean;
  onPick: () => void;
}) => {
  const write = useThreadWrite(message);
  const signedOut = useSignedOut();
  const disabled = write.isPending || signedOut;
  const options = optionCommands(message.options, "answer", (body) => {
    onPick();
    write.mutate({ action: "answer", body });
  });
  useTriageCommands(active && !disabled ? options.commands : []);
  return (
    <div className="grid gap-2 pb-1.5 pl-9">
      {write.isError && <WriteProblem error={write.error} />}
      <div className="flex flex-wrap gap-1">
        <OptionButtons {...options} disabled={disabled} />
      </div>
    </div>
  );
};

export type ThreadIntent = { key: string; done: () => void };

export const decisionCommands = (run: (key: string) => void): TriageCommand[] =>
  ["y", "n", "1", "2", "3", "4", "5", "6", "r"].map((key) => ({
    label: key === "y" ? "Decide: Yes" : key === "n" ? "Decide: No" : key === "r" ? "Reply" : `Pick option ${key}`,
    keys: [key],
    run: () => run(key),
  }));

export const ThreadActions = ({
  message,
  decision = false,
  active,
  rowOptions = false,
  intent,
}: {
  message: Message;
  decision?: boolean;
  active: boolean;
  rowOptions?: boolean;
  intent?: ThreadIntent;
}) => {
  const signedOut = useSignedOut();
  const open = isOpen(message);
  const sender = message.readerRole === "Sender";
  const target = message.readerRole === "Target";
  const primary = open && (decision ? "decide" : target ? "answer" : null);
  const [reply, setReply] = useState(false);
  const field = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  const handled = useRef<ThreadIntent>(undefined);
  const mode = primary && !reply ? primary : "reply";
  const write = useThreadWrite(message);
  const canPost = (isParticipant(message) || (decision && open)) && !message.withdrawnAt;
  const disabled = write.isPending || signedOut;
  const options = primary
    ? optionCommands(message.options, primary, (body) => write.mutate({ action: primary, body }))
    : undefined;
  const startReply = () => {
    setReply(true);
    field.current?.focus();
  };
  const withdraw = () => write.mutate({ action: "withdraw", body: "" });
  const commands: TriageCommand[] =
    canPost && !disabled
      ? [
          ...(options?.commands ?? []),
          { label: "Reply", keys: ["r"], run: startReply },
          ...(sender && open ? [{ label: "Withdraw", keys: ["w"], run: withdraw }] : []),
        ]
      : [];
  useTriageCommands(active ? commands.filter(({ label }) => !rowOptions || !label.startsWith("Answer:")) : []);
  useEffect(() => {
    if (!intent || handled.current === intent) return;
    handled.current = intent;
    commands.find(({ keys }) => keys?.includes(intent.key))?.run();
    intent.done();
  });
  return (
    <div className="grid gap-2">
      {write.isError && <WriteProblem error={write.error} />}
      {message.withdrawnAt ? (
        <p className="text-muted-foreground">Withdrawn. This thread is closed.</p>
      ) : sender && open ? (
        <p className="text-muted-foreground">Waiting on {targetName(message.target)}.</p>
      ) : null}
      {canPost && (primary || (sender && open)) && (
        <div className="flex flex-wrap items-center gap-1">
          {primary && options && (
            <>
              <OptionButtons {...options} disabled={disabled} />
              <Button
                size="sm"
                variant="ghost"
                className="h-11 sm:h-8"
                aria-pressed={mode === primary}
                disabled={disabled}
                onClick={() => setReply(false)}
              >
                {actionLabel[primary]}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-11 sm:h-8"
                aria-pressed={mode === "reply"}
                disabled={disabled}
                onClick={startReply}
              >
                Reply
              </Button>
            </>
          )}
          {sender && open && (
            <Button size="sm" variant="destructive" className="h-11 sm:h-8" disabled={disabled} onClick={withdraw}>
              Withdraw
            </Button>
          )}
        </div>
      )}
      {(canPost || write.isPending || write.isError) && (
        <Composer
          fieldRef={field}
          label={actionLabel[mode]}
          placeholder={mode === "decide" ? "Write a decision" : "Write a message"}
          memory={`recall-thread-${message.id}`}
          limit={MAX_INBOX_MESSAGE_BYTES}
          busy={write.isPending}
          disabled={!canPost}
          send={(body) => write.mutateAsync({ action: mode, body })}
          submitLabel={mode === "reply" ? "Send reply" : actionLabel[mode]}
        />
      )}
    </div>
  );
};
