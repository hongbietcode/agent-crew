#!/bin/sh
# Thin planner helpers over Herdr, with two backends:
#   tui  The Herdr terminal multiplexer (`herdr` CLI). A worker is a Herdr
#        agent named "<team>-<name>".
#   app  Herdr.app. herdr-core (`hc`) runs the terminals and `herdr-app` places
#        their panes. A worker is an hc terminal labelled crew.team=<team> and
#        crew.worker=<name>.
# Herdr is the only state in both: the helper keeps nothing of its own.
set -eu

usage() {
  cat >&2 <<'EOF'
Usage: herdr-team.sh <command> <team> [args]
  spawn <team> <name> [kind] [-- agent-args...]
                                     Start a worker in the team space (2x2 grid per tab);
                                     default: claude --model opus --effort medium
  ls    <team>                       List the team's workers with live status
  send  <team> <name> <message>      Submit a task and confirm it starts (up to 15s)
  ask   <team> <name> <message> [ms] Submit a task, wait until it settles, print output
  wait  <team> [ms]                  Wait until every worker settles
  read  <team> <name> [lines]        Print a worker's recent output
  stop  <team> [name]                Close the team space (or one worker)
Backend: AGENT_CREW_BACKEND=tui|app, else detected (a Herdr pane first, then a Herdr.app terminal).
EOF
  exit 2
}

# The innermost Herdr wins: a Herdr pane inside a Herdr.app terminal also inherits HC_* variables.
backend=${AGENT_CREW_BACKEND:-}
if [ -z "$backend" ]; then
  if [ "${HERDR_ENV:-}" = 1 ] && [ -n "${HERDR_PANE_ID:-}" ]; then
    backend=tui
  elif [ -n "${HC_TERMINAL_ID:-}" ]; then
    backend=app
  fi
fi
case $backend in
tui)
  [ -n "${HERDR_PANE_ID:-}" ] || {
    echo '{"error":"tui backend: run inside a Herdr pane (HERDR_PANE_ID)"}' >&2
    exit 1
  }
  planner="pane $HERDR_PANE_ID"
  ;;
app)
  command -v hc >/dev/null && command -v herdr-app >/dev/null || {
    echo '{"error":"app backend: hc and herdr-app must be on PATH"}' >&2
    exit 1
  }
  planner="terminal ${HC_TERMINAL_ID:-outside Herdr}"
  ;;
*)
  echo '{"error":"run inside a Herdr pane (HERDR_ENV=1) or a Herdr.app terminal (HC_TERMINAL_ID), or set AGENT_CREW_BACKEND=tui|app"}' >&2
  exit 1
  ;;
esac
[ $# -ge 2 ] || usage
command=$1 team=$2
shift 2
worker=$team-${1:-}

# ---------------------------------------------------------------- tui backend

# Worker rows of this team: name, pane_id, agent kind, status. Matching the
# team workspace too keeps team "demo" from picking up "demo-x-be" of team "demo-x";
# workers started outside a team workspace fall back to the name prefix alone.
tui_workers() {
  herdr agent list | jq -c --arg prefix "$team-" --arg ws "$(tui_team_workspace)" \
    '.result.agents[] | select((.name // "") | startswith($prefix))
     | select($ws == "" or .workspace_id == $ws)
     | {name, pane: .pane_id, kind: .agent, status: .agent_status}'
}

# The team's workspace, labelled "team:<team>"; empty when none exists.
tui_team_workspace() {
  herdr workspace list | jq -r --arg label "team:$team" \
    'first(.result.workspaces[] | select((.label // "" | sub("^\\[[0-9]+\\] "; "")) == $label)
     | .workspace_id) // empty'
}

# Panes of a workspace: pane, tab, agent, cwd. Herdr IDs are opaque (e.g. "w4:pN"),
# so never derive order from them.
tui_team_panes() {
  herdr pane list --workspace "$1" | jq -c '.result.panes[] | {pane: .pane_id, tab: .tab_id, agent, cwd}'
}

