import { dailyDots, utcDay, type History, type Summary, type Level } from "./status.ts";
import { checkSize, IncompleteResponse, retry, streamBytes, byteText, conditionalFetch } from "./transport.ts";
export type Incident = Summary["incidents"][number] & { id: string };

function asciiBytes(text: string): number[] {
  const bytes: number[] = new Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

const B_UPDATES = asciiBytes('"incident_updates"');
const B_STATUS = asciiBytes('"status"');
const B_IMPACT = asciiBytes('"impact"');
const B_STARTED = asciiBytes('"started_at"');
const B_CREATED = asciiBytes('"created_at"');
const B_RESOLVED = asciiBytes('"resolved_at"');
const HISTORY_KEEP = [B_STATUS, B_IMPACT, B_STARTED, B_CREATED, B_RESOLVED];
const HISTORY_KEEP_STR = ['"status"', '"impact"', '"started_at"', '"created_at"', '"resolved_at"'];

function matchBytesAt(chunk: Uint8Array, end: number, target: number[]): boolean {
  const start = end - target.length + 1;
  if (start < 0) return false;
  for (let i = target.length - 1; i >= 0; i--) {
    if (chunk[start + i] !== target[i]) return false;
  }
  return true;
}

function trimKeyEnd(text: string): string {
  let end = text.length - 1; // skip trailing ':'
  while (end > 0 && text.charCodeAt(end - 1) <= 32) end--;
  return text.slice(0, end);
}

/** Decide in raw bytes whether a depth-1 property value should be discarded. */
function shouldDiscard(chunk: Uint8Array, colonIdx: number, pending: string, from: number, components: boolean): { skip: boolean; flushed?: string } {
  let end = colonIdx - 1;
  while (end >= 0 && chunk[end] <= 32) end--;
  if (components) {
    // Active mode discards only "incident_updates".
    if (end >= B_UPDATES.length - 1) {
      if (chunk[end] !== 34 || chunk[end - 1] !== 115 || chunk[end - 2] !== 101) return { skip: false };
      return { skip: matchBytesAt(chunk, end, B_UPDATES) };
    }
    const flushed = pending + byteText(chunk.subarray(from, colonIdx + 1));
    return { skip: trimKeyEnd(flushed).endsWith('"incident_updates"'), flushed };
  }
  // History-only mode keeps only status, impact, started_at, created_at, resolved_at.
  if (end >= 12) {
    if (chunk[end] !== 34) return { skip: true };
    const last = chunk[end - 1];
    if (last === 116) { // 't': impact, started_at, created_at, resolved_at
      for (let i = 1; i < HISTORY_KEEP.length; i++) {
        if (matchBytesAt(chunk, end, HISTORY_KEEP[i])) return { skip: false };
      }
      return { skip: true };
    }
    if (last === 115) return { skip: !matchBytesAt(chunk, end, B_STATUS) }; // 's': status
    return { skip: true };
  }
  const flushed = pending + byteText(chunk.subarray(from, colonIdx + 1));
  const trimmed = trimKeyEnd(flushed);
  for (let i = 0; i < HISTORY_KEEP_STR.length; i++) {
    if (trimmed.endsWith(HISTORY_KEEP_STR[i])) return { skip: false, flushed };
  }
  return { skip: true, flushed };
}

/** Skip past a JSON quoted string in chunk, returning next offset or -1 if unclosed. */
function skipQuoted(chunk: Uint8Array, offset: number, length: number, state: { escaped: boolean }): number {
  if (state.escaped) { offset++; state.escaped = false; }
  let end = chunk.indexOf(34, offset);
  while (end !== -1) {
    if (end === offset || chunk[end - 1] !== 92) return end + 1;
    let slash = end - 1;
    while (slash >= offset && chunk[slash] === 92) slash--;
    if ((end - slash) % 2 === 1) return end + 1;
    end = chunk.indexOf(34, end + 1);
  }
  let slash = length - 1;
  while (slash >= offset && chunk[slash] === 92) slash--;
  state.escaped = (length - 1 - slash) % 2 === 1;
  return -1;
}

/** Scan bytes before decoding. Keep one record; history keeps only chart fields. */
export class IncidentStream {
  readonly push: (chunk: Uint8Array) => void;
  readonly finish: () => void;

  constructor(accept: (incident: Incident) => void, components = true, alreadyStarted = false) {
    let pending = "";
    let started = alreadyStarted;
    let ended = false;
    let depth = 0;
    let quoted = false;
    const esc = { escaped: false };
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
          const next = skipQuoted(chunk, offset, length, esc);
          if (next === -1) break;
          quoted = false;
          offset = next;
          if (offset >= length) break;
        }
        if (skipping) {
          const token = chunk[offset++];
          if (token === 34) { quoted = true; continue; }
          if (depth > 1) {
            if (token < 91 || (token > 93 && token < 123)) continue;
            if (token === 91 || token === 123) { depth++; continue; }
            if (token === 93 || token === 125) { depth--; continue; }
            continue;
          }
          // depth === 1 while skipping a value: value ends at ',' or '}' or enters nested '['/'{'
          if (token === 91 || token === 123) { depth++; continue; }
          if (token === 44) { skipping = false; from = offset - 1; continue; }
          if (token === 125) {
            skipping = false;
            from = offset - 1;
            depth = 0;
            pending += byteText(chunk.subarray(from, offset));
            checkSize(pending.length, 8192);
            accept(JSON.parse(pending));
            pending = "";
            from = offset;
          }
          continue;
        }
        const token = chunk[offset++];
        switch (token) {
          case 34: quoted = true; break; // "
          case 58: // :
            if (depth === 1) {
              const check = shouldDiscard(chunk, offset - 1, pending, from, components);
              if (check.flushed !== undefined) { pending = check.flushed; from = offset; }
              if (check.skip) {
                if (from < offset) { pending += byteText(chunk.subarray(from, offset)); from = offset; }
                pending += "null";
                skipping = true;
              }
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

/** Stream Statuspage /api/v2/summary.json in one pass, skipping components and maintenance. */
export class SummaryStream {
  readonly push: (chunk: Uint8Array) => void;
  readonly finish: () => { indicator: string };

  constructor(acceptIncident: (incident: Incident) => void) {
    let depth = 0;
    let lead = 0;
    let total = 0;
    let ended = false;
    let quoted = false;
    const esc = { escaped: false };
    let mode: "" | "skip" | "status" | "incidents" = "";
    let keyBuf = "";
    let captureKey = false;
    let statusBuf = "";
    let statusObj: { indicator: string } | null = null;
    let sawIncidents = false;
    const incParser = new IncidentStream(acceptIncident, true, true);

    this.push = (chunk: Uint8Array): void => {
      if (ended) return;
      let offset = 0;
      const length = chunk.length;
      total += length;
      checkSize(total, 262_144);
      while (offset < length) {
        if (mode === "incidents") {
          // Wait for '[' if not entered yet, otherwise forward bytes up to closing ']'.
          if (depth === 1) {
            const token = chunk[offset++];
            if (token === 91) { depth = 2; }
            else if (token > 32) { throw new Error("Invalid summary incidents"); }
            continue;
          }
          // Scan chunk to find where the incidents array closes so we forward one contiguous slice.
          const start = offset;
          while (offset < length && depth > 1) {
            if (quoted) {
              const next = skipQuoted(chunk, offset, length, esc);
              if (next === -1) { offset = length; break; }
              quoted = false;
              offset = next;
              continue;
            }
            const token = chunk[offset++];
            if (token === 34) { quoted = true; continue; }
            if (token === 91 || token === 123) { depth++; continue; }
            if (token === 93 || token === 125) { depth--; }
          }
          incParser.push(start === 0 && offset === length ? chunk : chunk.subarray(start, offset));
          if (depth === 1) {
            incParser.finish();
            sawIncidents = true;
            mode = "";
          }
          continue;
        }
        if (quoted) {
          const qStart = offset;
          const next = skipQuoted(chunk, offset, length, esc);
          if (captureKey) {
            const sliceEnd = next === -1 ? length : next - 1;
            if (keyBuf.length < 32) keyBuf += byteText(chunk.subarray(qStart, Math.min(sliceEnd, qStart + 32 - keyBuf.length)));
          }
          if (next === -1) {
            if (mode === "status" && depth >= 2) {
              statusBuf += byteText(chunk.subarray(qStart, length));
              checkSize(statusBuf.length, 1024);
            }
            break;
          }
          if (mode === "status" && depth >= 2) {
            statusBuf += byteText(chunk.subarray(qStart, next));
            checkSize(statusBuf.length, 1024);
          }
          quoted = false;
          captureKey = false;
          offset = next;
          continue;
        }
        if (mode === "skip") {
          const token = chunk[offset++];
          if (token === 34) { quoted = true; continue; }
          if (depth > 1) {
            if (token < 91 || (token > 93 && token < 123)) continue;
            if (token === 91 || token === 123) { depth++; continue; }
            if (token === 93 || token === 125) { depth--; }
            continue;
          }
          if (token === 91 || token === 123) { depth++; continue; }
          if (token === 44) { mode = ""; continue; }
          if (token === 125) { depth = 0; ended = true; return; }
          continue;
        }
        if (mode === "status") {
          let capStart = depth >= 2 ? offset : -1;
          while (offset < length) {
            const token = chunk[offset++];
            if (token === 34) {
              if (capStart !== -1) { statusBuf += byteText(chunk.subarray(capStart, offset)); checkSize(statusBuf.length, 1024); }
              quoted = true;
              capStart = -1;
              break;
            }
            if (token === 123 || token === 91) {
              if (depth === 1) { statusBuf = "{"; capStart = offset; }
              depth++;
              continue;
            }
            if (token === 125 || token === 93) {
              depth--;
              if (depth === 1) {
                if (capStart !== -1) statusBuf += byteText(chunk.subarray(capStart, offset));
                checkSize(statusBuf.length, 1024);
                statusObj = JSON.parse(statusBuf);
                statusBuf = "";
                mode = "";
                capStart = -1;
                break;
              }
            }
          }
          if (capStart !== -1 && capStart < offset) {
            statusBuf += byteText(chunk.subarray(capStart, offset));
            checkSize(statusBuf.length, 1024);
          }
          continue;
        }
        const token = chunk[offset++];
        if (depth === 0) {
          if (token === 123) depth = 1;
          else { lead++; checkSize(lead, 1024); }
          continue;
        }
        if (token === 34) {
          quoted = true;
          captureKey = true;
          keyBuf = "";
        } else if (token === 58) {
          mode = keyBuf === "incidents" ? "incidents" : keyBuf === "status" ? "status" : "skip";
          keyBuf = "";
        } else if (token === 125) {
          depth = 0;
          ended = true;
          return;
        }
      }
    };

    this.finish = (): { indicator: string } => {
      if (!ended || !sawIncidents || !statusObj) throw new IncompleteResponse("Incomplete summary");
      return statusObj;
    };
  }
}

function retainActive(incidents: Incident[], item: Incident, retained: number): number {
  const record = {
    id: item.id, name: item.name, impact: item.impact, status: item.status,
    started_at: item.started_at ?? item.created_at,
    components: item.components?.map(c => ({ name: c.name })),
  };
  retained += JSON.stringify(record).length;
  checkSize(retained, 4096);
  incidents.push(record);
  return retained;
}

export function readSummary(url: string, now: number, stopped: () => boolean, etag?: string): Promise<{ unchanged: true; etag: string } | { unchanged: false; summary: Omit<Summary, "incidents"> & { incidents: Incident[] }; etag?: string }> {
  return retry(async () => {
    if (stopped()) throw new Error("Stopped");
    const result = await conditionalFetch(url, etag);
    if (result.unchanged) return { unchanged: true, etag: result.etag };
    const { response } = result;
    const incidents: Incident[] = [];
    let retained = 0;
    const parser = new SummaryStream(item => {
      const start = Date.parse(item.started_at ?? item.created_at ?? "");
      const resolved = item.status === "resolved" || item.status === "postmortem";
      const end = resolved ? Date.parse(item.resolved_at ?? "") : now;
      if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error("Invalid incident date");
      if (!resolved) retained = retainActive(incidents, item, retained);
    });
    await streamBytes(response, parser.push, stopped);
    const status = parser.finish();
    return {
      unchanged: false,
      summary: { status, incidents },
      etag: response.headers.get("etag") ?? undefined,
    };
  }, 3);
}

export function readIncidents(url: string, now: number, stopped: () => boolean, active = true, cached?: History | null, liveEtag?: string): Promise<{ incidents: Incident[]; history: History; unchanged?: boolean; etag?: string }> {
  return retry(async () => {
    if (stopped()) throw new Error("Stopped");
    const sameDay = cached?.firstDay === utcDay(now) - 38;
    const etag = !active ? (sameDay ? cached?.etag : undefined) : (sameDay ? liveEtag : undefined);
    const result = await conditionalFetch(url, etag);
    if (result.unchanged) return { incidents: [], history: cached!, unchanged: true, etag: result.etag };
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
      if (!resolved && active) retained = retainActive(incidents, item, retained);
    }, active);
    await streamBytes(response, parser.push, stopped);
    parser.finish();
    for (let i = 0; i < history.days.length; i++) {
      if (history.days[i] === -1 && history.firstDay + i > oldest) history.days[i] = 0;
    }
    const nextEtag = response.headers.get("etag") ?? undefined;
    // Publish the validator only after the complete document has passed parsing.
    if (!active) history.etag = nextEtag;
    return { incidents, history, etag: nextEtag };
  }, active ? 3 : 2);
}
