/** The icon of the tab, and the one a phone keeps on its home screen, by day and by night. */

import phoneDay from "../icons/phone-day.png";
import phoneNight from "../icons/phone-night.png";
import tabDay from "../icons/tab-day.png";
import tabNight from "../icons/tab-night.png";
import { isNight } from "./theme";

/** Browsers do not agree on `media` for an icon, so the page chooses. */
export function setIcons() {
  const [tab, phone] = isNight() ? [tabNight, phoneNight] : [tabDay, phoneDay];
  document.querySelector("link[rel=icon]")?.setAttribute("href", tab);
  document.querySelector("link[rel=apple-touch-icon]")?.setAttribute("href", phone);
}
