import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./app";
import { ThemeProvider } from "./theme";

// The theme the reader picked goes onto <html> before the first render, so a reader who chose dark
// mode on a light system sees no light page. "system" leaves it to prefers-color-scheme.
const kept = localStorage.getItem("recall-theme");
if (kept === "light" || kept === "dark") document.documentElement.dataset.theme = kept;

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element; restore it");

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
);
