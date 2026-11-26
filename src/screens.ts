import type { DisplayElements } from "@busy-app/busy-lib";
// IDs belong to the final slots, not the intermediate drawing elements.
type Unslotted<T> = T extends unknown ? Omit<T, "id"> : never;
type Element = Unslotted<DisplayElements["elements"][number]>;
import { ALL_UP, ISSUES, CHECKING, HISTORY_DAYS, utcDay, incidentCard, type Current, type History } from "./status.ts";

import type { Provider } from "./providers.ts";
type DisplayProvider = Pick<Provider, "id" | "name" | "unit" | "issueWord">;
import motion from "./name_motion.json" with { type: "json" };
import unitWidths from "./unit_widths.json" with { type: "json" };

const WHITE = "#D6DEE4FF";
const BLUE = "#409CFFFF";
const AMBER = "#FFB000FF";

function text(value: string, x: number, y: number, color = WHITE, font: "tiny" | "small" | "normal" | "bold" = "tiny"): Extract<Element, { type: "text" }> {
  return { type: "text", text: value, font, color, x, y };
}
function rect(x: number, y: number, width: number, height: number, color: string): Element {
  return { type: "rectangle", x, y, width, height, fill: "solid", fill_colors: [color], border_width: 0 };
}

const STATUS_COLORS = ["#20B86A", "#FFB000", "#FF4040"];

// Summary text area: from 3 px after the 16×16 logo at x=2 to the 1 px screen margin.
const SUMMARY_X = 21;
const SUMMARY_RIGHT = 70;
// Issue summaries centre both lines here, in the middle of the text area.
const SUMMARY_CENTER = 46;
// Line 1 ends 2 px clear of the corner marker, so long words never touch it.
const WORD_RIGHT = 65;
const MARKER_X = 68;
const MARKER_Y = 1;
// Firmware `small` font advances for every character a summary status word, count, or page
// can use. A test checks that all words and units are covered.
export const SMALL_ADVANCE: Record<string, number> = {
  " ": 2, "+": 4, ".": 2, "/": 3, "0": 4, "1": 3, "2": 4, "3": 4, "4": 4, "5": 4, "6": 4, "7": 4, "8": 4, "9": 4,
  B: 5, I: 2, M: 6, P: 5, a: 4, c: 4, d: 4, e: 4, i: 2, j: 3, k: 4, l: 2, n: 4, o: 4, r: 3, s: 4, t: 3, u: 4,
};
// Gap between the count and the page: clearly wider than the 2 px word space inside the count.
const PAGE_GAP = 5;

export function smallWidth(value: string): number {
  let width = 0;
  for (let i = 0; i < value.length; i++) width += SMALL_ADVANCE[value[i]] ?? 6;
  return width;
}

/** Left edge that centres `width` on SUMMARY_CENTER, kept between `left` and `right`. */
function centredX(width: number, left: number, right: number): number {
  return Math.max(left, Math.min(Math.round(SUMMARY_CENTER - width / 2), right + 1 - width));
}

/** Short summary counts: issues cap at 99+, other units shorten to 12k or 1.2M. */
function compactCount(count: number, unit: string | undefined): string {
  if (!unit) return count > 99 ? "99+" : String(count);
  if (count < 10_000) return String(count);
  return count < 1_000_000 ? Math.round(count / 1000) + "k" : (count / 1_000_000).toFixed(1) + "M";
}

/** Status word for the summary's first line; providers such as Futbol can supply their own. */
function issueWord(provider: DisplayProvider, current: Current): string {
  return provider.issueWord ?? (current.maintenance ? "Maintenance" : current.level === 2 ? "Major" : "Minor");
}
const LEVEL_CHARS = "abc";
const FRONT_COLORS = "a c #20B86A\nb c #FFB000\nc c #FF4040\nA c #9AFFD5\nB c #FFFF80\nC c #FFB3B3";
const REAR_COLORS = "a c #808080\nb c #C0C0C0\nc c #FFFFFF";
// Card scrollbar, drawn like the firmware menu scrollbar (gui/modules/private/menu_base.c):
// 1 px wide, a white thumb, and a track of white at 20% opacity.
const BAR_COLORS = "g c #333333\nw c #FFFFFF";
// Column x=1, rows 1..14, keeps the 1 px edge margin.
const BAR_X = 1;
const BAR_TOP = 1;
const TRACK_ROWS = 14;
// The firmware's minimum thumb length.
const THUMB_MIN = 3;
// Bitmap columns run from the scrollbar to the chart's right end at x=42.
const BAR_WIDTH = 24 + Math.floor(HISTORY_DAYS / 2) - BAR_X;

/** Which card is shown out of how many, and whether the user is browsing manually. */
export interface CardPosition { index: number; count: number; browsing: boolean }

interface ChartCache { row: string; x: number; y: number; bar: string; el: Element }
const chartCache: [ChartCache | null, ChartCache | null] = [null, null];

