import { escapeHtml } from "./escape";

// recall's markdown, rendered in the Worker on every read of a document. The subset is the one a
// published document uses: headings, paragraphs, nested lists, fenced and indented code, inline
// code, bold, italic, links, images, tables, blockquotes, rules and hard breaks.
//
// `Base` is the address a document's own files answer under. It is null for the text of a card, a note
// or a memory, which the dashboard draws in the browser and which is often plain text: there a line
// break stays a line break, a bare address is a link, a link opens a new tab, and an image is a link
// because the dashboard loads none from elsewhere.
//
// There is no "allow HTML" mode to leave on. Every character of the source is escaped before a tag
// is written around it, so markup a publisher wrote in the markdown prints as characters and a bug
// in this parser is a rendering fault rather than an injection.

// Inline code is lifted out before anything else runs over the text, so emphasis and link
// syntax inside a code span stays literal. A publisher's markdown may hold the marker itself, so
// `render` strips both markers from the source before a line of it is read. An address the
// renderer resolves is lifted out the same way: a share token holds underscores, so a link written
// back into the text would otherwise be read as emphasis and come out with a tag inside it.
const HELD = "\u0000";

// A line ending in two spaces is a break the author asked for and a single newline is not, so the
// two are marked apart before the text is escaped and written back as a tag afterwards.
const BREAK = "\u0001";

type Base = string | null;

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const SAFE_SCHEMES = ["http:", "https:", "mailto:"];

// A same-origin path is resolved against the file space of the base the page was served under, and
// may not climb out of it: a `..` that would leave `<base>/` is dropped rather than addressing
// another artifact's files.
const within = (base: string, target: string): string | null => {
  const cut = target.search(/[?#]/);
  const path = cut === -1 ? target : target.slice(0, cut);
  const suffix = cut === -1 ? "" : target.slice(cut);
  const kept: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      kept.pop();
      continue;
    }
    kept.push(segment);
  }
  return kept.length === 0 ? null : `${base}/${kept.join("/")}${suffix}`;
};

// A document is served at a base with no trailing slash and its page sets `base-uri 'none'`, so a
// relative link cannot be resolved by the browser or by a <base> tag. It is resolved here, into the
// address the artifact's own files answer on under that base. An absolute same-origin path is
// resolved the same way: a document is one artifact's files and nothing else, so `/foo` is that
// artifact's own `foo` rather than a second artifact, and the rule is one rule on an owner's page
// and on a shared one. A `//host/path` names another host rather than this one's root, so it is
// refused with everything else that leaves the deployment. Text in the dashboard has no files, so there
// a path from the root is the dashboard's own page and any other relative one is refused.
const resolveUrl = (raw: string, base: Base): string | null => {
  const target = raw.trim();
  if (target === "") return null;
  if (target.startsWith("#")) return target;
  if (target.startsWith("//")) return null;
  const scheme = SCHEME.exec(target);
  if (scheme) return SAFE_SCHEMES.includes(scheme[0].toLowerCase()) ? target : null;
  if (base === null) return target.startsWith("/") ? target : null;
  return within(base, target);
};

// A link, an image or a bare address, in one pass so an address that is a link's own text stays that.
// A bare address holds a bracket only as a pair, and of the escaped characters only `&amp;`.
const DASHBOARD_LINK = new RegExp(
  `!?\\[([^\\]]+)\\]\\(([^)\\s]+)\\)|(?<![a-z\\d])https?://(?=\\w)(?:&amp;|\\([^\\s()]*\\)|[^\\s()&*${HELD}${BREAK}])+`,
  "g",
);
const SENTENCE_END = /[.,;:!?_\]…’”]+$/;

const dashboardLinks = (escaped: string, hold: (value: string) => string): string =>
  escaped.replace(DASHBOARD_LINK, (whole, label?: string, href?: string) => {
    const address = href ?? whole.replace(SENTENCE_END, "");
    const url = resolveUrl(address, null);
    if (url === null) return whole;
    const open = hold(`<a href="${url}" target="_blank" rel="noreferrer">`);
    return label === undefined ? `${open}${hold(address)}</a>${whole.slice(address.length)}` : `${open}${label}</a>`;
  });

