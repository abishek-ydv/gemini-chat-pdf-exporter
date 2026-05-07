const STYLE_KEY = "geminiExporterPrintStyle";
const THEME_DEFAULT_VERSION = 1;
const DEFAULT_PRINT_STYLE = {
  layout: "chat",
  flowMode: "compact",
  theme: "dark",
  fontSize: 15,
  printMargin: 14,
  pageSize: "A4",
  themeDefaultVersion: THEME_DEFAULT_VERSION
};

const printButton = document.getElementById("printButton");
const resetButton = document.getElementById("resetButton");
const styleForm = document.getElementById("styleForm");
const styleFontSize = document.getElementById("styleFontSize");
const styleFontSizeValue = document.getElementById("styleFontSizeValue");
const styleMargin = document.getElementById("styleMargin");
const styleMarginValue = document.getElementById("styleMarginValue");

let currentPayload = null;

printButton.addEventListener("click", () => window.print());
resetButton.addEventListener("click", resetPrintSettings);

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const exportId = new URLSearchParams(location.search).get("id");
    if (!exportId) throw new Error("Missing export id.");

    const stored = await storageGet([`geminiExport:${exportId}`, STYLE_KEY]);
    const payload = stored[`geminiExport:${exportId}`];
    if (!payload) throw new Error("Export data was not found. Please create the export again from the Gemini tab.");

    const savedStyle = stored[STYLE_KEY] || {};
    if (savedStyle.themeDefaultVersion !== THEME_DEFAULT_VERSION) {
      savedStyle.theme = "dark";
      savedStyle.themeDefaultVersion = THEME_DEFAULT_VERSION;
      await storageSet({ [STYLE_KEY]: savedStyle });
    }
    currentPayload = {
      conversation: payload.conversation,
      options: normalizeOptions({ ...payload.options, ...savedStyle })
    };

    bindStyleControls();
    syncStyleControls(currentPayload.options);
    renderExport(currentPayload);
    configurePageSize(currentPayload.options);

    if (currentPayload.options.autoPrint) {
      await waitForImages();
      configurePageSize(currentPayload.options);
      setTimeout(() => window.print(), 350);
    }
  } catch (error) {
    renderError(error);
  }
});

function bindStyleControls() {
  styleForm.addEventListener("input", applyStyleControls);
  styleForm.addEventListener("change", applyStyleControls);
}

async function applyStyleControls() {
  if (!currentPayload) return;

  currentPayload.options = normalizeOptions({
    ...currentPayload.options,
    layout: styleForm.elements.layout.value,
    flowMode: styleForm.elements.flowMode.value,
    theme: styleForm.elements.theme.value,
    fontSize: Number(styleForm.elements.fontSize.value),
    printMargin: Number(styleForm.elements.printMargin.value),
    pageSize: styleForm.elements.pageSize.value
  });

  syncStyleLabels(currentPayload.options);
  renderExport(currentPayload);
  configurePageSize(currentPayload.options);

  await storageSet({
    [STYLE_KEY]: pickStyleOptions(currentPayload.options)
  });
}

async function resetPrintSettings() {
  if (!currentPayload) return;

  currentPayload.options = normalizeOptions({
    ...currentPayload.options,
    ...DEFAULT_PRINT_STYLE
  });

  syncStyleControls(currentPayload.options);
  renderExport(currentPayload);
  configurePageSize(currentPayload.options);
  await storageSet({ [STYLE_KEY]: pickStyleOptions(currentPayload.options) });
}

function syncStyleControls(options) {
  styleForm.elements.layout.value = options.layout;
  styleForm.elements.flowMode.value = options.flowMode;
  styleForm.elements.theme.value = options.theme;
  styleForm.elements.fontSize.value = String(options.fontSize);
  styleForm.elements.printMargin.value = String(options.printMargin);
  styleForm.elements.pageSize.value = options.pageSize;
  syncStyleLabels(options);
}

function syncStyleLabels(options) {
  styleFontSizeValue.value = `${options.fontSize}px`;
  styleMarginValue.value = `${options.printMargin}mm`;
}

function pickStyleOptions(options) {
  return {
    layout: options.layout,
    flowMode: options.flowMode,
    theme: options.theme,
    fontSize: options.fontSize,
    printMargin: options.printMargin,
    pageSize: options.pageSize,
    themeDefaultVersion: THEME_DEFAULT_VERSION
  };
}

