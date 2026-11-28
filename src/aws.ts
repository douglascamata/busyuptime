import type { Summary } from "./status.ts";
import type { LiveResult } from "./providers.ts";
import type { ProviderSettings } from "./refresh.ts";
import { byteText, checkSize, conditionalFetch, IncompleteResponse, retry, streamBytes } from "./transport.ts";
import { asciiBytes, JsonObjectArrayStream, makeKeyFilter, type KeyDecision } from "./incidents.ts";

interface AwsCurrentEvent {
  date?: string | number;
  region_name?: string;
  status?: string | number;
  service?: string;
  service_name?: string;
  summary?: string;
}

const LIVE_KEYS = ['"date"', '"region_name"', '"status"', '"service"', '"service_name"', '"summary"'];
const LIVE_FILTER = makeKeyFilter(LIVE_KEYS);
const B_LIVE_KEYS = LIVE_KEYS.map(asciiBytes);

/** Match Bahrain (me-south-1) and UAE (me-central-1) incidents when ignored in AWS settings. */
function isIgnoredMiddleEast(region?: string, service?: string): boolean {
  const r = (region ?? "").toLowerCase();
  if (r === "me-central-1" || r === "me-south-1" || r.includes("uae") || r.includes("bahrain")) return true;
  const s = (service ?? "").toLowerCase();
  return s.endsWith("-me-central-1") || s.endsWith("-me-south-1");
}

const toMs = (value: number): number => (value < 1e11 ? value * 1000 : value);

/** Skip a quoted string directly in 2-byte-aligned raw UTF-16BE bytes using native indexOf('"'). */
function skipQuoted16(buf: Uint8Array, offset: number, length: number, state: { escaped: boolean }): number {
  if (state.escaped) { offset += 2; state.escaped = false; }
  let end = buf.indexOf(34, offset);
  while (end !== -1) {
    if ((end & 1) === 1 && buf[end - 1] === 0) {
      let slash = end - 3;
      while (slash >= offset && buf[slash] === 0 && buf[slash + 1] === 92) slash -= 2;
      if ((((end - 3 - slash) >> 1) & 1) === 0) return end + 1;
    }
    end = buf.indexOf(34, end + 1);
  }
  let slash = length - 2;
  while (slash >= offset && buf[slash] === 0 && buf[slash + 1] === 92) slash -= 2;
  state.escaped = (((length - 2 - slash) >> 1) & 1) === 1;
  return -1;
}

function match16At(buf: Uint8Array, endEven: number, target: number[]): boolean {
  const start = endEven - (target.length - 1) * 2;
  if (start < 0) return false;
  for (let i = target.length - 1; i >= 0; i--) {
    const pos = start + i * 2;
    if (buf[pos] !== 0 || buf[pos + 1] !== target[i]) return false;
  }
  return true;
}

function trimKeyEnd(text: string): string {
  let end = text.length - 1;
  while (end > 0 && text.charCodeAt(end - 1) <= 32) end--;
  return text.slice(0, end);
}

const ASCII_SCRATCH = new Uint8Array(1024);

/** Decode ONLY small kept UTF-16BE byte slices (0.2%–0.5% of the response) into ASCII text. */
function decode16(buf: Uint8Array, start: number, end: number): string {
  let out = "";
  let pos = start;
  while (pos < end) {
    let n = 0;
    while (n < 1024 && pos + 1 < end) {
      const hi = buf[pos++];
      const lo = buf[pos++];
      ASCII_SCRATCH[n++] = hi === 0 && lo < 128 ? lo : 63;
    }
    out += byteText(ASCII_SCRATCH.subarray(0, n));
  }
  return out;
}

type Classify16 = (buf: Uint8Array, colonEven: number, pending: string, from: number) => KeyDecision;

