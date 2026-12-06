import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ApiFailure } from "../api";
import { cn } from "../lib";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Skeleton } from "./ui/skeleton";

export const PageHeader = ({ title, meta, actions }: { title: string; meta?: ReactNode; actions?: ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 className="text-xl font-semibold tracking-tight wrap-anywhere">{title}</h1>
      {meta !== undefined && <p className="text-[13px] text-muted-foreground">{meta}</p>}
    </div>
    {actions !== undefined && <div className="flex gap-2">{actions}</div>}
  </div>
);

export const EmptyState = ({ headline, hint }: { headline: string; hint: string }) => (
  <div className="rounded-lg border border-dashed bg-card px-6 py-8 text-center">
    <p className="font-medium">{headline}</p>
    <p className="text-sm text-muted-foreground">{hint}</p>
  </div>
);

export const Callout = ({ children, tone }: { children: ReactNode; tone?: "bad" | "good" }) => (
  <p
    className={cn(
      "rounded-md border bg-muted px-3 py-2 text-sm",
      tone === "bad" && "border-destructive text-destructive",
      tone === "good" && "border-success text-success",
    )}
  >
    {children}
  </p>
);

// What a page draws in place of what it could not read. An API that no longer takes the sign-in
// is the one refusal a reload fixes, since only a fresh navigation goes back through Access.
export const Problem = ({ error }: { error: unknown }) => {
  const status = error instanceof ApiFailure ? error.status : 0;
  const message = error instanceof Error ? error.message : String(error);
  const signedOut = status === 401;
  return (
    <div role="alert" className="rounded-lg border-2 border-destructive bg-card p-4">
      <p className="font-semibold">{signedOut ? "Your dashboard sign-in has ended" : "This page could not be read"}</p>
      <p className="text-sm text-muted-foreground">{message}</p>
      <Button className="mt-3" variant="outline" size="sm" onClick={() => window.location.reload()}>
        {signedOut ? "Sign in again" : "Reload"}
      </Button>
    </div>
  );
};

export const Loading = () => (
  <div className="grid gap-2" aria-busy="true">
    <Skeleton className="h-6 w-1/3" />
    <Skeleton className="h-24 w-full" />
    <Skeleton className="h-24 w-full" />
  </div>
);

export const Panel = ({
  title,
  period,
  children,
  className,
}: {
  title: string;
  period?: string;
  children: ReactNode;
  className?: string;
}) => (
  <Card className={className}>
    <CardHeader>
      <CardTitle className="text-[15px]">{title}</CardTitle>
      {period !== undefined && <span className="text-xs text-muted-foreground">{period}</span>}
    </CardHeader>
    <CardContent className="grid gap-3">{children}</CardContent>
  </Card>
);

export const Facts = ({ items }: { items: Array<{ name: string; value: ReactNode; warn?: boolean }> }) => (
  <dl className="grid gap-1 text-sm">
    {items.map((item) => (
      <div key={item.name} className="flex justify-between gap-4 border-b border-dashed py-1 last:border-0">
        <dt className="text-muted-foreground">{item.name}</dt>
        <dd className={cn("text-right wrap-anywhere", item.warn === true && "text-warning")}>{item.value}</dd>
      </div>
    ))}
  </dl>
);

export interface Chip {
  value: string;
  label: string;
}

// A filter row: every chip is a link that sets one search parameter, and the first, where the row
// names one, clears it.
export const Chips = ({
  label,
  all,
  active,
  chips,
  to,
}: {
  label: string;
  all: string;
  active: string;
  chips: Chip[];
  to: (value: string) => Record<string, string>;
}) => (
  <nav aria-label={label} className="flex flex-wrap gap-1.5">
    {[...(all === "" ? [] : [{ value: "", label: all }]), ...chips].map((chip) => (
      <Link
        key={chip.value}
        to="."
        search={to(chip.value)}
        aria-current={chip.value === active ? "page" : undefined}
        className={cn(
          "rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-accent",
          chip.value === active && "border-primary bg-primary text-primary-foreground hover:bg-primary",
        )}
      >
        {chip.label}
      </Link>
    ))}
  </nav>
);
