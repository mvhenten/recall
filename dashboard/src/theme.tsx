import { createContext, type ReactNode, useContext, useEffect, useState, useSyncExternalStore } from "react";

export type ThemeChoice = "system" | "light" | "dark";

// The reader's pick is kept in this browser; "system" is kept as no pick at all.
const KEY = "recall-theme";
const DARK = "(prefers-color-scheme: dark)";

const saved = (): ThemeChoice => {
  const kept = localStorage.getItem(KEY);
  return kept === "light" || kept === "dark" ? kept : "system";
};

const resolve = (choice: ThemeChoice, systemDark: boolean): "light" | "dark" =>
  choice === "system" ? (systemDark ? "dark" : "light") : choice;

// The palette reads data-theme on <html>, always set to light or dark, so the stylesheet has one
// dark rule and never asks the system itself.
const apply = (theme: "light" | "dark"): void => {
  document.documentElement.dataset.theme = theme;
};

// Called before the first render, so a dark page never paints light first.
export const applySavedTheme = (): void => apply(resolve(saved(), window.matchMedia(DARK).matches));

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

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const [choice, setChoice] = useState<ThemeChoice>(saved);
  const systemDark = useSyncExternalStore(subscribe, () => window.matchMedia(DARK).matches);
  const resolved = resolve(choice, systemDark);
  useEffect(() => apply(resolved), [resolved]);
  const choose = (next: ThemeChoice) => {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
    setChoice(next);
  };
  return <ThemeContext value={{ choice, resolved, choose }}>{children}</ThemeContext>;
};

export const useTheme = () => {
  const theme = useContext(ThemeContext);
  if (theme === null) throw new Error("useTheme reads a ThemeProvider; render the app inside one");
  return theme;
};
