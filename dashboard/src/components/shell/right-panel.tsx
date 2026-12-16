import { cn } from "cn";
import { PanelRightCloseIcon, PanelRightOpenIcon, XIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

import { resizable, storeCollapsed, storedCollapsed, storedWidth } from "./pane.ts";

const DEFAULT_WIDTH = { third: "max(33.333%, 20rem)", "two-thirds": "66.667%" };

// The right-hand panel. It covers one third or two thirds of the page, and the page stays visible
// and usable behind it: nothing dims the page, and a click on it leaves the panel open. Close,
// Escape and Back close it. Only one panel is open at a time, so the caller keeps a single "open
// panel" state. The viewer drags its left edge to resize it, and collapses it to a strip that
// leaves the page free to use. Both persist per viewer, the width for each default size.
export function RightPanel({
  title,
  description,
  width = "third",
  onClose,
  children,
}: {
  title: string;
  description?: string;
  width?: "third" | "two-thirds";
  onClose: () => void;
  children: ReactNode;
}) {
  const name = `panel-${width}`;
  const [collapsed, setCollapsed] = useState(() => storedCollapsed("panel"));
  const panel = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const stored = storedWidth(name);

  const collapse = (next: boolean) => {
    storeCollapsed("panel", next);
    setCollapsed(next);
  };

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);

  useEffect(() => {
    if (collapsed) return;
    const pane = panel.current!;
    return resizable(handle.current!, {
      name,
      edge: "start",
      min: 320,
      max: () => pane.parentElement!.clientWidth - 48,
      width: () => pane.getBoundingClientRect().width,
      apply: (w) => pane.style.setProperty("--panel-w", `${w}px`),
    });
  }, [collapsed, name]);

  if (collapsed)
    return (
      <aside
        aria-label={title}
        className="absolute top-14 right-0 bottom-0 z-20 hidden w-12 flex-col items-center gap-2 py-4 @md:flex"
      >
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Expand ${title}`}
          aria-expanded={false}
          onClick={() => collapse(false)}
        >
          <PanelRightOpenIcon />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <XIcon />
        </Button>
      </aside>
    );

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      <div
        ref={panel}
        style={{ "--panel-w": stored ? `${stored}px` : DEFAULT_WIDTH[width] } as CSSProperties}
        className="pointer-events-auto absolute inset-y-0 right-0 w-full @md:w-(--panel-w)"
      >
        <div
          ref={handle}
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${title}`}
          tabIndex={0}
          className="pane-handle -left-1 hidden @md:block"
        />
        <aside aria-label={title} className="flex h-full flex-col gap-4 overflow-y-auto bg-card p-6 shadow-float">
          <header className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-title wrap-anywhere">{title}</h2>
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="hidden @md:inline-flex"
              aria-label={`Collapse ${title}`}
              aria-expanded
              onClick={() => collapse(true)}
            >
              <PanelRightCloseIcon />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
              <XIcon />
            </Button>
          </header>
          {children}
        </aside>
      </div>
    </div>
  );
}
