"use client";

import { cn } from "cn";
import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { copyText } from "@/lib/clipboard";

// How long the in-place confirmation shows before the button returns to normal.
const CONFIRM_MS = 2000;

type CopyState = "idle" | "copied" | "failed";

export function CopyButton({
  value,
  label,
  withLabel = false,
  className,
}: {
  value: string;
  label: string;
  withLabel?: boolean;
  className?: string;
}) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    const ok = await copyText(value);
    clearTimeout(timer.current);
    if (ok) {
      setState("copied");
      timer.current = setTimeout(() => setState("idle"), CONFIRM_MS);
    } else {
      // A failure stays until it is dismissed or a retry succeeds.
      setState("failed");
    }
  };

  return (
    <>
      <span className={cn("inline-flex shrink-0 items-center gap-2", className)}>
        <TooltipProvider delay={300}>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size={withLabel ? "sm" : "icon-sm"}
                  aria-label={`Copy ${label}`}
                  onClick={copy}
                />
              }
            >
              {state === "copied" ? <CheckIcon className="text-success" /> : <CopyIcon />}
              {withLabel && <span>{state === "copied" ? "Copied" : "Copy"}</span>}
            </TooltipTrigger>
            <TooltipContent>{state === "copied" ? "Copied" : `Copy ${label}`}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <span aria-live="polite" className="sr-only">
          {state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : ""}
        </span>
      </span>
      {state === "failed" && (
        <span className="flex w-full items-center gap-1 text-xs text-destructive">
          Clipboard unavailable — select the value to copy it yourself.
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => setState("idle")}>
            <XIcon />
          </Button>
        </span>
      )}
    </>
  );
}

export type CopyValueItem = { name: string; value: string };

export function CopyValues({ items, className }: { items: CopyValueItem[]; className?: string }) {
  return (
    <dl className={cn("grid gap-2", className)}>
      {items.map((item) => (
        <div
          key={item.name}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-card px-4 py-3 shadow-soft"
        >
          <dt className="w-40 shrink-0 text-sm text-muted-foreground max-sm:w-full">{item.name}</dt>
          <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-1">
            <code className="min-w-0 flex-1 break-all font-mono text-sm">{item.value}</code>
            <CopyButton value={item.value} label={item.name} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
