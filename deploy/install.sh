#!/usr/bin/env bash
# Install or update the dashboard. Opens no port, and does not touch Tailscale: see README.md.
#   bash deploy/install.sh            # dry run: checks everything, prints each step
#   sudo -v
#   bash deploy/install.sh --apply
# The new version first runs beside the old one. If it fails there, nothing changes; if it fails later, the old one
# comes back. Undo: rollback.sh (previous version) or uninstall.sh (everything).
source "$(dirname "$0")/lib.sh"
parse_mode "$@"
source "$REPO/deploy/probe.sh"
source "$REPO/deploy/trial.sh"

release=$(release_dir)
name=$(basename "$release")

step "1/6 Check the files and the owner's identity"
[ -f "$release/web/index.html" ] && [ -d "$release/lib/vps_dashboard" ] \
  || die "not built for this commit: run 'bash deploy/build.sh' first"
[ -z "$(git -C "$REPO" status --porcelain -- deploy)" ] || die "commit the changes in deploy/ first"
say "  release $name"

work=$(mktemp -d "$REPO/build/trial-XXXXXX")
switching=0
finish() {
  local code=$?
  trap - EXIT
  trap '' HUP INT TERM PIPE # the way back must not be cut too
  set +e # nor stopped by a terminal that was closed, where nothing can be written
  end_trial
  rm -rf "$work"
  if [ "$code" -ne 0 ] && [ "$switching" = 1 ]; then
    step "Something failed after the change of version: back to the old one"
    bash "$REPO/deploy/rollback.sh" --apply >"$REPO/build/way-back.txt" 2>&1 \
      || say "  it stopped before the end. Run: bash deploy/rollback.sh --apply"
    cat "$REPO/build/way-back.txt"
  fi
  exit "$code"
}
trap finish EXIT
trap 'exit 129' HUP # without these, a signal between two commands looks like a success
trap 'exit 130' INT
trap 'exit 143' TERM

write_trial_units "releases/$name" "$work"
systemd-analyze verify --recursive-errors=no "$REPO"/deploy/units/* "$work"/* || die "systemd refuses the service files"
say "  service files accepted by systemd"
for account in $(sed -n 's/^User=//p' "$REPO"/deploy/units/*.service | sort -u); do
  [[ " $ACCOUNTS " = *" $account "* ]] || getent passwd "$account" >/dev/null || die "the account '$account' does not exist"
done
for account in $(sed -n 's/^Environment="VPS_DASHBOARD_TERMINAL_ACCOUNTS=\(.*\)"$/\1/p' "$REPO/deploy/units/$TERMINALS"); do
  getent passwd "$account" >/dev/null || die "the account '$account' does not exist"
done
for group in $(sed -n 's/^SupplementaryGroups=//p' "$REPO"/deploy/units/*.service | sort -u); do
  getent group "$group" >/dev/null || die "the group '$group' does not exist"
done

# The login and the devices in site.env must be what Tailscale knows, and not this server.
tailscale status --json | jq -e -r \
  --arg login "$VPS_DASHBOARD_OWNER_LOGIN" --arg addresses "$VPS_DASHBOARD_OWNER_ADDRESSES" '
  . as $status
  | ([.User[] | select(.LoginName == $login) | .ID] | first) as $owner
  | if $owner == null then "  unknown login \($login). Known: \([.User[].LoginName] | join(", "))\n" | halt_error
    else $addresses | split(" ")[] | . as $address
      | if ($status.Self.TailscaleIPs | index($address)) then "  \($address) is this server\n" | halt_error
        else ([$status.Peer[]? | select(.UserID == $owner and (.TailscaleIPs | index($address)))] | first)
          | if . == null then "  \($address) is not a device of \($login)\n" | halt_error
            else "  \($address)  \(.HostName)" end
        end
    end' || die "deploy/site.env does not match Tailscale"

step "2/6 Accounts: no password, no login, no group in common with other accounts"
for account in $ACCOUNTS; do
  if getent passwd "$account" >/dev/null; then
    say "  $account already there"
  else
    as_root useradd --system --user-group --no-create-home --home-dir /nonexistent \
      --shell /usr/sbin/nologin --comment "VPS dashboard" "$account"
  fi
done

step "3/6 Files of the new version, owned by root"
current=$(readlink "$ROOT/current" || true)
if [ "$APPLY" = 1 ] && [ -n "$current" ] && [ "$current" != "releases/$name" ]; then
  mkdir -p "$REPO/build/measures"
  before=$REPO/build/measures/before-$name.txt
  measure vps-dashboard | tee "$before"
fi
as_root install -d -m 755 "$ROOT" "$ROOT/releases"
if [ -d "$ROOT/releases/$name" ]; then
  say "  release $name already there"
else
  # Copied under another name first: an interrupted copy is never used.
  if [ -e "$ROOT/releases/.$name" ]; then as_root rm -rf "$ROOT/releases/.$name"; fi
  as_root cp -r --no-preserve=mode,ownership --no-target-directory "$release" "$ROOT/releases/.$name"
  as_root mv --no-target-directory "$ROOT/releases/.$name" "$ROOT/releases/$name"
fi

step "4/6 Trial: the new version runs beside the installed one"
end_trial # what is left of one that was cut would answer in the place of this one
run_trial "$work"
end_trial

step "5/6 Change of version"
if [ -n "$current" ] && [ "$current" != "releases/$name" ]; then
  keep_units "$current"
  as_root ln -sfn "$current" "$ROOT/previous"
fi
if [ -d "$ROOT/previous/units" ]; then switching=$APPLY; fi
as_root ln -sfn "releases/$name" "$ROOT/current"
use_units "$REPO/deploy/units"
if [ "$APPLY" = 1 ]; then bash "$REPO/deploy/check.sh" --quick; fi
switching=0

step "6/6 Older versions: only the previous one is kept"
previous=$(readlink "$ROOT/previous" || true)
for old in $(find "$ROOT/releases" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort); do
  case "releases/$old" in
    "releases/$name" | "$current" | "$previous") ;;
    *) as_root rm -rf "$ROOT/releases/$old" ;;
  esac
done

if [ "$APPLY" = 1 ]; then
  say "Installed. Open the page again on each device. Every detail: bash deploy/check.sh"
else
  say "Next: sudo -v, then: bash deploy/install.sh --apply"
fi