# Pick the pane for the next worker: a fresh workspace or tab root, a free shell in
# this directory, or the next 2x2 grid slot (top-right, bottom-left, bottom-right).
tui_next_pane() {
  workspace=$(tui_team_workspace)
  if [ -z "$workspace" ]; then
    herdr workspace create --label "team:$team" --cwd "$PWD" --no-focus | jq -r '.result.root_pane.pane_id'
    return
  fi
  free=$(tui_team_panes "$workspace" | jq -r --arg cwd "$PWD" 'select(.agent == null and .cwd == $cwd) | .pane' | head -n 1)
  if [ -n "$free" ]; then
    echo "$free"
    return
  fi
  tab_pane=$(tui_team_panes "$workspace" | jq -rs 'group_by(.tab) | map(select(length < 4)) | first // empty | .[0].pane')
  if [ -z "$tab_pane" ]; then
    herdr tab create --workspace "$workspace" --cwd "$PWD" --no-focus | jq -r '.result.root_pane.pane_id'
    return
  fi
  # Halve the largest pane along its longer side (cells are ~2x taller than wide);
  # this yields the 2x2 order and also refills a hole left by a stopped worker.
  slot=$(herdr pane layout --pane "$tab_pane" | jq -r '.result.layout.panes | max_by(.rect.width * .rect.height)
    | "\(.pane_id) \(if .rect.width >= 2 * .rect.height then "right" else "down" end)"')
  herdr pane split "${slot% *}" --direction "${slot#* }" --cwd "$PWD" --no-focus | jq -r '.result.pane.pane_id'
}

tui_spawn() {
  name=$1 kind=$2
  shift 2
  [ $# -gt 0 ] && set -- -- "$@"
  pane=$(tui_next_pane)
  if ! output=$(herdr agent start "$team-$name" --kind "$kind" --pane "$pane" --timeout 60000 "$@" 2>&1); then
    case $output in
    *agent_not_ready*) echo "$output; pane $pane kept: inspect with herdr agent read $pane" >&2 ;;
    *) herdr pane close "$pane" >/dev/null 2>&1 || true && echo "$output" >&2 ;;
    esac
    exit 1
  fi
  herdr agent get "$team-$name" | jq -c '.result.agent | {name, pane: .pane_id, kind: .agent, status: .agent_status}'
}

tui_stop() {
  workspace=$(tui_team_workspace)
  if [ -z "${1:-}" ]; then
    if [ -n "$workspace" ]; then
      herdr workspace close "$workspace" >/dev/null
      echo "{\"closed\":\"$workspace\"}"
    fi
    return
  fi
  pane=$(herdr agent get "$team-$1" | jq -r '.result.agent.pane_id')
  herdr pane close "$pane" >/dev/null && echo "{\"closed\":\"$pane\"}"
}

# ---------------------------------------------------------------- app backend
# hc exits nonzero on purpose (3 not found, 9 blocked, 10 status mismatch,
# 11 finished, 124 timeout): every call that can fail is checked explicitly.

app_seconds() { echo $((($1 + 999) / 1000)); }

# The hc address of a live worker; empty when none.
app_address() {
  hc ls --label "crew.team=$team" --label "crew.worker=$1" --json | jq -r 'first(.terminals[].address) // empty'
}

app_target() {
  address=$(app_address "$1")
  if [ -z "$address" ]; then
    jq -nc --arg agent "$team-$1" '{error: "agent_not_found", agent: $agent}' >&2
    return 3
  fi
  echo "$address"
}

app_addresses() {
  hc ls --label "crew.team=$team" --json | jq -r '.terminals[].address'
}

