import { Hono } from "hono";
import { sign, verify } from "../content/sign";
import type { AppContext, Env } from "../env";
import { apiError, base64url } from "../util";
import { callArtifactApi, loadUser } from "./internal-api";

export const UPLOAD_URL_TTL_SECONDS = 900;

/** What a signed upload URL lets its holder do: add a file as one user. */
export interface UploadGrant {
  userId: string;
  filename: string;
  artifactId?: string;
  title?: string;
  note?: string;
}

// The "upload:" prefix keeps these signatures from ever matching a content URL's.
const signedSubject = (payload: string) => `upload:${payload}`;

export async function createUploadUrl(env: Env, grant: UploadGrant) {
  const payload = base64url(new TextEncoder().encode(JSON.stringify(grant)));
  const exp = Math.floor(Date.now() / 1000) + UPLOAD_URL_TTL_SECONDS;
  const sig = await sign(env.CONTENT_SIGNING_KEY, signedSubject(payload), exp);
  return { url: `${env.APP_ORIGIN}/api/uploads/${payload}?exp=${exp}&sig=${sig}`, expiresAt: exp * 1000 };
}

function decodeGrant(payload: string): UploadGrant | null {
  try {
    const binary = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const grant = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0))));
    return typeof grant?.userId === "string" && typeof grant?.filename === "string" ? (grant as UploadGrant) : null;
  } catch {
    return null;
  }
}

/** PUT the raw file to a URL from the MCP `create_upload_url` tool; the URL is the credential. */
export const uploadRoutes = new Hono<AppContext>().put("/:payload", async (c) => {
  const payload = c.req.param("payload");
  if (!(await verify(c.env.CONTENT_SIGNING_KEY, signedSubject(payload), c.req.query("exp"), c.req.query("sig")))) {
    throw apiError(403, "bad_signature", "This upload URL is invalid or has expired");
  }
  const grant = decodeGrant(payload);
  const user = grant && (await loadUser(c.env, grant.userId));
  if (!grant || !user) throw apiError(403, "bad_signature", "This upload URL is invalid or has expired");

  const headers = new Headers({ "x-filename": encodeURIComponent(grant.filename) });
  const length = c.req.header("content-length");
  if (length !== undefined) headers.set("content-length", length);
  if (grant.title) headers.set("x-title", encodeURIComponent(grant.title));
  if (grant.note) headers.set("x-note", encodeURIComponent(grant.note));
  const path = grant.artifactId ? `/${encodeURIComponent(grant.artifactId)}/versions` : "";
  return callArtifactApi(c.env, c.executionCtx, user, path, { method: "POST", headers, body: c.req.raw.body });
});
