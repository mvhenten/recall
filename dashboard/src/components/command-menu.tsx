import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { BookmarkIcon, ClockIcon, DiscIcon, FileTextIcon } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { PAGES } from "../pages-list";
import { sessionList } from "../session-queries";
import type { TriageCommand } from "./triage";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "./ui/command";
import { Dialog, DialogContent } from "./ui/dialog";

// The quick switcher: every page and every live session, filtered as the reader types, and the
// typed text handed to the page that searches it. It runs no search of its own, so a search is
// always the page's, with the page's defaults, and its address is a link.
const searches = [
  { to: "/memory", label: "Search memories", icon: BookmarkIcon },
  { to: "/history", label: "Search past sessions", icon: ClockIcon },
  { to: "/artifacts", label: "Search artifacts", icon: FileTextIcon },
] as const;

export const CommandMenu = ({
  open,
  onOpenChange,
  artifacts,
  commands,
  returnFocus,
  runCommand,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  artifacts: boolean;
  commands: TriageCommand[];
  returnFocus: RefObject<HTMLElement | null>;
  runCommand: (label: string) => void;
}) => {
  const navigate = useNavigate();
  const afterClose = useRef<() => void>(undefined);
  const [typed, setTyped] = useState("");
  const query = typed.trim();
  const live = useQuery({ ...sessionList, enabled: open });
  const words = query.toLowerCase();
  const matches = (text: string): boolean => text.toLowerCase().includes(words);
  const go = (to: () => void) => {
    afterClose.current = to;
    onOpenChange(false);
  };
  const triage = commands.filter(({ label }) => matches(label));
  const pages = PAGES.filter(
    (page) => (page.to !== "/artifacts" || artifacts) && (matches(page.label) || matches(`Go to ${page.label}`)),
  );
  const sessions = (live.data?.sessions ?? []).filter((session) =>
    matches(`${session.label} ${session.hostLabel} ${session.repo} ${session.focus.latest}`),
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Command menu"
        hideTitle
        className="gap-0 p-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current?.focus();
          const run = afterClose.current;
          afterClose.current = undefined;
          setTyped("");
          run?.();
        }}
      >
        <Command shouldFilter={false} loop>
          <CommandInput
            value={typed}
            onValueChange={setTyped}
            placeholder={
              commands.length ? "Find a triage action, filter or page…" : "Jump to a page or a live session, or search…"
            }
          />
          <CommandList>
            <CommandEmpty>No matching commands.</CommandEmpty>
            {triage.length > 0 && (
              <CommandGroup heading="Triage">
                {triage.map(({ label }) => (
                  <CommandItem key={label} value={`triage ${label}`} onSelect={() => go(() => runCommand(label))}>
                    {label}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {pages.length > 0 && (
              <CommandGroup heading="Pages">
                {pages.map((page) => (
                  <CommandItem
                    key={page.to}
                    value={`page ${page.to}`}
                    onSelect={() => go(() => navigate({ to: page.to }))}
                  >
                    <page.icon />
                    {page.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {sessions.length > 0 && (
              <CommandGroup heading="Live sessions">
                {sessions.map((session) => (
                  <CommandItem
                    key={session.sessionId}
                    value={`live ${session.sessionId}`}
                    onSelect={() =>
                      go(() => navigate({ to: "/sessions/$sessionId", params: { sessionId: session.sessionId } }))
                    }
                  >
                    <DiscIcon />
                    <span className="flex-1 truncate">{session.label}</span>
                    <span className="text-xs text-faint">{session.hostLabel}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {query !== "" && (
              <CommandGroup heading="Search">
                {searches
                  .filter((search) => search.to !== "/artifacts" || artifacts)
                  .map((search) => (
                    <CommandItem
                      key={search.to}
                      value={`search ${search.to}`}
                      onSelect={() => go(() => navigate({ to: search.to, search: { q: query } }))}
                    >
                      <search.icon />
                      <span className="flex-1 truncate">
                        {search.label} for “{query}”
                      </span>
                    </CommandItem>
                  ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
};
