---
name: upload-busybar-wifi
description: >-
  Use this skill when the user asks to build, upload, install, update, or deploy
  the Uptime app to the BUSY Bar over Wi-Fi (via the local web interface or CLI).
---

# Upload Uptime to the BUSY Bar over Wi-Fi

Deploy a freshly built `dist/io.github.douglascamata.uptime.tgz` package to the BUSY Bar over its Wi-Fi interface.

## Device connection & authentication

- **Wi-Fi address:** `http://192.168.1.40/` (host `192.168.1.40`, unlike the USB default `10.0.4.20`).
- **Authentication is required** over Wi-Fi (HTTP API / web UI password protection).
  - Never hardcode, guess, or log credentials.
  - **Browser flow:** Open `http://192.168.1.40/` (or reuse the user's open preview tab) and have the user sign in if the login screen or `403 Forbidden` appears.
  - **CLI flow:** Request the password via the secure secret prompt (delivered as a file, never pasted in plain chat) and pass it with `--password`. Requires **Network → HTTP API → Over Wi-Fi** to be enabled on the bar.

## Step 1: Build and verify the package

Rebuild `dist/io.github.douglascamata.uptime.tgz` with `mise` and `uv` so the bundle and all assets are up to date:

```sh
mise exec -- uv run --with pillow npm run typecheck
mise exec -- uv run --with pillow npm test
```

Confirm `dist/io.github.douglascamata.uptime.tgz` exists and all tests pass before uploading.

## Step 2: Stop Uptime before installing (required)

> **Important:** Installing or updating `io.github.douglascamata.uptime` while Uptime is actively running on the bar fails at `POST /api/apps/install` with `400 Bad Request` and can leave `/ext/user_assets/io.github.douglascamata.uptime/` partially wiped (missing icons and `404` on settings). Always stop Uptime first.

- **Web UI:** Check the live device preview at the top of `http://192.168.1.40/`. If Uptime is running, either open **Uptime** and click **Stop**, or open **Clock** and click **Start** to cleanly stop Uptime.
- **CLI:** Stop any running app first (`409` simply means no app is currently running):
  ```sh
  mise exec -- npx busy-cli app stop --addr 192.168.1.40 --password "$(cat "$PASSWORD_FILE")"
  ```

## Step 3: Upload and install

### Option A: In-app browser (`http://192.168.1.40/`)

1. Check `preview_status` first. Reuse the user's open `http://192.168.1.40/` tab if available; otherwise open it and ask the user to log in.
2. Navigate to the **Apps** tab and click **+ Add app** (or open **Uptime** and click **Update app**).
3. Upload the absolute path `<repo-root>/dist/io.github.douglascamata.uptime.tgz` to the dialog's `<input type="file">` (`Choose File`).
4. Click **Upload** to stage the package (`POST /api/apps/stage` → `200`).
5. When the confirmation card appears (`Uptime • Douglas • v0.1.0`), click **Install app** (or **Update app**) (`POST /api/apps/install` → `200`).
6. Confirm the **"App installed"** notification appears.

### Option B: `busy-cli` over Wi-Fi

With the password provided via a secure secret file (`$PASSWORD_FILE`), always run all three commands in this order, even when you believe nothing is running:

```sh
mise exec -- npx busy-cli app stop --addr 192.168.1.40 --password "$(cat "$PASSWORD_FILE")"
mise exec -- npx busy-cli app install --addr 192.168.1.40 --password "$(cat "$PASSWORD_FILE")"
mise exec -- npx busy-cli app run --addr 192.168.1.40 --password "$(cat "$PASSWORD_FILE")"
```

Write the flags out on each command. Do not collect them in a shell variable: zsh does not split it into words, and `busy-cli` rejects the result as one unknown option.

If you skipped the stop, `install` fails with `400 Bad Request` and `run` then reports *"No app with this id is installed"*. The package is not at fault: any build, including the committed one, fails the same way. Run `stop`, then `install` and `run` again.

## Step 4: Launch and verify

1. In the **Apps** tab, open **Uptime**.
2. Confirm its settings section renders (`Provider display`, `Refresh`, and each provider under `Providers`) rather than *"No settings to adjust"* — this verifies `appmeta/settings.json` installed cleanly.
3. Click **Start** (if using the web UI) and confirm:
   - The button changes to **Stop**.
   - The live device screen preview shows Uptime rendering cleanly without magenta missing-image boxes.
4. Leave the preview tab open if the user opened it.
