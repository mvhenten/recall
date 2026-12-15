import { ArtifactManifestSchema } from "../typespec/generated/schemas";
import { DEFAULT_PAGE_ROWS, fail, isInteger, isOneOf, isRecord, MAX_QUERY_CHARS, type Parsed } from "./model";

export const artifactTypes = ["site", "document", "audio", "podcast"] as const;
export type ArtifactType = (typeof artifactTypes)[number];

export const readPermissions = ["private", "account"] as const;
export type ReadPermission = (typeof readPermissions)[number];

export const writePermissions = ["owner", "account"] as const;
export type WritePermission = (typeof writePermissions)[number];

export interface ArtifactFile {
  path: string;
  bytes: number;
  contentType: string;
}

export interface ArtifactRecord {
  name: string;
  rev: number;
  type: ArtifactType;
  title: string;
  description: string;
  read: ReadPermission;
  write: WritePermission;
  entryPath: string;
  files: ArtifactFile[];
  formOrigins: string[];
  fileCount: number;
  bytes: number;
  createdAt: number;
  updatedAt: number;
  ownerUserId: string;
  lastWriter: string;
  artifactId: string;
}

// One revision of one incarnation: the current one off the artifact row, or a kept previous one.
// `createdAt` is when that revision was published.
export interface ArtifactVersionRecord {
  name: string;
  rev: number;
  type: ArtifactType;
  files: ArtifactFile[];
  bytes: number;
  lastWriter: string;
  createdAt: number;
}

export interface ArtifactView {
  name: string;
  url: string;
  type: ArtifactType;
  title: string;
  description: string;
  read: ReadPermission;
  write: WritePermission;
  fileCount: number;
  bytes: number;
  createdAt: number;
  updatedAt: number;
  lastWriter: string;
  artifactId: string;
  artifactVersion: number;
  // How many live shares the artifact holds, and zero where the deployment shares nothing, so the
  // row, the owner's bar and an agent reading a listing all say what is shared from one field and
  // none of them can change it.
  shareCount: number;
  formOrigins: string[];
}

// Where the dashboard manages one artifact's shares, which an owner's bar on the artifact page
// links to: the artifact's panel on the Artifacts page.
export const sharesPath = (name: string): string => `/artifacts?artifact=${encodeURIComponent(name)}`;

export const MAX_CONNECTOR_HTML_BYTES = 16_777_216;

export const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
export const MAX_FILE_BYTES = MAX_ARTIFACT_BYTES;
export const MAX_FILES = 200;
// A podcast is exempt from the artifact total and holds at most MAX_FILES episodes of this size.
export const MAX_EPISODE_BYTES = 32 * 1024 * 1024;
export const MAX_TITLE_CHARS = 200;
export const MAX_DESCRIPTION_CHARS = 500;
export const MAX_PATH_BYTES = 512;
export const MAX_CONTENT_TYPE_CHARS = 255;

// How much of a document's source the raw view inlines. The page escapes what it prints and
// concatenates it into one HTML string, so inlining a 32 MB file would hold three copies of it in
// UTF-16 at once; past this only the start is read and the page points at the file's own address,
// which streams the rest as text/markdown.
export const RAW_INLINE_BYTES = 128 * 1024;

export const ARTIFACT_CONTENT_TYPE = "text/html; charset=utf-8";

export const AUDIO_EXTENSIONS = ["mp3", "m4a", "aac", "ogg", "opus", "wav", "flac"] as const;

export const DOCUMENT_EXTENSIONS = ["md", "markdown"] as const;

// What an extension answers as. The publish derives a file's content type from its path, so one
// artifact never answers two types for one byte stream and no caller names the header a reader
// gets back.
const CONTENT_TYPES: Record<string, string> = {
  html: ARTIFACT_CONTENT_TYPE,
  htm: ARTIFACT_CONTENT_TYPE,
  md: "text/markdown; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  pdf: "application/pdf",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
  mjs: "text/javascript; charset=utf-8",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
  flac: "audio/flac",
};

