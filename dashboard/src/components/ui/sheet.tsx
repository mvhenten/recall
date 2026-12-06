import { XIcon } from "lucide-react";
import { Dialog as SheetPrimitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib";

export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;

// A side panel on wide screens and a bottom sheet on a phone. Escape and the scrim close it.
export const SheetContent = ({
  className,
  title,
  description,
  side = "right",
  children,
  ...props
}: Omit<ComponentProps<typeof SheetPrimitive.Content>, "title"> & {
  title: ReactNode;
  description?: ReactNode;
  side?: "right" | "left";
}) => (
  <SheetPrimitive.Portal>
    <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-[color-mix(in_srgb,var(--ink)_25%,transparent)]" />
    <SheetPrimitive.Content
      className={cn(
        "fixed z-50 flex flex-col gap-5 overflow-y-auto bg-card p-7 shadow-float max-sm:inset-x-0 max-sm:bottom-0 max-sm:max-h-[88vh] max-sm:rounded-t-[24px] sm:inset-y-0 sm:w-[460px] sm:max-w-full",
        side === "right" ? "sm:right-0 sm:rounded-l-[24px]" : "sm:left-0 sm:rounded-r-[24px]",
        className,
      )}
      {...props}
    >
      <div className="flex items-start gap-3">
        <div className="grid flex-1 gap-1">
          <SheetPrimitive.Title className="text-[17px] font-normal wrap-anywhere">{title}</SheetPrimitive.Title>
          {description !== undefined && (
            <SheetPrimitive.Description className="text-sm text-muted-foreground">
              {description}
            </SheetPrimitive.Description>
          )}
        </div>
        <SheetPrimitive.Close className="-mt-1 -mr-2 inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
          <XIcon className="size-4" />
          <span className="sr-only">Close</span>
        </SheetPrimitive.Close>
      </div>
      {children}
    </SheetPrimitive.Content>
  </SheetPrimitive.Portal>
);
