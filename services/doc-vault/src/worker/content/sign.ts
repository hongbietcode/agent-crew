import type { Env } from "../env";
import { base64url } from "../util";
import { specForFormat } from "../artifacts/formats";
import type { VersionRow } from "../artifacts/model";

export const CONTENT_URL_TTL_SECONDS = 3600;

async function hmacKey(secret: string, usage: "sign" | "verify") {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    usage,
  ]);
}

const message = (versionId: string, exp: number) => new TextEncoder().encode(`${versionId}.${exp}`);

function fromBase64url(value: string): Uint8Array | null {
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function sign(secret: string, versionId: string, exp: number): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), message(versionId, exp));
  return base64url(new Uint8Array(signature));
}

export async function verify(secret: string, versionId: string, exp: string | undefined, sig: string | undefined) {
  const expiry = Number(exp);
  if (!sig || !Number.isSafeInteger(expiry) || expiry * 1000 < Date.now()) return false;
  const signature = fromBase64url(sig);
  if (!signature) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), signature, message(versionId, expiry));
}

/**
 * Signed URLs on the content origin. md and epub open in a viewer page; every other
 * format (and any download) is served raw.
 */
export async function contentUrls(env: Env, version: VersionRow, download = false) {
  const exp = Math.floor(Date.now() / 1000) + CONTENT_URL_TTL_SECONDS;
  const query = `exp=${exp}&sig=${await sign(env.CONTENT_SIGNING_KEY, version.id, exp)}`;
  const path = (kind: string) => `${env.CONTENT_ORIGIN}/${kind}/${version.id}/${encodeURIComponent(version.filename)}`;
  const rawUrl = `${path("raw")}?${query}${download ? "&download=1" : ""}`;
  const viewer = specForFormat(version.format)?.viewer;
  return {
    url: viewer && !download ? `${path("view")}?${query}` : rawUrl,
    rawUrl,
    expiresAt: exp * 1000,
  };
}