const extensionOf = (path: string): string => {
  const dot = path.lastIndexOf(".");
  return dot === -1 ? "" : path.slice(dot + 1).toLowerCase();
};

export const contentTypeFor = (path: string): string => CONTENT_TYPES[extensionOf(path)] ?? "application/octet-stream";

// The one place a revision is read. Revision 0 names the pre-container layout, where a one-file
// site's bytes sit at the bare key and nothing is ever written again; every revision from 1 on
// holds its files under a prefix of its own, which is what makes a publish atomic.
export const fileKey = (userId: string, name: string, rev: number, path: string): string =>
  rev === 0 ? `${userId}/${name}` : `${userId}/${name}/${rev}/${path}`;

export const artifactPrefix = (userId: string, name: string): string => `${userId}/${name}/`;

export const revisionPrefix = (userId: string, name: string, rev: number): string => `${userId}/${name}/${rev}/`;

// A file marked keep is copied from the revision being replaced and its part is not sent, so an
// edit sends the markdown and any new image rather than every file the artifact holds. A sent file
// with no declared content type answers with the one its extension names.
export type ManifestFile = { path: string; keep: true } | { path: string; bytes: number; contentType: string | null };

export interface Manifest {
  type: ArtifactType;
  title: string;
  description: string;
  read: ReadPermission;
  write: WritePermission;
  files: ManifestFile[];
  formOrigins: string[];
}

const TYPE_MESSAGE = `type must be one of ${artifactTypes.join(", ")}`;
const READ_MESSAGE = `read must be one of ${readPermissions.join(", ")}`;
const WRITE_MESSAGE = `write must be one of ${writePermissions.join(", ")}`;
const META_MESSAGE = `title must hold at most ${MAX_TITLE_CHARS} characters and description at most ${MAX_DESCRIPTION_CHARS}`;
const FILES_MESSAGE = `files must name 1 to ${MAX_FILES} files`;
const PATH_MESSAGE = `a file path is segments joined by /, with no leading /, no empty, . or .. segment, no control character, and at most ${MAX_PATH_BYTES} UTF-8 bytes`;
const CONTENT_TYPE_MESSAGE = `contentType must be a media type without parameters, such as image/png, of at most ${MAX_CONTENT_TYPE_CHARS} characters`;
const BYTES_MESSAGE = "each file must declare bytes as a whole number of zero or more, or keep: true";
const FORM_ORIGINS_MESSAGE =
  "formOrigins lists at most 10 https origins such as https://github.com: scheme, lower-case host and optional port, nothing after it";
const MANIFEST_MESSAGE = "the manifest must name type, title, description, read, write and files";

export const parseArtifactType = (value: unknown): Parsed<ArtifactType> =>
  isOneOf(artifactTypes, value) ? { ok: true, value } : fail(TYPE_MESSAGE);

const hasControl = (text: string): boolean =>
  [...text].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);
const MEDIA_TYPE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*$/;

export const utf8Bytes = (text: string): number => new TextEncoder().encode(text).byteLength;

// A path keeps its case and is matched exactly, so the address a page's own reference resolves to
// is the one the manifest named.
export const parseFilePath = (value: unknown): Parsed<string> => {
  if (typeof value !== "string" || value === "" || hasControl(value) || utf8Bytes(value) > MAX_PATH_BYTES) {
    return fail(PATH_MESSAGE);
  }
  if (value.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
    return fail(PATH_MESSAGE);
  }
  return { ok: true, value };
};

// The file an address names. An empty path or one ending in / names the index.html under it, so a
// site's `about/` link answers the page it means.
export const askedPath = (path: string): string => (path === "" || path.endsWith("/") ? `${path}index.html` : path);

// Every track of an audio artifact plays in a browser's audio element, so the extensions are the
// ones it takes and the refusal names all seven rather than only the file that failed.
export const parseAudioFiles = (paths: readonly string[]): Parsed<string[]> => {
  for (const path of paths) {
    if (!(AUDIO_EXTENSIONS as readonly string[]).includes(extensionOf(path))) {
      return fail(
        `an audio or podcast artifact holds files ending ${AUDIO_EXTENSIONS.map((one) => `.${one}`).join(", ")}`,
      );
    }
  }
  return { ok: true, value: [...paths] };
};

