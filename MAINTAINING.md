# Maintaining Ink Saver

Notes for whoever updates Ink Saver next (usually Claude, from Rio's chat).

## Where things are

| What | Where |
| --- | --- |
| App screens and logic (one page) | `src/app.html` (template) + `src/engine.js` (PDF engine) |
| Key check data (hashes + encrypted owner vault) | `src/keys_table.json`, built by `src/tools/keys.py` |
| Mac app shell (window, Save PDF, Open to print, self-update) | `src/desktop/` |
| Published updates the Mac app downloads | `updates/update.json` + `updates/ink-saver-<version>.html` |
| Mac app download | `download/Ink-Saver-for-Mac.tar.xz` (xz keeps it under GitHub's 100 MB file limit; this session type can't create Releases) |
| Online version | claude.ai artifact `9646ed14-69c9-4c49-925e-216f9c39a0f6` (public) |

**Secrets are never in this repository.** Everyone's keys and storage secrets (`keys_state.json`), the master password and the update signing key live only in the owner's private "Ink Saver keys" artifact (`13b0700e-0dc7-45f8-af07-9ac3402cd7c2`), inside its `data` JSON.

## Shipping a change to everyone

1. Edit `src/app.html` / `src/engine.js`.
2. Build the page with the next version number: `build.py <version>` (bundles pdf-lib 1.17.1 and pdf.js 3.11.174 for the offline copy).
3. Sign it: `make_update.py "Ink Saver.html" <version> <minShell> "<what's new>" updates/`, then commit and push to `main`. Mac apps pick it up within a few hours, or straight away via **Check for updates**.
4. Publish the same build to the online artifact.

`minShell` is the oldest Mac app shell the update works with (currently 2). Only raise it when `src/desktop/main.js` or `preload.js` change; then build a new Mac app (`make_shell.py`, `assemble_mac.py`, ad-hoc sign, `tar | xz -9`) and replace `download/Ink-Saver-for-Mac.tar.xz`. Older apps will show a **Download** prompt.

## Mac install: why it's a Terminal line

Signatures made on Linux with `rcodesign` are accepted by `codesign --verify` but macOS 26 never starts the app (it hangs at `_dyld_start`). Re-signing on the Mac with Apple's `codesign --force --deep --sign -` fixes it, so the install line does that. Downloading with `curl` also avoids the quarantine flag, so there is no Gatekeeper dialog. A double-click install with no Terminal needs an Apple Developer ID and notarization.

## Keys

Keys change every 14 days from Monday 7 December 2026 (UTC), 78 fortnights ahead. There are 40 slots: Rio, Paul, Ruby and spares the owner can name from the app. Adding names everywhere at once means updating the vault in `keys_table.json` (`keys.py build`) and shipping an update.

## Ownership notices

- The app shows "by Rio Thind", a © 2026 Rio Thind line and an "Open-source software" list (in `src/app.html`). Keep the list in step with the libraries `build.py` bundles, and update the year when it changes.
- `LICENSE` is Rio's all-rights-reserved notice. `THIRD-PARTY-NOTICES.md` holds the full licence texts of the bundled libraries; `third-party/LICENSES.chromium.html` comes from the Electron download.
- Next time the Mac app itself is rebuilt: set `NSHumanReadableCopyright` to "© 2026 Rio Thind. All rights reserved." in the app's Info.plist (shown in the About window), and copy Electron's `LICENSE` and `LICENSES.chromium.html` into `Contents/Resources/`.
