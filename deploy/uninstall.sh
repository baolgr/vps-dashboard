#!/usr/bin/env bash
# Take the dashboard off this server. Nothing is deleted: the files move to /root/backup-vps-dashboard/<date>.
#   bash deploy/uninstall.sh            # dry run
#   sudo -v
#   bash deploy/uninstall.sh --apply
# Close the Tailscale address first: sudo tailscale serve --https=443 off
source "$(dirname "$0")/lib.sh"
parse_mode "$@"

if grep -qF "$SOCKET" <<<"$(tailscale serve status --json)"; then
  die "Tailscale still points to the site: run 'sudo tailscale serve --https=443 off' first"
fi
saved=$SAVED/$(date -u +%Y%m%dT%H%M%SZ)

step "1/3 Stop the services"
units=$(units_in "$UNIT_DIR")
for unit in $(sockets_first <<<"$units"); do stop_unit "$unit"; done

step "2/3 Move the files to $saved"
as_root install -d -m 700 "$SAVED" "$saved" "$saved/units"
for unit in $units; do as_root mv "$UNIT_DIR/$unit" "$saved/units/"; done
if [ -d "$ROOT" ]; then as_root mv "$ROOT" "$saved/program"; fi
if [ -d "$CONFIG" ]; then as_root mv "$CONFIG" "$saved/config"; fi
if [ -d "$STATE" ]; then as_root mv "$STATE" "$saved/state"; fi
as_root systemctl daemon-reload

step "3/3 Accounts"
for account in $ACCOUNTS; do
  if getent passwd "$account" >/dev/null; then as_root userdel "$account"; else say "  $account absent"; fi
done
say "  check: systemctl list-unit-files 'vps-dashboard*'   (0 unit files listed)"
