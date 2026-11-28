# Architecture

Uptime runs on the BUSY Bar in the firmware's embedded JerryScript runtime.
It has no runtime client library, layout engine, or font tables.
The firmware supplies HTTP, display rendering, input, timers, and storage.

## Source map

| File | Responsibility |
| --- | --- |
| `src/main.ts` | App state, startup, polling schedule, storage, navigation, and display requests |
| `src/providers.ts` | Provider registry, component aliases, and normalized labels |
| `src/status.ts` | Shared data types, live status, staleness, and incident cards |
| `src/refresh.ts` | Global and provider refresh interval |
| `src/statuspage.ts` | Shared Statuspage live adapter |
| `src/openai.ts` | OpenAI incident and component adapter |
| `src/futbol.ts` | Blocked-IP list adapter |
| `src/aws.ts` | AWS Health Dashboard UTF-16/UTF-8 streaming event adapter |
| `src/azure.ts` | Azure RSS live feed adapter |
| `src/gcp.ts` | Google Cloud Service Health streaming incident adapter |
| `src/incidents.ts` | Bounded streaming incident parsing |
| `src/transport.ts` | HTTP streams, size limits, incomplete-download retries, and conditional GET |
| `src/screens.ts` | Display elements from normalized data |

Paths in this guide are relative to the repository root.
See [providers](providers.md) for adapter contracts and [UX](ux.md) for screen behavior.

## Startup and lifecycle

`src/main.ts` builds into `scripts/main.js`, which imports the app's other modules from `scripts/`. The firmware runs it once.
It calls synchronous `main()` at the end. The entry point exports nothing.
The app stays alive while an input listener, timer, or fetch remains pending.

Startup draws the screen and registers input before any remote request. After local settings load, saved current status appears for enabled providers. Disabled providers never enter the polling queue. Their original check times stay intact. Fresh snapshots skip network work until due. Old snapshots keep their status, dimmed as stale, until a check succeeds. Wheel and screen navigation read this state and never start a request. Hold OK on a provider page to request an explicit refresh.

Settings are read once after the first frame. A failed read uses the defaults.
If every provider is disabled, the app shows OFF and clears its polling and display timers.
The input listener remains so Back can quit.

Quit clears timers and releases the input listener. In-flight responses settle before exit.

The last input listener is released with `setTimeout(unbind, 0)`.
This lets the current callback return before the process exits.
Each asynchronous entry point handles its errors with the stable app prefix.

## Polling and failures

Uptime reads live status only; it fetches and keeps no incident history. Checks default to every 5 minutes. The global Refresh setting and each provider's override control the interval.

One polling worker runs at a time. A separate display request can run alongside it.
Manual refresh uses the same worker. Repeated holds for the active provider reuse its request.

Only incomplete parsed downloads get immediate retries: three attempts. Each attempt rebuilds the failed download's parser and partial data.
Earlier successful downloads remain available within that provider check.
Saved data stays visible until the whole check succeeds or exhausts its attempts.
HTTP, timeout, memory-limit, and malformed-data errors get no immediate retry.
OpenAI gets one attempt per download: a cut-off incident list or Atom feed fails the check.

After live attempts fail, the next check waits 30 seconds. This delay doubles on each
failure, up to 30 minutes. A successful check resets the failure count.
A failed provider does not block the others. Failure delays are separate from normal refresh intervals.

Status becomes stale after three configured live-check intervals, with a 15-minute minimum (`isStale` in `src/status.ts`). Stale is a flag, not a label: the last known status and incident cards stay on screen and gain an amber marker. A failed live check changes nothing on screen until its data reaches that age. A provider that has never loaded keeps showing CHECKING.

## Data and storage

Adapters return `Summary` data: status, active incidents, and an optional count for providers without timed incidents.
`applySummary` derives the current status and affected-service cards.
Provider aliases are resolved before data reaches the screens.

Save a compact snapshot after each successful check: current status, affected components and check time. Incomplete responses and demo data never replace saved snapshots.

Each provider has a separate storage key, `<id>-status-v1`. AWS also records its Middle East filter, so changing that setting discards the saved status instead of showing one built with the other filter.
Disabled providers keep their disk caches but do not load them into runtime state.
Each `localStorage.setItem` rewrites the app's store to flash, so saves stay compact.

## Conditional requests

