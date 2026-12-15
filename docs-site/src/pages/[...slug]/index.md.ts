import type { APIRoute, GetStaticPaths, InferGetStaticPropsType } from "astro";
import { getCollection } from "astro:content";

// Every page is also served as raw markdown at its own URL plus index.md, beside the
// page, so its page-relative links resolve the same way.
export const getStaticPaths = (async () =>
  (await getCollection("docs")).map((entry) => ({
    params: { slug: entry.id === "index" ? undefined : entry.id },
    props: { entry },
  }))) satisfies GetStaticPaths;

type Props = InferGetStaticPropsType<typeof getStaticPaths>;

export const GET: APIRoute<Props> = ({ props }) =>
  new Response(`# ${props.entry.data.title}\n\n${props.entry.body ?? ""}\n`, {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
