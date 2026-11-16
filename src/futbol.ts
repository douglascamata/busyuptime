import { retry, streamBytes } from "./transport.ts";
import type { Summary } from "./status.ts";

/** Count non-empty lines in the published list without decoding or retaining addresses. */
export function fetchFutbol(url: string, _now: number, stopped: () => boolean): Promise<{ summary: Summary }> {
  return retry(async () => {
    let count = 0;
    let hasData = false;
    await streamBytes(url, chunk => {
      for (const byte of chunk) {
        if (byte === 10) {
          if (hasData) count++;
          hasData = false;
        } else if (byte > 32) hasData = true;
      }
    }, stopped, true);
    if (hasData) count++;
    return { summary: { status: { indicator: count ? "major" : "none" }, count, incidents: [] } };
  });
}
