import { useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { store } from "../api/store";
import type { Package, Past, ServerData, Usage } from "../api/types";
import { hasAlert, serverTitle, toneOf } from "../model/server";
import { darkTitle, isDark, knownAt, waiting } from "../model/status";
import { openWindow, sentWords } from "../app/control";
import { glide } from "../app/glide";
import { restartServer, startService } from "../windows/asks";
import { BackupNow } from "../windows/BackupNow";
import { Attention, Choice, Fold, Group, Hero, Line, List, Order, SeenButton } from "../ui/blocks";
import { ago, hoursAgo, moment, num, span } from "../ui/format";
import { Breakable } from "../ui/marks";
import { Plot } from "../ui/Plot";

const DAY = 24 * 3600;

const PERIODS: { id: keyof Usage; name: string; span: number | null }[] = [
  { id: "day", name: "24 h", span: DAY },
  { id: "week", name: "7 d", span: 7 * DAY },
  { id: "month", name: "30 d", span: 30 * DAY },
  { id: "all", name: "All", span: null },
];

const spanOf = (id: keyof Usage) => PERIODS.find((period) => period.id === id)?.span ?? null;

export function Server({ d, item }: { d: Dashboard; item: string | null }) {
  const { data } = d.server;
  const old = darkTitle(d, "server");
  const dark = isDark(d, "server");
  if (!data) {
    return (
      <Hero d={d} focus="server" title={old.long}>
        <p class="lead">{old.lead}</p>
      </Hero>
    );
  }
  const success = data.backup.last_success_at;
  const lead =
    success === null || hasAlert(d.alerts, "backup")
      ? `Storage ${data.storage} %, memory ${data.memory} %`
      : `Last backup ${hoursAgo(success, d.now)}`;
  return (
    <>
      <Hero d={d} focus="server" title={dark ? old.long : serverTitle(d.alerts).long}>
        <p class="lead">{dark ? old.lead : lead}</p>
      </Hero>
      <div class="pg">
        <Attention d={d} page="server" />
        <Down d={d} data={data} />
        <Curves d={d} data={data} at={d.server.at ?? d.now} isOld={dark} />
        <UpdatesGroup d={d} data={data} />
        <BackupGroup d={d} data={data} />
        <Errors d={d} isAsked={item === "errors"} />
        {data.restart_since === null && (
          <div class="last-word">
            <Restart d={d} />
          </div>
        )}
      </div>
    </>
  );
}

const Restart = ({ d }: { d: Dashboard }) => (
  <button
    class="act"
    onClick={() => {
      openWindow(restartServer(d));
    }}
  >
    Restart the server
  </button>
);

/** The services that have stopped, each with the way to start it again. */
function Down({ d, data }: { d: Dashboard; data: ServerData }) {
  const units = data.failed_units;
  if (!units.length) return null;
  const now = knownAt(d, d.server);
  return (
    <Group name="Down" count={units.length}>
      {units.map(({ name, since }) => (
        <Fold
          key={name}
          id={name}
          kind="flat"
          open
          summary={
            <>
              <span class="n">
                <b>
                  <Breakable text={name} />
                </b>
              </span>
              <span class="w tb">{since === null ? "down" : `for ${span(now - since)}`}</span>
            </>
          }
        >
          {() => (
            <>
              {since !== null && <p class="why">It stopped {lower(moment(since, d.now))}.</p>}
              <Order id={name} window={() => startService(name)} isMain>
                Start it again
              </Order>
              <SeenButton d={d} link={`server/${name}`} isSecond>
                Mark as seen
              </SeenButton>
            </>
          )}
        </Fold>
      ))}
    </Group>
  );
}

function BackupGroup({ d, data }: { d: Dashboard; data: ServerData }) {
  const { last_success_at: success } = data.backup;
  return (
    <Group id="backup" name="Backup" side={<BackupNow words={sentWords("backup")} />}>
      <Line
        name="Last success"
        value={success === null ? "none seen yet" : lower(moment(success, d.now))}
        tone={toneOf(d.alerts, "backup")}
      />
    </Group>
  );
}

function Curves(props: { d: Dashboard; data: ServerData; at: number; isOld: boolean }) {
  const { d, data, at, isOld } = props;
  const [period, setPeriod] = useState<keyof Usage>("day");
  const curve = store.usage?.[period];
  const plot = (name: string, key: "storage" | "memory") => (
    <Plot
      name={name}
      last={{ value: data[key], at, words: isOld ? lower(moment(at, d.now)) : "now" }}
      tone={toneOf(d.alerts, key)}
      curve={curve ? { step: curve.step, start: curve.start, values: curve[key] } : null}
      span={spanOf(period)}
    />
  );
  return (
    <section class="grp" data-id="usage">
      <div class="hd">
        <h2>Usage</h2>
        <Choice name="Period of the curves" options={PERIODS} value={period} onChange={setPeriod} />
      </div>
      {!curve && store.lost.usage && <p class="none">The past values cannot be read for now.</p>}
      <div class="cv2">
        {plot("Storage", "storage")}
        {plot("Memory", "memory")}
      </div>
    </section>
  );
}

/** What is already said under "Needs attention" is not repeated. */
function UpdatesGroup({ d, data }: { d: Dashboard; data: ServerData }) {
  const { updates, restart_since } = data;
  const now = knownAt(d, d.server);
  const isTold = (id: string) => waiting(d, "server").some((alert) => alert.id === `server:${id}`);
  // Where the page says that it is needed. Otherwise it is the last thing of the page.
  const restart = restart_since !== null && <Restart d={d} />;
  if (!updates) {
    return (
      <Group id="updates" name="Updates" side={restart}>
        <p class="none">They cannot be read for now.</p>
      </Group>
    );
  }
  const security = updates.packages.filter((item) => item.security).length;
  const others = updates.packages.filter((item) => !item.security);
  const since = updates.security_since;
  return (
    <Group id="updates" name="Updates" side={restart}>
      {hasAlert(d.alerts, "updates") && (
        <Line name="This list" value={`from ${ago(updates.read_at, d.now)}`} tone="tw" />
      )}
      {!isTold("restart") && (
        <Line
          name="Restart"
          sub={restart_since === null ? "" : "to finish the updates"}
          value={restart_since === null ? "not needed" : `needed for ${span(now - restart_since)}`}
          tone={toneOf(d.alerts, "restart")}
        />
      )}
      {!isTold("security") && (
        <Line
          name="Security updates"
          value={
            security
              ? `${num(security)} waiting${since === null ? "" : ` for ${span(now - since)}`}`
              : "all installed"
          }
          tone={toneOf(d.alerts, "security")}
        />
      )}
      {others.length ? (
        <Fold
          id="packages"
          kind="flat"
          summary={
            <>
              <span class="n">
                <b>Other updates</b>
              </span>
              <span class="w">{num(others.length)} waiting</span>
            </>
          }
        >
          {() => (
            <div class="pk">
              <List id="packages" items={others} first={8}>
                {(item) => <PackageLine key={item.name} item={item} />}
              </List>
            </div>
          )}
        </Fold>
      ) : (
        <Line name="Other updates" value="none waiting" />
      )}
      <Line
        name="Automatic updates"
        value={
          updates.last_run === null ? "never seen" : `last run ${lower(moment(updates.last_run, d.now))}`
        }
        tone={toneOf(d.alerts, "automatic")}
      />
    </Group>
  );
}

const lower = (text: string) => text.replace(/^(Today|Yesterday)/, (word) => word.toLowerCase());

const PackageLine = ({ item }: { item: Package }) => (
  <p>
    <b>
      <Breakable text={item.name} />
    </b>
    <span>{item.old ? `${item.old} → ${item.new}` : `new, ${item.new}`}</span>
  </p>
);

interface Problem {
  id: string;
  title: string;
  started: number;
  /** `null`: still there. */
  ended: number | null;
}

/** The past problems of the server, and those that "Seen" has hidden from the top of the page. */
function Errors({ d, isAsked }: { d: Dashboard; isAsked: boolean }) {
  // History goes back a month, and leads here.
  const [period, setPeriod] = useState<keyof Usage>(isAsked ? "month" : "week");
  const length = spanOf(period);
  const from = length === null ? 0 : d.now - length;
  const now: Problem[] = d.alerts
    .filter(({ domain, level, seen }) => seen && domain === "server" && level === "problem")
    .map(({ id, title, started }) => ({ id, title, started, ended: null }));
  const solved: Problem[] = (store.history?.past ?? []).filter(
    ({ domain, level, ended }: Past) =>
      domain === "server" && level === "problem" && ended >= from,
  );
  const problems = [...now, ...solved].sort((a, b) => b.started - a.started);
  const isTold = waiting(d, "server").some(({ level }) => level === "problem");
  return (
    <section class="grp" data-id="errors">
      <div class="hd">
        <h2>
          Errors{" "}
          {store.history && (problems.length > 0 || !isTold) && (
            <small>{num(problems.length)}</small>
          )}
        </h2>
        <Choice
          name="Period of the errors"
          options={PERIODS}
          value={period}
          onChange={(id) => {
            glide(() => {
              setPeriod(id);
            });
          }}
        />
      </div>
      <List key={period} id={`errors ${period}`} items={problems} first={12}>
        {({ id, title, started, ended }) => (
          <div class="it err" key={`${id} ${started}`}>
            <div class="r">
              <span class="n">
                <b>
                  <Breakable text={title} />
                </b>
              </span>
              <span class={ended === null ? "c tb" : "c no"}>
                {ended === null ? "still there" : `solved after ${span(ended - started)}`}
              </span>
              <span class="w">{moment(started, d.now)}</span>
            </div>
          </div>
        )}
      </List>
      {store.history && !problems.length && (
        <p class="none">{isTold ? "Nothing else" : "No errors"} in this period.</p>
      )}
      {!store.history && store.lost.history && <p class="none">They cannot be read for now.</p>}
    </section>
  );
}
