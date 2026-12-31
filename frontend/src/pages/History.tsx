import { Fragment } from "preact";
import { useEffect } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { readJobs, store } from "../api/store";
import type { Past } from "../api/types";
import { go } from "../app/control";
import { BUILDINGS } from "../city/city";
import { pageName, tabOf, TABS } from "../model/pages";
import { alone, gather, pastPlaceOf, seen, silences, TONE, waiting } from "../model/status";
import { AlertRow, AlertTitle, Bars, Choice, Group, Hero, List, LostRow } from "../ui/blocks";
import { clock, day, num, some, span } from "../ui/format";
import { Dot } from "../ui/marks";
import { Actions } from "../history/Actions";
import { jobsLead, JobsPast } from "../history/JobsPast";

const MONTH = 30 * 24 * 3600;

export function History({ d, item }: { d: Dashboard; item: string | null }) {
  const tab = tabOf(item);
  const actions = store.history?.actions;
  useEffect(() => {
    if (!store.jobs) void readJobs(); // their tab opens with them
  }, []);
  const leads = {
    alerts: () => alertsLead(d),
    jobs: jobsLead,
    actions: () => (actions ? `${some(actions.length, "command")} sent in 30 days` : ""),
  };
  return (
    <>
      <Hero d={d} focus="history" title="History">
        <p class="lead">{d.offline ? `${alone(d)}. Last known values` : leads[tab]()}</p>
      </Hero>
      <div class="pg two">
        <div class="tabs">
          <Choice
            name="What to show"
            options={[...TABS]}
            value={tab}
            onChange={(id) => {
              go({ page: "history", item: id === "alerts" ? null : id, reading: false });
            }}
          />
        </div>
        {tab === "alerts" && <Alerts d={d} />}
        {tab === "jobs" && <JobsPast d={d} />}
        {tab === "actions" && <Actions actions={actions} now={d.now} />}
      </div>
    </>
  );
}

const pastOf = (d: Dashboard) =>
  gather(
    (store.history?.past ?? [])
      .filter(({ ended }) => ended > d.now - MONTH)
      .sort((a, b) => b.started - a.started),
    ({ group, done, started }) => `${group} ${done} ${day(started, d.now)}`,
  );

function alertsLead(d: Dashboard) {
  const active = `${waiting(d).length + seen(d).length} active`;
  return store.history ? `${active}, ${num(pastOf(d).length)} ended in 30 days` : active;
}

function Alerts({ d }: { d: Dashboard }) {
  const alerts = waiting(d);
  const hidden = seen(d);
  const past = pastOf(d);
  return (
    <>
      <div>
        {(alerts.length > 0 || silences(d).length > 0) && (
          <Group name="Needs attention" count={alerts.length || undefined}>
            <ul class="als">
              {alerts.map((alert) => (
                <AlertRow key={alert.id} alert={alert} now={d.now} />
              ))}
              <LostRow d={d} />
            </ul>
          </Group>
        )}
        {hidden.length > 0 && (
          <Group name="Seen" count={hidden.length}>
            <ul class="als">
              {hidden.map((alert) => (
                <AlertRow key={alert.id} alert={alert} now={d.now} />
              ))}
            </ul>
          </Group>
        )}
        <section class="grp">
          <h2>Last 30 days</h2>
          {store.history && !past.length && <p class="none">Nothing happened.</p>}
          {!store.history && store.lost.history && (
            <p class="none">It cannot be read for now.</p>
          )}
          <PastList past={past} now={d.now} />
        </section>
      </div>
      <Bars
        name="By page"
        rows={BUILDINGS.map((id) => ({
          name: pageName(id),
          value: [...alerts, ...hidden, ...past].filter(({ domain }) => domain === id).length,
        }))}
      />
    </>
);
}

function PastList({ past, now }: { past: Past[]; now: number }) {
  return (
    <ul class="als">
      <List id="past" items={past.map((item, i) => ({ item, last: past[i - 1] }))} first={30}>
        {({ item, last }) => {
          const name = day(item.started, now);
          const isNew = !last || day(last.started, now) !== name;
          const took = item.done && `, ${item.done} after ${span(item.ended - item.started)}`;
          return (
            <Fragment key={`${item.id} ${item.started}`}>
              {isNew && (
                <li class="day">
                  <h3>{name}</h3>
                </li>
              )}
              <li>
                <Dot kind={TONE[item.level]} />
                <AlertTitle title={item.title} link={pastPlaceOf(item)} />
                <span>
                  {pageName(item.domain)}, {clock(item.started)}
                  {took}
                </span>
              </li>
            </Fragment>
          );
        }}
      </List>
    </ul>
  );
}
