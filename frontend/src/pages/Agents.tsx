import type { Dashboard } from "../api/dashboard";
import {
  agentsTitle,
  isKnown,
  isOpen,
  openAgent,
  sessions,
  STATES,
  type SessionView,
} from "../model/agents";
import { darkTitle, isDark, knownAt } from "../model/status";
import { Bars, Group, Hero, List } from "../ui/blocks";
import { ago, span } from "../ui/format";
import { Name, Prompt, Swatch } from "../ui/marks";

export function Agents({ d }: { d: Dashboard }) {
  const list = sessions(d);
  const open = list.filter(isOpen);
  const dark = isDark(d, "agents");
  const old = darkTitle(d, "agents");
  const counts = STATES.slice(1, 4)
    .map(({ state, word }) => {
      const count = list.filter((session) => session.state === state).length;
      return count ? `${count} ${word.toLowerCase()}` : "";
    })
    .filter(Boolean);
  const none = isKnown(d) ? "No session is open" : "";
  const lead = counts.join(", ") || (open.length ? "" : none);
  const types = [...new Set(list.map(({ type }) => type))];
  return (
    <>
      <Hero d={d} focus="agents" title={dark ? old.long : agentsTitle(d).long}>
        <p class="lead">{dark ? old.lead : lead}</p>
      </Hero>
      <div class="pg two">
        <div>
          {STATES.map(({ state, title, swatch }) => {
            const group = list.filter((session) => session.state === state);
            if (!group.length) return null;
            return (
              <Group key={state} name={title} count={group.length}>
                <List id={`agents ${state}`} items={group} first={12}>
                  {(session) => (
                    <Row
                      key={`${session.type} ${session.id}`}
                      session={session}
                      swatch={swatch}
                      now={d.now}
                      known={knownAt(d, typeOf(d, session.type))}
                    />
                  )}
                </List>
              </Group>
            );
          })}
          {!list.length && (
            <Group name="Sessions" count={none ? 0 : undefined}>
              <p class="none">{none || "What is open is not known"}.</p>
            </Group>
          )}
        </div>
        <Bars
          name="Types"
          rows={types.map((type) => ({
            name: type,
            value: open.filter((session) => session.type === type).length,
          }))}
        />
      </div>
    </>
  );
}

function wordsOf({ state, was, since }: SessionView, now: number, known: number): string {
  if (state === "lost") return was === "waiting" ? "needed you" : `was ${was}`;
  if (since === null) return "";
  // The date of these two is the one of the last activity.
  if (state === "open" || state === "closed") return `active ${ago(since, now)}`;
  return `for ${span(Math.max(0, known - since))}`;
}

const typeOf = (d: Dashboard, type: string) =>
  Object.values(d.agents).find(({ data }) => data?.type === type);

function Row(props: { session: SessionView; swatch: string; now: number; known: number }) {
  const { name, type } = props.session;
  const words = wordsOf(props.session, props.now, props.known);
  const open = openAgent(props.session);
  return (
    <div class="it who">
      <div class="r">
        <span class="n">
          <Swatch kind={props.swatch} />
          <b>
            <Name text={name} />
          </b>
          {type !== name && <small class="sub">{type}</small>}
        </span>
        <span class="w">
          {type !== name && (
            <span class="k">
              {type}
              {words && ", "}
            </span>
          )}
          {words}
        </span>
        {open && (
          <button
            class="reach"
            aria-label={`Open ${name} in a terminal`}
            title="Open in a terminal"
            onClick={open}
          >
            <Prompt />
          </button>
        )}
      </div>
    </div>
  );
}
