import { useMutation } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { type Ref, useEffect, useRef, useState } from "react";
import { Composer } from "@/components/app/composer";
import { singleKey } from "@/components/app/keys.ts";
import { Tag } from "@/components/app/parts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api, type Schemas, settled, useSignedOut } from "@/lib/api.ts";
import { age, partyName } from "@/lib/format.ts";
import { MAX_QUESTION_TEXT_BYTES } from "@/lib/limits.ts";

type Question = Schemas["ItemQuestion"];
type NameOf = (party: Schemas["Party"]) => string;

const QuestionAge = ({ at }: { at: number }) => (
  <time className="ml-auto text-xs text-muted-foreground" dateTime={new Date(at).toISOString()}>
    {age(at, Date.now())} ago
  </time>
);

type CardProps = { itemId: string; question: Question; nameOf: NameOf; ref?: Ref<HTMLElement>; keys?: boolean };

const QuestionHeader = ({ question: { asker, target, askedAt }, nameOf }: Pick<CardProps, "question" | "nameOf">) => (
  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
    {asker.kind === "Session" ? (
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: asker.sessionId }}
        className="font-label text-link wrap-anywhere hover:underline"
      >
        {nameOf(asker)}
      </Link>
    ) : (
      <span className="font-label wrap-anywhere">{nameOf(asker)}</span>
    )}
    <span className="text-muted-foreground wrap-anywhere">to {nameOf(target)}</span>
    <QuestionAge at={askedAt} />
  </div>
);

const Failure = ({ error }: { error: Error }) => (
  <Alert variant="destructive">
    <AlertDescription className="wrap-anywhere">{error.message}</AlertDescription>
  </Alert>
);

const AnswerCard = ({ itemId, question, nameOf, ref, keys = false }: CardProps) => {
  const { questionId, asker, text, options } = question;
  const [writing, setWriting] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const signedOut = useSignedOut();
  const answer = useMutation({
    mutationFn: (text: string) =>
      settled(
        api.PUT("/api/v2/work/items/{itemId}/questions/{questionId}/answer", {
          params: { path: { itemId, questionId } },
          body: { text },
        }),
      ),
  });
  const disabled = signedOut || answer.isPending || answer.isSuccess;
  useEffect(() => {
    if (writing) field.current?.focus();
  }, [writing]);
  useEffect(() => {
    if (!keys || disabled) return;
    const press = (event: KeyboardEvent) => {
      const pressed = singleKey(event);
      const choice = pressed !== undefined && /^[1-9]$/.test(pressed) ? options[Number(pressed) - 1] : undefined;
      if (choice !== undefined) {
        event.preventDefault();
        answer.mutate(choice);
      } else if (pressed === "r") {
        event.preventDefault();
        setWriting(true);
      }
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [keys, disabled, options, answer]);

  return (
    <article
      id={`question-${questionId}`}
      ref={ref}
      tabIndex={-1}
      aria-label={`Question from ${nameOf(asker)}`}
      className="grid min-w-0 gap-3 rounded-lg bg-card p-4 shadow-soft"
    >
      <QuestionHeader question={question} nameOf={nameOf} />
      <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>
      {answer.error && <Failure error={answer.error} />}
      {options.length > 0 && (
        <fieldset className="grid min-w-0 gap-1.5" aria-label="Options">
          {options.map((option, index) => (
            <Button
              // biome-ignore lint/suspicious/noArrayIndexKey: Offered positions are fixed and texts can repeat.
              key={`${index}:${option}`}
              type="button"
              variant="outline"
              className="grid h-auto min-h-9 w-full max-w-full grid-cols-[auto_minmax(0,1fr)] justify-start gap-3 px-3 py-2 text-left whitespace-normal wrap-anywhere"
              disabled={disabled}
              aria-label={`Answer ${index + 1}: ${option}`}
              onClick={() => answer.mutate(option)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-6 place-items-center rounded-full text-xs",
                  index === 0 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                )}
              >
                {index + 1}
              </span>
              <span className="wrap-anywhere">
                {option}
                {index === 0 && (
                  <Tag color="--fabric-accent" className="ml-2">
                    Recommended
                  </Tag>
                )}
              </span>
            </Button>
          ))}
        </fieldset>
      )}
      {writing || options.length === 0 ? (
        <Composer
          label={`Answer ${nameOf(asker)}`}
          placeholder={options.length ? "Answer in your own words…" : "Write your answer…"}
          limit={MAX_QUESTION_TEXT_BYTES}
          memory={`answer:${questionId}`}
          busy={answer.isPending}
          disabled={answer.isSuccess}
          fieldRef={field}
          send={answer.mutateAsync}
          submitLabel="Answer"
        />
      ) : (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="w-fit"
          disabled={disabled}
          onClick={() => setWriting(true)}
        >
          Answer in your own words {keys && <kbd className="rounded-sm bg-muted px-1 text-xs">r</kbd>}
        </Button>
      )}
    </article>
  );
};

const WaitingCard = ({ itemId, question, nameOf, ref }: CardProps) => {
  const { asker, target, text, questionId } = question;
  const signedOut = useSignedOut();
  const withdraw = useMutation({
    mutationFn: () =>
      settled(
        api.POST("/api/v2/work/items/{itemId}/questions/{questionId}/withdraw", {
          params: { path: { itemId, questionId } },
          body: {},
        }),
      ),
  });
  return (
    <article
      id={`question-${questionId}`}
      ref={ref}
      tabIndex={-1}
      aria-label={`Question from ${nameOf(asker)}`}
      className="grid min-w-0 gap-2 rounded-lg border border-dashed p-4"
    >
      <QuestionHeader question={question} nameOf={nameOf} />
      <p className="whitespace-pre-wrap text-muted-foreground wrap-anywhere">{text}</p>
      {withdraw.error && <Failure error={withdraw.error} />}
      <div className="flex flex-wrap items-center gap-2">
        <Tag color="--state-blocked">Waiting for {nameOf(target)}</Tag>
        {asker.kind === "You" && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto"
            disabled={signedOut || withdraw.isPending || withdraw.isSuccess}
            onClick={() => withdraw.mutate()}
          >
            Withdraw
          </Button>
        )}
      </div>
    </article>
  );
};

