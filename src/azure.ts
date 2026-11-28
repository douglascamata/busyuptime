import type { Summary } from "./status.ts";
import type { LiveResult } from "./providers.ts";
import { byteText, checkSize, conditionalFetch, IncompleteResponse, retry, streamBytes } from "./transport.ts";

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
