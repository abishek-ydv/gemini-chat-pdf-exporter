# Gemini Chat PDF Exporter Developer Guide

This is a Manifest V3 Chrome/Edge extension. It exports the currently open Gemini chat by running capture work in the Gemini tab, storing job state in `chrome.storage.local`, then rendering a print-ready preview page.

## File Map

- `manifest.json`: MV3 permissions, content script registration, and background service worker.
- `background.js`: starts export jobs, stores progress, opens preview tabs.
- `content.js`: runs inside Gemini, scrolls/captures messages, sanitizes content, stores export payloads, and shows the in-page progress widget.
- `popup.html`, `popup.css`, `popup.js`: popup controls, system-aware UI, job status, and export launch.
- `export.html`, `export.css`, `export.js`: print preview, live appearance controls, themes, and browser print handoff.
- `icon-gemini-dark.png`, `icon-gemini-light.png`: bundled extension/menu icons. The manifest uses the dark icon by default.
- `README.md`: guide index.
- `README_USER.md`: user instructions.
- `README_DEVELOPER.md`: this file.

## Storage Keys

- `geminiExporterOptions`: last popup export options.
- `geminiExporterCurrentJob`: current or latest export job progress.
- `geminiExporterPrintStyle`: last preview-page style choices.
- `geminiExport:<id>`: captured export payload used by `export.html`.

## Export Flow

1. Popup validates the active tab is Gemini.
2. Popup sends `GEMINI_EXPORTER_START_EXPORT` to the background service worker.
3. Background creates a job in `chrome.storage.local`.
4. Background ensures `content.js` is present in the Gemini tab.
5. Content script runs the capture job and reports progress with `GEMINI_EXPORTER_JOB_PROGRESS`.
6. Content script stores `geminiExport:<id>` and sends `GEMINI_EXPORTER_JOB_DONE`.
7. Background marks the job complete and opens `export.html?id=<id>`.
8. Export page reads the payload, renders the transcript, and lets the user print.

## Capture Notes

Gemini is a private app with changing DOM structure. The scraper uses:

- Known Gemini elements such as `user-query` and `model-response`.
- Turn-first extraction when conversation turn containers are available.
- Fallback role inference from classes, attributes, and text.
- Top-to-bottom scroll capture for virtualized/lazy-loaded chats.
- Deduplication that preserves repeated prompts when they are separate occurrences.

When fixing ordering bugs, prefer improving turn grouping before adding broader selector fallbacks.

## Theme Notes

The popup follows `prefers-color-scheme`, while new exports default to the `dark` print theme. The export preview supports:

- `system`
- `clean`
- `ink`
- `warm`
- `dark`
- `midnight`

The export preview also supports icon-only layouts: `icon-chat` and `icon-document`. These render user/Gemini avatars in the label column and suppress visible role names and message numbers.

Generated image capture intentionally keeps large media inside clickable controls, background-image blocks, and canvas elements, while filtering small Gemini UI/logo icons.

Dark PDF output depends on browser print settings. `export.css` uses `print-color-adjust: exact`, but Chrome/Edge may still require users to enable background graphics.

## Local Checks

Run these from the extension folder:

```powershell
node --check background.js
node --check content.js
node --check popup.js
node --check export.js
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8')); console.log('manifest ok')"
node -e "const fs=require('fs'); for (const file of ['export.css','popup.css']) { const s=fs.readFileSync(file,'utf8'); let n=0; for (const ch of s) { if (ch==='{') n++; if (ch==='}') n--; if (n<0) throw new Error(file+' extra }'); } if(n) throw new Error(file+' unbalanced braces '+n); console.log(file+' braces ok'); }"
```

## Manual QA

1. Reload the unpacked extension.
2. Refresh a Gemini chat.
3. Export with **Fast adaptive** and verify message order.
4. Export with **Thorough** on a long chat and verify older messages load.
5. Close the popup during export and reopen it to verify progress persists.
6. Test preview themes, especially **System**, **Dark**, and **Midnight**.
7. Test icon chat and icon document layouts.
8. Test **Single page** output on a long chat.
9. Save a PDF with background graphics enabled and disabled.
