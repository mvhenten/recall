import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

// The index an agent reads first: every page as raw markdown, home first, then the
// docs in sidebar order.
export const GET: APIRoute = async ({ site }) => {
  if (site === undefined) throw new Error("astro.config.mjs must set site");
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const entries = await getCollection("docs");
  const home = entries.find((entry) => entry.id === "index");
  if (home === undefined) throw new Error("The site has no home page");
  const docs = entries.filter((entry) => entry !== home).sort((a, b) => (a.data.sidebar.order ?? 0) - (b.data.sidebar.order ?? 0));
  const raw = (id: string) => new URL(`${base}/${id === "index" ? "" : `${id}/`}index.md`, site).href;
  const lines = [`# ${home.data.title}`, "", "Open the Markdown links for the pages you need.", "", "## Pages", ""];
  for (const entry of [home, ...docs]) lines.push(`- [${entry.data.title}](${raw(entry.id)})`);
  lines.push("");
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
