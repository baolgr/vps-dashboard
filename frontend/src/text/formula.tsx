/** The usual part of LaTeX, as MathML that every browser draws. Loaded only when a text has a
 * formula. What is not known gives `null`: the page then shows the source. */

import type { ComponentChildren } from "preact";

const SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", zeta: "ζ",
  eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π",
  rho: "ρ", sigma: "σ", tau: "τ", phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ",
  Psi: "Ψ", Omega: "Ω", ell: "ℓ", infty: "∞", partial: "∂", nabla: "∇", emptyset: "∅",
}; // prettier-ignore

const OPERATORS: Record<string, string> = {
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼",
  propto: "∝", ll: "≪", gg: "≫", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪",
  cap: "∩", setminus: "∖", times: "×", cdot: "⋅", pm: "±", mp: "∓", otimes: "⊗", oplus: "⊕",
  to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", implies: "⇒", iff: "⇔", mapsto: "↦",
  forall: "∀", exists: "∃", neg: "¬", land: "∧", lor: "∨", mid: "∣", parallel: "∥", top: "⊤",
  sum: "∑", prod: "∏", int: "∫", dots: "…", ldots: "…", cdots: "⋯", colon: ":", circ: "∘",
  langle: "⟨", rangle: "⟩", lVert: "‖", rVert: "‖", "|": "‖", "{": "{", "}": "}", star: "⋆",
}; // prettier-ignore

const FUNCTIONS = new Set(
  "log ln exp sin cos tan max min sup inf lim det dim ker arg Pr argmax argmin tr rank".split(" "),
);
const SPACES: Record<string, string> = { ",": "0.17em", ";": "0.28em", quad: "1em", qquad: "2em" };
const NOTHING = new Set(["left", "right", "big", "Big", "bigl", "bigr", "displaystyle", "!"]);
const ACCENTS: Record<string, string> = { hat: "^", bar: "¯", tilde: "~", vec: "→", dot: "˙" };
const LETTERS: Record<string, "double-struck" | "script" | "bold"> = {
  mathbb: "double-struck",
  mathcal: "script",
  mathbf: "bold",
};
/** Where the capital letters of a style start, and the letters that have another place. */
const STYLES = {
  "double-struck": { start: 0x1d538, others: { C: "ℂ", H: "ℍ", N: "ℕ", P: "ℙ", Q: "ℚ", R: "ℝ", Z: "ℤ" } },
  script: { start: 0x1d49c, others: { B: "ℬ", E: "ℰ", F: "ℱ", H: "ℋ", I: "ℐ", L: "ℒ", M: "ℳ", R: "ℛ" } },
  bold: { start: 0x1d400, others: {} },
}; // prettier-ignore

function styled(text: string, style: keyof typeof STYLES): string {
  const { start, others } = STYLES[style];
  return text.replace(/[A-Z]/g, (letter) => {
    const other = (others as Record<string, string>)[letter];
    return other ?? String.fromCodePoint(start + letter.charCodeAt(0) - 65);
  });
}

class Unknown extends Error {}

const LIMITS = new Set(["∑", "∏"]);

class Parser {
  private readonly tokens: string[];

  constructor(source: string) {
    this.tokens = source.match(/\\[a-zA-Z]+|\\.|\d+(?:\.\d+)?|\S/g) ?? [];
  }

  all(): ComponentChildren[] {
    const nodes = this.until();
    if (this.tokens.length) throw new Unknown();
    return nodes;
  }

  private until(end?: string): ComponentChildren[] {
    const nodes: ComponentChildren[] = [];
    while (this.tokens.length && this.tokens[0] !== end) {
      if (this.tokens[0] === "}") throw new Unknown();
      nodes.push(this.withIndices());
    }
    if (end !== undefined && this.tokens.shift() !== end) throw new Unknown();
    return nodes;
  }

  private withIndices(): ComponentChildren {
    const isLimit = LIMITS.has(OPERATORS[(this.tokens[0] ?? "").slice(1)] ?? "");
    const base = this.atom();
    let under: ComponentChildren = null;
    let over: ComponentChildren = null;
    for (;;) {
      const sign = this.tokens[0];
      if (sign === "_") under = this.index();
      else if (sign === "^") over = this.index();
      else if (sign === "'") {
        this.tokens.shift();
        over = <mo>′</mo>;
      } else break;
    }
    if (under && over) {
      const parts = [base, under, over];
      return isLimit ? <munderover>{parts}</munderover> : <msubsup>{parts}</msubsup>;
    }
    if (under) return isLimit ? <munder>{[base, under]}</munder> : <msub>{[base, under]}</msub>;
    return over ? <msup>{[base, over]}</msup> : base;
  }

  private index(): ComponentChildren {
    this.tokens.shift();
    return this.atom();
  }

  private atom(): ComponentChildren {
    const token = this.tokens.shift();
    if (token === undefined) throw new Unknown();
    if (token === "{") return <mrow>{this.until("}")}</mrow>;
    if (token.startsWith("\\")) return this.command(token.slice(1));
    if (/^\d/.test(token)) return <mn>{token}</mn>;
    if (/^\p{L}$/u.test(token)) return <mi>{token}</mi>;
    if (token === "&" || token === "#" || token === "_" || token === "^") throw new Unknown();
    return <mo>{token === "-" ? "−" : token === "*" ? "∗" : token}</mo>;
  }

  /** The letters between braces, as they are. */
  private letters(): string {
    if (this.tokens.shift() !== "{") throw new Unknown();
    const end = this.tokens.indexOf("}");
    if (end < 0) throw new Unknown();
    const letters = this.tokens.splice(0, end + 1).slice(0, -1);
    if (letters.some((letter) => /[\\{_^]/.test(letter))) throw new Unknown();
    return letters.join("");
  }

  private command(name: string): ComponentChildren {
    const symbol = SYMBOLS[name];
    if (symbol) return <mi>{symbol}</mi>;
    const operator = OPERATORS[name];
    if (operator) return <mo>{operator}</mo>;
    if (FUNCTIONS.has(name)) return <mi>{name}</mi>;
    if (NOTHING.has(name)) return null;
    const space = SPACES[name];
    if (space) return <mspace width={space} />;
    if (/^[dt]?frac$/.test(name)) return <mfrac>{[this.atom(), this.atom()]}</mfrac>;
    if (name === "sqrt") return <msqrt>{this.atom()}</msqrt>;
    if (name === "mathrm" || name === "operatorname") {
      return <mi mathvariant="normal">{this.letters()}</mi>;
    }
    const style = LETTERS[name];
    if (style) return <mi>{styled(this.letters(), style)}</mi>;
    const accent = ACCENTS[name];
    if (accent) return <mover accent>{[this.atom(), <mo key="a">{accent}</mo>]}</mover>;
    throw new Unknown();
  }
}

export function drawFormula(source: string, block: boolean): ComponentChildren {
  if (source.length > 2000) return null; // nobody writes it, and it could be too deep to be drawn
  try {
    const nodes = new Parser(source).all();
    return <math display={block ? "block" : "inline"}>{nodes}</math>;
  } catch (error) {
    if (error instanceof Unknown) return null;
    throw error;
  }
}