const documentLinks = (escaped: string, base: string, hold: (value: string) => string): string =>
  escaped
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, alt: string, src: string) => {
      const url = resolveUrl(src, base);
      return url === null ? whole : `<img src="${hold(url)}" alt="${alt}">`;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label: string, href: string) => {
      const url = resolveUrl(href, base);
      return url === null ? whole : `<a href="${hold(url)}">${label}</a>`;
    });

const inline = (text: string, base: Base): string => {
  const held: string[] = [];
  const hold = (value: string): string => `${HELD}${held.push(value) - 1}${HELD}`;
  const spans = text.replace(/`([^`]+)`/g, (_whole, code: string) => hold(`<code>${escapeHtml(code)}</code>`));
  const escaped = escapeHtml(spans);
  const marked = (base === null ? dashboardLinks(escaped, hold) : documentLinks(escaped, base, hold))
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/(^|[^\w_])_([^_]+)_/g, "$1<em>$2</em>");
  return marked.replace(new RegExp(`${HELD}(\\d+)${HELD}`, "g"), (whole, at: string) => held[Number(at)] ?? whole);
};

const paragraph = (lines: string[], base: Base): string => {
  const joined = lines
    .map((line, index) => {
      const text = line.trimEnd();
      if (index === lines.length - 1) return text;
      return /\s{2,}$/.test(line) ? `${text}${BREAK}` : `${text}\n`;
    })
    .join("");
  return `<p>${inline(joined, base)
    .replaceAll(BREAK, "<br>")
    .replaceAll("\n", base === null ? "\n" : " ")}</p>`;
};

const codeBlock = (lines: string[]): string => `<pre><code>${escapeHtml(lines.join("\n"))}</code></pre>`;

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());

const isDivider = (line: string): boolean => /^\|?[\s:|-]+\|[\s:|-]*$/.test(line.trim()) && line.includes("-");

const indent = (line: string): number => /^(\s*)/.exec(line)?.[1]?.length ?? 0;

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBER = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s*(```|~~~)/;

const marker = (line: string): RegExpExecArray | null => BULLET.exec(line) ?? NUMBER.exec(line);

// One list, items and all. An item's first line carries its marker and every line indented past it
// belongs to the item, so a nested list is the same renderer run over the lines the item holds.
const list = (lines: string[], at: number, base: Base, depth: number): { html: string; next: number } => {
  const first = lines[at] ?? "";
  const ordered = NUMBER.test(first);
  const column = indent(first);
  const items: string[][] = [];
  let index = at;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const found = marker(line);
    if (found && indent(line) === column && NUMBER.test(line) === ordered) {
      items.push([found[1] ?? ""]);
      index += 1;
      continue;
    }
    const current = items[items.length - 1];
    if (current === undefined) break;
    if (line.trim() === "") {
      const following = lines[index + 1] ?? "";
      if (following.trim() === "" || indent(following) <= column) break;
      current.push("");
      index += 1;
      continue;
    }
    if (indent(line) <= column) break;
    current.push(line.slice(column + 2));
    index += 1;
  }
  const tag = ordered ? "ol" : "ul";
  const start = ordered ? Number.parseInt(first, 10) : 1;
  const body = items.map((item) => `<li>${blocks(item, base, depth + 1)}</li>`).join("");
  return { html: `<${tag}${start === 1 ? "" : ` start="${start}"`}>${body}</${tag}>`, next: index };
};

const table = (lines: string[], at: number, base: Base): { html: string; next: number } => {
  const head = cells(lines[at] ?? "")
    .map((cell) => `<th>${inline(cell, base)}</th>`)
    .join("");
  const rows: string[] = [];
  let index = at + 2;
  while (index < lines.length && (lines[index] ?? "").trim().startsWith("|")) {
    rows.push(
      `<tr>${cells(lines[index] ?? "")
        .map((cell) => `<td>${inline(cell, base)}</td>`)
        .join("")}</tr>`,
    );
    index += 1;
  }
  return { html: `<table><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table>`, next: index };
};

