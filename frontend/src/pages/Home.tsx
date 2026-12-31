/** The conclusion, what waits for the user, the city, and one block under each building. */

import type { ComponentChildren } from "preact";
import type { Dashboard } from "../api/dashboard";
import type { Building } from "../city/city";
import { agentsTitle, isKnown, isOpen, look, sessions } from "../model/agents";
import { clusterTitle, failures, noBudget, totals } from "../model/cluster";
import { mistralTitle, spentThisMonth, taskViews } from "../model/mistral";
import { pageName } from "../model/pages";
import { serverTitle, toneOf, updatesText } from "../model/server";
import { darkTitle, flagOf, headline, isDark, seen, silences, waiting } from "../model/status";
import { AlertRow, Hero, LostRow } from "../ui/blocks";
import { amount, hoursAgo, monthName, num, usd } from "../ui/format";
import { Cab, Dot, Name, Said, Swatch } from "../ui/marks";

/** Alerts on Home. The others are one click away. */
const SHOWN = 2;

export function Home({ d }: { d: Dashboard }) {
  return (
    <>
      <Hero d={d} focus={null} title={headline(d)}>
        <Alerts d={d} />
      </Hero>
      <div class="cs">
        <Cluster d={d} />
        <Mistral d={d} />
        <Agents d={d} />
        <Server d={d} />
      </div>
    </>
  );
}

function Alerts({ d }: { d: Dashboard }) {
  const alerts = waiting(d);
  const hidden = seen(d).length;
  if (!alerts.length && !silences(d).length) {
    if (!hidden) return null;
    return (
      <p class="lead">
        <a class="more go" href="#history">
          {hidden} seen, still active
        </a>
      </p>
    );
  }
  return (
    <>
      <ul class="als">
        {alerts.slice(0, SHOWN).map((alert) => (
          <AlertRow key={alert.id} alert={alert} now={d.now} />
        ))}
        <LostRow d={d} />
      </ul>
      {alerts.length > SHOWN && (
        <div>
          <a class="more go" href="#history">
            {alerts.length - SHOWN} more
          </a>
        </div>
      )}
    </>
  );
}

function Column(props: {
  d: Dashboard;
  id: Building;
  title: string;
  all: string;
  children: ComponentChildren;
}) {
  const { d, id } = props;
  const dark = isDark(d, id);
  // The dot goes with the title beside it: an old value is not a new problem.
  const flag = dark ? darkTitle(d, id).flag : flagOf(d, id);
  return (
    <section class={`col ${id} ${dark ? "stale" : ""}`}>
      <h2>
        <a href={`#${id}`}>{pageName(id)}</a>
      </h2>
      <p class="l">
        {flag && <Dot kind={flag} />}
        <span>{dark ? darkTitle(d, id).short : props.title}</span>
      </p>
      <ul class="rows">{props.children}</ul>
      <a class="all go" href={`#${id}`}>
        {dark ? "Last known values" : props.all}
      </a>
    </section>
  );
}

function Row(props: {
  mark: ComponentChildren;
  name: string;
  value: ComponentChildren;
  tone?: string;
  href?: string;
}) {
  const inside = (
    <>
      {props.mark}
      <span class="nw">
        <b>
          <Name text={props.name} />
        </b>
      </span>
      <em class={props.tone}>{props.value}</em>
    </>
  );
  return <li>{props.href ? <a href={props.href}>{inside}</a> : <div>{inside}</div>}</li>;
}

const NONE = <Swatch kind="nil" />;

