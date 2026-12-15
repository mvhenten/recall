import { posix } from "node:path";
import type { Definition, Heading, Image, Link, Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { toString } from "mdast-util-to-string";
import { gfm } from "micromark-extension-gfm";

export type SourceFile = { path: string; text: string };

export type GeneratedPage = { file: string; title: string; order: number | undefined; body: string };

export type GeneratedSite = { pages: GeneratedPage[]; images: string[] };

type Edit = { start: number; end: number; text: string };

type Target = { url: string; image: string | undefined; page: string | undefined };

const HOME = "README.md";
const IMAGE = /\.(avif|gif|jpe?g|png|svg|webp)$/i;
const ABSOLUTE = /^([a-z][a-z\d+.-]*:|\/)/i;

const isPage = (path: string): boolean => path === HOME || /^docs\/[^/]+\.md$/.test(path);

const slugify = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z\d_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

const pageUrl = (path: string): string => (path === HOME ? "/" : `/docs/${slugify(posix.basename(path, ".md"))}/`);

const generatedFile = (path: string): string => (path === HOME ? "index.md" : `docs/${slugify(posix.basename(path, ".md"))}.md`);

const relativeUrl = (from: string, to: string): string => {
  const relative = posix.relative(from, to);
  return relative === "" ? "./" : `${relative}/`;
};

const splitHash = (url: string): [string, string] => {
  const hash = url.indexOf("#");
  return hash === -1 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
};

const resolveTarget = (url: string, from: string, image: boolean, exists: (path: string) => boolean, blobBase: string): Target | undefined => {
  if (url === "" || url.startsWith("#") || ABSOLUTE.test(url)) return undefined;
  const [raw, hash] = splitHash(url);
  const path = posix.normalize(posix.join(posix.dirname(from), decodeURI(raw.split("?")[0])));
  if (path.startsWith("../") || !exists(path)) throw new Error(`${from}: the link "${url}" points at ${path}, which does not exist`);
  if (isPage(path)) return { url: `${relativeUrl(pageUrl(from), pageUrl(path))}${hash}`, image: undefined, page: path };
  if (image && IMAGE.test(path)) return { url: `./${posix.relative(posix.dirname(from), path)}`, image: path, page: undefined };
  return { url: `${blobBase.replace(/\/$/, "")}/${encodeURI(path)}${hash}`, image: undefined, page: undefined };
};

const unescape = (raw: string): string => raw.replace(/\\([!-/:-@[-`{-~])/g, "$1");

const readDestination = (text: string, at: number): { start: number; end: number } => {
  let start = at;
  while (/\s/.test(text[start] ?? "")) start++;
  if (text[start] === "<") return { start: start + 1, end: text.indexOf(">", start) };
  let end = start;
  let depth = 0;
  while (end < text.length && !/\s/.test(text[end])) {
    if (text[end] === "\\") end++;
    else if (text[end] === "(") depth++;
    else if (text[end] === ")" && depth-- === 0) break;
    end++;
  }
  return { start, end };
};

const destinationRange = (node: Link | Image | Definition, source: string): { start: number; end: number } => {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) throw new Error(`The link "${node.url}" has no position`);
  const text = source.slice(start, end);
  if (node.type === "definition") {
    const label = /^\[(?:\\.|[^\\\]])*\]:/.exec(text);
    if (label === null) throw new Error(`Cannot find the destination of the definition "${node.url}"`);
    const range = readDestination(text, label[0].length);
    return { start: start + range.start, end: start + range.end };
  }
  for (let open = text.lastIndexOf("]("); open !== -1; open = text.lastIndexOf("](", open - 1)) {
    const range = readDestination(text, open + 2);
    if (unescape(text.slice(range.start, range.end)) === node.url) return { start: start + range.start, end: start + range.end };
  }
  throw new Error(`Cannot find the destination of the link "${node.url}"`);
};

const descendants = (node: Nodes): Nodes[] => [node, ...("children" in node ? node.children.flatMap(descendants) : [])];

const isLink = (node: Nodes): node is Link | Image | Definition => node.type === "link" || node.type === "image" || node.type === "definition";

const pageOrderUrls = (tree: Root): string[] => {
  const nodes = descendants(tree);
  const definitions = new Map(nodes.flatMap((node) => (node.type === "definition" ? [[node.identifier, node.url] as const] : [])));
  return nodes.flatMap((node) => {
    if (node.type === "link") return [node.url];
    if (node.type !== "linkReference") return [];
    const url = definitions.get(node.identifier);
    return url === undefined ? [] : [url];
  });
};

const firstTitle = (node: Nodes): Heading | undefined => {
  if (node.type === "heading" && node.depth === 1) return node;
  if (!("children" in node)) return undefined;
  for (const child of node.children) {
    const heading = firstTitle(child);
    if (heading !== undefined) return heading;
  }
  return undefined;
};

const convert = (file: SourceFile, exists: (path: string) => boolean, blobBase: string) => {
  const tree = fromMarkdown(file.text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const heading = firstTitle(tree);
  if (heading === undefined) throw new Error(`${file.path} has no "# " title heading`);
  const headingStart = heading.position?.start.offset ?? 0;
  const headingEnd = heading.position?.end.offset ?? 0;
  const blankAfter = /^\s*/.exec(file.text.slice(headingEnd))?.[0].length ?? 0;
  const edits: Edit[] = [{ start: headingStart, end: headingEnd + blankAfter, text: "" }];
  const nodes = descendants(tree);
  const imageReferences = new Set(nodes.flatMap((node) => (node.type === "imageReference" ? [node.identifier] : [])));
  const images: string[] = [];
  for (const node of nodes.filter(isLink)) {
    const image = node.type === "image" || (node.type === "definition" && imageReferences.has(node.identifier));
    const target = resolveTarget(node.url, file.path, image, exists, blobBase);
    if (target === undefined) continue;
    if (target.image !== undefined) images.push(target.image);
    const range = destinationRange(node, file.text);
    if (range.start >= headingStart && range.end <= headingEnd) continue;
    edits.push({ ...range, text: target.url });
  }
  const body = edits
    .sort((a, b) => b.start - a.start)
    .reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), file.text)
    .trim();
  const links = pageOrderUrls(tree).flatMap((url) => resolveTarget(url, file.path, false, exists, blobBase)?.page ?? []);
  return { title: toString(heading), body, links, images };
};

export const buildSite = (files: SourceFile[], exists: (path: string) => boolean, blobBase: string): GeneratedSite => {
  const home = files.find((file) => file.path === HOME);
  if (home === undefined) throw new Error(`The source has no ${HOME}`);
  const docs = files.filter((file) => file.path !== HOME).sort((a, b) => a.path.localeCompare(b.path));
  const notPage = docs.find((file) => !isPage(file.path));
  if (notPage !== undefined) throw new Error(`${notPage.path} is not README.md or a top-level docs/*.md file`);
  const slugs = new Map<string, string>();
  for (const doc of docs) {
    const file = generatedFile(doc.path);
    const other = slugs.get(file);
    if (other !== undefined) throw new Error(`${other} and ${doc.path} both become the page ${pageUrl(doc.path)}`);
    slugs.set(file, doc.path);
  }
  const converted = new Map([home, ...docs].map((file) => [file.path, convert(file, exists, blobBase)]));
  const order = [...new Set([...(converted.get(HOME)?.links ?? []).filter((path) => path !== HOME), ...docs.map((doc) => doc.path)])];
  const pages = [home, ...docs].map((file) => {
    const page = converted.get(file.path);
    if (page === undefined) throw new Error(`${file.path} was not converted`);
    return { file: generatedFile(file.path), title: page.title, order: file.path === HOME ? undefined : order.indexOf(file.path) + 1, body: page.body };
  });
  const images = [...new Set([...converted.values()].flatMap((page) => page.images))];
  return { pages, images };
};

export const pageSource = (page: GeneratedPage): string =>
  [
    "---",
    `title: ${JSON.stringify(page.title)}`,
    ...(page.order === undefined ? [] : ["sidebar:", `  order: ${page.order}`]),
    "---",
    "",
    page.body,
    "",
  ].join("\n");
