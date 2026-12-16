import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The build lands in dashboard/dist, which the Worker binds as its static assets: it answers the
// app's one page itself, behind the Access sign-in, and every file the page loads under
// /assets, the shared worker's script included.
export default defineConfig({
  root: import.meta.dirname,
  base: "/",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": `${import.meta.dirname}/src` } },
  worker: { format: "es" },
  build: { outDir: "dist", emptyOutDir: true },
});
