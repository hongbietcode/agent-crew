import type { Env, User } from "../env";
import { notFound } from "../util";

export type Role = "owner" | "viewer";

export interface ArtifactRow {
  id: string;
  owner_id: string;
  owner_email: string;
  title: string;
  current_version_id: string;
  public_slug: string | null;
  created_at: number;
  updated_at: number;
  current_number: number;
  format: string;
  size: number;
  version_count: number;
}

export interface VersionRow {
  id: string;
  artifact_id: string;
  number: number;
  format: string;
  filename: string;
  mime: string;
  size: number;
  sha256: string;
  r2_key: string;
  note: string;
  created_by_email: string;
  created_at: number;
}

export const ARTIFACT_SELECT = `
  SELECT a.id, a.owner_id, u.email AS owner_email, a.title, a.current_version_id, a.public_slug,
         a.created_at, a.updated_at, v.number AS current_number, v.format, v.size,
         (SELECT COUNT(*) FROM versions WHERE artifact_id = a.id) AS version_count
    FROM artifacts a
    JOIN users u ON u.id = a.owner_id
    JOIN versions v ON v.id = a.current_version_id`;

const VERSION_SELECT = `
  SELECT v.id, v.artifact_id, v.number, v.format, v.filename, v.mime, v.size, v.sha256, v.r2_key,
         v.note, u.email AS created_by_email, v.created_at
    FROM versions v JOIN users u ON u.id = v.created_by`;

export function serializeArtifact(env: Env, row: ArtifactRow, role: Role) {
  const owner = role === "owner";
  return {
    id: row.id,
    title: row.title,
    ownerEmail: row.owner_email,
    currentVersion: row.current_number,
    versionCount: row.version_count,
    format: row.format,
    size: row.size,
    publicSlug: owner ? row.public_slug : null,
    publicUrl: owner && row.public_slug ? `${env.APP_ORIGIN}/s/${row.public_slug}` : null,
    appUrl: `${env.APP_ORIGIN}/a/${row.id}`,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeVersion(row: VersionRow) {
  return {
    id: row.id,
    number: row.number,
    format: row.format,
    filename: row.filename,
    mime: row.mime,
    size: row.size,
    sha256: row.sha256,
    note: row.note,
    createdBy: row.created_by_email,
    createdAt: row.created_at,
  };
}

export async function getArtifactRow(env: Env, id: string): Promise<ArtifactRow | null> {
  return env.DB.prepare(`${ARTIFACT_SELECT} WHERE a.id = ?`).bind(id).first<ArtifactRow>();
}

/**
 * Loads an artifact the actor may see. Anything the actor cannot see is a 404,
 * so callers cannot probe which ids exist.
 */
export async function loadForActor(env: Env, id: string, user: User | null) {
  const row = await getArtifactRow(env, id);
  if (!row || !user) throw notFound();
  if (row.owner_id === user.id) return { row, role: "owner" as Role };
  const share = await env.DB.prepare("SELECT 1 FROM shares WHERE artifact_id = ? AND email = ?")
    .bind(id, user.email.toLowerCase())
    .first();
  if (share) return { row, role: "viewer" as Role };
  throw notFound();
}

export async function loadBySlug(env: Env, slug: string) {
  const row = await env.DB.prepare(`${ARTIFACT_SELECT} WHERE a.public_slug = ?`).bind(slug).first<ArtifactRow>();
  if (!row) throw notFound();
  return row;
}

export async function listVersions(env: Env, artifactId: string): Promise<VersionRow[]> {
  const { results } = await env.DB.prepare(`${VERSION_SELECT} WHERE v.artifact_id = ? ORDER BY v.number DESC`)
    .bind(artifactId)
    .all<VersionRow>();
  return results;
}

export async function getVersion(env: Env, artifactId: string, number: number): Promise<VersionRow> {
  const row = await env.DB.prepare(`${VERSION_SELECT} WHERE v.artifact_id = ? AND v.number = ?`)
    .bind(artifactId, number)
    .first<VersionRow>();
  if (!row) throw notFound();
  return row;
}

export async function getVersionById(env: Env, versionId: string): Promise<VersionRow | null> {
  return env.DB.prepare(`${VERSION_SELECT} WHERE v.id = ?`).bind(versionId).first<VersionRow>();
}
