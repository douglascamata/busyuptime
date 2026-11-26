# UX and display layout

Uptime has two screens: summary and history. Both use the front and rear displays.
The front display is 72×16 pixels. The rear display is 160×80 pixels.
Paths in this guide are relative to the repository root.

## Controls

| Control | Action |
| --- | --- |
| Top Start / Pause button | Switch between summary and history; leave card browsing |
| Wheel in summary | Select a provider with confirmed issues; wrap at either end |
| Wheel in history | Select a provider, or select a card while browsing |
| Short OK in summary | Refresh live status |
| Short OK in history | Enter or leave card browsing |
| Hold OK in history | Refresh the selected provider's live data and independent history |
| Short Back in history | Leave browsing first; otherwise return to summary |
| Short Back in summary | Quit |
| Hold Back | Firmware force-quit |

Normal button activation uses `short`. Holds use `long`.
The `press` event occurs before release and is followed by `short`; it is not a tap.
Wheel and screen navigation read saved runtime state. They do not start requests.

## Summary

The summary shows ALL UP, ISSUES, CHECKING, or OFF. A failed check keeps the last known status; there is no offline or stale label. Old data gains the stale marker instead (see below).
OFF means every provider is disabled.
ALL UP requires a fresh, successful, healthy result for every enabled provider.
Active incidents still count when a provider's overall status says healthy.

Healthy status shows UPTIME / ALL UP with the green heart-and-pulse logo and a green check.
A provider with issues shows its colored pixel logo and a centred block of two `small` lines. Both lines centre on x=46, the middle of the text area from x=21 (3 px after the logo) to x=70:
- Line 1, at y=0, is the status word in the status colour: `Minor` (amber), `Major` (red), or `Maintenance` (amber) when a status page reports maintenance with no active incident. A provider can supply its own word; Futbol shows `Blocked`. The word ends by x=65, 2 px clear of the corner marker, so the long `Maintenance` sits 2 px left of centre.
- Line 2, at y=8, is the white count, such as `3 issues`, followed 5 px later by the grey page. The pair is centred as one group. Issue counts above 99 show `99+ issues`; other units shorten above 9,999 (`12k IPs`, `1.2M IPs`). A provider with no counted issue leaves line 2 empty.
- The grey page, such as `1/2`, shows when more than one provider has confirmed issues. It is hidden when the count, the 5 px gap and the page do not fit between x=21 and x=70 (for example `99 issues` with `12/16`); the rear title still shows `UPTIME 12/16`. A count or page alone is centred by itself. Widths come from a small table of the firmware `small` font advances in `src/screens.ts`.

Healthy and loading summaries keep the grey `UPTIME` caption and `ALL UP` or `CHECKING...` at x=21. The healthy check sits at `(59, 4)`, two columns clear of the stale marker.
Loading shows `CHECKING...`, and `OFF` shows a muted gray `×`.
When the displayed provider's last successful check is older than 15 minutes (or 3 live intervals, if longer), an amber 3×3 square appears at `(68, 1)` (1 px from the screen edges) and the rear footer reads `OLD hh:mm UTC - OK RETRY`. With all providers healthy, the summary shows the oldest one, so the dot means at least one provider is stale.
When live checks are running (including after pressing OK in summary), `REFRESHING...` appears on the rear. With Debug mode on, the blue 3×3 refresh square also lights up at `(68, 1)` on the front and a white 6×6 square at `(146, 8)` on the rear.

Providers that need attention rotate every four seconds.
Automatic rotation includes providers still checking.
The wheel selects only providers with confirmed issues.
It skips healthy, checking, and disabled providers. Stale providers count by their last known status.
Opening history selects the displayed provider.

With multiple affected providers, the page `1/2` (front) and `UPTIME 1/2` (rear title) mean the first of two providers with confirmed issues.
The page is hidden when only one provider has issues.
One incident can affect several services and produce several cards.
The rear summary shows the live count and check time.

## History

The left 48 pixels hold status, cards, and history. The right 24 pixels identify the provider.
The rear display shows the full provider name across the top.
Provider display can be Logo or Name; see Settings below.

