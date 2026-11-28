import assert from "node:assert/strict";
import { test } from "node:test";
import { applySummary, summaryLabel, isStale, sanitizeName } from "../src/status.ts";
import { screenElements, smallWidth, fitSmall, SLOT_COUNT } from "../src/screens.ts";
import { providers } from "../src/providers.ts";
import { refreshInterval } from "../src/refresh.ts";

test('freshness follows the selected live interval, with the existing 15-minute minimum',()=>{
  const current={level:0 as const,incidents:0,affected:[],checkedAt:0};
  assert.equal(isStale(current,179*60000,60*60000),false);
  assert.equal(isStale(current,180*60000,60*60000),true);
  assert.equal(isStale(current,14*60000,60000),false);
  assert.equal(isStale(current,15*60000,60000),true);
  assert.equal(isStale(null,15*60000,60000),false);
});
const now = Date.parse("2026-01-02T12:00:00Z");

test("an active incident counts even when overall status says operational", () => {
  const current = applySummary({status:{indicator:"none"}, incidents:[{name:"Actions delayed", impact:"major", status:"investigating", started_at:"2026-01-01T20:00:00Z"}]}, now);
  assert.equal(current.level, 2);
  assert.equal(current.incidents, 1);
});

test("stale status keeps its last label and only gains the stale flag; malformed status is rejected", () => {
  const current = applySummary({status:{indicator:"none"}, incidents:[]}, now);
  assert.equal(summaryLabel(current), "ALL UP");
  assert.equal(isStale(current, now), false);
  assert.equal(isStale(current, now + 16 * 60_000), true);
  assert.equal(summaryLabel(null), "CHECKING");
  assert.throws(() => applySummary({status:{indicator:"surprise"},incidents:[]}, now));
});

test("non-ASCII runs collapse and invalid intervals fall back", () => {
  assert.equal(sanitizeName("We\u00e2\u0080\u0099re"), "We re");
  assert.equal(refreshInterval({ refresh: "0", providers: { github: { live: "bad" } } }, "github"), 5 * 60_000);
});

