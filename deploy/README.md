# Install

```
Mac, iPhone ── Tailscale ── tailscaled ── /run/vps-dashboard-site.sock ── site ── /run/vps-dashboard/*/summary.json ── collectors
                                                                          ├── /run/vps-dashboard-control.sock ── one command, as root
                                                                          └── /run/vps-dashboard-terminal.sock ── the terminals, as root
```

Each step has its check and its way back. Do them in order, and stop at the first failure.

| Step | Command | Check | Way back |
|---|---|---|---|
| 1. Build | `bash deploy/build.sh` | `built: …` | none needed |
| 2. Rehearse | `bash deploy/install.sh` | the device names, then a list of commands | none needed |
| 3. Install | `sudo -v`, then `bash deploy/install.sh --apply` | `bash deploy/check.sh` | `bash deploy/uninstall.sh --apply` |
| 4. Tailscale rule | the rule below, in the admin console | the console accepts it, tests included | remove the rule |
| 5. Private address | `sudo tailscale serve --bg --https=443 unix:/run/vps-dashboard-site.sock` | `bash deploy/check.sh`, then open the address on a device | `sudo tailscale serve --https=443 off` |

Update: steps 1 to 3 again. Way back: `bash deploy/rollback.sh --apply`, and the same command to undo it.

Step 3 first runs the new version beside the installed one, under other names (`vps-dashboard-try-*`), with the real
accounts and data. The installed version is only replaced when everything answers there. If a check fails after that,
the previous version comes back by itself. The current release and the previous one are kept in `/opt/vps-dashboard`.

Keep the terminal open until "Installed.", or use tmux: a closed terminal has no password any more, so nothing can come
back by itself. If it was cut, run step 3 again: it finishes the change.

`bash deploy/measure.sh` tells the memory of each service, the disk cache that the system takes back when it needs room, and
the processor used. The installer writes the figures of the version that it replaces in `build/measures/`.

## Tailscale rule

In "Access controls", add to `grants`:

```
// VPS dashboard: private HTTPS address, for the owner's devices only.
{"src": ["mac", "mac6", "iphone", "iphone6"], "dst": ["vps", "vps6"], "ip": ["tcp:443"]},
```

and to `tests`:

```
{"src": "mac", "accept": ["vps:443"]},
{"src": "iphone", "accept": ["vps:443"]},
```

HTTPS certificates must be on (DNS page of the console). The name of the server, `<host>.<tailnet>.ts.net`, then
appears in the public certificate logs ([documentation](https://tailscale.com/kb/1153/enabling-https)). The site
itself stays unreachable from outside.

## Commands

The page changes the budgets, the jobs, Mistral and the server through the gateway of `infra-vps`: install that one first,
because the trial asks it to check every budget. What each command may do: [docs/control.md](../docs/control.md).

A command that needs Face ID or Touch ID first asks for a passkey. The page shows the line to type, once for all the
devices of the same iCloud account:

| Need | Command | Check |
|---|---|---|
| Accept a passkey | `sudo bash /opt/vps-dashboard/current/passkey.sh CODE` | `Accepted.` |
| Accept one more | `sudo bash /opt/vps-dashboard/current/passkey.sh --another CODE` | `Accepted.` |
| See them | `sudo bash /opt/vps-dashboard/current/passkey.sh --list` | one line for each |
| Take one back | `sudo bash /opt/vps-dashboard/current/passkey.sh --remove 1` | `Removed.` |

## Terminals

The trial of step 3 opens a real terminal of `me` and of `research` with the new version, replaces the program under them,
makes a session of tmux named `vps-dashboard-probe` and deletes it. What it is and what it protects:
[docs/terminal.md](../docs/terminal.md).

An update keeps the open terminals. `rollback.sh` to a version without terminals ends them, and so does `uninstall.sh`;
sessions of tmux go on in both cases.

| Need | Command |
|---|---|
| What the program says | `sudo journalctl -u vps-dashboard-terminal` |
| The terminals that systemd keeps | `sudo systemd-analyze fdstore vps-dashboard-terminal.service` |
| End them all | `sudo systemctl stop vps-dashboard-terminal.socket vps-dashboard-terminal.service`, then `sudo systemctl clean --what=fdstore vps-dashboard-terminal.service`, then `sudo systemctl start vps-dashboard-terminal.socket` |

## A new device

Add its two Tailscale addresses to `site.env` and to the Tailscale rule, commit, then do steps 1 to 3.

## Restart of the server

A restart stops every Claude, Codex and tmux session, empties `/tmp` and closes the connections to the clusters. The jobs
of the clusters go on. Before `sudo reboot`, check that nothing is running: `claude agents`, `campaign status --last 3`,
`pgrep -u research -a codex`.

Afterwards, in this order:

| Step | Check |
|---|---|
| 1. Open the page before any command | the four buildings are there, with the last known jobs, and "Session expired" for each cluster |
| 2. `sudo -v`, then `bash deploy/check.sh` | `All checks passed.`, no `failed:` line, a figure in `last_success_at` |
| 3. `sudo -u hpcgw ssh -F /etc/hpcgw/ssh_config -fN <cluster>`, for each cluster, with Duo | its line leaves the Cluster page within 5 minutes, sooner if the page is open |

If the server does not come back, use the KVM console of the provider.

## Who can reach the site

- **From the Internet:** nobody. No port is open, the address only exists in the tailnet.
- **From another device of the tailnet:** the Tailscale rule stops it, then the site refuses its address.
- **From another account of this server:** the socket belongs to root. Through the Tailscale address, the request
  carries the owner's login, because Tailscale identifies the machine and not the account. The site refuses it
  because its source address is the server's.
