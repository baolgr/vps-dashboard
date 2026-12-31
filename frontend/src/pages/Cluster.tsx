import type { Dashboard } from "../api/dashboard";
import { load, useText } from "../api/documents";
import type { AlertView, Campaign, ClusterData, Host, Job } from "../api/types";
import {
  budgetNews,
  clusterTitle,
  committed,
  failures,
  hostName,
  isLost,
  jobsIn,
  lastNews,
  logVersion,
  noBudget,
  percent,
  totals,
} from "../model/cluster";
import { darkTitle, isDark, knownAt } from "../model/status";
import {
  Attention,
  Bar,
  Facts,
  Fold,
  Group,
  Hero,
  List,
  Order,
  Plus,
  SeenAll,
  SeenButton,
  Tick,
} from "../ui/blocks";
import { ago, amount, capital, date, exactly, num, span } from "../ui/format";
import { Breakable, Cab, Dot, Name } from "../ui/marks";
import { LogLine } from "../text/log";
import { openTerminal } from "../terminal/wishes";
import { TextBlock } from "../text/TextBlock";
import { openWindow, sentWords } from "../app/control";
import { arrive } from "../app/touch";
import { filter } from "../model/jobs";
import { cancelJob } from "../windows/asks";

/** The address may also name a budget, or a server. */
const JOB = /^\d/;
/** Lines of the log in an open row. */
const END = 12;

export function Cluster({ d, item }: { d: Dashboard; item: string | null }) {
  const { data } = d.cluster;
  const dark = isDark(d, "cluster");
  const old = darkTitle(d, "cluster");
  if (!data) {
    return (
      <Hero d={d} focus="cluster" title={old.long}>
        <p class="lead">{old.lead}</p>
      </Hero>
    );
  }
  const { budget, words } = totals(data, d.now);
  const lead = budget ? `${words} used` : noBudget(data).long;
  const { fresh, seen } = failures(data, d.alerts);
  const isKnown = (job: Job) => !isLost(data, job);
  const running = jobsIn(data, "running").filter(isKnown);
  const pending = jobsIn(data, "pending").filter(isKnown);
  const lost = data.jobs.filter((job) => isLost(data, job));
  const row = (job: Job) => (
    <JobRow key={job.id} d={d} data={data} job={job} target={job.id === item} />
  );
  const isTarget = (job: Job) => job.id === item;
  const isKnownId = [...data.jobs, ...data.hosts].some(({ id }) => id === item);
  const isPart = item === "failed" || data.campaigns.some(({ name }) => name === item);
  const isGone = item && !isKnownId && !isPart;
  const away = data.hosts
    .filter(({ state }) => state !== "ok")
    .sort((a, b) => Number(b.state === "expired") - Number(a.state === "expired"));
  return (
    <>
      <Hero d={d} focus="cluster" title={dark ? old.long : clusterTitle(data, d.alerts).long}>
        <p class="lead">{dark ? old.lead : lead}</p>
      </Hero>
      <div class="pg two">
        <div>
          {isGone && !sentWords(item) && (
            <p class="gone">
              {JOB.test(item) ? (
                <>
                  Job {item} is not listed any more. <a href="#history/jobs">Look in History</a>
                </>
              ) : (
                `${item} is not listed any more.`
              )}
            </p>
          )}
          {away.length > 0 && (
            <Group name="Connection" count={away.length}>
              {away.map((host) => (
                <HostRow key={host.id} d={d} host={host} />
              ))}
            </Group>
          )}
          <Attention d={d} page="cluster" told="failed" />
          {fresh.length > 0 && (
            <Group
              id="failed"
              name="Failed"
              count={fresh.length}
              side={<SeenAll d={d} links={fresh.map(({ id }) => `cluster/${id}`)} />}
            >
              <List id="failed" items={fresh} first={8} has={isTarget}>
                {row}
              </List>
            </Group>
          )}
          {running.length > 0 && (
            <Group name="Running" count={data.running} icon={<Cab />}>
              <List id="running" items={running} first={6} has={isTarget}>
                {row}
              </List>
              <Unlisted count={data.running - running.length} />
            </Group>
          )}
          {pending.length > 0 && (
            <Group name="Pending" count={data.pending}>
              <List id="pending" items={pending} first={5} has={isTarget}>
                {row}
              </List>
              <Unlisted count={data.pending - pending.length} />
            </Group>
          )}
          {lost.length > 0 && (
            <Group name="No news" count={data.lost}>
              <List id="lost" items={lost} first={6} has={isTarget}>
                {row}
              </List>
              <Unlisted count={data.lost - lost.length} />
            </Group>
          )}
          {data.jobs.length === seen.length && (
            <Group name="Jobs" count={0}>
              <p class="none">Nothing runs and nothing waits.</p>
            </Group>
          )}
          {seen.length > 0 && (
            // An address that names the failed jobs leads to them, wherever they are.
            <Group id={fresh.length ? "seen" : "failed"} name="Failed, seen" count={seen.length}>
              <List id="seen" items={seen} first={0} has={isTarget}>
                {row}
              </List>
            </Group>
          )}
        </div>
        <Side d={d} data={data} />
      </div>
    </>
  );
}

