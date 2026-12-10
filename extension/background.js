/**
 * CredoLens — Event Router (Service Worker)
 *
 * Bridges the context menu, DOM Interactor (content.js), Side Panel UI
 * (sidepanel.js), and the backend verification endpoint.
 */

const CONTEXT_MENU_ID = "verify-with-credolens";
const VERIFY_ENDPOINT = "http://localhost:8000/api/verify";

/**
 * Latest verification UI state cached in the service worker so the side panel
 * can hydrate immediately after opening.
 */
let latestState = {
  status: "idle",
  text: "",
  result: null,
  error: null,
  timestamp: null
};

/**
 * Broadcast a state update to any open extension UI views (e.g. sidepanel).
 * @param {object} nextState
 */
function updateAndBroadcastState(nextState) {
  latestState = {
    ...nextState,
    timestamp: new Date().toISOString()
  };

  chrome.runtime
    .sendMessage({ type: "STATE_UPDATED", payload: latestState })
    .catch(() => {
      // Side panel may still be initializing; it will request GET_LATEST_STATE.
    });
}

/**
 * Ensure content.js is available in the target tab, injecting it if needed.
 * @param {number} tabId
 */
async function ensureContentScript(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: "GET_SELECTED_TEXT" });
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
    return chrome.tabs.sendMessage(tabId, { type: "GET_SELECTED_TEXT" });
  }
}

/**
 * Extract highlighted text via content.js, falling back to context menu info.
 * @param {number | undefined} tabId
 * @param {string | undefined} fallbackSelection
 * @returns {Promise<string>}
 */
async function resolveSelectedText(tabId, fallbackSelection) {
  if (typeof tabId === "number") {
    try {
      const response = await ensureContentScript(tabId);
      const extracted = response?.text?.trim();
      if (extracted) {
        return extracted;
      }
    } catch {
      // Restricted pages or non-HTML tabs may disallow scripting; fall back below.
    }
  }
  return String(fallbackSelection || "").trim();
}

/**
 * Send highlighted claim text to the backend API and return parsed JSON.
 * @param {string} claim
 * @returns {Promise<object>}
 */
async function postVerifyRequest(claim) {
  const response = await fetch(VERIFY_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ claim })
  });

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    throw new Error(
      `Verification request failed (${response.status})${errorBody ? `: ${errorBody}` : ""}`
    );
  }

  return response.json();
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {});

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: "Verify with CredoLens",
      contexts: ["selection"]
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) {
    return;
  }

  // Open side panel synchronously within the user-gesture handler before awaiting.
  if (tab?.id != null) {
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  }

  const selectedText = await resolveSelectedText(tab?.id, info.selectionText);
  if (!selectedText) {
    updateAndBroadcastState({
      status: "error",
      text: "",
      result: null,
      error: "No highlighted text was found to verify."
    });
    return;
  }

  updateAndBroadcastState({
    status: "loading",
    text: selectedText,
    result: null,
    error: null
  });

  try {
    const data = await postVerifyRequest(selectedText);
    const verdict = data?.verdict ?? data?.status ?? data?.label ?? "";

    if (tab?.id != null && verdict) {
      chrome.tabs
        .sendMessage(tab.id, {
          type: "INJECT_HIGHLIGHT",
          text: selectedText,
          verdict
        })
        .catch(() => {});
    }

    updateAndBroadcastState({
      status: "result",
      text: selectedText,
      result: data,
      error: null
    });
  } catch (err) {
    updateAndBroadcastState({
      status: "error",
      text: selectedText,
      result: null,
      error: err instanceof Error ? err.message : "Failed to contact verification service."
    });
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "GET_LATEST_STATE") {
    sendResponse(latestState);
    return false;
  }
  return false;
});
