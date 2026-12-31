#!/usr/bin/env bash
# The loop of a collector: one pass, then wait. Between two passes, only this shell stays in memory (0.3 MB
# instead of 23 MB for a Python program that sleeps).
# Usage: collect.sh MODULE DIRECTORY PAUSE REST
#   DIRECTORY  where the summary goes. The site writes a line in its pipe `wake` when someone looks at the page.
#   PAUSE      seconds before another pass, whatever happens
#   REST       seconds more before the next pass when nobody looks
set -u
module=$1 pipe=$2/wake silence=$2/silence pause=$3 rest=$4

rm -f "$pipe" "$silence"
mkfifo -m 620 "$pipe" # its group, the one of the site, may write in it
mkfifo -m 600 "$silence" # nobody writes in it
# Not `<(:)`: the first program that ends in the background makes bash keep a table of 0.5 MB.
exec {wake}<>"$pipe" {never}<>"$silence"

while :; do
  # A failure to read the source is in the summary. Another one stops the service, and systemd tells it.
  /usr/bin/python3 -SsP -c "import $module as collector; collector.main()" || exit 1
  # A read that receives nothing is a wait that starts no program.
  read -rt "$pause" -u "$never"
  if read -rt "$rest" -u "$wake"; then
    while read -rt 0 -u "$wake"; do read -r -u "$wake"; done # one pass answers all the requests
  fi
done