test("back screen avoids tiny font, mirrors detail state and refresh, and aligns status lines", () => {
  const time = Date.parse("2026-11-04T20:00:00Z");
  const activeCurrent = { level: 2 as const, incidents: 1, checkedAt: time, affected: [{ name: "API", startedAt: time - 600_000 }] };
  const futbolCurrent = { level: 2 as const, incidents: 3, checkedAt: time, affected: [] };
  const healthyCurrent = { level: 0 as const, incidents: 0, checkedAt: time, affected: [] };

  const cases: ReturnType<typeof screenElements>[] = [
    screenElements(providers[0], healthyCurrent, false, "ALL UP", time, false, 0, false, 5, false, false),
    screenElements(providers[0], healthyCurrent, false, "ALL UP", time, false, 0, false, 5, false, true, "", true),
    screenElements(providers[0], activeCurrent, false, "ISSUES", time, false, 0, false, 5, false, false, "1/2"),
    screenElements(undefined, null, false, "CHECKING", time, false, 0, false, 0, false, false),
    screenElements(providers[0], healthyCurrent, false, "ALL UP", time, false, 0, false, 5, false, false, "", false, true),
    screenElements(providers[0], activeCurrent, false, "ISSUES", time, false, 0, false, 5, false, false, "", false, true),
    screenElements(undefined, null, false, "OFF", time, false, 0, false, 0, false, false),
    screenElements(providers[0], healthyCurrent, true, "ALL UP", time, false, 0, false, 5, false, false),
    screenElements(providers[0], activeCurrent, true, "ISSUES", time, false, 0, true, 5, false, true, "", true),
    screenElements(providers[3], futbolCurrent, true, "ISSUES", time, false, 0, false, 5, false, false),
    screenElements(providers[0], null, true, "CHECKING", time, false, 0, false, 5, false, true, "", true),
    screenElements(providers[0], healthyCurrent, true, "ALL UP", time, false, 0, false, 5, false, false, "", false, true),
    screenElements(providers[0], activeCurrent, true, "ISSUES", time, false, 0, false, 5, false, false, "", false, true),
  ];

  for (const frame of cases) {
    assert.equal(frame.length, SLOT_COUNT);
    for (const el of frame) {
      if (el.display === "back" && el.type === "text" && el.text) {
        assert.notEqual(el.font, "tiny", `Back text "${el.text}" must not use tiny font`);
      }
    }
  }

  // Futbol detail back screen shows the IP count alongside the front.
  const futbolDetail = cases[9];
  assert.ok(futbolDetail.some(e => e.display === "back" && e.type === "text" && e.text === "3 IPs"));
  assert.ok(futbolDetail.some(e => e.display === "front" && e.type === "text" && e.text === "3 IPs" && e.font === "small"));
  assert.ok(futbolDetail.some(e => e.display === "front" && e.type === "image" && e.path === "images/alert-FF4040-1.png"));

  // Detail without a card puts ALL UP, CHECKING, and stale ALL UP on one small line at y = 3.
  for (const frame of [cases[7], cases[10], cases[11]]) {
    const header = frame.find(e => e.id === "front-text-1")!;
    assert.ok(header.type === "text");
    assert.deepEqual([header.y, header.font], [3, "small"], `Expected a small line at y=3 for "${header.text}"`);
  }
  // The detail screen has no history strip on either display.
  for (const frame of cases) assert.ok(!frame.some(e => e.type === "xpmbitmap" && e.data !== "! XPM2\n1 1 1 1\n. c None\n."), "No strip");

  // Stale data keeps its status icon, words, and cards, and dims the front to 50%:
  // images by opacity, text by darker colours. No corner marker is drawn.
  const front = (frame: ReturnType<typeof screenElements>) => frame.filter(e => e.display === "front");
  const anyMarker = (frame: ReturnType<typeof screenElements>) => front(frame).some(e => e.type === "rectangle" && (e.fill_colors?.[0] === "#FFB000FF" || e.fill_colors?.[0] === "#409CFFFF"));
  for (const frame of [cases[4], cases[5], cases[11], cases[12]]) {
    assert.ok(!anyMarker(frame), "No stale square");
    // Empty placeholder slots (a transparent image, the blank animation) stay as they are.
    for (const el of front(frame)) {
      if ((el.type === "image" && el.opacity !== 0) || (el.type === "animation" && el.path !== "animations/blank.anim")) assert.equal(el.opacity, 50, "Images dim to 50%");
    }
  }
  for (const frame of [cases[0], cases[2], cases[7], cases[8]]) {
    for (const el of front(frame)) if (el.type === "image") assert.ok(el.opacity === undefined || el.opacity === 0, "Fresh data is not dimmed");
  }
  assert.ok(cases[4].some(e => e.display === "front" && e.type === "image" && e.path === "images/check-20B86A-1.png" && e.opacity === 50));
  assert.ok(cases[4].some(e => e.display === "front" && e.type === "text" && e.text === "ALL UP" && e.color === "#6B6F72FF"), "White text dims to 50%");
  assert.ok(cases[4].some(e => e.display === "back" && e.type === "text" && e.text === "OLD 20:00 UTC - OK RETRY"));
  assert.ok(cases[5].some(e => e.display === "front" && e.type === "text" && e.text === "GitHub" && e.color === "#802020FF"), "The red name dims to 50%");
  assert.ok(cases[5].some(e => e.display === "front" && e.type === "text" && e.text === "1 major"));
  assert.ok(cases[5].some(e => e.display === "front" && e.type === "image" && e.path === "images/github.png"));
  assert.ok(cases[11].some(e => e.display === "front" && e.type === "image" && e.path === "images/check-20B86A-1.png" && e.opacity === 50), "The detail status icon dims too");
  assert.ok(cases[11].some(e => e.display === "back" && e.type === "text" && e.text === "OLD 20:00 UTC - HOLD OK"));
  assert.ok(cases[11].some(e => e.display === "back" && e.type === "text" && e.text === "OLD" && e.align === "top_right" && e.font === "small" && e.x === 146));
  assert.ok(cases[12].some(e => e.display === "front" && e.type === "text" && e.text === "API"), "Stale data keeps incident cards");
  assert.ok(cases[12].some(e => e.display === "back" && e.type === "text" && e.text === "OLD 20:00 UTC - HOLD OK"));
  // The debug refresh marker is never dimmed.
  const refreshingStale = screenElements(providers[0], healthyCurrent, true, "ALL UP", time, false, 0, false, 5, false, true, "", true, true);
  assert.ok(refreshingStale.some(e => e.display === "front" && e.type === "rectangle" && e.fill_colors?.[0] === "#409CFFFF"));
  assert.ok(!refreshingStale.some(e => e.display === "back" && e.type === "text" && e.text === "OLD"), "The rear OLD badge yields to the debug square");
  assert.ok(cases[6].some(e => e.display === "front" && e.type === "image" && e.path === "images/error-98A4AD-1.png"));
  assert.ok(cases[6].some(e => e.display === "back" && e.type === "image" && e.path === "images/error-FFFFFF-3.png"));
  assert.ok(cases[3].some(e => e.display === "front" && e.type === "text" && e.text === "CHECKING..."));
  assert.ok(cases[3].some(e => e.display === "back" && e.type === "text" && e.text === "LOADING..."));
  assert.ok(cases[10].some(e => e.display === "front" && e.type === "text" && e.text === "CHECKING..."));
  assert.ok(cases[10].some(e => e.display === "back" && e.type === "rectangle" && e.fill_colors?.[0] === "#D6DEE4FF"));
  // Refresh markers are debug-only; the text still reports the check.
  for (const frame of [
    screenElements(providers[0], healthyCurrent, false, "ALL UP", time, false, 0, false, 5, false, true),
    screenElements(providers[0], null, true, "CHECKING", time, false, 0, false, 5, false, true),
  ]) {
    assert.ok(!frame.some(e => e.type === "rectangle" && (e.fill_colors?.[0] === "#409CFFFF" || e.fill_colors?.[0] === "#D6DEE4FF")));
    assert.ok(frame.some(e => e.type === "text" && e.text === "REFRESHING..."));
  }
});