function makeKeyFilter16(keepStr: string[], keepBytes: number[][], hookStr?: string, hookBytes?: number[]): Classify16 {
  let maxLen = hookStr ? hookStr.length : 0;
  for (let i = 0; i < keepStr.length; i++) if (keepStr[i].length > maxLen) maxLen = keepStr[i].length;
  const minBytes = (maxLen - 1) * 2;
  return (buf, colonEven, pending, from) => {
    let end = colonEven - 2;
    while (end >= 0 && buf[end] === 0 && buf[end + 1] <= 32) end -= 2;
    if (end >= minBytes) {
      if (buf[end] !== 0 || buf[end + 1] !== 34) return { mode: 1 };
      for (let i = 0; i < keepBytes.length; i++) {
        if (match16At(buf, end, keepBytes[i])) return { mode: 0 };
      }
      return { mode: hookBytes && match16At(buf, end, hookBytes) ? 2 : 1 };
    }
    const flushed = pending + decode16(buf, from, colonEven + 2);
    const trimmed = trimKeyEnd(flushed);
    for (let i = 0; i < keepStr.length; i++) {
      if (trimmed.endsWith(keepStr[i])) return { mode: 0, flushed };
    }
    return { mode: hookStr && trimmed.endsWith(hookStr) ? 2 : 1, flushed };
  };
}

const LIVE_FILTER_16 = makeKeyFilter16(LIVE_KEYS, B_LIVE_KEYS);

interface Utf16BeOptions<T> {
  accept: (item: T) => void;
  classify16: Classify16;
  onStart?: () => void;
  onSkip16?: (buf: Uint8Array, start: number, end: number) => void;
  onSkipEnd?: () => void;
}

/** Stream raw 2-byte-aligned UTF-16BE JSON arrays: skips prose via native indexOf('"') without decoding it. */
class Utf16BeObjectArrayStream<T> {
  readonly push: (buf: Uint8Array) => void;
  readonly finish: () => void;

  constructor(options: Utf16BeOptions<T>) {
    const { accept, classify16, onStart, onSkip16, onSkipEnd } = options;
    let pending = "";
    let started = false;
    let ended = false;
    let lead = 0;
    let depth = 0;
    let quoted = false;
    const esc = { escaped: false };
    let skipMode: 0 | 1 | 2 = 0;

    const emit = (): void => {
      checkSize(pending.length, 8192);
      accept(JSON.parse(pending) as T);
      pending = "";
    };

    this.push = (buf: Uint8Array): void => {
      if (ended) return;
      const length = buf.length;
      let offset = 0;
      let from = 0;
      if (!started) {
        while (offset < length) {
          const hi = buf[offset];
          const lo = buf[offset + 1];
          offset += 2;
          if (hi === 0 && lo === 91) { started = true; from = offset; break; }
          if (hi !== 0 || lo > 32) throw new Error("Invalid AWS events");
          lead++;
          checkSize(lead, 1024);
        }
        if (!started) return;
      }
      while (offset < length) {
        if (quoted) {
          const qStart = offset;
          const next = skipQuoted16(buf, offset, length, esc);
          if (skipMode === 2 && onSkip16) onSkip16(buf, qStart, next === -1 ? length : next);
          if (next === -1) break;
          quoted = false;
          offset = next;
          if (offset >= length) break;
        }
        if (skipMode) {
          const sStart = offset;
          let closedObj = false;
          let closedField = false;
          let enterQuote = false;
          while (offset < length) {
            const hi = buf[offset];
            const lo = buf[offset + 1];
            offset += 2;
            if (hi !== 0) continue;
            if (lo === 34) { enterQuote = true; break; }
            if (depth > 1) {
              if (lo < 91 || (lo > 93 && lo < 123)) continue;
              if (lo === 91 || lo === 123) { depth++; continue; }
              if (lo === 93 || lo === 125) { depth--; }
              continue;
            }
            if (lo === 91 || lo === 123) { depth++; continue; }
            if (lo === 44) { closedField = true; break; }
            if (lo === 125) { closedObj = true; break; }
          }
          if (skipMode === 2 && onSkip16) onSkip16(buf, sStart, closedField || closedObj ? offset - 2 : offset);
          if (enterQuote) { quoted = true; continue; }
          if (closedField) {
            if (skipMode === 2) onSkipEnd?.();
            skipMode = 0;
            from = offset - 2;
          } else if (closedObj) {
            if (skipMode === 2) onSkipEnd?.();
            skipMode = 0;
            from = offset - 2;
            depth = 0;
            pending += decode16(buf, from, offset);
            emit();
            from = offset;
          }
          continue;
        }
        const hi = buf[offset];
        const lo = buf[offset + 1];
        offset += 2;
        if (hi !== 0) continue;
        switch (lo) {
          case 34: quoted = true; break;
          case 58:
            if (depth === 1) {
              const check = classify16(buf, offset - 2, pending, from);
              if (check.flushed !== undefined) { pending = check.flushed; from = offset; }
              if (check.mode) {
                if (from < offset) { pending += decode16(buf, from, offset); from = offset; }
                pending += "null";
                skipMode = check.mode;
              }
            }
            break;
          case 123:
            if (!depth) { from = offset - 2; onStart?.(); }
            depth++;
            break;
          case 91: depth++; break;
          case 93:
          case 125:
            if (!depth) { if (lo === 93) { ended = true; return; } break; }
            depth--;
            if (!depth) {
              pending += decode16(buf, from, offset);
              emit();
              from = offset;
            }
        }
      }
      if (depth && !skipMode) pending += decode16(buf, from, length);
      checkSize(pending.length, 8192);
    };

    this.finish = (): void => { if (!ended) throw new IncompleteResponse("Incomplete AWS events"); };
  }
}

