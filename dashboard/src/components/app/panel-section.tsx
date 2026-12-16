import { PencilIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { useSignedOut } from "@/lib/api.ts";

// One section of a right-hand panel: data that belongs together, a one-line description and its own
// Edit button. It always opens read-only; Edit swaps in the fields, each of which saves when it loses
// focus or when a choice is made, and Done goes back to reading.
export function PanelSection({
  title,
  description,
  view,
  edit,
  extra,
}: {
  title: string;
  description?: string;
  view: ReactNode;
  edit?: ReactNode;
  extra?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const signedOut = useSignedOut();
  return (
    <section aria-label={title} className="grid min-w-0 gap-3 pt-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-label">{title}</h3>
          {description && <p className="text-xs text-faint">{description}</p>}
        </div>
        {extra}
        {edit !== undefined && (
          <Button
            variant="secondary"
            size="sm"
            disabled={signedOut}
            aria-label={editing ? `Done editing ${title}` : `Edit ${title}`}
            onClick={() => setEditing(!editing)}
          >
            {editing ? (
              "Done"
            ) : (
              <>
                <PencilIcon /> Edit
              </>
            )}
          </Button>
        )}
      </div>
      {editing && edit !== undefined ? (
        <>
          <p className="text-xs text-faint">Changes save when you leave a field or make a choice.</p>
          {edit}
        </>
      ) : (
        view
      )}
    </section>
  );
}
