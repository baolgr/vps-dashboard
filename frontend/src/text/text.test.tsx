import { cleanup, render, waitFor } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import { drawFormula } from "./formula";
import { LogLine, linesGone } from "./log";
import { parsePatch } from "./patch";
import { parseProse, SectionView } from "./prose";

afterEach(cleanup);

const htmlOf = (source: string) =>
  render(
    <>
      {parseProse(source).map((section, i) => (
        <SectionView key={i} section={section} />
      ))}
    </>,
  ).container.innerHTML;

it("knows which lines have left the start of a log that grows", () => {
  const log = ["", "a", "", "b", "50 %"];
  expect(linesGone(log, ["", "a", "", "b", "100 %", "c"])).toBe(0);
  expect(linesGone(log, ["", "b", "100 %", "c", "d"])).toBe(2);
  expect(linesGone(log, ["x", "y"])).toBe(5);
  expect(linesGone([], ["a"])).toBe(0);
});

describe("a patch", () => {
  const PATCH = `diff --git a/src/a.py b/src/a.py
index 1..2 100644
--- a/src/a.py
+++ b/src/a.py
@@ -1,2 +1,2 @@
 same
-old
--- a comment of the file
+new
+++ counter
diff --git a/b.png b/b.png
deleted file mode 100644
index 3..0
Binary files a/b.png and /dev/null differ
`;

  it("is cut by file, and counts its lines", () => {
    const [first, second] = parsePatch(PATCH);
    expect(first).toMatchObject({ name: "src/a.py", added: 2, removed: 2 });
    expect(first?.lines).toHaveLength(6);
    expect(second).toMatchObject({ name: "b.png (deleted)", added: 0, removed: 0 });
    expect(second?.lines).toEqual(["Binary files a/b.png and /dev/null differ"]);
  });

  it("can be empty", () => {
    expect(parsePatch("")).toEqual([]);
  });
});

describe("a text", () => {
  it("has a section for each title", () => {
    const sections = parseProse("Before\n\n# One\ntext\nof two lines\n\n## Two\n- a\n  b\n- c\n");
    expect(sections.map(({ title }) => title)).toEqual(["", "One", "Two"]);
    expect(sections[1]?.blocks).toEqual([{ kind: "text", text: "text of two lines" }]);
    expect(sections[2]?.blocks).toEqual([{ kind: "list", ordered: false, from: 0, items: ["a b", "c"] }]);
  });

  it("never becomes a part of the page", () => {
    const html = htmlOf(`<img src=x onerror=alert(1)> [link](javascript:alert(1)) **<b>**`);
    expect(html).not.toMatch(/<img|<a /);
    expect(html).toContain("&lt;img src=x");
  });

  it("does not take a price for a formula", () => {
    expect(htmlOf("It costs $5 and then $6, or $7/$8.")).toContain("$5 and then $6, or $7/$8.");
  });

  it.each(["```\nnot closed", "$$\nnot closed", "|a|", "# ", "* ", "\\$x\\$", "**", "$$ $$"])(
    "accepts %j",
    (source) => {
      expect(() => htmlOf(source)).not.toThrow();
    },
  );

  it("draws its formulas when their module is there", async () => {
    const { container } = render(
      <SectionView section={{ title: "", blocks: [{ kind: "text", text: "so $x^2 \\ge 0$." }] }} />,
    );
    await waitFor(() => {
      expect(container.querySelector("math msup")).not.toBeNull();
    });
    expect(container.textContent).toBe("so x2≥0.");
  });
});

describe("a formula", () => {
  const drawn = (source: string) => {
    const nodes = drawFormula(source, false);
    return nodes === null ? null : render(<>{nodes}</>).container.innerHTML;
  };

  it("draws fractions, indices and sums", () => {
    expect(drawn("\\frac{\\Phi^2}{4}")).toContain("<mfrac><mrow><msup><mi>Φ</mi><mn>2</mn></msup>");
    expect(drawn("\\sum_{i=1}^{n} x_i")).toMatch(/<munderover>.*<msub>/);
    expect(drawn("\\mathbb{R}")).toContain("ℝ");
  });

  it.each(["\\unknown{x}", "\\frac{1}", "x_", "{", "}", "\\begin{pmatrix}a&b\\end{pmatrix}"])(
    "leaves %s as it is written",
    (source) => {
      expect(drawn(source)).toBeNull();
    },
  );
});

it.each([
  ["torch.OutOfMemoryError: CUDA out of memory", true],
  ["Traceback (most recent call last):", true],
  ["slurmstepd: error: Detected 1 oom_kill event", true],
  ["step 1200  loss 1.03  error rate 0.2", false],
])("marks the line of a failure: %s", (line, isFailure) => {
  const { container } = render(<LogLine line={line} />);
  expect(container.querySelector(".e") !== null).toBe(isFailure);
});

it("ends whatever the characters of a line", () => {
  const separator = String.fromCharCode(0x2028);
  expect(parseProse(`# One${separator}two\n\ntext`)[0]?.title).toBe(`One${separator}two`);
  expect(parseProse("## \n#\n```")).toBeTruthy();
});

it("cuts a huge list in parts that are drawn one after the other", () => {
  const sections = parseProse(Array.from({ length: 450 }, (_, i) => `${i + 1}. item`).join("\n"));
  expect(sections.map(({ blocks }) => blocks[0]?.kind === "list" && blocks[0].from)).toEqual([0, 200, 400]);
});

it("reads a very long text fast", () => {
  const start = performance.now();
  parseProse("a line\n\n".repeat(60_000));
  expect(performance.now() - start).toBeLessThan(1000);
});
