import { Tooltip as TooltipPrimitive } from "radix-ui";
import type { ReactNode } from "react";

export const TooltipProvider = TooltipPrimitive.Provider;

export const Tooltip = ({
  label,
  side = "right",
  children,
  disabled = false,
}: {
  label: ReactNode;
  side?: "right" | "top" | "bottom" | "left";
  children: ReactNode;
  disabled?: boolean;
}) =>
  disabled ? (
    children
  ) : (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={8}
          className="z-50 rounded-[10px] bg-foreground px-2.5 py-1 text-xs text-background shadow-float"
        >
          {label}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
