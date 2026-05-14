const CURRENT_JOB_KEY = "geminiExporterCurrentJob";
const EXPORT_PREFIX = "geminiExport:";
const CONTENT_SCRIPT_PATH = "src/scripts/content.js";
const EXPORT_PAGE_PATH = "src/pages/export/export.html";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "GEMINI_EXPORTER_START_EXPORT") {
    startExportJob(message)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "GEMINI_EXPORTER_JOB_PROGRESS") {
    updateJobProgress(message.jobId, message.patch)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "GEMINI_EXPORTER_JOB_DONE") {
    completeExportJob(message.jobId, message.summary)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "GEMINI_EXPORTER_JOB_FAILED") {
    failExportJob(message.jobId, message.error)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "GEMINI_EXPORTER_OPEN_EXPORT") {
    openExportTab(message.exportId)
      .then((tab) => sendResponse({ ok: true, tabId: tab.id }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  return false;
});

async function startExportJob(message) {
  const { tabId, tabUrl, options } = message;
  if (!tabId) throw new Error("No Gemini tab was selected.");
  if (!isGeminiUrl(tabUrl || "")) {
    throw new Error("Open a Gemini chat before starting the export.");
  }

  const jobId = createId();
  const now = new Date().toISOString();
  const job = {
    id: jobId,
    tabId,
    sourceUrl: tabUrl,
    status: "starting",
    phase: "Starting export",
    percent: 2,
    messageCount: 0,
    exportId: null,
    error: null,
    options,
    startedAt: now,
    updatedAt: now
  };

  await storageSet({ [CURRENT_JOB_KEY]: job });

  try {
    await ensureContentScript(tabId);

    const response = await tabsSendMessage(tabId, {
      type: "GEMINI_EXPORTER_START_JOB",
      jobId,
      options
    });

    if (!response?.ok) {
      throw new Error(response?.error || "The Gemini tab could not start the export.");
    }

    await updateJobProgress(jobId, {
      status: "running",
      phase: "Capturing chat",
      percent: 5
    });
  } catch (error) {
    await failExportJob(jobId, error.message);
    throw error;
  }

  return { jobId };
}

async function updateJobProgress(jobId, patch = {}) {
  const stored = await storageGet(CURRENT_JOB_KEY);
  const current = stored[CURRENT_JOB_KEY];
  if (!current || current.id !== jobId) return;

  await storageSet({
    [CURRENT_JOB_KEY]: {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString()
    }
  });
}

async function completeExportJob(jobId, summary = {}) {
  const exportId = summary.exportId || jobId;
  await updateJobProgress(jobId, {
    status: "complete",
    phase: "Export ready",
    percent: 100,
    exportId,
    messageCount: summary.messageCount || 0,
    stats: summary.stats || null,
    completedAt: new Date().toISOString()
  });

  const tab = await openExportTab(exportId);
  return { exportId, tabId: tab.id };
}

async function failExportJob(jobId, error) {
  await updateJobProgress(jobId, {
    status: "error",
    phase: "Export failed",
    percent: 100,
    error: error || "The export failed."
  });
}

async function openExportTab(exportId) {
  if (!exportId) throw new Error("No export id was provided.");

  const url = chrome.runtime.getURL(`${EXPORT_PAGE_PATH}?id=${encodeURIComponent(exportId)}`);
  return await chromeCall(chrome.tabs.create, { url });
}

async function ensureContentScript(tabId) {
  try {
    await tabsSendMessage(tabId, { type: "GEMINI_EXPORTER_PING" });
  } catch (error) {
    await chromeCall(chrome.scripting.executeScript, {
      target: { tabId },
      files: [CONTENT_SCRIPT_PATH]
    });
    await tabsSendMessage(tabId, { type: "GEMINI_EXPORTER_PING" });
  }
}

function tabsSendMessage(tabId, message) {
  return chromeCall(chrome.tabs.sendMessage, tabId, message);
}

function isGeminiUrl(url) {
  return /^https:\/\/(gemini|bard)\.google\.com\//i.test(url);
}

function createId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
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
