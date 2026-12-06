import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { BookmarkIcon, ClockIcon, DiscIcon, FileTextIcon } from "lucide-react";
import { useState } from "react";
import { api, settled } from "../api";
import { PAGES } from "../pages-list";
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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  artifacts: boolean;
}) => {
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const query = typed.trim();
  const live = useQuery({
    queryKey: ["sessions"],
    queryFn: () => settled(api.GET("/dashboard/api/v2/sessions")),
    enabled: open,
  });
  const words = query.toLowerCase();
  const matches = (text: string): boolean => text.toLowerCase().includes(words);
  const go = (to: () => void) => {
    onOpenChange(false);
    setTyped("");
    to();
  };
  const pages = PAGES.filter((page) => (page.to !== "/artifacts" || artifacts) && matches(page.label));
  const sessions = (live.data?.sessions ?? []).filter((session) =>
    matches(`${session.label} ${session.hostLabel} ${session.repo} ${session.focus.latest}`),
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Jump to" hideTitle className="gap-0 p-0">
        <Command shouldFilter={false} loop>
          <CommandInput
            value={typed}
            onValueChange={setTyped}
            placeholder="Jump to a page or a live session, or search…"
          />
          <CommandList>
            <CommandEmpty>No page or live session is called that.</CommandEmpty>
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
