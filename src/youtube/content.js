(() => {
  "use strict";

  const LOG_PREFIX = "[YouTube Auto Skip]";
  const FALLBACK_INTERVAL_MS = 300;
  const CLICK_RETRY_DELAY_MS = 350;
  const MAX_CLICK_ATTEMPTS = 3;
  const { selectors, findSkipButtons, isSkipButton, isClickable } =
    window.YouTubeAutoSkipButton || {};
  const { nextVideoSelectors, findNextVideoButtons, isNextVideoButton } =
    window.YouTubeAutoSkipButton || {};
  const clickAttempts = new WeakMap();
  const pendingButtons = new WeakSet();
  const nextClickAttempts = new WeakMap();
  const pendingNextButtons = new WeakSet();
  // Wait for synchronized storage so a previously disabled extension never clicks
  // during startup before its setting has been read.
  let enabled = false;
  let nextVideoEnabled = false;
  let scanQueued = false;
  let observer;
  let lastAutonavDiagnostic = "";
  let nativeClickUnavailable = false;

  console.warn(`${LOG_PREFIX} Content script loaded.`, { url: location.href, readyState: document.readyState });

  function log(message) {
    console.warn(`${LOG_PREFIX} ${message}`);
  }

  function logError(message, error) {
    console.error(`${LOG_PREFIX} ${message}`, error?.stack || error?.message || error);
  }

  function noteNativeClickError(error) {
    const message = error?.message || String(error);
    if (/extension context invalidated/i.test(message)) {
      nativeClickUnavailable = true;
      console.warn(`${LOG_PREFIX} Extension context is invalidated; switching to DOM click fallback for this page.`);
    }
  }

  function diagnoseAutonav() {
    if (!nextVideoEnabled || !Array.isArray(nextVideoSelectors)) return;
    const countdownState = [...document.querySelectorAll(
      ".ytp-autonav-endscreen-countdown-container, .ytp-autonav-endscreen-countdown-overlay"
    )].map((element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        className: typeof element.className === "string" ? element.className : element.tagName,
        display: style.display,
        visibility: style.visibility,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        text: (element.innerText || element.textContent || "").trim().slice(0, 100)
      };
    });
    const buttonCandidates = new Set(document.querySelectorAll("button, [role='button']"));
    for (const selector of nextVideoSelectors) document.querySelectorAll(selector).forEach((element) => buttonCandidates.add(element));
    const matchingButtons = [...buttonCandidates]
      .filter((element) => typeof isNextVideoButton === "function" && isNextVideoButton(element))
      .map((element) => ({
        tag: element.tagName,
        className: typeof element.className === "string" ? element.className : "",
        ariaLabel: element.getAttribute("aria-label"),
        title: element.getAttribute("title"),
        text: (element.innerText || element.textContent || "").trim().slice(0, 100),
        visible: isClickable(element)
      }));
    const selectorCounts = nextVideoSelectors.map((selector) => ({
      selector,
      count: document.querySelectorAll(selector).length
    }));
    const diagnostic = { countdownState, selectorCounts, matchingButtons };
    const serialized = JSON.stringify(diagnostic);
    if (serialized !== lastAutonavDiagnostic) {
      lastAutonavDiagnostic = serialized;
      console.warn(`${LOG_PREFIX} Autonav diagnostic ${JSON.stringify(diagnostic)}`);
    }
  }

  function getMessageApi() {
    if (globalThis.chrome?.runtime?.sendMessage) return globalThis.chrome.runtime;
    if (globalThis.chrome?.extension?.sendMessage) return globalThis.chrome.extension;
    return null;
  }

  function sendNativeClick(button) {
    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hitTarget = document.elementFromPoint(x, y);

    if (!hitTarget || (hitTarget !== button && !button.contains(hitTarget))) {
      console.warn(`${LOG_PREFIX} Native click skipped: target is not topmost.`, { x, y, tag: button.tagName, className: button.className, hitTag: hitTarget?.tagName, hitClass: hitTarget?.className });
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      const messageApi = getMessageApi();
      if (!messageApi) {
        console.warn(`${LOG_PREFIX} Extension message API is unavailable.`);
        resolve(false);
        return;
      }

      messageApi.sendMessage(
        { type: "youtube-auto-skip-native-click", x, y },
        (response) => {
          const error = globalThis.chrome?.runtime?.lastError?.message || response?.error;
          if (error) {
            console.warn(`${LOG_PREFIX} Native click failed.`, { error, className: button.className, x, y });
            resolve(false);
            return;
          }
          resolve(response?.ok === true);
        }
      );
    });
  }

  async function clickSkipButton(button) {
    const attempts = clickAttempts.get(button) || 0;
    if (
      !enabled ||
      pendingButtons.has(button) ||
      attempts >= MAX_CLICK_ATTEMPTS ||
      !isClickable(button)
    ) return;

    pendingButtons.add(button);
    try {
      clickAttempts.set(button, attempts + 1);
      log("Skip button detected");
      const nativeClickSent = nativeClickUnavailable ? false : await sendNativeClick(button);
      if (nativeClickSent) {
        log("Native click dispatched");
      } else {
        // Retain a graceful fallback for browsers where the debugger API is
        // temporarily unavailable.
        button.click();
        log("Fallback click dispatched");
      }

      // Some pre-roll buttons are inserted during an opacity transition. If
      // the first synthetic click is ignored and the same button remains,
      // retry a small, bounded number of times after it becomes interactive.
      if (attempts + 1 < MAX_CLICK_ATTEMPTS) {
        window.setTimeout(() => {
          if (button.isConnected && isSkipButton(button)) clickSkipButton(button);
        }, CLICK_RETRY_DELAY_MS);
      }
    } catch (error) {
      noteNativeClickError(error);
      logError("Native skip click failed; trying element.click() fallback.", error);
      try {
        if (button.isConnected && isClickable(button)) {
          button.click();
          log("Skip button element.click() fallback dispatched after native click error.");
        } else {
          console.warn(`${LOG_PREFIX} Skip fallback skipped: button is detached or not clickable.`, {
            connected: button.isConnected,
            clickable: isClickable(button)
          });
        }
      } catch (fallbackError) {
        logError("Skip button element.click() fallback also failed.", fallbackError);
      }
    } finally {
      pendingButtons.delete(button);
    }
  }

  async function clickNextVideoButton(button) {
    const attempts = nextClickAttempts.get(button) || 0;
    const guard = {
      enabled: nextVideoEnabled,
      pending: pendingNextButtons.has(button),
      attempts,
      clickable: isClickable(button)
    };
    if (!guard.enabled || guard.pending || attempts >= MAX_CLICK_ATTEMPTS || !guard.clickable) {
      console.warn(`${LOG_PREFIX} Next video click skipped by guard.`, guard);
      return;
    }
    pendingNextButtons.add(button);
    try {
      nextClickAttempts.set(button, attempts + 1);
      log("Next video button detected; dispatching click.");
      const nativeClickSent = nativeClickUnavailable ? false : await sendNativeClick(button);
      log(nativeClickSent ? "Next video native click dispatched." : "Next video native click unavailable; using element.click() fallback.");
      if (!nativeClickSent) button.click();
      if (attempts + 1 < MAX_CLICK_ATTEMPTS) {
        window.setTimeout(() => {
          if (button.isConnected && isNextVideoButton(button)) clickNextVideoButton(button);
        }, CLICK_RETRY_DELAY_MS);
      }
    } catch (error) {
      noteNativeClickError(error);
      logError("Native next video click failed; trying element.click() fallback.", error);
      try {
        if (button.isConnected && isClickable(button)) {
          button.click();
          log("Next video element.click() fallback dispatched after native click error.");
        } else {
          console.warn(`${LOG_PREFIX} Next video fallback skipped: countdown or button is no longer active.`, {
            connected: button.isConnected,
            clickable: isClickable(button)
          });
        }
      } catch (fallbackError) {
        logError("Next video element.click() fallback also failed.", fallbackError);
      }
    } finally {
      pendingNextButtons.delete(button);
    }
  }

  function scan(root = document) {
    if ((!enabled || typeof findSkipButtons !== "function") && (!nextVideoEnabled || typeof findNextVideoButtons !== "function")) return;
    try {
      if (enabled && typeof findSkipButtons === "function") findSkipButtons(root).forEach(clickSkipButton);
      if (nextVideoEnabled && typeof findNextVideoButtons === "function") findNextVideoButtons(root).forEach(clickNextVideoButton);
    } catch (error) {
      logError("Scan failed.", error);
    }
  }

  function queueDocumentScan() {
    if (scanQueued) return;
    scanQueued = true;
    queueMicrotask(() => {
      scanQueued = false;
      scan();
    });
  }

  function inspectAddedNode(node) {
    if (!(node instanceof Element) || (!enabled && !nextVideoEnabled)) return;
    if (enabled && typeof isSkipButton === "function" && isSkipButton(node)) clickSkipButton(node);
    if (nextVideoEnabled && typeof isNextVideoButton === "function" && isNextVideoButton(node)) clickNextVideoButton(node);
    queueDocumentScan();
  }

  function startObserver() {
    observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          const target = record.target;
          if (enabled && typeof isSkipButton === "function" && isSkipButton(target)) {
            clickSkipButton(target);
          }
          if (nextVideoEnabled && typeof isNextVideoButton === "function" && isNextVideoButton(target)) clickNextVideoButton(target);
          // YouTube can reveal a skip button by changing an ancestor's class or
          // style. In that case the button itself has no mutation record.
          queueDocumentScan();
          continue;
        }
        for (const node of record.addedNodes) inspectAddedNode(node);
      }
    });
    observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "class",
        "style",
        "hidden",
        "disabled",
        "aria-disabled",
        "aria-label",
        "title"
      ]
    });
    log("MutationObserver started.");
  }

  function handleNavigation() {
    queueDocumentScan();
  }

  function startAdFallback() {
    window.setInterval(() => {
      if (!enabled && !nextVideoEnabled) return;
      diagnoseAutonav();

      // A fast, narrow selector check protects against YouTube rendering a
      // button before an observer callback or page event is delivered.
      if (enabled && Array.isArray(selectors)) {
        document.querySelectorAll(selectors.join(",")).forEach(clickSkipButton);
      }
      if (nextVideoEnabled && Array.isArray(nextVideoSelectors)) {
        document.querySelectorAll(nextVideoSelectors.join(",")).forEach(clickNextVideoButton);
        findNextVideoButtons(document).forEach(clickNextVideoButton);
      }

      // Only when an ad is active do the more flexible label-based checks.
      const player = document.querySelector("#movie_player.ad-showing");
      if (player) scan(player);
    }, FALLBACK_INTERVAL_MS);
  }

  function applySetting(value) {
    enabled = value !== false;
    log(enabled ? "Enabled" : "Disabled");
    if (enabled) queueDocumentScan();
  }

  function initialize() {
    if (typeof findSkipButtons !== "function") {
      console.error(`${LOG_PREFIX} Initialization stopped: skip-button utility was not loaded.`, { utility: window.YouTubeAutoSkipButton });
      return;
    }

    startObserver();
    startAdFallback();
    document.addEventListener("yt-navigate-finish", handleNavigation);
    document.addEventListener("yt-page-data-updated", handleNavigation);
    document.addEventListener("yt-player-updated", handleNavigation);
    window.addEventListener("popstate", handleNavigation);
    chrome.storage.sync.get({ enabled: true, nextVideoEnabled: true }, ({ enabled: savedEnabled, nextVideoEnabled: savedNextVideoEnabled }) => {
      const storageError = chrome.runtime.lastError;
      if (storageError) {
        console.error(`${LOG_PREFIX} Could not read settings from chrome.storage.sync.`, storageError.message);
        applySetting(true);
        applyNextVideoSetting(true);
        return;
      }
      applySetting(savedEnabled);
      applyNextVideoSetting(savedNextVideoEnabled);
      log(`Initialized. Settings: skip=${enabled}, nextVideo=${nextVideoEnabled}`);
    });
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "sync" && changes.enabled) applySetting(changes.enabled.newValue);
      if (areaName === "sync" && changes.nextVideoEnabled) applyNextVideoSetting(changes.nextVideoEnabled.newValue);
    });
  }

  function applyNextVideoSetting(value) {
    nextVideoEnabled = value !== false;
    lastAutonavDiagnostic = "";
    log(nextVideoEnabled ? "Next video enabled" : "Next video disabled");
    if (nextVideoEnabled) queueDocumentScan();
  }

  initialize();
})();
