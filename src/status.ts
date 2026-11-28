export const [ALL_UP, ISSUES, CHECKING] = ["ALL UP", "ISSUES", "CHECKING"];
export const STALE_MS = 15 * 60_000;
export type Level = 0 | 1 | 2;
export interface Current {
  level: Level; incidents: number; checkedAt: number;
  affected: { name: string; startedAt: number; endedAt?: number }[];
  /** Scheduled maintenance with no active incident; level stays 1. */
  maintenance?: boolean;
}

const LEVELS: Record<string, Level> = { none: 0, minor: 1, major: 2, critical: 2, maintenance: 1 };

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

export function applySummary(data: Summary, now: number, replay = false): Current {
  let level = LEVELS[data.status.indicator];
  if (level === undefined) throw new Error("Invalid status response");
  const active = data.incidents.filter(i => replay || (i.status !== "resolved" && i.status !== "postmortem"));
  const affected: Current["affected"] = [];
  for (const incident of active) {
    const impact: Level = LEVELS[incident.impact] || 1;
    level = Math.max(level, impact) as Level;
    const start = Date.parse(incident.started_at ?? incident.created_at ?? "");
    if (!Number.isFinite(start)) throw new Error("Invalid incident date");
    const endedAt = replay ? (incident.resolved_at ? Date.parse(incident.resolved_at) : now) : undefined;
    const services = incident.components ?? [];
    for (const service of services) affected.push({ name: service.name, startedAt: start, endedAt });
  }
  const current: Current = { level, incidents: data.count ?? active.length, checkedAt: now, affected };
  if (data.status.indicator === "maintenance" && !active.length) current.maintenance = true;
  return current;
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

