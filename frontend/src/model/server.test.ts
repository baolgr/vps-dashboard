import { expect, it } from "vitest";
import { alert } from "../test/state";
import { serverTitle, toneOf } from "./server";

it("gives a value the colour of its alert", () => {
  const alerts = [
    alert({ id: "server:memory", level: "problem" }),
    alert({ id: "server:backup:unknown", level: "action" }),
    alert({ id: "server:unit:backup.service", level: "problem" }),
  ];
  expect(toneOf(alerts, "memory")).toBe("tb");
  expect(toneOf(alerts, "backup")).toBe("tw");
  expect(toneOf(alerts, "storage")).toBe("");
  // One value may have several: the worst one is told.
  expect(toneOf(alerts, "backup", "memory")).toBe("tb");
});

it("says in a few words the only thing to fix", () => {
  const only = alert({ id: "server:memory", domain: "server", title: "Memory is almost full" });
  expect(serverTitle([only]).short).toBe("Memory almost full");
  expect(serverTitle([only, { ...only, id: "server:storage" }]).short).toBe("2 to fix");
});
