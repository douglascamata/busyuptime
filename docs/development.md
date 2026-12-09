# Development

Run commands from the repository root. Paths in this guide are relative to that root.
See [architecture](architecture.md), [UX](ux.md), and [providers](providers.md) before changing app behavior.

## Build and install

Use Node 24 or 25, Python 3.15, and Pillow. `mise.toml` configures Node `24.16.0`, Python `3.15`, and `uv` (`mise trust && mise install`). With `mise` and `uv`:

    mise exec -- npm ci
    mise exec -- npm run typecheck
    mise exec -- uv run --with pillow npm test
    mise exec -- npm run app:stop
    mise exec -- npm run app:install
    mise exec -- npm run app:run

To run standalone Python scripts or the local icon workshop:

    uv run --with pillow python3 script/build_icons.py
    mise exec -- uv run --with pillow npm run icons

The installable file is `dist/io.github.douglascamata.uptime.tgz`. Installation uses USB address `10.0.4.20`.
Stop the app before installing. While Uptime is running, the install fails with `400 Bad Request`, and the bar may then lose the app's installed icons and settings.
To stop the app:

    npm run app:stop

`npm test` builds the device package before running the host tests.
`npm run build` builds it without running tests. Do not edit `dist/`; it is generated.
The build ends with a plain `busy-cli build`, the command the BUSY Apps Catalog runs. Each module becomes its own file in `scripts/`, and `scripts/main.js` imports them. Do not add `--bundle`: the catalog publishes the unbundled build, so test that one.
The catalog installs with `npm ci --ignore-scripts` and runs only `busy-cli build`, so it never runs our generators. Commit `src/appmeta/settings.json` and `src/name_motion.json` whenever they change.
`npm test` loads the packaged modules with Node's `vm` module loader (`tests/package.ts`), so it runs Node with `--experimental-vm-modules`.
Only `src/` is scanned for app code and resources.
The entry point must remain `main.ts` or `main.js`.

The manifest is `src/appmeta/manifest.json`. It defines app ID `io.github.douglascamata.uptime`,
name, semver version, minimum HTTP API version, and the 128 KiB heap.
Keep the API version no higher than the app needs.

Use type-only imports from `@busy-app/busy-lib`. Do not add runtime dependencies.
The device runtime has no Node.js or browser globals such as `fs`, `process`, or `window`.
Put displayable resources under `src/images`, `src/animations`, and `src/sounds`
using `.png`/`.image`, `.anim`, and `.snd` formats.
Other formats are packaged under `resources/` and cannot be displayed by the bar.

## Catalog submission

The BUSY Apps Catalog builds the commit named in its `manifest.yml` and reads these files from it:

- `LICENSE`: MIT.
- `DESCRIPTION.md`: the app page text, written for BUSY Bar owners. Its manifest field is `description: "@DESCRIPTION.md"`. It allows only level 1–2 headings, bold, italic, lists and links, up to 4,000 characters. Keep user-visible behaviour in step with `README.md`, without putting GitHub-specific markup or links in `DESCRIPTION.md` or catalog-specific details in `README.md`.
- `screenshots/`: front screenshots (PNG, 72×16) and optional back screenshots (PNG, 160×80), captured from the bar or the official emulator with `script/capture.py --catalog`. The first front screenshot is the card cover. Nearest-neighbor upscaled copies for `README.md` (6× front, 2× back) live in `docs/images/`; refresh them whenever `screenshots/` changes.

