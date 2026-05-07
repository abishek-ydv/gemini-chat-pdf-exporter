# Gemini Chat PDF Exporter User Guide

Export a Gemini conversation from Chrome or Edge into a PDF with selectable content, layout, theme, and print settings.

## Install

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Choose the `gemini-chat-pdf-exporter` folder.
5. Open or refresh a Gemini chat at `https://gemini.google.com/`.

## Export A Chat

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
5. Select layout, theme, page size, and text size. The default theme is **Dark**.
6. Select **Create export**.

The export continues even if the popup closes. Progress appears in the popup and as a small widget on the Gemini page.

## Print Preview

After capture finishes, the extension opens a preview tab. You can change these before saving:

- Layout: chat, document, or transcript.
- Icon layouts: icon chat and icon document use user/Gemini icons without visible role labels or message numbers.
- Flow: compact or readable.
- Theme: system, clean, ink, warm, dark, or midnight.
- Text size.
- Page size, including **Single page** for one continuous PDF page.
- Print margin, which controls the safe inner padding of the PDF page. The default is 14mm.
- Reset returns print appearance settings to the extension defaults.

Select **Save as PDF** to open the browser print dialog.

## Dark Themes

The popup follows your system theme, but the export theme defaults to **Dark**. For the PDF content, choose **System**, **Dark**, or **Midnight** from the preview theme selector.

Chrome and Edge may require **Background graphics** in the print dialog for dark backgrounds to appear exactly in the saved PDF.

## Troubleshooting

- If the extension does not start, refresh the Gemini tab after loading or reloading the extension.
- If older messages are missing, use **Thorough** capture.
- If the PDF order looks wrong after an update, reload the extension and refresh Gemini before exporting again.
- If images are missing, Gemini may have used protected or temporary image URLs. The exporter will insert placeholders when images cannot be loaded.
- Small Gemini UI icons are ignored so they do not appear as exported response images.
- Large generated images are captured from normal images, background images, and canvas-backed image areas when the browser allows it.
- If dark PDF colors print as white, enable background graphics in the browser print dialog.
