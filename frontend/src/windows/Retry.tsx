/** Sends a failed job again, as it was, with the time that it needs. */

import { useState } from "preact/hooks";
import { run } from "../api/control";
import type { Dashboard } from "../api/dashboard";
import type { Job } from "../api/types";
import { Choice } from "../ui/blocks";
import { amount, exactly } from "../ui/format";
import { Breakable } from "../ui/marks";
import { Sender, Title } from "./Window";

const LONGER = [1, 1.5, 2];

export function Retry({ d, job }: { d: Dashboard; job: Job }) {
  const wasShort = job.note === "out of time";
  const [factor, setFactor] = useState(wasShort ? "1.5" : "1");
  const minutes = Math.ceil((job.limit * Number(factor)) / 60);
  const budget = d.cluster.data?.campaigns.find(({ name }) => name === job.campaign);
  const hours = (minutes / 60) * job.gpus;
  const free = budget ? budget.budget - budget.used - budget.reserved : null;
  const isTooMuch = free !== null && hours > free;
  return (
    <Sender
      button="Run it again"
      isBlocked={isTooMuch}
      send={() => run("job.retry", { campaign: job.campaign, job: job.id, minutes })}
      done={`${job.name} sent again`}
      mark={[job.id, "sent again"]}
    >
      <Title>
        Run <Breakable text={job.name} /> again?
      </Title>
      <p>The same code with the same settings, attempt {job.attempt + 1}.</p>
      <div class="field">
        <span>Time limit{wasShort && `, ${exactly(job.limit)} was not enough`}</span>
        <Choice
          name="Time limit"
          options={LONGER.map((value) => ({
            id: String(value),
            name: exactly(Math.ceil((job.limit * value) / 60) * 60),
          }))}
          value={factor}
          onChange={setFactor}
        />
      </div>
      {free !== null && (
        <p class={isTooMuch ? "tw" : ""}>
          {isTooMuch
            ? `It needs ${amount(hours)} GPU-h and ${job.campaign} has ${amount(Math.max(0, free))} left.`
            : `It takes at most ${amount(hours)} of the ${amount(free)} GPU-h left in ${job.campaign}.`}
        </p>
      )}
    </Sender>
  );
}
