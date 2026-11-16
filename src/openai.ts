import type { History, Summary } from "./status.ts";
import { fetchSummary } from "./statuspage.ts";
import { checkSize, IncompleteResponse, retry, stream } from "./transport.ts";

/** OpenAI's compatibility API omits components; its Atom entries supply them. */
export async function fetchOpenAI(base: string, now: number, stopped: () => boolean): Promise<{ summary: Summary; history?: History }> {
  const data = await fetchSummary(base, now, stopped, true);
  const incidents = data.summary.incidents;
  if (incidents.length) {
    await retry(async () => {
      incidents.forEach(item => { delete item.components; });
      let entry = "";
      const complete = await stream(base + "/history.atom", chunk => {
        entry += chunk;
        let end: number;
        while ((end = entry.indexOf("</entry>")) !== -1) {
          const part = entry.slice(0, end);
          const incident = incidents.find(item => part.includes("/incidents/" + item.id + "<"));
          if (incident) {
            // Read summary only: content repeats the same component list.
            incident.components = Array.from(part.split("</summary>")[0].matchAll(/<li>([^<]+?) \([^)]*\)<\/li>/g), match => ({ name: match[1] }));
            checkSize(JSON.stringify(incidents).length, 4096);
            // Complete active entries are sufficient; older entries add no live data.
            if (incidents.every(item => item.components)) return true;
          }
          entry = entry.slice(end + 8);
        }
        checkSize(entry.length, 16_384);
      }, stopped);
      if (!complete) throw new IncompleteResponse("Incomplete feed");
    });
  }
  return data;
}
