import { Dialog as DialogPrimitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib";

export const Dialog = DialogPrimitive.Root;

export const DialogContent = ({
  className,
  title,
  hideTitle = false,
  children,
  ...props
}: Omit<ComponentProps<typeof DialogPrimitive.Content>, "title"> & { title: ReactNode; hideTitle?: boolean }) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[color-mix(in_srgb,var(--ink)_25%,transparent)]" />
    <DialogPrimitive.Content
      aria-describedby={undefined}
      className={cn(
        "fixed top-[14vh] left-1/2 z-50 grid w-[min(600px,calc(100vw-2rem))] -translate-x-1/2 gap-4 rounded-[24px] bg-card p-6 shadow-float",
        className,
      )}
      {...props}
    >
      <DialogPrimitive.Title className={hideTitle ? "sr-only" : "text-[17px] font-normal"}>
        {title}
      </DialogPrimitive.Title>
      {children}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
);
