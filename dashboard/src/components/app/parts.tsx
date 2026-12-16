import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { AlertCircleIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiFailure, useSignedOut } from "@/lib/api.ts";

// A failed read: what failed, the reason the server gave and a way to try again.
export function Problem({ error, what = "This page", retry }: { error: unknown; what?: string; retry?: () => void }) {
  const signedOut = useSignedOut();
  if (signedOut && error instanceof ApiFailure && error.status === 401) return null;
  return (
    <Alert variant="destructive" className="max-w-2xl">
      <AlertCircleIcon />
      <AlertTitle>{what} did not load</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center gap-3">
        {error instanceof Error ? error.message : String(error)}
        {retry && (
          <Button size="sm" variant="secondary" onClick={retry}>
            Try again
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

const SKELETON_KEYS = ["first", "second", "third", "fourth", "fifth", "sixth"];

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div className="grid gap-2" role="status" aria-label="Loading">
      {SKELETON_KEYS.slice(0, rows).map((key) => (
        <Skeleton key={key} className="h-10" />
      ))}
    </div>
  );
}

export function Blank({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <Empty className="items-start justify-start p-0 text-left">
      <EmptyHeader className="items-start text-left">
        <EmptyTitle>{title}</EmptyTitle>
        {hint && <EmptyDescription>{hint}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent className="items-start">{action}</EmptyContent>}
    </Empty>
  );
}

// A pastel tint of the role colour it names, such as --state-blocked.
export function Tag({ color, children, className }: { color: string; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "tint inline-flex h-5 items-center gap-1 rounded-md px-2 text-xs font-label whitespace-nowrap",
        className,
      )}
      style={{ "--c": `var(${color})` } as CSSProperties}
    >
      {children}
    </span>
  );
}

export function Dot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-2 shrink-0 rounded-full bg-(--c)"
      style={{ "--c": `var(${color})` } as CSSProperties}
    />
  );
}

// A cursor list's foot: the API answers a page at a time, and the next page's cursor rides the link.
export function NextPage({ cursor, cut, noun }: { cursor: string; cut: boolean; noun: string }) {
  if (cut)
    return <p className="text-sm text-faint">These are the best matches. Narrow the search to find more {noun}.</p>;
  if (cursor === "") return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      className="justify-self-start"
      render={<Link to="." search={(old: object) => ({ ...old, cursor })} />}
      nativeButton={false}
    >
      Next page <ChevronRightIcon />
    </Button>
  );
}

export function FirstPage({ cursor }: { cursor: string }) {
  if (cursor === "") return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="justify-self-start"
      render={<Link to="." search={(old: object) => ({ ...old, cursor: undefined })} />}
      nativeButton={false}
    >
      <ChevronLeftIcon /> First page
    </Button>
  );
}

export function Panel({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("grid min-w-0 content-start gap-3 rounded-2xl bg-card p-5 shadow-soft", className)}>
      <header>
        <h2 className="text-base font-title">{title}</h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </header>
      {children}
    </section>
  );
}

export function Facts({ items }: { items: Array<{ name: string; value: ReactNode }> }) {
  return (
    <dl className="grid gap-2 text-sm">
      {items.map((item) => (
        <div key={item.name} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3">
          <dt className="text-muted-foreground">{item.name}</dt>
          <dd className="wrap-anywhere">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const NOTE_COLORS = {
  accent: "--fabric-accent",
  good: "--fabric-good",
  warn: "--fabric-warn",
  bad: "--fabric-bad",
  faint: "--fabric-faint",
} as const;

export function Note({ tone = "faint", children }: { tone?: keyof typeof NOTE_COLORS; children: ReactNode }) {
  return (
    <p className="tint rounded-md px-3 py-2 text-sm" style={{ "--c": `var(${NOTE_COLORS[tone]})` } as CSSProperties}>
      {children}
    </p>
  );
}
