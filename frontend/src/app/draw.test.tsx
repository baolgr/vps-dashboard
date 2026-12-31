import { options, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { expect, it } from "vitest";
import { drawNow, inTurn } from "./draw";

it.each([
  ["by the page", 0],
  ["by itself", 1],
])("keeps alive a part whose effect draws the page, drawn again %s", async (_, presses) => {
  const root = document.createElement("div");
  function Field() {
    const [times, setTimes] = useState(0);
    useEffect(draw, []);
    return (
      <button
        onClick={() => {
          setTimes(times + 1);
        }}
      >
        {times}
      </button>
    );
  }
  const Window = () => <Field />;
  function draw() {
    inTurn(() => {
      render(<Window />, root);
    });
  }
  const press = async () => {
    root.querySelector("button")?.click();
    await new Promise((resolve) => setTimeout(resolve));
  };
  draw();
  // The effect has not run: it does in the middle of the next drawing.
  if (presses) await press();
  else draw();
  await press();
  expect(root.innerHTML).toBe(`<button>${presses + 1}</button>`);
});

it("lets one drawing end before the next one", () => {
  const seen: string[] = [];
  const say = (text: string, then?: () => void) => () => {
    seen.push(`${text} begins`);
    then?.();
    seen.push(`${text} ends`);
  };
  const second = say("second");
  inTurn(
    say("first", () => {
      inTurn(second);
    }),
  );
  expect(seen).toEqual(["first begins", "first ends", "second begins", "second ends"]);
});

it("goes on after one that fails", () => {
  const seen: string[] = [];
  const fail = () => {
    inTurn(() => seen.push("the one that waited"));
    throw new Error("a defect");
  };
  expect(() => {
    inTurn(fail);
  }).toThrow("a defect");
  inTurn(() => seen.push("the next one"));
  expect(seen).toEqual(["the one that waited", "the next one"]);
});

it("draws at once also what was already waiting, and leaves things as they were", () => {
  const root = document.createElement("div");
  function Row() {
    const [[a, b], set] = useState<[number, number]>([0, 0]);
    const change = () => {
      set(([a, b]) => [a + 1, b]); // it waits for the end of the press
      drawNow(() => {
        set(([a, b]) => [a, b + 1]);
      });
      expect(root.textContent).toBe("1, 1");
    };
    return <button onClick={change}>{`${a}, ${b}`}</button>;
  }
  render(<Row />, root);
  const before = Reflect.get(options, "debounceRendering") as unknown;
  root.querySelector("button")?.click();
  expect(Reflect.get(options, "debounceRendering")).toBe(before);
  expect.assertions(2);
});

it("draws at once what a press changes, whoever asks for it", () => {
  const root = document.createElement("div");
  function Row() {
    const [text, setText] = useState("closed");
    const open = () => {
      drawNow(() => {
        setText("open");
      });
      expect(root.textContent).toBe("open");
    };
    return <button onClick={open}>{text}</button>;
  }
  render(<Row />, root);
  root.querySelector("button")?.click();
  expect.assertions(1);
});
