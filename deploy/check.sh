#!/usr/bin/env bash
# Check the installed dashboard. Changes nothing.
#   sudo -v
#   bash deploy/check.sh           # everything, with what the usual commands say, to compare
#   bash deploy/check.sh --quick   # only what must work
source "$(dirname "$0")/lib.sh"
sudo -n true 2>/dev/null || die "run 'sudo -v' first"
source "$REPO/deploy/probe.sh"

step "Services"
for unit in $(units_in "$REPO/deploy/units"); do
  if starts_alone "$REPO/deploy/units/$unit"; then
    result "$unit" "active, enabled" "$(systemctl is-active "$unit" || true), $(systemctl is-enabled "$unit" || true)"
  else
    result "$unit" "static" "$(systemctl is-enabled "$unit" || true)" # started by its socket, at each visit
  fi
done

step "Access"
probe_access "$SOCKET" || die "the site does not answer: sudo journalctl -u vps-dashboard-site"
result "the site's account, on the cluster gateway" refused \
  "$(sudo -n -u vps-dashboard test -w /run/hpc-campaignd/sock && echo open || echo refused)"
if grep -qF "$SOCKET" <<<"$(tailscale serve status --json)"; then
  address=https://$(tailscale status --json | jq -r '.Self.DNSName | rtrimstr(".")')/
  result "this server, on the Tailscale address" 403 \
    "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "$address" || true)"
  say "  open on your devices: $address"
else
  say "  not on Tailscale yet"
fi

step "Page"
probe_page "$SOCKET"

step "Data (the first reading of every finished task can take a few minutes)"
probe_sources "$SOCKET" 300

step "Commands (questions only: nothing changes)"
probe_commands "$SOCKET"

step "Terminals (only the door: nothing is opened)"
probe_terminals "$SOCKET"

step "Cost"
measure vps-dashboard

if [ "${1:-}" != --quick ]; then
  state=$(ask "$SOCKET" /api/state "${as_owner[@]}" || true)
  # What the site knows about a source.
  site() { jq -c ".sources.$1.data | $2" <<<"$state" || true; } # site SOURCE FILTER

  step "Alerts"
  jq -r '.alerts[] | "  \(if .seen then "seen " else "" end)\(.level): \(.title)"' <<<"$state" || true

  step "Server: what the site says, then what the usual commands say"
  site server 'del(.updates.packages), {updates: (.updates.packages | length)}'
  df -h / | tail -1
  free -m | sed -n '1,2p'
  systemctl list-units --state=failed --all --no-legend --plain | sed 's/^/failed: /'
  systemctl show restic-backup.service --property=Result,ExecMainStatus,ExecMainExitTimestamp
  if [ -e /run/reboot-required ]; then say "reboot required"; else say "no reboot required"; fi
  say "updates: $(apt-get --simulate --option=Debug::NoLocking=1 dist-upgrade | grep -c '^Inst ' || true)"

  step "Mistral: what the site says, then what the usual command says"
  site mistral '{service_running, frozen, running, waiting, finished, months}, (.tasks[:5][] | [.id, .outcome, .cost, .title])'
  campaign status --last 5 || true
  campaign inference || true

  step "Cluster: what the site says, then what the usual commands say"
  site cluster '{running, pending, unread}, (.hosts[] | [.name, .state]), (.campaigns[] | [.name, .used, .reserved, .budget])'
  for name in $(hpc-campaign list | cut -d: -f1); do
    { hpc-campaign status "$name" 2>&1 || true; } | sed -n "1s/^hpc-campaign:/$name:/;1p"
  done

  step "Agents: what the site says, then what the usual commands say"
  site claude '.sessions[] | [.state, .name]'
  "$HOME/.local/bin/claude" agents --json | jq -c '.[] | [.state, .status, .waitingFor, .name]' || true
  site codex '.sessions[] | [.state, .since]'
  say "codex processes: $(pgrep -c -u research -x codex || true)"
fi

echo
if [ "$failures" -eq 0 ]; then say "All checks passed."; else die "$failures check(s) failed"; fi