/** Trim leading/trailing unobserved days while preserving interior gaps as transparent '.'. */
function historyRow(history: History | null, now: number): string {
  const src = history?.days;
  if (!src) return ".";
  const offset = utcDay(now) - HISTORY_DAYS + 1 - history.firstDay;
  let first = -1;
  let last = -1;
  for (let i = 0; i < HISTORY_DAYS; i++) {
    const idx = offset + i;
    if (idx >= 0 && idx < src.length && src[idx] >= 0 && src[idx] <= 2) {
      if (first === -1) first = i;
      last = i;
    }
  }
  if (first === -1) return ".";
  let row = "";
  for (let i = first; i <= last; i++) {
    const idx = offset + i;
    const level = idx >= 0 && idx < src.length ? src[idx] : -1;
    row += level >= 0 && level <= 2 ? LEVEL_CHARS[level] : ".";
  }
  return row;
}

/**
 * Scrollbar column from row BAR_TOP down. Like the firmware menu, the thumb is
 * max(track / count, 3) rows and sits at round((track - thumb) * index / (count - 1)),
 * so the first card is at the top and the last at the bottom.
 * The track shows only while browsing, the way menus show their scrollbar while scrolling.
 */
function barColumn(position: CardPosition): string {
  const { index, count, browsing } = position;
  const thumb = Math.max(Math.floor(TRACK_ROWS / count), THUMB_MIN);
  const span = count - 1;
  const top = Math.floor(((TRACK_ROWS - thumb) * index + Math.floor(span / 2)) / span);
  let column = "";
  for (let i = 0; i < TRACK_ROWS; i++) column += i >= top && i < top + thumb ? "w" : browsing ? "g" : ".";
  return column;
}

/**
 * Front chart plus the card scrollbar at the left edge, in the single front bitmap slot.
 * Its transparent area leaves the card text visible; text draws above at a higher z-index.
 */
function chartWithBar(row: string, y: number, bar: string): Element {
  // Columns right of the scrollbar: the strip centered at x=24, padded to the bitmap width.
  const pad = 24 - Math.ceil(row.length / 2) - BAR_X - 1;
  const strip = (chars: string) => ".".repeat(pad) + chars + ".".repeat(BAR_WIDTH - 1 - pad - chars.length);
  const glow = strip(row.toUpperCase());
  const chartRows = [glow, strip(row), glow];
  const blank = ".".repeat(BAR_WIDTH - 1);
  const height = y + 3 - BAR_TOP;
  let data = `! XPM2\n${BAR_WIDTH} ${height} 9 1\n. c None\n${FRONT_COLORS}\n${BAR_COLORS}`;
  for (let i = 0; i < height; i++) data += "\n" + (bar[i] ?? ".") + (chartRows[BAR_TOP + i - y] ?? blank);
  return { type: "xpmbitmap", x: BAR_X, y: BAR_TOP, data, z_index: 0 };
}

/** Center known daily columns around x; omit days without data. */
function chart(row: string, x: number, y: number, scale: 1 | 2, position?: CardPosition): Element {
  const slot = scale - 1;
  const bar = position ? barColumn(position) : "";
  const cached = chartCache[slot];
  if (cached && cached.row === row && cached.x === x && cached.y === y && cached.bar === bar) return cached.el;
  if (bar) {
    const el = chartWithBar(row, y, bar);
    chartCache[slot] = { row, x, y, bar, el };
    return el;
  }
  const drawX = x - Math.ceil(row.length * scale / 2);
  let data: string;
  if (scale === 1) {
    // Weather-demo glow: min(round(channel * 0.8) + 128, 255), precomputed.
    const glow = row.toUpperCase();
    data = `! XPM2\n${row.length} 3 7 1\n. c None\n${FRONT_COLORS}\n${glow}\n${row}\n${glow}`;
  } else {
    let wide = "";
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      wide += ch + ch;
    }
    data = `! XPM2\n${wide.length} 6 4 1\n. c None\n${REAR_COLORS}\n${wide}\n${wide}\n${wide}\n${wide}\n${wide}\n${wide}`;
  }
  const el: Element = { type: "xpmbitmap", x: drawX, y, data };
  chartCache[slot] = { row, x, y, bar, el };
  return el;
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

const FRONT_COUNTS = [3, 2, 1, 2, 1];
const BACK_COUNTS = [4, 1, 1, 2, 1];

