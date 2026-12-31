import { expect, it } from "vitest";
import { job, state } from "../test/state";
import { firstState, merge, tags } from "./dashboard";

it("keeps the data that the server did not send again", () => {
  const first = state({ jobs: [job()] });
  const last = merge(first, null);
  const second = structuredClone(first);
  for (const source of Object.values(second.sources)) Object.assign(source, { same: true, data: null });
  const next = merge(second, last);
  expect(next.cluster.data).toBe(last.cluster.data);
  expect(tags(next)).toEqual(tags(last));
});

it("shows a source that the server does not know as missing", () => {
  const next = state();
  delete next.sources["cluster"];
  expect(merge(next, null).cluster).toMatchObject({ state: "missing", data: null });
});

it("reads the state written in the page once, and only if it is there", () => {
  document.body.innerHTML = `<script id="state" type="application/json">{"now":1}</script>`;
  expect(firstState()).toEqual({ now: 1 });
  expect(firstState()).toBeNull();
  document.body.innerHTML = `<script id="state" type="application/json"><!--state--></script>`;
  expect(firstState()).toBeNull();
});
