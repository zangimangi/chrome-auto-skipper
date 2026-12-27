"use strict";

const PROTOCOL_VERSION = "1.3";
const activeDebuggerTabs = new Set();
const LOG_PREFIX = "[YouTube Auto Skip Background]";

function lastError() {
  return chrome.runtime.lastError?.message;
}

function attach(tabId) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach({ tabId }, PROTOCOL_VERSION, () => {
      const error = lastError();
      if (error) {
        console.error(`${LOG_PREFIX} debugger.attach failed.`, { tabId, error });
        reject(new Error(error));
      }
      else resolve();
    });
  });
}

function sendCommand(tabId, method, params) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand({ tabId }, method, params, (result) => {
      const error = lastError();
      if (error) {
        console.error(`${LOG_PREFIX} debugger.sendCommand failed.`, { tabId, method, error });
        reject(new Error(error));
      }
      else resolve(result);
    });
  });
}

function detach(tabId) {
  return new Promise((resolve) => {
    chrome.debugger.detach({ tabId }, () => {
      // The tab may already have detached; either way there is nothing left to do.
      void lastError();
      resolve();
    });
  });
}

async function dispatchNativeClick(tabId, x, y) {
  if (activeDebuggerTabs.has(tabId)) {
    throw new Error("A native click is already being dispatched for this tab.");
  }

  activeDebuggerTabs.add(tabId);
  try {
    console.warn(`${LOG_PREFIX} Attaching debugger for click.`, { tabId, x, y });
    await attach(tabId);
    await sendCommand(tabId, "Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      button: "none"
    });
    await sendCommand(tabId, "Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      buttons: 1,
      clickCount: 1
    });
    await sendCommand(tabId, "Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      buttons: 0,
      clickCount: 1
    });
    console.warn(`${LOG_PREFIX} Native click completed.`, { tabId, x, y });
  } catch (error) {
    console.error(`${LOG_PREFIX} Native click failed.`, { tabId, x, y, error: error?.stack || error?.message || error });
    throw error;
  } finally {
    await detach(tabId);
    activeDebuggerTabs.delete(tabId);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "youtube-auto-skip-native-click" || !sender.tab?.id) return;

  const { x, y } = message;
  console.warn(`${LOG_PREFIX} Click request received.`, { tabId: sender.tab.id, x, y });
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    sendResponse({ ok: false, error: "Invalid click coordinates." });
    return;
  }

  dispatchNativeClick(sender.tab.id, x, y)
    .then(() => sendResponse({ ok: true }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});
