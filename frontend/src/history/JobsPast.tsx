/** History: every job, with what it was and what it has used. */

import { Fragment } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { readJobs, store } from "../api/store";
import type { PastJob } from "../api/types";
import { glide } from "../app/glide";
import { hostName } from "../model/cluster";
import { knownAt } from "../model/status";
import {
  ANY,
  campaignsOf,
  filter,
  gpuHours,
  hoursByBudget,
  jobsShown,
  PERIODS,
  type Filter,
} from "../model/jobs";
import { Bars, Choice, Facts, Fold, Group, List } from "../ui/blocks";
import { amount, capital, clock, day, exactly, moment, num, some } from "../ui/format";
import { Breakable, Name } from "../ui/marks";
import { Pick } from "../windows/fields";

const WORDS = {
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  running: "Running",
  pending: "Pending",
};

export function JobsPast({ d }: { d: Dashboard }) {
  const [chosen, setChosen] = useState<Filter>({ ...filter });
  useEffect(() => void readJobs(), [d.cluster.at]);
  const all = store.jobs;
  if (!all?.length) {
    const words = all
      ? "None yet. Each job sent to a compute server will be listed here."
      : store.lost.jobs
        ? "They cannot be read for now."
        : "Reading them";
    return (
      <div>
        <Group name="Jobs" count={all?.length}>
          <p class="none">{words}</p>
        </Group>
      </div>
    );
  }
  const change = (part: Partial<Filter>) => {
    Object.assign(filter, part);
    glide(() => {
      setChosen({ ...filter });
    });
  };
  const nameOf = (id: string) => (d.cluster.data ? hostName(d.cluster.data, id) : id);
  const hosts = [...new Set(all.map(({ host }) => host))].sort();
  const campaigns = campaignsOf(all, chosen.host);
  const jobs = jobsShown(all, chosen, d.now);
  const count = (state: PastJob["state"]) => jobs.filter((job) => job.state === state).length;
  const parts = (["completed", "failed", "cancelled"] as const)
    .map((state) => [count(state), WORDS[state].toLowerCase()] as const)
    .filter(([number]) => number > 0)
    .map(([number, word]) => `${num(number)} ${word}`);
  return (
    <>
      <div>
        <div class="sift">
          <Pick
            label="Server"
            value={chosen.host}
            options={[{ id: ANY, name: "All servers" }, ...hosts.map((id) => ({ id, name: nameOf(id) }))]}
            onChange={(host) => {
              const isThere = campaignsOf(all, host).includes(chosen.campaign);
              change({ host, campaign: isThere ? chosen.campaign : ANY });
            }}
          />
          <Pick
            label="Budget"
            value={chosen.campaign}
            options={[{ id: ANY, name: "All budgets" }, ...campaigns.map((id) => ({ id, name: id }))]}
            onChange={(campaign) => {
              change({ campaign });
            }}
          />
          <Choice
            name="Period"
            options={PERIODS}
            value={chosen.period}
            onChange={(period) => {
              change({ period });
            }}
          />
        </div>
        <section class="grp">
          <h2>
            Jobs <small>{num(jobs.length)}</small>
          </h2>
          {parts.length > 0 && <p class="sum">{parts.join(", ")}</p>}
          <List
            key={Object.values(chosen).join(" ")}
            id={`jobs ${Object.values(chosen).join(" ")}`}
            items={jobs.map((job, i) => ({ job, last: jobs[i - 1] }))}
            first={30}
          >
            {({ job, last }) => {
              const name = day(job.sent, d.now);
              const isNew = !last || day(last.sent, d.now) !== name;
              return (
                <Fragment key={job.id}>
                  {isNew && <h3>{name}</h3>}
                  <Row
                    job={job}
                    now={d.now}
                    isOld={knownAt(d, d.cluster) < d.now}
                    where={nameOf(job.host)}
                  />
                </Fragment>
              );
            }}
          </List>
          {!jobs.length && <p class="none">No job in this period.</p>}
        </section>
      </div>
      {jobs.length > 0 && <Bars name="GPU hours" rows={hoursByBudget(jobs)} text={amount} />}
    </>
  );
}

function Row(props: { job: PastJob; now: number; isOld: boolean; where: string }) {
  const { job, now, where } = props;
  const tone = job.state === "failed" ? "tb" : "no";
  /** Nobody knows whether it still runs. */
  const isPast = props.isOld && (job.state === "running" || job.state === "pending");
  const word = isPast ? `Was ${WORDS[job.state].toLowerCase()}` : WORDS[job.state];
  return (
    <Fold
      id={`job ${job.id}`}
      kind="four bare"
      summary={
        <>
          <span class="n">
            <b>
              <Name text={job.name} />
            </b>
            <small class="sub">{job.campaign}</small>
          </span>
          <span class={`st ${tone}`}>{word}</span>
          <span class="c">{job.ran > 0 && !isPast && exactly(job.ran)}</span>
          <span class="w">
            <span class="k">
              <Breakable text={job.campaign} />
              {", "}
            </span>
            {clock(job.sent)}
            <span class="k">
              {", "}
              <span class={job.state === "failed" ? "tb" : ""}>{word.toLowerCase()}</span>
            </span>
          </span>
        </>
      }
    >
      {() => (
        <Facts
          blocks={[
            [
              ["Sent", moment(job.sent, now)],
              ["Ended", job.ended && moment(job.ended, now)],
              ["Ran", job.ran > 0 && `${exactly(job.ran)} of ${exactly(job.limit)}`],
              ["GPU hours", job.ran > 0 && amount(gpuHours(job))],
              ["Exit code", job.exit_code],
              ["Why", job.note && capital(job.note)],
            ],
            [
              ["Launched on", where],
              ["Budget", <Breakable text={job.campaign} />, "wide"],
              ["GPUs", job.gpus || null],
              ["Attempt", job.attempt],
              ["Job", job.id],
            ],
          ]}
        />
      )}
    </Fold>
  );
}

export const jobsLead = () => {
  const jobs = store.jobs;
  if (!jobs) return "";
  if (!jobs.length) return "No job yet";
  return `${some(jobs.length, "job")}, ${amount(jobs.reduce((sum, job) => sum + gpuHours(job), 0))} GPU-h used`;
};
