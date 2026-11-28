import type { DisplayElements } from "@busy-app/busy-lib";
// IDs belong to the final slots, not the intermediate drawing elements.
type Unslotted<T> = T extends unknown ? Omit<T, "id"> : never;
type Element = Unslotted<DisplayElements["elements"][number]>;
import { ALL_UP, ISSUES, CHECKING, incidentCard, type Current } from "./status.ts";

import type { Provider } from "./providers.ts";
type DisplayProvider = Pick<Provider, "id" | "name" | "unit">;
import motion from "./name_motion.json" with { type: "json" };

const WHITE = "#D6DEE4FF";
const BLUE = "#409CFFFF";

function text(value: string, x: number, y: number, color = WHITE, font: "tiny" | "small" | "normal" | "bold" = "tiny"): Extract<Element, { type: "text" }> {
  return { type: "text", text: value, font, color, x, y };
}
function rect(x: number, y: number, width: number, height: number, color: string): Element {
  return { type: "rectangle", x, y, width, height, fill: "solid", fill_colors: [color], border_width: 0 };
}

const STATUS_COLORS = ["#20B86A", "#FFB000", "#FF4040"];

// Summary text starts 2 px after the 16×16 logo at x=2, the design guidelines' minimum.
const SUMMARY_X = 20;
// The page ends 1 px before the debug refresh marker at (68, 1).
const PAGE_RIGHT = 66;
const MARKER_X = 68;
const MARKER_Y = 1;
// Firmware `small` font (busy_regular_5px) advances for printable ASCII, from code 32 (space) to 126 (~).
// Names are sanitized to printable ASCII before they reach the screens.
const SMALL_ADVANCES = "22464552334423234344444444234444555555555245465555554546444333445444443442342644443434464444245";
// Smallest gap between the name and the page.
const PAGE_GAP = 3;
// Old data dims everything on the front except the page, to this brightness in percent.
export const STALE_DIM = 50;

export function smallWidth(value: string): number {
  let width = 0;
  for (let i = 0; i < value.length; i++) width += Number(SMALL_ADVANCES[value.charCodeAt(i) - 32] ?? 6);
  return width;
}

/** Lit width of a `small` line: every glyph is lit from its first column and ends in a 1 px gap. */
function smallInk(value: string): number {
  return value ? smallWidth(value) - 1 : 0;
}

/** Left edge that centres `width` lit pixels in the detail area left of the panel. */
function detailLeft(width: number): number {
  return Math.round((PANEL_X - width) / 2);
}

/** A `small` line centred by its lit pixels in the detail area. */
function detailLine(value: string, y: number, color: string): Element {
  return text(value, detailLeft(smallInk(value)), y, color, "small");
}

/** Cuts a name to `room` pixels in the `small` font, ending in "." when it is shortened. */
export function fitSmall(value: string, room: number): string {
  if (smallWidth(value) <= room) return value;
  let cut = value;
  while (cut.length > 1 && smallWidth(cut.trimEnd() + ".") > room) cut = cut.slice(0, -1);
  return cut.trimEnd() + ".";
}

/** Short summary counts: issues cap at 99+, other units shorten to 12k or 1.2M. */
function compactCount(count: number, unit: string | undefined): string {
  if (!unit) return count > 99 ? "99+" : String(count);
  if (count < 10_000) return String(count);
  return count < 1_000_000 ? Math.round(count / 1000) + "k" : (count / 1_000_000).toFixed(1) + "M";
}

/** Summary line 2: "3 major", "1 minor", "Maintenance", or a unit count such as "1234 IPs". */
function issueDescription(provider: DisplayProvider, current: Current): string {
  const count = current.incidents;
  if (provider.unit) return `${compactCount(count, provider.unit)} ${provider.unit}${count === 1 ? "" : "s"}`;
  if (current.maintenance) return "Maintenance";
  const severity = current.level === 2 ? "major" : "minor";
  return count ? `${compactCount(count, undefined)} ${severity}` : `${severity === "major" ? "Major" : "Minor"} issue`;
}

/**
 * Old data: text keeps its colour at STALE_DIM brightness (on the black LED background this
 * equals opacity, and needs no alpha support for text); images, animations, and the scrollbar use opacity.
 */
