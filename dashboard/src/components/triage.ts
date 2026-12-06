import { createContext, type FocusEvent, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { PM_COUNT_LIMIT } from "../limits";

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
    if (target instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(target.type)) return;
    if (
      event.key === "Enter" &&
      target.closest("button, a[href], input, summary") &&
      !target.matches("[data-triage-row]")
    )
      return;
  }
  return /^[a-z]$/i.test(event.key) ? `${event.shiftKey ? "Shift+" : ""}${event.key.toLowerCase()}` : event.key;
};

export const useTriageRows = <Id extends number | string>(ids: Id[], opened?: Id) => {
  const [picked, setPicked] = useState<Id>();
  const [checked, setChecked] = useState<Id[]>([]);
  const elements = useRef(new Map<Id, HTMLElement>());
  const focused = picked !== undefined && ids.includes(picked) ? picked : (opened ?? ids[0]);
  const visibleChecked = checked.filter((id) => ids.includes(id));
  const select = (id: Id) =>
    setChecked((previous) =>
      previous.includes(id)
        ? previous.filter((value) => value !== id)
        : [...previous.filter((value) => ids.includes(value)), id].slice(0, PM_COUNT_LIMIT),
    );
  const move = (offset: number, extend: boolean) => {
    const index = focused === undefined ? -1 : ids.indexOf(focused);
    const next = ids[Math.max(0, Math.min(ids.length - 1, index + offset))];
    if (next === undefined) return;
    if (extend)
      setChecked(
        [...new Set([...visibleChecked, ...(focused === undefined || index < 0 ? [] : [focused]), next])].slice(
          0,
          PM_COUNT_LIMIT,
        ),
      );
    setPicked(next);
    elements.current.get(next)?.focus();
  };
  useTriageCommands(
    ids.length === 0
      ? []
      : [
          { label: "Next row", keys: ["j", "ArrowDown"], run: () => move(1, false) },
          { label: "Previous row", keys: ["k", "ArrowUp"], run: () => move(-1, false) },
          { label: "Extend selection down", keys: ["Shift+j"], run: () => move(1, true) },
          { label: "Extend selection up", keys: ["Shift+k"], run: () => move(-1, true) },
          ...(focused === undefined || !ids.includes(focused)
            ? []
            : [{ label: "Select or deselect row", keys: ["x"], run: () => select(focused) }]),
          { label: "Select all visible rows", keys: ["*"], run: () => setChecked(ids.slice(0, PM_COUNT_LIMIT)) },
        ],
  );
  return {
    focused,
    checked: visibleChecked,
    select,
    setPicked,
    onRowFocus: (id: Id) => (event: FocusEvent<HTMLElement>) => {
      // Pointer focus precedes click. Wait for activation so the batch bar cannot move its target.
      if (event.target.matches(":focus-visible")) setPicked(id);
    },
    clear: () => setChecked([]),
    remove: (changed: Id[]) => setChecked((previous) => previous.filter((id) => !changed.includes(id))),
    row: (id: Id) => ({
      "data-triage-row": "",
      ref: (element: HTMLElement | null) => {
        if (element) elements.current.set(id, element);
        else elements.current.delete(id);
      },
    }),
  };
};
