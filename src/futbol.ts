import { conditionalFetch, retry, streamBytes } from "./transport.ts";
import type { Summary } from "./status.ts";

/** Count non-empty lines in the published list without decoding or retaining addresses. */
export function fetchFutbol(url: string, _now: number, stopped: () => boolean, etag?: string): Promise<{ summary?: Summary; etag?: string; unchanged?: boolean }> {
  return retry(async () => {
    if (stopped()) throw new Error("Stopped");
    const result = await conditionalFetch(url, etag);
    if (result.unchanged) return { unchanged: true, etag: result.etag };
    let count = 0;
    let hasData = false;
    await streamBytes(result.response, chunk => {
      const len = chunk.length;
      for (let i = 0; i < len; ) {
        if (hasData) {
          const nl = chunk.indexOf(10, i);
          if (nl === -1) return;
          count++;
          hasData = false;
          i = nl + 1;
        } else {
          const byte = chunk[i++];
          if (byte > 32) hasData = true;
        }
      }
    }, stopped, true);
    if (hasData) count++;
    return {
      summary: { status: { indicator: count ? "major" : "none" }, count, incidents: [] },
      etag: result.response.headers.get("etag") ?? undefined,
    };
  });
}
