import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The build lands in dashboard/dist, which the Worker binds as its static assets: it answers the
// app's one page itself, behind the Access sign-in, and every file the page loads under
// /dashboard/assets.
export default defineConfig({
  root: import.meta.dirname,
  base: "/dashboard/",
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
});
