# doc-vault service

A Cloudflare Worker that stores files (epub, pdf, html, md, txt, png, jpg,
gif, webp, svg; up to 100 MB each), keeps immutable versions, and shares them
like Claude artifacts. Users sign in with Google. The `doc-vault` plugin in
[`plugins/doc-vault`](../../plugins/doc-vault/skills/doc-vault/SKILL.md) is its CLI.

Install the CLI from a deployed vault (it needs `curl` and `jq`):

```sh
curl -fsSL https://vault.huutri.dev/install.sh | sh
```

The Worker serves that installer and the plugin's script at `/cli/doc-vault.sh`
([`src/worker/cli/routes.ts`](src/worker/cli/routes.ts)). It installs to
`$DOC_VAULT_BIN_DIR`, default `~/.local/bin/doc-vault`.

## Architecture

One Worker serves two hostnames and dispatches on the `Host` header
([`src/worker/index.ts`](src/worker/index.ts)):

| Host | Serves |
| --- | --- |
| `APP_ORIGIN` (e.g. `vault.huutri.dev`) | React SPA (Workers Static Assets), `/api/*`, `/auth/*` |
| `CONTENT_ORIGIN` (e.g. `vault-content.huutri.dev`) | Uploaded bytes and the md/epub viewer pages, only through signed URLs |

- **Storage:** D1 keeps users, sessions, API tokens, artifacts, versions and
  shares ([`migrations/`](migrations)). R2 keeps one immutable object per
  version at `a/<artifactId>/v/<versionId>`.
- **Upload:** the request body is the raw file, with `X-Filename`, `X-Title`
  and `X-Note` percent-encoded headers. The Worker checks magic bytes, then
  streams the body through a `FixedLengthStream` into R2 while hashing it with
  `crypto.DigestStream`, so nothing is buffered in memory.
- **Sign-in:** Google OIDC (code + PKCE, state, nonce) with
  [arctic](https://arcticjs.dev). Sessions are `__Host-` cookies; D1 stores only
  their SHA-256. Cookie-authenticated writes must carry `Origin: APP_ORIGIN`,
  because the content host is same-site.
- **Upload rights:** only `UPLOAD_ALLOWLIST` entries (exact emails and
  `@domain`) can upload, share, and create API tokens. Any Google account can
  sign in to view what is shared with it.
- **Sharing:** private by default, a public link toggle, and per-email shares.
  Viewers see every version read-only; anything they cannot see is a 404.
- **Isolation:** content responses carry
  `Content-Security-Policy: sandbox allow-scripts allow-popups allow-forms`
  (never `allow-same-origin`) and `frame-ancestors APP_ORIGIN`, and the app
  embeds them in sandboxed iframes. PDF is the exception: Chrome's viewer
  refuses sandboxed documents, so it relies on the separate host alone.
  Signed URLs (HMAC over version id and expiry) last one hour.

## Configuration

| Name | Kind | Purpose |
| --- | --- | --- |
| `APP_ORIGIN`, `CONTENT_ORIGIN` | var | Full origins of the two hosts |
| `UPLOAD_ALLOWLIST` | secret | Comma list of emails and `@domain` entries (kept out of git) |
| `MAX_UPLOAD_BYTES` | var | Defaults to 104857600 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secret | Google OAuth web client |
| `CONTENT_SIGNING_KEY` | secret | HMAC key for content URLs (32+ random bytes) |
| `DB` / `FILES` / `ASSETS` | binding | D1, R2, static assets |

## Local development

```bash
pnpm install
cp .dev.vars.example .dev.vars     # fill in values; never commit .dev.vars
pnpm wrangler d1 migrations apply DB --local
pnpm dev                           # http://app.localhost:5173 and http://content.localhost:5173
```

Add `http://app.localhost:5173/auth/google/callback` as a redirect URI on the
Google OAuth client to sign in locally.

## Checks

```bash
pnpm test        # Worker tests (Workers runtime) and web component tests (jsdom)
pnpm typecheck
pnpm build
```

## Deploy

1. Workers Paid is expected: hashing large uploads needs more than the Free
   plan's 10 ms of CPU per request.
2. `pnpm wrangler d1 create doc-vault` and `pnpm wrangler r2 bucket create doc-vault-files`;
   put the database id in `wrangler.jsonc`.
3. `pnpm wrangler d1 migrations apply DB --remote`.
4. `pnpm wrangler secret put GOOGLE_CLIENT_ID` (and `GOOGLE_CLIENT_SECRET`, `CONTENT_SIGNING_KEY`, `UPLOAD_ALLOWLIST`).
5. Set `APP_ORIGIN` and `CONTENT_ORIGIN` in `wrangler.jsonc` (and `UPLOAD_ALLOWLIST` as a secret), add
   both hostnames as `routes` with `custom_domain: true`, and register
   `https://<app host>/auth/google/callback` on the OAuth client.
6. `pnpm run deploy`.

After the first deploy, CI takes over:
[`.github/workflows/doc-vault-deploy.yml`](../../.github/workflows/doc-vault-deploy.yml)
runs typecheck, tests and shellcheck, records a D1 Time Travel bookmark, applies
migrations and deploys on every push or merge to `main` that touches this service
or `plugins/doc-vault`. It needs the repository secrets `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID`, and a GitHub environment named `production`.

Before any later remote migration, back up with
`pnpm wrangler d1 export DB --remote --output backup.sql`. Roll back the Worker with
`pnpm wrangler rollback`; migrations are additive.