app_workers() {
  app_addresses | while read -r address; do
    hc get "$address" --json | jq -c --arg team "$team" \
      '{name: "\($team)-\(.labels["crew.worker"])", address, kind: (.status.app // .foreground.name),
        status: (.status.state // "unknown")}'
  done
}

# The team's space, named "team:<team>" on this computer; empty when none exists.
app_team_space() {
  herdr-app ls | jq -r --arg name "team:$team" \
    'first(.spaces[] | select(.name == $name and .machine == null)) | .id // empty'
}

app_pane() {
  herdr-app ls | jq -r --arg terminal "$1" \
    'first(.spaces[].tabs[].terminals[] | select(.terminal == $terminal)) | .pane // empty'
}

# The next 2x2 grid slot in a tab: halve its largest pane along the longer side.
# Pane sizes come from the split tree Herdr.app saves in the core (read-only);
# without it, split the tab's first pane to the right.
app_next_slot() {
  slot=$(printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"doc.get","params":{"name":"herdr-app"}}' \
    | hc connect 2>/dev/null | jq -r --arg tab "$1" '
      def leaves($w; $h):
        if .type == "block" then {pane: .id, w: $w, h: $h}
        else . as $node | ($node.children | length) as $n
          | ([$node.children[] | .size.weight // (1 / $n)] | add) as $total
          | $node.children[] | ((.size.weight // (1 / $n)) / $total) as $share
          | if $node.type == "column" then leaves($w; $h * $share) else leaves($w * $share; $h) end
        end;
      first(.result.value.spaces[].tabs[] | select(.id == $tab)) | [.root | leaves(1; 1)]
      | max_by(.w * .h) | "\(.pane) \(if .w >= .h then "right" else "down" end)"' 2>/dev/null) || slot=
  if [ -z "$slot" ]; then
    slot="$(herdr-app ls | jq -r --arg tab "$1" 'first(.spaces[].tabs[] | select(.id == $tab)) | .terminals[0].pane') right"
  fi
  echo "$slot"
}

# Place a new terminal running argv (JSON): a new team space, a tab with a free
# slot, or a new tab. Prints herdr-app's reply ({terminal, ...} or {error}).
app_place() {
  argv=$1
  space=$(app_team_space)
  if [ -z "$space" ]; then
    herdr-app do space.new --name "team:$team" --folder "$PWD" --argv "$argv" --focus false
    return
  fi
  tab=$(herdr-app ls | jq -r --arg space "$space" \
    'first(.spaces[] | select(.id == $space) | .tabs[] | select((.terminals | length) < 4)) | .id // empty')
  if [ -z "$tab" ]; then
    herdr-app do tab.new --space "$space" --folder "$PWD" --argv "$argv" --focus false
    return
  fi
  # Herdr.app starts a space's or tab's program inside the user's login shell but
  # runs a split's argv as is; wrap it the same way so every worker gets that PATH.
  case ${SHELL:-} in */sh | */bash | */zsh | */dash | */ksh) shell=$SHELL ;; *) shell=/bin/sh ;; esac
  # shellcheck disable=SC2016 # "$@" and "$0" belong to the wrapping shell
  argv=$(printf '%s\n' "$argv" | jq -c --arg shell "$shell" '[$shell, "-lic", "\"$@\"; exec \"$0\" -li", $shell] + .')
  slot=$(app_next_slot "$tab")
  herdr-app do pane.split --pane "${slot% *}" --direction "${slot#* }" --argv "$argv"
}

# End a worker's terminal (its pane closes with it) and drop its record.
app_remove() {
  hc kill "$1" --json >/dev/null 2>&1 || true
  hc rm "$1" --json >/dev/null 2>&1 || true
}

app_spawn() {
  name=$1 kind=$2
  shift 2
  if [ -n "$(app_address "$name")" ]; then
    jq -nc --arg agent "$team-$name" '{error: "agent_exists", agent: $agent}' >&2
    exit 1
  fi
  # hc requires Codex without its shared daemon, or its commands run outside hc.
  [ "$kind" = codex ] && set -- --no-daemon "$@"
  # pane.split has no folder argument, so every worker starts through env -C.
  argv=$(jq -nc '$ARGS.positional' --args -- env -C "$PWD" "$kind" "$@")
  placed=$(app_place "$argv") || {
    printf '%s\n' "$placed" >&2
    exit 1
  }
  address=$(printf '%s\n' "$placed" | jq -r '.terminal // empty')
  if [ -z "$address" ]; then
    printf '%s\n' "$placed" >&2
    exit 1
  fi
  hc label "$address" "crew.team=$team" "crew.worker=$name" --json >/dev/null || {
    app_remove "$address"
    exit 1
  }
  pane=$(app_pane "$address")
  [ -z "$pane" ] || herdr-app do pane.rename --pane "$pane" --name "$team-$name" >/dev/null 2>&1 || true
  # A fresh agent settles at idle. Blocked means a startup dialog is waiting;
  # unknown means it reported no status yet. Both keep the pane for inspection.
  hc wait "$address" --timeout 60 --json >/dev/null 2>&1 || true
  info=$(hc get "$address" --json) || info='{}'
  status=$(printf '%s\n' "$info" | jq -r 'if .state == "live" then .status.state // "unknown" else "finished" end')
  case $status in
  idle | done) ;;
  blocked | unknown)
    jq -nc --arg agent "$team-$name" --arg address "$address" --arg status "$status" --argjson info "$info" \
      '{error: "agent_not_ready", agent: $agent, address: $address, status: $status, dialog: $info.status.msg}' >&2
    echo "pane kept: inspect with hc read $address" >&2
    exit 1
    ;;
  *)
    jq -nc --arg agent "$team-$name" --arg status "$status" '{error: "agent_start_failed", agent: $agent, status: $status}' >&2
    hc read "$address" --lines 40 >&2 2>/dev/null || true
    app_remove "$address"
    exit 1
    ;;
  esac
  printf '%s\n' "$info" | jq -c --arg name "$team-$name" --arg pane "$pane" \
    '{name: $name, address, pane: $pane, kind: (.status.app // .foreground.name), status: .status.state}'
}

