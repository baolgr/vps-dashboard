# Shared by the scripts of this directory (sourced, not run).
# shellcheck shell=bash disable=SC2034
set -euo pipefail

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
EXPECTED_HOST=my-vps # the `hostname` of your server
ACCOUNTS="vps-dashboard vps-dashboard-cluster"
ROOT=/opt/vps-dashboard
CONFIG=/etc/vps-dashboard
STATE=/var/lib/vps-dashboard
UNIT_DIR=/etc/systemd/system
SAVED=/root/backup-vps-dashboard
SOCKET=/run/vps-dashboard-site.sock
TERMINALS=vps-dashboard-terminal.service
TRIAL=vps-dashboard-try # the names of a version that runs beside the installed one

say() { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# The release of the current commit.
release_dir() { printf '%s/build/release/%s\n' "$REPO" "$(git -C "$REPO" rev-parse --short=12 HEAD)"; }

# The builds to forget: all but this one and the last one before it. What has another name is not a build, and what is
# installed has its own copy.
older_builds() { # older_builds DIRECTORY NAME
  find "$1" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %f\n' | sort -rn \
    | awk -v name="$2" 'NF == 2 && length($2) == 12 && $2 !~ /[^0-9a-f]/ && $2 != name && n++ { print $2 }'
}

# Sets APPLY from the arguments. Without --apply, nothing changes and sudo is not used.
parse_mode() {
  APPLY=0
  case "${1:-}" in
    --apply) APPLY=1 ;;
    "") ;;
    *) die "the only option is --apply" ;;
  esac
  [ "$(hostname)" = "$EXPECTED_HOST" ] || die "not on $EXPECTED_HOST: nothing done"
  [ "$EUID" -ne 0 ] || die "run as your own account: the steps that need root use sudo"
  if [ "$APPLY" = 1 ]; then
    sudo -n true 2>/dev/null || die "run 'sudo -v' first"
  else
    say "Dry run: nothing is changed. Add --apply to act."
  fi
}

# Print a root command, and run it with --apply.
as_root() {
  printf '  + %s\n' "$*"
  if [ "$APPLY" = 1 ]; then sudo -n "$@"; fi
}

# The names of the units in a directory: every one starts with vps-dashboard-.
units_in() { find "$1" -maxdepth 1 -name 'vps-dashboard-*' -printf '%f\n' | sort; }

# A release comes with its units. The first ones did not: keep those that are installed next to it, for rollback.sh.
# Never twice: after a change that was cut in the middle, the installed units are a mix of two versions.
keep_units() { # keep_units releases/<name>
  local unit kept=$ROOT/$1/units
  if [ -d "$kept" ]; then return; fi
  as_root install -d -m 755 "$kept.part"
  for unit in $(units_in "$UNIT_DIR"); do as_root install -m 644 "$UNIT_DIR/$unit" "$kept.part/$unit"; done
  as_root mv --no-target-directory "$kept.part" "$kept"
}

# Install the units of a directory, take off those it does not have, and restart everything.
use_units() { # use_units DIRECTORY
  local unit wanted holds own=()
  wanted=$(units_in "$1")
  holds=$(systemctl is-active "$TERMINALS" 2>/dev/null || true)
  for unit in $(units_in "$UNIT_DIR" | sockets_first); do
    if ! grep -qxF "$unit" <<<"$wanted"; then
      stop_unit "$unit"
      as_root rm -f "$UNIT_DIR/$unit"
    fi
  done
  for unit in $wanted; do
    if starts_alone "$1/$unit"; then
      own+=("$unit")
    elif [ "$(systemctl is-enabled "$unit" 2>/dev/null)" = enabled ]; then
      as_root systemctl disable --quiet "$unit" # its new file could not say what to undo
    fi
    as_root install -m 644 "$1/$unit" "$UNIT_DIR/$unit"
  done
  as_root systemctl daemon-reload
  # A socket cannot restart under its service. systemd keeps the terminals: nothing that runs in them stops.
  for unit in vps-dashboard-site.service "$TERMINALS"; do
    if grep -qxF "$unit" <<<"$wanted"; then as_root systemctl stop "$unit"; fi
  done
  as_root systemctl enable --quiet "${own[@]}"
  as_root systemctl restart "${own[@]}"
  # Not at the next visit only: until then, a program that prints would wait.
  if [ "$holds" = active ] && grep -qxF "$TERMINALS" <<<"$wanted"; then as_root systemctl start "$TERMINALS"; fi
}

# A connection starts the service of a socket: the socket is stopped before its service.
sockets_first() { awk '/\.socket$/ { print; next } { others = others $0 "\n" } END { printf "%s", others }'; }

# A name that ends with @ is the model of several units, one for each command of the page: it cannot be stopped itself.
stop_unit() {
  if starts_alone "$UNIT_DIR/$1"; then
    as_root systemctl disable --now "$1"
  else
    as_root systemctl stop "${1/@./@*.}" # a template is stopped by a pattern: every copy of it
  fi
  # What systemd still keeps for it ends here, with everything that runs in the terminals.
  if grep -q '^FileDescriptorStorePreserve=' "$UNIT_DIR/$1"; then as_root systemctl clean --what=fdstore "$1"; fi
}

# A unit without [Install] is started by another one: the site and the commands, by their sockets.
starts_alone() { grep -qxF '[Install]' "$1"; }

# Memory and processor time of the services whose names start with PREFIX. Reads only.
measure() { # measure PREFIX
  local unit now group cpu since memory cache total=0 kept=0
  printf '  %-42s %10s %10s %14s\n' "" "memory" "cache" "processor"
  read -r now _ </proc/uptime
  for unit in $(systemctl list-units --all --plain --no-legend "$1-*.service" | awk '{print $1}'); do
    { read -r group; read -r cpu; read -r since; } < <(
      for name in ControlGroup CPUUsageNSec ActiveEnterTimestampMonotonic; do
        systemctl show --value --property="$name" "$unit" | sed 's/^$/0/; s/^[^/0-9].*/0/'
      done
    )
    read -r memory cache < <(memory_of "$group") || memory=0 cache=0 # it has just ended
    if [ "${#cpu}" -gt 18 ]; then cpu=0; fi
    total=$((total + memory)) kept=$((kept + cache))
    awk -v unit="$unit" -v memory="$memory" -v cache="$cache" -v cpu="$cpu" -v since="$since" -v now="$now" 'BEGIN {
      age = now - since / 1e6
      printf "  %-42s %7.1f MB %7.1f MB", unit, memory / 1e6, cache / 1e6
      if (memory && age > 0) printf " %8.1f s/hour", cpu / 1e9 * 3600 / age
      print ""
    }'
  done
  awk -v total="$total" -v kept="$kept" \
    'BEGIN { printf "  %-42s %7.1f MB %7.1f MB (given back when needed)\n", "all", total / 1e6, kept / 1e6 }'
}

# Bytes that a service holds, then what the kernel keeps for it of the files that it has read:
# https://docs.kernel.org/admin-guide/cgroup-v2.html (memory.stat: `file` counts `shmem`, which nothing gives back).
memory_of() { # memory_of CONTROL-GROUP
  local folder=/sys/fs/cgroup$1
  if [ "$1" = 0 ] || [ ! -r "$folder/memory.current" ]; then # not running
    echo 0 0
    return
  fi
  awk 'FNR == NR { all = $1; next }
    $1 == "file" { file = $2 }
    $1 == "shmem" { shared = $2 }
    END { printf "%d %d\n", all - file + shared, file - shared }' "$folder/memory.current" "$folder/memory.stat" \
    2>/dev/null
}
