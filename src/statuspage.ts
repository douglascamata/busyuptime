import type { Summary, History } from "./status.ts";
import { json } from "./transport.ts";
import { readIncidents, type Incident } from "./incidents.ts";

export async function fetchSummary(base: string, now: number, stopped: () => boolean, withHistory = false): Promise<{ summary: Omit<Summary, "incidents"> & { incidents: Incident[] }; history?: History }> {
  const status = await json(base + "/api/v2/status.json", 1024, stopped);
  const data = await readIncidents(base + "/api/v2/incidents" + (withHistory ? "" : "/unresolved") + ".json", now, stopped);
  return { summary: { status: status.status, incidents: data.incidents }, history: withHistory ? data.history : undefined };
}

export async function fetchHistory(base: string, now: number, stopped: () => boolean, cached?: History | null) {
  return (await readIncidents(base + "/api/v2/incidents.json", now, stopped, false, cached)).history;
}
