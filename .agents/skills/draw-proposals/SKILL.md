---
name: draw-proposals
description: >-
  Use this skill whenever you show the user a screen layout, mockup, design
  option, or before/after comparison for the Uptime app on the BUSY Bar. Draw it
  in the BUSY Bar emulator to capture real screenshots, and put front-screen
  drafts in the icon workshop so the user can edit them. Never use ASCII or text
  drawings.
---

# Draw screen proposals for Uptime

The user cannot read ASCII or text drawings of pixel layouts and never wants to see one again. Every layout proposal must be an **image**: enlarged so single pixels are visible, and labeled with what each image shows.

Use two tools, each for what it does best:

| Tool | Best for | Covers |
| --- | --- | --- |
| **BUSY Bar emulator** | Fast screenshots of options: firmware fonts, the app's images, both displays, without touching the real bar | Front 72×16 and rear 160×80 |
| **Icon workshop** (`npm run icons`) | Letting the user edit a proposal pixel by pixel and save it | 16×16 icons and 72×16 front sketches only |

Use the real bar only when neither can show what you need (see the fallback below).

## 1. Start the emulator

The emulator is [busybar-emulator](https://github.com/maxswinkels/busybar-emulator), a Node server with the bar's HTTP display API and the firmware's real font glyphs (including `tiny`). Keep a checkout under `.agents/emulator/`, which Git ignores, and build its web UI once:

```sh
git clone https://github.com/maxswinkels/busybar-emulator.git .agents/emulator/busybar-emulator   # first time only
(cd .agents/emulator/busybar-emulator/web && mise exec -- npm install && mise exec -- npm run build)
PORT=18080 mise exec -- node .agents/emulator/busybar-emulator/server.js   # run in the background
```

Wait until `curl -fs http://127.0.0.1:18080/api/version` succeeds. Stop the server when you are done.

What it can and cannot do (checked at revision `46648bc`):

- It has `POST`/`DELETE /api/display/draw`, `POST /api/input` and asset uploads. It has **no** `/api/screen`, and it does **not** run JerryScript apps, so the Uptime package cannot be installed or run there.
- Upload each image an element uses under the app's name, so `images/…` paths resolve:
  `curl -X POST "http://127.0.0.1:18080/api/assets/upload?application_name=io.github.douglascamata.uptime&file=images/<name>.png" -H 'content-type: application/octet-stream' --data-binary @src/images/<name>.png`
- Colours are a close approximation: the front LED view applies gamma 0.35 and a slight glow.
- It does **not** render `xpmbitmap` elements; they draw nothing. For bitmap shapes (markers, small icons), make a tiny PNG in your scratch folder, upload it as an asset, and draw it as an `image` element.

## 2. Draw each option

Open `http://127.0.0.1:18080/` in a preview tab you own. From that page, `POST /api/display/draw` with `{"application_name":"io.github.douglascamata.uptime","priority":50,"elements":[…]}`, building elements the way `src/screens.ts` does: the same fonts, colours (`#RRGGBBAA`), positions and image paths. Keep the slot limits (`SLOT_COUNT` in `src/screens.ts`) in mind, so the proposal can actually ship. Clear between options with `DELETE /api/display/draw?application_name=io.github.douglascamata.uptime`.

Design every option to the [BUSY Bar JavaScript app design guidelines](https://github.com/busy-app/busybar-firmware/blob/dev/applications_js/AGENTS.md#design-guidelines) unless the user says otherwise: for example, at most 2 lines of front text, `small` as the base font, a short unit on every number, status colour on one element only, and a centred content block with at least a 1 px margin. In the sheet, name any guideline an option departs from.

Always draw **today's version** next to the proposal, and show each option in at least two realistic states: for example, a short name with one minor incident and stale data, and a long name with several major incidents. That way you can judge how it scales.

## 3. Capture screenshots

Read the rendered canvases from the emulator page: `canvas.matrix` for the front (936×208, 13 px per LED) and `canvas.oled` for the rear (160×80). After each draw, **wait about 1.5 s** before calling `toDataURL()`: images load asynchronously, and an early capture shows the previous frame. Collect the data URLs, build the comparison sheet in the same page (step 5), and screenshot it with `preview_snapshot` (`save: true`). Copy the saved PNG into `.agents/screenshots/<task>/`.

## 4. Hand front sketches to the workshop for editing

The workshop needs exact 72×16 PNGs, and the emulator's LED view cannot provide them because of the gamma and glow. Once the user picks an option, make the native PNG from the bar's real pixels: draw it on the bar, capture `/api/screen` (fallback below), and save `<name>-front-native.png` as `design-ui/output/custom/<proposal-name>.png`. Then tell the user:

> Open the icon workshop (`npm run icons`, then http://127.0.0.1:8766) → **Custom drawings** → **Custom folder** → `<proposal-name>`. Edit it and click **Save drawing**.

The workshop lists PNGs placed in that folder by other tools. When the user says they've edited a drawing, read the saved PNG back from `design-ui/output/custom/` and build from their version. The workshop preview shows exact source pixels; it does not reproduce LED spacing or brightness. Rear 160×80 proposals cannot be edited there, so share those only as screenshots.

## 5. Present them

Make one labeled sheet per comparison, with one column per state and one row per option: a short title for each row ("Today: issues, stale", "Proposal: issues, stale"), plus one line saying what changed. Scale the front about 7× and the rear about 3×. Leave a 1 px dark gap between pixels so each pixel is distinct. A few lines of Pillow do this from the native PNGs. Save the sheet under `.agents/screenshots/<task>/` and show it in your reply with its absolute path in Markdown image syntax. Describe the differences in prose under the image, never as a text drawing.

## Fallback: the real bar

Use the bar only if the emulator can't show the proposal, and say that you are using it. Over Wi-Fi (`192.168.1.40`) the API needs the `X-API-Token` header. From the user's logged-in web UI tab it is `JSON.parse(sessionStorage.apiStore).apiKey`; never print or store it.

1. Pause Uptime: `POST /api/apps/launch?app_id=app.busy.clock`.
2. Draw as in step 2, with `priority` above Clock's, then capture with `GET /api/screen?display=0|1`.
3. Clean up: `DELETE /api/display/draw?application_name=io.github.douglascamata.uptime`, then relaunch Uptime with `POST /api/apps/launch?app_id=io.github.douglascamata.uptime`.

On the real bar, the firmware's status icons cover the rear screen from about x=149. Keep rear content left of that.