test("several cards add a firmware-style scrollbar at the left edge; its track shows while browsing", () => {
  const time = Date.parse("2026-11-04T20:00:00Z");
  const cards = (count: number) => ({ level: 2 as const, incidents: 1, checkedAt: time,
    affected: Array.from({ length: count }, (_, i) => ({ name: `S${i}`, startedAt: time - 600_000 })) });
  const frame = (count: number, index: number, browsing: boolean) =>
    screenElements(providers[0], cards(count), true, "ISSUES", time, false, index, browsing, 5);
  const bitmap = (f: ReturnType<typeof frame>) => {
    const el = f.find(e => e.id === "front-xpmbitmap-0")!;
    assert.ok(el.type === "xpmbitmap");
    return el;
  };
  const text = (f: ReturnType<typeof frame>, id: string) => {
    const el = f.find(e => e.id === id)!;
    assert.ok(el.type === "text");
    return el;
  };
  // Column x=1 from row 1 down to row 14, after the five XPM header lines.
  const column = (f: ReturnType<typeof frame>) => bitmap(f).data.split("\n").slice(5).join("");

  // One card: no scrollbar, just the empty bitmap slot.
  const single = frame(1, 0, false);
  assert.equal(bitmap(single).data, "! XPM2\n1 1 1 1\n. c None\n.");

  // Several cards keep the card layout and add the scrollbar inside the 1 px edge margin.
  const auto = frame(3, 1, false);
  const el = bitmap(auto);
  const rows = el.data.split("\n");
  assert.deepEqual([el.x, el.y, rows[1]], [1, 1, "1 14 3 1"]);
  assert.ok(rows.includes("g c #333333") && rows.includes("w c #FFFFFF"), "Firmware scrollbar colours");
  for (const f of [single, auto]) {
    const [name, duration] = [text(f, "front-text-1"), text(f, "front-text-2")];
    assert.deepEqual([name.y, name.font, duration.y, duration.font], [0, "small", 8, "small"]);
    // Each line's lit pixels (its advance minus the last glyph's 1 px gap) are centred in x 0–53.
    for (const line of [name, duration]) {
      const right = 54 - (line.x! + smallWidth(line.text) - 1);
      assert.ok(Math.abs(line.x! - right) <= 1, `${line.text} margins ${line.x} and ${right}`);
    }
  }
  assert.equal(text(auto, "front-text-0").text, "", "No separate browsing marker");

  // Thumb: max(14 / count, 3) rows at round((14 - thumb) * index / (count - 1)); track only while browsing.
  assert.equal(column(auto), "....." + "wwww" + ".....");
  assert.equal(column(frame(3, 1, true)), "ggggg" + "wwww" + "ggggg");
  assert.equal(column(frame(3, 0, false)), "wwww" + ".".repeat(10));
  assert.equal(column(frame(3, 2, false)), ".".repeat(10) + "wwww");
  assert.equal(column(frame(144, 0, false)), "www" + ".".repeat(11));
  assert.equal(column(frame(144, 71, false)), ".....www......");
  assert.equal(column(frame(144, 143, true)), "g".repeat(11) + "www");
});

