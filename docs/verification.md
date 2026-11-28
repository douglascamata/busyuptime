# Verification

Run commands from the repository root. Paths in this guide are relative to that root.
Device commands are optional and need a connected BUSY Bar.

## Host checks

```sh
npm run typecheck
npm test
```

Local captures, reports, diagnostic builds, and old design trials live under `.agents/` in separate subfolders. Git ignores this folder.

Run `npm test` on your computer; no bar or live status-page connection is required. CI runs the same suite. The OpenAI refresh regression runs the compiled app in Node with captured feeds. It checks hold OK, the blue light (with Debug mode on), saved status and incident cards, and rejection of a cut-off active entry. It simulates the firmware's premature EOF; it does not emulate its TLS stack or heap.

To run only this regression, including a fresh build:

    npm run build && node --test --test-name-pattern='OpenAI hold refresh' tests/startup.test.ts

The full Jira fixture is included in the host parser test. It verifies streaming through small chunks, daily severity, component aliases, and incident duration. It is not packaged on the bar.

## Device checks and screenshots

For optional checks on the connected bar:

    python3 script/verify_device.py --seconds 180
    python3 script/capture.py summary

Press the top button, then:

    python3 script/capture.py detail

The optional device check exercises the top button, wheel, and refresh. It verifies that boot time stays unchanged, screens change, and no new JS fatal event appears. It saves the result in .agents/screenshots/device-verification.json.

Capture reads actual device pixels from /api/screen. It saves native images and enlarged copies under `.agents/screenshots/`. Pillow is used on the Mac for capture and asset generation.

For the catalog, add `--catalog`. Over Wi-Fi, pass `--host <address> --password-file <file>`. It also saves the native front image as `screenshots/<name>.png` (72×16) and the back image as `screenshots/back-<name>.png` (160×80). These files are tracked, so check them before committing.

## Startup and input profiling

For a short timing check of the current source:

    python3 script/profile_device.py
    python3 script/profile_device.py --cold

This builds an isolated diagnostic app at the same 128 KiB heap limit. It measures the first frame and six input-to-draw responses, including render and display time. Cold mode starts the diagnostic copy without saved data. Production storage stays intact. The script exits the probe through the app's controls, restores Uptime, and removes the diagnostic app. Results are saved in .agents/screenshots/profile-warm.json and .agents/screenshots/profile-cold.json. These timings include diagnostic overhead.

## Jira refresh profiling

To profile one manual Jira refresh on the bar:

    python3 script/profile_jira.py

This builds an isolated copy with timing counters, copies the saved status and preferences, and sends a real long-OK event on the Jira detail screen. Automatic polls are delayed in this copy so other providers do not affect the measurement. It records each request's header wait, body reads, conversion, parsing, input-handling pauses, and final display update. It restores the production app and removes the probe. The result is `.agents/screenshots/jira-optimized-refresh-profile.json`. `parseMs` includes `decodeMs`, `recordJsonMs`, and `foldMs`; do not add them twice. Counters add some overhead. Peak heap use is not measured.

## ETag caching verification

On firmware 1.3.1:

    python3 script/profile_jira.py --etag

This holds OK on Jira twice in one session: a full live read, then a conditional read with the ETag kept in memory. It verifies a 200 followed by a 304, an unchanged status with an updated check time, and no device restart. ETags are not saved, so a restart reads in full again. Production status and preferences stay intact. Results are saved in `.agents/screenshots/jira-etag-refresh-profile.json`.

## Recorded measurements

These were recorded before Uptime dropped incident history. The history requests they measure no longer exist; the live-request and navigation figures still describe the current parser.

These are past diagnostic results moved from the README.
They are individual measurements, not speed guarantees or current build sizes.
Evidence files under `.agents/` are local and ignored by Git.
The checks used a 128 KiB heap; they did not measure peak heap use.

### Startup and navigation

Device measurements on firmware 1.3.1 (2026-11-04):

- First frame: about 200 ms, including diagnostic overhead.
- Wheel-to-draw response: 113–122 ms with fresh saved data; 188–293 ms during cold startup. The 150 ms goal is not met while downloading.
- A complete cold load saved all three providers' live status and histories in 77 seconds. Navigation remained active. Loading and normal exit did not restart the device. See .agents/screenshots/cold-load-complete.json.
- One earlier instrumented run was followed by a device restart. Its cause was not established. Later normal-exit checks and the complete cold load passed; these short checks do not prove that all restart causes are resolved.

### Jira before byte-parser optimization

Jira streaming baseline before the byte-parser optimization (firmware 1.3.1; see `.agents/screenshots/jira-stream-profile.json`):

- First frame: 234 ms. Jira live check: 1.82 seconds.
- Full history: 521,187 bytes in 54.49 seconds. Saved history matched the three expected incident days.
- Wheel responses during the download: 235–285 ms. The first screen switch took 504 ms.
- No reboot during this isolated check. Heap remained 128 KiB; peak heap use was not measured.
- The compiled production script was 13,842 bytes.

### Jira after byte-parser optimization

Optimized Jira measurement on firmware 1.3.1:

| Work | Before | After |
| --- | ---: | ---: |
| Bytes to text | 9.309 s | 0.924 s |
| Scanning, parsing, and day processing (excluding conversion) | 35.963 s | 7.891 s |
| Combined processing | 45.272 s | 8.815 s |
| Input-handling pauses | 17.340 s | 2.696 s |
| Full history request | 64.820 s | 12.848 s |
| Complete manual refresh through final display update | 66.824 s | 14.825 s |

Both profiles read all 521,187 bytes. The optimized run converted about 25 KB to text. A separate navigation check completed history in 13.434 seconds; wheel responses during the request were 250–300 ms. Neither measured run restarted the device. These are individual measurements, not a latency guarantee. That production script was 13,902 bytes; the heap remained 128 KiB.

The optimized parser also computes incident start/end days once, visits only overlapping chart days, and stores one normalized start timestamp for live incidents. Memory and retry limits remain unchanged. The firmware's JS runner exposes no native-module loader or FFI, so this version needs no compiled C module or firmware change.

### Conditional Jira history

| Device measurement | Full history | Unchanged history |
| --- | ---: | ---: |
| History response | 521,187 bytes / 200 | 0 bytes / 304 |
| History request | 13.747 s | 0.578 s |
| Manual refresh through final display | 15.762 s | 2.605 s |

Separate native checks also confirmed matching ETags return 304 for GitHub and Anthropic; incorrect ETags return 200. Evidence is in `.agents/screenshots/etag-provider-probe.json`.

The same-session repeat took 0.578 s for history and 2.477 s through the final display. These are individual diagnostic measurements, not a speed guarantee. A server can still send a full response; changed feeds also need a full download and parse. The production script was 14,485 bytes. The runtime heap stays at 128 KiB. The device check confirms that this path runs at that heap limit; it does not measure peak heap use.
