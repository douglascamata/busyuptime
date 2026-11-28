# UX and display layout

Uptime has two screens: summary and detail. Both use the front and rear displays.
Uptime shows live status only; it keeps no incident history.
The front display is 72×16 pixels. The rear display is 160×80 pixels.
Paths in this guide are relative to the repository root.

## Controls

| Control | Action |
| --- | --- |
| Top Start / Pause button | Switch between summary and detail; leave card browsing |
| Wheel in summary | Select a provider with confirmed issues; wrap at either end |
| Wheel in detail | Select a provider, or select a card while browsing |
| Short OK in summary | Refresh live status |
| Short OK in detail | Enter or leave card browsing |
| Hold OK in detail | Refresh the selected provider's live status |
| Short Back in detail | Leave browsing first; otherwise return to summary |
| Short Back in summary | Quit |
| Hold Back | Firmware force-quit |

Normal button activation uses `short`. Holds use `long`.
The `press` event occurs before release and is followed by `short`; it is not a tap.
Wheel and screen navigation read saved runtime state. They do not start requests.

## Summary

The summary shows ALL UP, ISSUES, CHECKING, or OFF. A failed check keeps the last known status; there is no offline or stale label. Old data dims instead (see below).
OFF means every provider is disabled.
ALL UP requires a fresh, successful, healthy result for every enabled provider.
Active incidents still count when a provider's overall status says healthy.

