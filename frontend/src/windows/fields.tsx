/** The fields of the forms: a name above, what is written below. */

import type { ComponentChildren } from "preact";

export const Field = (props: {
  name: string;
  hint?: ComponentChildren;
  error?: string | undefined;
  wide?: boolean;
  /** A mistake is said once the field is left, not while it is written. */
  onLeave?: () => void;
  children: ComponentChildren;
}) => (
  <div class={props.wide ? "field wide" : "field"} onFocusOut={props.onLeave}>
    <label>
      <span>{props.name}</span>
      {props.children}
    </label>
    {(props.error ?? props.hint) && (
      <small class={props.error ? "tb" : ""} role={props.error ? "alert" : undefined}>
        {props.error ?? props.hint}
      </small>
    )}
  </div>
);

export const Text = (props: {
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "date";
  /** The keyboard of a phone. */
  keys?: "text" | "decimal" | "numeric";
  unit?: string;
  /** When nothing is written beside it. */
  label?: string;
  placeholder?: string;
  isFixed?: boolean;
  isCode?: boolean;
}) => (
  <span class={`box ${props.isCode ? "code" : ""}`}>
    <input
      {...(props.type === "date"
        ? { type: "date" as const }
        : { type: "text" as const, inputMode: props.keys ?? "text" })}
      value={props.value}
      aria-label={props.label}
      placeholder={props.placeholder}
      disabled={props.isFixed}
      autoComplete="off"
      autoCapitalize="off"
      autoCorrect="off"
      spellcheck={false}
      onInput={(event) => {
        props.onChange(event.currentTarget.value);
      }}
    />
    {props.unit && <i>{props.unit}</i>}
  </span>
);

export const Lines = (props: {
  value: string;
  onChange: (value: string) => void;
  rows: number;
  isCode?: boolean;
  placeholder?: string;
}) => (
  <span class={`box ${props.isCode ? "code" : ""}`}>
    <textarea
      rows={props.rows}
      value={props.value}
      placeholder={props.placeholder}
      autoCapitalize={props.isCode ? "off" : "sentences"}
      spellcheck={!props.isCode}
      onInput={(event) => {
        props.onChange(event.currentTarget.value);
      }}
    />
  </span>
);

export const Pick = (props: {
  /** When nothing is written beside it. */
  label?: string;
  value: string;
  options: { id: string; name: string }[];
  onChange: (id: string) => void;
}) => (
  <span class={props.label ? "pick" : "box pick"}>
    <select
      aria-label={props.label}
      value={props.value}
      onChange={(event) => {
        props.onChange(event.currentTarget.value);
      }}
    >
      {props.options.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  </span>
);
