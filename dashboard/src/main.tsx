import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./app";
import { applySavedTheme, ThemeProvider } from "./theme";

applySavedTheme();

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element; restore it");

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
);
