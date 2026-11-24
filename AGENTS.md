# AGENTS.md

Instructions for AI coding agents working on `Uptime` (`app.douglas.uptime`), a JavaScript application for the BUSY Bar. [README.md](./README.md) contains the user guide. Technical references are in `docs/`:

- [Architecture](docs/architecture.md): lifecycle, polling, storage, streaming, and resource limits.
- [UX and display layout](docs/ux.md): navigation, status rules, settings, and pixel layout.
- [Providers](docs/providers.md): adapters, feed behavior, and adding a provider.
- [Development](docs/development.md): builds, packaging, manifest, assets, and demos.
- [Verification](docs/verification.md): tests, device checks, and recorded measurements.

The app runs on the bar itself, in the firmware's embedded [JerryScript](https://compat-table.github.io/compat-table/es2016plus/#jerryscript3_0_0) runtime. It is not Node.js and not a browser.

## Platform reference

Consult https://developer.busy.app/javascript-applications.html when checking JavaScript app limits, packaging rules, heap size, and supported APIs. The documented heap default is 128 KiB; the maximum is 512 KiB. Confirm archive limits from the docs or matching firmware before stating one.

## Firmware API boundary

The BUSY Bar firmware is an external dependency of this app.

- Never modify or patch BUSY Bar firmware source code as part of work on this project. Treat the firmware repository as read-only reference material.
- If the required capability is not available in the target firmware, use a supported fallback or degrade gracefully. If neither is possible, report the missing capability and required API version; do not implement a firmware change.
- Before treating a capability as missing, check the target device at `http://<device-host>/docs` and `GET /api/version`, or inspect the matching firmware OpenAPI definitions.
- If the target firmware lacks a required capability, use a supported fallback, degrade gracefully, or report the required API version. Do not invent an endpoint or silently depend on unreleased firmware behavior.

## Entry point and lifecycle

`src/main.ts` or `src/main.js` is the entry point. The build emits it as `scripts/main.js`, the file the firmware starts. It is a script, not a module: the firmware runs it from top to bottom once, it must not export anything, and it starts the app by calling `main()` at the end.

**`main()` is not run in an infinite loop.** It is a one-time launch. The firmware does not keep the app alive because `main()` was called, and it does not restart it when `main()` returns. The app stays alive only while something the script started is still pending:

- an input listener registered with `listen("input", ...)`;
- a pending `setTimeout` or a running `setInterval`;
- a `fetch` request that has not settled yet.

When `main()` returns, the app keeps running while at least one of those remains. Once the last listener is unbound, every interval is cleared, every timeout is cleared or has fired, and every outstanding `fetch` has settled, the JavaScript process exits and the app closes. The bar takes the screen back.

That makes cleanup part of the app design, not an afterthought:

- Keep the reason the app stays alive explicit: one listener or timer per thing the app is doing.
- To quit, release everything: clear every timer, unbind every listener, and let outstanding fetches settle. There is no exit function — releasing the last handle is the exit.
- Do the same cleanup on every path that ends a mode or the app, not only in the `back` handler.
- Do not unbind the last handler from inside that handler's own callback: the process would stop while the callback is still running. Schedule it instead, as the template does with `setTimeout(unbind, 0)`.
- `listen()` accepts one handler at a time and throws if a handler is already attached. Unbind the old one before attaching another.
- Keep `main()` synchronous and start asynchronous work from it explicitly. Give every promise a rejection handler (`void work().catch(report)` or `try`/`catch`); an unhandled rejection must not be the only error path.
- Do not keep the app open with a dummy long-running timer "just in case", and never busy-wait to stay alive.

The shape of a minimal app:

```ts
function main(): void {
  const timer = setInterval(() => {
    // redraw
  }, 1000);

  const unbind = listen("input", (event) => {
    if (event.key !== "back" || event.action !== "short") return;

    clearInterval(timer);
    // The unbind is the last handle: schedule it so this callback returns first.
    setTimeout(unbind, 0);
  });
}

main();
```

## Conserve device resources

The BUSY Bar is a small embedded device. The JavaScript runtime, the web server that serves the bar's HTTP API, and the rest of the firmware share the same CPU and memory. An app that is greedy slows down the whole bar, not just itself.

### Memory

