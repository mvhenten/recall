import { z } from "zod";
import { base64url } from "./shares";

export const VIEW_PREFIX = "/view";
export const VIEW_TTL_MS = 12 * 3_600_000;
export const UPLOAD_TTL_MS = 15 * 60_000;

// How a reader holding a view address got in: as an account that reads the artifact, or through
// one share. Every file request repeats that lane's own check.
// A browser opening an artifact's page goes in on the access that page checked: its owner, or the
// account read permission. An account reading through the API, recall_versions included, also goes
// in on an invite.
const ViewLaneSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("browser"), userId: z.string() }),
  z.object({ kind: z.literal("account"), userId: z.string() }),
  z.object({ kind: z.literal("share"), shareId: z.string() }),
]);

const ViewClaimsSchema = z.object({
  purpose: z.literal("view"),
  ownerUserId: z.string(),
  name: z.string(),
  rev: z.number().int().nonnegative(),
  expiresAt: z.number().int(),
  lane: ViewLaneSchema,
});

const UploadClaimsSchema = z.object({
  purpose: z.literal("publish"),
  userId: z.string(),
  clientId: z.string(),
  signInId: z.string(),
  name: z.string(),
  sessionId: z.string().nullable(),
  expiresAt: z.number().int(),
});

export type ViewLane = z.infer<typeof ViewLaneSchema>;
export type ViewClaims = z.infer<typeof ViewClaimsSchema>;
export type UploadClaims = z.infer<typeof UploadClaimsSchema>;

const fromBase64url = (text: string): Uint8Array | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

const hmacKey = (secret: string): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);

const sign = async (secret: string, claims: ViewClaims | UploadClaims): Promise<string> => {
  const payload = base64url(new TextEncoder().encode(JSON.stringify(claims)));
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(payload));
  return `${payload}.${base64url(new Uint8Array(signature))}`;
};

// The claims a token carries once its signature holds, or null. Expiry is the caller's to judge,
// because an expired upload token answers its own refusal.
const verified = async (secret: string, token: string): Promise<unknown> => {
  const [payload, signature, ...extra] = token.split(".");
  if (payload === undefined || signature === undefined || extra.length > 0) return null;
  const signed = fromBase64url(signature);
  const body = fromBase64url(payload);
  if (signed === null || body === null) return null;
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret), signed, new TextEncoder().encode(payload));
  if (!valid) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
};

export const signViewToken = (secret: string, claims: Omit<ViewClaims, "purpose">): Promise<string> =>
  sign(secret, { purpose: "view", ...claims });

export const signUploadToken = (secret: string, claims: Omit<UploadClaims, "purpose">): Promise<string> =>
  sign(secret, { purpose: "publish", ...claims });

export const readViewToken = async (secret: string, token: string, now: number): Promise<ViewClaims | null> => {
  const claims = ViewClaimsSchema.safeParse(await verified(secret, token));
  if (!claims.success || claims.data.expiresAt <= now) return null;
  return claims.data;
};

export const readUploadToken = async (secret: string, token: string): Promise<UploadClaims | null> => {
  const claims = UploadClaimsSchema.safeParse(await verified(secret, token));
  return claims.success ? claims.data : null;
};

// A signed token has a dot in it and a device or connector token never does, so the shape alone
// says which lookup a bearer goes to.
export const isSignedToken = (token: string): boolean => token.includes(".");

export const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

export const viewAddress = (hostname: string, token: string, path: string): string =>
  `https://${hostname}${VIEW_PREFIX}/${token}/${encodePath(path)}`;
