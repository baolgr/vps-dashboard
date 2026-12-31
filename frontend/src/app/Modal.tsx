/** A window above the page. It comes, and goes back before its content disappears; interrupted, it
 * goes back from where it is. The style says from where: see `--from`. */

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { hasKeyboard } from "./keyboard";
import { isStill } from "./still";
import { settle, useFinger } from "./touch";
import { holdsText } from "./unsent";

/** Milliseconds: a little more than the longest way back. */
const LEAVES = 300;

export function Modal<Content>(props: {
  class: string;
  /** The id of its title. */
  title: string;
  content: Content | null;
  /** Once something is typed in it, only its buttons and Escape close it. */
  isForm?: boolean;
  onClose: () => void;
  children: (content: Content) => ComponentChildren;
}) {
  const { content, isForm, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  // What was shown stays drawn while the window goes down.
  const last = useRef(content);
  const [, setClosed] = useState(0);
  const isTyped = useRef(false);
  if (content !== null) {
    if (content !== last.current) isTyped.current = false;
    last.current = content;
  }
  const holds = () => !!isForm && isTyped.current;
  useFinger(dialog, { holds, onClose });
  useEffect(() => holdsText(() => isTyped.current && !!dialog.current?.open), []);

  const isOpen = content !== null;
  useLayoutEffect(() => {
    const box = dialog.current;
    if (!box) return;
    if (isOpen) {
      box.classList.remove("out");
      box.classList.toggle("at-once", isStill());
      box.style.removeProperty("--fall");
      if (!box.open) box.showModal();
      return;
    }
    if (!box.open) return;
    const end = () => {
      box.classList.remove("out");
      box.close();
      last.current = null;
      setClosed((times) => times + 1);
    };
    settle(box);
    // The keyboard leaves with it.
    if (hasKeyboard()) (document.activeElement as HTMLElement).blur();
    if (isStill()) {
      end();
      return;
    }
    box.classList.add("out");
    const timer = setTimeout(end, LEAVES);
    return () => {
      clearTimeout(timer);
    };
  }, [isOpen]);

  /** Beside the window. */
  const press = () => {
    if (!holds()) onClose();
    else if (!isStill()) {
      const bounce = { transform: ["none", "scale(1.015)", "none"] };
      dialog.current?.animate(bounce, { duration: 220, easing: "ease-out" });
    }
  };
  /** What has pressed beside the window; empty when the press has started in it. The keyboard that
   * comes moves the window, and the end of the same press may then be outside. */
  const pointer = useRef("");
  return (
    <dialog
      class={props.class}
      aria-labelledby={props.title}
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onInput={() => {
        isTyped.current = true;
      }}
      onPointerDown={({ target, pointerType }) => {
        pointer.current = target === dialog.current ? pointerType : "";
        if (pointer.current === "mouse") press();
      }}
      onClick={({ target }) => {
        // A finger may also scroll or pull: it has pressed only once it has left.
        const isBeside = target === dialog.current && pointer.current !== "";
        if (isBeside && pointer.current !== "mouse") press();
      }}
    >
      {last.current !== null && props.children(last.current)}
    </dialog>
  );
}
