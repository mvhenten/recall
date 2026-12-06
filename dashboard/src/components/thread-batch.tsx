import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, settled, useSignedOut } from "../api";
import { Note } from "./parts";
import { useTriageCommands } from "./triage";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";

export const ThreadBatch = ({
  ids,
  archiveLabel,
  canDelete,
  onDone,
  bothArchiveCommands = false,
}: {
  ids: number[];
  archiveLabel?: "Dismiss" | "Archive" | "Unarchive";
  canDelete: boolean;
  bothArchiveCommands?: boolean;
  onDone: (ids: number[]) => void;
}) => {
  const [confirm, setConfirm] = useState<number[]>();
  const signedOut = useSignedOut();
  const write = useMutation({
    mutationFn: ({ ids, action }: { ids: number[]; action: "delete" | "archive" | "unarchive" }) =>
      action === "delete"
        ? settled(api.POST("/dashboard/api/v2/inbox/delete", { body: { ids } }))
        : settled(api.POST("/dashboard/api/v2/inbox/archive", { body: { ids, archived: action === "archive" } })),
    onSuccess: (_, { ids }) => onDone(ids),
  });
  const disabled = signedOut || write.isPending;
  const archive = () => write.mutate({ ids, action: "archive" });
  const unarchive = () => write.mutate({ ids, action: "unarchive" });
  const askDelete = () => setConfirm(ids);
  useTriageCommands(
    disabled || confirm || !ids.length
      ? []
      : [
          ...((archiveLabel && archiveLabel !== "Unarchive") || bothArchiveCommands
            ? [{ label: archiveLabel === "Dismiss" ? "Dismiss (archive)" : "Archive", keys: ["e"], run: archive }]
            : []),
          ...(archiveLabel === "Unarchive" || bothArchiveCommands
            ? [{ label: "Unarchive", keys: ["Shift+e"], run: unarchive }]
            : []),
          ...(canDelete ? [{ label: "Delete", keys: ["#"], run: askDelete }] : []),
        ],
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        {ids.length > 1 && <span className="px-2 text-muted-foreground">{ids.length} selected</span>}
        {ids.length > 0 && archiveLabel && (
          <Button
            size="sm"
            variant="ghost"
            className="h-11 sm:h-8"
            disabled={disabled}
            onClick={archiveLabel === "Unarchive" ? unarchive : archive}
          >
            {archiveLabel}
          </Button>
        )}
        {ids.length > 0 && canDelete && (
          <Button size="sm" variant="destructive" className="h-11 sm:h-8" disabled={disabled} onClick={askDelete}>
            Delete
          </Button>
        )}
      </div>
      {write.isError && (
        <Note tone="bad">
          <span role="alert" className="whitespace-pre-wrap wrap-anywhere">
            {write.error.message}
          </span>
        </Note>
      )}
      <Dialog
        open={confirm !== undefined}
        onOpenChange={(open) => {
          if (!open) setConfirm(undefined);
        }}
      >
        <DialogContent title={confirm?.length === 1 ? "Delete this thread?" : `Delete ${confirm?.length} threads?`}>
          <p>Delete the question, answer and replies for everyone.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(undefined)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={disabled || !confirm}
              onClick={() => {
                if (!confirm) return;
                write.mutate({ ids: confirm, action: "delete" });
                setConfirm(undefined);
              }}
            >
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};