/** Auto-detect UTF-16BE (zero-decode fast path), UTF-8, or UTF-16LE and dispatch to the matching parser. */
function makeAwsDispatcher<T>(be: Utf16BeObjectArrayStream<T>, ascii: JsonObjectArrayStream<T>): { push: (chunk: Uint8Array) => void; finish: () => void } {
  let mode: 0 | 1 | 2 | 3 = 0; // 0: detect, 1: utf8, 2: utf16be, 3: utf16le
  let bom = -1;
  let carry = -1;
  let alignBuf: Uint8Array | null = null;

  const pushBe = (src: Uint8Array): void => {
    const len = src.length;
    if (!len) return;
    if (carry === -1) {
      if ((len & 1) === 0) { be.push(src); return; }
      if (len > 1) be.push(src.subarray(0, len - 1));
      carry = src[len - 1];
      return;
    }
    if (!alignBuf) alignBuf = new Uint8Array(2050);
    let offset = 0;
    while (offset < len) {
      const hasCarry = carry !== -1 ? 1 : 0;
      const room = alignBuf.length - hasCarry;
      const take = Math.min(len - offset, room);
      let total = take + hasCarry;
      if ((total & 1) === 1 && offset + take === len) {
        if (total === 1) { carry = src[offset++]; break; }
        total--;
      }
      const copyCount = total - hasCarry;
      if (hasCarry) { alignBuf[0] = carry; carry = -1; }
      alignBuf.set(src.subarray(offset, offset + copyCount), hasCarry);
      offset += copyCount;
      be.push(alignBuf.subarray(0, total));
      if (offset === len - 1) { carry = src[offset++]; break; }
    }
  };

  const pushLe = (src: Uint8Array): void => {
    let offset = 0;
    const len = src.length;
    while (offset < len) {
      let idx = 0;
      if (carry !== -1) {
        const lo = carry;
        const hi = src[offset++];
        carry = -1;
        ASCII_SCRATCH[idx++] = hi === 0 && lo < 128 ? lo : 63;
      }
      while (idx < 1024 && offset + 1 < len) {
        const lo = src[offset++];
        const hi = src[offset++];
        ASCII_SCRATCH[idx++] = hi === 0 && lo < 128 ? lo : 63;
      }
      if (idx) ascii.push(ASCII_SCRATCH.subarray(0, idx));
      if (offset === len - 1) { carry = src[offset++]; break; }
    }
  };

  return {
    push(chunk: Uint8Array): void {
      if (!chunk.length) return;
      if (mode === 0) {
        let b0: number;
        let b1: number;
        let restOffset: number;
        if (bom === -1) {
          if (chunk.length === 1) { bom = chunk[0]; return; }
          b0 = chunk[0];
          b1 = chunk[1];
          restOffset = 2;
        } else {
          b0 = bom;
          bom = -1;
          b1 = chunk[0];
          restOffset = 1;
        }
        if (b0 === 0xfe && b1 === 0xff) { mode = 2; pushBe(chunk.subarray(restOffset)); return; }
        if (b0 === 0xff && b1 === 0xfe) { mode = 3; pushLe(chunk.subarray(restOffset)); return; }
        mode = 1;
        if (restOffset === 1) { ASCII_SCRATCH[0] = b0; ascii.push(ASCII_SCRATCH.subarray(0, 1)); }
        ascii.push(chunk);
        return;
      }
      if (mode === 2) pushBe(chunk);
      else if (mode === 1) ascii.push(chunk);
      else pushLe(chunk);
    },
    finish(): void {
      if (bom !== -1 || carry !== -1) throw new IncompleteResponse("Incomplete AWS events");
      if (mode === 2) be.finish();
      else ascii.finish();
    },
  };
}

