import { dailyDots, utcDay, type History, type Level, type Summary } from "./status.ts";
import type { LiveResult } from "./providers.ts";
import { byteText, checkSize, conditionalFetch, retry, streamBytes } from "./transport.ts";
import { JsonObjectArrayStream, makeKeyFilter } from "./incidents.ts";

interface GcpIncident {
  id?: string;
  begin?: string;
  created?: string;
  end?: string | null;
  severity?: string;
  status_impact?: string;
  service_name?: string;
}

const MAX_PRODUCTS = 6;
const BASE_FILTER = makeKeyFilter(['"id"', '"begin"', '"created"', '"end"', '"severity"', '"status_impact"', '"service_name"'], '"affected_products"');

/** Stream Google Cloud /incidents.json, persisting Last-Modified/ETag and skipping resolved product arrays. */
export function fetchGCP(base: string, now: number, stopped: () => boolean, etag?: string, cached?: History | null): Promise<LiveResult> {
  return retry(async () => {
    if (stopped()) throw new Error("Stopped");
    const sameDay = cached?.firstDay === utcDay(now) - 38;
    const validator = sameDay ? (etag ?? cached?.etag) : undefined;
    const header = validator && (validator[0] === '"' || validator.startsWith("W/")) ? "If-None-Match" : "If-Modified-Since";
    const result = await conditionalFetch(base + "/incidents.json", validator, header);
    if (result.unchanged) return { unchanged: true, etag: result.etag };
    const { response } = result;
    const incidents: Summary["incidents"] = [];
    const history: History = { firstDay: utcDay(now) - 38, days: dailyDots(null, now) };
    let oldest = Infinity;
    let retained = 0;
    let indicator: "none" | "minor" | "major" = "none";
    let products: string[] = [];
    // Small sliding text buffer used ONLY while scanning active incidents' affected_products.
    let prodBuf = "";

    const extractTitles = (): void => {
      let pos = 0;
      while (products.length < MAX_PRODUCTS) {
        const key = prodBuf.indexOf('"title"', pos);
        if (key === -1) break;
        const colon = prodBuf.indexOf(":", key + 7);
        if (colon === -1) { prodBuf = prodBuf.slice(key); return; }
        const q1 = prodBuf.indexOf('"', colon + 1);
        if (q1 === -1) { prodBuf = prodBuf.slice(key); return; }
        let q2 = prodBuf.indexOf('"', q1 + 1);
        while (q2 !== -1 && prodBuf.charCodeAt(q2 - 1) === 92) q2 = prodBuf.indexOf('"', q2 + 1);
        if (q2 === -1) { prodBuf = prodBuf.slice(key); return; }
        if (q2 - q1 <= 96) {
          try {
            const name = JSON.parse(prodBuf.slice(q1, q2 + 1)) as string;
            if (name && !products.includes(name)) products.push(name);
          } catch { /* ignore malformed title */ }
        }
        pos = q2 + 1;
      }
      prodBuf = products.length >= MAX_PRODUCTS ? "" : prodBuf.slice(Math.max(pos, prodBuf.length - 16));
    };

    const parser = new JsonObjectArrayStream<GcpIncident>({
      incomplete: "Incomplete GCP incidents",
      classify: (chunk, colonIdx, pending, from) => {
        const decision = BASE_FILTER(chunk, colonIdx, pending, from);
        // Skip affected_products completely in native C once "end":"..." has been seen.
        if (decision.mode === 2 && (decision.flushed ?? pending).includes('"end":"')) {
          return { mode: 1, flushed: decision.flushed };
        }
        return decision;
      },
      onStart: () => { products = []; prodBuf = ""; },
      onSkipEnd: () => { prodBuf = ""; },
      onSkip: (chunk, start, end) => {
        if (products.length >= MAX_PRODUCTS || start >= end) return;
        prodBuf += byteText(chunk.subarray(start, end));
        extractTitles();
        if (prodBuf.length > 256) prodBuf = prodBuf.slice(-16);
      },
      accept: item => {
        const start = Date.parse(item.begin ?? item.created ?? "");
        const resolved = !!item.end;
        const end = resolved ? Date.parse(item.end!) : now;
        if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error("Invalid incident date");
        const first = utcDay(start);
        const last = utcDay(end);
        oldest = Math.min(oldest, first);
        const major = item.status_impact === "SERVICE_OUTAGE" || item.severity === "high";
        const level: Level = major ? 2 : 1;
        for (let i = Math.max(0, first - history.firstDay); i < history.days.length && history.firstDay + i <= last; i++) {
          history.days[i] = Math.max(history.days[i], level) as Level;
        }
        if (!resolved) {
          const impact = major ? "major" : "minor";
          if (major) indicator = "major";
          else if (indicator === "none") indicator = "minor";
          const components = products.length
            ? products.map(name => ({ name }))
            : item.service_name ? [{ name: item.service_name }] : undefined;
          const record: Summary["incidents"][number] = {
            name: item.service_name || "GCP",
            impact,
            status: "investigating",
            started_at: item.begin ?? item.created,
            components,
          };
          retained += JSON.stringify(record).length;
          checkSize(retained, 4096);
          incidents.push(record);
        }
      },
    });
    await streamBytes(response, parser.push, stopped);
    parser.finish();
    for (let i = 0; i < history.days.length; i++) {
      if (history.days[i] === -1 && history.firstDay + i > oldest) history.days[i] = 0;
    }
    const nextValidator = response.headers.get("etag") ?? response.headers.get("last-modified") ?? undefined;
    history.etag = nextValidator;
    return {
      summary: { status: { indicator }, incidents },
      history,
      etag: nextValidator,
    };
  }, 3);
}