test("issue summary: name over description, with the page at the end of line 1", () => {
  const time = Date.parse("2026-11-04T20:00:00Z");
  const front = (provider: typeof providers[number], current: { level: 0 | 1 | 2; incidents: number; maintenance?: boolean }, page = "", stale = false) => {
    const frame = screenElements(provider, { ...current, checkedAt: time, affected: [] }, false, "ISSUES", time, false, 0, false, 5, false, false, page, false, stale);
    return [0, 1, 2].map(i => frame.find(e => e.id === `front-text-${i}`)!) as Extract<typeof frame[number], { type: "text" }>[];
  };
  const p = (id: string) => providers.find(x => x.id === id)!;

  const [name, description, page] = front(p("github"), { level: 1, incidents: 3 }, "2/3");
  assert.deepEqual([name.text, name.x, name.y, name.font, name.color], ["GitHub", 20, 0, "small", "#FFB000FF"]);
  assert.deepEqual([description.text, description.x, description.y, description.font, description.color], ["3 minor", 20, 8, "small", "#D6DEE4FF"]);
  assert.deepEqual([page.text, page.x, page.y, page.align, page.font, page.color], ["2/3", 66, 0, "top_right", "small", "#98A4ADFF"]);

  assert.equal(front(p("github"), { level: 2, incidents: 1 })[1].text, "1 major");
  assert.equal(front(p("github"), { level: 2, incidents: 0 })[1].text, "Major issue");
  assert.equal(front(p("github"), { level: 1, incidents: 0 })[1].text, "Minor issue");
  assert.equal(front(p("github"), { level: 1, incidents: 0, maintenance: true })[1].text, "Maintenance");
  assert.equal(front(p("github"), { level: 2, incidents: 140 })[1].text, "99+ major");
  assert.equal(front(p("futbol"), { level: 2, incidents: 12345 })[1].text, "12k IPs");
  assert.equal(front(p("futbol"), { level: 2, incidents: 2_400_000 })[1].text, "2.4M IPs");
  assert.equal(front(p("futbol"), { level: 2, incidents: 1234 })[1].text, "1234 IPs");
  assert.equal(front(p("github"), { level: 1, incidents: 1 }, "1/1")[2].text, "", "One affected provider has no page");

  // The page needs at least 3 px after the name, or it hides; the rear title still shows it.
  assert.equal(front(p("anthropic"), { level: 2, incidents: 3 }, "2/3")[2].text, "2/3");
  assert.ok(smallWidth("Anthropic") + 3 + smallWidth("2/3") <= 66 - 20 + 1);
  assert.equal(front(p("anthropic"), { level: 2, incidents: 3 }, "12/16")[2].text, "");
  assert.equal(front(p("github"), { level: 2, incidents: 3 }, "12/16")[2].text, "12/16");

  // Old data dims the name and description; the page keeps its colour.
  const [dimName, dimDescription, livePage] = front(p("anthropic"), { level: 2, incidents: 3 }, "2/3", true);
  assert.deepEqual([dimName.color, dimDescription.color, livePage.color], ["#802020FF", "#6B6F72FF", "#98A4ADFF"]);
});

test("small-font widths cover printable ASCII and long card names are cut to fit beside the panel", () => {
  for (let code = 32; code <= 126; code++) {
    const width = smallWidth(String.fromCharCode(code));
    assert.ok(width >= 2 && width <= 6, `Advance for code ${code}`);
  }
  assert.equal(smallWidth("Anthropic"), 33);
  assert.equal(fitSmall("Webhooks", 44), "Webhooks");
  const cut = fitSmall("MMMMMMMMM", 44);
  assert.ok(cut.endsWith(".") && smallWidth(cut) <= 44, cut);
  const time = Date.parse("2026-11-04T20:00:00Z");
  const frame = screenElements(providers[0], { level: 2, incidents: 1, checkedAt: time, affected: [{ name: "MMMMMMMMM", startedAt: time }] }, true, "ISSUES", time);
  const name = frame.find(e => e.id === "front-text-1")!;
  assert.ok(name.type === "text" && smallWidth(name.text) <= 44, "The front card name fits in 44 px");
});

test("healthy summary text starts 2 px after the logo and dims with the check when old", () => {
  const time = Date.parse("2026-11-04T20:00:00Z");
  const frame = (stale: boolean) => screenElements(providers[0], { level: 0, incidents: 0, checkedAt: time, affected: [] }, false, "ALL UP", time, false, 0, false, 5, false, false, "", false, stale);
  const texts = (f: ReturnType<typeof frame>) => f.filter(e => e.display === "front" && e.type === "text" && e.text).map(e => e.type === "text" && [e.text, e.x, e.color]);
  assert.deepEqual(texts(frame(false)), [["UPTIME", 20, "#98A4ADFF"], ["ALL UP", 20, "#D6DEE4FF"]]);
  assert.deepEqual(texts(frame(true)), [["UPTIME", 20, "#4C5257FF"], ["ALL UP", 20, "#6B6F72FF"]]);
  assert.ok(frame(true).every(e => e.display !== "front" || e.type !== "image" || e.opacity === 50 || e.opacity === 0));
});

test("maintenance without an incident is flagged; an incident during maintenance is not", () => {
  const plain = applySummary({ status: { indicator: "maintenance" }, incidents: [] }, now);
  assert.equal(plain.level, 1); assert.equal(plain.maintenance, true);
  const withIncident = applySummary({ status: { indicator: "maintenance" }, incidents: [{ name: "API down", impact: "major", status: "investigating", started_at: "2026-01-02T11:00:00Z" }] }, now);
  assert.equal(withIncident.level, 2); assert.equal(withIncident.maintenance, undefined);
  assert.equal(applySummary({ status: { indicator: "minor" }, incidents: [] }, now).maintenance, undefined);
});
