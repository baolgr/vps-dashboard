# Run a version beside the installed one, with the real accounts and the real sources, but its own names and folders
# (sourced by install.sh, after probe.sh). Nothing of it stays, and a restart of the machine would forget it too.
# shellcheck shell=bash disable=SC2154

TRIAL_UNITS=/run/systemd/system

# The units of the trial, made from those of the version.
write_trial_units() { # write_trial_units releases/<name> DIRECTORY
  local unit
  for unit in "$REPO"/deploy/units/*; do
    sed -e "s|$ROOT/current|$ROOT/$1|g" \
      -e "s|/run/vps-dashboard|/run/$TRIAL|g" -e "s|/var/lib/vps-dashboard|/var/lib/$TRIAL|g" \
      -e "s#vps-dashboard-\(site\|terminal\)\.socket#$TRIAL-\1.socket#g" \
      -e "/^RuntimeDirectory=/s|vps-dashboard/|$TRIAL/|g" -e "/^StateDirectory=/s|vps-dashboard/|$TRIAL/|g" \
      -e '/^Description=/s|VPS dashboard|VPS dashboard, trial|' "$unit" >"$2/$TRIAL-${unit##*/vps-dashboard-}"
  done
}

run_trial() { # run_trial DIRECTORY
  local unit units=()
  for unit in "$1"/*; do
    as_root install -m 644 "$unit" "$TRIAL_UNITS/${unit##*/}"
    if starts_alone "$unit"; then units+=("${unit##*/}"); fi
  done
  as_root systemctl daemon-reload
  as_root systemctl start "${units[@]}"
  if [ "$APPLY" = 0 ]; then return; fi

  if probe_access "/run/$TRIAL-site.sock"; then
    probe_page "/run/$TRIAL-site.sock"
    say "  reading every source for the first time (up to 5 minutes)"
    probe_sources "/run/$TRIAL-site.sock" 300
    probe_commands "/run/$TRIAL-site.sock"
    probe_refusal "/run/$TRIAL-site.sock"
    probe_terminals "/run/$TRIAL-site.sock" "$1/$TRIAL-terminal.service" "/var/lib/$TRIAL"
  fi
  measure "$TRIAL"
  if [ "$failures" -gt 0 ]; then
    for unit in "${units[@]}" "$TRIAL-terminal.service"; do # the last one is started by its socket
      sudo -n journalctl --quiet --no-pager --lines=8 --output=cat --unit="$unit" | sed "s/^/    $unit: /" || true
    done
    die "the trial failed: the installed version was not touched"
  fi
}

# Take off everything that a trial left. Also run when the script stops in the middle.
end_trial() {
  local unit units
  units=$(find "$TRIAL_UNITS" -maxdepth 1 -name "$TRIAL-*" -printf '%f\n' 2>/dev/null | sort | sockets_first || true)
  if [ -z "$units" ]; then return; fi
  # The model of the commands (@) gets a name here: systemd stops and cleans units, not models.
  for unit in $units; do as_root systemctl stop "${unit/@/@*}" || true; done
  for unit in $(grep '\.service$' <<<"$units"); do
    as_root systemctl clean --what=all "${unit/@/@trial}" || true
  done
  for unit in $units; do as_root rm -f "$TRIAL_UNITS/$unit"; done
  as_root rm -f "/run/$TRIAL-site.sock" # systemd leaves it
  as_root systemctl daemon-reload
  as_root systemctl reset-failed "$TRIAL-*" 2>/dev/null || true
  for unit in "/run/$TRIAL" "/var/lib/$TRIAL"; do
    if [ -d "$unit" ]; then as_root rmdir "$unit" || true; fi
  done
}