- `heap_size_kib` in `src/appmeta/manifest.json` is the entire heap for the app: 1–512 KiB, 128 KiB by default. Keep the default unless measurements show the app needs more; a larger heap takes memory from other subsystems. Prefer reducing allocations over raising the heap.
- Avoid large buffers, long-lived caches, and unbounded arrays. Keep only the state the app needs and what is currently on screen.
- Send display elements from the data you already have instead of keeping parallel copies of every frame.
- Parse only the fields you need from responses; do not retain whole payloads.
- Logging costs memory and time. Do not log inside tight loops or per-frame redraws.

### Requests and timers

- Every API call is an HTTP request handled by the device's web server. It costs CPU and memory on the bar and can be slow. Poll on human time scales (seconds or minutes), never per frame and never in a loop.
- Keep at most one display request in flight. When one is still unanswered, skip or coalesce the next update rather than queueing it.
- Retry only the incomplete parsed download: three attempts for each live download, two for independent history. Keep earlier successful downloads within that provider check; rebuild the failed download’s parser and partial data on each attempt. Keep saved status until the entire check succeeds or exhausts its attempts. Retry no other error immediately. After exhausting the attempts, use the existing backoff or history schedule. Never save partial data.
- Send only what changed. Elements are addressed by `id`, so update an element instead of redrawing the whole screen; clear removed ids once with `DisplayClear` instead of resending an empty frame.
- Run timers only while something needs updating, and clear them when the app is idle. Do not use `setInterval(..., 0)` or a `while` loop as a wait.
- Prefer coarse, aligned timers: redraw on the minute rather than every 100 ms, and refresh remote data every few minutes rather than every few seconds.
- Package images, animations and sounds with the app instead of downloading them at runtime, and keep them small. Do not decode large files into memory.

When in doubt, choose the cheaper option: a slower refresh, fewer requests, less data on screen.

## Display, input and settings

