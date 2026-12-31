# Redesign: scope and measures

The rules that the page follows, and what it costs.

## Scope

### Pages

1. **Home:** everything it shows today, plus the money spent on Mistral this month. Each block opens its detail page.
2. **Cluster:** one entry per job, in two blocks: the result (attempts, duration, exit code), then the context (server,
   budget, GPU, job number). The end of the log follows. The page also lists the budgets and the compute servers.
3. **Mistral:** one entry per task, whatever its type (code, maths, literature, summary, others later): type, model,
   result, cost. The finished tasks can be filtered by type. The total of each month is on the side.
4. **Agents:** one entry per session, with the type of the agent (Claude, Codex, others later).
5. **Server:** simple curves of memory and storage, the updates, then the history of server errors. The curves and the
   errors each have their own period: 24 h, 7 days, month, all.
6. **History:** the last 30 days of alerts. The same page discreetly lists the alerts hidden with "seen" that are
   still active, and can bring them back.

### Long results

A short result is shown whole in its row. A long one (more than 14 lines or 120 words) shows its beginning, then a button
that says how much there is to read ("Read all 42 files"). It opens a sheet above the page: list of contents, Copy,
Download, 8 parts at a time. The sheet has its own address (`#mistral/c0171/read`), and Back closes it. The text is only
asked when a row opens, so that a very long result never weighs on the page. Text only: a small safe subset of Markdown,
and formulas drawn by a small module of the page, loaded when a text has one.

### Alerts about updates

- Restart needed to finish the updates: amber.
- Security updates that wait for more than 2 days: amber. Automatic updates that no longer run: amber.
- Other updates: information on the Server page, never an alert.

All of it can be read without root: `/run/reboot-required`, `apt-get --simulate dist-upgrade`, and the dates in
`/var/lib/apt/periodic/`.

### What will grow

Models, types of tasks, types of agents and compute servers are lists that come from the data. None is written in the
page, and a new one changes no layout.

- A compute server says what it is and how to log in again: a request on the phone, a key, a token, or nothing. The page
  shows that instruction. What a server does not have (queue, attempts, budget) is not shown.
- **Expired is not silent.** "Session expired" is amber, counts as an alert and says what to do. "No answer" is grey, is
  told on Home, and does not count: there is nothing to do.
- A budget is shown in its own unit.

### Control

The site also sends commands: `docs/control.md` says which ones, and who obeys. Not built yet: the agents and a terminal.
Each has its place: the commands of a page at the right of the navigation on a Mac and in a bar at the
bottom on a phone; the commands of one row at the end of the open row. Forms, confirmations and the terminal use the same
sheet as long results. A confirmation says what will stop and what goes on. Each command leaves a line in History.

### "Seen"

Hides an alert from "Needs attention" on all devices. If the same problem ends and starts again, it shows again. A failed
job has "Seen" on its row and "Mark as seen" once it is open; "Mark all as seen" is beside "Failed". An open task or its
sheet has "Mark as reviewed": the task moves to Finished. It is the same record.

### Speed and footprint

Measured before and after: size of the page, time to display, response time of the API, memory and processor of the
site and of each collector, size of the history on disk. The target is the lowest that keeps the features.

### Look

The direction is City, picked by the user on 2026-12-23. The drawing serves the information, never the opposite.

- **Every light has a row of text under it**, with the same swatch: a window is an amount, a floor is a task or a
  session, a taxi is a running job, a roof light is an alert. Blue: amount. Green: at work. Amber: waits for the user.
  Dark: nothing to do. What carries no information is not lit.
- **Only the taxis move**, because a job is running. Everything else is one still picture, drawn once in the browser.
- **The text comes first:** contrast of 4.5 at least, 17 px on a phone, targets of 44 px, nothing behind the words.
  The title of a block is its conclusion ("1 to review"), the details come under it.
- **Nothing grows without a limit.** Home shows the 2 most serious alerts then "7 more" (History), 3 tasks, 4 sessions,
  then "All 171 tasks". What waits for the user comes first. The city hangs under the alerts, never behind them.
- The sign shows 3 figures at most ($1.87, $48, $312); the row under it gives the exact amount.
- Taxis are spread over the whole width at one slow, constant speed: 7 at most on a Mac, 4 on a phone.
- A building opens its page. On a detail page, only its own building is lit.
- **One stage for every page but Home:** one line of title, one line of text, the city at the same place and the same size.
- **From page to page:** between two tabs the city does not move, its lights change, the pill slides and the text comes from
  the side of the tab. From Home, the city moves like a camera, on the line of the ground. The two texts never show together.
  Do not use the browser's View Transitions: they kept about 400 MB more in our measures (WebKit, 24 page changes).
- **"Seen" removes the light, never the fact.** The dot, the roof light and the line at the top go away; the title of
  Server still says "2 problems". Home says "Nothing new" with a link to what is still active, never "All good".
  A failed job is a thing of the past, not a problem that goes on: once seen, it leaves the title and the list "Failed"
  of Cluster (asked by the user on 2026-12-29). It stays at the end of the page, under "Failed, seen", for its 3 days.
- **An outage is told.** "No answer from Nibi and Mistral" has its own line on Home, the building goes dark, and the last
  known values are written in grey at full contrast, with their age.
- **One count per page.** The title of a page, its list and its column on Home give the same number. A fact is written once
  per page: what is under "Needs attention" is not repeated below.
- The roof light of a building is on when its page has an alert, on Home, on its own page and on History.
- The faulty value itself is red (91 %, 31 h ago), "no attempt left" is red, a budget above the limit that the
  user has chosen is amber.
