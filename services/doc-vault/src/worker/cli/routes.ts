import { Hono } from "hono";
// The plugin's script is the single source: the Worker serves it as-is.
import cliScript from "../../../../../plugins/doc-vault/skills/doc-vault/scripts/doc-vault.sh?raw";
import type { AppContext } from "../env";

const SCRIPT_HEADERS = {
  "Content-Type": "text/x-shellscript; charset=utf-8",
  "Cache-Control": "no-cache",
  "X-Content-Type-Options": "nosniff",
};

/** POSIX sh installer: downloads the CLI into a bin directory and prints the login step. */
function installer(origin: string) {
  return `#!/bin/sh
# doc-vault CLI installer. Usage: curl -fsSL ${origin}/install.sh | sh
# Installs to \${DOC_VAULT_BIN_DIR:-\$HOME/.local/bin}/doc-vault.
set -eu

url='${origin}'
dir=\${DOC_VAULT_BIN_DIR:-\${HOME:?set HOME or DOC_VAULT_BIN_DIR}/.local/bin}
command -v curl >/dev/null || { echo "doc-vault: curl is required" >&2; exit 1; }

mkdir -p "\$dir"
tmp=\$(mktemp "\${TMPDIR:-/tmp}/doc-vault.XXXXXX")
trap 'rm -f "\$tmp"' EXIT
curl -fsSL "\$url/cli/doc-vault.sh" -o "\$tmp"
head -n 1 "\$tmp" | grep -q '^#!/bin/sh' || { echo "doc-vault: download is not the CLI script" >&2; exit 1; }
chmod 755 "\$tmp"
mv "\$tmp" "\$dir/doc-vault"
trap - EXIT
echo "Installed doc-vault to \$dir/doc-vault"

command -v jq >/dev/null || echo "Note: doc-vault needs jq (macOS: brew install jq; Debian/Ubuntu: apt install jq)." >&2
case ":\$PATH:" in
*":\$dir:"*) ;;
*) echo "Note: \$dir is not on your PATH. Add: export PATH=\\"\$dir:\\\$PATH\\"" >&2 ;;
esac
echo "Next: create a token at \$url/settings/tokens, then run: doc-vault login --url \$url"
`;
}

export const cliRoutes = new Hono<AppContext>()
  .get("/install.sh", (c) => c.body(installer(c.env.APP_ORIGIN.replace(/\/$/, "")), 200, SCRIPT_HEADERS))
  .get("/cli/doc-vault.sh", (c) => c.body(cliScript, 200, SCRIPT_HEADERS));
