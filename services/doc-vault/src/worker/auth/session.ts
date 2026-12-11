import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppContext, Env, User } from "../env";
import { now, randomToken, sha256Hex } from "../util";

export const SESSION_COOKIE = "__Host-dv_session";
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const REFRESH_BELOW_MS = 15 * 24 * 3600 * 1000;

const cookieOptions = (maxAgeSeconds: number) =>
  ({ path: "/", secure: true, httpOnly: true, sameSite: "Lax", maxAge: maxAgeSeconds }) as const;

export async function createSession(c: Context<AppContext>, userId: string): Promise<void> {
  const token = randomToken();
  const t = now();
  await c.env.DB.prepare(
    "INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(await sha256Hex(token), userId, t + SESSION_TTL_MS, t)
    .run();
  setCookie(c, SESSION_COOKIE, token, cookieOptions(SESSION_TTL_MS / 1000));
}

export async function userFromSession(c: Context<AppContext>): Promise<User | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const idHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT s.expires_at, u.id, u.email, u.name, u.picture
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`,
  )
    .bind(idHash)
    .first<User & { expires_at: number }>();
  const t = now();
  if (!row || row.expires_at <= t) return null;
  if (row.expires_at - t < REFRESH_BELOW_MS) {
    await c.env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ?")
      .bind(t + SESSION_TTL_MS, idHash)
      .run();
    setCookie(c, SESSION_COOKIE, token, cookieOptions(SESSION_TTL_MS / 1000));
  }
  return { id: row.id, email: row.email, name: row.name, picture: row.picture };
}

export async function destroySession(c: Context<AppContext>): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256Hex(token)).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
}

export async function upsertUser(
  env: Env,
  profile: { email: string; name: string; picture: string },
): Promise<User> {
  const email = profile.email.toLowerCase();
  const row = await env.DB.prepare(
    `INSERT INTO users (id, email, name, picture, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET name = excluded.name, picture = excluded.picture
     RETURNING id, email, name, picture`,
  )
    .bind(crypto.randomUUID(), email, profile.name, profile.picture, now())
    .first<User>();
  return row!;
}