const quote = (lines: string[], at: number, base: Base, depth: number): { html: string; next: number } => {
  const held: string[] = [];
  let index = at;
  while (index < lines.length && /^\s*>/.test(lines[index] ?? "")) {
    held.push((lines[index] ?? "").replace(/^\s*>\s?/, ""));
    index += 1;
  }
  return { html: `<blockquote>${blocks(held, base, depth + 1)}</blockquote>`, next: index };
};

const fenced = (lines: string[], at: number): { html: string; next: number } => {
  const held: string[] = [];
  let index = at + 1;
  while (index < lines.length && !FENCE.test(lines[index] ?? "")) {
    held.push(lines[index] ?? "");
    index += 1;
  }
  return { html: codeBlock(held), next: index + 1 };
};

const indented = (lines: string[], at: number): { html: string; next: number } => {
  const held: string[] = [];
  let index = at;
  while (index < lines.length && (/^ {4}/.test(lines[index] ?? "") || (lines[index] ?? "").trim() === "")) {
    if ((lines[index] ?? "").trim() === "" && !/^ {4}/.test(lines[index + 1] ?? "")) break;
    held.push((lines[index] ?? "").slice(4));
    index += 1;
  }
  return { html: codeBlock(held), next: index };
};

// How deep a list or a quote may nest before the rest is printed as text. A quote and a list each
// recurse once per level, so without this a three-kilobyte document of nothing but `>` runs the
// renderer out of stack or out of CPU; the ceiling on a document's size bounds neither.
const MAX_DEPTH = 16;

const blocks = (lines: string[], base: Base, depth: number): string => {
  if (depth > MAX_DEPTH) return lines.length === 0 ? "" : paragraph(lines, base);
  const out: string[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? "";
    if (line.trim() === "") {
      at += 1;
      continue;
    }
    if (FENCE.test(line)) {
      const block = fenced(lines, at);
      out.push(block.html);
      at = block.next;
      continue;
    }
    if (RULE.test(line)) {
      out.push("<hr>");
      at += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      out.push(`<h${level}>${inline(heading[2] ?? "", base)}</h${level}>`);
      at += 1;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const block = quote(lines, at, base, depth);
      out.push(block.html);
      at = block.next;
      continue;
    }
    if (line.trim().startsWith("|") && isDivider(lines[at + 1] ?? "")) {
      const block = table(lines, at, base);
      out.push(block.html);
      at = block.next;
      continue;
    }
    if (marker(line)) {
      const block = list(lines, at, base, depth);
      out.push(block.html);
      at = block.next;
      continue;
    }
    if (/^ {4}/.test(line)) {
      const block = indented(lines, at);
      out.push(block.html);
      at = block.next;
      continue;
    }
    const held: string[] = [];
    while (at < lines.length) {
      const next = lines[at] ?? "";
      if (next.trim() === "" || FENCE.test(next) || HEADING.test(next) || RULE.test(next) || marker(next)) break;
      if (/^\s*>/.test(next)) break;
      held.push(next);
      at += 1;
    }
    out.push(paragraph(held, base));
  }
  return out.join("");
};

export const render = (markdown: string, base: Base): string =>
  blocks(markdown.replaceAll(HELD, "").replaceAll(BREAK, "").replaceAll("\r\n", "\n").split("\n"), base, 0);

const UNESCAPED: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

// The words alone, on one line, for a short preview. A preview may be cut off inside a link or before
// the mark that closes it, so a mark left over goes too.
export const plain = (markdown: string): string =>
  render(markdown.replace(/\[([^\]]*)(?:\]\([^)]*)?$/, "$1"), null)
    .replace(/<\/?(?:a|strong|em|code)\b[^>]*>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\*\*|`/g, "")
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => UNESCAPED[entity] ?? entity)
    .replace(/\s+/g, " ")
    .trim();
