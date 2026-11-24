import { dailyDots, utcDay, type History, type Level, type Summary } from "./status.ts";
import type { LiveResult } from "./providers.ts";
import { byteText, checkSize, conditionalFetch, IncompleteResponse, retry, streamBytes } from "./transport.ts";
import { asciiBytes } from "./incidents.ts";

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'",
  ndash: "-", mdash: "-", "#8211": "-", "#8212": "-", nbsp: " ",
};

function decodeEntities(value: string): string {
  let out = "";
  let pos = 0;
  for (;;) {
    const amp = value.indexOf("&", pos);
    if (amp === -1) { out += value.slice(pos); break; }
    out += value.slice(pos, amp);
    const semi = value.indexOf(";", amp + 1);
    if (semi !== -1 && semi - amp <= 8) {
      const rep = ENTITIES[value.slice(amp + 1, semi)];
      if (rep !== undefined) { out += rep; pos = semi + 1; continue; }
    }
    out += "&";
    pos = amp + 1;
  }
  return out.trim();
}

function xmlTag(part: string, tag: string): string {
  const open = part.indexOf("<" + tag);
  if (open === -1) return "";
  const gt = part.indexOf(">", open + tag.length + 1);
  if (gt === -1) return "";
  const close = part.indexOf("</" + tag + ">", gt + 1);
  if (close === -1) return "";
  let value = part.slice(gt + 1, close).trim();
  if (value.startsWith("<![CDATA[") && value.endsWith("]]>")) {
    value = value.slice(9, -3);
  }
  return decodeEntities(value);
}

function isMajorText(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes("outage") || lower.includes("unavailable") || lower.includes("critical") || lower.includes("major");
}

function extractAzureService(title: string, category: string): string {
  if (category) return category;
  let text = title.replace(/\u2013|\u2014/g, "-").trim();
  const prefixes = ["active - ", "advisory - ", "warning - ", "investigating - ", "information - ", "active: ", "advisory: "];
  const lower = text.toLowerCase();
  for (let i = 0; i < prefixes.length; i++) {
    if (lower.startsWith(prefixes[i])) {
      text = text.slice(prefixes[i].length).trim();
      break;
    }
  }
  const sep = text.indexOf(" - ");
  if (sep >= 2 && sep <= 40) return text.slice(0, sep).trim();
  return "Azure";
}

/** Stream Azure's public RSS status feed (/en-us/status/feed/). */
export function fetchAzure(base: string, now: number, stopped: () => boolean, etag?: string): Promise<LiveResult> {
  return retry(async () => {
    if (stopped()) throw new Error("Stopped");
    const result = await conditionalFetch(base + "/en-us/status/feed/", etag);
    if (result.unchanged) return { unchanged: true, etag: result.etag };
    const { response } = result;
    const incidents: Summary["incidents"] = [];
    let retained = 0;
    let indicator: "none" | "minor" | "major" = "none";
    let buf = "";
    let sawEnd = false;
    await streamBytes(response, chunk => {
      buf += byteText(chunk);
      let pos = 0;
      let end: number;
      while ((end = buf.indexOf("</item>", pos)) !== -1) {
        const open = buf.indexOf("<item>", pos);
        const start = open !== -1 && open < end ? open + 6 : pos;
        const part = buf.slice(start, end);
        const title = xmlTag(part, "title");
        const pubDate = xmlTag(part, "pubDate");
        const description = xmlTag(part, "description");
        const category = xmlTag(part, "category");
        const lowerTitle = title.toLowerCase();
        const resolved = lowerTitle.startsWith("resolved") || lowerTitle.startsWith("mitigated");
        const startedAt = pubDate ? Date.parse(pubDate) : now;
        if (!Number.isFinite(startedAt)) throw new Error("Invalid incident date");
        if (!resolved) {
          const major = isMajorText(title) || isMajorText(description);
          const impact = major ? "major" : "minor";
          if (major) indicator = "major";
          else if (indicator === "none") indicator = "minor";
          const comp = extractAzureService(title, category);
          const record: Summary["incidents"][number] = {
            name: title || "Azure",
            impact,
            status: "investigating",
            started_at: new Date(startedAt).toISOString(),
            components: [{ name: comp }],
          };
          retained += JSON.stringify(record).length;
          checkSize(retained, 4096);
          incidents.push(record);
        }
        pos = end + 7;
      }
      if (pos) buf = buf.slice(pos);
      const nextOpen = buf.indexOf("<item>");
      if (nextOpen > 0) {
        buf = buf.slice(nextOpen);
      } else if (nextOpen === -1) {
        if (buf.includes("</rss>")) sawEnd = true;
        if (buf.length > 16) buf = buf.slice(-16);
      }
      checkSize(buf.length, 16_384);
    }, stopped);
    if (!sawEnd && buf.includes("</rss>")) sawEnd = true;
    if (!sawEnd) throw new IncompleteResponse("Incomplete Azure feed");
    return {
      summary: { status: { indicator }, incidents },
      etag: response.headers.get("etag") ?? undefined,
    };
  }, 3);
}

