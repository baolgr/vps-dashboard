# Control

The site no longer only watches: it sends commands. Scope agreed with the user on 2026-12-24.

## What the page can do

| Command | Where | Asked before | Done by |
|---|---|---|---|
| Cancel a job, or all the jobs of a budget | end of the open row, form of the budget | confirmation | gateway, verb `cancel` |
| Run a failed job again, with another time limit | end of the open row | confirmation | gateway, verb `retry`: same code, script and variables, from its ledger |
| Create a budget, give more to one | `+` beside "Budgets", "Edit" on a budget | **Face ID** | file in `/etc/hpc-campaigns` |
| Give less to a budget, delete it | "Edit" on a budget | confirmation | same file |
| Stop a Mistral task | end of the open row | confirmation | `campaign stop` |
| Give a task to Mistral | `+` beside "Tasks" | the form itself | `campaign agent` |
| Pause Mistral | beside the spending | confirmation | `/etc/campaign/FREEZE` |
| Let Mistral start again | same place | confirmation | same file |
| Start a failed service again | end of its open row | confirmation | systemd |
| Back up now | "Backup" in Server | nothing | systemd |
| Restart the server | very bottom of Server | **Face ID** | systemd |
| Open the terminals for 12 hours, on one device | "Terminal" | **Face ID** | [terminal.md](terminal.md) |
| Close them on every device | "Lock everything" in Settings | confirmation | same program |
| Change the settings, take a passkey back | Settings | **Face ID** | `/var/lib/vps-dashboard/control/settings.json` |

**The rule:** Face ID to create a budget, to give more to one, to restart the server, to open the terminals and to change
the settings. A confirmation for the rest. A
confirmation says what stops and what goes on.

**A task about no project:** the queue has a project `no-project`, an empty folder (`operator/11-no-project.sh` in the
`campaign` repository). The page shows it first, as "None"; without it, the list only has the real projects. The queue keeps
files, not messages: the command asks the model to write its answer in `answer.md`, and the page shows this text itself.

Also asked, without any command: one icon at the bottom right of each page (auto, day, night), kept by each device,
and the history of all the jobs in History, with filters by server, budget and period.

## Rights

The agents run on this server as `me`. A budget is what limits them, so nothing that runs here as `me` may change one.

- **The site gets no right.** It passes the command to `vps-dashboard-control`, through a socket that only the site can
  open. This program runs as root, for one command, and stops: it costs nothing the rest of the time.
- **The program only knows the commands of the table,** checks every argument again, and never runs a text it receives.
- **It checks Face ID itself,** so a fault in the site is not enough to create a budget. The device signs the exact text of
  the command with a number used once: the signature is worth nothing for another command, or a second time.
- **What Face ID does not cover:** the system asks for a face without showing what is signed. A site under the control of
  someone else could show one thing and have another one signed, at the moment the user presses a button.
- **The terminals ask for a face once, not for each command.** What the site could do with them meanwhile is said in
  [terminal.md](terminal.md#access).
- **One change of the budgets at a time.** What says if a face is needed must still be true when the file is written. A
  form also sends the settings it was opened with: if the file has changed since, nothing is written.
- **A new passkey is accepted in a terminal, with sudo.** The page shows a code, good for 15 minutes, and the user types it
  once: `sudo bash /opt/vps-dashboard/current/passkey.sh CODE`. iCloud shares the passkey between the iPhone and the Mac.
  `--list` and `--remove NUMBER` say which ones are accepted and take one back. A second one needs `--another CODE`: a site
  under the control of someone else could show the code of its own passkey.
- **Systemd starts the program** at each connection on `/run/vps-dashboard-control.sock`, which only the account of the site
  can open. Two services have this account: the site, and the collector of the server, which reads no text from outside.
- **The gateway keeps two verbs for root,** `check` and `retry`: an agent cannot go over the number of attempts by itself.
- **Each command leaves a line** in History and in the journal of the system, refused ones included. These have their own
  number of lines, so that they never push out what was done.
- As before, the site answers only to the owner's devices, and the server's own address is refused.

## Budgets

- The page shows four fields: name, server, GPU hours, end. The other settings of the file are copied from another budget
  and stay under "Advanced".
- An edit replaces the changed values only: the comments of the file stay. The new file must pass the checks of the gateway
  before it takes the place of the old one, which is kept in `/var/lib/vps-dashboard/control/replaced`.
- **Wrong settings are caught before anything is written,** in three steps:
  1. *In the form:* the rules of the gateway for each field, said under the field when it is left. Nothing is sent while a
     field is wrong.
  2. *By the gateway itself:* when an advanced setting changes, the page sends the settings (`budget.check`), and the
     gateway loads them as it would load the file (verb `check`). It names the setting that is wrong.
  3. *By the compute server:* when a setting it knows about changes (account, partition, GPUs, time, options, folder), it
     tries an empty job with `sbatch --test-only`, which validates and submits nothing
     (<https://slurm.schedmd.com/sbatch.html>). Its log goes under the folder of the budget, as for a real job: Trillium
     refuses one that would go in the home folder. A server that is not connected is said, and does not block.
  The button waits for the answer, so that Face ID is never asked for settings that would be refused. Step 2 runs again
  when the budget is saved. A GPU limit written `inf` is refused, although the gateway would load it.
- Not checked: that a script exists in the code. The gateway says it when a job is sent.
- A budget with active jobs cannot be deleted. The name of a deleted budget is not given again: its ledger would count. Its settings stay readable, so that a new budget can copy them.
- Ansible (`infra-vps`, role `hpc_campaigns`) no longer writes these files: it would undo the page. It keeps the folder. The
  files are in the backup with `/etc`, and the passkeys, the history and the old budgets with
  `/var/lib/vps-dashboard/control`.
- The gateway reads the file at each request: nothing has to restart.

## History of the jobs

The gateway forgets a budget with its file, so the collector keeps its own list: one short line for each job, written again
only when a job changes, sent compressed when the tab opens. Only the jobs sent through `hpc-campaign` are known.
