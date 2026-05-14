const CURRENT_JOB_KEY = "geminiExporterCurrentJob";
const THEME_DEFAULT_VERSION = 2;
const LAYOUT_DEFAULT_VERSION = 1;
const APPEARANCE_DEFAULT_VERSION = 1;

const DEFAULT_OPTIONS = {
  includeMode: "both",
  layout: "icon-transcript",
  flowMode: "compact",
  captureMode: "fast",
  theme: "ink",
  pageSize: "A4",
  fontSize: 14,
  includeImages: true,
  showMeta: true,
  loadFullHistory: true,
  autoPrint: true,
  themeDefaultVersion: THEME_DEFAULT_VERSION,
  layoutDefaultVersion: LAYOUT_DEFAULT_VERSION,
  appearanceDefaultVersion: APPEARANCE_DEFAULT_VERSION
};

const form = document.getElementById("exportForm");
const statusEl = document.getElementById("status");
const exportButton = document.getElementById("exportButton");
const fontSize = document.getElementById("fontSize");
const fontSizeValue = document.getElementById("fontSizeValue");
const statusDot = document.querySelector(".status-dot");
const jobPanel = document.getElementById("jobPanel");
const jobPhase = document.getElementById("jobPhase");
const jobPercent = document.getElementById("jobPercent");
const jobDetail = document.getElementById("jobDetail");
const progressFill = document.getElementById("progressFill");
const openExportButton = document.getElementById("openExportButton");

let latestJob = null;

document.addEventListener("DOMContentLoaded", async () => {
  await restoreOptions();
  updateFontSizeLabel();
  await refreshJobStatus();
});

fontSize.addEventListener("input", updateFontSizeLabel);
openExportButton.addEventListener("click", openLatestExport);

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes[CURRENT_JOB_KEY]) return;
  renderJob(changes[CURRENT_JOB_KEY].newValue || null);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await startExport();
});

async function restoreOptions() {
  try {
    const saved = await storageGet("geminiExporterOptions");
    const savedOptions = saved.geminiExporterOptions || {};
    const options = { ...DEFAULT_OPTIONS, ...savedOptions };
    let shouldPersistOptions = false;

    if (savedOptions.themeDefaultVersion !== THEME_DEFAULT_VERSION) {
      options.theme = DEFAULT_OPTIONS.theme;
      options.themeDefaultVersion = THEME_DEFAULT_VERSION;
      shouldPersistOptions = true;
    }

    if (savedOptions.layoutDefaultVersion !== LAYOUT_DEFAULT_VERSION) {
      options.layout = DEFAULT_OPTIONS.layout;
      options.layoutDefaultVersion = LAYOUT_DEFAULT_VERSION;
      shouldPersistOptions = true;
    }

    if (savedOptions.appearanceDefaultVersion !== APPEARANCE_DEFAULT_VERSION) {
      if (savedOptions.fontSize == null || Number(savedOptions.fontSize) === 15) {
        options.fontSize = DEFAULT_OPTIONS.fontSize;
      }
      options.appearanceDefaultVersion = APPEARANCE_DEFAULT_VERSION;
      shouldPersistOptions = true;
    }

    if (shouldPersistOptions) {
      await storageSet({ geminiExporterOptions: options });
    }

    for (const [key, value] of Object.entries(options)) {
      const input = form.elements[key];
      if (!input) continue;
      if (input.type === "checkbox") input.checked = Boolean(value);
      else input.value = String(value);
    }
  } catch (error) {
    setStatus(`Could not restore saved settings: ${error.message}`, "error");
  }
}

async function refreshJobStatus() {
  const stored = await storageGet(CURRENT_JOB_KEY);
  renderJob(stored[CURRENT_JOB_KEY] || null);
}

function updateFontSizeLabel() {
  fontSizeValue.value = `${fontSize.value}px`;
}

