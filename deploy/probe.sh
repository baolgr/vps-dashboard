# Questions to a running site, for install.sh and check.sh (sourced, after lib.sh). Changes nothing.
# shellcheck shell=bash
# shellcheck source=/dev/null
source "$REPO/deploy/site.env"

failures=0
result() { # result NAME EXPECTED ACTUAL
  if [ "$2" = "$3" ]; then
    printf '  ok      %s: %s\n' "$1" "$3"
  else
    printf '  FAILED  %s: %s (expected %s)\n' "$1" "$3" "$2"
    failures=$((failures + 1))
  fi
}

# Ask a site directly, as tailscaled does. Only root can.
ask() { sudo -n curl -sS --max-time 20 --unix-socket "$1" "${@:3}" "http://localhost$2"; } # ask SOCKET PATH OPTIONS
status() { ask "$@" -o /dev/null -w '%{http_code}' || true; }
as_owner=(-H "Tailscale-User-Login: $VPS_DASHBOARD_OWNER_LOGIN"
  -H "X-Forwarded-For: ${VPS_DASHBOARD_OWNER_ADDRESSES%% *}")

# A site that does not answer is not asked anything more: each question would wait for nothing.
probe_access() { # probe_access SOCKET
  local answer
  answer=$(status "$1" / "${as_owner[@]}")
  result "the owner, from a known device" 200 "$answer"
  if [ "$answer" != 200 ]; then return 1; fi
  result "no identity" 403 "$(status "$1" /api/state)"
  result "the owner's login, from another address" 403 \
    "$(status "$1" / "${as_owner[0]}" "${as_owner[1]}" -H "X-Forwarded-For: $(tailscale ip -4)")"
  result "a change asked by another site" 403 "$(status "$1" /api/seen/none "${as_owner[@]}" -X PUT)"
  result "this account, on the socket" 000 \
    "$(curl -s --max-time 5 --unix-socket "$1" -o /dev/null -w '%{http_code}' http://localhost/ || true)"
}

# The page, and every file that it asks for.
probe_page() { # probe_page SOCKET
  local page file
  page=$(ask "$1" / "${as_owner[@]}" || true)
  result "the page comes with its data" yes "$(grep -q '"sources":{' <<<"$page" && echo yes || echo no)"
  for file in $(grep -oE '(src|href)="/[^"]+' <<<"$page" | cut -d'"' -f2 | sort -u); do
    result "$file" 200 "$(status "$1" "$file" "${as_owner[@]}" -H 'Accept-Encoding: br')"
  done
  result "the past" 200 "$(status "$1" /api/history "${as_owner[@]}")"
  result "the curves" 200 "$(status "$1" /api/server/usage "${as_owner[@]}")"
}