- Native settings use nested groups. Keep leaf labels short: `Live` and `History` under `Global refresh`; `Enabled`, `Live`, and optional `History` under each provider. Do not repeat the group name in leaf labels.
- The front screen is 72×16 pixels. The rear screen is 160×80 pixels. Send direct display elements from `src/main.ts`. Fonts are rendered by firmware. Never import the runtime client, layout engine, or font tables. These exceeded the original app heap. Keep the heap at 128 KiB.
- Give every element a stable `id`. The device replaces elements with the same id, so only changed elements need to be sent.
- Reuse the 18 display slots defined in `src/screens.ts`: front 3 text, 2 rectangle, 1 bitmap, 2 image, 1 animation; rear 4 text, 1 rectangle, 1 bitmap, 2 image, 1 animation. Keep every slot on the same display with the same element type. Use transparent or empty elements for unused slots. Never clear the display during navigation.
- Firmware itself clears the canvas on short Back. Invalidate the cached frame and restore all slots when Back stays within the app. Preserve this invalidation if a draw request is already in flight.
- `priority` is 1–100. Keep it at 50 unless the app deliberately needs to take the screen from another one.
- Colors are `#RRGGBBAA`.
- `listen("input", handler)` delivers `ok`, `start` and `back` with a `press`, `release`, `short`, `long` or `repeat` action, and `encoder` with a direction and a `delta` of `1` or `-1`. It returns an unbind function.
- **Use `short` as the default button action, not `press`.** `short` fires once, after a normal press and release; `press` fires immediately on key down and is followed by `short` on release, so treating `press` as a tap reacts before the gesture is complete and can double-fire. Use `long` and `repeat` for hold gestures, and `press`/`release` only when the down and up edges matter.
- Native settings are generated into `src/appmeta/settings.json` by `script/build_settings.ts` during the build. Every provider gets an enabled toggle, on by default. Provider adapters determine which interval overrides are shown. Read settings once after the first frame, before loading provider caches or polling. Filter disabled providers out of runtime state; retain their disk caches. All-off mode shows OFF and clears timers; Back still quits. A one-launch demo includes its replay provider regardless of the toggle. Provider display defaults to Logo; Name uses native bounce animations generated by `script/build_names.py`. Only overflow moves; fitting names use one frame. Every animation requires a `default` section. Fonts are build-only assets; never import them into runtime code. Reopen the app to apply a change. Do not add a JS animation timer. Provider definitions live in `src/providers.ts`; GitHub, OpenAI, Anthropic, Futbol, Jira, AWS, Azure, and GCP are enabled by default. Provider logos use `src/images/<id>.png`.
- Summary shows the confirmed-issue position/count to the right of UPTIME only when more than one provider has issues, and the selected provider’s incident count below. Its wheel skips healthy, checking, stale, offline, and disabled providers; automatic rotation still surfaces unknown states. Opening history follows the displayed provider. Summary shows `CHECKING...` while loading, a green check for `ALL UP`, an amber `?` for `STALE`, a red `×` for `OFFLINE`, and a muted gray `×` for `OFF`, plus the blue 3×3 refresh square at (69, 2) on the front and a white 6×6 square at (146, 8) on the rear while live checks run.
- A short OK press keeps incident-card browsing behavior in history and refreshes live status in summary. Holding OK in history refreshes the selected provider’s live data and independent history through the one polling worker. Coalesce repeated holds for the active provider. The front blue 3×3 refresh square sits at (69, 2), mirrored on the rear at (146, 8) (and by `REFRESHING...` when card browsing uses the rear rectangle slot), and mirrored in text mode by the incident-card status square at (69, 11); both front squares have a two-pixel outer vertical margin. In logo mode, keep the status square at (69, 6), with one empty row below the refresh indicator. The name viewport is 24×6 pixels at (48, 5), between the indicators. Center fitting names by their visible pixels; only overflowing names bounce. It uses an existing rectangle slot and no animation timer.
- Back screens never use the `tiny` font on visible text: use `small` (all caps) for captions and timestamps, `bold` for headings/card titles/Futbol IP counts, and `normal` for secondary body copy. Rear history mirrors the live status label or Futbol IP count, refresh state, and actionable retry hints when stale or offline.
- Register input and draw before starting remote work. Fetch current status sequentially, then older history. Read bounded 2 KiB byte slices. Scan incident JSON before converting retained fields to text; discard update prose and, for history-only reads, component metadata. Yield after a 16 ms work budget; resolved promises alone do not yield to native events. Avoid complex regexes over JSON strings: these restarted firmware during device probes.
- `conditionalFetch(url, etag?)` in `src/transport.ts` sends a conditional GET and returns either `unchanged: true` after releasing a 304 response, or `unchanged: false` with the untouched response. It stores no data or validators and adds no retries. Callers own HTTP error handling, parsing, cache validity, and persistence. Independent Statuspage history uses ETags from fully parsed responses. Persist the validator in the same history snapshot. A 304 reuses the chart and advances its check time. Live observations preserve the validator within the same UTC day. A new UTC day requires a full read to rebuild the daily window. Never publish a validator from an incomplete response.
- OpenAI component lookup cancels the Atom reader after complete entries for all active incidents. Never publish a partial active entry or require unrelated history to finish before publishing live data.
- Futbol reads the all-operator plain IP list, verifies Content-Length, and counts non-empty lines directly from bytes without decoding text or parsing addresses. It reports IP counts through `Summary.count` and `Provider.unit`, without inventing incident dates or timed cards. During confirmed issues, its front history header uses a red font-rendered `!` and white IP-count text as one centered line, with both lines centered at x=24 across the full left panel and no separate alert image; large counts put the unit on a second line and move history to y=12. Stale and offline labels replace the count. It builds history from local observations and has no separate history setting.
- The front history strip has three rows: matching precomputed glow above and below the full status color. Keep each day one column wide with no gaps. Center the front strip around x=24 and the rear strip around x=53; odd widths may have a one-pixel margin difference. The monochrome rear chart keeps its existing shades.
- The daily view uses a dark provider panel at (48, 0), 24×16, with no underline. Center each 16×16 logo canvas at (52, 0); the indicator column begins at x=69. Without an incident card, show the live status icon at (4, 1) and label at (14, 2) above the history at y=10 (`CHECKING...` centers at x=24, y=2 without a `?` icon). Cards center both front text lines independently at x=24 with native `top_mid` alignment, at y=0 and y=6. They keep history at y=12. The status square is at (69, 11) in text mode and (69, 6) in logo mode. Card browsing uses a text marker; the two front rectangle slots hold the panel and refresh indicator. Draw the panel at z-index 0 and content at 1.
- `script/demo_daily.py --load` builds the separate option-3 design demo from saved history. Its health and refresh are simulated; it never writes production snapshots. It keeps the 18 slots and gives overlapping panel elements explicit z-indexes.
- Local toolchain: use `mise` for the Node runtime (matching `.nvmrc` / `package.json` `engines.node`) and `uv` with Pillow for Python scripts (`mise exec -- uv run --with pillow npm test`, `mise exec -- uv run --with pillow npm run icons`, `uv run --with pillow python3 script/build_icons.py`).
- Provider PNGs in `src/images/<id>.png` are the canonical current artwork. The app and build read these files directly. `npm run icons` starts the local development editor, which can save these files and show original references. Custom 16×16 or 72×16 drawings are named PNGs under `design-ui/output/custom/`; never package them into the app. The workshop discovers providers from `src/providers.ts`, optional metadata from `design-ui/providers/<id>.json`, and optional alternatives from `design-ui/output/suggestions/<id>/*.png`. Startup and build only read artwork; never regenerate or overwrite current logos, suggestions, or custom drawings. `script/build_icons.py` builds status glyphs only and must never write logos. Only explicitly running `python3 script/build_uptime.py` may regenerate the large/rear Uptime logos, when a logo change is intended. The small front logo is the canonical, hand-edited `src/appmeta/icon_front_8x8.png`; generators must preserve it.
- Providers own their data adapter, logo, display labels, and component aliases. Screens must not contain provider-specific parsing rules.