async function startExport() {
  setBusy(true);
  setStatus("Starting export in the Gemini tab...");

  try {
    const options = readOptions();
    await storageSet({ geminiExporterOptions: options });

    const [tab] = await chromeCall(chrome.tabs.query, { active: true, currentWindow: true });
    if (!tab || !tab.id) throw new Error("No active tab found.");
    if (!isGeminiUrl(tab.url || "")) {
      throw new Error("Open a chat on gemini.google.com first, then run the exporter.");
    }

    const response = await runtimeSendMessage({
      type: "GEMINI_EXPORTER_START_EXPORT",
      tabId: tab.id,
      tabUrl: tab.url,
      options
    });

    if (!response?.ok) {
      throw new Error(response?.error || "The export could not be started.");
    }

    setStatus("Export started. You can close this popup; progress is saved and shown on the Gemini page.");
    await refreshJobStatus();
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

function readOptions() {
  const loadFullHistory = form.elements.captureMode.value === "visible"
    ? false
    : form.elements.loadFullHistory.checked;

  return {
    includeMode: form.elements.includeMode.value,
    layout: form.elements.layout.value,
    flowMode: form.elements.flowMode.value,
    captureMode: form.elements.captureMode.value,
    theme: form.elements.theme.value,
    pageSize: form.elements.pageSize.value,
    fontSize: Number(form.elements.fontSize.value),
    includeImages: form.elements.includeImages.checked,
    showMeta: form.elements.showMeta.checked,
    loadFullHistory,
    autoPrint: form.elements.autoPrint.checked,
    themeDefaultVersion: THEME_DEFAULT_VERSION,
    layoutDefaultVersion: LAYOUT_DEFAULT_VERSION,
    appearanceDefaultVersion: APPEARANCE_DEFAULT_VERSION
  };
}

async function openLatestExport() {
  if (!latestJob?.exportId) return;

  const response = await runtimeSendMessage({
    type: "GEMINI_EXPORTER_OPEN_EXPORT",
    exportId: latestJob.exportId
  });

  if (!response?.ok) {
    setStatus(response?.error || "Could not open the latest export.", "error");
  }
}

function renderJob(job) {
  latestJob = job;

  if (!job) {
    jobPanel.hidden = true;
    exportButton.disabled = false;
    setDotState("idle");
    return;
  }

  const percent = clamp(Number(job.percent) || 0, 0, 100);
  const running = job.status === "starting" || job.status === "running";

  jobPanel.hidden = false;
  jobPhase.textContent = job.phase || labelForStatus(job.status);
  jobPercent.textContent = `${Math.round(percent)}%`;
  progressFill.style.width = `${percent}%`;
  jobDetail.textContent = detailForJob(job);
  openExportButton.hidden = !(job.status === "complete" && job.exportId);
  exportButton.disabled = running;

  if (running) setDotState("running");
  else if (job.status === "complete") setDotState("complete");
  else if (job.status === "error") setDotState("error");
  else setDotState("idle");
}

function detailForJob(job) {
  if (job.status === "complete") {
    return `Ready with ${job.messageCount || 0} message${job.messageCount === 1 ? "" : "s"}.`;
  }

  if (job.status === "error") {
    return job.error || "The export failed.";
  }

  const count = job.messageCount ? `${job.messageCount} messages found. ` : "";
  return `${count}The job continues even if this popup closes.`;
}

function labelForStatus(status) {
  if (status === "complete") return "Export ready";
  if (status === "error") return "Export failed";
  if (status === "running") return "Capturing chat";
  return "Waiting";
}

function setBusy(isBusy) {
  if (isBusy) exportButton.disabled = true;
  else if (!latestJob || !["starting", "running"].includes(latestJob.status)) exportButton.disabled = false;
}

function setStatus(message, tone = "info") {
  statusEl.textContent = message;
  statusEl.dataset.tone = tone;
}

function setDotState(state) {
  statusDot.dataset.state = state;
}

function isGeminiUrl(url) {
  return /^https:\/\/(gemini|bard)\.google\.com\//i.test(url);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function runtimeSendMessage(message) {
  return chromeCall(chrome.runtime.sendMessage, message);
}

function chromeCall(fn, ...args) {
  return new Promise((resolve, reject) => {
    fn(...args, (result) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(result);
    });
  });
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