The chart covers the latest 39 UTC days. Oldest is left; today is right.
These are reported incident days, not measured uptime percentages.
The feeds contain limited history. Unknown days have no visible column.

| Color | Meaning |
| --- | --- |
| Green | No incident reported in known history |
| Amber | A reported incident |
| Red | A reported major or critical incident |
| Blank | No known data |

Daily columns have no gaps. Visible columns are centered in the chart area.
The front strip has square ends and three rows.
The middle row uses the full status color. Both outer rows use a matching precomputed glow.
Colors do not blend between days. The chart area contains no text.
The monochrome rear chart uses brighter columns for incident days.

Without a card, a live status icon at `(4, 1)` and label at `(14, 2)` sit above the strip (`CHECKING...` centers at `x=24, y=2` without a `?` icon).
Healthy status uses a green check and ALL UP. Issues use an alert.
Stale data keeps its status icon and gains the amber square at `(69, 2)`.
The rear screen uses `bold`, `normal`, and all-caps `small` (never `tiny`) and mirrors the live status label or Futbol IP count, refresh indicator, and stale hints: `OLD` right-aligned at `(146, 7)` and `OLD hh:mm UTC - HOLD OK` in the timestamp line.

## Incident cards and refresh

During an active incident, the strip moves down to leave room for a static card.
Each card shows an affected service and elapsed time since its incident was reported.
Services in the same incident share the same timer.
Cards advance every four seconds.

With more than one card, a scrollbar runs along the left edge at x=1, rows 1–14.
It is drawn like the firmware's menu scrollbar: 1 pixel wide, with a white thumb.
The thumb is the track height divided by the card count, but never shorter than 3 rows.
It moves evenly from the top (first card) to the bottom (last card).
With 3 cards the thumb is 4 rows tall; from 5 cards up it is 3 rows.
The card text and the strip keep the single-card layout; a single card has no scrollbar.

Short OK enters card browsing and pauses automatic changes.
While browsing, the scrollbar's track appears in white at 20% opacity (`#333333`), as in firmware menus while scrolling.
The wheel changes cards in either direction and wraps at the ends.
OK or Back leaves browsing and returns the wheel to provider selection.
Back returns to summary only when browsing is already off.
The top button also leaves browsing when it changes screens.

Hold OK to refresh the selected provider without changing wheel focus.
With Debug mode on, a blue 3×3 square marks a queued or running refresh.
It disappears on completion or failure. Saved data stays visible.
Repeated holds reuse the active request.

Stale data keeps its cards and browsing mode; the amber square marks them as old.
Recovery restores the strip to its position without cards.
Incident cards never scroll.
The card timer runs only when history is visible, multiple cards exist, and browsing is off.
The same timer rotates providers in summary.

## Futbol

