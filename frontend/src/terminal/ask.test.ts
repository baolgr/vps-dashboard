import { expect, it } from "vitest";
import type { Inside } from "../api/types";
import {
  linkAround,
  menuOf,
  outputIn,
  situationOf,
  suggest,
  typedAfterPrompt,
  wantsPassword,
  yesOrNo,
} from "./ask";

it("finds a question whose answer is yes or no", () => {
  const keys = (line: string, isLine = true) => yesOrNo(line, isLine).map(({ keys }) => keys);
  expect(keys("Do you want to continue? [Y/n] ")).toEqual(["y\r", "n\r"]);
  expect(keys("Proceed (y/N)? ", false)).toEqual(["y", "n"]);
  expect(keys("continue connecting (yes/no/[fingerprint])? ", false)).toEqual(["yes\r", "no\r"]);
  expect(keys("usage: tool [y/n] file")).toEqual([]);
  expect(keys("$ ls")).toEqual([]);
});

it("finds a menu, the last one of the screen", () => {
  const screen = [
    "1. first, a list in a text",
    "2. second",
    "",
    "│ Do you want to make this edit?      │",
    "│ ❯ 1. Yes                            │",
    "│   2. Yes, and don't ask again       │",
    "│   3. No, tell Claude what to change │",
    "",
    "Esc to cancel",
  ];
  const { answers, question } = menuOf(screen);
  expect(answers.map(({ name }) => name)).toEqual([
    "Yes",
    "Yes, and don't ask again",
    "No, tell Claude what to change",
  ]);
  expect(answers[2]?.keys).toBe("3");
  expect(question).toContain("Do you want to make this edit Yes");
  expect(menuOf(screen.slice(0, 3)).answers).toEqual([]); // nothing points at a choice
});

it("tells a question from the next one, and not from itself", () => {
  const ask = (above: string, isFirst = true) =>
    menuOf([above, "Go on?", `${isFirst ? "❯" : " "} 1. Yes`, `${isFirst ? " " : "❯"} 2. No`]).question;
  const asked = ask("✻ Edit part_1.py (12s · 1.2k tokens)");
  expect(ask("✶ Edit part_1.py (3:45 · 13k tokens)", false)).toBe(asked);
  expect(ask("✻ Edit part_2.py (12s · 1.2k tokens)")).not.toBe(asked);
});

it("knows when a password is asked", () => {
  expect(wantsPassword("[sudo] password for me: ")).toBe(true);
  expect(wantsPassword("[sudo: authenticate] Password: ***")).toBe(true);
  expect(wantsPassword("Enter passphrase for key '/home/me/.ssh/id': ")).toBe(true);
  expect(wantsPassword("the password: is wrong")).toBe(false);
});

it("reads the commands of a session without marks", () => {
  const lines = ["me@vps:~$ ls", "a  b", "(venv) me@vps:~/x$ df -h /", "Use%", "49%", "", "me@vps:~/x$ "];
  expect(lines.map(typedAfterPrompt)).toEqual(["ls", null, "df -h /", null, null, null, ""]);
  expect(outputIn(lines, "df -h /")).toEqual(["Use%", "49%"]);
  expect(outputIn(lines, "ls")).toEqual(["a  b"]);
  expect(outputIn(lines, "pwd")).toBeNull();
});

it("finds an address without the point that ends the sentence", () => {
  const text = "See https://example.com/a_(b), or http://x.y/z.";
  expect(linkAround(text, 10)).toBe("https://example.com/a_(b)");
  expect(linkAround(text, text.length - 3)).toBe("http://x.y/z");
  expect(linkAround(text, 0)).toBeNull();
});

it("suggests what was typed before", () => {
  const past = ["git push", "git status", "uv run pytest", "sudo systemctl status nginx"];
  expect(suggest(past, "git s")).toEqual(["git status"]);
  expect(suggest(past, "status")).toEqual(["git status", "sudo systemctl status nginx"]);
  expect(suggest(past, "git status")).toEqual([]);
  expect(suggest(past, "", 2)).toEqual(["git push", "git status"]);
});

it("chooses the field of the phone after the program in front", () => {
  const field = (inside: Partial<Inside>, isWhole = false, isTmux = false, line = "") =>
    situationOf({
      inside: { program: "", process: 1, folder: "/", free: false, typing: "read", ...inside },
      isWhole,
      isTmux,
      line,
      lines: [line],
    });
  expect(field({ program: "bash", free: true })).toMatchObject({ field: "line", isShell: true });
  expect(field({ program: "bash", free: true }, true, true)).toMatchObject({ field: "line" });
  const asked = field({ program: "bash", free: true, typing: "shown" }, false, false, "Go? [y/N] ");
  expect(asked).toMatchObject({ isShell: false, answers: [{ name: "Yes" }, { name: "No" }] });
  expect(field({ program: "sudo", typing: "hidden" })).toMatchObject({ field: "password" });
  expect(field({ program: "sudo" }, false, false, "Password: **").field).toBe("password");
  expect(field({ program: "claude" }, true).field).toBe("message");
  expect(field({ program: "vim" }, true).field).toBe("keys");
  expect(field({ program: "htop" }, true, true).field).toBe("keys");
  expect(field({ program: "python3" }).field).toBe("line");
  expect(field({ program: "python3" }, true, true).field).toBe("line");
  const apt = field({ program: "apt", typing: "shown" }, false, false, "Continue? [Y/n] ");
  expect(apt).toMatchObject({ field: "line", answers: [{ keys: "y\r" }, { keys: "n\r" }] });
});