Before opening a catalog pull request, raise `version` in `src/appmeta/manifest.json` for every update. See the [catalog's contribution guide](https://github.com/busy-app/busy-apps-catalog/blob/main/CONTRIBUTING.md).

## Generated settings and names

The build generates `src/appmeta/settings.json` using `script/build_settings.ts`. Every provider automatically gets an Enabled toggle and a Refresh override. The settings version stays 1, so firmware keeps existing choices and fills new defaults.

Keep leaf labels short: Provider display and Refresh at the top level, and Enabled and Refresh under each provider.

Provider name assets are generated during the build by `script/build_names.py`, using the official firmware 1.3.1 fonts in `assets/sources/`. Font tables and frames stay outside the JavaScript heap. Each `.anim` includes the required `default` section. `src/name_motion.json` records which labels need looping; it is generated, not edited by hand.

## Font metrics

`assets/sources/` keeps copies of the firmware fonts. `SMALL_ADVANCES` in `src/screens.ts` lists the `small` font's advances for printable ASCII, measured from `busy_regular_5px.ttf` at size 16 (the size the firmware converts it at). Re-measure it if the firmware font changes:

    uv run --with pillow python3 -c "from PIL import ImageFont; f = ImageFont.truetype('assets/sources/busy_regular_5px.ttf', 16); print(''.join(str(int(f.getlength(chr(c)))) for c in range(32, 127)))"
See [settings behavior](ux.md#settings) for defaults, choices, and restart behavior.

## Artwork

Provider logos are the canonical PNG files in `src/images/<provider>.png`. The build packages them directly, and firmware draws them without creating bitmap strings in the JavaScript heap. Edit and save them through `npm run icons`; no provider generator overwrites them. The chosen artwork is C for GitHub, Futbol, and Jira, and A for OpenAI and Anthropic. `python3 script/build_icons.py` builds status glyphs only; it never changes logos. Uptime uses the heart-and-pulse logo with faded signal ends; its large heart includes the manually corrected right edge. Only an intentional `python3 script/build_uptime.py` run regenerates its 16×16 summary image and 11×11 rear launcher icon. Normal builds, tests, workshop startup, and the running app only read these PNGs. The hand-edited 8×8 front icon is stored directly in `src/appmeta/icon_front_8x8.png`; generators preserve it. Each stroke is one native pixel wide; the rear launcher icon is white.

## Provider icon editor

Run `npm run icons`, then open <http://127.0.0.1:8766>. The workshop discovers providers from `src/providers.ts` and shows the official reference beside each editable logo. Optional alternatives are read from `design-ui/output/suggestions/<provider>/`; reference URLs and labels live in `design-ui/providers/<provider>.json`. **Start blank** and **Save suggestion** let you create named alternatives without replacing the current logo. **Save as current** writes `src/images/<provider>.png`, the exact file used by the app. Build and install to update the bar.

**Custom drawings** supports 16×16 icons and 72×16 front-screen sketches. Name a drawing and save it to `design-ui/output/custom/<name>.png`. The folder list loads saved PNGs, including files placed there outside the editor. Saved drawings and alternative logos are kept under `design-ui/output/`. Git ignores this folder, and the app never packages it.

Run `python3 design-ui/build.py` to generate the standalone HTML at `design-ui/editor.html`. It supports painting and PNG/JSON export without a server. Direct file saving and the custom-folder list require the local server. See [the workshop guide](../design-ui/README.md) for controls and file layout.

## One-launch incident replay

After building and installing, stop Uptime and load today's real GitHub incident records:

    npm run app:stop
    python3 script/demo.py --load
    npm run app:run

The script saves full source records under `.agents/screenshots/demo-source-YYYY-MM-DD.json`. It writes only the fields used by the app to a small, one-use replay in device storage. It leaves the saved GitHub status (`github-status-v1`) unchanged. Run it only while Uptime is stopped.

The app opens the detail screen with **DEMO** in place of the page. Resolved incidents show their recorded duration; unresolved incidents show their age at capture. Replay ages stay fixed. The demo temporarily includes its replay provider even if disabled in Setup. It uses the same incident parser as live mode, does not poll or save status, and consumes its launch flag immediately. Restarting Uptime returns to live mode. Card browsing, the wheel, and navigation work normally during replay.

## Detail-screen design demo

Run `python3 script/demo_daily.py --load` to install and launch the healthy detail screen as a separate **Uptime design demo** app. It copies the enabled providers and the newest check time from regular Uptime. The healthy state and blue refresh indicator are simulated. It makes no remote status requests and does not write production settings or status.

- Providers advance every four seconds. The blue 3×3 indicator is visible for the first two seconds.
- Turn the wheel to select a provider immediately.
- Tap OK to pause or resume automatic switching.
- Hold OK to replay the blue indicator on the current provider.
- Back exits the demo. Open regular Uptime to return to live monitoring.

The demo uses the production detail layout and the same display slots. The rear display labels the preview as DEMO and lists its controls. The isolated build is saved under `.agents/diagnostics/daily-demo/`; the normal application package stays unchanged.

## Verification

Run `npm run typecheck` and `npm test` before finishing a change.
See [verification](verification.md) for focused regressions, device checks, screenshots,
and profiling. Keep local artifacts under ignored `.agents/` task subfolders.