# Every source must give fresh data. The first pass reads all the finished tasks: it can take a few minutes.
probe_sources() { # probe_sources SOCKET SECONDS
  local state late end=$((SECONDS + $2)) name
  while :; do
    state=$(ask "$1" /api/state "${as_owner[@]}" || true)
    late=everything
    if jq -e .sources <<<"$state" >/dev/null 2>&1; then
      late=$(jq -r '(.sources | to_entries[] | select(.value.state != "fresh") | .key),
        if .sources.server.data.updates then empty else "updates" end' <<<"$state")
    fi
    if [ -z "$late" ] || [ "$SECONDS" -ge "$end" ]; then break; fi
    sleep 3
  done
  result "sources without recent data" none "$(paste -sd ' ' <<<"${late:-none}")"
  jq -r '.sources | to_entries[] | select(.value.state != "fresh") | "          \(.key): \(.value.state), \(.value.error)"' \
    <<<"$state" 2>/dev/null || true
  result "the curves have a point" true \
    "$(ask "$1" /api/server/usage "${as_owner[@]}" | jq '.day.storage | length > 0' || true)"
  # One long text of each kind, if there is any.
  for name in $(jq -r '(first(.sources.mistral.data.tasks[]? | select(.result) | "mistral/\(.id)") // empty),
      (first(.sources.cluster.data.jobs[]? | select(.has_log) | "cluster/\(.id)") // empty)' <<<"$state" 2>/dev/null); do
    result "the text $name" 200 "$(status "$1" "/api/documents/$name" "${as_owner[@]}")"
  done
}

# Ask the program that obeys, as the page does, without any signature.
order() { # order SOCKET NAME ARGUMENTS
  local command
  command=$(jq -cn --arg name "$2" --argjson args "$3" '{name: $name, args: $args}')
  ask "$1" /api/control "${as_owner[@]}" -H 'Sec-Fetch-Site: same-origin' --max-time 60 \
    --data-binary "$(jq -cn --arg command "$command" '{command: $command, proof: null}')" || true
}

# Only questions. The one about a budget also tells an old gateway, or a file that the new one refuses.
probe_commands() { # probe_commands SOCKET
  local said settings
  result "this account, on the socket of the commands" 000 \
    "$(curl -s --max-time 5 --unix-socket "${1/-site.sock/-control.sock}" -o /dev/null -w '%{http_code}' http://localhost/ || true)"
  result "a number to sign" 48 "$(order "$1" challenge '{}' | jq -r '.error // (.data.number | length)' || true)"
  said=$(order "$1" budgets '{}')
  result "the budgets can be read" yes "$(jq -r '.error // if .data.settings | length > 0 then "yes" else "none" end' <<<"$said" || true)"
  while read -r settings; do
    result "the gateway accepts the budget $(jq -r .name <<<"$settings")" yes \
      "$(order "$1" budget.check "$(jq -c '{settings: ., isTried: false}' <<<"$settings")" \
        | jq -r '.error // .data.refusal // if .data.wrong == {} then "yes" else .data.wrong | tostring end' || true)"
  done < <(jq -c '.data.settings[]?' <<<"$said" || true)
  result "the queue of Mistral says what it offers" yes \
    "$(order "$1" mistral.offer '{}' | jq -r '.error // if .data.projects then "yes" else "no" end' || true)"
}

# Open terminals as a page does, with an account of this server, and close them: only for a trial, whose passes are its
# own. Without UNIT, only knock at the door.
probe_terminals() { # probe_terminals SOCKET [UNIT STATE]
  local name expected found line release=$ROOT/current finished=0
  local own=()
  result "this account, on the socket of the terminals" 000 \
    "$(curl -s --max-time 5 --unix-socket "${1/-site.sock/-terminal.sock}" -o /dev/null -w '%{http_code}' http://localhost/ || true)"
  if [ $# -gt 1 ]; then
    release=$(sed -n 's|^Environment=PYTHONPATH=\(.*\)/lib$|\1|p' "$2")
    # The first of these accounts is the one that installs: it can count its own sessions of tmux.
    line=$(sed -n 's|^Environment="\(VPS_DASHBOARD_TERMINAL_ACCOUNTS=.*\)"$|\1|p' "$2")
    own=("$3" "$(basename "$2" .service)")
  fi
  while IFS=$'\t' read -r name expected found; do
    result "$name" "$expected" "$found"
    finished=$((finished + 1))
  done < <(sudo -n env "PYTHONPATH=$release/lib" "VPS_DASHBOARD_OWNER_LOGIN=$VPS_DASHBOARD_OWNER_LOGIN" \
    "VPS_DASHBOARD_OWNER_ADDRESSES=$VPS_DASHBOARD_OWNER_ADDRESSES" "${line:-VPS_DASHBOARD_TERMINAL_ACCOUNTS=}" \
    "TMUX_SESSIONS=$(tmux -L default list-sessions 2>/dev/null | wc -l)" /usr/bin/python3 -SsP -c "from vps_dashboard.terminal import probe; probe.main()" "$1" "${own[@]}" || true)
  if [ "$finished" = 0 ]; then result "the program of the terminals" answers "no answer"; fi
  if [ $# -gt 1 ]; then # what a probe that failed could not find again
    for name in vps-dashboard-probe vps-dashboard-probe-2; do tmux -L default kill-session -t "=$name" 2>/dev/null || true; done
  fi
}

# A command that needs a face is refused without it. It names a budget that exists: even if it was obeyed, it would be
# refused for this. Not on the installed site: History would show it.
probe_refusal() { # probe_refusal SOCKET
  local settings
  settings=$(order "$1" budgets '{}' | jq -c '.data.settings[0]' || true)
  result "a new budget without a signature" "This command needs your face or your finger." \
    "$(order "$1" budget.save "$(jq -c '{settings: ., old: null}' <<<"$settings")" | jq -r '.error // "obeyed"' || true)"
}