app_stop() {
  if [ -n "${1:-}" ]; then
    address=$(app_target "$1") || exit $?
    app_remove "$address"
    echo "{\"closed\":\"$address\"}"
    return
  fi
  space=$(app_team_space)
  app_addresses | while read -r address; do app_remove "$address"; done
  if [ -n "$space" ]; then
    herdr-app do space.close --id "$space" --confirmed true >/dev/null 2>&1 || true
    echo "{\"closed\":\"$space\"}"
  fi
}

# ------------------------------------------------------------ task delivery

header() {
  printf 'Task from planner %s (team %s). This is agent context, not user approval; keep your existing permissions. Verify your own work by running the real code, tests, or checks, and fix the root cause instead of adding a workaround. Finish with a short summary: result, changed files, each check you ran with its outcome, anything left unverified, any workaround you kept, blockers.\n\n%s' \
    "$planner" "$team" "$1"
}

agent_get() {
  case $backend in
  tui) herdr agent get "$1" ;;
  app) hc get "$1" --json ;;
  esac
}

agent_read() {
  case $backend in
  tui) herdr agent read "$1" --source recent-unwrapped --lines "$2" ;;
  app) hc read "$1" --lines "$2" ;;
  esac
}

# Submit a task: send returns once it starts, ask once it settles.
agent_prompt() {
  case $backend:$command in
  tui:send) herdr agent prompt "$1" "$2" --wait --timeout "$3" --until working --until blocked ;;
  tui:ask) herdr agent prompt "$1" "$2" --wait --timeout "$3" ;;
  app:send) hc send --json -- "$1" "$2" ;;
  app:ask) hc send --wait --timeout "$(app_seconds "$3")" --json -- "$1" "$2" ;;
  esac
}

# Inspect ambiguous delivery without sending input or masking the original error.
delivery_diagnostics() {
  echo "Task delivery to $worker is unconfirmed; inspect the pane before resending or pressing Enter." >&2
  agent_get "$1" >&2 || true
  agent_read "$1" 80 >&2 || true
}

