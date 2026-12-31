# Decisions

What the code does not say by itself. The rules of the page are in
[redesign.md](redesign.md).

## Footprint

This server exists for its agents, so the dashboard must cost almost nothing while nobody looks at it.

- **The backend only uses the standard library of Python.** With FastAPI and Pydantic, each collector kept 23 MB for
  itself, the site 42 MB, and a release weighed 20 MB. The site answers about ten addresses to one person: a small HTTP
  server does it, and `core/shapes.py` checks the data against the same types as the ones mypy reads.
- **No process waits,** except the one that holds the terminals, while there is one. A collector does one pass and ends. Between two passes there is only a small `bash` loop
  (`deploy/collect.sh`, 0.27 MB). The site is started by its socket, and ends after 60 s without a request.
- **Two rhythms.** Each collector has a short pause, used while somebody looks, and a longer one the rest of the time. The
  site wakes the loops up by writing a byte in their pipe (`wake`), so the first page may show data a few minutes old,
  then new data within seconds.
- **The page uses Preact,** which has the interface of React in a tenth of its size, and no other library. The city, the
  taxis, the curves, the reader of Markdown and the formulas are in the repository. Formulas are a separate file, loaded
  the first time a text has one.
- **The first page contains its data.** It is drawn without any other request.
- **No View Transitions of the browser:** they kept about 400 MB more in our measures. `app/motion.ts` moves the pages.

