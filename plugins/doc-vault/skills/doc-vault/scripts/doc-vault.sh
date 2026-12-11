#!/bin/sh
# Thin CLI over the doc-vault HTTP API: publish files, manage versions and sharing.
# Needs curl (7.55+) and jq. The API token is only ever written to a private
# temporary header file (curl -H @file) and never appears in a process argument list.
set -eu

usage() {
  cat >&2 <<'EOF'
Usage: doc-vault.sh <command> [args]
  login [--url URL]                  Read an API token from stdin, verify it, save the config
  whoami                             Show the signed-in user
  publish <file> [--title T] [--note N] [--id ID]
                                     Upload a file as a new artifact, or as a new version of ID
  ls [--shared]                      List your artifacts (or those shared with you)
  versions <id>                      List the versions of an artifact
  restore <id> <n>                   Restore version n as a new version
  rm <id> [--version n] --yes        Delete an artifact (or one version); --yes is required
  share <id> --public on|off | --add EMAIL | --remove EMAIL
                                     Change the public link or the per-email shares
  url <id>                           Print the web app URL of an artifact
  get <id> [-o FILE] [--version n]   Download a version (default: newest) to a file
Config: DOC_VAULT_URL / DOC_VAULT_TOKEN, else ${XDG_CONFIG_HOME:-~/.config}/doc-vault/config
EOF
  exit 2
}

die() {
  echo "doc-vault: $*" >&2
  exit 1
}

bad() {
  echo "doc-vault: $*" >&2
  exit 2
}

tmpdir=
cleanup() {
  [ -z "$tmpdir" ] || rm -rf "$tmpdir"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

command -v curl >/dev/null || die "curl is required"
command -v jq >/dev/null || die "jq is required"

base=
token=

config_file() {
  if [ -n "${XDG_CONFIG_HOME:-}" ]; then
    printf '%s/doc-vault/config\n' "$XDG_CONFIG_HOME"
  elif [ -n "${HOME:-}" ]; then
    printf '%s/.config/doc-vault/config\n' "$HOME"
  else
    die "set HOME or XDG_CONFIG_HOME"
  fi
}

# Tokens and URLs end up in headers and request lines: refuse whitespace and control characters.
check_token() {
  case $1 in
  '' | *[![:graph:]]*) die "the API token is empty or contains whitespace or control characters" ;;
  esac
}

# Plain http would send the bearer token in cleartext, so it is only accepted for loopback hosts.
# Credentials in the URL are refused so the host that curl contacts is the one that is checked.
check_url() {
  case $1 in
  *[![:graph:]]* | *\\*) die "the vault URL contains whitespace, backslashes or control characters" ;;
  *@*) die "the vault URL must not contain credentials" ;;
  https://?*) ;;
  http://?*)
    host=${1#http://}
    host=${host%%[/?#]*}
    case $host in
    localhost | localhost:* | *.localhost | *.localhost:* | 127.0.0.1 | 127.0.0.1:* | '[::1]' | '[::1]':*) ;;
    *) die "the vault URL must start with https:// (http:// is accepted only for localhost)" ;;
    esac
    ;;
  *) die "the vault URL must start with https:// (http:// is accepted only for localhost)" ;;
  esac
}

# Environment overrides the config file, field by field.
load_config() {
  base=${DOC_VAULT_URL:-}
  token=${DOC_VAULT_TOKEN:-}
  if [ -z "$base" ] || [ -z "$token" ]; then
    file=$(config_file)
    if [ -f "$file" ]; then
      [ -n "$base" ] || base=$(jq -r '.url // empty' "$file") || die "cannot read $file"
      [ -n "$token" ] || token=$(jq -r '.token // empty' "$file") || die "cannot read $file"
    fi
  fi
  [ -n "$base" ] && [ -n "$token" ] ||
    die "not logged in: create a token in the web UI (Settings, API tokens) and run: doc-vault.sh login --url <vault URL>"
  base=${base%/}
  check_url "$base"
  check_token "$token"
}

# A private directory holding the Authorization header file and response bodies.
init_request() {
  tmpdir=$(mktemp -d "${TMPDIR:-/tmp}/doc-vault.XXXXXX") || die "cannot create a temporary directory"
  (
    umask 077
    printf 'Authorization: Bearer %s\n' "$token" >"$tmpdir/auth"
  )
}

fail_response() {
  msg=$(jq -r '.error.message // empty' "$tmpdir/body" 2>/dev/null || true)
  code=$(jq -r '.error.code // empty' "$tmpdir/body" 2>/dev/null || true)
  die "${msg:-HTTP $1}${code:+ ($code)}"
}

# api METHOD PATH [curl args...]: the response body lands in $tmpdir/body; non-2xx exits 1.
api() {
  method=$1 path=$2
  shift 2
  status=$(curl -sS --connect-timeout 15 -o "$tmpdir/body" -w '%{http_code}' \
    -X "$method" -H "@$tmpdir/auth" "$@" "$base$path") || die "request to $base failed"
  case $status in
  2??) ;;
  *) fail_response "$status" ;;
  esac
}