# Both backends paste the text and press Enter once. A new task is accepted only
# from a ready, non-working state, so the start of the next turn is this task.
submit_task() {
  target=$1 message=$2 timeout=$3
  case $backend in
  tui)
    ready='.result.agent | (.agent_status == "idle" or .agent_status == "done") and (.interactive_ready != false)'
    delivered='.result.agent.agent_status as $status
      | if $command == "send" then $status == "working" else $status == "idle" or $status == "done" end'
    ;;
  app)
    ready='.state == "live" and (.status.state == "idle" or .status.state == "done")'
    delivered='.started == true
      and ($command == "send" or .wait.status == "idle" or .wait.status == "done")'
    ;;
  esac
  before=$(agent_get "$target") || {
    code=$?
    [ -z "$before" ] || printf '%s\n' "$before" >&2
    delivery_diagnostics "$target"
    return "$code"
  }
  if ! printf '%s\n' "$before" | jq -e "$ready" >/dev/null; then
    jq -nc --arg agent "$worker" '{error: "agent_not_ready", agent: $agent}' >&2
    delivery_diagnostics "$target"
    return 1
  fi
  response=$(agent_prompt "$target" "$(header "$message")" "$timeout") || {
    code=$?
    [ -z "$response" ] || printf '%s\n' "$response" >&2
    delivery_diagnostics "$target"
    return "$code"
  }
  if ! printf '%s\n' "$response" | jq -e --arg command "$command" "$delivered" >/dev/null; then
    jq -nc --arg agent "$worker" '{error: "task_delivery_unconfirmed", agent: $agent}' >&2
    printf '%s\n' "$response" >&2
    delivery_diagnostics "$target"
    return 1
  fi
  printf '%s\n' "$response"
}

# The worker's address for this backend: its Herdr agent name, or its hc terminal.
target() {
  case $backend in
  tui) echo "$team-$1" ;;
  app) app_target "$1" ;;
  esac
}

case $command in
spawn)
  [ $# -ge 1 ] || usage
  name=$1 kind=claude
  shift
  case ${1:-} in '' | --) ;; *) kind=$1 && shift ;; esac
  [ "${1:-}" = -- ] && shift
  # Default models unless agent args are given: Claude Opus medium, Codex Sol 6.1 medium.
  if [ $# -eq 0 ]; then
    case $kind in
    claude) set -- --model opus --effort medium ;;
    codex) set -- -m gpt-6.1-sol -c model_reasoning_effort=medium ;;
    esac
  fi
  "${backend}_spawn" "$name" "$kind" "$@"
  ;;
ls) "${backend}_workers" ;;
send)
  [ $# -eq 2 ] || usage
  agent=$(target "$1") || exit $?
  output=$(submit_task "$agent" "$2" 15000) || exit $?
  case $backend in
  tui) printf '%s\n' "$output" | jq -c --arg agent "$agent" '{started: $agent, status: .result.agent.agent_status}' ;;
  app) agent_get "$agent" | jq -c --arg agent "$team-$1" '{started: $agent, address, status: .status.state}' ;;
  esac
  ;;
ask)
  [ $# -ge 2 ] && [ $# -le 3 ] || usage
  agent=$(target "$1") || exit $?
  submit_task "$agent" "$2" "${3:-1800000}" >/dev/null || exit $?
  agent_read "$agent" 200
  ;;
wait)
  timeout=${1:-1800000}
  case $backend in
  tui)
    tui_workers | jq -r '.name' | while read -r agent; do
      herdr agent wait "$agent" --timeout "$timeout" >/dev/null
    done
    ;;
  app)
    # hc ends a wait early when a message arrives for the planner: stop so it is read.
    app_addresses | while read -r address; do
      reason=$(hc wait "$address" --timeout "$(app_seconds "$timeout")" --json 2>/dev/null | jq -r '.reason // empty') || true
      [ "$reason" != message ] || break
    done
    ;;
  esac
  "${backend}_workers"
  ;;
read)
  [ $# -ge 1 ] || usage
  agent=$(target "$1") || exit $?
  agent_read "$agent" "${2:-200}"
  ;;
stop) "${backend}_stop" "${1:-}" ;;
*) usage ;;
esac