function parseUsDate(raw: string): number {
  const parts = raw.trim().split("/");
  if (parts.length !== 3) return NaN;
  const month = Number(parts[0]);
  const day = Number(parts[1]);
  const year = Number(parts[2]);
  if (!Number.isInteger(month) || !Number.isInteger(day) || !Number.isInteger(year)) return NaN;
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000) return NaN;
  return utcDay(Date.UTC(year, month - 1, day));
}

// All three Azure history markers begin with 'h' followed by 'i' (byte 104, 105).
const M_DATE = asciiBytes('hide-text">');
const M_TITLE = asciiBytes('history-title">');
const M_COUNT = asciiBytes('historyResult-count"');

function startsAt(buf: Uint8Array, pos: number, end: number, target: number[]): boolean {
  if (pos + target.length > end) return false;
  for (let i = 0; i < target.length; i++) {
    if (buf[pos + i] !== target[i]) return false;
  }
  return true;
}

/** Stream Azure's PIR history HTML in raw bytes via native indexOf('h'), decoding only matched tags. */
export function fetchAzureHistory(base: string, now: number, stopped: () => boolean, cached?: History | null): Promise<History> {
  return retry(async () => {
    if (stopped()) throw new Error("Stopped");
    const sameDay = cached?.firstDay === utcDay(now) - 38;
    const result = await conditionalFetch(base + "/en-us/statushistoryapi/", sameDay ? cached?.etag : undefined);
    if (result.unchanged) return cached!;
    const { response } = result;
    const history: History = { firstDay: utcDay(now) - 38, days: dailyDots(null, now) };
    let oldest = Infinity;
    let pendingDay = -1;
    let parsedCount = 0;
    let expectedCount = -1;
    let sawEnd = false;
    // capture: 0 = scanning raw bytes, 1 = date, 2 = title, 3 = count tag
    let capture: 0 | 1 | 2 | 3 = 0;
    let cap = "";
    const tail = new Uint8Array(24);
    let tailLen = 0;
    const bridge = new Uint8Array(64);

    const finishCapture = (): void => {
      if (capture === 1) {
        const close = cap.indexOf("</span>");
        if (close === -1) return;
        const day = parseUsDate(cap.slice(0, close));
        if (!Number.isFinite(day)) throw new Error("Invalid Azure history date");
        pendingDay = day;
      } else if (capture === 2) {
        const close = cap.indexOf("</div>");
        if (close === -1) return;
        const title = decodeEntities(cap.slice(0, close));
        if (pendingDay !== -1) {
          oldest = Math.min(oldest, pendingDay);
          const idx = pendingDay - history.firstDay;
          if (idx >= 0 && idx < history.days.length) {
            const level: Level = isMajorText(title) ? 2 : 1;
            history.days[idx] = Math.max(history.days[idx], level) as Level;
          }
          parsedCount++;
          pendingDay = -1;
        }
      } else if (capture === 3) {
        const close = cap.indexOf(">");
        if (close === -1) return;
        const tag = cap.slice(0, close);
        const vIdx = tag.indexOf('value="');
        if (vIdx !== -1) {
          const vEnd = tag.indexOf('"', vIdx + 7);
          if (vEnd !== -1) {
            const n = Number(tag.slice(vIdx + 7, vEnd));
            if (Number.isInteger(n) && n >= 0) { expectedCount = n; sawEnd = true; }
          }
        }
      }
      capture = 0;
      cap = "";
    };

    const scanBytes = (buf: Uint8Array, start: number, end: number): number => {
      let pos = start;
      while (pos < end) {
        if (capture) {
          const stopByte = capture === 3 ? 62 : 60; // '>' for input tag, '<' for </span> or </div>
          const stop = buf.indexOf(stopByte, pos);
          if (stop === -1 || stop >= end) {
            cap += byteText(buf.subarray(pos, end));
            checkSize(cap.length, 2048);
            return end;
          }
          const closeLen = capture === 3 ? 1 : capture === 1 ? 7 : 6;
          if (stop + closeLen > end) {
            if (stop > pos) { cap += byteText(buf.subarray(pos, stop)); checkSize(cap.length, 2048); }
            return stop;
          }
          cap += byteText(buf.subarray(pos, stop + closeLen));
          checkSize(cap.length, 2048);
          const before = capture;
          finishCapture();
          pos = capture === before ? stop + 1 : stop + closeLen;
          continue;
        }
        const h = buf.indexOf(104, pos); // 'h'
        if (h === -1 || h >= end) return end;
        if (h + 20 > end) return h; // wait for more bytes before deciding on a boundary marker
        if (buf[h + 1] === 105) { // 'i'
          if (startsAt(buf, h, end, M_DATE)) { capture = 1; cap = ""; pos = h + M_DATE.length; continue; }
          if (startsAt(buf, h, end, M_TITLE)) { capture = 2; cap = ""; pos = h + M_TITLE.length; continue; }
          if (startsAt(buf, h, end, M_COUNT)) { capture = 3; cap = ""; pos = h + M_COUNT.length; continue; }
        }
        pos = h + 1;
      }
      return end;
    };

    await streamBytes(response, chunk => {
      let offset = 0;
      if (tailLen) {
        const take = Math.min(chunk.length, bridge.length - tailLen);
        bridge.set(tail.subarray(0, tailLen), 0);
        bridge.set(chunk.subarray(0, take), tailLen);
        const total = tailLen + take;
        const consumed = scanBytes(bridge, 0, total);
        if (consumed < tailLen) {
          // Still need more bytes to resolve a marker starting in tail.
          tail.set(bridge.subarray(consumed, total), 0);
          tailLen = total - consumed;
          return;
        }
        offset = consumed - tailLen;
        tailLen = 0;
      }
      const consumed = scanBytes(chunk, offset, chunk.length);
      if (consumed < chunk.length) {
        tailLen = chunk.length - consumed;
        tail.set(chunk.subarray(consumed), 0);
      }
    }, stopped);
    if (tailLen) {
      // Flush final bytes (e.g. short tail containing closing '>' of wa-historyResult-count).
      const finalLen = tailLen;
      if (capture) {
        cap += byteText(tail.subarray(0, finalLen));
        finishCapture();
      } else {
        for (let h = 0; h < finalLen; h++) {
          if (tail[h] === 104 && tail[h + 1] === 105 && startsAt(tail, h, finalLen, M_COUNT)) {
            capture = 3;
            cap = byteText(tail.subarray(h + M_COUNT.length, finalLen));
            finishCapture();
            break;
          }
        }
      }
    }
    if (!sawEnd || parsedCount !== expectedCount) throw new IncompleteResponse("Incomplete Azure history");
    for (let i = 0; i < history.days.length; i++) {
      if (history.days[i] === -1 && history.firstDay + i > oldest) history.days[i] = 0;
    }
    history.etag = response.headers.get("etag") ?? undefined;
    return history;
  }, 2);
}
