# 📄 Gemini Chat PDF Exporter

A Chrome/Edge extension designed to seamlessly export your current Gemini or Bard conversations into a clean, customizable, and print-ready PDF format.

## 🧑‍💻 For Users

### 🌟 Features
- **Flexible Exporting:** Choose to export only your questions, only Gemini's replies, or the entire conversation.
- **Rich Formatting:** Perfectly preserves text styling, lists, tables, code blocks, links, and accessible images.
- **Smart Placeholders:** Automatically handles unsupported media with clean placeholders.
- **Background Processing:** Continues export jobs safely even if the popup window closes, displaying progress directly on the page.

### 🚀 Installation
1. Open Chrome/Edge and navigate to your extensions page (`chrome://extensions`).
2. Toggle **Developer mode** on.
3. Click **Load unpacked** and select this directory.

*(For a more detailed breakdown of usage and print previews, see the [User Guide](README_USER.md))*

---

## 🛠️ For Developers

### 🏗️ Architecture & Tech Stack
- **Environment:** Chrome Extension Manifest V3
- **Core Components:**
  - `background.js`: Service worker handling long-running export tasks so the popup can be safely closed.
  - `content.js`: Extracts DOM data directly from the Gemini React structure.
  - `export.js` / `export.html`: Constructs the final printable view and triggers the browser's print-to-PDF dialogue.
  - Content Security Policy (CSP) is strict, requiring careful handling of inline styles and blob URLs.

### ⚙️ Development Setup
- Modifying extraction logic requires analyzing Gemini's highly dynamic DOM classes. Use `content.js` to adjust selector fallbacks.
- Refer to the [Developer Guide](README_DEVELOPER.md) for full documentation on storage keys, message passing structures, and maintenance notes.
