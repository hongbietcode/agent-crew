import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppContext, Env, User } from "../env";
import { apiError, now, randomToken, sha256Hex } from "../util";

export const SESSION_COOKIE = "__Host-dv_session";
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const REFRESH_BELOW_MS = 15 * 24 * 3600 * 1000;

const cookieOptions = (maxAgeSeconds: number) =>
  ({ path: "/", secure: true, httpOnly: true, sameSite: "Lax", maxAge: maxAgeSeconds }) as const;

const ACTIVE_SLOT = "__Host-dv_active";
const slotCookies = [SESSION_COOKIE, "__Host-dv_session_1", "__Host-dv_session_2", "__Host-dv_session_3"] as const;
export const accountLimit = slotCookies.length;

function activeSlot(c: Context<AppContext>): number {
  const value = Number(getCookie(c, ACTIVE_SLOT) ?? 0);
  return Number.isInteger(value) && value >= 0 && value < accountLimit ? value : 0;
}

function selectSlot(c: Context<AppContext>, slot: number) {
  // Outlive every session so the selection cannot silently revert to the first account.
  setCookie(c, ACTIVE_SLOT, String(slot), cookieOptions(400 * 86400));
}

export async function browserSessions(c: Context<AppContext>) {
  const keys = await Promise.all(slotCookies.map(async (name, slot) => {
    const token = getCookie(c, name);
    return { slot, hash: token ? await sha256Hex(token) : null };
  }));
  if (!keys.some(key => key.hash)) return [];
  const { results } = await c.env.DB.prepare(
    `SELECT s.id_hash, u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id_hash IN (?, ?, ?, ?) AND s.expires_at > ?`,
  ).bind(...keys.map(key => key.hash), now()).all<Pick<User, "id" | "email" | "name"> & { id_hash: string }>();
  return keys.flatMap(key => {
    const row = results.find(result => result.id_hash === key.hash);
    return row ? [{ slot: key.slot, id: row.id, email: row.email, name: row.name }] : [];
  });
}

export async function createSession(c: Context<AppContext>, userId: string): Promise<void> {
  const saved = await browserSessions(c);
  const existing = saved.find(account => account.id === userId);
  const slot = existing?.slot ?? slotCookies.findIndex((_, index) => !saved.some(account => account.slot === index));
  if (slot < 0) throw apiError(409, "account_limit", "Four accounts are signed in. Sign out of one before adding another.");
  const token = randomToken();
  const t = now();
  const insert = c.env.DB.prepare(
    "INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
  ).bind(await sha256Hex(token), userId, t + SESSION_TTL_MS, t);
  if (existing) {
    const oldHash = await sha256Hex(getCookie(c, slotCookies[slot])!);
    await c.env.DB.batch([insert, c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(oldHash)]);
  } else {
    await insert.run();
  }
  setCookie(c, slotCookies[slot], token, cookieOptions(SESSION_TTL_MS / 1000));
  selectSlot(c, slot);
}

export async function switchAccount(c: Context<AppContext>, id: string) {
  const saved = await browserSessions(c);
  const account = saved.find(account => account.id === id);
  if (!account) throw apiError(404, "account_unavailable", "This account is no longer signed in on this browser.");
  selectSlot(c, account.slot);
}

export async function userFromSession(c: Context<AppContext>): Promise<User | null> {
  const name = slotCookies[activeSlot(c)];
  const token = getCookie(c, name);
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
    setCookie(c, name, token, cookieOptions(SESSION_TTL_MS / 1000));
  }
  return { id: row.id, email: row.email, name: row.name, picture: row.picture };
}

export async function destroySession(c: Context<AppContext>): Promise<void> {
  const name = slotCookies[activeSlot(c)];
  const token = getCookie(c, name);
  if (token) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256Hex(token)).run();
  }
  deleteCookie(c, name, { path: "/", secure: true });
  const [next] = await browserSessions(c);
  if (next) selectSlot(c, next.slot);
  else deleteCookie(c, ACTIVE_SLOT, { path: "/", secure: true });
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
