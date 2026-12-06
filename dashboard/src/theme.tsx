import { createContext, type ReactNode, useContext, useEffect, useState, useSyncExternalStore } from "react";

export type ThemeChoice = "system" | "light" | "dark";

const KEY = "recall-theme";
const DARK = "(prefers-color-scheme: dark)";

const subscribe = (change: () => void): (() => void) => {
  const media = window.matchMedia(DARK);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
};

const ThemeContext = createContext<{
  choice: ThemeChoice;
  resolved: "light" | "dark";
  choose: (choice: ThemeChoice) => void;
} | null>(null);

// Light and dark follow the system until the reader picks one; the pick is kept in this browser
// and written onto <html> as data-theme, which the palette reads.
export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const [choice, choose] = useState<ThemeChoice>(() => {
    const kept = localStorage.getItem(KEY);
    return kept === "light" || kept === "dark" ? kept : "system";
  });
  const systemDark = useSyncExternalStore(subscribe, () => window.matchMedia(DARK).matches);
  useEffect(() => {
    if (choice === "system") {
      localStorage.removeItem(KEY);
      delete document.documentElement.dataset.theme;
      return;
    }
    localStorage.setItem(KEY, choice);
    document.documentElement.dataset.theme = choice;
  }, [choice]);
  const resolved = choice === "system" ? (systemDark ? "dark" : "light") : choice;
  return <ThemeContext value={{ choice, resolved, choose }}>{children}</ThemeContext>;
};

export const useTheme = () => {
  const theme = useContext(ThemeContext);
  if (theme === null) throw new Error("useTheme reads a ThemeProvider; render the app inside one");
  return theme;
};
