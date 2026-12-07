import { useMutation } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { type Ref, useEffect, useRef, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { age, partyName } from "../format";
import { MAX_QUESTION_TEXT_BYTES } from "../limits";
import { AnswerOptions } from "./answer-options";
import { Composer } from "./composer";
import { Note } from "./parts";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

type Question = Schemas["ItemQuestion"];
type Answered = Question & { answer: Schemas["ItemAnswer"] };
type NameOf = (party: Schemas["Party"]) => string;

const QuestionAge = ({ at }: { at: number }) => (
  <time className="ml-auto text-xs text-muted-foreground" dateTime={new Date(at).toISOString()}>
    {age(at, Date.now())} ago
  </time>
);

type QuestionCardProps = { itemId: string; question: Question; nameOf: NameOf; ref?: Ref<HTMLElement> };

const QuestionHeader = ({
  question: { asker, target, askedAt },
  nameOf,
}: Pick<QuestionCardProps, "question" | "nameOf">) => (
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
);

const AnswerCard = ({ itemId, question, nameOf, ref }: QuestionCardProps) => {
  const { questionId, asker, text, options } = question;
  const [writing, setWriting] = useState(false);
  const field = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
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

  return (
    <article
      id={`question-${questionId}`}
      ref={ref}
      tabIndex={-1}
      aria-label={`Question from ${nameOf(asker)}`}
      className="grid min-w-0 gap-3 rounded-pm-sm border border-border bg-card px-4 py-3 shadow-soft sm:px-5 sm:py-5"
    >
      <QuestionHeader question={question} nameOf={nameOf} />
      <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>
      {answer.error && (
        <div role="alert" className="wrap-anywhere">
          <Note tone="bad">{answer.error.message}</Note>
        </div>
      )}
      {options.length > 0 && (
        <fieldset className="grid min-w-0 gap-1.5" aria-label="Options">
          <AnswerOptions options={options} numbered disabled={disabled} send={(choice) => answer.mutate(choice)} />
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
          className="w-fit max-sm:h-11"
          disabled={disabled}
          onClick={() => setWriting(true)}
        >
          Answer in your own words
        </Button>
      )}
    </article>
  );
};

const WaitingCard = ({ itemId, question, nameOf, ref }: QuestionCardProps) => {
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
      className="grid min-w-0 gap-2 rounded-pm-sm border border-dashed border-border px-4 py-3 sm:px-5"
    >
      <QuestionHeader question={question} nameOf={nameOf} />
      <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{text}</p>
      {withdraw.error && (
        <div role="alert" className="wrap-anywhere">
          <Note tone="bad">{withdraw.error.message}</Note>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Badge className="whitespace-normal wrap-anywhere">Waiting for {nameOf(target)}</Badge>
        {asker.kind === "You" && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto max-sm:h-11"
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

const AnsweredQuestion = ({ question, nameOf }: { question: Answered; nameOf: NameOf }) => {
  const { asker, target, text, askedAt, answer } = question;
  return (
    <li className="grid gap-1.5 py-3">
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
  );
};

export const ItemQuestions = ({
  itemId,
  questions,
  openCount,
  sessionName,
  preview,
}: {
  itemId: string;
  questions: Question[];
  openCount: number;
  sessionName: (id: string) => string;
  preview?: { waiting: boolean };
}) => {
  const hash = useLocation({ select: ({ hash }) => hash });
  const open = questions.filter(({ answer }) => answer === null);
  const focusedQuestionId = open.find(({ questionId }) => hash === `question-${questionId}`)?.questionId;
  const addressedToYou = open.filter(({ target }) => target.kind === "You");
  const waiting = open.filter(({ target }) => target.kind !== "You");
  const answered: Answered[] = questions.flatMap((question) =>
    question.answer ? [{ ...question, answer: question.answer }] : [],
  );
  const history = useRef<HTMLDetailsElement>(null);
  const previous = useRef(answered.length);
  const focusedQuestion = useRef<HTMLElement>(null);
  const visible = questions.length > 0 || openCount > 0;
  const nameOf: NameOf = (party) => (party.kind === "Session" ? sessionName(party.sessionId) : partyName(party));

  useEffect(() => {
    if (history.current && answered.length > previous.current) history.current.open = true;
    previous.current = answered.length;
  }, [answered.length]);

  useEffect(() => {
    if (focusedQuestionId === undefined) return;
    focusedQuestion.current?.focus({ preventScroll: true });
    focusedQuestion.current?.scrollIntoView({ block: "start" });
  }, [focusedQuestionId]);

  if (preview) {
    const [closed] = answered;
    if (closed)
      return (
        <ul>
          <AnsweredQuestion question={closed} nameOf={nameOf} />
        </ul>
      );
    const [question] = addressedToYou;
    return preview.waiting && question ? <AnswerCard itemId={itemId} question={question} nameOf={nameOf} /> : null;
  }
  if (!visible) return null;
  return (
    <section id="questions" aria-labelledby="questions-title" className="grid min-w-0 gap-3 border-t pt-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 id="questions-title" className="font-pm-heading leading-pm-title tracking-pm-title">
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
      {addressedToYou.map((question) => (
        <AnswerCard
          key={question.questionId}
          itemId={itemId}
          question={question}
          nameOf={nameOf}
          ref={question.questionId === focusedQuestionId ? focusedQuestion : undefined}
        />
      ))}
      {waiting.map((question) => (
        <WaitingCard
          key={question.questionId}
          itemId={itemId}
          question={question}
          nameOf={nameOf}
          ref={question.questionId === focusedQuestionId ? focusedQuestion : undefined}
        />
      ))}
      {answered.length > 0 && (
        <details ref={history} className="rounded-pm-sm border border-border">
          <summary className="min-h-11 cursor-pointer px-4 py-3 font-pm-label sm:min-h-9 sm:py-2">
            Answered <span className="text-muted-foreground">· {answered.length}</span>
          </summary>
          <ul className="divide-y divide-border border-t border-border px-4">
            {answered.map((question) => (
              <AnsweredQuestion key={question.questionId} question={question} nameOf={nameOf} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
};