Every adapter supports in-memory validators (`If-None-Match`, or `If-Modified-Since` for GCP's `Last-Modified`). The validator from the last complete response is sent on the next check once a status exists; a `304 Not Modified` keeps the current status and only advances its check time. Changed responses are parsed before replacing the validator, and failed responses keep it. Validators are not saved, so the first check after launch downloads in full.

`conditionalFetch(url, etag?)` in `src/transport.ts` handles the HTTP condition only. It releases a 304 response and returns `{ unchanged: true, etag }`. All other responses return as `{ unchanged: false, response }` for caller-owned error handling and streaming. The helper stores no response, parsed data, or ETag. Callers decide which validator to supply and save a new one only after parsing succeeds. Retry rules and refresh schedules stay with their existing callers.

## Streaming and memory

App heap stays at **128 KiB**. Firmware supports up to 512 KiB.

Firmware limits each script file to **250 KiB (256,000 bytes)**. Tests check every compiled file in `scripts/` against this limit. Prefer readability over smaller code below 95% of the limit (243,200 bytes). See [the firmware constant](https://github.com/busy-app/busybar-firmware/blob/1.3.1/applications/services/js_runner/js_runner_types.h#L22).

Use native HTTP streams with bounded 2 KiB byte slices. Yield to input handling after a 16 ms work budget. Avoid complex regular expressions over JSON strings: during device probes they restarted the firmware. The incident parser scans bytes with a switch and jumps over quoted spans with native array searches. It converts only retained fields to text. Update prose is discarded. No full incident list is retained.

Status JSON is limited to 1 KiB. The shared incident parser retains at most 8 KiB for one record after discarding unused arrays. Retained active incident records have a combined 4 KiB budget, including OpenAI component enrichment. OpenAI component-feed entries have a 16 KiB bound. Oversized responses close their streams and report failure.

OpenAI's full incidents.json is streamed to find unresolved incidents. Statuspage lists can be hundreds of kilobytes, so do not replace the stream parser with response.json() or response.text().
Live incidents keep one normalized start timestamp.

The initial version exceeded its heap while loading font and client code. Those dependencies remain removed. Device profiling also found expensive per-byte conversion and per-character parsing. Native conversion and span scanning shorten those CPU stalls without raising the heap.

## Display updates

Display payloads must stay below 4 KB.

Static cards update once every four seconds while visible, or when the wheel selects a different card. No animation frame timer.

Reuse 17 fixed display slots (`SLOT_COUNT`), with stable text, rectangle, bitmap, image, and animation types. With several cards, each card change also resends the 1×14 scrollbar bitmap. Each screen change is one request. Never empty the display during navigation.

Firmware clears its canvas on Back. Uptime restores the whole frame after that button; other updates send only changed elements.

`main.ts` compares serialized elements with the last successful frame.
It coalesces redraws while a display request is in flight.
Back invalidation survives an in-flight draw, so the next draw restores every slot.
See [display layout](ux.md#display-layout) for slot types, positions, and layers.

## Firmware stream limitation

Firmware 1.3.1 exposes AbortController as a stub. Cancel native response readers instead.

Firmware 1.3.1 can discard the final decrypted bytes of an HTTPS response.
Its Mongoose socket reader can close the connection too early.
The device and pinned upstream library reproduced this: 35,688 of 36,258 bytes arrived.
The final 570 bytes stayed inside TLS. The upstream fixed reader delivered all bytes.
The original investigation reported that the firmware fix was not installed on the test bar.
Local evidence is in `.agents/diagnostics/tls-close/README.md`; Git ignores that path.

Adapters reject incomplete incident lists and retain saved data.
OpenAI component lookup cancels its reader after complete Atom entries for every active incident.
A missing or cut-off active entry fails the check. Older entries need not finish first.
The retry policy above discards partial records and reuses completed downloads within the check. OpenAI does not retry.
Partial data is never treated as healthy.

See [verification](verification.md) for the host regression and device checks.
Firmware is an external dependency. This project does not modify it.

## References

- [BUSY Bar JS runtime and limits](https://developer.busy.app/javascript-applications.html)
- [Firmware script-size limit](https://github.com/busy-app/busybar-firmware/blob/1.3.1/applications/services/js_runner/js_runner_types.h#L22)
- [Firmware 1.3.1 stream implementation](https://github.com/busy-app/busybar-firmware/blob/1.3.1/applications/services/js_runner/js_readable_stream.c)
- [Firmware 1.3.1 stub APIs](https://github.com/busy-app/busybar-firmware/blob/1.3.1/applications/services/js_runner/js_stubs.c)
