import { Google, decodeIdToken, generateCodeVerifier, generateState } from "arctic";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppContext, Env } from "../env";
import { apiError, randomToken } from "../util";
import { createSession, destroySession, upsertUser } from "./session";

const OAUTH_COOKIE = "__Host-dv_oauth";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

interface OAuthState {
  state: string;
  verifier: string;
  nonce: string;
  next: string;
}

interface GoogleClaims {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nonce?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

const google = (env: Env) =>
  new Google(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, `${env.APP_ORIGIN}/auth/google/callback`);

/** Keeps `next` only when it resolves to a path on the app origin. */
export function safeNext(next: string | undefined, appOrigin: string): string {
  if (!next || !next.startsWith("/")) return "/";
  try {
    // Resolve as a browser would: `/\t/evil.com` drops the tab and becomes `//evil.com`.
    const url = new URL(next, appOrigin);
    if (url.origin !== new URL(appOrigin).origin) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

function claimsAreValid(claims: GoogleClaims, env: Env, nonce: string): claims is GoogleClaims & { email: string } {
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  return (
    GOOGLE_ISSUERS.has(claims.iss ?? "") &&
    audiences.includes(env.GOOGLE_CLIENT_ID) &&
    typeof claims.exp === "number" &&
    claims.exp * 1000 > Date.now() &&
    claims.nonce === nonce &&
    claims.email_verified === true &&
    typeof claims.email === "string"
  );
}

export const oauthRoutes = new Hono<AppContext>()
  .get("/google/start", (c) => {
    const flow: OAuthState = {
      state: generateState(),
      verifier: generateCodeVerifier(),
      nonce: randomToken(16),
      next: safeNext(c.req.query("next"), c.env.APP_ORIGIN),
    };
    const url = google(c.env).createAuthorizationURL(flow.state, flow.verifier, ["openid", "email", "profile"]);
    url.searchParams.set("nonce", flow.nonce);
    url.searchParams.set("prompt", "select_account");
    setCookie(c, OAUTH_COOKIE, btoa(JSON.stringify(flow)), {
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
      maxAge: 600,
    });
    return c.redirect(url.toString(), 302);
  })
  .get("/google/callback", async (c) => {
    const raw = getCookie(c, OAUTH_COOKIE);
    deleteCookie(c, OAUTH_COOKIE, { path: "/", secure: true });
    let flow: OAuthState | null = null;
    try {
      flow = raw ? (JSON.parse(atob(raw)) as OAuthState) : null;
    } catch {
      flow = null;
    }
    const code = c.req.query("code");
    if (!flow || !code || c.req.query("state") !== flow.state) {
      return c.text("Sign-in failed: invalid or expired state. Try again.", 400);
    }
    let claims: GoogleClaims;
    try {
      const tokens = await google(c.env).validateAuthorizationCode(code, flow.verifier);
      claims = decodeIdToken(tokens.idToken()) as GoogleClaims;
    } catch {
      return c.text("Sign-in failed: Google rejected the authorization code.", 400);
    }
    if (!claimsAreValid(claims, c.env, flow.nonce)) {
      return c.text("Sign-in failed: the Google account could not be verified.", 403);
    }
    const user = await upsertUser(c.env, {
      email: claims.email,
      name: claims.name ?? "",
      picture: claims.picture ?? "",
    });
    await createSession(c, user.id);
    return c.redirect(safeNext(flow.next, c.env.APP_ORIGIN), 302);
  })
  .post("/logout", async (c) => {
    if (c.req.header("origin") !== c.env.APP_ORIGIN || c.get("authKind") === "token") {
      throw apiError(403, "session_required", "Sign out from the vault in this browser.");
    }
    await destroySession(c);
    return c.body(null, 204);
  });