/** The state only has the first hundreds. */
const Unlisted = ({ count }: { count: number }) =>
  count > 0 ? (
    <p class="none">
      {num(count)} more {count === 1 ? "is" : "are"} not listed here.
    </p>
  ) : null;

function JobRow(props: { d: Dashboard; data: ClusterData; job: Job; target: boolean }) {
  const { d, data, job } = props;
  const campaign = data.campaigns.find(({ name }) => name === job.campaign);
  const where = hostName(data, job.host);
  const last = job.max_attempts !== null && job.attempt >= job.max_attempts;
  const attempt = job.max_attempts
    ? `${job.attempt} of ${job.max_attempts}`
    : String(job.attempt);
  const news = lastNews(data, job, knownAt(d, d.cluster));
  const isOld = news < d.now;
  const ran = job.ran ?? Math.max(0, news - job.at);
  const limit = job.limit ? ` of ${exactly(job.limit)}` : "";
  const place = (
    <span class="k">
      <Breakable text={job.campaign || where} />
      {", "}
    </span>
  );
  const version = logVersion(d, job);
  const path = `cluster/${job.id}`;
  // The row already says why it failed, when there is no count of attempts to say instead.
  const isNoteAbove = job.state === "failed" && !job.max_attempts;
  const canRetry = job.state === "failed" && !last;
  const summary = (
    <>
      <span class="n">
        <b>
          <Name text={job.name} />
        </b>
        <small class="sub">{job.campaign || where}</small>
      </span>
      {job.state === "failed" && (
        <>
          <span class={`st ${last ? "tb" : "no"}`}>
            {last ? "no attempt left" : job.max_attempts ? `attempt ${attempt}` : job.note}
          </span>
          <span class="w">
            {place}
            {ago(job.at, d.now)}
          </span>
          <Tick d={d} link={path} />
        </>
      )}
      {job.state === "running" && (
        <>
          <span class="run">{job.limit > 0 && <Bar value={percent(ran, job.limit)} />}</span>
          <span class="w">
            {place}
            {isOld ? "was running" : exactly(ran) + limit}
          </span>
        </>
      )}
      {job.state === "pending" && (
        <span class="w">{isOld ? "was waiting" : `waiting ${span(d.now - job.at)}`}</span>
      )}
    </>
  );
  return (
    <Fold
      id={job.id}
      kind={job.state === "pending" ? "flat" : "job"}
      target={props.target}
      prepare={job.has_log ? () => void load(path, version) : undefined}
      summary={summary}
    >
      {() => (
        <>
          <Facts
            blocks={[
              [
                ["Attempt", attempt],
                job.state === "pending"
                  ? ["Waiting", span(Math.max(0, news - job.at))]
                  : ["Ran", exactly(ran) + limit],
                job.state === "failed"
                  ? ["Exit code", job.exit_code]
                  : ["Limit", job.state === "pending" && job.limit ? exactly(job.limit) : null],
                ["Last news", isOld && ago(news, d.now)],
              ],
              [
                ["Launched on", where],
                [
                  <>
                    Budget <Breakable text={job.campaign} />
                  </>,
                  campaign && <Budget alerts={d.alerts} campaign={campaign} />,
                  "wide",
                ],
                ["GPUs", job.gpus || null],
                ["Job", job.id],
              ],
            ]}
          />
          {job.note && !isNoteAbove && <p class="why">{sentence(job.note)}</p>}
          {job.has_log && <Log path={path} version={version} id={job.id} />}
          {canRetry && (
            <Order id={job.id} window={() => ({ kind: "retry", job })} isMain>
              Run it again
            </Order>
          )}
          <SeenButton d={d} link={path} isSecond={canRetry}>
            Mark as seen
          </SeenButton>
          {job.state !== "failed" && !isOld && (
            <Order id={job.id} window={() => cancelJob(job, d.now)} isGrave>
              Cancel this job
            </Order>
          )}
        </>
      )}
    </Fold>
  );
}

const sentence = (text: string) => capital(text) + (text.endsWith(".") ? "" : ".");

