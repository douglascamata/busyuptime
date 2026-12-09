# AGENTS.md

How AI coding agents should work on `Uptime` (`io.github.douglascamata.uptime`), a JavaScript application for the BUSY Bar. The app runs on the bar itself, in the firmware's embedded [JerryScript](https://compat-table.github.io/compat-table/es2016plus/#jerryscript3_0_0) runtime. It is not Node.js and not a browser.

This file covers how to behave. **What the app does** is documented in `docs/`. Read the relevant guide before changing behaviour, and keep it accurate when behaviour changes:

- [Architecture](docs/architecture.md): lifecycle, polling, retries, storage, streaming, and resource limits.
- [UX and display layout](docs/ux.md): navigation, status rules, settings, stale marker, and pixel layout.
- [Providers](docs/providers.md): adapters, feed behaviour, and adding a provider.
- [Development](docs/development.md): toolchain, builds, packaging, settings and name generation, artwork, and demos.
- [Verification](docs/verification.md): tests, device checks, and recorded measurements.

[README.md](./README.md) is the GitHub user guide, [DESCRIPTION.md](./DESCRIPTION.md) is the BUSY Apps Catalog description, and [CONTRIBUTING_GUIDE.md](./CONTRIBUTING_GUIDE.md) is the developer onboarding guide.

## Design guidelines

