# Terminal

The page opens terminals on this server, as SSH does. Scope agreed with the user on 2026-12-24.

```
page ── tailscaled ── site ──(gives the connection itself)── vps-dashboard-terminal, root ── systemd ── login session of me or research
```

## Who holds what

- **The site checks who asks, then gives the connection away** (`SCM_RIGHTS`, [unix(7)](https://man7.org/linux/man-pages/man7/unix.7.html)).
  Its code never reads what is typed nor printed.
- **One program holds every terminal,** `vps_dashboard/terminal`. It runs only while there is a terminal or a page that
  shows one, and stops a minute later. It takes 9 MB, and 1 MB at most for each terminal: what was printed last.
- **The terminals are sessions of systemd,** not children of this program: `sudo` works there, the limits of the program
  do not apply to them, and each one is a login like the ones of SSH (`PAMName=login`,
  [systemd.exec(5)](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)).
- **An update closes nothing.** systemd keeps the terminals while the program is replaced
  ([File descriptor store](https://systemd.io/FILE_DESCRIPTOR_STORE/)). A way back to a version without terminals ends them.
- **The page draws them with the engine of Ghostty** (`libghostty-vt`, 233 kB compressed), loaded with the tab and never
  before. The server sends the bytes as they came, so two devices can look at the same terminal, and a page that was cut
  asks only for what it misses.

## Access

- **Face ID or Touch ID, once for 12 hours on each device.** The duration is in Settings. The signature is checked by the
  program of the commands ([control.md](control.md#rights)), which writes a *pass*: the page keeps a secret, the server its
  hash. The program of the terminals shows nothing, and does nothing, before it has seen a pass that is still good.
- **"Lock everything"** in Settings takes every pass back within 5 seconds, on every device. It is the only change of this
  page without Face ID: whoever wants to close the door may close it.
- **What this does not cover:**
  - A harmful program that already runs as `me` can read what is typed in the terminals of `me`, the password of sudo
    included, exactly as it can with SSH.
  - The site serves the page, carries the answer to Face ID and holds the connection before it gives it away. Whoever
    controlled its account (`vps-dashboard`) could not make a pass, but could use one while it is alive. So the site is
    trusted as long as a pass is: it is only reachable through Tailscale, it runs nothing that it is given, and a pass
    lasts 24 hours at most.
- **The account `research` is not trusted by the program,** which runs as root. What its tmux says is read as a text that
  may lie: a line that is not exactly as asked is left out, and nothing is believed about the processes of another account.
  tmux itself is started with `prlimit`, because a server can ask its client to become another program
  ([client.c](https://github.com/tmux/tmux/blob/3.6/client.c), `MSG_SHELL` and `MSG_EXEC`).
- **A fault stays where it is:** a page that says something wrong is closed, a command that fails is refused, and the
  terminals go on. systemd starts the program again if it says nothing for a minute, and gives it its terminals back.
- **A program cannot act on the page by itself.** It cannot fill the clipboard without a press (OSC 52), a link opens only
  if it is `http` or `https`, and the buttons shown for a question only type what the user could have typed.
- **Nothing that is typed is written on the disk by the dashboard.** The suggestions come from the history of the shell
  itself, which a password never enters, and from the commands sent by this page, kept in its memory only. A command that
  starts with a space is in neither.

## tmux

- The list shows the sessions of `me` and `research`, also those opened with SSH: connect, rename, delete, and a new one.
- **A plain terminal stays open when the page is closed,** and ends with the server. A session of tmux can also be opened
  from SSH: this is the only difference that matters.
- To delete a session ends what runs in it: the page says what, and asks before.

## On the iPhone

- The screen is for reading. The keyboard opens with its button or a press on the terminal, never by itself. A press
  beside it puts it away, and so does its arrow.
- The page itself does not scroll: only the lines of the terminal do. The keys go up and down with the keyboard, and the
  terminal stays at its last line, unless the user is reading higher.
- Writing goes through a real field of iOS, for its corrections, its dictation and its passwords. In a program that takes
  the whole screen (`vim`, `htop`), each key goes there directly. A button does the same for any other program.
- What is written and not sent stays with its terminal, and with who it is for: a message to an agent never becomes a
  command, even when the agent has ended.
- A real keyboard works too: Tab, Escape, the arrows and Ctrl go to the terminal, the rest to the field.
- A question with yes or no, or a numbered choice, shows its answers as buttons.
- With a slow network, nothing is typed twice nor for another program. What could not be sent stays in its field, and a
  message says so.
- When the server asks for a password, the field is masked and iOS can propose the one it knows. The dashboard keeps none.

## Limits

| What | How many | Why |
|---|---|---|
| Terminals open | 24 | systemd keeps 64 descriptors for the program |
| Pages at the same time | 8 | the oldest one is closed |
| Sessions of tmux shown, for each account | 100, on 8 servers | what one account does must not slow the others |
| Kept by the server, for each terminal | 1 MB | what a page finds when it comes back |
| Lines kept by the page | 5,000 on the Mac, 2,000 on the iPhone | 9 MB and 3 MB |
| A picture sent to an agent | 4 MB, made smaller by the page | kept 7 days in `/var/lib/vps-dashboard/files` |
