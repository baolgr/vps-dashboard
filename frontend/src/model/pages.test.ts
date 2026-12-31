import { expect, it } from "vitest";
import { hashOf, parseRoute, tabOf } from "./pages";

it.each(["#home", "#cluster/4812", "#mistral/c0055/read", "#cluster/a%2Fb%20c"])("reads %s", (hash) => {
  expect(hashOf(parseRoute(hash))).toBe(hash);
});

it.each(["", "#", "#nothing", "#nothing/4812/read"])("shows Home for %j", (hash) => {
  expect(parseRoute(hash)).toEqual({ page: "home", item: null, reading: false });
});

it("accepts an address written by hand", () => {
  expect(parseRoute("#cluster/100%").item).toBe("100%");
});

it.each([
  [null, "alerts"],
  ["jobs", "jobs"],
  ["actions", "actions"],
  ["4812", "alerts"],
])("shows the right part of History for %j", (item, tab) => {
  expect(tabOf(item)).toBe(tab);
});
