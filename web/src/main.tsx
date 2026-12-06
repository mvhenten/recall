import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "virtual:recall-tokens.css";
import "./styles.css";
import { App } from "./app";

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element; restore it");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