Futbol shows reported blocked-IP counts instead of timed incidents.
It combines observations across operators; it does not test the user's connection.
Its daily chart records only local checks. Recovery preserves an earlier red observation on the same day.
See [the adapter](providers.md#futbol-reported-ip-blocks) for feed and validation rules.

The history header combines a red font-rendered `!` with a white count, such as `! 1 IP`.
Two text elements share one baseline and form a centered line at x=24.
There is no separate alert image. The strip uses the same center.
Large counts put `IPs` on a second line and move history to y=12.
Stale counts stay visible with the amber square.
The build records unit-label widths in `src/unit_widths.json`; runtime code loads no font tables.

## Settings

Settings appear under Setup in Uptime's native launcher.
Reopen Uptime to apply changes. Firmware saves the choices.

| Setting | Default and behavior |
| --- | --- |
| Provider display | Logo; Name shows fitting labels still and longer labels bouncing |
| Debug mode | Off; on shows the front blue and rear white refresh markers during checks |
| Providers → provider → Enabled | On for every provider; off removes it from polling and navigation |
| Global refresh → Live | 5 minutes |
| Global refresh → History | 1 hour |
| Providers → provider → Live / History | Inherit; an explicit duration overrides that global interval |
| Providers → AWS → Ignore Middle East | On by default; skips Bahrain (`me-south-1`) and UAE (`me-central-1`) incidents |

Live choices are 1, 2, 5, 10, 15, 30, or 60 minutes.
History choices are 15 or 30 minutes, or 1, 3, 6, 12, or 24 hours.
GitHub, Anthropic, Jira, AWS, and Azure have separate Live and History controls.
OpenAI and GCP get history with live data. Futbol builds history from local observations.
These three providers have only a Live control.
Select Inherit to restore the global interval.
Nested groups supply context, so leaf labels do not repeat group names.

Names bounce at 4 pixels per second, with a 1.5-second pause at each end.
They move only far enough to reveal clipped letters and never scroll out of view.
Changing providers resets the animation. Unchanged redraws do not restart it.
Native playback uses no JavaScript animation timer.

Settings load once after the first frame, before caches or polling.
Until then, CHECKING is visible and Back can quit.
A failed read uses defaults.
Disabled providers keep disk history but do not load it into memory.
All-off mode shows OFF and runs no polling or display timers. Back still quits.
A one-launch demo includes its replay provider even when disabled.
See [development](development.md#generated-settings-and-names) for settings and name generation.

## Display layout

`src/screens.ts` renders normalized data. Firmware renders fonts.
`src/main.ts` sends changed elements at priority 50. Colors use `#RRGGBBAA`.
Navigation retains 18 fixed slots. Every slot keeps its ID, display, and element type.
Unused slots use transparent or empty elements. Navigation never clears the display.

| Display | Text | Rectangle | Bitmap | Image | Animation |
| --- | ---: | ---: | ---: | ---: | ---: |
| Front | 3 | 2 | 1 | 2 | 1 |
| Rear | 4 | 1 | 1 | 2 | 1 |

The daily provider panel is dark, at (48, 0), size 24×16. It has no underline.
Draw it at z-index 0 and its content at z-index 1.
The two front rectangle slots hold the panel and refresh indicator.
The provider's 16×16 logo canvas sits at (52, 0).
The name viewport is 24×6 at (48, 5). Fitting names center by their visible pixels.
Only overflowing names bounce. Each native animation has a `default` section.

| Element | Front position |
| --- | --- |
| Blue refresh square (Debug mode only) | Summary (68, 1); history (69, 2); size 3×3 |
| Amber stale square (when the blue square is hidden) | Summary (68, 1); history (69, 2); size 3×3 |
| Issue summary lines | Centred on x=46; y=0 and y=8 (`small`); within x=21..70, line 1 within x=21..65 |
| Issue summary page | 5 px after the count on line 2, grey `small` |
| Healthy and loading summary text | Left-aligned at x=21 |
| Summary healthy check | (59, 4) |
| Card status square, Name mode | (69, 11), size 3×3 |
| Status square, Logo mode | (69, 6), size 3×3 |
| Card service and duration | Independent `top_mid` alignment at x=24; y=0 and y=6 |
| Card scrollbar, several cards | x=1, rows 1–14; thumb always, track only while browsing |
| History without a card | y=10 |
| History with a card | y=12 |

The scrollbar and the strip share the single front bitmap slot.
With several cards that bitmap covers x=1–42 and rows 1–14 at z-index 0.
Its area above the strip is transparent except the scrollbar, and the card text draws above it at z-index 1.
The firmware fades its menu scrollbar out 2 seconds after scrolling; the app has no animation timers, so the track instead shows for as long as browsing lasts.

The Name-mode indicators have equal two-pixel outer vertical margins.
Logo mode has one empty row between the refresh and status indicators.
The name sits between the indicators. The indicator column starts at x=69.

Center front daily columns around x=24 and rear columns around x=53.
Odd widths can leave a one-pixel margin difference.
The rear strip scales twofold. Its logo and status mark share its centerline.
The front glow uses the [weather demo's channel formula](https://github.com/busy-app/weather-app/blob/main/src/graph.ts):
`min(round(channel × 0.8) + 128, 255)`.

Firmware clears the canvas on short Back.
When Back stays inside the app, invalidate the cached frame and restore all slots.
Preserve this invalidation if a draw is already in flight.
See [architecture](architecture.md#display-updates) for request coalescing.
