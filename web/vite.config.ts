import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { TOKENS } from "../src/tokens";

// recall's palette is one string the Worker's own pages print too, so the dashboard takes it as a
// stylesheet of its own rather than a second copy of the colours.
const TOKENS_ID = "virtual:recall-tokens.css";

const recallTokens = (): Plugin => ({
  name: "recall-tokens",
  resolveId: (id) => (id === TOKENS_ID ? `\0${TOKENS_ID}` : null),
  load: (id) => (id === `\0${TOKENS_ID}` ? TOKENS : null),
});

// The build lands under /dashboard of the Worker's static assets: the Worker answers the page at
// every address of the app and the asset store answers what the page loads.
export default defineConfig({
  root: import.meta.dirname,
  base: "/dashboard/",
  plugins: [react(), tailwindcss(), recallTokens()],
  build: { outDir: "dist/dashboard", emptyOutDir: true },
});
