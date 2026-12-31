import { beforeEach, expect, it, vi } from "vitest";
import { openTerminal } from "../terminal/wishes";
import { openAgent, type SessionView } from "./agents";

vi.mock("../terminal/wishes", () => ({ openTerminal: vi.fn() }));

const session = (more: Partial<SessionView>) =>
  ({
    id: "0c1d-22", name: "Study", source: "claude", type: "Claude", folder: "/home/me/work",
    process: 0, background: false, state: "waiting", ...more,
  }) as SessionView;
const asked = (more: Partial<SessionView>) => {
  openAgent(session(more))?.();
  return vi.mocked(openTerminal).mock.lastCall?.[0];
};

beforeEach(() => {
  vi.mocked(openTerminal).mockClear();
});

it("opens a session of Claude where it is", () => {
  const known = { do: "start", name: "Study", folder: "/home/me/work", runs: true };
  expect(asked({})).toEqual({ ...known, process: 0, text: "claude --resume 0c1d-22" });
  expect(asked({ background: true })).toMatchObject({ text: "claude attach 0c1d-22" });
  // Open in another window: it is shown if the dashboard has it, never opened twice.
  expect(asked({ process: 41 })).toMatchObject({ process: 41, text: "" });
});

it("never makes a command out of what a collector says", () => {
  expect(asked({ id: "x; touch stolen" })).toMatchObject({ text: "" });
  expect(asked({ source: "codex", type: "Codex", id: "$(id)" })).toMatchObject({
    text: "codex resume",
    account: "research",
  });
  expect(openAgent(session({ source: "another" }))).toBeNull();
});
