import { createMiddleware } from "hono/factory";
import type { AppContext, User } from "../env";
import { apiError } from "../util";
import { canUpload } from "./allowlist";
import { userFromSession } from "./session";
import { userFromToken } from "./tokens";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Resolves the caller from a bearer token or the session cookie. Cookie-authenticated
 * writes must come from the app origin: the content host is same-site, so SameSite=Lax
 * alone would let uploaded pages send credentialed writes.
 */
export const loadActor = createMiddleware<AppContext>(async (c, next) => {
  const authorization = c.req.header("authorization");
  if (authorization) {
    const match = /^Bearer\s+(\S+)$/i.exec(authorization);
    const user = match ? await userFromToken(c.env, match[1]) : null;
    if (!user) throw apiError(401, "invalid_token", "Invalid or revoked API token");
    c.set("user", user);
    c.set("authKind", "token");
    return next();
  }
  const user = await userFromSession(c);
  c.set("user", user);
  c.set("authKind", user ? "session" : null);
  const expectedAccount = c.req.header("X-Vault-Account");
  if (expectedAccount && expectedAccount !== user?.id) {
    throw apiError(409, "account_changed", "The active account changed in another tab.");
  }
  if (user && !SAFE_METHODS.has(c.req.method) && c.req.header("origin") !== c.env.APP_ORIGIN) {
    throw apiError(403, "bad_origin", "Cross-origin request refused");
  }
  return next();
});

export function requireUser(user: User | null): User {
  if (!user) throw apiError(401, "unauthenticated", "Sign in required");
  return user;
}

export function requireUploader(user: User | null, allowlist: string): User {
  const u = requireUser(user);
  if (!canUpload(allowlist, u.email)) throw apiError(403, "not_uploader", "Your account cannot upload");
  return u;
}
