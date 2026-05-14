# Gemini Export

**Chat to PDF**

Gemini Export is a Chrome/Edge extension designed to seamlessly export your current Gemini or Bard conversations into a clean, customizable, and print-ready PDF format.

---

## 🌟 Features

- **Flexible Exporting:** Choose to export only your questions, only Gemini's replies, or the entire conversation.
- **Rich Formatting:** Perfectly preserves text styling, lists, tables, code blocks, links, and accessible images.
- **Smart Placeholders:** Automatically handles unsupported media with clean placeholders.
- **Background Processing:** Continues export jobs safely even if the popup window closes, displaying progress directly on the page.
- **Multiple Themes:** System, Clean, Ink, Warm, Dark, or Midnight themes for PDF output.
- **Flexible Layouts:** Chat, Document, Transcript, Chat with icons, Document with icons, or Icon transcript layouts with adjustable text size and page margins.

---

## 🧑‍💻 For Users

### 🚀 Installation

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Choose the project folder.
5. Open or refresh a Gemini chat at `https://gemini.google.com/`.

### 📤 Export A Chat

1. Open the Gemini chat you want to export.
2. Click the extension icon.
3. Choose what to include:
   - Questions and replies
   - Gemini replies only
   - User questions only
4. Choose a capture mode:
   - **Fast adaptive** for most chats.
   - **Balanced** when fast capture misses a few messages.
   - **Thorough** for very long or heavily lazy-loaded chats.
   - **Visible only** when you only need what is already loaded on screen.
5. Select layout, theme, page size, and text size. The default theme is **Ink**.
6. Select **Create export**.

The export continues even if the popup closes. Progress appears in the popup and as a small widget on the Gemini page.

### 🎨 Print Preview

After capture finishes, the extension opens a preview tab. You can change these before saving:

- **Layout:** chat, document, or transcript.
- **Icon layouts:** Chat with icons, Document with icons, and Icon transcript use user/Gemini icons without visible role labels or message numbers. Icon transcript is the default layout.
- **Flow:** compact or readable.
- **Theme:** system, clean, ink, warm, dark, or midnight.
- **Text size:** 11px to 20px, default 14px.
- **Page size:** A4, Letter, or Single page (one continuous PDF page).
- **Print margin:** Controls the safe inner padding of the PDF page (5mm to 24mm, default 10mm).
- **Reset:** Returns print appearance settings to the extension defaults.

Select **Save as PDF** to open the browser print dialog.

### 🌙 Dark Themes

The popup follows your system theme, but the export theme defaults to **Ink**. For the PDF content, choose **System**, **Dark**, or **Midnight** from the preview theme selector.

Chrome and Edge may require **Background graphics** in the print dialog for dark backgrounds to appear exactly in the saved PDF.

### 🔧 Troubleshooting

- **Extension doesn't start:** Refresh the Gemini tab after loading or reloading the extension.
- **Older messages missing:** Use **Thorough** capture mode.
- **PDF order looks wrong:** Reload the extension and refresh Gemini before exporting again.
- **Images missing:** Gemini may have used protected or temporary image URLs. The exporter will insert placeholders when images cannot be loaded.
- **Small UI icons appearing:** Small Gemini UI icons are ignored so they do not appear as exported response images.
- **Dark PDF colors print as white:** Enable background graphics in the browser print dialog.

---

## 🛠️ For Developers

### 🏗️ Architecture & Tech Stack

- **Environment:** Chrome Extension Manifest V3
- **Core Components:**
  - `src/scripts/background.js`: Service worker handling long-running export tasks so the popup can be safely closed.
  - `src/scripts/content.js`: Extracts DOM data directly from the Gemini React structure.
  - `src/pages/export/export.js` / `src/pages/export/export.html`: Constructs the final printable view and triggers the browser's print-to-PDF dialogue.
  - Content Security Policy (CSP) is strict, requiring careful handling of inline styles and blob URLs.

### 📁 File Structure

