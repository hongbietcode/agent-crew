import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { D1Migration } from "cloudflare:test";

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  APP_ORIGIN: string;
  CONTENT_ORIGIN: string;
  UPLOAD_ALLOWLIST: string;
  MAX_UPLOAD_BYTES: string;
  USER_QUOTA_BYTES: string;
  TOTAL_QUOTA_BYTES: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  CONTENT_SIGNING_KEY: string;
  OAUTH_KV: KVNamespace;
  /** Set by OAuthProvider on every request it passes to the default handler. */
  OAUTH_PROVIDER: OAuthHelpers;
}

export interface User {
  id: string;
  email: string;
  name: string;
  picture: string;
}

export type AppContext = {
  Bindings: Env;
  Variables: { user: User | null; authKind: "session" | "token" | null };
};

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("./index");
    }
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