const AnsweredQuestion = ({
  question,
  answer,
  nameOf,
}: {
  question: Question;
  answer: Schemas["ItemAnswer"];
  nameOf: NameOf;
}) => {
  const { asker, target, text, askedAt } = question;
  return (
    <div className="grid gap-1.5 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <span className="wrap-anywhere">{nameOf(asker)} asked</span>
        <QuestionAge at={askedAt} />
      </div>
      <p className="whitespace-pre-wrap text-muted-foreground wrap-anywhere">{text}</p>
      <div className="tint grid gap-1 rounded-md px-3.5 py-2.5 [--c:var(--fabric-good)]">
        <span className="text-xs wrap-anywhere">
          {nameOf(answer.by)} answered {age(answer.at, Date.now())} ago
          {target.kind === "You" && " · recorded as a decision"}
        </span>
        <p className="whitespace-pre-wrap text-foreground wrap-anywhere">{answer.text}</p>
      </div>
    </div>
  );
};

export const ItemQuestion = ({
  itemId,
  question,
  sessionName,
  ref,
  keys,
}: {
  itemId: string;
  question: Question;
  sessionName: (id: string) => string;
  ref?: Ref<HTMLElement>;
  keys?: boolean;
}) => {
  const nameOf: NameOf = (party) => (party.kind === "Session" ? sessionName(party.sessionId) : partyName(party));
  if (question.answer) return <AnsweredQuestion question={question} answer={question.answer} nameOf={nameOf} />;
  return question.target.kind === "You" ? (
    <AnswerCard itemId={itemId} question={question} nameOf={nameOf} ref={ref} keys={keys} />
  ) : (
    <WaitingCard itemId={itemId} question={question} nameOf={nameOf} ref={ref} />
  );
};

export const ItemQuestions = ({
  itemId,
  questions,
  openCount,
  sessionName,
}: {
  itemId: string;
  questions: Question[];
  openCount: number;
  sessionName: (id: string) => string;
}) => {
  const hash = useLocation({ select: ({ hash }) => hash });
  const open = questions.filter(({ answer }) => answer === null);
  const focusedQuestionId = open.find(({ questionId }) => hash === `question-${questionId}`)?.questionId;
  const addressedToYou = open.filter(({ target }) => target.kind === "You");
  const waiting = open.filter(({ target }) => target.kind !== "You");
  const answered = questions.filter(({ answer }) => answer !== null);
  const focusedQuestion = useRef<HTMLElement>(null);

  useEffect(() => {
    if (focusedQuestionId === undefined) return;
    focusedQuestion.current?.focus({ preventScroll: true });
    focusedQuestion.current?.scrollIntoView({ block: "start" });
  }, [focusedQuestionId]);

  if (questions.length === 0 && openCount === 0)
    return <p className="text-sm text-muted-foreground">No questions yet.</p>;
  return (
    <div className="grid min-w-0 gap-3">
      {addressedToYou.length > 0 && (
        <Tag color="--fabric-accent" className="w-fit">
          {addressedToYou.length} for you
        </Tag>
      )}
      {open.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {openCount > 0
            ? `${openCount} open ${openCount === 1 ? "question" : "questions"} on descendants.`
            : "Nothing is waiting on an answer."}
        </p>
      )}
      {[...addressedToYou, ...waiting].map((question) => (
        <ItemQuestion
          key={question.questionId}
          itemId={itemId}
          question={question}
          sessionName={sessionName}
          ref={question.questionId === focusedQuestionId ? focusedQuestion : undefined}
        />
      ))}
      {answered.length > 0 && (
        <details className="rounded-lg border">
          <summary className="min-h-9 cursor-pointer px-4 py-2 font-label">
            Answered <span className="text-muted-foreground">· {answered.length}</span>
          </summary>
          <ul className="divide-y border-t px-4">
            {answered.map((question) => (
              <li key={question.questionId}>
                <ItemQuestion itemId={itemId} question={question} sessionName={sessionName} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
};
