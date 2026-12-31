/** The signs of the keys of the phone, drawn as the ones of its own keyboard. */

import type { Key } from "../api/types";
import { PHONE_KEYS } from "./keys";

const SIGNS = {
  board:
    "M4 6.5h16a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 16V8A1.5 1.5 0 0 1 4 6.5zM6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8.5 14h7",
  direct: "M5 5.5h14v13H5zM9 9.5l2.5 2.5L9 14.5M13 14.5h2.5",
  down: "M6 9.5l6 6 6-6",
  enter: "M19 6v5.5a2 2 0 0 1-2 2H6M9.5 9.5l-4 4 4 4",
  send: "M12 19V5.5M6 11l6-6 6 6",
  saved: "M4 6.5h11M4 12h16M4 17.5h8M19 4v5M16.5 6.5h5",
  photo:
    "M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM12 16a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z",
};

/** What is written on a key of the phone. The letters of the page have no good "enter". */
export const KeyFace = ({ name }: { name: Key }) =>
  name === "enter" || name === "saved" ? <Sign name={name} /> : <>{PHONE_KEYS[name].name}</>;

export const Sign = ({ name }: { name: keyof typeof SIGNS }) => (
  <svg
    viewBox="0 0 24 24"
    width="22"
    height="22"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={SIGNS[name]} />
  </svg>
);