// Each file's size is declared, because R2 takes a stream only where its length is known: the
// publish hands the part to storage as it arrives rather than buffering it, and a part that does
// not hold exactly what was declared is refused instead of stored short.
// An append's files are counted with the episodes the podcast already holds, so its own count is
// checked there and answers as a full podcast rather than as a malformed manifest.
const parseManifestFiles = (value: unknown, append: boolean): Parsed<ManifestFile[]> => {
  if (!Array.isArray(value) || value.length < 1 || (!append && value.length > MAX_FILES)) return fail(FILES_MESSAGE);
  const named: ManifestFile[] = [];
  for (const file of value) {
    if (!isRecord(file)) return fail(FILES_MESSAGE);
    const path = parseFilePath(file.path);
    if (!path.ok) return path;
    if (file.keep === true) {
      named.push({ path: path.value, keep: true });
      continue;
    }
    if (!isInteger(file.bytes, 0, Number.MAX_SAFE_INTEGER)) return fail(BYTES_MESSAGE);
    if (
      file.contentType !== undefined &&
      (typeof file.contentType !== "string" ||
        file.contentType.length > MAX_CONTENT_TYPE_CHARS ||
        !MEDIA_TYPE.test(file.contentType))
    ) {
      return fail(CONTENT_TYPE_MESSAGE);
    }
    named.push({ path: path.value, bytes: file.bytes, contentType: file.contentType ?? null });
  }
  return { ok: true, value: named };
};

// The origin check refuses what the pattern lets through and a browser reads differently: `:443`,
// a port past 65535, and any entry the URL parser rewrites. A host whose last label is all digits is
// an IPv4 address to the URL parser, never a DNS name.
const IP_LITERAL = /\.[0-9]+(:[0-9]+)?$/;
const parseFormOrigins = (value: unknown, type: ArtifactType): Parsed<string[]> => {
  const listed = ArtifactManifestSchema.shape.formOrigins.safeParse(value);
  if (!listed.success) return fail(FORM_ORIGINS_MESSAGE);
  const origins = listed.data ?? [];
  if (origins.some((origin) => URL.parse(origin)?.origin !== origin || IP_LITERAL.test(origin))) {
    return fail(FORM_ORIGINS_MESSAGE);
  }
  if (new Set(origins).size !== origins.length) return fail("formOrigins must name each origin once");
  if (origins.length > 0 && type !== "site")
    return fail(`formOrigins applies to a site, and this manifest names a ${type}`);
  return { ok: true, value: origins };
};

// The publish's first gate. A manifest that names a type, a permission, a title or a path the
// service does not take is refused here, before a byte of the body is read and before storage is
// touched at all.
export const parseManifest = (value: unknown, append: boolean): Parsed<Manifest> => {
  if (!isRecord(value)) return fail(MANIFEST_MESSAGE);
  const { type, title, description, read, write } = value;
  if (!isOneOf(artifactTypes, type)) return fail(TYPE_MESSAGE);
  if (typeof title !== "string" || title.length > MAX_TITLE_CHARS) return fail(META_MESSAGE);
  if (typeof description !== "string" || description.length > MAX_DESCRIPTION_CHARS) return fail(META_MESSAGE);
  if (!isOneOf(readPermissions, read)) return fail(READ_MESSAGE);
  if (!isOneOf(writePermissions, write)) return fail(WRITE_MESSAGE);
  const formOrigins = parseFormOrigins(value.formOrigins, type);
  if (!formOrigins.ok) return formOrigins;
  const parsed = parseManifestFiles(value.files, append);
  if (!parsed.ok) return parsed;
  const files = parsed.value;
  const paths = files.map((file) => file.path);
  if (new Set(paths).size !== paths.length) return fail("files must name each path once");
  if (type === "audio" || type === "podcast") {
    const audio = parseAudioFiles(paths);
    if (!audio.ok) return audio;
  }
  const entry = paths[0] ?? "";
  if (type === "document" && !(DOCUMENT_EXTENSIONS as readonly string[]).includes(extensionOf(entry))) {
    return fail(`a document's first file ends ${DOCUMENT_EXTENSIONS.map((one) => `.${one}`).join(" or ")}`);
  }
  return { ok: true, value: { type, title, description, read, write, files, formOrigins: formOrigins.value } };
};

