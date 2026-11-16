/** The stream ended before its document terminator or declared byte count. */
export class IncompleteResponse extends Error {}

/** Retry one parsed download, rebuilding its partial state on each attempt. */
export async function retry<T>(read: () => Promise<T>, attempts = 3): Promise<T> {
  for (;;) {
    try { return await read(); }
    catch (error) {
      if (!(error instanceof IncompleteResponse) || !--attempts) throw error;
    }
  }
}

export function checkSize(size: number, limit: number): void {
  if (size > limit) throw new Error("Exceeded memory budget");
}

export type ConditionalResult =
  | { unchanged: true; etag: string }
  | { unchanged: false; response: Response };

/** Conditional GET only. Callers own data reuse, parsing, and validator storage. */
export async function conditionalFetch(url: string, etag?: string): Promise<ConditionalResult> {
  const response = await fetch(url, etag ? { headers: { "If-None-Match": etag } } : undefined);
  if (etag && response.status === 304) {
    await response.body!.cancel();
    return { unchanged: true, etag };
  }
  return { unchanged: false, response };
}

/** Read bounded byte slices. A true callback result cancels the unused response tail. */
export async function streamBytes(source: string | Response, push: (chunk: Uint8Array) => boolean | void, stopped: () => boolean, verifyLength = false): Promise<boolean> {
  if (typeof source === "string" && stopped()) throw new Error("Stopped");
  const response = typeof source === "string" ? await fetch(source) : source;
  if (!response.ok) { await response.body!.cancel(); throw new Error(`HTTP ${response.status}`); }
  const reader = response.body!.getReader();
  let yieldAt = Date.now() + 16;
  let received = 0;
  try {
    // Plain lists lack a document terminator; require their declared byte count.
    const length = verifyLength ? response.headers.get("content-length") : null;
    if (verifyLength && (length === null || response.headers.get("content-encoding"))) throw new Error("Missing body length");
    while (!stopped()) {
      const chunk = await reader.read();
      if (stopped()) throw new Error("Stopped");
      if (chunk.done) {
        if (chunk.value) throw new Error(String(chunk.value));
        if (verifyLength && received !== Number(length)) throw new IncompleteResponse("Incomplete body");
        return false;
      }
      received += chunk.value.length;
      for (let offset = 0; offset < chunk.value.length && !stopped(); offset += 2048) {
        if (push(chunk.value.subarray(offset, offset + 2048))) return true;
        // A resolved read promise does not yield to native input events.
        if (Date.now() >= yieldAt) {
          await new Promise(resolve => setTimeout(resolve, 1));
          yieldAt = Date.now() + 16;
        }
      }
    }
    throw new Error("Stopped");
  } finally { await reader.cancel(); }
}

/** Convert only retained bytes; incident update prose never needs a string. */
export const byteText = (bytes: Uint8Array): string => String.fromCharCode.apply(null, bytes as unknown as number[]);

export function stream(url: string, push: (chunk: string) => boolean | void, stopped: () => boolean, verifyLength = false): Promise<boolean> {
  return streamBytes(url, chunk => push(byteText(chunk)), stopped, verifyLength);
}

export async function json(url: string, limit: number, stopped: () => boolean) {
  let text = "";
  await stream(url, chunk => {
    checkSize(text.length + chunk.length, limit);
    text += chunk;
  }, stopped);
  return JSON.parse(text);
}
