import { Fragment } from "preact";
import { store } from "../api/store";
import type { Action } from "../api/types";
import { pageName } from "../model/pages";
import { List } from "../ui/blocks";
import { clock, day } from "../ui/format";
import { Breakable } from "../ui/marks";

/** What was asked from the page, and what came of it. */
export function Actions({ actions, now }: { actions: Action[] | undefined; now: number }) {
  const rows = [...(actions ?? [])].sort((a, b) => b.at - a.at);
  return (
    <div>
      <section class="grp">
        <h2>Last 30 days</h2>
        {actions && !rows.length && <p class="none">No command yet.</p>}
        {!actions && store.lost.history && <p class="none">They cannot be read for now.</p>}
        <ul class="als told">
          <List id="actions" items={rows.map((item, i) => ({ item, last: rows[i - 1] }))} first={30}>
            {({ item, last }) => {
              const name = day(item.at, now);
              const isNew = !last || day(last.at, now) !== name;
              return (
                <Fragment key={`${item.at} ${item.title}`}>
                  {isNew && (
                    <li class="day">
                      <h3>{name}</h3>
                    </li>
                  )}
                  <li>
                    <a class="wr" href={`#${item.link}`}>
                      <Breakable text={item.title} />
                      {item.error && <small class="tb">{item.error}</small>}
                    </a>
                    <span>
                      {pageName(item.domain)}, {clock(item.at)}
                    </span>
                  </li>
                </Fragment>
              );
            }}
          </List>
        </ul>
      </section>
    </div>
  );
}
