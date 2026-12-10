# Ink Saver

By Rio Thind.

Ink Saver gets PDFs, Word documents and PowerPoint decks ready for cheap printing. It turns all coloured text black, removes photos and coloured backgrounds, and keeps every word exactly where it was, in the same font and size. Titles and logos that are pictures are kept, in black.

PDFs can be saved as PDF, Word or PowerPoint. Word and PowerPoint files can be saved in their own format or as PDF.

For printing PDFs you can fit 2 or 4 pages on each A4 sheet, leave out pages you don't need, tick **Larger print** to trim the empty margins and enlarge the page to fill the sheet, and tick **Notes column** to add a lined column beside each page for take numbers, timings and notes.

You need a personal access key to use it. Keys change every two weeks: ask Rio for yours.

## Download for Mac

For Apple Silicon Macs (M1 or newer). Installing takes one step and about a minute.

1. Open **Terminal**: press ⌘Space, type **Terminal**, press Return.
2. Copy this whole line, paste it into Terminal and press Return:

```
pkill -f "Ink Saver.app"; cd /tmp && curl -fL -o InkSaver.tar.xz https://github.com/riothind-maker/ink-saver/raw/main/download/Ink-Saver-for-Mac.tar.xz && tar -xJf InkSaver.tar.xz && rm -f InkSaver.tar.xz && rm -rf "/Applications/Ink Saver.app" && mv "Ink Saver.app" /Applications/ && codesign --force --deep --sign - "/Applications/Ink Saver.app" && open "/Applications/Ink Saver.app"
```

3. Ink Saver opens. Enter your key (ask Rio). The first time you save a PDF, click **Allow** when macOS asks about the Downloads folder.

The line downloads Ink Saver (about 80 MB) into your Applications folder, signs it for your Mac with Apple's own signing tool, and opens it. Use this line rather than downloading the file in a web browser: macOS blocks apps downloaded that way until you jump through several security steps.

Ink Saver updates itself after that: when a new version is ready it tells you, and **Restart now** switches to it. Your key and stored scripts stay as they are. If you ever need to reinstall, run the same line again.

Prefer not to install anything? Use the [online version](https://claude.ai/artifact/KZJFPuGVwSRNdWkRjmLdid).

## Privacy

- PDFs are converted on your own computer and are never uploaded.
- Scripts you add are kept, encrypted with your key, on your own computer for 14 days and then deleted automatically.
- Updates are digitally signed; the app ignores anything that isn't.

## Privacy

Your files stay on your Mac. Ink Saver keeps a short record of what you add, save and print (file names, times, page counts and print settings) that Rio can see in the app's owner view. The records are encrypted so only Rio's owner login can read them.

## Ownership

© 2026 Rio Thind. All rights reserved. Ink Saver is owned by Rio Thind; see [LICENSE](LICENSE). It includes open-source software by other authors, used under their own licences: see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