Follow the official [BUSY Bar JavaScript app design guidelines](https://github.com/busy-app/busybar-firmware/blob/dev/applications_js/AGENTS.md#design-guidelines) (principles, screens, spacing, controls, text and colour, fonts, motion, pixel shapes, and icons) unless the user instructs otherwise. The user's instructions win over the guidelines.

- Apply them to every new or changed screen, icon, or interaction.
- When existing behaviour in `docs/ux.md` departs from them, point that out when you work in that area. Do not redesign it unless asked.
- When you propose a design, say which guidelines it follows and where it departs from them.

## Showing design proposals

- Never show screen layouts, mockups, or design proposals as ASCII or text drawings; they are unreadable.
- Show them as images, enlarged so individual pixels are visible, and labeled with what each one shows. Draw today's version next to the proposal.
- Use the BUSY Bar emulator for screenshots and the icon workshop when the user wants to edit a drawing. Touch the real bar only when neither can show it.
- Follow the `draw-proposals` skill in [.agents/skills/draw-proposals/SKILL.md](.agents/skills/draw-proposals/SKILL.md).

## Installing on the bar

- Follow the `upload-busybar-wifi` skill in [.agents/skills/upload-busybar-wifi/SKILL.md](.agents/skills/upload-busybar-wifi/SKILL.md) to build, install, and launch Uptime.
- Always stop the running app before installing (`busy-cli app stop`, then `app install`, then `app run`). Installing over a running Uptime fails with `400 Bad Request`.

## Platform reference

- Consult https://developer.busy.app/javascript-applications.html for JavaScript app limits, packaging rules, heap size, and supported APIs. The documented heap default is 128 KiB; the maximum is 512 KiB.
- Confirm archive limits from the docs or the matching firmware before stating one.

## Firmware API boundary

The BUSY Bar firmware is an external dependency of this app.

- Never modify or patch BUSY Bar firmware source code. Treat the firmware repository as read-only reference material.
- Before treating a capability as missing, check the target device at `http://<device-host>/docs` and `GET /api/version`, or inspect the matching firmware OpenAPI definitions.
- If the target firmware lacks a required capability, use a supported fallback or degrade gracefully. If neither is possible, report the missing capability and the required API version.
- Do not invent an endpoint or silently depend on unreleased firmware behaviour.

## Lifecycle

`src/main.ts` (or `src/main.js`) is the entry point. It may import the app's other modules, but it must not export anything. The firmware runs it once from top to bottom and must call `main()` at the end. **`main()` is not run in a loop.** The app stays alive only while an input listener, a pending timer, or an unsettled `fetch` remains. See [architecture](docs/architecture.md#startup-and-lifecycle).

- Keep the reason the app stays alive explicit: one listener or timer per thing the app is doing.
- To quit, release everything: clear every timer, unbind every listener, and let outstanding fetches settle. There is no exit function; releasing the last handle is the exit.
- Do the same cleanup on every path that ends a mode or the app, not only in the `back` handler.
- Never unbind the last handler inside its own callback. Schedule it instead, with `setTimeout(unbind, 0)`.
- `listen()` accepts one handler at a time and throws if one is already attached. Unbind the old one first.
- Keep `main()` synchronous and start asynchronous work explicitly. Give every promise a rejection handler (`void work().catch(report)` or `try`/`catch`).
- Never keep the app open with a dummy timer, and never busy-wait.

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

The JavaScript runtime, the bar's HTTP server, and the rest of the firmware share one small CPU and memory. A greedy app slows down the whole bar. When in doubt, choose the cheaper option: a slower refresh, fewer requests, less data on screen.

- Keep `heap_size_kib` at the 128 KiB default unless measurements show otherwise. Reduce allocations before raising the heap.
- Avoid large buffers, long-lived caches, unbounded arrays, and parallel copies of frames. Parse only the fields you need and never retain whole payloads.
- Do not log inside tight loops or per-frame redraws.
- Poll on human time scales, never per frame or in a loop. Keep at most one display request in flight; coalesce instead of queueing.
- Follow the retry, backoff, ETag, and persistence rules in [architecture](docs/architecture.md). Do not add other immediate retries, and never save partial data or demo data.
- Stream with bounded slices and yield to input on the documented work budget. Avoid complex regexes over JSON strings; they restarted the firmware during device probes.
- Run timers only while something needs updating. Never use `setInterval(..., 0)` or a `while` loop as a wait.
- Package images, animations, and sounds with the app; never download them at runtime.

## Display, input, and settings

- Send display elements directly from `src/main.ts`. Fonts are rendered by firmware. Never import the runtime client, layout engine, or font tables into runtime code.
- Keep the fixed slot model (`SLOT_COUNT` in `src/screens.ts`; see [display layout](docs/ux.md#display-layout)): every slot keeps its id, display, and element type. Use transparent or empty elements for unused slots, send only changed elements, and never clear the display during navigation.
- Keep `priority` at 50 unless the app deliberately needs to take the screen. Colours are `#RRGGBBAA`.
- **Use `short` as the default button action, not `press`.** `press` fires on key down and is followed by `short`, so treating it as a tap can double-fire. Use `long` and `repeat` for holds, and `press`/`release` only when the edges matter.
- Never add a JavaScript animation timer; use native `.anim` files.
- Generate native settings only through `script/build_settings.ts`. Keep leaf labels short and never repeat the group name in them.
- Providers own their adapter, logo, display labels, and component aliases. Screens must not contain provider-specific parsing rules.

## Artwork and tools

- Use `mise` (`mise.toml` configures Node, Python, and `uv`) with Pillow for Python dependencies (`mise exec -- uv run --with pillow npm test`). See [development](docs/development.md).
- `src/images/<id>.png` are the canonical provider logos, and `src/appmeta/icon_front_8x8.png` is hand-edited. Never regenerate or overwrite logos, suggestions, custom drawings, or the 8×8 icon. Run `script/build_uptime.py` only when a change to the Uptime logo is intended.
- Keep custom drawings and alternatives in the ignored `design-ui/output/`, and never package them into the app.

## Code rules

- Keep local agent artifacts under `.agents/` in task subfolders. Git ignores `.agents/*` except the tracked skills in `.agents/skills/`.
- `src/` is the app and the only folder the build scans. The entry point must stay named `main.ts` or `main.js`.
- The runtime has no `fs`, `path`, `process`, `document`, or `window`. `console`, `fetch` with `Request`/`Response`/`Headers`/`URL`, timers, `localStorage`, `Date`, `JSON`, and standard ECMAScript are available.
- Every `localStorage.setItem` rewrites the whole store to flash. Save only as documented in [architecture](docs/architecture.md).
- TypeScript is strict; run `npm run typecheck`. No runtime dependencies; use only type imports from `@busy-app/busy-lib`.
- Never edit `dist/`; `npm run build` generates it.
- Report failures with `console.error` and a stable app prefix. One failed request must not stop timers or input handling.
- Put resources under `src/images`, `src/animations`, and `src/sounds` in formats the bar reads (`.png`/`.image`, `.anim`, `.snd`).
- Prefer readable code over a smaller script below 95% of the firmware's 250 KiB script limit (243,200 bytes). At or above that threshold, review size reductions before trading away readability.
- Build with plain `busy-cli build`, as the BUSY Apps Catalog does. Never add `--bundle`; see [development](docs/development.md#catalog-submission).
- Keep this file, `README.md` (GitHub user guide), `DESCRIPTION.md` (BUSY Apps Catalog description, for BUSY Bar owners), `CONTRIBUTING_GUIDE.md`, and the relevant guides in `docs/` accurate when conventions or behaviour change. Keep `README.md` and `DESCRIPTION.md` in sync on user-visible behaviour without putting GitHub-specific markup/links in `DESCRIPTION.md` or catalog-specific rules in `README.md`. Put behaviour in `docs/`, and only agent instructions here.

## Before finishing

Run `npm run typecheck` and `npm test`, then check:

- [ ] The app quits cleanly on `back`: no timer or listener outlives it.
- [ ] No path leaks an interval, timeout, or listener; errors do not leave timers running.
- [ ] Memory use is bounded: no unbounded caches, buffers, or per-frame copies.
- [ ] Button activation uses `short`, not `press`; holds use `long` and `repeat`.
- [ ] Requests are infrequent and do not pile up; failures back off instead of retrying in a tight loop.
- [ ] Frames send only changed elements and redraw only when something visible changes.
- [ ] Changed screens follow the design guidelines, or you named the departures.
- [ ] `docs/` describes any changed behaviour.
- [ ] `src/appmeta/manifest.json` has a valid `id`, `name`, and semver `version`, and `api_version` is no higher than needed.