function Cluster({ d }: { d: Dashboard }) {
  const { data } = d.cluster;
  if (!data) return <Missing d={d} id="cluster" />;
  const { reserved, budget, words } = totals(data, d.now);
  const jobs = failures(data, d.alerts).fresh.length + data.running + data.pending + data.lost;
  const all = jobs > 1 ? `All ${num(jobs)} jobs` : jobs ? "The job" : "Budgets";
  return (
    <Column d={d} id="cluster" title={clusterTitle(data, d.alerts).short} all={all}>
      <Row
        mark={data.running ? <Cab /> : NONE}
        name="Running"
        value={num(data.running) + (data.lost ? `, no news of ${num(data.lost)}` : "")}
      />
      <Row mark={NONE} name="Pending" value={num(data.pending)} />
      <Row
        mark={<Swatch kind="sq blue" />}
        name="Used"
        value={budget ? words : noBudget(data).short}
      />
      <Row
        mark={<Swatch kind="sq res" />}
        name="Reserved"
        value={budget || !data.unread.length ? `${amount(reserved)} GPU-h` : noBudget(data).short}
      />
    </Column>
  );
}

function Mistral({ d }: { d: Dashboard }) {
  const { data } = d.mistral;
  if (!data) return <Missing d={d} id="mistral" />;
  const tasks = taskViews(data.tasks, d.alerts);
  const count = data.running + data.waiting + data.finished;
  const all = count > 1 ? `All ${num(count)} tasks` : count ? "The task" : "Spending";
  const month = data.months[0] ? monthName(data.months[0].month, d.now) : "this month";
  return (
    <Column d={d} id="mistral" title={mistralTitle(data, tasks).short} all={all}>
      {tasks.slice(0, 3).map((task) => (
        <Row
          key={task.id}
          mark={<Swatch kind={task.step} />}
          name={task.title}
          value={task.step === "you" ? <Said>To review</Said> : task.short}
          href={`#mistral/${task.id}`}
        />
      ))}
      <Row mark={NONE} name={`Spent in ${month}`} value={usd(spentThisMonth(data))} />
    </Column>
  );
}

function Agents({ d }: { d: Dashboard }) {
  if (Object.values(d.agents).every(({ data }) => !data)) return <Missing d={d} id="agents" />;
  const list = sessions(d);
  const count = list.filter(isOpen).length;
  const all = count > 1 ? `All ${count} sessions` : count ? "The session" : "Sessions";
  return (
    <Column d={d} id="agents" title={agentsTitle(d).short} all={all}>
      {list.slice(0, 4).map((session) => {
        const { swatch, word } = look(session.state);
        return (
          <Row
            key={session.id}
            mark={<Swatch kind={swatch} />}
            name={session.name}
            value={word}
            tone={session.state === "waiting" ? "tw" : ""}
          />
        );
      })}
      {!list.length && (
        <Row
          mark={NONE}
          name={isKnown(d) ? "No session" : "Sessions"}
          value={isKnown(d) ? "" : "Unknown"}
        />
      )}
    </Column>
  );
}

function Server({ d }: { d: Dashboard }) {
  const { data } = d.server;
  if (!data) return <Missing d={d} id="server" />;
  const success = data.backup.last_success_at;
  return (
    <Column d={d} id="server" title={serverTitle(d.alerts).short} all="Curves and errors">
      <Row
        mark={<Swatch kind="sq blue" />}
        name="Storage"
        value={`${data.storage} %`}
        tone={toneOf(d.alerts, "storage")}
      />
      <Row
        mark={<Swatch kind="sq blue" />}
        name="Memory"
        value={`${data.memory} %`}
        tone={toneOf(d.alerts, "memory")}
      />
      <Row
        mark={NONE}
        name="Last backup"
        value={success === null ? "None seen" : hoursAgo(success, d.now)}
        tone={toneOf(d.alerts, "backup")}
      />
      <Row
        mark={NONE}
        name="Updates"
        value={updatesText(data, d.alerts)}
        tone={toneOf(d.alerts, "restart", "security", "automatic", "updates")}
      />
    </Column>
  );
}

const Missing = ({ d, id }: { d: Dashboard; id: Building }) => (
  <Column d={d} id={id} title="No data yet" all="Details">
    {null}
  </Column>
);
