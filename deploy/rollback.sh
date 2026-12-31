#!/usr/bin/env bash
# Go back to the version installed before the current one. Run it again to undo.
#   bash deploy/rollback.sh            # dry run
#   sudo -v
#   bash deploy/rollback.sh --apply
source "$(dirname "$0")/lib.sh"
parse_mode "$@"
source "$REPO/deploy/probe.sh"

current=$(readlink "$ROOT/current") || die "nothing is installed"
previous=$(readlink "$ROOT/previous") || die "there is no previous version: use uninstall.sh"
[ -d "$ROOT/$previous/units" ] || die "the services of $previous were not kept"

step "From $current to $previous"
keep_units "$current"
as_root ln -sfn "$previous" "$ROOT/current"
use_units "$ROOT/$previous/units"
as_root ln -sfn "$current" "$ROOT/previous" # last: if this is cut before, running it again goes on to the same version
if [ "$APPLY" = 1 ]; then
  sleep 3 # the first version needs a second to start
  result "the owner, from a known device" 200 "$(status "$SOCKET" / "${as_owner[@]}")"
  [ "$failures" -eq 0 ] || die "the site does not answer: journalctl -u vps-dashboard-site"
  say "Back to ${previous#releases/}. Open the page again on each device."
fi