function normalizeOptions(options) {
  const validLayouts = ["chat", "document", "compact", "icon-chat", "icon-document"];
  const validPageSizes = ["A4", "Letter", "Single"];

  return {
    ...options,
    layout: validLayouts.includes(options.layout) ? options.layout : "chat",
    flowMode: ["compact", "readable"].includes(options.flowMode) ? options.flowMode : "compact",
    theme: ["system", "clean", "ink", "warm", "dark", "midnight"].includes(options.theme) ? options.theme : "dark",
    pageSize: validPageSizes.includes(options.pageSize) ? options.pageSize : "A4",
    fontSize: clamp(Number(options.fontSize) || 15, 11, 20),
    printMargin: clamp(Number(options.printMargin) || 14, 10, 24)
  };
}

function renderExport(payload) {
  const { conversation, options } = payload;
  applyThemeClass(options.theme);
  const sheet = document.createElement("section");
  sheet.className = [
    "sheet",
    `layout-${safeToken(options.layout, "chat")}`,
    `flow-${safeToken(options.flowMode || "compact", "compact")}`,
    `theme-${safeToken(options.theme, "dark")}`
  ].join(" ");

  document.documentElement.style.setProperty("--export-font-size", `${Number(options.fontSize) || 15}px`);

  if (options.showMeta) {
    sheet.appendChild(renderHeader(conversation));
  }

  const messages = document.createElement("div");
  messages.className = "messages";

  for (const message of conversation.messages) {
    messages.appendChild(renderMessage(message, options));
  }

  if (!conversation.messages.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "No messages matched these export settings.";
    messages.appendChild(empty);
  }

  sheet.appendChild(messages);
  getExportRoot().replaceChildren(sheet);
  document.title = `${conversation.title || "Gemini Chat"} - PDF Export`;
}

function applyThemeClass(theme) {
  const classes = ["theme-system", "theme-clean", "theme-ink", "theme-warm", "theme-dark", "theme-midnight"];
  document.body.classList.remove(...classes);
  document.body.classList.add(`theme-${safeToken(theme || "dark", "dark")}`);
}

function renderHeader(conversation) {
  const header = document.createElement("header");
  header.className = "doc-header";

  const title = document.createElement("h2");
  title.textContent = conversation.title || "Gemini conversation";

  const meta = document.createElement("p");
  meta.className = "meta";

  const exportedAt = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(conversation.exportedAt));

  const source = document.createElement("a");
  source.href = conversation.sourceUrl;
  source.textContent = conversation.sourceUrl;
  source.rel = "noreferrer";
  source.target = "_blank";

  const dateLine = document.createElement("span");
  dateLine.textContent = `Exported ${exportedAt}`;

  const countLine = document.createElement("span");
  countLine.textContent = `${conversation.stats.totalMessages} messages, ${conversation.stats.images} images, ${conversation.stats.placeholders} placeholders`;

  const sourceLine = document.createElement("span");
  sourceLine.append("Source: ", source);

  meta.append(dateLine, countLine, sourceLine);
  header.append(title, meta);
  return header;
}

function renderMessage(message, options) {
  const article = document.createElement("article");
  article.className = `message ${message.role}`;

  const label = document.createElement("div");
  label.className = "message-label";

  if (usesIconIdentity(options.layout)) {
    label.appendChild(renderAvatar(message.role));
  } else {
    const role = document.createElement("span");
    role.textContent = message.role === "user" ? "You" : "Gemini";

    const number = document.createElement("span");
    number.className = "message-number";
    number.textContent = `#${message.index}`;

    label.append(role, number);
  }

  const body = document.createElement("div");
  body.className = "message-body";
  body.innerHTML = message.html;
  removeLeakedRoleLabels(body, message.role);

  if (!options.includeImages) {
    replaceImagesWithPlaceholders(body);
  } else {
    markBrokenImages(body);
  }

  article.append(label, body);
  return article;
}

function removeLeakedRoleLabels(container, role) {
  const labelPattern = role === "user"
    ? /^you\s+said$/i
    : /^(gemini|bard)\s+said$/i;

  for (const element of Array.from(container.querySelectorAll("h1, h2, h3, h4, h5, h6, p, div, span"))) {
    const text = normalizeLabelText(element.textContent || "");
    if (!labelPattern.test(text)) continue;
    if (element.querySelector("img, table, pre, code, .image-placeholder, [data-export-placeholder]")) continue;
    element.remove();
  }

  for (const node of Array.from(container.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE && labelPattern.test(normalizeLabelText(node.textContent || ""))) {
      node.remove();
    }
  }
}

