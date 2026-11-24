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
export async function conditionalFetch(url: string, etag?: string, header = "If-None-Match"): Promise<ConditionalResult> {
  const response = await fetch(url, etag ? { headers: { [header]: etag } } : undefined);
  if (etag && response.status === 304) {
    await response.body!.cancel();
    return { unchanged: true, etag };
  }
  return { unchanged: false, response };
}

const READ_TIMEOUT_MS = 30_000;
const MAX_VERIFIED_BYTES = 1_048_576;
let drawWait: (() => Promise<void> | undefined) | undefined;
let cancelActiveRead: (() => void) | undefined;

/** Register a UI draw gate so background streams pause while a display draw is in flight. */
export function setDrawWait(wait?: () => Promise<void> | undefined): void {
  drawWait = wait;
}

/** Cancel any in-flight stream read immediately (e.g., on quit). */
export function abortActiveStream(): void {
  cancelActiveRead?.();
}

/** Read bounded byte slices. A true callback result cancels the unused response tail. */
export async function streamBytes(source: string | Response, push: (chunk: Uint8Array) => boolean | void, stopped: () => boolean, verifyLength = false, readTimeoutMs = READ_TIMEOUT_MS): Promise<boolean> {
  if (typeof source === "string" && stopped()) throw new Error("Stopped");
  const response = typeof source === "string" ? await fetch(source) : source;
  if (!response.ok) { await response.body!.cancel(); throw new Error(`HTTP ${response.status}`); }
  const reader = response.body!.getReader();
  let workMs = 0;
  let received = 0;
  const readChunk = (): Promise<ReadableStreamReadResult<Uint8Array>> =>
    new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (cancelActiveRead === abort) cancelActiveRead = undefined;
        fn();
      };
      const abort = () => done(() => {
        void reader.cancel().catch(() => {});
        reject(new Error(stopped() ? "Stopped" : "Read timeout"));
      });
      const timer = setTimeout(abort, readTimeoutMs);
      cancelActiveRead = abort;
      reader.read().then(
        chunk => done(() => resolve(chunk)),
        error => done(() => reject(error)),
      );
    });
  try {
    // Plain lists lack a document terminator; require a valid declared byte count.
    const length = verifyLength ? response.headers.get("content-length") : null;
    if (verifyLength && (length === null || !/^\d+$/.test(length.trim()) || response.headers.get("content-encoding"))) {
      throw new Error("Missing body length");
    }
    const expectedLength = verifyLength ? Number(length) : 0;
    if (verifyLength) checkSize(expectedLength, MAX_VERIFIED_BYTES);
    while (!stopped()) {
      const pendingDraw = drawWait?.();
      if (pendingDraw) {
        await pendingDraw;
        workMs = 0;
        if (stopped()) throw new Error("Stopped");
      }
      const readAt = Date.now();
      const chunk = await readChunk();
      if (stopped()) throw new Error("Stopped");
      if (chunk.done) {
        if (chunk.value) throw new Error(String(chunk.value));
        if (verifyLength && received !== expectedLength) throw new IncompleteResponse("Incomplete body");
        return false;
      }
      // Blocking on socket I/O already returned control to the native event loop.
      if (Date.now() - readAt >= 4) workMs = 0;
      const value = chunk.value;
      const len = value.length;
      received += len;
      if (verifyLength) checkSize(received, MAX_VERIFIED_BYTES);
      for (let offset = 0; offset < len && !stopped(); offset += 2048) {
        const activeDraw = drawWait?.();
        if (activeDraw) {
          await activeDraw;
          workMs = 0;
          if (stopped()) throw new Error("Stopped");
        }
        const slice = offset === 0 && len <= 2048 ? value : value.subarray(offset, offset + 2048);
        const start = Date.now();
        if (push(slice)) return true;
        workMs += Date.now() - start;
        // A resolved read promise does not yield to native input events.
        if (workMs >= 16) {
          await new Promise(resolve => setTimeout(resolve, 1));
          workMs = 0;
        }
      }
    }
    throw new Error("Stopped");
  } finally { await reader.cancel(); }
}

/** Convert retained bytes in <=512-byte slices to cap JerryScript's apply() argument buffer. */
export function byteText(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len <= 512) return String.fromCharCode.apply(null, bytes as unknown as number[]);
  let out = "";
  for (let i = 0; i < len; i += 512) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 512) as unknown as number[]);
  }
  return out;
}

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
