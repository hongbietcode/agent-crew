import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";

export const APP = "https://app.test";
export const CONTENT = "https://content.test";

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

/** Creates a user with a live session, as the OAuth callback would. */
export async function signIn(email: string): Promise<TestUser> {
  const row = await env.DB.prepare(
    `INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET email = excluded.email RETURNING id`,
  )
    .bind(crypto.randomUUID(), email, Date.now())
    .first<{ id: string }>();
  const id = row!.id;
  const token = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), id, Date.now() + 86_400_000, Date.now())
    .run();
  return { id, email, cookie: `__Host-dv_session=${token}` };
}

export function call(path: string, init: RequestInit & { user?: TestUser | null } = {}) {
  const { user, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (user) headers.set("cookie", user.cookie);
  const method = (rest.method ?? "GET").toUpperCase();
  if (user && !["GET", "HEAD"].includes(method) && !headers.has("origin")) headers.set("origin", APP);
  const url = path.startsWith("http") ? path : `${APP}${path}`;
  return exports.default.fetch(new Request(url, { redirect: "manual", ...rest, headers }));
}

export function upload(
  path: string,
  user: TestUser,
  filename: string,
  body: Uint8Array | string,
  extra: Record<string, string> = {},
) {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  return call(path, {
    method: "POST",
    user,
    body: bytes,
    headers: { "content-length": String(bytes.byteLength), "x-filename": encodeURIComponent(filename), ...extra },
  });
}

export const json = <T = any>(response: Response) => response.json() as Promise<T>;

export const SAMPLES = {
  md: "# Hello\n\nSome *markdown*.",
  html: "<!doctype html><h1>Hi</h1>",
  pdf: "%PDF-1.7\n%\xe2\xe3\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF",
  txt: "plain text",
  svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
};

/** A minimal OCF header: zip local file header whose first entry is `mimetype`. */
export function epubBytes(): Uint8Array {
  const head = new Uint8Array(30 + 8 + 20 + 16);
  head.set([0x50, 0x4b, 0x03, 0x04]);
  head.set(new TextEncoder().encode("mimetype"), 30);
  head.set(new TextEncoder().encode("application/epub+zip"), 38);
  return head;
}

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