print_body() {
  if [ -s "$tmpdir/body" ]; then
    jq . "$tmpdir/body" || die "unexpected response from the server"
  else
    echo '{"ok":true}'
  fi
}

# Path segments built from user input must not be able to change the route.
check_id() {
  case $1 in
  '' | *[!A-Za-z0-9_-]*) bad "invalid artifact id: $1" ;;
  esac
}

check_number() {
  case $2 in
  '' | *[!0-9]*) bad "$1 must be a positive integer" ;;
  esac
}

# Percent-encode a UTF-8 string for a header value or path segment.
encode() {
  jq -rn --arg s "$1" '$s | @uri'
}

mime_for() {
  case $1 in
  *.*) ;;
  *)
    echo application/octet-stream
    return
    ;;
  esac
  ext=$(printf '%s' "${1##*.}" | tr '[:upper:]' '[:lower:]')
  case $ext in
  pdf) echo application/pdf ;;
  epub) echo application/epub+zip ;;
  html | htm) echo text/html ;;
  md | markdown) echo text/markdown ;;
  txt) echo text/plain ;;
  png) echo image/png ;;
  jpg | jpeg) echo image/jpeg ;;
  gif) echo image/gif ;;
  webp) echo image/webp ;;
  svg) echo image/svg+xml ;;
  *) echo application/octet-stream ;;
  esac
}

# ------------------------------------------------------------------ commands

cmd_login() {
  url=
  while [ $# -gt 0 ]; do
    case $1 in
    --url)
      [ $# -ge 2 ] || bad "--url needs a value"
      url=$2
      shift 2
      ;;
    *) bad "unknown login option: $1" ;;
    esac
  done
  if [ -z "$url" ]; then
    url=${DOC_VAULT_URL:-}
    file=$(config_file)
    if [ -z "$url" ] && [ -f "$file" ]; then
      url=$(jq -r '.url // empty' "$file") || url=
    fi
  fi
  [ -n "$url" ] || bad "login needs --url <vault URL>"
  base=${url%/}
  check_url "$base"

  if [ -t 0 ]; then
    printf 'API token: ' >&2
    stty -echo 2>/dev/null || true
    IFS= read -r token || :
    stty echo 2>/dev/null || true
    echo >&2
  else
    IFS= read -r token || :
  fi
  token=$(printf '%s' "$token" | tr -d '[:space:]')
  check_token "$token"

  init_request
  api GET /api/me
  user=$(jq -r '.email // empty' "$tmpdir/body") || user=
  [ -n "$user" ] || die "unexpected response from $base/api/me"

  file=$(config_file)
  dir=$(dirname "$file")
  pending=$file.$$
  (
    umask 077
    mkdir -p "$dir"
    printf '%s\n' "$token" | jq -Rn --arg url "$base" '{url: $url, token: input}' >"$pending"
  ) || {
    rm -f "$pending"
    die "cannot write $file"
  }
  if ! { chmod 600 "$pending" && mv -f "$pending" "$file"; }; then
    rm -f "$pending"
    die "cannot write $file"
  fi
  echo "Logged in to $base as $user (config: $file)" >&2
  print_body
}

cmd_whoami() {
  [ $# -eq 0 ] || usage
  api GET /api/me
  print_body
}

cmd_publish() {
  [ $# -ge 1 ] || usage
  file=$1
  shift
  title='' note='' id=''
  while [ $# -gt 0 ]; do
    case $1 in
    --title | --note | --id)
      [ $# -ge 2 ] || bad "$1 needs a value"
      case $1 in
      --title) title=$2 ;;
      --note) note=$2 ;;
      --id) id=$2 ;;
      esac
      shift 2
      ;;
    *) bad "unknown publish option: $1" ;;
    esac
  done
  [ -f "$file" ] && [ -r "$file" ] || die "cannot read file: $file"
  path=/api/artifacts
  if [ -n "$id" ]; then
    check_id "$id"
    path=/api/artifacts/$id/versions
  fi
  name=${file##*/}
  set -- -H "Content-Type: $(mime_for "$name")" -H "X-Filename: $(encode "$name")"
  [ -z "$title" ] || set -- "$@" -H "X-Title: $(encode "$title")"
  [ -z "$note" ] || set -- "$@" -H "X-Note: $(encode "$note")"
  # -T streams the file with its Content-Length instead of loading it into memory.
  api POST "$path" "$@" -H "Expect:" -T "$file"
  print_body
}

cmd_ls() {
  query=
  case ${1:-} in
  '') ;;
  --shared)
    [ $# -eq 1 ] || usage
    query='?shared=1'
    ;;
  *) bad "unknown ls option: $1" ;;
  esac
  api GET "/api/artifacts$query"
  print_body
}