- A long name is cut in the middle, because its end tells two names apart; it is written in full in an open row. A long
  sentence wraps. Alerts are ordered by severity, then newest first.
- Detail pages: the title is a short sentence; rows open in place; logs and changes have a Copy button; the navigation
  stays at the top with a dot on each page that has an alert. The two curves follow the order of the two towers
  (Storage, Memory) and show the value under the finger. After "Seen", a short message offers Undo.
- An alert opens the job or task it is about (`#cluster/4812`), unfolded.
- Words: "Check passed" and "Check failed" for the automatic check of a Mistral task, "waiting 1 h" for a pending job.
- Light is the day, dark is the night. Never "too much".
- A site icon for the tab, Safari and the home screen. iOS may not switch a home screen icon with the theme, so the
  main icon must look good on both.
- The server runs many agents: the site and its collectors must use less memory than before the redesign.

### Out of scope

Actions on the cluster or on Mistral, notifications, messaging, any change to the access rules or to Tailscale.

## Constraints

- "Seen" makes the site write for the first time: one small directory of its own, and requests that another web page
  cannot forge.
- Each collector keeps its own history. The size of every history is bounded, "all" included (older points are averaged).
- Logs, reports and changes are untrusted text: size-limited, and displayed as text only.
- The cluster collector stays read-only. A test lists the verbs it may send.
- An unknown or old value is never shown as good.
- The way back must work after an install that created history files.

## Done when

- `make check` passes, and `deploy/build.sh` builds the final commit.
- Every page was captured and looked at: phone and Mac, light and dark, with the scenarios busy, quiet and broken.
  No overflow from 320 to 1600 px, no console error.
- The measures before and after are written below.
- Two reviews in a row, by an agent that did not write the code, find nothing important.

Not testable from the sandbox: the real services, the real data and the installation. The user runs `install.sh`
without `--apply` first, then with it, then `check.sh`.

## Measures

Before: version af7e396, on the server where it runs. After: this version, on the same machine but not installed yet: its
release with the made-up data of `backend/demo.py`.

| On the server | Before | After |
| --- | --- | --- |
| Memory when nobody looks (private, all processes) | 157 MB | 1.4 MB |
| Memory while someone looks | 157 MB | 8 MB, and 12 to 15 MB more during a pass (0.1 s) |
| `claude agents` (0.12 s of processor, 104 MB for a moment) | every 10 s | every 2 min, 10 s while someone looks |
| One version on the disk | 20 MB, 5 kept | 0.9 MB, 2 kept |
| Curves | none | 28 kB for ten years |

- systemd counted 92 MB and 175 s of processor an hour for the old version just before the change: a part of its 157 MB
  was not in memory at that moment.
- The five loops that wait take 0.27 MB each. The site takes 6.6 MB, starts with the first request, and stops after a
  minute without any: the first page then takes 0.07 s more.
- A page takes 2 ms to make (6 ms on a very busy day), and 0.4 ms for the history. It comes with its data: the browser
  asks for nothing else before it shows them.
- The memory does not grow: measured after 1,000 requests and after 600 passes.

| In the browser | Before | After |
| --- | --- | --- |
| Scripts, as they travel | 81.5 kB (gzip) | 30.2 kB (Brotli), 33.5 kB (gzip) |
| Styles, as they travel | 2.5 kB (gzip) | 5.7 kB (Brotli) |
| Memory on a phone, page open (an empty page: 230 MB) | 311 MB | 256 MB |
| Memory on a Mac, page open (an empty page: 275 MB) | 359 MB | 309 MB |
| The same after 18 changes of page: phone, Mac | one page only | 336 MB, 434 MB |

- Browser memory was measured in WebKit for Linux, three times each, within 6 MB: a phone of 393 × 760 with 3 pixels for
  one, a Mac of 1440 × 810 with 2. Safari manages its memory in another way and may give other figures: the Activity
  Monitor of the Mac tells them.
- What the changes of page add is kept once by this browser, as room for the next one: 180 changes do not add more. The
  transitions are the cause: with "Reduce motion", a change of page adds nothing on a phone and 10 MB on a Mac.
- Apple devices have the font already, so they do not download the one of the site (48 kB).

To measure the installed version again: `bash deploy/measure.sh`.

### Audit of 2026-12-25

Before: release 5c8b4dfd4b25. After: the version of this audit. Same machine and same data, WebKit for Linux without a
graphics card: only the difference between two columns means something.

| In the browser | Before | After |
| --- | --- | --- |
| First page, as it travels (scripts and styles, Brotli) | 49.7 kB | 58.5 kB |
| Memory, page open: phone, Mac | 218, 299 MB | 222, 294 MB |
| Memory after many changes of page: phone, Mac | 298, 407 MB | 303, 425 MB |
| Memory after a job was opened and closed 60, 600 times (phone) | 221, 251 MB | 317, 387 MB |
| First picture after a press (phone): another page | 39 to 62 ms | 42 to 57 ms |
| First picture after a press (phone): a row that opens, that closes | 13, 7 ms | 22, 14 ms |

| On the server | Before | After |
| --- | --- | --- |
| Old builds kept in `build/release` | all of them (27 MB) | 2 |

- The page takes 9 kB more: movements that can be interrupted, gestures, and what keeps a written text.
- A row that opens moves with all that is under it, where only its text did. Each time, the browser takes room for these
  parts and keeps some of it: 387 MB after 600 times. Left in peace for 20 s, it gave back 34 of the 122 MB that 150 times
  had taken. The page itself keeps no element.
- The services of the server did not change: 18 MB of memory, and 89 MB of cache that the system takes back.
