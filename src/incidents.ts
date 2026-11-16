import { dailyDots, utcDay, type History, type Summary, type Level } from "./status.ts";
import { checkSize, IncompleteResponse, retry, streamBytes, byteText, conditionalFetch } from "./transport.ts";
export type Incident = Summary["incidents"][number] & { id: string };

/** Scan bytes before decoding. Keep one record; history also discards component metadata. */
export class IncidentStream {
  readonly push: (chunk: Uint8Array) => void;
  readonly finish: () => void;

  constructor(accept: (incident: Incident) => void, components = true) {
    const discard = components ? /"incident_updates"\s*:$/ : /"(?:incident_updates|components)"\s*:$/;
    let pending = "";
    let started = false;
    let ended = false;
    let depth = 0;
    let quoted = false;
    let escaped = false;
    let skipping = false;
    this.push = (chunk: Uint8Array): void => {
      if (ended) return;
      if (!started) {
        pending += byteText(chunk);
        const match = /"incidents"\s*:\s*\[/.exec(pending);
        if (!match) { pending = pending.slice(-64); return; }
        chunk = chunk.subarray(chunk.length - pending.length + match.index + match[0].length);
        pending = "";
        started = true;
      }
      let offset = 0;
      let from = 0;
      const length = chunk.length;
      while (offset < length) {
        if (quoted) {
          if (escaped) { offset++; escaped = false; }
          let end = chunk.indexOf(34, offset);
          while (end !== -1) {
            let slash = end - 1;
            while (slash >= offset && chunk[slash] === 92) slash--;
            if ((end - slash) % 2 === 1) break;
            end = chunk.indexOf(34, end + 1);
          }
          if (end === -1) {
            let slash = length - 1;
            while (slash >= offset && chunk[slash] === 92) slash--;
            escaped = (length - 1 - slash) % 2 === 1;
            break;
          }
          quoted = false;
          offset = end + 1;
        }
        if (offset >= length) break;
        const token = chunk[offset++];
        switch (token) {
          case 34: quoted = true; break; // "
          case 58: // :
            if (depth === 1) {
              pending += byteText(chunk.subarray(from, offset));
              from = offset;
              if (discard.test(pending)) { pending += "null"; skipping = true; }
            }
            break;
          case 123: // {
            if (!depth) from = offset - 1;
            depth++;
            break;
          case 91: depth++; break; // [
          case 93: // ]
          case 125: // }
            if (!depth) { if (token === 93) { ended = true; return; } break; }
            depth--;
            if (skipping && depth === 1) { skipping = false; from = offset; }
            if (!depth) {
              pending += byteText(chunk.subarray(from, offset));
              checkSize(pending.length, 8192);
              accept(JSON.parse(pending));
              pending = "";
              from = offset;
            }
        }
      }
      if (depth && !skipping) pending += byteText(chunk.subarray(from));
      checkSize(pending.length, 8192);
    };

    this.finish = (): void => { if (!ended) throw new IncompleteResponse("Incomplete incidents"); };
  }
}

export function readIncidents(url: string, now: number, stopped: () => boolean, active = true, cached?: History | null): Promise<{ incidents: Incident[]; history: History }> {
  return retry(async () => {
    if (stopped()) throw new Error("Stopped");
    const etag = !active && cached?.firstDay === utcDay(now) - 38 ? cached.etag : undefined;
    const result = await conditionalFetch(url, etag);
    if (result.unchanged) return { incidents: [], history: cached! };
    const { response } = result;
    const incidents: Incident[] = [];
    const history: History = { firstDay: utcDay(now) - 38, days: dailyDots(null, now) };
    let oldest = Infinity;
    let retained = 0;
    const parser = new IncidentStream(item => {
      const start = Date.parse(item.started_at ?? item.created_at ?? "");
      const resolved = item.status === "resolved" || item.status === "postmortem";
      const end = resolved ? Date.parse(item.resolved_at ?? "") : now;
      if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error("Invalid incident date");
      const first = utcDay(start);
      const last = utcDay(end);
      oldest = Math.min(oldest, first);
      const level = item.impact === "major" || item.impact === "critical" ? 2 : 1;
      for (let i = Math.max(0, first - history.firstDay); i < history.days.length && history.firstDay + i <= last; i++) {
        history.days[i] = Math.max(history.days[i], level) as Level;
      }
      if (!resolved && active) {
        const record = { id: item.id, name: item.name, impact: item.impact, status: item.status, started_at: item.started_at ?? item.created_at, components: item.components?.map(c => ({ name: c.name })) };
        retained += JSON.stringify(record).length;
        checkSize(retained, 4096);
        incidents.push(record);
      }
    }, active);
    await streamBytes(response, parser.push, stopped);
    parser.finish();
    for (let i = 0; i < history.days.length; i++) {
      if (history.days[i] === -1 && history.firstDay + i > oldest) history.days[i] = 0;
    }
    // Publish the validator only after the complete document has passed parsing.
    if (!active) history.etag = response.headers.get("etag") ?? undefined;
    return { incidents, history };
  }, active ? 3 : 2);
}