## Code rules

- Keep local agent artifacts under `.agents/` in task subfolders (Git ignores `.agents/*` except tracked workspace skills under `.agents/skills/`). Keep the helper UI in `design-ui/`. Its saved drawings and alternatives belong in the ignored `design-ui/output/` folder.
- Firmware limits each script file to 250 KiB (256,000 bytes). The runtime test checks the compiled `scripts/main.js` against this limit. See [the firmware constant](https://github.com/busy-app/busybar-firmware/blob/1.3.1/applications/services/js_runner/js_runner_types.h#L22).
- Prefer readable code over reducing script size. Do not sacrifice readability for size below 95% of the firmware limit (243,200 bytes). At or above that threshold, review size reductions before making readability tradeoffs. The 95% threshold is not a test failure limit.
- The runtime is not Node.js and not a browser: no `fs`, `path`, `process`, `document` or `window`. `console`, `fetch` with `Request`/`Response`/`Headers`/`URL`, timers, `localStorage`, `Date`, `JSON` and standard ECMAScript are available.
- `localStorage` persists small values per app, but every `setItem` rewrites the whole store to flash. Save one compact snapshot after a successful refresh. Preserve its check time and history refresh time across launches. Never save demo data or incomplete responses.
- `src/` is the app and the only folder the build scans. The entry point must stay named `main.ts` or `main.js`.
- TypeScript is strict when the app is written in `.ts`; run `npm run typecheck`. The entry point may be plain JavaScript (`src/main.js`) instead.
- No runtime dependencies. Use type-only imports from `@busy-app/busy-lib`. The device fonts and native HTTP APIs supply everything needed.
- Never edit `dist/`; it is generated by `npm run build`.
- Report failures with `console.error` and a stable app prefix, and keep one failed request from stopping timers or input handling.
- Put resources under `src/images`, `src/animations` and `src/sounds` in the formats the bar reads (`.png`/`.image`, `.anim`, `.snd`). Other formats are packaged into `resources/` and cannot be displayed by the bar.
- Keep this file, `README.md`, and the relevant guides in `docs/` accurate when conventions change.

## Before finishing

Run `npm run typecheck` and `npm test`, then check:

- [ ] The app quits cleanly when `back` (or the app's quit action) is used: no timer or listener outlives it.
- [ ] No path leaks an interval, timeout or listener; errors do not leave timers running.
- [ ] Memory use is bounded: no unbounded caches, buffers or per-frame copies.
- [ ] Button activation uses `short`, not `press`; holds use `long` and `repeat`.
- [ ] Requests are infrequent and do not pile up; failures back off instead of retrying in a tight loop.
- [ ] Frames send only changed elements and are redrawn only when something visible changes.
- [ ] `src/appmeta/manifest.json` has a valid `id`, `name` and semver `version`, and `api_version` is no higher than needed.
