import { RightPanel } from "@/components/shell/right-panel";

export type Shortcut = { keys: string[]; does: string };

export const COMMON_KEYS: Shortcut[] = [
  { keys: ["Cmd+K", "/"], does: "Search the app" },
  { keys: ["?"], does: "Show these shortcuts" },
  { keys: ["Esc"], does: "Close the panel" },
];

export function ShortcutsPanel({ shortcuts, onClose }: { shortcuts: Shortcut[]; onClose: () => void }) {
  return (
    <RightPanel title="Keyboard shortcuts" description="Ctrl stands in for Cmd on Windows and Linux." onClose={onClose}>
      <dl className="grid gap-1">
        {[...shortcuts, ...COMMON_KEYS].map((shortcut) => (
          <div key={shortcut.does} className="flex items-center justify-between gap-6 py-2 text-sm">
            <dt className="text-muted-foreground">{shortcut.does}</dt>
            <dd className="flex shrink-0 gap-1">
              {shortcut.keys.map((key) => (
                <kbd key={key} className="min-w-7 rounded-sm bg-muted px-2 py-0.5 text-center text-xs">
                  {key}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </RightPanel>
  );
}
