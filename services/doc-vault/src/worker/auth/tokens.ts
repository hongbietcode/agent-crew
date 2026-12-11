import type { Env, User } from "../env";
import { newId, now, randomToken, sha256Hex } from "../util";

export const TOKEN_PREFIX = "dv_";
const LAST_USED_GRANULARITY_MS = 60_000;

export interface ApiTokenInfo {
  id: string;
  name: string;
  lastUsedAt: number | null;
  createdAt: number;
}

export async function createToken(env: Env, userId: string, name: string) {
  const token = TOKEN_PREFIX + randomToken();
  const id = newId();
  const createdAt = now();
  await env.DB.prepare(
    "INSERT INTO api_tokens (id, user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(id, userId, name, await sha256Hex(token), createdAt)
    .run();
  return { token, info: { id, name, lastUsedAt: null, createdAt } satisfies ApiTokenInfo };
}

export async function listTokens(env: Env, userId: string): Promise<ApiTokenInfo[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, name, last_used_at AS lastUsedAt, created_at AS createdAt
       FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`,
  )
    .bind(userId)
    .all<ApiTokenInfo>();
  return results;
}

export async function revokeToken(env: Env, userId: string, id: string): Promise<boolean> {
  const result = await env.DB.prepare(
    "UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
  )
    .bind(now(), id, userId)
    .run();
  return result.meta.changes > 0;
}

export async function userFromToken(env: Env, token: string): Promise<User | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const row = await env.DB.prepare(
    `SELECT t.id AS token_id, t.last_used_at, u.id, u.email, u.name, u.picture
       FROM api_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
  )
    .bind(await sha256Hex(token))
    .first<User & { token_id: string; last_used_at: number | null }>();
  if (!row) return null;
  const t = now();
  if (!row.last_used_at || t - row.last_used_at > LAST_USED_GRANULARITY_MS) {
    await env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").bind(t, row.token_id).run();
  }
  return { id: row.id, email: row.email, name: row.name, picture: row.picture };
}
