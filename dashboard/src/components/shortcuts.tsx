import { Dialog, DialogContent } from "./ui/dialog";

const KEYS: Array<{ keys: string[]; does: string }> = [
  { keys: ["⌘", "K"], does: "Jump to any page, session, memory or artifact" },
  { keys: ["⌘", "/"], does: "Show these shortcuts" },
  { keys: ["⌘", "B"], does: "Collapse or expand the sidebar" },
  { keys: ["Esc"], does: "Close a panel, a sheet or a menu" },
  { keys: ["↑"], does: "In an empty message box, bring back the last message you sent to edit it" },
  { keys: ["⌘", "Enter"], does: "Send the message you are writing" },
  { keys: [":"], does: "Start an emoji: type a few letters of its name, then pick it" },
];

const TRIAGE_KEYS = [
  { keys: ["J / ↓", "K / ↑"], does: "Next or previous row", sessions: true },
  { keys: ["Enter / O"], does: "Open the focused preview", sessions: true },
  { keys: ["Y / N"], does: "Answer or decide Yes or No" },
  { keys: ["1–6"], does: "Pick an option" },
  { keys: ["R"], does: "Reply" },
  { keys: ["E", "Shift+E"], does: "Archive or unarchive" },
  { keys: ["#"], does: "Delete after confirmation" },
  { keys: ["X"], does: "Select or deselect the row" },
  { keys: ["Shift+J / K"], does: "Extend the selection" },
  { keys: ["*"], does: "Select all visible rows" },
  { keys: ["/"], does: "Focus search or filter", sessions: true },
  { keys: ["W"], does: "Withdraw your question" },
  { keys: ["G then I / D / W"], does: "Go to Inbox, Decisions or Work", sessions: true },
  { keys: ["Ctrl / ⌘ + K"], does: "Open the command menu", sessions: true },
  { keys: ["Esc"], does: "Close the preview and clear the selection" },
  { keys: ["?"], does: "Show triage shortcuts", sessions: true },
];

// Ctrl stands in for ⌘ on every system that is not a Mac.
export const Shortcuts = ({
  open,
  onOpenChange,
  triage,
  sessions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triage: boolean;
  sessions: boolean;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent title={triage ? "Triage shortcuts" : "Keyboard shortcuts"} className="max-h-[80dvh] overflow-y-auto">
      <dl className="grid gap-1">
        {(triage ? TRIAGE_KEYS.filter((key) => !sessions || key.sessions) : KEYS).map((key) => (
          <div key={key.does} className="flex items-center justify-between gap-6 border-b py-2.5 text-sm last:border-0">
            <dt className="text-muted-foreground">{key.does}</dt>
            <dd className="flex shrink-0 gap-1">
              {key.keys.map((one) => (
                <kbd key={one} className="min-w-7 rounded-sm bg-muted px-2 py-0.5 text-center text-xs">
                  {one}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-faint">On Windows and Linux, Ctrl stands in for ⌘.</p>
    </DialogContent>
  </Dialog>
);
