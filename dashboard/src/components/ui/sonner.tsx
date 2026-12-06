import { Toaster as Sonner } from "sonner";
import { useTheme } from "../../theme";

export const Toaster = () => {
  const { resolved } = useTheme();
  return (
    <Sonner
      theme={resolved}
      position="bottom-right"
      toastOptions={{
        classNames: { toast: "!rounded-[14px] !bg-foreground !text-background !border-0 !shadow-float" },
      }}
    />
  );
};
