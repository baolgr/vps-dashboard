#!/usr/bin/env bash
# Accept the passkey that a device has just made: the page shows the code. Also --list, --remove NUMBER, and
# --another CODE for a device that does not share the first passkey.
#   sudo bash /opt/vps-dashboard/current/passkey.sh CODE
set -eu
[ "$EUID" -eq 0 ] || { echo "ERROR: run it with sudo" >&2; exit 1; }
exec env -i PATH=/usr/bin:/bin LC_ALL=C.UTF-8 PYTHONPATH=/opt/vps-dashboard/current/lib \
  VPS_DASHBOARD_STATE_DIR=/var/lib/vps-dashboard \
  /usr/bin/python3 -SsP -c "from vps_dashboard.control import terminal; terminal.main()" "$@"