Healthy status shows UPTIME / ALL UP with the green heart-and-pulse logo and a green check.
A provider with issues shows its colored pixel logo and two left-aligned `small` lines at x=20, 2 px after the logo (the guidelines' minimum):
- Line 1, at y=0, is the provider name in the status colour: amber for minor incidents and maintenance, red for major ones.
- Line 2, at y=8, is a white description: the count with its severity (`3 major`, `1 minor`, capped at `99+ major`), `Maintenance` when a status page reports maintenance with no active incident, or `Major issue` / `Minor issue` when the status is degraded without a listed incident. Providers with a unit show their count instead, shortened above 9,999 (`1234 IPs`, `12k IPs`, `1.2M IPs`).
- The grey page, such as `1/2`, ends at x=66 on line 1, 1 px before the debug refresh marker, when more than one provider has confirmed issues. It is hidden when it would come closer than 3 px to the name (for example `Anthropic` with `12/16`); the rear title still shows `UPTIME 12/16`. Widths come from the firmware `small` font advances in `src/screens.ts` (`SMALL_ADVANCES`).

Healthy and loading summaries show the grey `UPTIME` caption and `ALL UP` or `CHECKING...` at x=20. The healthy check sits at `(59, 4)`.
Loading shows `CHECKING...`, and `OFF` shows a muted gray `×`.
When the displayed provider's last successful check is older than 15 minutes (or 3 live intervals, if longer), the front dims to 50%: the logo, name, description, caption, and check, but not the page, which stays a live position marker. Images use 50% opacity; text is drawn in its colour at 50% brightness, which matches opacity on the black LED background without relying on text alpha. The rear footer reads `OLD hh:mm UTC - OK RETRY`. With all providers healthy, the summary shows the oldest one, so a dimmed healthy summary means at least one provider is stale.
When live checks are running (including after pressing OK in summary), `REFRESHING...` appears on the rear. With Debug mode on, the blue 3×3 refresh square also lights up at `(68, 1)` on the front and a white 6×6 square at `(146, 8)` on the rear.

Providers that need attention rotate every four seconds.
Automatic rotation includes providers still checking.
The wheel selects only providers with confirmed issues.
It skips healthy, checking, and disabled providers. Stale providers count by their last known status.
Opening detail selects the displayed provider.

With multiple affected providers, the page `1/2` (front) and `UPTIME 1/2` (rear title) mean the first of two providers with confirmed issues.
The page is hidden when only one provider has issues.
One incident can affect several services and produce several cards.
The rear summary shows the live count and check time.

## Detail

The left 54 pixels hold the status or incident card. The right 18 pixels identify the provider.
The rear display shows the full provider name across the top.
Provider display can be Logo or Name; see Settings below.

Front text uses the `small` font and centres by its lit pixels in the left 54 pixels; see [display layout](#display-layout).
Without a card, a 7×7 status icon and one `small` line sit together in the middle: the icon at y=4 and the text at y=3, with 3 blank columns between the icon's lit pixels and the text.
Healthy status uses a green check and ALL UP. Issues without a listed component use an alert and ISSUES.
`CHECKING...` appears alone, centred, until the provider's first check finishes.
Stale data keeps its status icon, and the whole front detail (text, icons, and logo or name) dims to 50%; the dark panel keeps its colour.
The rear screen uses `bold`, `normal`, and all-caps `small` (never `tiny`) and mirrors the live status label or Futbol IP count, refresh indicator, and stale hints: `OLD` right-aligned at `(146, 7)` and `OLD hh:mm UTC - HOLD OK` in the timestamp line.
The rear logo and status icon share a row: y=32 without a card, y=46 with one.

## Incident cards and refresh

During an active incident, the front shows a card instead of the status line.
Each card shows an affected service on line 1 (y=0) and the time since its incident was reported on line 2 (y=8), such as `25m`, `3h` or `92h7m`.
Services in the same incident share the same timer.
Service names are cut to 9 characters, and on the front to 44 pixels, ending in `.` when shortened.
The service name takes the status colour, amber or red, as the provider name does on the summary; the duration stays white.
Cards advance every four seconds.

With more than one card, a scrollbar runs along the left edge at x=1, rows 1–14.
It is drawn like the firmware's menu scrollbar: 1 pixel wide, with a white thumb.
The thumb is the track height divided by the card count, but never shorter than 3 rows.
It moves evenly from the top (first card) to the bottom (last card).
With 3 cards the thumb is 4 rows tall; from 5 cards up it is 3 rows.
The card text keeps the single-card layout; a single card has no scrollbar.

Short OK enters card browsing and pauses automatic changes.
While browsing, the scrollbar's track appears in white at 20% opacity (`#333333`), as in firmware menus while scrolling.
The wheel changes cards in either direction and wraps at the ends.
OK or Back leaves browsing and returns the wheel to provider selection.
Back returns to summary only when browsing is already off.
The top button also leaves browsing when it changes screens.

Hold OK to refresh the selected provider without changing wheel focus.
With Debug mode on, a blue 3×3 square at (50, 1), left of the panel, marks a queued or running refresh.
It disappears on completion or failure. Saved data stays visible.
Repeated holds reuse the active request.

Stale data keeps its cards and browsing mode, dimmed to 50%.
Incident cards never scroll.
The card timer runs only when detail is visible, multiple cards exist, and browsing is off.
The same timer rotates providers in summary.

## Futbol

Futbol shows reported blocked-IP counts instead of timed incidents.
It combines observations across operators; it does not test the user's connection.
See [the adapter](providers.md#futbol-reported-ip-blocks) for feed and validation rules.

Detail shows the alert icon in the status colour and the count, shortened above 9,999 as on the summary (`1234 IPs`, `12k IPs`), centred together like the status line.
Futbol has no cards.
Stale counts stay visible, dimmed to 50%.

## Settings

Settings appear under Setup in Uptime's native launcher.
Reopen Uptime to apply changes. Firmware saves the choices.

| Setting | Default and behavior |
| --- | --- |
| Provider display | Logo; Name shows fitting labels still and longer labels bouncing |
| Refresh | 5 minutes |
| Providers → provider → Enabled | On for every provider; off removes it from polling and navigation |
| Providers → provider → Refresh | Inherit; an explicit duration overrides the global Refresh |
| Providers → AWS → Ignore Middle East | On by default; skips Bahrain (`me-south-1`) and UAE (`me-central-1`) incidents |
| Debug mode | Off; on shows the front blue and rear white refresh markers during checks |

Refresh choices are 1, 2, 5, 10, 15, 30, or 60 minutes.
Select Inherit to restore the global interval.
Nested groups supply context, so leaf labels do not repeat group names.

Names bounce at 4 pixels per second, with a 1.5-second pause at each end.
They move only far enough to reveal clipped letters and never scroll out of view.
Changing providers resets the animation. Unchanged redraws do not restart it.
Native playback uses no JavaScript animation timer.

Settings load once after the first frame, before saved status or polling.
Until then, CHECKING is visible and Back can quit.
A failed read uses defaults.
Disabled providers keep their saved status but do not load it into memory.
All-off mode shows OFF and runs no polling or display timers. Back still quits.
A one-launch demo includes its replay provider even when disabled.
See [development](development.md#generated-settings-and-names) for settings and name generation.

## Display layout

`src/screens.ts` renders normalized data. Firmware renders fonts.
`src/main.ts` sends changed elements at priority 50. Colors use `#RRGGBBAA`.
Navigation retains 17 fixed slots (`SLOT_COUNT`). Every slot keeps its ID, display, and element type.
Unused slots use transparent or empty elements. Navigation never clears the display.

| Display | Text | Rectangle | Bitmap | Image | Animation |
| --- | ---: | ---: | ---: | ---: | ---: |
| Front | 3 | 2 | 1 | 2 | 1 |
| Rear | 4 | 1 | 0 | 2 | 1 |

The detail provider panel is dark, at (54, 0), size 18×16. It has no underline.
Draw it at z-index 0 and its content at z-index 1.
The two front rectangle slots hold the panel and refresh indicator. The front bitmap slot holds the card scrollbar.
The provider's 16×16 logo sits at (55, 0), 1 px inside the panel on each side.
The name viewport is 18×6 at (54, 5), centred vertically in the panel. Fitting names center by their visible pixels.
Only overflowing names bounce. Each native animation has a `default` section.

Detail content left of the panel centres in x 0–53 by its lit pixels, so the empty margins on both sides differ by at most 1 px.
The app places each line at its left edge instead of using firmware `top_mid`, which centres the advance width and leaves the text 1 px left of centre.
Every `small` glyph is lit from its first column and ends in a 1 px gap, so a line's lit width is its advance minus 1.
The alert icon lights only columns 2–4 of its 7, so the centring and the 3 px gap to its text are measured from those columns, as for the check, which lights all 7. The cards keep the same place with and without the scrollbar.

| Element | Front position |
| --- | --- |
| Blue refresh square (Debug mode only) | Summary (68, 1); detail (50, 1); size 3×3 |
| Issue summary lines | Name and description at x=20; y=0 and y=8 (`small`) |
| Issue summary page | Right-aligned at x=66 on line 1, grey `small`, at least 3 px after the name |
| Healthy and loading summary text | Left-aligned at x=20 |
| Summary healthy check | (59, 4) |
| Card service and duration | `small` at y=0 and y=8, each centred by its lit pixels; the service in the status colour |
| Card scrollbar, several cards | x=1, rows 1–14; thumb always, track only while browsing |
| Detail status icon and line | Centred together by their lit pixels; icon y=4, `small` text y=3, 3 blank columns after the icon's lit pixels |
| Detail `CHECKING...` | `small` at y=3, centred by its lit pixels |

The firmware fades its menu scrollbar out 2 seconds after scrolling; the app has no animation timers, so the track instead shows for as long as browsing lasts.

Firmware clears the canvas on short Back.
When Back stays inside the app, invalidate the cached frame and restore all slots.
Preserve this invalidation if a draw is already in flight.
See [architecture](architecture.md#display-updates) for request coalescing.
