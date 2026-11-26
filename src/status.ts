export const [ALL_UP, ISSUES, CHECKING] = ["ALL UP", "ISSUES", "CHECKING"];
export const DAY_MS = 86_400_000;
// One daily column, with four pixels of padding around the front chart.
export const HISTORY_DAYS = 39;
export const STALE_MS = 15 * 60_000;
export type Level = -1 | 0 | 1 | 2;
export interface History { firstDay: number; days: Level[]; etag?: string }
export interface Current {
  level: Level; incidents: number; checkedAt: number;
  affected: { name: string; startedAt: number; endedAt?: number }[];
  /** Scheduled maintenance with no active incident; level stays 1. */
  maintenance?: boolean;
}
export const utcDay = (time: number): number => Math.floor(time / DAY_MS);

const LEVELS: Record<string, Level> = { none: 0, minor: 1, major: 2, critical: 2, maintenance: 1 };
const DAY_CHARS = ".012";

/** Compact 39-day storage encoding; decode accepts legacy integer arrays too. */
export function encodeDays(days: Level[]): string {
  let out = "";
  for (let i = 0; i < days.length; i++) out += DAY_CHARS[days[i] + 1] ?? ".";
  return out;
}

export function decodeDays(raw: unknown): Level[] {
  if (typeof raw === "string") {
    const out: Level[] = new Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      const idx = DAY_CHARS.indexOf(raw[i]);
      out[i] = (idx === -1 ? -1 : idx - 1) as Level;
    }
    return out;
  }
  return Array.isArray(raw) ? raw as Level[] : [];
}

export function dailyDots(history: History | null, now: number): Level[] {
  const first = utcDay(now) - HISTORY_DAYS + 1;
  const out: Level[] = new Array(HISTORY_DAYS);
  const src = history?.days;
  const offset = history ? first - history.firstDay : 0;
  for (let i = 0; i < HISTORY_DAYS; i++) {
    const idx = offset + i;
    out[i] = src && idx >= 0 && idx < src.length ? src[idx] : -1;
  }
  return out;
}

/** A validator covers the daily values computed for its original UTC window. */
function rollHistory(old: History | null, now: number, validated = old): History {
  const firstDay = utcDay(now) - HISTORY_DAYS + 1;
  return { firstDay, days: dailyDots(old, now), etag: validated?.firstDay === firstDay ? validated.etag : undefined };
}

/** Advance a cached live status on HTTP 304 without re-parsing the remote body. */
export function touchCurrent(current: Current, old: History | null, now: number): { current: Current; history: History } {
  const history = rollHistory(old, now);
  history.days[HISTORY_DAYS - 1] = Math.max(history.days[HISTORY_DAYS - 1], current.level) as Level;
  return { current: { ...current, checkedAt: now }, history };
}

export function mergeHistory(old: History | null, fresh: History, now: number): History {
  const history = rollHistory(old, now, fresh);
  const { firstDay, days } = history;
  for (let i = 0; i < days.length; i++) {
    days[i] = Math.max(days[i], fresh.days[firstDay + i - fresh.firstDay] ?? -1) as Level;
  }
  return history;
}

/** Saved status keeps its label; age only adds the amber stale marker. */
export function summaryLabel(current: Current | null): string {
  if (!current) return CHECKING;
  return current.level === 0 ? ALL_UP : ISSUES;
}

/** Last successful check is older than max(15 min, 3 live intervals). */
export function staleAt(current: Current, liveMs = 5 * 60_000): number {
  return current.checkedAt + Math.max(STALE_MS, 3 * liveMs);
}

export function isStale(current: Current | null, now: number, liveMs = 5 * 60_000): boolean {
  return !!current && now >= staleAt(current, liveMs);
}

export interface Summary {
  /** Providers without timed incidents can report a count, such as blocked IPs. */
  count?: number;
  status: { indicator: string };
  incidents: {
    name: string; impact: string; status: string; started_at?: string; created_at?: string;
    resolved_at?: string | null; components?: { name: string }[];
  }[];
}

export function applySummary(data: Summary, old: History | null, now: number, replay = false): { current: Current; history: History } {
  let level = LEVELS[data.status.indicator];
  if (level === undefined) throw new Error("Invalid status response");
  const active = data.incidents.filter(i => replay || (i.status !== "resolved" && i.status !== "postmortem"));
  const affected: Current["affected"] = [];
  const history = rollHistory(old, now);
  for (const incident of active) {
    const impact: Level = LEVELS[incident.impact] || 1;
    level = Math.max(level, impact) as Level;
    const start = Date.parse(incident.started_at ?? incident.created_at ?? "");
    if (!Number.isFinite(start)) throw new Error("Invalid incident date");
    const endedAt = replay ? (incident.resolved_at ? Date.parse(incident.resolved_at) : now) : undefined;
    const services = incident.components ?? [];
    for (const service of services) affected.push({ name: service.name, startedAt: start, endedAt });
    const startDay = utcDay(start);
    for (let i = Math.max(0, startDay - history.firstDay); i < HISTORY_DAYS; i++) {
      history.days[i] = Math.max(history.days[i], impact) as Level;
    }
  }
  history.days[HISTORY_DAYS - 1] = Math.max(history.days[HISTORY_DAYS - 1], level) as Level;
  const current: Current = { level, incidents: data.count ?? active.length, checkedAt: now, affected };
  if (data.status.indicator === "maintenance" && !active.length) current.maintenance = true;
  return { current, history };
}

export function sanitizeName(value: string): string {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      return value.replace(/[^\x20-\x7E]+/g, " ");
    }
  }
  return value;
}

export function incidentCard(service: Current["affected"][number], now: number): { name: string; duration: string } {
  const minutes = Math.max(0, Math.floor(((service.endedAt ?? now) - service.startedAt) / 60_000));
  const duration = minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${minutes % 60 ? minutes % 60 + "m" : ""}`;
  const name = sanitizeName(service.name);
  return { name: name.length > 9 ? name.slice(0, 8) + "." : name, duration };
}

