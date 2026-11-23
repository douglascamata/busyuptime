import type { History } from "./status.ts";
import type { LiveResult } from "./providers.ts";
import { fetchSummaryWithHistory } from "./statuspage.ts";
import { checkSize, IncompleteResponse, retry, stream } from "./transport.ts";

/** Extract component names from an Atom entry's <summary> without regexes or full-entry splits. */
function parseAtomComponents(part: string): { name: string }[] {
  const summaryEnd = part.indexOf("</summary>");
  const limit = summaryEnd === -1 ? part.length : summaryEnd;
  const out: { name: string }[] = [];
  let pos = 0;
  while (pos < limit) {
    const start = part.indexOf("<li>", pos);
    if (start === -1 || start >= limit) break;
    const close = part.indexOf("</li>", start + 4);
    if (close === -1 || close > limit) break;
    if (part.indexOf("<", start + 4) === close && part.charCodeAt(close - 1) === 41) {
      const paren = part.lastIndexOf(" (", close);
      if (paren > start + 4) out.push({ name: part.slice(start + 4, paren) });
    }
    pos = close + 5;
  }
  return out;
}

/** OpenAI's compatibility API omits components; its Atom entries supply them. */
export async function fetchOpenAI(base: string, now: number, stopped: () => boolean, etag?: string, cached?: History | null): Promise<LiveResult> {
  const data = await fetchSummaryWithHistory(base, now, stopped, etag, cached);
  const incidents = data.summary.incidents;
  if (!data.unchanged && incidents.length) {
    await retry(async () => {
      for (let i = 0; i < incidents.length; i++) incidents[i].components = undefined;
      let entry = "";
      let sawFeedEnd = false;
      const complete = await stream(base + "/history.atom", chunk => {
        entry += chunk;
        let pos = 0;
        let end: number;
        while ((end = entry.indexOf("</entry>", pos)) !== -1) {
          const open = entry.indexOf("<entry>", pos);
          const partStart = open !== -1 && open < end ? open : pos;
          const part = entry.slice(partStart, end);
          const incident = incidents.find(item => part.includes("/incidents/" + item.id + "<"));
          if (incident) {
            incident.components = parseAtomComponents(part);
            checkSize(JSON.stringify(incidents).length, 4096);
            // Complete active entries are sufficient; older entries add no live data.
            if (incidents.every(item => item.components)) return true;
          }
          pos = end + 8;
        }
        if (pos) entry = entry.slice(pos);
        const nextOpen = entry.indexOf("<entry>");
        if (nextOpen > 0) {
          entry = entry.slice(nextOpen);
        } else if (nextOpen === -1) {
          if (entry.includes("</feed>")) sawFeedEnd = true;
          if (entry.length > 16) entry = entry.slice(-16);
        }
        checkSize(entry.length, 16_384);
      }, stopped);
      if (!complete) {
        if (entry.includes("</feed>")) sawFeedEnd = true;
        throw sawFeedEnd ? new Error("Missing active entry") : new IncompleteResponse("Incomplete feed");
      }
    });
  }
  return { summary: data.summary, history: data.history, etag: data.etag };
}
