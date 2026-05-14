(() => {
  if (window.__geminiChatPdfExporterInstalled) return;
  window.__geminiChatPdfExporterInstalled = true;

  const ASSISTANT = "assistant";
  const USER = "user";
  const EXPORT_PREFIX = "geminiExport:";
  const SUPPORTED_MESSAGE_ROLES = new Set([ASSISTANT, USER]);
  let activeJob = null;
  let widget = null;
  let lastProgressSentAt = 0;
  let elementIdentityCounter = 0;
  let captureSequenceCounter = 0;
  const elementIdentities = new WeakMap();

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "GEMINI_EXPORTER_PING") {
      sendResponse({ ok: true });
      return false;
    }

    if (message?.type === "GEMINI_EXPORTER_START_JOB") {
      if (activeJob?.status === "running") {
        sendResponse({ ok: false, error: "An export is already running in this Gemini tab." });
        return false;
      }

      activeJob = {
        id: message.jobId,
        status: "running"
      };

      runExportJob(message.jobId, message.options || {});
      sendResponse({ ok: true });
      return false;
    }

    if (message?.type === "GEMINI_EXPORTER_SCRAPE") {
      scrapeConversation(message.options || {})
        .then((data) => sendResponse({ ok: true, data }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }

    return false;
  });

  async function runExportJob(jobId, options) {
    try {
      ensureProgressWidget();
      await reportJobProgress(jobId, {
        status: "running",
        phase: "Preparing Gemini chat",
        percent: 4,
        messageCount: 0
      }, true);

      const conversation = await scrapeConversation(options, jobId);
      const exportId = jobId;

      await storageSet({
        [`${EXPORT_PREFIX}${exportId}`]: {
          options,
          conversation
        }
      });

      await reportJobProgress(jobId, {
        status: "complete",
        phase: "Export ready",
        percent: 100,
        messageCount: conversation.messages.length,
        exportId
      }, true);

      await runtimeSendMessage({
        type: "GEMINI_EXPORTER_JOB_DONE",
        jobId,
        summary: {
          exportId,
          messageCount: conversation.messages.length,
          stats: conversation.stats
        }
      });

      activeJob = null;
      setTimeout(() => hideProgressWidget(), 5000);
    } catch (error) {
      await reportJobProgress(jobId, {
        status: "error",
        phase: "Export failed",
        percent: 100,
        error: error.message
      }, true);

      await runtimeSendMessage({
        type: "GEMINI_EXPORTER_JOB_FAILED",
        jobId,
        error: error.message
      }).catch(() => {});

      activeJob = null;
    }
  }

  async function scrapeConversation(options, jobId = null) {
    captureSequenceCounter = 0;
    const conversationRoot = findConversationRoot();
    let messages = options.loadFullHistory === false
      ? await extractMessages(conversationRoot)
      : await extractMessagesAcrossScroll(options, jobId);

    messages = reindexMessages(filterMessages(messages, options.includeMode));

    if (!messages.length) {
      throw new Error("No Gemini chat messages were found on this page.");
    }

    return {
      schemaVersion: 1,
      title: getConversationTitle(conversationRoot),
      sourceUrl: location.href,
      exportedAt: new Date().toISOString(),
      messages,
      stats: {
        totalMessages: messages.length,
        userMessages: messages.filter((message) => message.role === USER).length,
        assistantMessages: messages.filter((message) => message.role === ASSISTANT).length,
        images: messages.reduce((sum, message) => sum + message.images.length, 0),
        placeholders: messages.reduce((sum, message) => sum + message.placeholders.length, 0)
      }
    };
  }

  async function extractMessagesAcrossScroll(options = {}, jobId = null) {
    const profile = getCaptureProfile(options.captureMode);
    const scroller = findScrollContainer();
    if (!scroller) return extractMessages(findConversationRoot());

    const originalTop = getScrollTop(scroller);
    const harvested = [];

    await reportJobProgress(jobId, {
      phase: "Loading older messages",
      percent: 7,
      messageCount: 0
    });

    await scrollToConversationStart(scroller, profile, jobId);

    let stableBottomPasses = 0;
    let previousHeight = -1;
    let previousUniqueCount = -1;

    for (let pass = 0; pass < profile.maxPasses; pass += 1) {
      await clickExpandableHistoryControls(profile);
      harvested.push(...await extractMessages(findConversationRoot(), scroller));

      const top = getScrollTop(scroller);
      const maxTop = Math.max(0, getScrollHeight(scroller) - getClientHeight(scroller));
      const height = getScrollHeight(scroller);
      const uniqueCount = countUniqueMessages(harvested);
      const atBottom = top >= maxTop - 8;
      const scrollProgress = maxTop > 0 ? top / maxTop : pass / profile.maxPasses;
      const estimatedPercent = Math.min(92, 18 + Math.round(scrollProgress * 68));

      await reportJobProgress(jobId, {
        phase: profile.label,
        percent: estimatedPercent,
        messageCount: uniqueCount
      });

      if (atBottom && Math.abs(height - previousHeight) < 8 && uniqueCount === previousUniqueCount) {
        stableBottomPasses += 1;
      } else {
        stableBottomPasses = 0;
      }

      if (stableBottomPasses >= 2) break;

      const step = Math.max(profile.minStep, Math.floor(getClientHeight(scroller) * profile.stepRatio));
      const nextTop = Math.min(maxTop, top + step);
      previousHeight = height;
      previousUniqueCount = uniqueCount;

      setScrollTop(scroller, nextTop);
      await sleep(profile.delay);
    }

    harvested.push(...await extractMessages(findConversationRoot(), scroller));
    await reportJobProgress(jobId, {
      phase: "Finalizing transcript",
      percent: 94,
      messageCount: countUniqueMessages(harvested)
    }, true);

    setScrollTop(scroller, Math.min(originalTop, getScrollHeight(scroller)));
    await sleep(100);

    return dedupeAndIndex(harvested);
  }

  async function scrollToConversationStart(scroller, profile, jobId) {
    let stablePasses = 0;
    let previousHeight = getScrollHeight(scroller);

    for (let pass = 0; pass < profile.topPasses; pass += 1) {
      setScrollTop(scroller, 0);
      await sleep(profile.topDelay);
      await clickExpandableHistoryControls(profile);

      await reportJobProgress(jobId, {
        phase: "Loading older messages",
        percent: Math.min(18, 7 + Math.round((pass / profile.topPasses) * 11))
      });

      const nextHeight = getScrollHeight(scroller);
      const nextTop = getScrollTop(scroller);
      if (Math.abs(nextHeight - previousHeight) < 8 && nextTop <= 4) {
        stablePasses += 1;
      } else {
        stablePasses = 0;
      }

      previousHeight = nextHeight;
      if (stablePasses >= 2) break;
    }
  }

  function getCaptureProfile(mode) {
    const profiles = {
      fast: {
        label: "Fast capture",
        maxPasses: 56,
        topPasses: 8,
        stepRatio: 0.95,
        minStep: 520,
        delay: 85,
        topDelay: 110,
        expandLimit: 2
      },
      balanced: {
        label: "Balanced capture",
        maxPasses: 96,
        topPasses: 14,
        stepRatio: 0.72,
        minStep: 390,
        delay: 145,
        topDelay: 175,
        expandLimit: 3
      },
      thorough: {
        label: "Thorough capture",
        maxPasses: 180,
        topPasses: 26,
        stepRatio: 0.46,
        minStep: 260,
        delay: 230,
        topDelay: 260,
        expandLimit: 4
      }
    };

    return profiles[mode] || profiles.fast;
  }

  function filterMessages(messages, includeMode) {
    if (includeMode === USER) return messages.filter((message) => message.role === USER);
    if (includeMode === ASSISTANT) return messages.filter((message) => message.role === ASSISTANT);
    return messages;
  }

  function reindexMessages(messages) {
    return messages.map((message, index) => ({
      ...message,
      index: index + 1
    }));
  }

  function stampCaptureOrder(messages) {
    return messages.map((message) => {
      captureSequenceCounter += 1;
      return {
        ...message,
        captureOrder: captureSequenceCounter
      };
    });
  }

  function findScrollContainer() {
    const candidates = [
      document.scrollingElement,
      document.documentElement,
      document.body,
      ...Array.from(document.querySelectorAll([
        "main",
        "[role='main']",
        "chat-window",
        "cdk-virtual-scroll-viewport",
        "[class*='conversation']",
        "[class*='chat']",
        "[class*='scroll']",
        "[class*='viewport']",
        "[class*='infinite']"
      ].join(","))),
      ...findScrollableElements()
    ].filter(Boolean);

    const scored = candidates
      .filter((element, index, list) => list.indexOf(element) === index)
      .map((element) => ({ element, score: scoreScrollContainer(element) }))
      .filter((candidate) => candidate.score > 0)
      .sort((a, b) => b.score - a.score);

    return scored[0]?.element || document.scrollingElement;
  }

  function findScrollableElements() {
    return Array.from(document.querySelectorAll("body *")).filter((element) => {
      if (!(element instanceof HTMLElement)) return false;
      if (getScrollHeight(element) <= getClientHeight(element) + 120) return false;

      const rect = element.getBoundingClientRect();
      if (rect.height < 160 || rect.width < 280) return false;

      const style = getComputedStyle(element);
      const overflow = `${style.overflow} ${style.overflowY}`.toLowerCase();
      return /(auto|scroll|overlay)/.test(overflow);
    });
  }

  function scoreScrollContainer(element) {
    const scrollDelta = getScrollHeight(element) - getClientHeight(element);
    if (scrollDelta < 80) return 0;

    const rect = getElementRect(element);
    if (rect.height < 160 || rect.width < 280) return 0;

    const signature = elementSignature(element);
    const messageCount = queryAllSafe(element, [
      "user-query",
      "model-response",
      "[class*='user-query']",
      "[class*='query-text']",
      "[class*='model-response']",
      "[class*='response-container']",
      "[class*='markdown']"
    ].join(",")).length;

    let score = Math.min(scrollDelta, 12000) + messageCount * 650 + Math.min(rect.height, 1200);
    if (/main|chat|conversation|viewport|scroll/.test(signature)) score += 1200;
    if (/side|sidebar|nav|drawer|history|recent/.test(signature)) score -= 2200;
    if (element === document.scrollingElement || element === document.documentElement || element === document.body) score += 250;
    return score;
  }

  function getElementRect(element) {
    if (element === document.scrollingElement || element === document.documentElement || element === document.body) {
      return { width: window.innerWidth, height: window.innerHeight };
    }

    return element.getBoundingClientRect();
  }

  async function clickExpandableHistoryControls(profile = getCaptureProfile("fast")) {
    const root = findConversationRoot();
    const controls = Array.from(root.querySelectorAll("button, [role='button']")).filter((element) => {
      if (!isVisibleElement(element)) return false;

      const text = normalizeText(element.innerText || element.textContent || element.getAttribute("aria-label") || "");
      if (!text || text.length > 80) return false;

      return /^(show more|load more|view more|show older|show earlier|expand|see more)$/i.test(text)
        || /^(show|load|view)\s+(older|earlier|previous)\b/i.test(text);
    });

    for (const control of controls.slice(0, profile.expandLimit || 2)) {
      try {
        control.click();
        await sleep(Math.max(80, profile.delay));
      } catch (error) {
        // Best-effort expansion only.
      }
    }
  }

  function getScrollTop(scroller) {
    if (scroller === document.body || scroller === document.documentElement || scroller === document.scrollingElement) {
      return window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    }
    return scroller.scrollTop;
  }

  function setScrollTop(scroller, value) {
    if (scroller === document.body || scroller === document.documentElement || scroller === document.scrollingElement) {
      window.scrollTo({ top: value, behavior: "instant" });
      document.documentElement.scrollTop = value;
      document.body.scrollTop = value;
      return;
    }
    scroller.scrollTop = value;
  }

  function getScrollHeight(scroller) {
    if (scroller === document.body || scroller === document.documentElement || scroller === document.scrollingElement) {
      return Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
    }
    return scroller.scrollHeight;
  }

  function getClientHeight(scroller) {
    if (scroller === document.body || scroller === document.documentElement || scroller === document.scrollingElement) {
      return window.innerHeight;
    }
    return scroller.clientHeight;
  }

  function findConversationRoot() {
    const rootSelectors = [
      "main",
      "[role='main']",
      "chat-window",
      "[class*='chat-history']",
      "[class*='conversation']"
    ];

    for (const selector of rootSelectors) {
      const element = document.querySelector(selector);
      if (element && element.innerText && element.innerText.trim().length > 20) {
        return element;
      }
    }

    return document.body;
  }

  async function extractMessages(root, scroller = findScrollContainer()) {
    const known = await extractKnownGeminiMessages(root, scroller);
    const candidateMessages = known.length ? known : await extractFallbackMessages(root, scroller);
    return dedupeAndIndex(stampCaptureOrder(candidateMessages));
  }

  async function extractKnownGeminiMessages(root, scroller) {
    const turnBased = await extractTurnBasedGeminiMessages(root, scroller);
    if (turnBased.length) return turnBased;

    const primarySelectors = "user-query, model-response";
    const primary = Array.from(root.querySelectorAll(primarySelectors));
    const candidates = primary.length ? primary : queryAllSafe(root, [
      "[class*='user-query']",
      "[class*='query-text']",
      "[data-testid*='user']",
      "[class*='model-response']",
      "[class*='response-container']",
      "[class*='markdown']",
      "[data-testid*='response']"
    ].join(","));

    const uniqueMessageElements = [];
    const seen = new Set();

    for (const candidate of candidates) {
      if (!isVisibleElement(candidate)) continue;
      const role = inferRole(candidate);
      if (!SUPPORTED_MESSAGE_ROLES.has(role)) continue;

      const messageElement = findMessageContainer(candidate, role);
      const seenKey = `${role}:${getElementIdentity(messageElement)}`;
      if (seen.has(seenKey)) continue;
      seen.add(seenKey);
      uniqueMessageElements.push({ element: messageElement, role });
    }

    uniqueMessageElements.sort((a, b) => compareElementOrder(a, b, scroller));

    const messages = [];
    const selectedContainers = uniqueMessageElements.map((item) => item.element);
    for (const { element, role } of uniqueMessageElements) {
      const contentElement = findContentElement(element, role);
      const message = await buildMessage(contentElement, role, element, scroller);
      if (message) messages.push(message);
    }

    messages.push(...await extractStandaloneMediaMessages(root, selectedContainers, scroller));

    return messages;
  }

  async function extractStandaloneMediaMessages(root, selectedContainers, scroller) {
    const mediaElements = findStandaloneMediaElements(root, selectedContainers, scroller);
    const messages = [];

    for (const mediaElement of mediaElements) {
      const fragment = document.createElement("div");

      if (mediaElement.localName.toLowerCase() === "img") {
        const image = await createImageElement(mediaElement);
        if (image) fragment.appendChild(image);
      } else if (mediaElement.localName.toLowerCase() === "svg") {
        const image = createSvgImageElement(mediaElement);
        if (image) fragment.appendChild(image);
      } else if (mediaElement.localName.toLowerCase() === "canvas") {
        const image = createCanvasImageElement(mediaElement);
        if (image) fragment.appendChild(image);
      } else {
        for (const backgroundUrl of getBackgroundImageUrls(mediaElement)) {
          const image = await createImageFromSource(backgroundUrl, mediaElement, "Gemini generated image");
          if (image) fragment.appendChild(image);
        }
      }

      if (!fragment.querySelector("img")) continue;

      const message = await buildMessage(fragment, ASSISTANT, mediaElement, scroller);
      if (message) messages.push(message);
    }

    return messages;
  }

  function findStandaloneMediaElements(root, selectedContainers, scroller) {
    const candidates = [
      ...queryAllSafe(root, "img, svg, canvas"),
      ...Array.from(root.querySelectorAll("*")).filter((element) => getBackgroundImageUrls(element).length > 0)
    ];

    return candidates
      .filter((element, index, list) => list.indexOf(element) === index)
      .filter((element) => isVisibleElement(element))
      .filter((element) => isLargeContentImage(element))
      .filter((element) => !isDecorativeUiImage(element))
      .filter((element) => !selectedContainers.some((container) => container.contains(element) && hasExportableMedia(container)))
      .sort((a, b) => compareElementOrder(
        { element: a, role: ASSISTANT },
        { element: b, role: ASSISTANT },
        scroller
      ));
  }

  function isLargeContentImage(element) {
    const rect = element.getBoundingClientRect();
    const width = rect.width || Number(element.getAttribute("width")) || 0;
    const height = rect.height || Number(element.getAttribute("height")) || 0;
    const area = width * height;
    const signature = elementSignature(element);
    const label = normalizeText([
      element.getAttribute("alt"),
      element.getAttribute("aria-label"),
      element.getAttribute("title")
    ].filter(Boolean).join(" "));
    const mediaName = /(generated|image|photo|picture|poster|media|artifact|attachment|visual|canvas)/i.test(`${signature} ${label}`);

    return (width >= 140 && height >= 100) || area >= 24000 || (mediaName && width >= 90 && height >= 90);
  }

  async function extractTurnBasedGeminiMessages(root, scroller) {
    const turnContainers = findTurnContainers(root, scroller);
    if (!turnContainers.length) return [];

    const messages = [];
    const seen = new Set();
    const roleSelector = [
      "user-query",
      "model-response",
      "[class*='user-query']",
      "[class*='query-text']",
      "[class*='model-response']",
      "[class*='response-container']",
      "[class*='markdown']"
    ].join(",");

    for (const turn of turnContainers) {
      const roleElements = queryAllSafe(turn, roleSelector)
        .filter((element) => isVisibleElement(element))
        .map((element) => ({ element, role: inferRole(element) }))
        .filter((item) => SUPPORTED_MESSAGE_ROLES.has(item.role))
        .map((item) => ({
          ...item,
          element: findMessageContainer(item.element, item.role)
        }))
        .filter((item) => isDescendantOrSelf(turn, item.element))
        .sort((a, b) => compareElementOrder(a, b, scroller));

      for (const { element, role } of roleElements) {
        const seenKey = `${role}:${getElementIdentity(element)}`;
        if (seen.has(seenKey)) continue;
        seen.add(seenKey);

        const message = await buildMessage(findContentElement(element, role), role, element, scroller);
        if (message) messages.push(message);
      }
    }

    return messages;
  }

  function findTurnContainers(root, scroller) {
    const containers = queryAllSafe(root, [
      "[class*='conversation-turn']",
      "[class*='chat-turn']",
      "[data-testid*='conversation-turn']",
      "[data-test-id*='conversation-turn']",
      "[role='article']",
      "article"
    ].join(","))
      .filter((element) => element !== root)
      .filter((element) => isVisibleElement(element) && containsBothRoles(element));

    const minimal = containers.filter((container) => {
      return !containers.some((other) => other !== container && container.contains(other));
    });

    return minimal.sort((a, b) => compareElementOrder(
      { element: a, role: USER },
      { element: b, role: USER },
      scroller
    ));
  }

  async function extractFallbackMessages(root, scroller) {
    const blocks = queryAllSafe(root, [
      "[role='article']",
      "[data-testid*='conversation']",
      "[class*='conversation-turn']",
      "[class*='chat-turn']",
      "[class*='message']"
    ].join(","));

    const messages = [];
    for (const block of blocks) {
      if (!isVisibleElement(block)) continue;
      const role = inferRoleFromContext(block);
      if (!SUPPORTED_MESSAGE_ROLES.has(role)) continue;

      const message = await buildMessage(findContentElement(block, role), role, block, scroller);
      if (message) messages.push(message);
    }

    return messages;
  }

  function queryAllSafe(root, selector) {
    try {
      return Array.from(root.querySelectorAll(selector));
    } catch (error) {
      return [];
    }
  }

  function isDescendantOrSelf(parent, child) {
    return parent === child || parent.contains(child);
  }

  function inferRole(element) {
    const signature = elementSignature(element);
    if (/\b(user|you|query|prompt)\b/.test(signature) && !/\b(model|assistant|gemini|response)\b/.test(signature)) {
      return USER;
    }

    if (/\b(model|assistant|gemini|response|markdown)\b/.test(signature)) {
      return ASSISTANT;
    }

    return inferRoleFromContext(element);
  }

  function inferRoleFromContext(element) {
    let current = element;
    for (let depth = 0; current && depth < 5; depth += 1, current = current.parentElement) {
      const signature = elementSignature(current);
      if (/\b(user|you|query|prompt)\b/.test(signature) && !/\b(model|assistant|gemini|response)\b/.test(signature)) {
        return USER;
      }
      if (/\b(model|assistant|gemini|response|markdown)\b/.test(signature)) {
        return ASSISTANT;
      }
    }

    const text = (element.innerText || "").trim();
    if (/^(you|user)\b[:\s]/i.test(text)) return USER;
    if (/^(gemini|assistant|bard)\b[:\s]/i.test(text)) return ASSISTANT;
    return null;
  }

  function elementSignature(element) {
    return [
      element.localName,
      element.id,
      element.className,
      element.getAttribute("aria-label"),
      element.getAttribute("data-testid"),
      element.getAttribute("data-test-id"),
      element.getAttribute("role")
    ].filter(Boolean).join(" ").toLowerCase();
  }

  function findMessageContainer(element, role) {
    let current = element;
    let best = element;

    for (let depth = 0; current && depth < 5; depth += 1, current = current.parentElement) {
      const signature = elementSignature(current);
      if (role === USER && /(user-query|query-container|query-text)/.test(signature)) {
        best = current;
      }
      if (role === ASSISTANT && /(model-response|response-container|message-content|markdown)/.test(signature)) {
        best = current;
      }
      if (/conversation-turn|chat-turn/.test(signature)) {
        if (!containsBothRoles(current)) {
          best = current;
        }
        break;
      }
    }

    return best;
  }

  function containsBothRoles(element) {
    const hasUser = Boolean(element.querySelector([
      "user-query",
      "[class*='user-query']",
      "[class*='query-text']"
    ].join(",")));
    const hasAssistant = Boolean(element.querySelector([
      "model-response",
      "[class*='model-response']",
      "[class*='response-container']"
    ].join(",")));
    return hasUser && hasAssistant;
  }

  function findContentElement(element, role) {
    const selectors = role === USER
      ? [".query-text", "[class*='query-text']", "[data-testid*='query']"]
      : [".markdown", "[class*='markdown']", "message-content", "[class*='response-content']", "[class*='model-response-text']"];

    for (const selector of selectors) {
      const found = element.querySelector(selector);
      if (found && isVisibleElement(found) && hasMeaningfulContent(found)) {
        if (hasExportableMediaOutside(element, found)) {
          return element;
        }
        return found;
      }
    }

    return element;
  }

  async function buildMessage(element, role, orderElement = element, scroller = findScrollContainer()) {
    if (!element || !hasMeaningfulContent(element)) return null;

    const fragment = document.createElement("div");
    const sanitized = await sanitizeChildren(element);
    fragment.append(...sanitized);

    removeLeakedRoleLabels(fragment, role);
    removeEmptyBlocks(fragment);

    const html = fragment.innerHTML.trim();
    const text = normalizeText(fragment.innerText || "");
    const images = Array.from(fragment.querySelectorAll("img")).map((image) => ({
      src: image.getAttribute("src"),
      alt: image.getAttribute("alt") || "",
      width: image.naturalWidth || null,
      height: image.naturalHeight || null
    }));
    const placeholders = Array.from(fragment.querySelectorAll("[data-export-placeholder]")).map((placeholder) => ({
      kind: placeholder.getAttribute("data-kind") || "Unsupported content",
      text: placeholder.textContent || ""
    }));

    if (!text && !images.length && !placeholders.length) return null;

    return {
      role,
      html,
      text,
      images,
      placeholders,
      sortKey: getVisualSortKey(orderElement, scroller),
      domOrder: getDomOrder(orderElement)
    };
  }

  async function sanitizeChildren(element) {
    const result = [];
    for (const child of Array.from(element.childNodes)) {
      const clean = await sanitizeNode(child);
      if (clean) result.push(clean);
    }
    return result;
  }

  async function sanitizeNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent || "");
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return null;

    const element = node;
    if (isScreenReaderOnlyElement(element) || !isVisibleElement(element) || shouldSkipElement(element)) return null;

    const tag = element.localName.toLowerCase();

    if (tag === "svg") {
      if (isDecorativeUiImage(element)) return null;
      return createSvgImageElement(element);
    }

    if (isUnsupportedMedia(tag)) {
      return createPlaceholder(labelForUnsupported(tag));
    }

    if (tag === "img") {
      if (isDecorativeUiImage(element)) return null;
      return await createImageElement(element);
    }

    if (tag === "canvas") {
      return createCanvasImageElement(element);
    }

    if (tag === "br") {
      return document.createElement("br");
    }

    if (tag === "pre") {
      const pre = document.createElement("pre");
      pre.textContent = element.innerText || element.textContent || "";
      return pre;
    }

    const cleanTag = mapToAllowedTag(tag, element);
    const clone = document.createElement(cleanTag);

    copySafeAttributes(element, clone, cleanTag);

    if (isLikelyBackgroundMediaElement(element)) {
      for (const backgroundUrl of getBackgroundImageUrls(element)) {
        const backgroundImage = await createImageFromSource(backgroundUrl, element, "Gemini chat image");
        if (backgroundImage) clone.appendChild(backgroundImage);
      }
    }

    for (const child of Array.from(element.childNodes)) {
      const cleanChild = await sanitizeNode(child);
      if (cleanChild) clone.appendChild(cleanChild);
    }

    if (!clone.textContent.trim() && !clone.querySelector("img, br, [data-export-placeholder]")) {
      return null;
    }

    return clone;
  }

  function shouldSkipElement(element) {
    const tag = element.localName.toLowerCase();
    if (hasLargeContentMedia(element)) return false;

    if (["script", "style", "noscript", "template", "button", "input", "textarea", "select", "mat-icon"].includes(tag)) {
      return true;
    }

    const signature = elementSignature(element);
    return /(copy|share|thumb|feedback|menu|toolbar|citation|sources|listen|more|edit|regenerate|disclaimer|response-actions)/.test(signature)
      && !/(markdown|query-text|model-response|user-query|response-content)/.test(signature);
  }

  function removeLeakedRoleLabels(fragment, role) {
    const labelPattern = role === USER
      ? /^you\s+said$/i
      : /^(gemini|bard)\s+said$/i;

    for (const element of Array.from(fragment.querySelectorAll("h1, h2, h3, h4, h5, h6, p, div, span"))) {
      const text = normalizeText(element.innerText || element.textContent || "");
      if (!labelPattern.test(text)) continue;
      if (element.querySelector("img, table, pre, code, [data-export-placeholder]")) continue;
      element.remove();
    }

    for (const node of Array.from(fragment.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE && labelPattern.test(normalizeText(node.textContent || ""))) {
        node.remove();
      }
    }
  }

  function isScreenReaderOnlyElement(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;

    const signature = elementSignature(element);
    if (/(cdk-visually-hidden|screen-reader|sr-only|visually-hidden)/i.test(signature)) return true;

    const text = normalizeText(element.innerText || element.textContent || "");
    if (!/^(you|gemini|bard)\s+said$/i.test(text)) return false;

    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const clipped = style.clip !== "auto" || style.clipPath !== "none";
    const tiny = rect.width <= 2 || rect.height <= 2;
    return style.position === "absolute" && (clipped || tiny);
  }

  function isUnsupportedMedia(tag) {
    return ["video", "audio", "iframe", "object", "embed"].includes(tag);
  }

  function labelForUnsupported(tag) {
    const labels = {
      video: "Video",
      audio: "Audio",
      iframe: "Embedded content",
      object: "Embedded object",
      embed: "Embedded content"
    };
    return labels[tag] || "Unsupported content";
  }

  function createPlaceholder(kind) {
    const placeholder = document.createElement("span");
    placeholder.setAttribute("data-export-placeholder", "true");
    placeholder.setAttribute("data-kind", kind);
    placeholder.textContent = `[${kind} placeholder]`;
    return placeholder;
  }

  async function createImageElement(source) {
    const src = await resolveImageSource(source);
    if (!src) return createPlaceholder("Image");
    if (isDecorativeUiImage(source)) return null;
    return await createImageFromSource(src, source, "Gemini chat image");
  }

  async function createImageFromSource(src, source, fallbackAlt) {
    const image = document.createElement("img");
    image.src = src;
    image.alt = source.alt || source.getAttribute("aria-label") || source.getAttribute("title") || fallbackAlt;
    image.loading = "eager";
    return image;
  }

  function createSvgImageElement(svg) {
    try {
      const clone = svg.cloneNode(true);
      if (!clone.getAttribute("xmlns")) {
        clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      }

      const serialized = new XMLSerializer().serializeToString(clone);
      const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
      const image = document.createElement("img");
      image.src = src;
      image.alt = svg.getAttribute("aria-label") || svg.getAttribute("title") || "Gemini chat vector image";
      image.loading = "eager";
      return image;
    } catch (error) {
      return createPlaceholder("Vector image");
    }
  }

  function createCanvasImageElement(canvas) {
    try {
      const src = canvas.toDataURL("image/png");
      if (!src || src.length < 120) return createPlaceholder("Canvas image");

      const image = document.createElement("img");
      image.src = src;
      image.alt = canvas.getAttribute("aria-label") || canvas.getAttribute("title") || "Gemini generated image";
      image.loading = "eager";
      return image;
    } catch (error) {
      return createPlaceholder("Canvas image");
    }
  }

  async function resolveImageSource(image) {
    const src = firstUsableImageSource(image);
    if (!src) return "";
    if (src.startsWith("data:")) return src;

    if (src.startsWith("blob:")) {
      try {
        const response = await fetch(src);
        const blob = await response.blob();
        if (blob.size <= 8 * 1024 * 1024) {
          return await blobToDataUrl(blob);
        }
      } catch (error) {
        // Gemini generated images are commonly page-owned blob URLs. If fetch
        // cannot read them from the content-script world, copy the loaded
        // pixels from the visible image element before the preview page opens.
      }

      return await imageElementToDataUrl(image);
    }

    if (/^https?:/i.test(src)) {
      const embedded = await imageElementToDataUrl(image);
      return embedded || src;
    }

    return src;
  }

  async function imageElementToDataUrl(image) {
    if (!image || image.localName?.toLowerCase() !== "img") return "";

    try {
      image.loading = "eager";
      if (!image.complete || !image.naturalWidth || !image.naturalHeight) {
        await waitForImageElement(image, 3000);
      }

      const width = image.naturalWidth || Math.round(image.getBoundingClientRect().width) || 0;
      const height = image.naturalHeight || Math.round(image.getBoundingClientRect().height) || 0;
      if (!width || !height) return "";

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const context = canvas.getContext("2d");
      if (!context) return "";

      context.drawImage(image, 0, 0, width, height);
      const dataUrl = canvas.toDataURL("image/png");
      return /^data:image\/png/i.test(dataUrl) && dataUrl.length > 120 ? dataUrl : "";
    } catch (error) {
      return "";
    }
  }

  function waitForImageElement(image, timeoutMs) {
    return new Promise((resolve) => {
      if (image.complete && image.naturalWidth && image.naturalHeight) {
        resolve();
        return;
      }

      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        image.removeEventListener("load", settle);
        image.removeEventListener("error", settle);
        clearTimeout(timer);
        resolve();
      };

      const timer = setTimeout(settle, timeoutMs);
      image.addEventListener("load", settle, { once: true });
      image.addEventListener("error", settle, { once: true });
      if (typeof image.decode === "function") {
        image.decode().then(settle).catch(() => {});
      }
    });
  }

  function firstUsableImageSource(image) {
    const candidates = [
      image.currentSrc,
      image.src,
      image.getAttribute("src"),
      bestFromSrcset(image.getAttribute("srcset")),
      image.getAttribute("data-src"),
      image.getAttribute("data-lazy-src"),
      image.getAttribute("data-original"),
      image.getAttribute("data-iurl"),
      image.getAttribute("data-url"),
      image.getAttribute("data-full-size-url")
    ];

    return candidates.map((value) => String(value || "").trim()).find(isUsableImageUrl) || "";
  }

  function bestFromSrcset(srcset) {
    if (!srcset) return "";

    const candidates = String(srcset)
      .split(",")
      .map((part) => {
        const [url, descriptor] = part.trim().split(/\s+/);
        const score = Number.parseFloat(descriptor) || 1;
        return { url, score };
      })
      .filter((candidate) => isUsableImageUrl(candidate.url))
      .sort((a, b) => b.score - a.score);

    return candidates[0]?.url || "";
  }

  function isUsableImageUrl(url) {
    const value = String(url || "").trim();
    if (!value) return false;
    if (/^data:image\//i.test(value)) return value.length > 120;
    return /^(blob:|https?:)/i.test(value);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("Could not read image data."));
      reader.readAsDataURL(blob);
    });
  }

  function mapToAllowedTag(tag, element) {
    const allowed = new Set([
      "a", "article", "blockquote", "code", "dd", "details", "div", "dl", "dt", "em", "figcaption",
      "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "kbd", "li", "ol", "p", "section",
      "span", "strong", "sub", "summary", "sup", "table", "tbody", "td", "tfoot", "th", "thead",
      "tr", "u", "ul"
    ]);

    if (allowed.has(tag)) return tag;

    const display = getComputedStyle(element).display;
    return /block|grid|flex|table|list-item/.test(display) ? "div" : "span";
  }

  function copySafeAttributes(source, target, tag) {
    if (tag === "a") {
      const href = source.getAttribute("href");
      if (href && /^(https?:|mailto:)/i.test(href)) {
        target.setAttribute("href", href);
        target.setAttribute("target", "_blank");
        target.setAttribute("rel", "noreferrer");
      }
    }

    if (tag === "th" || tag === "td") {
      for (const attr of ["colspan", "rowspan"]) {
        const value = source.getAttribute(attr);
        if (value && /^\d{1,2}$/.test(value)) target.setAttribute(attr, value);
      }
    }

    if (tag === "code") {
      const className = String(source.className || "");
      const language = className.match(/language-([a-z0-9_-]+)/i)?.[1];
      if (language) target.setAttribute("data-language", language);
    }
  }

  function removeEmptyBlocks(root) {
    const blocks = Array.from(root.querySelectorAll("p, div, section, article, li, blockquote"));
    for (const block of blocks.reverse()) {
      if (!block.textContent.trim() && !block.querySelector("img, br, [data-export-placeholder], table, ul, ol")) {
        block.remove();
      }
    }
  }

  function hasMeaningfulContent(element) {
    return normalizeText(element.innerText || element.textContent || "").length > 0
      || hasExportableMedia(element);
  }

  function hasExportableMedia(element) {
    return Boolean(element.querySelector("img, picture, video, audio, canvas, iframe, object, embed, svg"))
      || getBackgroundImageUrls(element).length > 0
      || Array.from(element.querySelectorAll("*")).some((child) => isLikelyBackgroundMediaElement(child));
  }

  function hasLargeContentMedia(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    if (isLargeContentImage(element) && !isDecorativeUiImage(element)) return true;

    const directMedia = Array.from(element.querySelectorAll("img, svg, canvas"))
      .some((child) => !isDecorativeUiImage(child) && isLargeContentImage(child));
    if (directMedia) return true;

    return Array.from(element.querySelectorAll("*")).some(isLikelyBackgroundMediaElement);
  }

  function hasExportableMediaOutside(container, contentElement) {
    const media = Array.from(container.querySelectorAll("img, picture, video, audio, canvas, iframe, object, embed, svg"));
    if (media.some((element) => !contentElement.contains(element))) return true;

    const backgroundMedia = Array.from(container.querySelectorAll("*")).filter(isLikelyBackgroundMediaElement);
    return backgroundMedia.some((element) => !contentElement.contains(element));
  }

  function isLikelyBackgroundMediaElement(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    if (isDecorativeUiImage(element)) return false;
    const urls = getBackgroundImageUrls(element);
    if (!urls.length) return false;

    const signature = elementSignature(element);
    const role = element.getAttribute("role");
    const rect = element.getBoundingClientRect();
    const largeEnough = rect.width >= 80 && rect.height >= 80;
    const hasMediaName = /(image|img|photo|picture|generated|media|gallery|thumbnail|artifact|attachment|visual)/.test(signature);
    const littleText = normalizeText(element.innerText || element.textContent || "").length < 80;

    return role === "img" || hasMediaName || (largeEnough && littleText);
  }

  function isDecorativeUiImage(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;

    const tag = element.localName.toLowerCase();
    const signature = elementSignature(element);
    const label = normalizeText([
      element.getAttribute("alt"),
      element.getAttribute("aria-label"),
      element.getAttribute("title")
    ].filter(Boolean).join(" "));
    const rect = element.getBoundingClientRect();
    const width = rect.width || Number(element.getAttribute("width")) || 0;
    const height = rect.height || Number(element.getAttribute("height")) || 0;
    const small = width > 0 && height > 0 && width <= 72 && height <= 72;
    const tiny = width > 0 && height > 0 && width <= 96 && height <= 96;

    if (tag === "svg" && small) return true;
    if (small && /(gemini|bard|sparkle|logo|avatar|assistant|model-icon|bot|icon)/i.test(`${signature} ${label}`)) return true;
    if (tiny && !normalizeText(element.innerText || element.textContent || "") && /(icon|logo|avatar)/i.test(signature)) return true;

    return false;
  }

  function getBackgroundImageUrls(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return [];

    const backgroundImage = getComputedStyle(element).backgroundImage;
    if (!backgroundImage || backgroundImage === "none") return [];

    return Array.from(backgroundImage.matchAll(/url\((['"]?)(.*?)\1\)/g))
      .map((match) => match[2])
      .filter(isUsableImageUrl);
  }

  function isVisibleElement(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    if (element.hidden || element.getAttribute("aria-hidden") === "true") return false;

    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0;
  }

  function dedupeAndIndex(messages) {
    return reindexMessages(dedupeMessages(messages).sort(compareMessageOrder));
  }

  function dedupeMessages(messages) {
    const byContent = new Map();

    for (const message of messages) {
      const key = getMessageKey(message);
      if (!key.trim()) continue;

      const occurrences = byContent.get(key) || [];
      const duplicateIndex = occurrences.findIndex((existing) => isSameMessageOccurrence(existing, message));

      if (duplicateIndex === -1) {
        occurrences.push(message);
        byContent.set(key, occurrences);
        continue;
      }

      occurrences[duplicateIndex] = mergeDuplicateMessage(occurrences[duplicateIndex], message);
    }

    return Array.from(byContent.values()).flat();
  }

  function countUniqueMessages(messages) {
    return dedupeMessages(messages).length;
  }

  function getMessageKey(message) {
    return [
      message.role,
      normalizeText(message.text).slice(0, 900),
      message.images.map((image) => image.src).join("|"),
      message.placeholders.map((placeholder) => placeholder.kind).join("|")
    ].join("::");
  }

  function mergeDuplicateMessage(a, b) {
    const betterContent = scoreMessageContent(b) > scoreMessageContent(a) ? b : a;
    return {
      ...betterContent,
      sortKey: Math.min(getComparableSortKey(a), getComparableSortKey(b)),
      domOrder: Math.min(getComparableDomOrder(a), getComparableDomOrder(b)),
      captureOrder: Math.min(getComparableCaptureOrder(a), getComparableCaptureOrder(b))
    };
  }

  function isSameMessageOccurrence(a, b) {
    const aSort = getComparableSortKey(a);
    const bSort = getComparableSortKey(b);
    if (aSort !== Number.MAX_SAFE_INTEGER && bSort !== Number.MAX_SAFE_INTEGER) {
      return Math.abs(aSort - bSort) <= 64;
    }

    const aDom = getComparableDomOrder(a);
    const bDom = getComparableDomOrder(b);
    if (aDom !== Number.MAX_SAFE_INTEGER && bDom !== Number.MAX_SAFE_INTEGER) {
      return Math.abs(aDom - bDom) <= 2;
    }

    return true;
  }

  function scoreMessageContent(message) {
    return (message.html?.length || 0)
      + (message.images?.length || 0) * 250
      + (message.placeholders?.length || 0) * 80;
  }

  function compareMessageOrder(a, b) {
    const captureDelta = getComparableCaptureOrder(a) - getComparableCaptureOrder(b);
    if (captureDelta !== 0) return captureDelta;

    const sortDelta = getComparableSortKey(a) - getComparableSortKey(b);
    if (Math.abs(sortDelta) > 48) return sortDelta;

    const domDelta = getComparableDomOrder(a) - getComparableDomOrder(b);
    if (domDelta !== 0) return domDelta;

    return getRoleOrder(a.role) - getRoleOrder(b.role);
  }

  function compareElementOrder(a, b, scroller) {
    const sortDelta = getVisualSortKey(a.element, scroller) - getVisualSortKey(b.element, scroller);
    if (Math.abs(sortDelta) > 48) return sortDelta;

    const domDelta = getDomOrder(a.element) - getDomOrder(b.element);
    if (domDelta !== 0) return domDelta;

    return getRoleOrder(a.role) - getRoleOrder(b.role);
  }

  function getComparableSortKey(message) {
    return Number.isFinite(message?.sortKey) ? message.sortKey : Number.MAX_SAFE_INTEGER;
  }

  function getComparableCaptureOrder(message) {
    return Number.isFinite(message?.captureOrder) ? message.captureOrder : Number.MAX_SAFE_INTEGER;
  }

  function getComparableDomOrder(message) {
    return Number.isFinite(message?.domOrder) ? message.domOrder : Number.MAX_SAFE_INTEGER;
  }

  function getRoleOrder(role) {
    return role === USER ? 0 : 1;
  }

  function getVisualSortKey(element, scroller = findScrollContainer()) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return Number.MAX_SAFE_INTEGER;

    const rect = element.getBoundingClientRect();
    if (!Number.isFinite(rect.top)) return Number.MAX_SAFE_INTEGER;

    if (!scroller || scroller === document.body || scroller === document.documentElement || scroller === document.scrollingElement) {
      return getScrollTop(document.scrollingElement || document.documentElement) + rect.top;
    }

    const scrollerRect = scroller.getBoundingClientRect();
    return getScrollTop(scroller) + rect.top - scrollerRect.top;
  }

  function getDomOrder(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return Number.MAX_SAFE_INTEGER;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let order = 0;
    let current = walker.currentNode;

    while (current) {
      if (current === element) return order;
      order += 1;
      current = walker.nextNode();
    }

    return Number.MAX_SAFE_INTEGER;
  }

  function getElementIdentity(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return "missing";
    if (!elementIdentities.has(element)) {
      elementIdentityCounter += 1;
      elementIdentities.set(element, elementIdentityCounter);
    }
    return elementIdentities.get(element);
  }

  async function reportJobProgress(jobId, patch, force = false) {
    if (!jobId) return;

    const nextPatch = {
      ...patch,
      updatedAt: new Date().toISOString()
    };

    updateProgressWidget(nextPatch);

    const now = Date.now();
    if (!force && now - lastProgressSentAt < 450) return;
    lastProgressSentAt = now;

    await runtimeSendMessage({
      type: "GEMINI_EXPORTER_JOB_PROGRESS",
      jobId,
      patch: nextPatch
    }).catch(() => {});
  }

  function ensureProgressWidget() {
    if (widget) return widget;

    const host = document.createElement("div");
    host.id = "gemini-chat-pdf-exporter-widget";
    host.style.position = "fixed";
    host.style.right = "18px";
    host.style.bottom = "18px";
    host.style.zIndex = "2147483647";

    const shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .box {
          width: 250px;
          border: 1px solid #cfd9df;
          border-radius: 10px;
          background: #ffffff;
          box-shadow: 0 18px 44px rgba(15, 23, 42, 0.18);
          color: #17202a;
          font: 13px/1.35 Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          overflow: hidden;
        }
        .top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 11px 12px 7px;
          font-weight: 800;
        }
        .percent { color: #117c75; }
        .track {
          height: 7px;
          margin: 0 12px;
          overflow: hidden;
          border-radius: 999px;
          background: #e6edf0;
        }
        .fill {
          width: 0%;
          height: 100%;
          border-radius: inherit;
          background: #117c75;
          transition: width 180ms ease;
        }
        .detail {
          margin: 0;
          padding: 8px 12px 11px;
          color: #667085;
          font-size: 12px;
        }
        @media (prefers-color-scheme: dark) {
          .box {
            border-color: #31424d;
            background: #172027;
            box-shadow: 0 18px 44px rgba(0, 0, 0, 0.36);
            color: #e7edf1;
          }
          .percent { color: #58cfc2; }
          .track { background: #2d3a43; }
          .fill { background: #58cfc2; }
          .detail { color: #a5b3bd; }
        }
      </style>
      <div class="box" role="status" aria-live="polite">
        <div class="top">
          <span class="phase">Preparing export</span>
          <span class="percent">0%</span>
        </div>
        <div class="track"><div class="fill"></div></div>
        <p class="detail">You can close the extension popup.</p>
      </div>
    `;

    document.documentElement.appendChild(host);
    widget = {
      host,
      phase: shadow.querySelector(".phase"),
      percent: shadow.querySelector(".percent"),
      fill: shadow.querySelector(".fill"),
      detail: shadow.querySelector(".detail")
    };
    return widget;
  }

  function updateProgressWidget(patch) {
    ensureProgressWidget();

    const percent = Math.max(0, Math.min(100, Number(patch.percent) || 0));
    widget.phase.textContent = patch.phase || "Capturing chat";
    widget.percent.textContent = `${Math.round(percent)}%`;
    widget.fill.style.width = `${percent}%`;

    if (patch.status === "complete") {
      widget.detail.textContent = `Export ready with ${patch.messageCount || 0} messages.`;
    } else if (patch.status === "error") {
      widget.detail.textContent = patch.error || "Export failed.";
    } else {
      const count = patch.messageCount ? `${patch.messageCount} messages found. ` : "";
      widget.detail.textContent = `${count}This continues if the popup closes.`;
    }
  }

  function hideProgressWidget() {
    widget?.host.remove();
    widget = null;
  }

  function runtimeSendMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (result) => {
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

  function getConversationTitle(root) {
    const candidates = [
      getDocumentTitleCandidate(),
      ...getCurrentConversationLinkTitles(),
      ...getTitleCandidateTexts(root),
      ...getTitleCandidateTexts(document.body)
    ];

    const seen = new Set();
    for (const candidate of candidates) {
      const title = cleanConversationTitle(candidate);
      const key = title.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (isUsableConversationTitle(title)) return title;
    }

    return "Gemini conversation";
  }

  function getDocumentTitleCandidate() {
    return normalizeText(document.title)
      .replace(/\s*[-|]\s*(Google\s*)?Gemini\s*$/i, "")
      .replace(/^\s*(Google\s*)?Gemini\s*[-|]\s*/i, "");
  }

  function getCurrentConversationLinkTitles() {
    const currentPath = normalizeGeminiPath(location.href);
    if (!currentPath) return [];

    return queryAllSafe(document, "a[href]")
      .filter((link) => normalizeGeminiPath(link.href) === currentPath)
      .flatMap(getElementTextCandidates);
  }

  function getTitleCandidateTexts(root) {
    if (!root) return [];

    const selectors = [
      "[aria-current='page']",
      "[aria-selected='true']",
      "[data-active='true']",
      "[data-selected='true']",
      "[data-test-id*='conversation-title']",
      "[data-testid*='conversation-title']",
      "[data-test-id*='chat-title']",
      "[data-testid*='chat-title']",
      "[class*='conversation-title']",
      "[class*='conversation-name']",
      "[class*='chat-title']",
      "[class*='chat-name']",
      "h1",
      "[role='heading']"
    ].join(",");

    return queryAllSafe(root, selectors)
      .filter(isVisibleElement)
      .flatMap(getElementTextCandidates);
  }

  function getElementTextCandidates(element) {
    const values = [
      element.innerText,
      element.textContent,
      element.getAttribute("aria-label"),
      element.getAttribute("title")
    ];

    const candidates = [];
    for (const value of values) {
      const text = normalizeText(value);
      if (!text) continue;
      candidates.push(...text.split(/\n+/));
      candidates.push(text);
    }

    return candidates;
  }

  function cleanConversationTitle(text) {
    return normalizeText(text)
      .replace(/\s+/g, " ")
      .replace(/\s*[-|]\s*(Google\s*)?Gemini\s*$/i, "")
      .replace(/^\s*(conversation|chat)\s+title[:\s-]*/i, "")
      .replace(/^\s*current\s+(conversation|chat)[:\s-]*/i, "")
      .replace(/^\s*(more options|rename)(\s+for)?[:\s-]*/i, "")
      .replace(/\s+(more options|rename|delete|archive)\s*$/i, "")
      .trim();
  }

  function isUsableConversationTitle(title) {
    if (!title || title.length > 140) return false;
    if (/^https?:\/\//i.test(title)) return false;

    const genericLabels = new Set([
      "chat",
      "chats",
      "gemini",
      "google gemini",
      "new chat",
      "new conversation",
      "recent",
      "recent chats",
      "settings",
      "menu",
      "main menu",
      "open menu",
      "side panel",
      "gemini chat export",
      "pdf export"
    ]);

    return !genericLabels.has(title.toLowerCase());
  }

  function normalizeGeminiPath(url) {
    try {
      const parsed = new URL(url, location.href);
      if (parsed.origin !== location.origin) return "";
      return parsed.pathname.replace(/\/+$/, "") || "/";
    } catch (error) {
      return "";
    }
  }

  function normalizeText(text) {
    return String(text || "").replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
})();
