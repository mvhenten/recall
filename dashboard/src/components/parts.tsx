import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ApiFailure, signedOut } from "../api";
import { cn, type Tone } from "../lib";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Skeleton } from "./ui/skeleton";

export const PageHeader = ({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) => (
  <div className="mb-7 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
    <div className="min-w-0">
      <h1 className="text-[1.75rem] leading-tight font-light tracking-[-.005em] wrap-anywhere">{title}</h1>
      {description !== undefined && <p className="mt-1.5 text-muted-foreground">{description}</p>}
    </div>
    {actions !== undefined && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

export const Eyebrow = ({ children, className }: { children: ReactNode; className?: string }) => (
  <p className={cn("text-[11px] font-medium tracking-[.1em] text-faint uppercase", className)}>{children}</p>
);

export const EmptyState = ({ headline, hint, action }: { headline: string; hint: string; action?: ReactNode }) => (
  <div className="grid justify-items-center gap-1 px-6 py-12 text-center">
    <p>{headline}</p>
    <p className="max-w-md text-sm text-muted-foreground">{hint}</p>
    {action}
  </div>
);

export const Note = ({ children, tone = "faint" }: { children: ReactNode; tone?: Tone }) => (
  <p className="tint rounded-[12px] px-3.5 py-2.5 text-sm" style={{ "--c": `var(--${tone})` } as React.CSSProperties}>
    {children}
  </p>
);

// What a page draws in place of what it could not read. A lapsed sign-in is fixed by a reload,
// since only a fresh navigation goes back through Access.
export const Problem = ({ error }: { error: unknown }) => {
  const failure = error instanceof ApiFailure ? error : null;
  const lapsed = failure !== null && signedOut(failure.status, failure.message);
  return (
    <Card role="alert" className="max-w-2xl">
      <CardContent className="pt-6">
        <Badge tone="bad" className="justify-self-start">
          {lapsed ? "Signed out" : "Could not read"}
        </Badge>
        <p className="text-lg font-light">
          {lapsed ? "Your dashboard sign-in has ended" : "This page could not be read"}
        </p>
        <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
        <Button variant="outline" className="justify-self-start" onClick={() => window.location.reload()}>
          {lapsed ? "Sign in again" : "Reload"}
        </Button>
      </CardContent>
    </Card>
  );
};

export const Loading = () => (
  <div className="grid gap-4" aria-busy="true">
    <Skeleton className="h-9 w-64" />
    <Skeleton className="h-32 w-full rounded-[18px]" />
    <Skeleton className="h-32 w-full rounded-[18px]" />
  </div>
);

export const Panel = ({
  title,
  description,
  action,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) => (
  <Card className={className}>
    <CardHeader>
      <div className="grid gap-0.5">
        <CardTitle>{title}</CardTitle>
        {description !== undefined && <CardDescription>{description}</CardDescription>}
      </div>
      {action}
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
);

export const Facts = ({ items }: { items: Array<{ name: string; value: ReactNode; tone?: Tone }> }) => (
  <dl className="grid text-sm">
    {items.map((item) => (
      <div key={item.name} className="flex items-baseline justify-between gap-6 border-b py-2.5 last:border-0">
        <dt className="shrink-0 text-muted-foreground">{item.name}</dt>
        <dd className="min-w-0 text-right wrap-anywhere">
          {item.tone === undefined ? item.value : <Badge tone={item.tone}>{item.value}</Badge>}
        </dd>
      </div>
    ))}
  </dl>
);

export interface Choice {
  value: string;
  label: ReactNode;
  tone?: Tone;
}

// A row of pill toggles that each set one search parameter; the one in force is lifted.
export const Toggles = ({
  label,
  active,
  choices,
  to,
}: {
  label: string;
  active: string;
  choices: Choice[];
  to: (value: string) => Record<string, string>;
}) => (
  <nav aria-label={label} className="flex flex-wrap gap-1.5">
    {choices.map((choice) => (
      <Link
        key={choice.value}
        to="."
        search={to(choice.value)}
        aria-current={choice.value === active ? "true" : undefined}
        className={cn(
          "inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground",
          choice.value === active && "tint hover:bg-[unset]",
        )}
        style={
          choice.value === active ? ({ "--c": `var(--${choice.tone ?? "accent"})` } as React.CSSProperties) : undefined
        }
      >
        {choice.label}
      </Link>
    ))}
  </nav>
);
