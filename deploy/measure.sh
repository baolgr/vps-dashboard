#!/usr/bin/env bash
# What the dashboard costs on this server: memory, processor, disk. Changes nothing, needs no password.
#   bash deploy/measure.sh
source "$(dirname "$0")/lib.sh"

step "Services"
measure vps-dashboard
step "Disk"
du -sh "$ROOT"/releases/* | sed 's/^/  /'
du -sh "$STATE" 2>/dev/null | sed 's/$/ (the folders that this account can read)/; s/^/  /' || true
