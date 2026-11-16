import type { DisplayElements } from "@busy-app/busy-lib";
// IDs belong to the final slots, not the intermediate drawing elements.
type Unslotted<T> = T extends unknown ? Omit<T, "id"> : never;
type Element = Unslotted<DisplayElements["elements"][number]>;
import { ALL_UP, ISSUES, CHECKING, STALE, dailyDots, incidentCard, type Current, type History, type Level } from "./status.ts";

import type { Provider } from "./providers.ts";
type DisplayProvider = Pick<Provider, "id" | "name" | "unit">;
import motion from "./name_motion.json" with { type: "json" };
import unitWidths from "./unit_widths.json" with { type: "json" };

const WHITE = "#D6DEE4FF";

function text(value: string, x: number, y: number, color = WHITE, font: "tiny" | "small" | "normal" | "bold" = "tiny"): Extract<Element, { type: "text" }> {
  return { type: "text", text: value, font, color, x, y };
}
function rect(x: number, y: number, width: number, height: number, color: string): Element {
  return { type: "rectangle", x, y, width, height, fill: "solid", fill_colors: [color], border_width: 0 };
}

const STATUS_COLORS = ["#20B86A", "#FFB000", "#FF4040"];

/** Center known daily columns around x; omit days without data. */
function chart(dots: Level[], x: number, y: number, scale: number): Element {
  let row = dots.map(level => "abc"[level]).join("") || ".";
  x -= Math.ceil(row.length * scale / 2);
  if (scale === 2) row = row.replace(/./g, "$&$&");
  // Weather-demo glow: min(round(channel * 0.8) + 128, 255), precomputed.
  const colors = scale === 1 ? "a c #20B86A\nb c #FFB000\nc c #FF4040\nA c #9AFFD5\nB c #FFFF80\nC c #FFB3B3" : "a c #808080\nb c #C0C0C0\nc c #FFFFFF";
  const rows = scale === 1 ? [row.toUpperCase(), row, row.toUpperCase()] : Array(6).fill(row);
  return { type: "xpmbitmap", x, y, data: `! XPM2\n${row.length} ${3 * scale} ${scale === 1 ? 7 : 4} 1\n. c None\n${colors}\n${rows.join("\n")}` };
}

function image(name: string, x: number, y: number): Element {
  return { type: "image", path: "images/" + name + ".png", x, y };
}

function statusIcon(label: string, color: string, x: number, y: number, scale: number): Element {
  const shape = label === ALL_UP ? "check" : label === ISSUES ? "alert" : "unknown";
  return image(shape + "-" + color.slice(1) + "-" + scale, x, y);
}

/** Frames and font data stay outside the JS heap; fitting labels play only once. */
function providerName(provider: DisplayProvider, side: number, x: number, y: number): Element {
  return { type: "animation", path: `animations/${provider.id}-${side}.anim`, x, y, loop: !!((motion as Record<string, number>)[provider.id] & side) };
}