function dimmed(el: Element): Element {
  if (el.type === "text") {
    const color = el.color ?? WHITE;
    let out = "#";
    for (let i = 1; i < 7; i += 2) out += Math.round(parseInt(color.slice(i, i + 2), 16) * STALE_DIM / 100).toString(16).padStart(2, "0");
    return { ...el, color: (out + "FF").toUpperCase() };
  }
  if (el.type === "image" || el.type === "animation" || el.type === "xpmbitmap") return { ...el, opacity: STALE_DIM };
  return el;
}
// Card scrollbar, drawn like the firmware menu scrollbar (gui/modules/private/menu_base.c):
// 1 px wide, a white thumb, and a track of white at 20% opacity.
const BAR_COLORS = "g c #333333\nw c #FFFFFF";
// Column x=1, rows 1..14, keeps the 1 px edge margin.
const BAR_X = 1;
const BAR_TOP = 1;
const TRACK_ROWS = 14;
// The firmware's minimum thumb length.
const THUMB_MIN = 3;
// Detail provider panel: 18 px wide at the right edge, the 16 px logo with 1 px on each side.
const PANEL_X = 54;
const PANEL_WIDTH = 18;
// Detail content centres by its visible pixels in the 54 px left of the panel (x 0–53).
// Names keep clear of the scrollbar at x=1 and of the debug refresh marker at x=50.
const DETAIL_ROOM = 44;
const DETAIL_MARKER_X = 50;
// Status icons are 7×7; 3 blank columns separate the icon's lit pixels from its label.
const ICON_SIZE = 7;
const ICON_GAP = 3;
// The alert icon lights only its middle 3 columns, from x+2; the others light all 7.
const ALERT_INK_LEFT = 2;
const ALERT_INK_WIDTH = 3;

/** Which card is shown out of how many, and whether the user is browsing manually. */
export interface CardPosition { index: number; count: number; browsing: boolean }

/**
 * Scrollbar from row BAR_TOP down. Like the firmware menu, the thumb is
 * max(track / count, 3) rows and sits at round((track - thumb) * index / (count - 1)),
 * so the first card is at the top and the last at the bottom.
 * The track shows only while browsing, the way menus show their scrollbar while scrolling.
 */
function scrollbar(position: CardPosition): Element {
  const { index, count, browsing } = position;
  const thumb = Math.max(Math.floor(TRACK_ROWS / count), THUMB_MIN);
  const span = count - 1;
  const top = Math.floor(((TRACK_ROWS - thumb) * index + Math.floor(span / 2)) / span);
  let data = `! XPM2\n1 ${TRACK_ROWS} 3 1\n. c None\n${BAR_COLORS}`;
  for (let i = 0; i < TRACK_ROWS; i++) data += "\n" + (i >= top && i < top + thumb ? "w" : browsing ? "g" : ".");
  return { type: "xpmbitmap", x: BAR_X, y: BAR_TOP, data };
}

function image(name: string, x: number, y: number): Element {
  return { type: "image", path: "images/" + name + ".png", x, y };
}

function statusIcon(label: string, color: string, x: number, y: number, scale: number): Element {
  const shape = label === ALL_UP ? "check" : label === ISSUES ? "alert" : label === "OFF" ? "error" : "unknown";
  return image(shape + "-" + color.slice(1) + "-" + scale, x, y);
}

/** Frames and font data stay outside the JS heap; fitting labels play only once. */
function providerName(provider: DisplayProvider, side: number, x: number, y: number): Element {
  return { type: "animation", path: `animations/${provider.id}-${side}.anim`, x, y, loop: !!((motion as Record<string, number>)[provider.id] & side) };
}

/** Rear history corner label; firmware status icons cover the rear from x≈149. Yields to the debug refresh square. */
function oldBadge(show: boolean): Element {
  const badge = text(show ? "OLD" : "", 146, 7, WHITE, "small");
  badge.align = "top_right";
  return badge;
}

const EMPTY: readonly Element[] = [
  text("", 0, 0),
  rect(0, 0, 1, 1, "#00000000"),
  { type: "xpmbitmap", x: 0, y: 0, data: "! XPM2\n1 1 1 1\n. c None\n." },
  { type: "image", path: "images/uptime.png", x: 0, y: 0, opacity: 0 } as Element,
  { type: "animation", path: "animations/blank.anim", x: 0, y: 0, loop: false },
];

const TYPE_GROUP: Record<string, number> = {
  text: 0,
  rectangle: 1,
  xpmbitmap: 2,
  image: 3,
  animation: 4,
};

// Slots per type, in TYPE_GROUP order. Front: card name, duration, DEMO; the panel and the debug
// marker; the scrollbar; the logo and a status icon or dot; the provider name. The rear has no bitmap.
const FRONT_COUNTS = [3, 2, 1, 2, 1];
const BACK_COUNTS = [4, 1, 0, 2, 1];
const FRONT_SLOTS = FRONT_COUNTS[0] + FRONT_COUNTS[1] + FRONT_COUNTS[2] + FRONT_COUNTS[3] + FRONT_COUNTS[4];
export const SLOT_COUNT = FRONT_SLOTS + BACK_COUNTS[0] + BACK_COUNTS[1] + BACK_COUNTS[2] + BACK_COUNTS[3] + BACK_COUNTS[4];