cmd_versions() {
  [ $# -eq 1 ] || usage
  check_id "$1"
  api GET "/api/artifacts/$1/versions"
  print_body
}

cmd_restore() {
  [ $# -eq 2 ] || usage
  check_id "$1"
  check_number version "$2"
  api POST "/api/artifacts/$1/versions/$2/restore" --data-binary ''
  print_body
}

cmd_rm() {
  [ $# -ge 1 ] || usage
  id=$1
  shift
  version='' yes=''
  while [ $# -gt 0 ]; do
    case $1 in
    --version)
      [ $# -ge 2 ] || bad "--version needs a value"
      version=$2
      shift 2
      ;;
    --yes)
      yes=1
      shift
      ;;
    *) bad "unknown rm option: $1" ;;
    esac
  done
  check_id "$id"
  [ -z "$version" ] || check_number version "$version"
  [ -n "$yes" ] || bad "rm deletes permanently: confirm with the user, then pass --yes"
  if [ -n "$version" ]; then
    api DELETE "/api/artifacts/$id/versions/$version"
  else
    api DELETE "/api/artifacts/$id"
  fi
  print_body
}

cmd_share() {
  [ $# -ge 1 ] || usage
  id=$1
  shift
  action='' value=''
  while [ $# -gt 0 ]; do
    case $1 in
    --public | --add | --remove)
      [ $# -ge 2 ] || bad "$1 needs a value"
      [ -z "$action" ] || bad "share takes exactly one of --public, --add, --remove"
      action=$1 value=$2
      shift 2
      ;;
    *) bad "unknown share option: $1" ;;
    esac
  done
  check_id "$id"
  case $action in
  --public)
    case $value in
    on) body='{"enabled":true}' ;;
    off) body='{"enabled":false}' ;;
    *) bad "--public takes on or off" ;;
    esac
    api PUT "/api/artifacts/$id/public" -H 'Content-Type: application/json' -d "$body"
    ;;
  --add)
    [ -n "$value" ] || bad "--add needs an email"
    body=$(jq -nc --arg email "$value" '{email: $email}')
    api POST "/api/artifacts/$id/shares" -H 'Content-Type: application/json' -d "$body"
    ;;
  --remove)
    [ -n "$value" ] || bad "--remove needs an email"
    api DELETE "/api/artifacts/$id/shares/$(encode "$value")"
    ;;
  *) bad "share needs --public on|off, --add EMAIL or --remove EMAIL" ;;
  esac
  print_body
}

cmd_url() {
  [ $# -eq 1 ] || usage
  check_id "$1"
  api GET "/api/artifacts/$1"
  jq -er '.artifact.appUrl' "$tmpdir/body" || die "the artifact has no app URL"
}

cmd_get() {
  [ $# -ge 1 ] || usage
  id=$1
  shift
  out='' version=''
  while [ $# -gt 0 ]; do
    case $1 in
    -o)
      [ $# -ge 2 ] || bad "-o needs a value"
      out=$2
      shift 2
      ;;
    --version)
      [ $# -ge 2 ] || bad "--version needs a value"
      version=$2
      shift 2
      ;;
    *) bad "unknown get option: $1" ;;
    esac
  done
  check_id "$id"
  [ -z "$version" ] || check_number version "$version"
  [ ! -d "$out" ] || die "$out is a directory; give a file path with -o"

  if [ -z "$out" ]; then
    # The server-supplied filename is untrusted: keep only its last path segment and never overwrite.
    api GET "/api/artifacts/$id/versions"
    if [ -n "$version" ]; then
      name=$(jq -r --argjson n "$version" '[.versions[] | select(.number == $n)][0].filename // empty' "$tmpdir/body") || name=
    else
      name=$(jq -r '[.versions[]] | max_by(.number) | .filename // empty' "$tmpdir/body") || name=
    fi
    [ -n "$name" ] || die "version not found"
    out=${name##*/}
    case $out in
    '' | . | ..) die "the server returned an unusable filename" ;;
    esac
    [ ! -e "$out" ] || die "$out already exists; choose another file with -o"
  fi

  query='?download=1'
  [ -z "$version" ] || query="$query&v=$version"
  api GET "/api/artifacts/$id/content-url$query"
  signed=$(jq -er '.url' "$tmpdir/body") || die "unexpected response from the server"
  case $signed in
  http://?* | https://?*) ;;
  *) die "the server returned an unusable download URL" ;;
  esac

  # The signed URL authorizes itself and lives on another origin: never send the token there.
  status=$(curl -sS --connect-timeout 15 -o "$tmpdir/download" -w '%{http_code}' "$signed") ||
    die "download failed"
  case $status in
  2??) ;;
  *)
    cp "$tmpdir/download" "$tmpdir/body"
    fail_response "$status"
    ;;
  esac
  mv -f -- "$tmpdir/download" "$out" || die "cannot write $out"
  echo "$out"
}

[ $# -ge 1 ] || usage
command=$1
shift
case $command in
-h | --help | help)
  usage
  ;;
login) cmd_login "$@" ;;
whoami | publish | ls | versions | restore | rm | share | url | get)
  load_config
  init_request
  "cmd_$command" "$@"
  ;;
*) bad "unknown command: $command" ;;
esac