function normalizeLabelText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function usesIconIdentity(layout) {
  return layout === "icon-chat" || layout === "icon-document";
}

function renderAvatar(role) {
  if (role === "assistant") {
    const avatar = document.createElement("span");
    avatar.className = "message-avatar gemini-avatar";
    const image = document.createElement("img");
    image.src = "gemini-avatar.svg";
    image.alt = "Gemini";
    image.width = 26;
    image.height = 26;
    avatar.appendChild(image);
    return avatar;
  }

  const avatar = document.createElement("span");
  avatar.className = "message-avatar user-avatar";
  avatar.setAttribute("role", "img");
  avatar.setAttribute("aria-label", "User");
  return avatar;
}

function replaceImagesWithPlaceholders(container) {
  for (const image of Array.from(container.querySelectorAll("img"))) {
    const placeholder = document.createElement("span");
    placeholder.className = "image-placeholder";
    placeholder.textContent = image.alt ? `[Image omitted: ${image.alt}]` : "[Image omitted]";
    image.replaceWith(placeholder);
  }
}

function markBrokenImages(container) {
  for (const image of Array.from(container.querySelectorAll("img"))) {
    image.addEventListener("error", () => {
      const placeholder = document.createElement("span");
      placeholder.className = "image-placeholder";
      placeholder.textContent = image.alt ? `[Image unavailable: ${image.alt}]` : "[Image unavailable]";
      image.replaceWith(placeholder);
    }, { once: true });
  }
}

function configurePageSize(options) {
  let style = document.getElementById("pageSizeStyle");
  if (!style) {
    style = document.createElement("style");
    style.id = "pageSizeStyle";
    document.head.appendChild(style);
  }

  const printMargin = Number(options.printMargin) || DEFAULT_PRINT_STYLE.printMargin;

  if (options.pageSize === "Single") {
    const height = getSinglePageHeightMm(printMargin);
    style.textContent = `@media print { @page { size: 210mm ${height}mm; margin: 0; background: var(--sheet-bg); } :root { --print-padding: ${printMargin}mm; --print-block-padding: ${printMargin}mm; --page-break-margin: 0mm; --page-min-height: ${height}mm; } }`;
    return;
  }

  const pageHeight = options.pageSize === "Letter" ? "279.4mm" : "297mm";
  style.textContent = `@media print { @page { size: ${options.pageSize}; margin: 0; background: var(--sheet-bg); } :root { --print-padding: ${printMargin}mm; --print-block-padding: ${printMargin}mm; --page-break-margin: 0mm; --page-min-height: ${pageHeight}; } }`;
}

function getSinglePageHeightMm(printMargin) {
  const root = getExportRoot();
  const heightPx = Math.max(root.scrollHeight, document.documentElement.scrollHeight, document.body.scrollHeight);
  const heightMm = Math.ceil((heightPx / 96) * 25.4) + Number(printMargin || 0) * 2;
  return clamp(heightMm, 297, 5000);
}

async function waitForImages() {
  const images = Array.from(document.images);
  await Promise.all(images.map((image) => {
    if (image.complete) return Promise.resolve();
    return new Promise((resolve) => {
      image.addEventListener("load", resolve, { once: true });
      image.addEventListener("error", resolve, { once: true });
      setTimeout(resolve, 2500);
    });
  }));
}

function renderError(error) {
  const sheet = document.createElement("section");
  sheet.className = "sheet";

  const title = document.createElement("h2");
  title.textContent = "Export failed";

  const message = document.createElement("p");
  message.className = "empty-state";
  message.textContent = error.message;

  sheet.append(title, message);
  getExportRoot().replaceChildren(sheet);
}

function getExportRoot() {
  const exportRoot = document.getElementById("exportRoot");
  if (!exportRoot) throw new Error("Export page root was not found.");
  return exportRoot;
}

function safeToken(value, fallback) {
  return /^[a-z0-9_-]+$/i.test(value || "") ? value : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function storageGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(keys, (result) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(result);
    });
  });
}

function storageSet(items) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(items, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}
