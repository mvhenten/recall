import react from "@astrojs/react";
import starlight from "@astrojs/starlight";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://recall.technischepartij.nl",
  trailingSlash: "always",
  integrations: [
    starlight({
      title: "recall",
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/mvhenten/recall" }],
      customCss: ["./src/styles/global.css"],
      components: {
        Header: "./src/components/shell/Header.astro",
        MobileMenuFooter: "./src/components/shell/MobileMenuFooter.astro",
        Sidebar: "./src/components/shell/Sidebar.astro",
        PageTitle: "./src/components/shell/PageTitle.astro",
        PageSidebar: "./src/components/shell/PageSidebar.astro",
        TwoColumnContent: "./src/components/shell/TwoColumnContent.astro",
      },
      head: [
        // Restore the panes' collapsed state and width before the first paint, so they
        // never jump (see src/components/shell/pane.ts).
        {
          tag: "script",
          content: `const root = document.documentElement;
for (const pane of ["sidebar", "sections"]) {
  if (localStorage.getItem("fabric-" + pane) === "collapsed") root.dataset[pane] = "collapsed";
  const width = localStorage.getItem("fabric-" + pane + "-width");
  if (width) root.style.setProperty("--fabric-" + pane + "-width", width + "px");
}`,
        },
      ],
      sidebar: [
        { label: "Start here", items: ["index"] },
        { label: "Docs", items: [{ autogenerate: { directory: "docs" } }] },
      ],
    }),
    react(),
  ],
  vite: { plugins: [tailwindcss()] },
});
