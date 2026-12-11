export interface BrowserAccount {
  id: string;
  name: string;
  email: string;
}

export interface Me extends BrowserAccount {
  accounts: BrowserAccount[];
  accountLimit: number;
  picture: string;
  canUpload: boolean;
  storage?: { usedBytes: number; quotaBytes: number };
}

export interface Artifact {
  id: string;
  title: string;
  ownerEmail: string;
  currentVersion: number;
  versionCount: number;
  format: string;
  size: number;
  publicSlug: string | null;
  publicUrl: string | null;
  appUrl: string;
  createdAt: number;
  updatedAt: number;
}

export interface Version {
  id: string;
  number: number;
  format: string;
  filename: string;
  mime: string;
  size: number;
  sha256: string;
  note: string;
  createdBy: string;
  createdAt: number;
}

export interface ContentUrls {
  url: string;
  rawUrl: string;
  expiresAt: number;
}

export interface ApiToken {
  id: string;
  name: string;
  lastUsedAt: number | null;
  createdAt: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const accountStorageKey = "doc-vault-active-account";
let documentAccount: string | null = null;

function rememberAccount(id: string | null) {
  documentAccount = id;
  try {
    if (id) localStorage.setItem(accountStorageKey, id);
    else localStorage.removeItem(accountStorageKey);
  } catch { /* Requests still check the account when storage is unavailable. */ }
}

export function synchronizeAccountTabs() {
  window.addEventListener("storage", event => {
    if (event.key === accountStorageKey && event.newValue !== documentAccount) location.replace("/");
  });
  window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === "string") headers.set("content-type", "application/json");
  if (documentAccount) headers.set("X-Vault-Account", documentAccount);
  const response = await fetch(path, { credentials: "same-origin", ...init, headers });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (body?.error?.code === "account_changed") location.replace("/");
    throw new ApiError(response.status, body?.error?.code ?? "error", body?.error?.message ?? response.statusText);
  }
  return body as T;
}

const enc = encodeURIComponent;

export const api = {
  me: async () => {
    try {
      const user = await request<Me>("/api/me");
      rememberAccount(user.id);
      return user;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) rememberAccount(null);
      throw error;
    }
  },
  switchAccount: (id: string) => request<void>("/api/accounts/switch", { method: "POST", body: JSON.stringify({ id }) }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  list: (shared: boolean) => request<{ artifacts: Artifact[] }>(`/api/artifacts${shared ? "?shared=1" : ""}`),
  get: (id: string) =>
    request<{ artifact: Artifact; currentVersion: Version; role: "owner" | "viewer"; shares?: string[] }>(
      `/api/artifacts/${enc(id)}`,
    ),
  versions: (id: string) => request<{ versions: Version[] }>(`/api/artifacts/${enc(id)}/versions`),
  rename: (id: string, title: string) =>
    request<{ artifact: Artifact }>(`/api/artifacts/${enc(id)}`, { method: "PATCH", body: JSON.stringify({ title }) }),
  remove: (id: string) => request<void>(`/api/artifacts/${enc(id)}`, { method: "DELETE" }),
  removeVersion: (id: string, n: number) => request<void>(`/api/artifacts/${enc(id)}/versions/${n}`, { method: "DELETE" }),
  restore: (id: string, n: number) =>
    request<{ artifact: Artifact; version: Version }>(`/api/artifacts/${enc(id)}/versions/${n}/restore`, { method: "POST" }),
  setPublic: (id: string, enabled: boolean) =>
    request<{ artifact: Artifact }>(`/api/artifacts/${enc(id)}/public`, { method: "PUT", body: JSON.stringify({ enabled }) }),
  addShare: (id: string, email: string) =>
    request<{ shares: string[] }>(`/api/artifacts/${enc(id)}/shares`, { method: "POST", body: JSON.stringify({ email }) }),
  removeShare: (id: string, email: string) =>
    request<{ shares: string[] }>(`/api/artifacts/${enc(id)}/shares/${enc(email)}`, { method: "DELETE" }),
  contentUrl: (id: string, version?: number, download = false) =>
    request<ContentUrls>(
      `/api/artifacts/${enc(id)}/content-url?${new URLSearchParams({
        ...(version ? { v: String(version) } : {}),
        ...(download ? { download: "1" } : {}),
      })}`,
    ),
  publicView: (slug: string) => request<{ artifact: Artifact; versions: Version[] }>(`/api/public/${enc(slug)}`),
  publicContentUrl: (slug: string, version?: number, download = false) =>
    request<ContentUrls>(
      `/api/public/${enc(slug)}/content-url?${new URLSearchParams({
        ...(version ? { v: String(version) } : {}),
        ...(download ? { download: "1" } : {}),
      })}`,
    ),
  tokens: () => request<{ tokens: ApiToken[] }>("/api/tokens"),
  createToken: (name: string) =>
    request<{ token: string; info: ApiToken }>("/api/tokens", { method: "POST", body: JSON.stringify({ name }) }),
  revokeToken: (id: string) => request<void>(`/api/tokens/${enc(id)}`, { method: "DELETE" }),
};

/**
 * Sends the file as the raw request body (the server streams it to storage) with
 * metadata in percent-encoded headers. XHR is used for upload progress.
 */
export function uploadFile(
  path: string,
  file: File,
  meta: { title?: string; note?: string },
  onProgress: (fraction: number) => void,
): Promise<{ artifact: Artifact; version: Version }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    if (documentAccount) xhr.setRequestHeader("X-Vault-Account", documentAccount);
    xhr.setRequestHeader("x-filename", enc(file.name));
    if (meta.title) xhr.setRequestHeader("x-title", enc(meta.title));
    if (meta.note) xhr.setRequestHeader("x-note", enc(meta.note));
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    xhr.onload = () => {
      let body: any = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      if (body?.error?.code === "account_changed") location.replace("/");
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new ApiError(xhr.status, body?.error?.code ?? "error", body?.error?.message ?? "Upload failed"));
    };
    xhr.onerror = () => reject(new ApiError(0, "network", "Network error during upload"));
    xhr.send(file);
  });
}
