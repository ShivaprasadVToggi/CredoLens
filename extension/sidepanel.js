/**
 * CredoLens — Side Panel UI Controller
 *
 * Shallow UI view responsible solely for rendering state updates
 * received from background.js.
 */

(() => {
  const elements = {
    timestamp: document.getElementById("timestamp"),
    idleView: document.getElementById("idle-view"),
    loadingView: document.getElementById("loading-view"),
    loadingClaim: document.getElementById("loading-claim"),
    errorView: document.getElementById("error-view"),
    errorMessage: document.getElementById("error-message"),
    resultView: document.getElementById("result-view"),
    verdictBadge: document.getElementById("verdict-badge"),
    confidenceLabel: document.getElementById("confidence-label"),
    resultClaim: document.getElementById("result-claim"),
    summaryCard: document.getElementById("summary-card"),
    summaryText: document.getElementById("summary-text"),
    sourcesCard: document.getElementById("sources-card"),
    sourcesList: document.getElementById("sources-list"),
    jsonOutput: document.getElementById("json-output")
  };

  function hideAllViews() {
    elements.idleView.classList.add("hidden");
    elements.loadingView.classList.add("hidden");
    elements.errorView.classList.add("hidden");
    elements.resultView.classList.add("hidden");
  }

  function formatTimestamp(isoString) {
    if (!isoString) {
      return "";
    }
    const date = new Date(isoString);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString();
  }

  function applyVerdictBadge(verdict) {
    const label = String(verdict || "unknown").trim();
    const normalized = label.toLowerCase();

    elements.verdictBadge.textContent = label || "unknown";
    elements.verdictBadge.className = "badge";

    if (normalized === "verified" || normalized === "true") {
      elements.verdictBadge.classList.add("badge-verified");
    } else if (normalized === "disputed" || normalized === "false") {
      elements.verdictBadge.classList.add("badge-disputed");
    } else {
      elements.verdictBadge.classList.add("badge-neutral");
    }
  }

  function renderSources(sources) {
    elements.sourcesList.textContent = "";

    if (!Array.isArray(sources) || sources.length === 0) {
      elements.sourcesCard.classList.add("hidden");
      return;
    }

    for (const item of sources) {
      const li = document.createElement("li");
      const url = typeof item === "string" ? item : item?.url || item?.link || "";
      const title =
        typeof item === "string" ? item : item?.title || item?.name || url || "Source";

      if (url && /^https?:\/\//i.test(url)) {
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = title;
        li.appendChild(link);
      } else {
        li.textContent = String(title);
      }

      elements.sourcesList.appendChild(li);
    }

    elements.sourcesCard.classList.remove("hidden");
  }

  function renderResult(state) {
    const data = state.result || {};
    const verdict = data.verdict ?? data.status ?? data.label ?? "unknown";
    applyVerdictBadge(verdict);

    const confidence = data.confidence ?? data.score;
    if (confidence !== undefined && confidence !== null && confidence !== "") {
      elements.confidenceLabel.textContent = `Confidence: ${confidence}`;
      elements.confidenceLabel.classList.remove("hidden");
    } else {
      elements.confidenceLabel.classList.add("hidden");
    }

    elements.resultClaim.textContent = state.text || data.claim || data.text || "";

    const summary = data.context ?? data.summary ?? data.explanation ?? data.reasoning ?? "";
    if (summary) {
      elements.summaryText.textContent = String(summary);
      elements.summaryCard.classList.remove("hidden");
    } else {
      elements.summaryCard.classList.add("hidden");
    }

    renderSources(data.sources ?? data.citations ?? data.references);
    elements.jsonOutput.textContent = JSON.stringify(data, null, 2);
    elements.resultView.classList.remove("hidden");
  }

  function renderState(state) {
    if (!state) {
      return;
    }

    hideAllViews();
    elements.timestamp.textContent = formatTimestamp(state.timestamp);

    if (state.status === "loading") {
      elements.loadingClaim.textContent = state.text || "";
      elements.loadingView.classList.remove("hidden");
      return;
    }

    if (state.status === "error") {
      elements.errorMessage.textContent =
        state.error || "An unexpected error occurred.";
      elements.errorView.classList.remove("hidden");
      return;
    }

    if (state.status === "result") {
      renderResult(state);
      return;
    }

    elements.idleView.classList.remove("hidden");
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "STATE_UPDATED") {
      renderState(message.payload);
    }
  });

  chrome.runtime
    .sendMessage({ type: "GET_LATEST_STATE" })
    .then((state) => renderState(state))
    .catch(() => {});
})();