The measures before and after are in [redesign.md](redesign.md#measures).

## Movement

`app/motion.ts` goes from one page to another, `app/glide.ts` from one state of a page to the next, `terminal/reshape.ts`
from one size of the terminals to another.

- **The page is laid out once, then what is already drawn moves** (`transform`, `opacity`, `clip-path`). Nothing is
  computed for each picture, so a movement stays regular while the page works.
- **A movement starts from what is seen.** A second press in the middle of the first takes everything from where it is.
- **What is read does not move.** The title of the row that was pressed keeps its place on the screen; without a press, it
  is the first thing under the navigation.
- **A row that closes at the end of a page does not hold that end** (`overflow-y: clip` on `main` meanwhile). The page is
  as short as it will be from the start, so the browser corrects its scroll once, before the first picture.
- **What leaves is put back above the page,** then removed. Of a long page, only what was seen is laid out again.
- **Of two cities, the new one covers the old one, which then leaves.** If both faded at once, the sky would show through
  the buildings, and the sign of Mistral would come in one step.
- **The end of a movement is written in the style,** never kept by the animation (`fill: "forwards"`). WebKit does not
  forget such an animation, nor what it has moved: 3,000 elements took 487 MB, and 213 to 247 MB otherwise. Each page that
  was left stayed in memory.
- **Nothing is drawn in the middle of a drawing.** Preact then makes some parts twice: `drawNow` runs what was asked once
  the change is over.
- **New data wait** until no finger is down, the page has stopped and the movement is over (`atRest`). A scroll made by the
  page would stop the one of the finger.
- **At once, without a movement:** with "Reduce motion", when the page is hidden, and after a swipe from the edge of the
  screen, which Safari has already shown
  ([`hasUAVisualTransition`](https://developer.mozilla.org/docs/Web/API/PopStateEvent/hasUAVisualTransition)).

## On an iPhone

Written for Safari on iOS 26, and checked with WebKit for Linux, which has neither the bars nor the keyboard of the phone:
they are imitated.

- **The colour above and under the page is the one Safari finds in the page.** `<meta name="theme-color">` is ignored
  ([bug 301756](https://bugs.webkit.org/show_bug.cgi?id=301756)). At the middle of each edge it looks for a fixed or sticky
  element at least 90 % wide and takes its background, or the one of the page when there is none
  ([`fixedContainerEdges`](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/page/LocalFrameView.cpp)). Hence the
  background on `html` that follows the scroll, none on `body`, and a navigation whose background is a plain colour.
- **`100vh` is the height without the bars,** more than what is seen. The terminal, which does not scroll, and the windows
  use `dvh`.
- **The keyboard covers the end of the page,** and nothing is laid out again
  ([Chrome's summary](https://developer.chrome.com/blog/viewport-resize-behavior)). `app/keyboard.ts` tells the style what
  is covered. It keeps the height of each keyboard: the next time, the page leaves with it instead of following it. Less
  than 40 points is no keyboard: iOS 26.0 forgets 24 of them ([bug 297779](https://bugs.webkit.org/show_bug.cgi?id=297779)).
- **A field that is written stays in sight.** With the keyboard, a window keeps its two main buttons only, and tells the
  browser their height (`--ends`). On its side, the phone leaves 140 points: all of them are for the field.
- **`focus()` opens the keyboard only during the press itself.** The search has `autofocus`, so that `showModal()` gives the
  focus in time.
- **What is behind a window does not move.** `overflow: hidden` is not enough
  ([bug 240860](https://bugs.webkit.org/show_bug.cgi?id=240860), [299084](https://bugs.webkit.org/show_bug.cgi?id=299084),
  [317941](https://bugs.webkit.org/show_bug.cgi?id=317941)). Where nothing scrolls, the style says so (`touch-action`).
  Elsewhere `useFinger` refuses the movement of a finger that has nothing to scroll. It listens only on the windows and
  the terminal, so the pages keep the scroll of the system.
- **A finger that trembles still presses.** One movement that the page refuses cancels the press, the long press and the
  selection ([`WKTouchEventsGestureRecognizer`](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/ios/WKTouchEventsGestureRecognizer.mm)):
  nothing is refused before 6 points.
- **A window that comes from the bottom is pulled down to close.** With something typed in it, it resists and stays.
- **A press beside a field puts the keyboard away and does nothing else.** So does a press outside of a menu: it closes it,
  and the next one the keyboard.
- **The second press of a double one is for what was there before** (350 ms, 24 points). When the first has opened or closed
  something, what comes under the finger does not take the second. Several presses on the same thing count, and so do two
  keys side by side.
- **All that lights up is pressed.** A block of Home, an alert and a row answer on their whole surface, not on their title.
- **Each device keeps a few things by itself** (`app/device.ts`): the height of its keyboards, the task being written, the
  tabs of its terminals. Safari forgets them after 7 days without a visit: nothing depends on them.
- **"Back" goes to where the page was left,** also inside one page, and moves nothing under a long text.
- **A pressed element answers at once.** Safari shows it only on a page that listens to `touchstart`
  ([bug 310540](https://bugs.webkit.org/show_bug.cgi?id=310540)).
- **The script waits for the style.** Safari runs a module before a style sheet that is late
  ([bug 209261](https://bugs.webkit.org/show_bug.cgi?id=209261)): the page was measured without its style, and stayed wrong.

## Data

- **Untrusted data never reaches the page.** A summary is a regular file of 1 MiB at most, not a link nor a pipe, and
  its data have exactly the expected shape. Otherwise the source is told as silent.
- **The last good data stay, with their age.** The page writes them in grey, puts the lights out, and never counts them
  as something that is true now.
- **The page ages the data too.** If the connection drops, or stays silent after a sleep, it says so after two seconds.
  Ages use the server's clock, and the device's clock only for the time that has passed.
- **What a window needs is asked until it comes** (`windows/answer.ts`): every 3 s, and at once when the network is back.
  A window that is opened during a cut can then be used without closing it.
- **Nothing that is written is lost by an answer.** A form forgets its text once the server has accepted that text, not
  what was written since. Settings saved by another device come under the ones changed here; the page says so when both
  have changed the same one, and "Save" then keeps those of this device.
- **A message waits under a window.** Its six seconds only count once it can be read, and it is never cut.
- **A log that grows keeps the line that is read.** The page only has its end: lines leave its start, and each one that
  stays keeps its element, with what is selected in it.
- **A summary dated more than 60 s in the future is refused.** It would look fresh for too long.
- **Thresholds live in the backend only** (`feeds.py` of each domain). The page colours a value when it has its alert, with
  the colour of the alert.
- **One item that cannot be read does not hide the others:** a campaign or a task with an unexpected answer is told as
  unread. A failure that may pass is asked again at each pass, for a day.

## Alerts

- **An alert has an identity** (`cluster:failed:4812`), and an episode: when it started, whether the user has seen it.
  "Seen" is for the episode: a problem that ends and starts again shows again.
- **The site and the collector of the server both update the alerts,** each with a lock that covers the reading of the
  sources. The second one does it all day, so the history is complete even when nobody opens the page.
- **The alerts of a silent source stay as they were.** Only a fresh reading can end one.
- **One alert for each failed job.** The page tells more than five of the same campaign in one line, and "Seen" hides
  them together, but each has its own history.
- **Files:** `active.json` is replaced at once, `past.jsonl` only grows at its end and is cut when a tenth of it is too
  old. If the disk is full the alerts are still computed and shown.

## Access

- **The login is not enough, the source address is checked too.** Tailscale identifies machines, not accounts: a
  request sent by any account of the server to the server's own Tailscale address carries the owner's login
  (`WhoIs` in Tailscale 1.104.6, [`ipn/ipnlocal/serve.go`](https://github.com/tailscale/tailscale/blob/v1.104.6/ipn/ipnlocal/serve.go)).
  Tailscale writes the source address itself, in `X-Forwarded-For`.
- **systemd opens the socket, not the site.** It belongs to root from the start, and the site never needs the right
  to create it.
- **The site has no network at all** (`PrivateNetwork=yes`), and does not start if its owner is not configured.
- **Three requests change something:** "Seen", the colours, and a command, which another program obeys. The site only
  takes them when the browser marks them as coming from the page itself (`Sec-Fetch-Site: same-origin`, which another
  site cannot write).
- **One request per connection.** Only a command has a body that is read, and nothing after it: it cannot hide a second
  request.

## Installation

- **The new version first runs beside the installed one,** with the real accounts, data and sandbox, under other names
  (`vps-dashboard-try-*`). The installed version is only replaced when everything answers there. If something fails
  after the change, the installer goes back by itself.
- **Two releases are kept,** the current one and the previous one. A release weighs 3 MB, of which the engine of the terminal is
  1.4 MB: it is stored three times, as it is and compressed in two ways.
- **The compiled files of Python are made at build time** and never checked again: the folder of a release is read-only.
- **Two builds are kept** in `build/release`, as many as releases: `deploy/build.sh` removes the older ones.
- **A page that was left open takes the new version when the user comes back to it,** at the same place, unless something is
  open or being written in it. The site says the name of its script with each answer. On the Home Screen of a phone,
  nothing else would load the page again.
- **A file that does not come is asked again** after 3 s. If it still fails and the site answers, the page is loaded again,
  once it is a minute old: the file has left with its version, or the browser keeps its failure
  ([whatwg/html#6768](https://github.com/whatwg/html/issues/6768)).
- **The memory is told apart from the disk cache.** systemd counts both, and the system takes the second back when it needs
  room. For all the services: 18 MB of memory and 89 MB of cache, on 2026-12-25.

## Server

- **The storage figure is the one of `df`**, rounded up, without the space kept for root.
- **The last backup is remembered in `/var/lib/vps-dashboard`.** systemd forgets past runs when the machine restarts.
- **A failed backup stays failed after `systemctl reset-failed`,** which only clears the result: the exit status is
  checked too. Each failed run is a new alert.
- **The list of updates comes from `apt-get --simulate`,** which needs no right. It is asked only when a file of the
  package manager has changed.
- **The curves are one file of a fixed size,** 28 kB: a ring for each period (one point every 5 min, 30 min, 2 h and
  day, the last one for ten years). A point of memory is the highest value of its step, so that a short peak shows.

## Mistral

- **A task of the page is a campaign of the service:** one request, one identifier (`c0055`), whatever its number of
  internal tasks.
- **The collector only uses the `campaign` command,** not its database: `status --json`, `report ID --json`, `patch ID`,
  `inference`, and the lines that `status` prints above its table, the only place that tells a freeze or a silent service.
  A line it does not know makes the source silent.
- **The spending of a month is the figure of the ledger** of the service. For a month that the dashboard did not see, it
  is the sum of the tasks.
- **Not an alert:** a task stopped by the user or by the freeze, and a self-test that passes.
- **The checks of the operator are left out:** the scripts in `operator/` of `campaign` provoke failures on
  purpose and print their own verdict. They are recognised by the end of their request names (`-v1223152508`, with `a`
  or `t` for the agent scripts). Self-tests started by hand, and tasks to reconcile, still show.
- **A report is asked once,** then again when the state of the campaign changes: each call takes about 0.15 s.

## Cluster

- **The collector speaks to the socket of `hpc-campaignd` itself.** `hpc-campaign list` has no JSON output, and the
  installed `hpc-campaign status` refused the answers over 64 KiB, those of campaigns with many jobs.
- **It could submit and cancel jobs:** the gateway gives every right to its group. Hence an account for this collector
  alone, without network, and a test that it only sends `list`, `status` and `logs`. Only the service is in the group,
  not the account.
- **Expired is not silent.** The gateway says "no master connection" when the user must log in again, which is an alert.
  Any other failure is only told.
- **A closed connection is only seen when a job is open there.** Otherwise the gateway answers from its own records,
  without asking the cluster.
- **"Failed" looks at the last attempt of each task.** A cancelled job is not a failure.
- **An expired campaign leaves the totals,** at the end of its last day in Toronto.
- **At most four logs per pass:** each one is a command on the cluster. The last 500 lines are kept. A
  job that has ended is read once.

## Agents

- **Claude is asked with `claude agents --json`,** the interface its
  [documentation](https://code.claude.com/docs/en/agent-view) gives for scripts, rather than with its files. It costs
  0.12 s of processor and 104 MiB for that time, so it is asked every 2 minutes when nobody looks.
- **"Needs you" is what the documentation calls `blocked` or `waiting`:** a question, a permission, an expired login. A
  session that has finished its turn is "Idle".
- **The time of a wait is the one when the collector saw it start.** Claude does not give it.
- **Codex is "Open" when its program runs,** even if it does nothing. Its last activity is the latest date of its session
  files, which are never opened.
- **Each service sees only what it needs of the home directories:** the program, `jobs` and `sessions` for Claude,
  `sessions` for Codex. Neither sees a token. These files do contain texts: the Codex collector never opens them, and the
  Claude one only passes on names and states.

## Terminal

- **The engine of Ghostty, in the browser.** The server does not understand what the terminals print: it keeps the last
  bytes, and each page draws them. Hence 9 MB for all of them on the server, and the same behaviour as the application.
  The other choices: xterm.js, which is another terminal, and tmux as a viewer, which changes the keys and the colours.
- **The server chooses the size of a terminal,** because two devices can show the same one. The engine of the page changes
  its size only when the server answers: otherwise the lines would be cut twice, in two ways.
- **The site gives the connection away** instead of carrying it: it keeps its sandbox, its 60 seconds without work, and
  never sees a password.
- **A pass, not a signature for each key.** A face is asked once for 12 hours, which is what makes a terminal usable. The
  pass is a file that only root writes, so taking one back works even if the site is not to be trusted.
- **A text is only typed for who it was written for.** The page says who (`to`), and the server looks at who reads the
  terminal just before it types it. When an agent ends, the message written for it would be a command, and a password would
  show on the screen. What is refused stays in its field.
- **What is typed waits for a server that is there.** After a sleep, a connection may be dead without a word: the keys leave
  once the server has answered. After 4 seconds without an answer, the page says that they were not sent.
- **A text that waits too long is not sent.** After 15 s it may not be wanted any more: the page says that nothing was sent.
- **A key that nothing follows for a second makes the page doubt its connection,** and ask for a new one.
- **One connection for each page.** The new one says whose place it takes (`replace`), and the server closes the last one:
  what it still brings would arrive twice, or too late.
- **tmux is asked again just before a text is typed in it.** What it said two seconds ago may not be true any more.
- **What is sent takes the place of the line of the shell** (Ctrl-E, Ctrl-U). With a slow network, the page cannot know what
  Tab has just written there.
- **A field does not become another one under the fingers.** When the program in front changes, the field that is being
  used stays for 600 ms after the last letter, and as long as it holds something. What it holds is refused, not typed.
- **A message leaves with its photo,** or not at all.
- **A question that has just come takes no press for 350 ms.** The press was for the last one.
- **The page moves nothing that the user holds or moves.** It follows the last line, but not under a finger, nor during a
  scroll, however slow. Half a line higher is still the last line.
- **What will come has its place at once.** When the keyboard closes, the lines above are drawn by the page until the server
  has given the terminal its new size: a scroll in between does not jump.
- **A program has six rows at least.** A phone on its side shows two or three of them with its keyboard, and an agent breaks
  the lines that it draws again in so few. The page shows the last ones.
- **The shell starts with the files of the account,** plus marks around each command (`OSC 133`) that the page needs to tell a
  command from what it printed. `~/.bashrc` is not changed.
- **The rest** is in [terminal.md](terminal.md).

## Sources

- A source is one collector and one folder: a collector cannot write the summary of another. A domain can have several:
  `agents` has `claude` and `codex`, because they run under different accounts and must be able to fail separately.
