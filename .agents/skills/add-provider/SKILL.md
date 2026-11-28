---
name: add-provider
description: >-
  Use this skill when adding a new status provider to Uptime for the BUSY Bar.
  Enforces embedded JerryScript performance limits, mandatory HTTP caching and
  conditional requests, live-only reads, bounded streaming, BUSY Bar
  volumetric icons, and fixture-backed tests.
---

# Add a Status Provider to Uptime

Add a new cloud or developer service provider to `io.github.douglascamata.uptime` while respecting the BUSY Bar's severely constrained MCU and embedded JerryScript 3.0.0 runtime.

## 1. Hardware & JerryScript Performance Constraints (Read First)

The BUSY Bar runs JavaScript on an embedded microcontroller in JerryScript 3.0.0 with a **128 KiB total heap** (which holds **all compiled bytecode, string literals, closures, and runtime allocations**):

- **Minimize permanent bytecode size:** Reuse shared streaming helpers (`JsonObjectArrayStream`, `makeKeyFilter`, `skipQuoted` in `src/incidents.ts` and `conditionalFetch`, `streamBytes`, `retry` in `src/transport.ts`). Never duplicate JSON scanners across adapters.
- **Avoid per-byte JS loops over large bodies:** Per-byte JS scanning over ~500 KB takes >30 s on the bar and stalls wheel input. Always jump over discarded prose/fields using native `Uint8Array.prototype.indexOf(...)` (C `memchr` inside JerryScript) and `skipQuoted(...)`.
- **Reuse scratch buffers:** Do not allocate a new `Uint8Array` or large temporary string on every 2 KiB chunk. Pre-allocate a single reusable buffer (e.g. `new Uint8Array(1024)`).
- **Avoid unnecessary byte-to-text decoding:** Decode only the retained fields (`byteText(...)` in <=512-byte slices), never entire responses. Never use `response.json()` or `response.text()` on feeds larger than 1 KiB.
- **JerryScript 3.0.0 compatibility:** No ES2021+ methods such as `String.prototype.replaceAll`, no Node/browser globals (`fs`, `Buffer`, `window`), no runtime npm dependencies, and no complex regexes over JSON strings (these caused device reboots).
- **Strict memory budgets:**
  - Single status payload: `<= 1 KiB`
  - Single parsed incident record (after discarding prose): `<= 8 KiB`
  - Total retained active incidents per provider: `<= 4 KiB` (cap multi-service component lists, e.g. 6 max)
  - Single XML `<item>` / `<entry>` buffer: `<= 16 KiB`

## 2. Inspect Real Live Feeds Before Designing the Adapter

Probe the provider's real public endpoints first (never guess schemas or headers). Check:
- Exact URL, HTTP status, `Content-Type`, and charset (watch out for UTF-16BE/LE like AWS).
- Total uncompressed payload size (`Accept-Encoding: identity`).
- **Cache validators:** `ETag` (`If-None-Match`) and `Last-Modified` (`If-Modified-Since`) — test whether the server actually returns `304 Not Modified`.
- **Document completeness markers:** Closing `]` / `}` / `</rss>` / `</feed>`, declared count sentinel, or `Content-Length` (firmware 1.3.1 can truncate HTTPS responses before the final bytes).

## 3. Caching and Live Reads (Mandatory)

Uptime shows live status only. A provider has one `read` adapter and no history adapter.

- Always use `conditionalFetch(url, validator, header)` in `src/transport.ts` (`"If-None-Match"` for `ETag`, `"If-Modified-Since"` for `Last-Modified`).
- Return the response's validator as `etag`; `src/main.ts` keeps it in memory and sends it on the next check once a status exists.
- **Return a validator only after a complete, validated parse succeeds.** Never return one from a truncated or failed response.
- On `304 Not Modified`, return `{ unchanged: true, etag }`; `conditionalFetch` cancels the body and the app keeps the current status.
- Prefer the lightest endpoint that lists active incidents (e.g. Statuspage `/api/v2/summary.json`, AWS `/public/currentevents`, Azure `/en-us/status/feed/`). Stream large lists and keep only unresolved incidents.
- Retry policy: wrap downloads in `retry(..., 3)`. Throw `IncompleteResponse` only for truncated streams; let HTTP/malformed/memory-budget errors fail immediately without retry so saved snapshots stay intact.

## 4. Register the Provider and Normalize Labels

1. Add the adapter in `src/<id>.ts` (or reuse `src/statuspage.ts` for standard Statuspage v2 feeds).
2. Register the provider in `src/providers.ts`:
   - Short `id` (lowercase) and glanceable `name` that fits line 1 of the summary in the `small` font beside the page (about 40 px).
   - Component `aliases` mapping verbose product/service names to compact labels. The detail screen shows the component on a 47 px `small` line (less beside a page such as `1/3`) and cuts longer names with `.`.
   - `read` adapter (the build automatically generates the `Enabled` and `Refresh` settings in `src/appmeta/settings.json`).
3. Keep all provider-specific parsing in the adapter — never put provider-specific logic in `src/screens.ts`.

## 5. Create BUSY Bar Volumetric Icons & Workshop Metadata

Follow the BUSY Bar JavaScript app icon guidelines:
- **Canvas:** 16×16 RGBA PNG saved at `src/images/<id>.png`, **binary transparency** (alpha strictly `0` or `255`).
- **Volumetric by default:** 3 tones per color with a **top-right light source** (highlight on top/right edges, base in middle, shadow on bottom/left edges) and strong contrast against dark `#182129` / `#000000` backgrounds.
- **Filled silhouettes:** Clean, recognizable shapes filling ~12–14 px with no thin black outlines, no sub-2px visual noise, and no illegible tiny text.
- Add official reference metadata in `design-ui/providers/<id>.json` and a cached reference PNG in `design-ui/reference/<id>.png`.
- Add 2–4 volumetric alternatives in `design-ui/output/suggestions/<id>/<variant>.png` (+ matching `.json` with `name` and `description`) so the user can compare and choose in the Icon Workshop (`npm run icons` → `http://127.0.0.1:8766/`).

## 6. Fixtures, Tests, Docs, and Verification

1. Capture real feed fixtures into `tests/fixtures/` (never package fixtures into `src/`).
2. Add tests in `tests/providers.test.ts` covering:
   - Real fixture parsing across odd/small chunk boundaries.
   - Active incident cards, severity mapping, and component aliases.
   - Conditional GET (`304 Not Modified`) and returning the validator only after a complete parse.
   - Truncated responses (`IncompleteResponse`) verifying 3 immediate retries and zero partial-state leakage.
3. Update `tests/runtime.test.ts` and `tests/startup.test.ts` mock endpoints, provider counts, settings schema assertions (`enabled`/`live`), and Hold-OK refresh coverage.
4. Update `README.md`, `AGENTS.md`, `docs/providers.md`, `docs/architecture.md`, and `docs/ux.md`.
5. Verify everything and check the compiled script size:
   ```sh
   mise exec -- npm run typecheck
   mise exec -- uv run --with pillow npm test
   tar -xOf dist/io.github.douglascamata.uptime.tgz io.github.douglascamata.uptime/scripts/main.js | wc -c
   ```
   Confirm every file in `scripts/` stays well under the 256,000-byte firmware limit (and as lean as possible for the 128 KiB JerryScript heap).
