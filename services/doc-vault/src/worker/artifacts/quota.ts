import type { Env } from "../env";
import { apiError } from "../util";

const GIB = 1024 * 1024 * 1024;

/** Per-uploader storage limit. Each version counts in full: R2 stores every version. */
export function userQuota(env: Env) {
  return Number(env.USER_QUOTA_BYTES) || 1 * GIB;
}

/** Whole-vault limit, kept under R2's 10 GB free storage. */
export function totalQuota(env: Env) {
  return Number(env.TOTAL_QUOTA_BYTES) || 9 * GIB;
}

export async function storageUsage(env: Env, userId: string) {
  const [mine, all] = await env.DB.batch<{ bytes: number | null }>([
    env.DB.prepare(
      "SELECT SUM(v.size) AS bytes FROM versions v JOIN artifacts a ON a.id = v.artifact_id WHERE a.owner_id = ?",
    ).bind(userId),
    env.DB.prepare("SELECT SUM(size) AS bytes FROM versions"),
  ]);
  return { used: mine.results[0]?.bytes ?? 0, totalUsed: all.results[0]?.bytes ?? 0 };
}

export async function usageSummary(env: Env, userId: string) {
  const { used } = await storageUsage(env, userId);
  return { usedBytes: used, quotaBytes: userQuota(env) };
}

/**
 * Refuses a write that would take the owner or the whole vault over its limit. Checked
 * before any bytes are stored; two concurrent uploads can overshoot by at most one file.
 */
export async function assertQuota(env: Env, ownerId: string, incomingBytes: number) {
  const { used, totalUsed } = await storageUsage(env, ownerId);
  if (used + incomingBytes > userQuota(env)) {
    throw apiError(
      413,
      "quota_exceeded",
      `This upload would exceed your storage limit (${used} of ${userQuota(env)} bytes used). Delete old versions or artifacts first.`,
    );
  }
  if (totalUsed + incomingBytes > totalQuota(env)) {
    throw apiError(413, "vault_full", "The vault has reached its total storage limit. Ask the owner to free space.");
  }
}