function Log({ path, version, id }: { path: string; version: string; id: string }) {
  const text = useText(path, version, arrive);
  const lines = text?.split("\n") ?? [];
  const long = lines.length > END + 3;
  return (
    <TextBlock
      name="End of the log"
      text={text}
      long={long ? { href: `#cluster/${id}/read`, words: `Last ${num(lines.length)} lines` } : null}
    >
      {() => (
        <pre tabIndex={0}>
          {(long ? lines.slice(-END) : lines).map((line, i) => (
            <LogLine key={i} line={line} />
          ))}
        </pre>
      )}
    </TextBlock>
  );
}

function Budget({ alerts, campaign }: { alerts: AlertView[]; campaign: Campaign }) {
  const { used, reserved, budget } = campaign;
  const share = committed(alerts, campaign);
  return (
    <>
      {amount(used)} of {num(budget)} GPU-h
      <Bar value={percent(used, budget)} more={percent(reserved, budget)} />
      {share !== null && <small class="tw">{share} % committed</small>}
    </>
  );
}

const CONNECTION = { ok: "Connected", expired: "Session expired", silent: "No answer" };

function HostRow({ d, host }: { d: Dashboard; host: Host }) {
  const expired = host.state === "expired";
  const canOpen = !!host.command && /^[^\p{C}]+$/u.test(host.command);
  return (
    <Fold
      id={host.id}
      open
      summary={
        <>
          <span class="n">
            <Dot kind={expired ? "wait" : "old"} />
            <b>{host.name}</b>
            <small class="sub">{host.kind}</small>
          </span>
          <span class={`st ${expired ? "tw" : "no"}`}>{CONNECTION[host.state]}</span>
          <span class="w">for {span(Math.max(0, knownAt(d, d.cluster) - host.since))}</span>
        </>
      }
    >
      {() =>
        expired ? (
          <>
            <p class="why">{host.login ?? "The session must be opened again."}</p>
            {host.command && (
              <TextBlock name="Command" text={host.command}>
                {(command) => (
                  <pre tabIndex={0}>
                    <span>{command}</span>
                  </pre>
                )}
              </TextBlock>
            )}
            {canOpen && (
              <button
                class="read ok"
                onClick={() => {
                  // Written, not run: the user reads it first.
                  openTerminal({ do: "write", text: host.command ?? "", runs: false });
                }}
              >
                Open in a terminal
              </button>
            )}
            <SeenButton d={d} link={`cluster/${host.id}`} isSecond={canOpen}>
              Mark as seen
            </SeenButton>
          </>
        ) : (
          <p class="why">Nothing to do for now. The dashboard keeps trying.</p>
        )
      }
    </Fold>
  );
}

function Side({ d, data }: { d: Dashboard; data: ClusterData }) {
  const { now } = d;
  const known = knownAt(d, d.cluster);
  const connected = data.hosts.filter(({ state }) => state === "ok");
  return (
    <aside class="side">
      <div class="gh">
        <h2>Budgets</h2>
        <Plus name="New budget" window={{ kind: "budget", name: null }} />
      </div>
      {data.campaigns.length > 0 ? (
        <ul>
          {data.campaigns.map((campaign) => {
            const { name, used, reserved, budget, expires_at } = campaign;
            const share = committed(d.alerts, campaign);
            const news = budgetNews(data, campaign, known);
            const end = expires_at > now ? `until ${date(expires_at - 1)}` : "ended";
            return (
              <li key={name} data-id={name}>
                <div class="t">
                  <b>
                    <Name text={name} />
                  </b>
                  <span>
                    {amount(used)}
                    {news < now && "+"} of {num(budget)} GPU-h
                  </span>
                </div>
                <Bar value={percent(used, budget)} more={percent(reserved, budget)} />
                <small>
                  {reserved > 0 && `${amount(reserved)} reserved, `}
                  {hostName(data, campaign.host)}, {end}
                </small>
                {news < now && <small>Values from {ago(news, now)}</small>}
                {share !== null && <small class="tw">{share} % committed</small>}
                <div class="acts">
                  <button
                    class="act"
                    aria-label={`Edit the budget ${name}`}
                    onClick={() => {
                      openWindow({ kind: "budget", name });
                    }}
                  >
                    Edit
                  </button>
                  <a
                    class="act"
                    href="#history/jobs"
                    aria-label={`All the jobs of ${name}`}
                    onClick={() => {
                      Object.assign(filter, { host: "", campaign: name, period: "all" });
                    }}
                  >
                    All its jobs
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p class="none">
          {data.unread.length
            ? "They cannot be read for now."
            : "No budget yet. Without one, the agents cannot send jobs."}
        </p>
      )}
      {connected.length > 0 && (
        <>
          <h2>Compute servers</h2>
          <ul>
            {connected.map((host) => (
              <li key={host.id} data-id={host.id}>
                <div class="t">
                  <b>{host.name}</b>
                  <span>{known < now ? "Was connected" : CONNECTION.ok}</span>
                </div>
                <small>{host.kind}</small>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}
