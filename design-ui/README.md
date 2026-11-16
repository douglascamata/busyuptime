# Icon workshop

Start from the repository root:

```sh
npm run icons
```

Open <http://127.0.0.1:8766>. The server binds only to this computer. It requires Python and Pillow, as do the existing image scripts. It does not install or restart the bar.

## Provider logos

Each provider has one **current** file: `src/images/<provider>.png`. The app refers to that image path and the build packages the file as-is. The editor reads it on opening; **Save as current** writes the edited pixels directly to that file. There is no duplicate `current/` folder or conversion step between the saved file and the app.

Current artwork uses C for GitHub, Futbol and Jira, and A for OpenAI and Anthropic. The original alternatives are kept locally in the ignored `output/suggestions/` folder:

- **A — Crisp:** area reduction and a small palette. Clear edges, but thin strokes can break.
- **B — Soft:** two edge brightness levels. Preserves more strokes, but looks less sharp.
- **C — Simplified:** symbols drawn at the final pixel size. Clear small shapes, with some detail removed.

The reference panel shows the original logo or site icon, without pixel reduction. Cached reference images are in `reference/`. Each provider’s metadata and source links are in `providers/<provider>.json`. Anthropic uses the Claude service mark. Futbol shows the Hay ahora fútbol site icon. GitHub's official Invertocat reference differs from the colored Octocat interpretation used in the app.

Build and install Uptime after changing a provider PNG. Saving a file does not install it. The old Jira and football generators were removed. `script/build_icons.py` builds status glyphs only, so it cannot erase any logo edits. Regenerate the large/rear Uptime logos only by intentionally running `python3 script/build_uptime.py`.

## Automatic discovery

The editor reads the actual provider registry in `src/providers.ts`. It does not keep a second provider list. The registry is imported on the development computer; its monitoring adapters are never called by the editor. Node.js is already required by the app build.

The current logo comes from `src/images/<id>.png`. Optional alternatives come from:

```text
design-ui/output/suggestions/<id>/<alternative>.png
```

Add any 16×16 PNG there. Its filename becomes an option. An optional matching JSON file supplies a display name and description:

```json
{"name": "Thin outline", "description": "One-pixel strokes"}
```

You can create alternatives directly in the editor: select a provider, choose **Start blank** or edit an existing option, enter a suggestion name, and click **Save suggestion**. It saves `<name>.png` in that provider’s suggestions folder and selects the new option. The current app PNG stays unchanged. Saving an existing suggestion name updates that file. Use **Save as current** separately when you want to adopt it.

No suggestion folder is required. A provider without alternatives shows only Current. Reload the page to discover new providers, metadata, or suggestions. Starting or rebuilding the editor reads these files; it never regenerates suggestions or overwrites edited PNGs. The app does not load this development metadata.

Optional provider metadata lives in `providers/<id>.json`:

```json
{
  "logo_url": "https://example.com/official-logo.png",
  "source_url": "https://example.com/brand",
  "reference_label": "Official logo",
  "reference_file": "reference/example.png"
}
```

`logo_url` is required when this metadata file exists. Without `reference_file`, the reference image loads from that URL. A cached reference file keeps the tool usable offline. `source_url` and `reference_label` are optional. GitHub’s downloaded archive also records `logo_archive_entry` for provenance. Missing metadata shows “No reference added yet” without hiding the provider.

## Custom drawings

Select **Custom drawings**, then **New 16×16** for an icon or **New 72×16** for a front-screen sketch. Enter a name without an extension. **Save drawing** writes:

```text
design-ui/output/custom/<name>.png
```

The file has exactly that name and the selected dimensions, with transparency. Saving the same name replaces that PNG. Choose a different name to keep both versions. **New** starts a blank canvas; save the current drawing first if you want to keep it.

Choose a file in **Custom folder** to load it automatically. **Load** can reload the selected file. Returning to Custom drawings refreshes the list, so PNGs placed in that folder by other tools also appear. Import also accepts 16×16 and 72×16 PNGs while in the custom workspace. Provider imports remain 16×16.

Custom drawings, official references, the editor and its server are outside `src/`. They never enter the app archive. Saved drawings and alternatives live in `design-ui/output/`, which is ignored by Git.

## Editing and exports

- Drag to paint; fast strokes fill skipped pixels.
- Use Erase or right-drag for transparency. Use Pick or Alt-click for a color.
- Arrow keys move the grid cursor. Space paints; Delete erases.
- Undo/redo works per stroke. Ctrl/Cmd-Z undoes; Ctrl/Cmd-Shift-Z redoes.
- Reset restores the selected provider starting point. Clear drawing empties the custom canvas. Both can be undone.
- The preview shows exact source pixels at larger scales. It does not reproduce physical LED spacing or brightness. The blue box is an optional preview overlay, never part of an exported PNG.

Browser storage preserves provider drafts and the current custom drawing when available. This is separate from saving a PNG file. Undo history lasts until the page reloads or another custom file is opened.

**Export PNG** downloads the current image. Provider downloads use `<provider>.png`; custom downloads use the name field. **Save drafts JSON** exports provider drafts and the custom canvas, name and dimensions. JSON import validates the complete file before applying it.

Run `python3 design-ui/build.py` to generate the self-contained `editor.html`, which also opens directly from disk. Painting, references, browser drafts and downloads work offline. Direct file saving and the custom-folder list require `npm run icons`.

## Build and checks

```sh
python3 design-ui/build.py
python3 -m unittest discover -s tests -p 'icon_files_test.py'
```

`build.py` discovers providers, current PNGs, optional metadata, and existing suggestion PNGs, then emits `icons.json` and the standalone HTML. Both generated files are ignored by Git. It never changes current provider files or custom drawings. `editor.template.html` and `editor.js` are the editable tool sources. `backdrop.png` is a native Uptime capture used for previews.

The HTTP tests use temporary folders and check real PNG files: current-file reads, exact color/alpha writes, both custom sizes, names, replacement, rejected invalid data, folder boundaries, new-provider discovery, optional metadata, and adding/removing suggestions without a rebuild. Browser checks also cover painting, undo, keyboard controls, named save/load/export, reference images, import dimension changes, and mobile layout.

Local screenshots and verification reports are kept in `.agents/screenshots/provider-icons/`, which is ignored by Git.
