import { env } from "cloudflare:test";
import { setupNetwork } from "@msw/cloudflare";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { APP, CONTENT, call, json, signIn } from "./helpers";

const network = setupNetwork();
beforeAll(() => network.enable());
afterEach(() => network.resetHandlers());
afterAll(() => network.disable());

function fakeIdToken(claims: Record<string, unknown>) {
  const encode = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${encode({ alg: "RS256" })}.${encode(claims)}.signature`;
}

/** Starts the flow and returns the oauth cookie plus the state and nonce Google would echo back. */
async function startFlow(next = "/") {
  const response = await call(`/auth/google/start?next=${encodeURIComponent(next)}`);
  expect(response.status).toBe(302);
  const location = new URL(response.headers.get("location")!);
  expect(location.origin).toBe("https://accounts.google.com");
  expect(location.searchParams.get("prompt")).toBe("select_account");
  expect(location.searchParams.get("code_challenge_method")).toBe("S256");
  expect(location.searchParams.get("redirect_uri")).toBe(`${APP}/auth/google/callback`);
  const cookie = response.headers.get("set-cookie")!.split(";")[0];
  expect(cookie.startsWith("__Host-dv_oauth=")).toBe(true);
  return { cookie, state: location.searchParams.get("state")!, nonce: location.searchParams.get("nonce")! };
}

function googleReturns(claims: Record<string, unknown>) {
  network.use(
    http.post("https://oauth2.googleapis.com/token", () =>
      HttpResponse.json({ access_token: "at", token_type: "Bearer", expires_in: 3600, id_token: fakeIdToken(claims) }),
    ),
  );
}

const validClaims = (nonce: string, email = "person@example.com") => ({
  iss: "https://accounts.google.com",
  aud: "client-id",
  exp: Math.floor(Date.now() / 1000) + 600,
  nonce,
  email,
  email_verified: true,
  name: "Person",
  picture: "https://lh3.googleusercontent.com/a/x",
});

describe("Google sign-in", () => {
  it("creates a session and redirects to the requested path", async () => {
    const flow = await startFlow("/a/123");
    googleReturns(validClaims(flow.nonce));
    const response = await call(`/auth/google/callback?code=abc&state=${flow.state}`, { headers: { cookie: flow.cookie } });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/a/123");
    const session = response.headers.getSetCookie().find((c: string) => c.startsWith("__Host-dv_session="))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/Secure/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(session).not.toMatch(/Domain=/i);
    const me = await call("/api/me", { headers: { cookie: session.split(";")[0] } });
    expect(await json(me)).toMatchObject({ email: "person@example.com", canUpload: false });
    const stored = await env.DB.prepare("SELECT id_hash FROM sessions").all<{ id_hash: string }>();
    expect(stored.results.some((r) => session.includes(r.id_hash))).toBe(false);
  });

  it("rejects a wrong state", async () => {
    const flow = await startFlow();
    googleReturns(validClaims(flow.nonce));
    const response = await call(`/auth/google/callback?code=abc&state=other`, { headers: { cookie: flow.cookie } });
    expect(response.status).toBe(400);
  });

  it("rejects a callback without the verifier cookie", async () => {
    const flow = await startFlow();
    const response = await call(`/auth/google/callback?code=abc&state=${flow.state}`);
    expect(response.status).toBe(400);
  });

  it("rejects a wrong nonce", async () => {
    const flow = await startFlow();
    googleReturns(validClaims("not-the-nonce"));
    const response = await call(`/auth/google/callback?code=abc&state=${flow.state}`, { headers: { cookie: flow.cookie } });
    expect(response.status).toBe(403);
  });

  it("rejects an unverified email", async () => {
    const flow = await startFlow();
    googleReturns({ ...validClaims(flow.nonce), email_verified: false });
    const response = await call(`/auth/google/callback?code=abc&state=${flow.state}`, { headers: { cookie: flow.cookie } });
    expect(response.status).toBe(403);
  });

  it.each(["https://evil.com", "//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com"])("ignores the unsafe next %j", async (next) => {
    const flow = await startFlow(next);
    googleReturns(validClaims(flow.nonce));
    const response = await call(`/auth/google/callback?code=abc&state=${flow.state}`, { headers: { cookie: flow.cookie } });
    expect(response.headers.get("location")).toBe("/");
  });
});

it("keeps a safe next with its query and non-Latin1 characters", async () => {
  const flow = await startFlow("/a/x?v=2&q=tài");
  googleReturns(validClaims(flow.nonce));
  const response = await call(`/auth/google/callback?code=abc&state=${flow.state}`, { headers: { cookie: flow.cookie } });
  expect(response.headers.get("location")).toBe(`/a/x?v=2&q=${encodeURIComponent("tài")}`);
});

describe("sessions and CSRF", () => {
  it("refuses cookie-authenticated writes from the content origin", async () => {
    const user = await signIn("owner@example.com");
    const response = await call("/api/tokens", { method: "POST", user, headers: { origin: CONTENT }, body: "{}" });
    expect(response.status).toBe(403);
  });

  it("refuses cookie-authenticated writes without an Origin header", async () => {
    const user = await signIn("owner@example.com");
    const response = await call("/api/tokens", { method: "POST", user, headers: { origin: "" }, body: "{}" });
    expect(response.status).toBe(403);
  });

  it("logs out", async () => {
    const user = await signIn("owner@example.com");
    expect((await call("/auth/logout", { method: "POST", user })).status).toBe(204);
    expect((await call("/api/me", { user })).status).toBe(401);
  });
});

describe("upload allowlist and API tokens", () => {
  it("matches exact emails and @domain entries", async () => {
    const exact = await signIn("owner@example.com");
    const domain = await signIn("someone@uploaders.test");
    const other = await signIn("someone@elsewhere.test");
    expect(await json(await call("/api/me", { user: exact }))).toMatchObject({ canUpload: true });
    expect(await json(await call("/api/me", { user: domain }))).toMatchObject({ canUpload: true });
    expect(await json(await call("/api/me", { user: other }))).toMatchObject({ canUpload: false });
    const denied = await call("/api/tokens", { method: "POST", user: other, body: "{}" });
    expect(denied.status).toBe(403);
  });

  it("creates a token that works as a bearer and stops working once revoked", async () => {
    const user = await signIn("owner@example.com");
    const created = await call("/api/tokens", { method: "POST", user, body: JSON.stringify({ name: "laptop" }) });
    expect(created.status).toBe(201);
    const { token, info } = await json(created);
    expect(token).toMatch(/^dv_/);
    const stored = await env.DB.prepare("SELECT token_hash FROM api_tokens").all<{ token_hash: string }>();
    expect(stored.results.map((r) => r.token_hash)).not.toContain(token);

    const bearer = { authorization: `Bearer ${token}` };
    expect(await json(await call("/api/me", { headers: bearer }))).toMatchObject({ email: "owner@example.com", accounts: [] });
    expect((await call("/api/accounts/switch", { method: "POST", headers: bearer, body: JSON.stringify({ id: user.id }) })).status).toBe(403);
    // A bearer token is not a browser session: no Origin check, but it cannot mint tokens.
    expect((await call("/api/tokens", { method: "POST", headers: bearer, body: "{}" })).status).toBe(403);

    expect((await call(`/api/tokens/${info.id}`, { method: "DELETE", user })).status).toBe(204);
    expect((await call("/api/me", { headers: bearer })).status).toBe(401);
  });
});

describe("accounts in one browser", () => {
  function browser() {
    const cookies = new Map<string, string>();
    const cookie = () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    async function visit(path: string, init: RequestInit = {}) {
      const headers = new Headers({ origin: APP, cookie: cookie() });
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
      const response = await call(path, { ...init, headers });
      for (const value of response.headers.getSetCookie()) {
        const [name, token] = value.split(";")[0].split("=");
        if (token) cookies.set(name, token); else cookies.delete(name);
      }
      return response;
    }
    async function add(email: string) {
      const flow = await startFlow();
      googleReturns(validClaims(flow.nonce, email));
      return visit(`/auth/google/callback?code=abc&state=${flow.state}`, { headers: { cookie: [cookie(), flow.cookie].join("; ") } });
    }
    const me = async () => json(await visit("/api/me"));
    const select = (id: string, headers = {}) => visit("/api/accounts/switch", { method: "POST", headers, body: JSON.stringify({ id }) });
    return { add, visit, me, select };
  }

  it("retains four verified accounts, reuses a slot on reauthentication and frees it on sign-out", async () => {
    const b = browser();
    const emails = ["owner@example.com", "two@example.com", "three@example.com", "four@example.com"];
    for (const email of emails) expect((await b.add(email)).status).toBe(302);
    const { accounts } = await b.me();
    expect(accounts.map((a: { email: string }) => a.email)).toEqual(emails);
    expect(Object.keys(accounts[0]).sort()).toEqual(["email", "id", "name"]);
    expect((await b.add("five@example.com")).status).toBe(409);
    expect((await b.me()).email).toBe(emails[3]);
    expect((await b.add(emails[1])).status).toBe(302);
    expect((await b.me()).accounts).toHaveLength(4);
    expect((await b.select(accounts[0].id)).status).toBe(204);
    expect(await b.me()).toMatchObject({ email: emails[0], canUpload: true });
    expect((await b.select(accounts[2].id)).status).toBe(204);
    expect(await b.me()).toMatchObject({ email: emails[2], canUpload: false });
    expect((await b.visit("/auth/logout", { method: "POST" })).status).toBe(204);
    expect((await b.me()).email).toBe(emails[0]);
    expect((await b.select(accounts[2].id)).status).toBe(404);
    expect((await b.add("five@example.com")).status).toBe(302);
    expect((await b.me()).accounts).toHaveLength(4);
  });

  it("isolates browsers, rejects stale tabs and excludes expired sessions", async () => {
    const b = browser();
    await b.add("owner@example.com");
    const owner = await b.me();
    await b.add("reader@example.com");
    expect((await b.select(owner.id, { origin: CONTENT })).status).toBe(403);
    expect((await b.visit("/api/artifacts", { method: "POST", headers: { "X-Vault-Account": owner.id } })).status).toBe(409);
    const anotherBrowser = browser();
    await anotherBrowser.add("elsewhere@example.com");
    expect((await anotherBrowser.select(owner.id)).status).toBe(404);
    await env.DB.prepare("UPDATE sessions SET expires_at = 0 WHERE user_id = ?").bind(owner.id).run();
    expect((await b.me()).accounts).toHaveLength(1);
    expect((await b.select(owner.id)).status).toBe(404);
    expect((await b.me()).email).toBe("reader@example.com");
  });
});
