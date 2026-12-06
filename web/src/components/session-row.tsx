import { Link } from "@tanstack/react-router";
import type { Schemas } from "../api";
import { focusLine, plural, repoAtBranch } from "../format";

export const Focus = ({ focus }: { focus: Schemas["SessionFocus"] }) => {
  const line = focusLine(focus);
  return (
    <span className="text-sm wrap-anywhere">
      {line.first !== "" && (
        <>
          <span className="text-muted-foreground">{line.first}</span>
          <span className="text-faint"> → </span>
        </>
      )}
      {line.latest}
    </span>
  );
};

// One session as a row of a list: the name it answers to, its host, where it works and what it is
// on, with whatever the list says about its time on the left.
export const SessionRow = ({
  session,
  state,
  busy,
  span,
}: {
  session: Pick<
    Schemas["PastSession"],
    "sessionId" | "label" | "hostLabel" | "repo" | "branch" | "focus" | "prompts" | "startedAt"
  >;
  state: React.ReactNode;
  busy: boolean;
  span: string;
}) => (
  <li className="grid gap-1 border-b px-3 py-2.5 last:border-0 md:grid-cols-[110px_1fr_auto] md:items-baseline md:gap-4">
    <p className={busy ? "flex items-center gap-1.5 text-sm text-live" : "text-sm text-muted-foreground"}>
      {busy && <span className="inline-block size-2 rounded-full bg-live" />}
      {state}
    </p>
    <div className="grid min-w-0 gap-0.5">
      <p className="flex flex-wrap items-baseline gap-2">
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: session.sessionId }}
          className="font-medium text-primary hover:underline"
        >
          {session.label}
        </Link>
        <span className="text-xs text-muted-foreground">{session.hostLabel}</span>
      </p>
      <Focus focus={session.focus} />
    </div>
    <p className="flex gap-3 text-xs text-muted-foreground md:justify-end">
      <span className="wrap-anywhere">{repoAtBranch(session.repo, session.branch)}</span>
      <span>{span}</span>
      <span>{plural(session.prompts, "prompt", "prompts")}</span>
    </p>
  </li>
);
