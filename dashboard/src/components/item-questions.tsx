import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { age, partyName } from "../format";
import { cn } from "../lib";
import { MAX_INBOX_MESSAGE_BYTES } from "../limits";
import { AnswerOptions } from "./answer-options";
import { Composer } from "./composer";
import { Note } from "./parts";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

type Question = Schemas["ItemQuestion"];
type NameOf = (party: Schemas["Party"]) => string;

const QuestionAge = ({ at }: { at: number }) => (
  <time className="ml-auto text-xs text-muted-foreground" dateTime={new Date(at).toISOString()}>
    {age(at, Date.now())} ago
  </time>
);

const OpenQuestion = ({ itemId, question, nameOf }: { itemId: string; question: Question; nameOf: NameOf }) => {
  const { questionId, asker, target, text, options, askedAt } = question;
  const canAnswer = target.kind === "You";
  const [writing, setWriting] = useState(false);
  const field = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  const signedOut = useSignedOut();
  const write = useMutation({
    mutationFn: async (text?: string) => {
      const params = { path: { itemId, questionId } };
      return text === undefined
        ? settled(api.POST("/api/v2/work/items/{itemId}/questions/{questionId}/withdraw", { params, body: {} }))
        : settled(api.PUT("/api/v2/work/items/{itemId}/questions/{questionId}/answer", { params, body: { text } }));
    },
  });
  const disabled = signedOut || write.isPending || write.isSuccess;
  useEffect(() => {
    if (writing) field.current?.focus();
  }, [writing]);

  return (
    <article
      id={`question-${questionId}`}
      aria-label={`Question from ${nameOf(asker)}`}
      className={cn(
        "grid min-w-0 rounded-pm-sm border border-border px-4 py-3 sm:px-5",
        canAnswer ? "gap-3 bg-card shadow-soft sm:py-5" : "gap-2 border-dashed",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {asker.kind === "Session" ? (
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId: asker.sessionId }}
            className="font-pm-label text-link wrap-anywhere hover:underline"
          >
            {nameOf(asker)}
          </Link>
        ) : (
          <span className="font-pm-label wrap-anywhere">{nameOf(asker)}</span>
        )}
        <span className="text-muted-foreground wrap-anywhere">to {nameOf(target)}</span>
        <QuestionAge at={askedAt} />
      </div>
      <p className={cn("whitespace-pre-wrap wrap-anywhere", !canAnswer && "text-muted-foreground")}>{text}</p>
      {write.error && (
        <div role="alert" className="wrap-anywhere">
          <Note tone="bad">{write.error.message}</Note>
        </div>
      )}
      {canAnswer ? (
        <>
          {options.length > 0 && (
            <fieldset className="grid min-w-0 gap-1.5" aria-label="Options">
              <AnswerOptions options={options} numbered disabled={disabled} send={(choice) => write.mutate(choice)} />
            </fieldset>
          )}
          {writing || options.length === 0 ? (
            <Composer
              label={`Answer ${nameOf(asker)}`}
              placeholder={options.length ? "Answer in your own words…" : "Write your answer…"}
              limit={MAX_INBOX_MESSAGE_BYTES}
              memory={`answer:${questionId}`}
              busy={write.isPending}
              disabled={write.isSuccess}
              fieldRef={field}
              send={write.mutateAsync}
              submitLabel="Answer"
            />
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="w-fit max-sm:h-11"
              disabled={disabled}
              onClick={() => setWriting(true)}
            >
              Answer in your own words
            </Button>
          )}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="whitespace-normal wrap-anywhere">Waiting for {nameOf(target)}</Badge>
          {asker.kind === "You" && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ml-auto max-sm:h-11"
              disabled={disabled}
              onClick={() => write.mutate(undefined)}
            >
              Withdraw
            </Button>
          )}
        </div>
      )}
    </article>
  );
};

export const ItemQuestions = ({
  itemId,
  questions,
  openCount,
  sessionName,
  focus,
}: {
  itemId: string;
  questions: Question[];
  openCount: number;
  sessionName: (id: string) => string;
  focus: boolean;
}) => {
  const open = questions.filter(({ answer }) => answer === null);
  const addressedToYou = open.filter(({ target }) => target.kind === "You");
  const waiting = open.filter(({ target }) => target.kind !== "You");
  const answered = questions.flatMap((question) => (question.answer ? [{ ...question, answer: question.answer }] : []));
  const history = useRef<HTMLDetailsElement>(null);
  const previous = useRef(answered.length);
  const heading = useRef<HTMLHeadingElement>(null);
  const visible = questions.length > 0 || openCount > 0;
  const nameOf: NameOf = (party) => (party.kind === "Session" ? sessionName(party.sessionId) : partyName(party));

  useEffect(() => {
    if (history.current && answered.length > previous.current) history.current.open = true;
    previous.current = answered.length;
  }, [answered.length]);

  useLayoutEffect(() => {
    if (!focus || !visible) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [focus, visible]);

  if (!visible) return null;
  return (
    <section id="questions" aria-labelledby="questions-title" className="grid min-w-0 gap-3 border-t pt-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2
          id="questions-title"
          tabIndex={-1}
          ref={heading}
          className="scroll-mt-4 font-pm-heading leading-pm-title tracking-pm-title"
        >
          Questions
        </h2>
        {addressedToYou.length > 0 && <Badge tone="accent">{addressedToYou.length} for you</Badge>}
      </div>
      {open.length === 0 && (
        <p className="text-muted-foreground">
          {openCount > 0
            ? `${openCount} open ${openCount === 1 ? "question" : "questions"} on descendants.`
            : "Nothing is waiting on an answer."}
        </p>
      )}
      {[...addressedToYou, ...waiting].map((question) => (
        <OpenQuestion key={question.questionId} itemId={itemId} question={question} nameOf={nameOf} />
      ))}
      {answered.length > 0 && (
        <details ref={history} className="rounded-pm-sm border border-border">
          <summary className="min-h-11 cursor-pointer px-4 py-3 font-pm-label sm:min-h-9 sm:py-2">
            Answered <span className="text-muted-foreground">· {answered.length}</span>
          </summary>
          <ul className="divide-y divide-border border-t border-border px-4">
            {answered.map(({ questionId, asker, target, text, askedAt, answer }) => (
              <li key={questionId} className="grid gap-1.5 py-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                  <span className="wrap-anywhere">{nameOf(asker)} asked</span>
                  <QuestionAge at={askedAt} />
                </div>
                <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{text}</p>
                <div className="tint grid gap-1 rounded-md px-3.5 py-2.5 [--c:var(--good)]">
                  <span className="text-xs wrap-anywhere">
                    {nameOf(answer.by)} answered {age(answer.at, Date.now())} ago
                    {target.kind === "You" && " · recorded as a decision"}
                  </span>
                  <p className="whitespace-pre-wrap wrap-anywhere text-foreground">{answer.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
};