export function screenElements(provider: DisplayProvider | undefined, current: Current | null, details: boolean, label: string, now: number, demo = false, cardIndex = 0, browsing = false, total = 1, showName = false, refreshing = false, page = "", debug = false, stale = false): DisplayElements["elements"] {
  const hasIssues = label === ISSUES;
  // No saved status yet (CHECKING) or providers disabled (OFF).
  const pending = label !== ALL_UP && !hasIssues;
  const count = current?.incidents ?? 0;
  const unitText = (value: string) => `${value} ${provider?.unit ?? "issue"}${count === 1 ? "" : "s"}`;
  const countText = unitText(String(count));
  const color = pending ? "#D6DEE4" : STATUS_COLORS[current!.level];
  const iconColor = label === "OFF" ? "#98A4AD" : color;
  const secondary = "#98A4ADFF";
  const hhmm = current ? new Date(current.checkedAt).toISOString().slice(11, 16) : "";
  const oldText = `OLD ${hhmm} UTC`;
  const marker = refreshing && debug;
  const front: Element[] = [];
  const back: Element[] = [];

  if (!details) {
    const title = "UPTIME" + (hasIssues && page !== "1/1" ? "  " + page : "");
    const logo = hasIssues ? provider!.id : label === ALL_UP ? "uptime" : null;
    const summaryText = hasIssues ? provider!.name : label === CHECKING ? "CHECKING..." : label;
    front.push(image(logo ?? "uptime", 2, 0));
    if (hasIssues) {
      // Line 1: the provider name in the status colour. Line 2: what is wrong, such as "3 major".
      const name = provider!.name;
      front.push(text(name, SUMMARY_X, 0, color + "FF", "small"),
        text(issueDescription(provider!, current!), SUMMARY_X, 8, WHITE, "small"));
    } else {
      const longName = summaryText.length > 6 && label === CHECKING;
      front.push(text(demo ? "DEMO" : title, SUMMARY_X, 0, secondary),
        text(summaryText, SUMMARY_X, longName ? 8 : 7, WHITE, longName ? "tiny" : "small"));
      // Two columns left of the corner marker, so the icon and marker never touch.
      if (label !== CHECKING) front.push(statusIcon(label, iconColor, 59, 4, 1));
    }
    // Old data dims everything except the page, which stays a live position marker.
    if (stale) for (let i = 0; i < front.length; i++) front[i] = dimmed(front[i]);
    if (hasIssues) {
      // The grey page ends at x=66 on line 1. Hide it rather than crowd the name; the rear title still shows it.
      let pageText = demo ? "DEMO" : page !== "1/1" ? page : "";
      if (pageText && smallWidth(provider!.name) + PAGE_GAP + smallWidth(pageText) > PAGE_RIGHT - SUMMARY_X + 1) pageText = "";
      const pageEl = text(pageText, PAGE_RIGHT, 0, secondary, "small");
      pageEl.align = "top_right";
      front.push(pageEl);
    }

    const heading = label === ALL_UP ? "All clear"
      : hasIssues ? summaryText
      : label === "OFF" ? "Disabled"
      : "Checking...";
    const info = hasIssues ? count ? countText : "Service issue"
      : label === ALL_UP ? `${total} enabled`
      : label === "OFF" ? "Enable in Setup"
      : provider?.name ?? "Fetching status";
    const footer = label === "OFF" ? ""
      : refreshing ? (hhmm ? "REFRESHING..." : "LOADING...")
      : label === CHECKING ? "LOADING..."
      : stale ? `${oldText} - OK RETRY`
      : hhmm ? `CHECKED ${hhmm} UTC` : "LOADING...";
    back.push(text(demo ? "UPTIME DEMO" : title, 8, 7, secondary, "small"),
      logo ? image(logo, 10, 27) : statusIcon(label, "#FFFFFF", 8, 25, 3),
      text(heading, 40, 23, WHITE, "bold"),
      text(info, 40, 39, secondary, "normal"),
      text(footer, 8, 61, secondary, "small"));
    // Debug-only refresh markers; the footer text still reports refreshing.
    if (marker) {
      front.push(rect(MARKER_X, MARKER_Y, 3, 3, BLUE));
      back.push(rect(146, 8, 6, 6, WHITE));
    }
  } else if (provider) {
    const service = !pending && current ? current.affected[cardIndex] : undefined;
    const card = service ? incidentCard(service, now) : null;
    const cards = card ? current!.affected.length : 0;
    const counted = hasIssues && !!provider.unit;
    const panel = rect(PANEL_X, 0, PANEL_WIDTH, 16, "#182129FF");
    panel.z_index = 0;
    front.push(text(demo ? "DEMO" : "", PANEL_X + 1, 0), panel);
    if (!demo) front.push(showName ? providerName(provider, 1, PANEL_X, 5) : image(provider.id, PANEL_X + 1, 0));
    if (card) {
      // Two `small` lines centred left of the panel: the affected service, then how long it has lasted.
      // The service name carries the status colour, as the provider name does on the summary.
      front.push(detailLine(fitSmall(card.name, DETAIL_ROOM), 0, color + "FF"), detailLine(card.duration, 8, WHITE));
      // Several cards add the scrollbar at the left edge; the text keeps its place.
      if (cards > 1) front.push(scrollbar({ index: cardIndex, count: cards, browsing }));
    } else if (label === CHECKING) {
      front.push(detailLine("CHECKING...", 3, WHITE));
    } else {
      // A status icon and one `small` line, centred together: ALL UP, ISSUES, or a count such as "1234 IPs".
      const value = counted ? issueDescription(provider, current!) : label;
      // Centre the lit block, from the icon's first lit column to the label's last; the gap is measured from lit pixels too.
      const shape = counted ? ISSUES : label;
      const [inkLeft, inkWidth] = shape === ISSUES ? [ALERT_INK_LEFT, ALERT_INK_WIDTH] : [0, ICON_SIZE];
      const left = detailLeft(inkWidth + ICON_GAP + smallInk(value));
      front.push(statusIcon(shape, iconColor, left - inkLeft, 4, 1), text(value, left + inkWidth + ICON_GAP, 3, WHITE, "small"));
    }

    const checkedText = hhmm ? `CHECKED ${hhmm} UTC` : "";
    const backStatus = counted ? countText
      : label === ALL_UP ? "All clear"
      : hasIssues ? count ? countText : "Service issue"
      : "Checking...";
    const backNote = refreshing ? "REFRESHING..."
      : label === CHECKING ? "LOADING..."
      : stale ? `${oldText} - HOLD OK`
      : checkedText;
    const iconY = card ? 46 : 32;
    back.push(demo ? text("DEMO", 8, 7, WHITE, "small") : oldBadge(stale && !marker));
    if (!demo) back.push(providerName(provider, 2, 8, 7));
    back.push(image(provider.id, 113, iconY),
      text(card ? card.name : backStatus, card ? 14 : 8, card ? 22 : 19, WHITE, "bold"),
      text(card ? card.duration : backNote, card ? 14 : 8, card ? 35 : 53, secondary, card ? "normal" : "small"),
      text(card ? (refreshing ? "REFRESHING..." : browsing ? "BROWSING - OK EXIT" : stale ? `${oldText} - HOLD OK` : checkedText) : "", 8, card ? 66 : 65, secondary, "small"),
      statusIcon(label, "#FFFFFF", 133, iconY + 1, 2));
    if (browsing && card) {
      back.push(rect(9, 23, 2, 10, WHITE));
    } else if (marker) {
      back.push(rect(146, 8, 6, 6, WHITE));
    }
    // Old data dims the whole front detail; the dark panel keeps its colour.
    if (stale) for (let i = 0; i < front.length; i++) front[i] = dimmed(front[i]);
    if (marker) front.push(rect(DETAIL_MARKER_X, 1, 3, 3, BLUE));
  }
  const result: DisplayElements["elements"] = new Array(SLOT_COUNT);
  fillSlots(result, 0, front, "front", FRONT_COUNTS);
  fillSlots(result, FRONT_SLOTS, back, "back", BACK_COUNTS);
  return result;
}

/** Firmware requires each ID to keep the same element type and display. */
function fillSlots(out: DisplayElements["elements"], base: number, elements: Element[], display: "front" | "back", counts: number[]): void {
  const offsets = [0, counts[0], counts[0] + counts[1], counts[0] + counts[1] + counts[2], counts[0] + counts[1] + counts[2] + counts[3]];
  const seen = [0, 0, 0, 0, 0];
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const group = TYPE_GROUP[el.type];
    const idx = seen[group];
    if (idx >= counts[group]) continue;
    seen[group] = idx + 1;
    out[base + offsets[group] + idx] = { z_index: 1, ...el, id: display + "-" + el.type + "-" + idx, display };
  }
  for (let group = 0; group < EMPTY.length; group++) {
    const fallback = EMPTY[group];
    const type = fallback.type;
    for (let idx = seen[group]; idx < counts[group]; idx++) {
      out[base + offsets[group] + idx] = { z_index: 1, ...fallback, id: display + "-" + type + "-" + idx, display };
    }
  }
}