export function screenElements(provider: DisplayProvider | undefined, current: Current | null, history: History | null, details: boolean, label: string, now: number, demo = false, cardIndex = 0, browsing = false, total = 1, showName = false, refreshing = false, page = "", debug = false, stale = false): DisplayElements["elements"] {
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
      // A centred block. Line 1: what kind of problem, in the status colour.
      // Line 2: the white count and the grey page side by side.
      const word = issueWord(provider!, current!);
      front.push(text(word, centredX(smallWidth(word), SUMMARY_X, WORD_RIGHT), 0, color + "FF", "small"));
      const countLine = count ? unitText(compactCount(count, provider!.unit)) : "";
      let pageText = demo ? "DEMO" : page !== "1/1" ? page : "";
      const countWidth = smallWidth(countLine);
      const gap = countLine && pageText ? PAGE_GAP : 0;
      // Hide the page rather than crowd the count; the rear title still shows it.
      if (countWidth + gap + smallWidth(pageText) > SUMMARY_RIGHT - SUMMARY_X + 1) pageText = "";
      const lineWidth = countWidth + (pageText ? gap + smallWidth(pageText) : 0);
      const lineX = centredX(lineWidth, SUMMARY_X, SUMMARY_RIGHT);
      front.push(text(countLine, lineX, 8, WHITE, "small"),
        text(pageText, lineX + (countLine ? countWidth + gap : 0), 8, secondary, "small"));
    } else {
      const longName = summaryText.length > 6 && label === CHECKING;
      front.push(text(demo ? "DEMO" : title, SUMMARY_X, 0, secondary),
        text(summaryText, SUMMARY_X, longName ? 8 : 7, WHITE, longName ? "tiny" : "small"));
      // Two columns left of the corner marker, so the icon and marker never touch.
      if (label !== CHECKING) front.push(statusIcon(label, iconColor, 59, 4, 1));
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
    } else if (stale) {
      front.push(rect(MARKER_X, MARKER_Y, 3, 3, AMBER));
    }
  } else if (provider) {
    const row = historyRow(history, now);
    const service = !pending && current ? current.affected[cardIndex] : undefined;
    const card = service ? incidentCard(service, now) : null;
    const cards = card ? current!.affected.length : 0;
    // Several cards add the scrollbar at the left edge; the card layout stays the same.
    const position: CardPosition | undefined = cards > 1 ? { index: cardIndex, count: cards, browsing } : undefined;
    const counted = hasIssues && provider.unit;
    const header = counted ? countText : label === CHECKING ? "CHECKING..." : label;
    const lines = card ? [card.name, card.duration] : header.length > 11 ? header.split(" ") : [header];
    const centered = !!(card || counted || label === CHECKING);
    // Tiny-font advances: digits/suffix s = 4, space = 3, "! " = 5.
    const countX = counted ? 24 - Math.floor((5 + countText.indexOf(" ") * 4 +
      (lines.length === 1 ? 3 + (unitWidths as Record<string, number>)[provider.id] + (count === 1 ? 0 : 4) : 0)) / 2) : 0;
    const backY = card ? 51 : 37;
    const panel = rect(48, 0, 24, 16, "#182129FF");
    panel.z_index = 0;
    front.push(chart(row, 24, lines.length > 1 ? 12 : 10, 1, position),
      text(counted ? "!" : demo ? "DEMO" : "", counted ? countX : 49, counted ? 1 : 0, counted ? color + "FF" : WHITE),
      panel);
    if (!demo) front.push(showName ? providerName(provider, 1, 48, 5) : image(provider.id, 52, 0));
    for (let r = 0; r < lines.length; r++) {
      const lineEl = text(lines[r], counted && !r ? countX + 5 : centered ? 24 : 14, r * 6 + (card ? 0 : counted ? 1 : 2));
      if (centered && !(counted && !r)) lineEl.align = "top_mid";
      front.push(lineEl);
    }
    if (!counted && label !== CHECKING) front.push(card ? image("dot-" + color.slice(1), 69, showName ? 11 : 6) : statusIcon(label, iconColor, 4, 1, 1));

    const checkedText = hhmm ? `CHECKED ${hhmm} UTC` : "";
    const backStatus = counted ? countText
      : label === ALL_UP ? "All clear"
      : hasIssues ? count ? countText : "Service issue"
      : "Checking...";
    const backNote = refreshing ? "REFRESHING..."
      : label === CHECKING ? "LOADING..."
      : stale ? `${oldText} - HOLD OK`
      : checkedText;
    back.push(chart(row, 53, backY, 2),
      demo ? text("DEMO", 8, 7, WHITE, "small") : oldBadge(stale && !marker));
    if (!demo) back.push(providerName(provider, 2, 8, 7));
    back.push(image(provider.id, 113, backY - 5),
      text(card ? card.name : backStatus, card ? 14 : 8, card ? 22 : 19, WHITE, "bold"),
      text(card ? card.duration : backNote, card ? 14 : 8, card ? 35 : 53, secondary, card ? "normal" : "small"),
      text(card ? (refreshing ? "REFRESHING..." : browsing ? "BROWSING - OK EXIT" : stale ? `${oldText} - HOLD OK` : checkedText) : "", 8, card ? 66 : 65, secondary, "small"),
      statusIcon(label, "#FFFFFF", 133, backY - 4, 2));
    if (browsing && card) {
      back.push(rect(9, 23, 2, 10, WHITE));
    } else if (marker) {
      back.push(rect(146, 8, 6, 6, WHITE));
    }
    if (marker) front.push(rect(69, 2, 3, 3, BLUE));
    else if (stale) front.push(rect(69, 2, 3, 3, AMBER));
  }
  const result: DisplayElements["elements"] = new Array(18);
  fillSlots(result, 0, front, "front", FRONT_COUNTS);
  fillSlots(result, 9, back, "back", BACK_COUNTS);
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