/** Live AWS check: /public/currentevents streams raw UTF-16BE with zero prose decoding. */
export function fetchAWS(base: string, now: number, stopped: () => boolean, etag?: string, options?: ProviderSettings): Promise<LiveResult> {
  return retry(async () => {
    if (stopped()) throw new Error("Stopped");
    const result = await conditionalFetch(base + "/public/currentevents", etag);
    if (result.unchanged) return { unchanged: true, etag: result.etag };
    const { response } = result;
    const ignoreMe = options?.ignore_middle_east !== false;
    const incidents: Summary["incidents"] = [];
    let retained = 0;
    let indicator: "none" | "minor" | "major" = "none";
    const accept = (ev: AwsCurrentEvent): void => {
      if (ignoreMe && isIgnoredMiddleEast(ev.region_name, ev.service)) return;
      const rawDate = typeof ev.date === "number" ? ev.date : Number(ev.date);
      if (!Number.isFinite(rawDate)) throw new Error("Invalid AWS event date");
      const status = Number(ev.status);
      if (status === 0) return;
      const start = toMs(rawDate);
      const major = status >= 2;
      const impact = major ? "major" : "minor";
      if (major) indicator = "major";
      else if (indicator === "none") indicator = "minor";
      const multi = ev.service_name === "Multiple services" || !!ev.service?.startsWith("multipleservices");
      const comp = (multi && ev.region_name) || ev.service_name || ev.service || "AWS";
      const record: Summary["incidents"][number] = {
        name: ev.summary || comp,
        impact,
        status: "investigating",
        started_at: new Date(start).toISOString(),
        components: [{ name: comp }],
      };
      retained += JSON.stringify(record).length;
      checkSize(retained, 4096);
      incidents.push(record);
    };
    const dispatcher = makeAwsDispatcher(
      new Utf16BeObjectArrayStream<AwsCurrentEvent>({ accept, classify16: LIVE_FILTER_16 }),
      new JsonObjectArrayStream<AwsCurrentEvent>({ accept, classify: LIVE_FILTER, incomplete: "Incomplete AWS events" }),
    );
    await streamBytes(response, dispatcher.push, stopped);
    dispatcher.finish();
    void now;
    return {
      summary: { status: { indicator }, incidents },
      etag: response.headers.get("etag") ?? undefined,
    };
  }, 3);
}