```text
src/
├── scripts/
│   ├── background.js         - Starts export jobs, stores progress, opens preview tabs
│   └── content.js            - Runs inside Gemini, captures messages, sanitizes content, shows progress widget
├── pages/
│   ├── popup/
│   │   ├── popup.html        - Popup UI with export controls
│   │   ├── popup.js          - Popup logic and job status management
│   │   └── popup.css         - Popup styling with custom thin scrollbars
│   └── export/
│       ├── export.html       - Print preview page
│       ├── export.js         - Print preview logic and appearance controls
│       └── export.css        - Export styling and themes
└── icons/
    ├── icon-gemini-dark.png  - Dark mode extension icon
    ├── icon-gemini-light.png - Light mode extension icon
    └── gemini-avatar.svg     - Brand avatar

manifest.json                 - Chrome extension manifest (in root as required)
README.md                     - This documentation
STRUCTURE.md                  - Folder organization details
.gitignore
```

### 💾 Storage Keys

- `geminiExporterOptions`: Last popup export options.
- `geminiExporterCurrentJob`: Current or latest export job progress.
- `geminiExporterPrintStyle`: Last preview-page style choices.
- `geminiExport:<id>`: Captured export payload used by `src/pages/export/export.html`.

### 🔄 Export Flow

1. Popup validates the active tab is Gemini.
2. Popup sends `GEMINI_EXPORTER_START_EXPORT` to the background service worker.
3. Background creates a job in `chrome.storage.local`.
4. Background ensures `src/scripts/content.js` is present in the Gemini tab.
5. Content script runs the capture job and reports progress with `GEMINI_EXPORTER_JOB_PROGRESS`.
6. Content script stores `geminiExport:<id>` and sends `GEMINI_EXPORTER_JOB_DONE`.
7. Background marks the job complete and opens `src/pages/export/export.html?id=<id>`.
8. Export page reads the payload, renders the transcript, and lets the user print.

### 📸 Capture Notes

Gemini is a private app with changing DOM structure. The scraper uses:

- Known Gemini elements such as `user-query` and `model-response`.
- Turn-first extraction when conversation turn containers are available.
- Fallback role inference from classes, attributes, and text.
- Top-to-bottom scroll capture for virtualized/lazy-loaded chats.
- Deduplication that preserves repeated prompts when they are separate occurrences.

When fixing ordering bugs, prefer improving turn grouping before adding broader selector fallbacks.

### 🎨 Theme Notes

The popup follows `prefers-color-scheme`, while new exports default to the `ink` print theme. The export preview supports:

- `system`
- `clean`
- `ink`
- `warm`
- `dark`
- `midnight`

The export preview also supports icon-only layouts: `icon-chat`, `icon-document`, and `icon-transcript`. These render user/Gemini avatars in the label column and suppress visible role names and message numbers.

Generated image capture intentionally keeps large media inside clickable controls, background-image blocks, and canvas elements, while filtering small Gemini UI/logo icons.

Dark PDF output depends on browser print settings. `export.css` uses `print-color-adjust: exact`, but Chrome/Edge may still require users to enable background graphics.

### ✅ Local Checks

Run these from the extension folder:

```powershell
node --check src/scripts/background.js
node --check src/scripts/content.js
node --check src/pages/popup/popup.js
node --check src/pages/export/export.js
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8')); console.log('manifest ok')"
node -e "const fs=require('fs'); for (const file of ['src/pages/export/export.css','src/pages/popup/popup.css']) { const s=fs.readFileSync(file,'utf8'); let n=0; for (const ch of s) { if (ch==='{') n++; if (ch==='}') n--; if (n<0) throw new Error(file+' extra }'); } if(n) throw new Error(file+' unbalanced braces '+n); console.log(file+' braces ok'); }"
```

### 🧪 Manual QA

1. Reload the unpacked extension.
2. Refresh a Gemini chat.
3. Export with **Fast adaptive** and verify message order.
4. Export with **Thorough** on a long chat and verify older messages load.
5. Close the popup during export and reopen it to verify progress persists.
6. Test preview themes, especially **System**, **Dark**, and **Midnight**.
7. Test Chat with icons, Document with icons, and Icon transcript layouts.
8. Test **Single page** output on a long chat.
9. Save a PDF with background graphics enabled and disabled.

---

## 📋 Project Structure

See [STRUCTURE.md](STRUCTURE.md) for detailed folder organization and file relationships.