export function screenElements(provider: DisplayProvider | undefined, current: Current | null, history: History | null, details: boolean, label: string, now: number, demo = false, cardIndex = 0, browsing = false, total = 1, showName = false, refreshing = false, page = ""): DisplayElements["elements"] {
  const hasIssues = label === ISSUES;
  const stale = label !== ALL_UP && !hasIssues;
  const count = current?.incidents ?? 0;
  const countText = `${count} ${provider?.unit ?? "incident"}${count === 1 ? "" : "s"}`;
  const color = stale ? "#D6DEE4" : STATUS_COLORS[current!.level];
  const front: Element[] = [];
  const back: Element[] = [];

  if (!details) {
    const secondary = "#98A4ADFF";
    const title = "UPTIME" + (hasIssues && page !== "1/1" ? "  " + page : "");
    const logo = hasIssues ? provider!.id : label === ALL_UP || label === "OFF" ? "uptime" : null;
    const summaryText = hasIssues ? provider!.name : label;
    const longName = hasIssues && summaryText.length > 6;
    const summaryY = longName ? 8 : 7;
    const summaryColor = hasIssues ? color + "FF" : WHITE;
    const summaryFont = longName ? "tiny" : "small";
    front.push(text(demo ? "DEMO" : title, 23, 0, secondary),
      text(summaryText, 23, summaryY, summaryColor, summaryFont),
      image(logo ?? "uptime", 2, 0));
    if (hasIssues) {
      front.push({ ...text(`! ${count}`, 69, 9, summaryColor), align: "top_right" });
    } else if (label !== "OFF") {
      front.push(statusIcon(label, color, 61, 4, 1));
    }

    const heading = label === ALL_UP ? "All clear"
      : hasIssues ? summaryText
      : label === "OFF" ? "Disabled"
      : label === CHECKING ? "Checking" : label === STALE ? "Status old" : "Offline";
    const info = hasIssues ? count ? countText : "Service issue" : label === ALL_UP ? `${total} enabled` : provider?.name ?? (label === "OFF" ? "Enable in Setup" : "");
    back.push(text(demo ? "UPTIME DEMO" : title, 8, 7, secondary),
      logo ? image(logo, 10, 27) : statusIcon(label, "#FFFFFF", 8, 25, 3),
      text(heading, 40, 24, WHITE, "normal"),
      text(info, 40, 41, secondary, "small"),
      text(current ? `Checked ${new Date(current.checkedAt).toISOString().slice(11, 16)} UTC` : label === "OFF" ? "" : "Loading", 8, 59, secondary));
  } else if (provider) {
    const dots = dailyDots(history, now);
    const service = !stale && current ? current.affected[cardIndex] : undefined;
    const card = service ? incidentCard(service, now) : null;
    const counted = hasIssues && provider.unit;
    const header = counted ? countText : label;
    const lines = card ? [card.name, card.duration] : header.length > 11 ? header.split(" ") : [header];
    // Tiny-font advances: digits/suffix s = 4, space = 3, "! " = 5.
    const countX = counted ? 24 - Math.floor((5 + countText.indexOf(" ") * 4 +
      (lines.length === 1 ? 3 + (unitWidths as Record<string, number>)[provider.id] + (count === 1 ? 0 : 4) : 0)) / 2) : 0;
    const backY = card ? 51 : 37;
    front.push(chart(dots, 24, lines.length > 1 ? 12 : 10, 1),
      text(counted ? "!" : browsing && card ? "|" : demo ? "DEMO" : "", counted ? countX : browsing ? 0 : 49, counted ? 1 : 0, counted ? color + "FF" : WHITE),
      { ...rect(48, 0, 24, 16, "#182129FF"), z_index: 0 });
    if (!demo) front.push(showName ? providerName(provider, 1, 48, 5) : image(provider.id, 52, 0));
    front.push(...lines.map((value, row) => ({ ...text(value, counted && !row ? countX + 5 : card || counted ? 24 : 14, row * 6 + (card ? 0 : label === ALL_UP ? 2 : 1)), align: (card || counted) && !(counted && !row) ? "top_mid" as const : undefined })));
    if (!counted) front.push(card ? image("dot-" + color.slice(1), 69, showName ? 11 : 6) : statusIcon(label, color, 4, 1, 1));

    back.push(chart(dots, 53, backY, 2),
      text(demo ? "DEMO" : "", 8, 7, WHITE, "small"));
    if (!demo) back.push(providerName(provider, 2, 8, 7));
    back.push(image(provider.id, 113, backY - 5),
      text(card?.name ?? "", 14, 25, WHITE, "small"),
      text(card?.duration ?? "", 14, 37, WHITE, "small"),
      statusIcon(label, "#FFFFFF", 133, backY - 4, 2));
    if (browsing && card) {
      back.push(rect(9, 26, 2, 7, WHITE));
    }
    if (refreshing) {
      front.push(rect(69, 2, 3, 3, "#409CFFFF"));
    }
  }
  return [
    ...slots(front, "front", [3, 2, 1, 2, 1]),
    ...slots(back, "back", [4, 1, 1, 2, 1]),
  ];
}

/** Firmware requires each ID to keep the same element type and display. */
function slots(elements: Element[], display: "front" | "back", counts: number[]): DisplayElements["elements"] {
  const empty: Element[] = [
    text("", 0, 0),
    rect(0, 0, 1, 1, "#00000000"),
    { type: "xpmbitmap", x: 0, y: 0, data: "! XPM2\n1 1 1 1\n. c None\n." },
    { ...image("uptime", 0, 0), opacity: 0 } as Element,
    { type: "animation", path: "animations/blank.anim", x: 0, y: 0, loop: false },
  ];
  const result: DisplayElements["elements"] = [];
  empty.forEach((fallback, group) => {
    const type = fallback.type;
    const used = elements.filter(element => element.type === type);
    for (let i = 0; i < counts[group]; i++) {
      result.push({ z_index: 1, ...(used[i] ?? fallback), id: display + "-" + type + "-" + i, display });
    }
  });
  return result;
}
