import { describe, expect, it } from "vitest";
import { APP, call, json, SAMPLES, signIn, type TestUser } from "./helpers";

const REDIRECT_URI = "http://localhost:4567/callback";

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function pkce() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

function authorizeUrl(clientId: string, challenge: string) {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "vault",
    state: "st-1",
    resource: `${APP}/mcp`,
  });
  return `/oauth/authorize?${query}`;
}

async function registerClient() {
  const response = await call("/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Test Agent",
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  expect(response.status).toBe(201);
  return (await json<{ client_id: string }>(response)).client_id;
}

/** Walks the whole browser flow: consent page, Allow, code exchange. */
async function accessTokenFor(user: TestUser) {
  const clientId = await registerClient();
  const { verifier, challenge } = await pkce();
  const page = await call(authorizeUrl(clientId, challenge), { user });
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("Test Agent");
  expect(html).toContain("localhost");
  const handle = /name="handle" value="([^"]+)"/.exec(html)![1];
  const consentCookie = page.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

  const approve = await call("/oauth/authorize", {
    method: "POST",
    headers: { cookie: `${user.cookie}; ${consentCookie}`, origin: APP, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ handle, account: /name="account" value="([^"]+)"/.exec(html)![1], decision: "approve" }),
  });
  expect(approve.status).toBe(302);
  const redirect = new URL(approve.headers.get("location")!);
  expect(redirect.origin + redirect.pathname).toBe(REDIRECT_URI);
  expect(redirect.searchParams.get("state")).toBe("st-1");

  const token = await call("/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: redirect.searchParams.get("code")!,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${APP}/mcp`,
    }),
  });
  expect(token.status).toBe(200);
  return (await json<{ access_token: string }>(token)).access_token;
}

let rpcId = 0;
/** One JSON-RPC call to the stateless MCP endpoint; the reply may come as JSON or one SSE event. */
async function mcp(accessToken: string, method: string, params: object = {}) {
  const response = await call("/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  expect(response.status).toBe(200);
  const body = await response.text();
  const payload = response.headers.get("content-type")?.includes("text/event-stream")
    ? body
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5))
        .join("")
    : body;
  return JSON.parse(payload) as { result?: any; error?: any };
}

async function tool(accessToken: string, name: string, args: object = {}) {
  await mcp(accessToken, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  const reply = await mcp(accessToken, "tools/call", { name, arguments: args });
  const result = reply.result as { content: { text: string }[]; isError?: boolean };
  return { isError: result.isError ?? false, data: JSON.parse(result.content[0].text) };
}

describe("MCP over OAuth", () => {
  it("publishes protected resource metadata and challenges anonymous calls", async () => {
    const metadata = await call("/.well-known/oauth-protected-resource/mcp");
    expect(metadata.status).toBe(200);
    expect(await json(metadata)).toMatchObject({ resource: `${APP}/mcp`, authorization_servers: [APP] });

    const anonymous = await call("/mcp", { method: "POST", body: "{}" });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toContain("resource_metadata");
  });

  it("sends a signed-out browser to Google sign-in and back", async () => {
    const response = await call(authorizeUrl("any", "x"));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!, APP);
    expect(location.pathname).toBe("/auth/google/start");
    expect(location.searchParams.get("next")).toMatch(/^\/oauth\/authorize\?/);
  });

  it("returns the client an access_denied error when the user denies", async () => {
    const user = await signIn("owner@example.com");
    const clientId = await registerClient();
    const { challenge } = await pkce();
    const page = await call(authorizeUrl(clientId, challenge), { user });
    const handle = /name="handle" value="([^"]+)"/.exec(await page.text())![1];
    const consentCookie = page.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const other = await signIn("other-consent@example.com");
    const changed = await call("/oauth/authorize", {
      method: "POST",
      headers: { cookie: `${other.cookie}; ${consentCookie}`, origin: APP, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ handle, account: user.id, decision: "approve" }),
    });
    expect(changed.status).toBe(400);
    expect(await changed.text()).toContain("signed-in account changed");
    const deny = await call("/oauth/authorize", {
      method: "POST",
      headers: { cookie: `${user.cookie}; ${consentCookie}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ handle, decision: "deny" }),
    });
    expect(deny.status).toBe(302);
    expect(new URL(deny.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
  });

  it("lets an authorized client publish, list and read artifacts as the user", async () => {
    const user = await signIn("owner@example.com");
    const token = await accessTokenFor(user);

    expect((await tool(token, "whoami")).data).toMatchObject({ email: "owner@example.com", canUpload: true });

    const published = await tool(token, "publish", { filename: "notes.md", content: SAMPLES.md, title: "Notes" });
    expect(published.isError).toBe(false);
    const id = published.data.artifact.id as string;
    expect(published.data.artifact.title).toBe("Notes");

    const listed = await tool(token, "list_artifacts");
    expect(listed.data.artifacts.map((a: { id: string }) => a.id)).toContain(id);

    const read = await mcp(token, "tools/call", { name: "read_artifact", arguments: { id } });
    expect(read.result.content[0].text).toBe(SAMPLES.md);
  });

  it("refuses publishing for an account outside the upload allowlist", async () => {
    const user = await signIn("reader@example.com");
    const token = await accessTokenFor(user);
    const published = await tool(token, "publish", { filename: "notes.md", content: SAMPLES.md });
    expect(published.isError).toBe(true);
    expect(published.data.error.code).toBe("not_uploader");
  });

  it("accepts a file through a signed upload URL and rejects a tampered one", async () => {
    const user = await signIn("owner@example.com");
    const token = await accessTokenFor(user);
    const { data } = await tool(token, "create_upload_url", { filename: "page.html", title: "Page" });
    const bytes = new TextEncoder().encode(SAMPLES.html);

    const uploaded = await call(data.url, {
      method: "PUT",
      body: bytes,
      headers: { "content-length": String(bytes.byteLength) },
    });
    expect(uploaded.status).toBe(201);
    expect((await json(uploaded)).artifact).toMatchObject({ title: "Page" });

    const tampered = new URL(data.url);
    tampered.searchParams.set("sig", "AAAA");
    const refused = await call(tampered.toString(), {
      method: "PUT",
      body: bytes,
      headers: { "content-length": String(bytes.byteLength) },
    });
    expect(refused.status).toBe(403);
  });
});
