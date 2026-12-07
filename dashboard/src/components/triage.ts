import { createContext, type FocusEvent, useContext, useId, useLayoutEffect, useRef, useState } from "react";

export type TriageCommand = { label: string; keys?: string[]; run: () => void };
export const TriageCommands = createContext<Map<string, TriageCommand[]> | null>(null);

export const useTriageCommands = (commands: TriageCommand[]) => {
  const registry = useContext(TriageCommands);
  const id = useId();
  useLayoutEffect(() => {
    if (!registry || commands.length === 0) return;
    registry.set(id, commands);
    return () => {
      registry.delete(id);
    };
  });
};

export const triageKey = (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target;
  if (target instanceof HTMLElement) {
    if (target.isContentEditable || target.closest('textarea, select, [role="dialog"], [role="menu"]')) return;
    if (target instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(target.type)) {
      return event.key === "Escape" && target.hasAttribute("data-triage-escape") ? "Escape" : undefined;
    }
    if (
      event.key === "Enter" &&
      target.closest("button, a[href], input, summary") &&
      !target.matches("[data-triage-row]")
    )
      return;
  }
  return /^[a-z]$/i.test(event.key) ? `${event.shiftKey ? "Shift+" : ""}${event.key.toLowerCase()}` : event.key;
};

export const useTriageRows = <Id extends number | string>(
  ids: Id[],
  opened: Id | undefined,
  open: (id: Id) => void,
) => {
  const [picked, setPicked] = useState<Id>();
  const elements = useRef(new Map<Id, HTMLElement>());
  const focused = picked !== undefined && ids.includes(picked) ? picked : (opened ?? ids[0]);
  const preview = (id: Id) => {
    setPicked(id);
    if (opened !== id) open(id);
  };
  const move = (offset: number) => {
    const index = focused === undefined ? -1 : ids.indexOf(focused);
    const next = ids[Math.max(0, Math.min(ids.length - 1, index + offset))];
    if (next === undefined) return;
    const row = elements.current.get(next);
    if (row && document.activeElement !== row) {
      row.focus();
      if (row.matches(":focus-visible")) return;
    }
    preview(next);
  };
  useTriageCommands(
    ids.length === 0
      ? []
      : [
          { label: "Next row", keys: ["j", "ArrowDown"], run: () => move(1) },
          { label: "Previous row", keys: ["k", "ArrowUp"], run: () => move(-1) },
        ],
  );
  return {
    focused,
    setPicked,
    onRowFocus: (id: Id) => (event: FocusEvent<HTMLElement>) => {
      if (!event.target.matches(":focus-visible")) return;
      if (event.target.matches("[data-triage-row]")) preview(id);
      else setPicked(id);
    },
    row: (id: Id) => ({
      "data-triage-row": "",
      ref: (element: HTMLElement | null) => {
        if (element) elements.current.set(id, element);
        else elements.current.delete(id);
      },
    }),
  };
};
