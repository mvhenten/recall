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

// Ctrl stands in for ⌘ on every system that is not a Mac.
export const Shortcuts = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent title="Keyboard shortcuts">
      <dl className="grid gap-1">
        {KEYS.map((key) => (
          <div key={key.does} className="flex items-center justify-between gap-6 border-b py-2.5 text-sm last:border-0">
            <dt className="text-muted-foreground">{key.does}</dt>
            <dd className="flex shrink-0 gap-1">
              {key.keys.map((one) => (
                <kbd key={one} className="min-w-7 rounded-[8px] bg-muted px-2 py-0.5 text-center text-xs">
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
