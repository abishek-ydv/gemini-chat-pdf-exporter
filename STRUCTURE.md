# Project Structure

This document outlines the organized folder structure of the Gemini Export project.

## Directory Layout

```text
gemini-chat-pdf-exporter/
|-- manifest.json                    # Chrome extension manifest (entry point; must stay in root)
|-- src/                             # Source code directory
|   |-- scripts/                     # Core extension scripts
|   |   |-- background.js            # Service worker for background tasks
|   |   `-- content.js               # Content script for DOM extraction
|   |
|   |-- pages/                       # UI pages
|   |   |-- popup/                   # Popup extension UI
|   |   |   |-- popup.html
|   |   |   |-- popup.js
|   |   |   `-- popup.css
|   |   |
|   |   `-- export/                  # Export preview page
|   |       |-- export.html
|   |       |-- export.js
|   |       `-- export.css
|   |
|   `-- icons/                       # Brand assets
|       |-- icon-gemini-dark.png
|       |-- icon-gemini-light.png
|       `-- gemini-avatar.svg
|
|-- README.md
|-- STRUCTURE.md
|-- .gitignore
`-- .git/
```

## How to Use

### For Development

1. Modify extension scripts in `src/scripts/`.
2. Update UI pages in `src/pages/popup/` and `src/pages/export/`.
3. Keep page-specific CSS in the same folder as the page that loads it.

### For Chrome Extension Installation

1. Go to `chrome://extensions` or `edge://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the project root directory, the one containing `manifest.json`.
4. Chrome will automatically locate the root manifest.

## File Relationships

### manifest.json

- Located: `manifest.json`
- Service worker: `src/scripts/background.js`
- Content script: `src/scripts/content.js`
- Popup page: `src/pages/popup/popup.html`
- Icons: `src/icons/icon-gemini-*.png`

### src/scripts/background.js

- Opens export previews at `src/pages/export/export.html?id=<id>`.
- Re-injects the content script from `src/scripts/content.js` when the Gemini tab has not loaded it yet.

### src/pages/popup/popup.html

- Loads `popup.css` and `popup.js` from the same folder.
- References popup header icons with `../../icons/icon-gemini-*.png`.

### src/pages/export/export.html

- Loads `export.css` and `export.js` from the same folder.
- References toolbar icons with `../../icons/icon-gemini-*.png`.
- `export.js` resolves the Gemini message avatar from `src/icons/gemini-avatar.svg`.

## Design System

All UI pages use the same design system defined in their respective CSS files:

- Dark/light theme support
- Custom thin scrollbars matching the theme
- Consistent spacing and typography
- Accent color: `#8ab4ff` (dark), `#315fcb` (light)
