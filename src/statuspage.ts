import type { LiveResult } from "./providers.ts";
import { json } from "./transport.ts";
import { readIncidents, readSummary, type Incident } from "./incidents.ts";

export async function fetchSummary(base: string, now: number, stopped: () => boolean, etag?: string): Promise<LiveResult> {
  const result = await readSummary(base + "/api/v2/summary.json", now, stopped, etag);
  if (result.unchanged) return { unchanged: true, etag: result.etag };
  return { summary: result.summary, etag: result.etag };
}

/** For pages without summary.json: overall status plus the unresolved incidents from the incidents list. */
export async function fetchStatusIncidents(base: string, now: number, stopped: () => boolean, etag?: string): Promise<{ summary: { status: { indicator: string }; incidents: Incident[] }; etag?: string; unchanged?: boolean }> {
  const status = await json(base + "/api/v2/status.json", 1024, stopped);
  // OpenAI is the only caller; its incomplete responses fail the check without an immediate retry.
  const data = await readIncidents(base + "/api/v2/incidents.json", now, stopped, etag, 1);
  return {
    summary: { status: status.status, incidents: data.incidents },
    etag: data.etag,
    unchanged: data.unchanged,
  };
}
