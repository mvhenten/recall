import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "./index.css";
import { queryClient } from "./query.ts";
import { router } from "./router.tsx";
import { applySavedTheme, ThemeProvider } from "./theme.tsx";

applySavedTheme();

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element; restore it");

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
