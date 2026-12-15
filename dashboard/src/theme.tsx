import { createContext, type ReactNode, useContext, useEffect, useState, useSyncExternalStore } from "react";

export type ThemeChoice = "system" | "light" | "dark";
export const COLOR_THEMES = [
  { value: "fabric", label: "Fabric" },
  { value: "normandy", label: "Normandy" },
  { value: "santorini", label: "Santorini" },
] as const;
export type ColorTheme = (typeof COLOR_THEMES)[number]["value"];

// Both picks stay in this browser; "system" is kept as no mode pick at all.
const KEY = "theme";
const COLOR_KEY = "fabric-color-theme";
const COLOR_EVENT = "fabric-color-theme-change";
const DARK = "(prefers-color-scheme: dark)";

const saved = (): ThemeChoice => {
  const kept = localStorage.getItem(KEY);
  return kept === "light" || kept === "dark" ? kept : "system";
};

const savedColor = (): ColorTheme => {
  const kept = localStorage.getItem(COLOR_KEY);
  return COLOR_THEMES.some((theme) => theme.value === kept) ? (kept as ColorTheme) : "fabric";
};

const resolve = (choice: ThemeChoice, systemDark: boolean): "light" | "dark" =>
  choice === "system" ? (systemDark ? "dark" : "light") : choice;

const apply = (theme: "light" | "dark"): void => {
  document.documentElement.classList.toggle("dark", theme === "dark");
};

const applyColor = (theme: ColorTheme): void => {
  if (theme === "fabric") delete document.documentElement.dataset.colorTheme;
  else document.documentElement.dataset.colorTheme = theme;
};

// Called before the first render, so the saved theme and mode never flash.
export const applySavedTheme = (): void => {
  apply(resolve(saved(), window.matchMedia(DARK).matches));
  applyColor(savedColor());
};

const subscribe = (change: () => void): (() => void) => {
  const media = window.matchMedia(DARK);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
};

const subscribeColor = (change: () => void): (() => void) => {
  const storage = (event: StorageEvent) => {
    if (event.key === COLOR_KEY || event.key === null) change();
  };
  window.addEventListener(COLOR_EVENT, change);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(COLOR_EVENT, change);
    window.removeEventListener("storage", storage);
  };
};

const ThemeContext = createContext<{
  choice: ThemeChoice;
  resolved: "light" | "dark";
  choose: (choice: ThemeChoice) => void;
  colorTheme: ColorTheme;
  chooseColorTheme: (theme: ColorTheme) => void;
} | null>(null);

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const [choice, setChoice] = useState<ThemeChoice>(saved);
  const systemDark = useSyncExternalStore(subscribe, () => window.matchMedia(DARK).matches);
  const colorTheme = useSyncExternalStore(subscribeColor, savedColor, () => "fabric" as const);
  const resolved = resolve(choice, systemDark);
  useEffect(() => apply(resolved), [resolved]);
  useEffect(() => applyColor(colorTheme), [colorTheme]);
  const choose = (next: ThemeChoice) => {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
    setChoice(next);
  };
  const chooseColorTheme = (next: ColorTheme) => {
    localStorage.setItem(COLOR_KEY, next);
    applyColor(next);
    window.dispatchEvent(new Event(COLOR_EVENT));
  };
  return <ThemeContext value={{ choice, resolved, choose, colorTheme, chooseColorTheme }}>{children}</ThemeContext>;
};

export const useTheme = () => {
  const theme = useContext(ThemeContext);
  if (theme === null) throw new Error("useTheme reads a ThemeProvider; render the app inside one");
  return theme;
};
