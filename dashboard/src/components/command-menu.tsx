import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { BookmarkIcon, ClockIcon, DiscIcon, FileTextIcon } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { api, settled } from "../api";
import { PAGES } from "../pages-list";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "./ui/command";
import { Dialog, DialogContent } from "./ui/dialog";

const SEARCH_FROM = 2;

// The quick switcher: every page, every live session, and, once something is typed, the memories,
// past sessions and artifacts that answer it. Each group is read off the API as the reader types,
// and the list filters nothing itself, so what the API ranks is what the reader sees.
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
  const query = useDeferredValue(typed.trim());
  const searching = open && query.length >= SEARCH_FROM;
  const live = useQuery({
    queryKey: ["sessions"],
    queryFn: () => settled(api.GET("/dashboard/api/v2/sessions")),
    enabled: open,
  });
  const memories = useQuery({
    queryKey: ["switch-memories", query],
    enabled: searching,
    queryFn: () =>
      settled(
        api.POST("/dashboard/api/v2/memories/search", {
          body: { query, scope: [], preferScope: [], limit: 25, minScore: 0.55, mode: "Hybrid", type: [] },
        }),
      ),
  });
  const history = useQuery({
    queryKey: ["switch-history", query],
    enabled: searching,
    queryFn: () => settled(api.GET("/dashboard/api/v2/history/sessions", { params: { query: { q: query } } })),
  });
  const shelf = useQuery({
    queryKey: ["switch-artifacts", query],
    enabled: searching && artifacts,
    queryFn: () => settled(api.GET("/dashboard/api/v2/artifacts", { params: { query: { q: query } } })),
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
            placeholder="Jump to a page, session, memory or artifact…"
          />
          <CommandList>
            <CommandEmpty>Nothing answers that.</CommandEmpty>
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
            {(memories.data?.results.length ?? 0) > 0 && (
              <CommandGroup heading="Memories">
                {memories.data?.results.map((hit) => (
                  <CommandItem
                    key={hit.memory.memoryId}
                    value={`memory ${hit.memory.memoryName}`}
                    onSelect={() =>
                      go(() => navigate({ to: "/memory/$memoryName", params: { memoryName: hit.memory.memoryName } }))
                    }
                  >
                    <BookmarkIcon />
                    <span className="flex-1 truncate">{hit.memory.memoryName}</span>
                    <span className="truncate text-xs text-faint">{hit.memory.description}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {(history.data?.sessions.length ?? 0) > 0 && (
              <CommandGroup heading="Past sessions">
                {history.data?.sessions.map((session) => (
                  <CommandItem
                    key={session.sessionId}
                    value={`past ${session.sessionId}`}
                    onSelect={() =>
                      go(() => navigate({ to: "/sessions/$sessionId", params: { sessionId: session.sessionId } }))
                    }
                  >
                    <ClockIcon />
                    <span className="flex-1 truncate">{session.label}</span>
                    <span className="text-xs text-faint">{session.lastActivityAt.slice(0, 10)}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {(shelf.data?.artifacts.length ?? 0) > 0 && (
              <CommandGroup heading="Artifacts">
                {shelf.data?.artifacts.map((artifact) => (
                  <CommandItem
                    key={artifact.artifactId}
                    value={`artifact ${artifact.name}`}
                    onSelect={() =>
                      go(() => navigate({ to: "/artifacts/$name/shares", params: { name: artifact.name } }))
                    }
                  >
                    <FileTextIcon />
                    <span className="flex-1 truncate">{artifact.name}</span>
                    <span className="text-xs text-faint">{artifact.type}</span>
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