// What one page of the shelf is asked for. The sort arrives already folded onto one the list holds
// by the listing component, which owns the parameter and the keys.
export interface ArtifactListInput {
  query: string;
  type: ArtifactType | "";
  cursor: string;
  limit: number;
  sort: string;
  // The session that published a version, or empty for every artifact.
  sessionId: string;
}

export const MAX_SESSION_ID_BYTES = 64;

// The session a publish or a comment came from: nonblank and at most 64 UTF-8 bytes, the bound
// an inbox session id takes, since a connector trigger matches the two the same way.
export const parseArtifactSession = (value: unknown): Parsed<string> =>
  typeof value === "string" && value.trim() !== "" && utf8Bytes(value) <= MAX_SESSION_ID_BYTES
    ? { ok: true, value }
    : fail(`a session id is nonblank and at most ${MAX_SESSION_ID_BYTES} UTF-8 bytes`);

export const parseArtifactList = (params: URLSearchParams, sort: string): Parsed<ArtifactListInput> => {
  const query = params.get("q") ?? "";
  if (query.length > MAX_QUERY_CHARS) return fail(`q must hold at most ${MAX_QUERY_CHARS} characters`);
  const asked = params.get("type") ?? "";
  const type = asked === "" ? ({ ok: true, value: "" } as const) : parseArtifactType(asked);
  if (!type.ok) return type;
  const limit = Number(params.get("limit") ?? DEFAULT_PAGE_ROWS);
  if (!isInteger(limit, 1, 100)) return fail("limit must be a whole number from 1 to 100");
  const sessionId = params.get("sessionId");
  const session = sessionId === null ? ({ ok: true, value: "" } as const) : parseArtifactSession(sessionId);
  if (!session.ok) return session;
  return {
    ok: true,
    value: { query, type: type.value, cursor: params.get("cursor") ?? "", limit, sort, sessionId: session.value },
  };
};

export const readArtifactFile = (
  bucket: R2Bucket,
  userId: string,
  name: string,
  rev: number,
  path: string,
): Promise<R2ObjectBody | null> => bucket.get(fileKey(userId, name, rev, path));

export const headArtifactFile = (
  bucket: R2Bucket,
  userId: string,
  name: string,
  rev: number,
  path: string,
): Promise<R2Object | null> => bucket.head(fileKey(userId, name, rev, path));

// R2 deletes at most 1,000 keys a call.
export const R2_DELETE_BATCH = 1_000;

export const deleteKeys = async (bucket: R2Bucket, keys: readonly string[]): Promise<void> => {
  for (let start = 0; start < keys.length; start += R2_DELETE_BATCH) {
    await bucket.delete(keys.slice(start, start + R2_DELETE_BATCH));
  }
};

const deletePrefix = async (bucket: R2Bucket, prefix: string): Promise<void> => {
  let cursor: string | undefined;
  for (;;) {
    const page = await bucket.list({ prefix, cursor });
    if (page.objects.length > 0) await bucket.delete(page.objects.map((object) => object.key));
    if (!page.truncated) return;
    cursor = page.cursor;
  }
};

// A revision a failed publish wrote. At revision 0 the bytes are the bare legacy key and
// there is no prefix to walk.
export const deleteRevision = async (bucket: R2Bucket, userId: string, name: string, rev: number): Promise<void> => {
  if (rev === 0) return bucket.delete(fileKey(userId, name, 0, ""));
  return deletePrefix(bucket, revisionPrefix(userId, name, rev));
};
