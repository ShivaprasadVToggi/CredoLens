/**
 * CredoLens — Module 1: DOM Interactor (Content Script)
 *
 * Shallow UI/DOM module responsible for extracting user-selected text
 * and applying non-destructive highlights inside the active webpage.
 */

(() => {
  if (window.__credoLensInitialized) {
    return;
  }
  window.__credoLensInitialized = true;

  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEXTAREA",
    "INPUT",
    "SELECT",
    "OPTION",
    "IFRAME",
    "SVG"
  ]);

  const VERDICT_COLORS = {
    verified: "#d4edda",
    disputed: "#f8d7da",
    default: "#fef3c7"
  };

  /**
   * Extract the currently highlighted text on the page.
   * @returns {string}
   */
  function getHighlightedText() {
    const selection = window.getSelection();
    return selection ? selection.toString().trim() : "";
  }

  /**
   * Resolve a highlight background color from a verdict label.
   * @param {string} verdict
   * @returns {string}
   */
  function getVerdictColor(verdict) {
    const normalized = String(verdict || "").trim().toLowerCase();
    if (normalized === "verified" || normalized === "true") {
      return VERDICT_COLORS.verified;
    }
    if (normalized === "disputed" || normalized === "false") {
      return VERDICT_COLORS.disputed;
    }
    return VERDICT_COLORS.default;
  }

  /**
   * Collect visible text nodes safe for inline span wrapping.
   * @param {Node} root
   * @returns {Text[]}
   */
  function collectTextNodes(root) {
    const nodes = [];
    if (!root) {
      return nodes;
    }

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) {
          return NodeFilter.FILTER_REJECT;
        }
        const parent = node.parentElement;
        if (!parent) {
          return NodeFilter.FILTER_REJECT;
        }
        if (
          SKIP_TAGS.has(parent.tagName) ||
          parent.isContentEditable ||
          parent.closest(".credolens-highlight")
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let current;
    while ((current = walker.nextNode())) {
      nodes.push(current);
    }
    return nodes;
  }

  /**
   * Create a styled highlight span element.
   * @param {string} verdict
   * @returns {HTMLSpanElement}
   */
  function createHighlightSpan(verdict) {
    const span = document.createElement("span");
    span.className = "credolens-highlight";
    span.dataset.credolensVerdict = String(verdict || "unknown").toLowerCase();
    span.style.backgroundColor = getVerdictColor(verdict);
    span.style.borderRadius = "3px";
    span.style.padding = "0 2px";
    span.title = `CredoLens: ${String(verdict || "checked")}`;
    return span;
  }

  /**
   * Wrap a slice [startOffset, endOffset) of a single Text node in a highlight span.
   * Using splitText + replaceChild preserves surrounding DOM elements and layout.
   * @param {Text} textNode
   * @param {number} startOffset
   * @param {number} endOffset
   * @param {string} verdict
   */
  function wrapTextNodeSlice(textNode, startOffset, endOffset, verdict) {
    if (startOffset >= endOffset || !textNode.parentNode) {
      return;
    }

    let targetNode = textNode;
    if (startOffset > 0) {
      targetNode = targetNode.splitText(startOffset);
    }

    const sliceLength = endOffset - startOffset;
    if (sliceLength < targetNode.length) {
      targetNode.splitText(sliceLength);
    }

    const span = createHighlightSpan(verdict);
    targetNode.parentNode.replaceChild(span, targetNode);
    span.appendChild(targetNode);
  }

  /**
   * Find `text` in the DOM and wrap it in a <span> with verdict-based background
   * color without breaking the page's HTML layout.
   * @param {string} text
   * @param {string} verdict
   * @returns {boolean} True if text was found and highlighted.
   */
  function injectHighlight(text, verdict) {
    const target = String(text || "").trim();
    if (!target || !document.body) {
      return false;
    }

    const textNodes = collectTextNodes(document.body);
    if (textNodes.length === 0) {
      return false;
    }

    // Build a flat text map across text nodes so matches spanning inline tags
    // (e.g., <b>, <a>, <em>) are still matched and wrapped per-node cleanly.
    const segments = [];
    let cursor = 0;
    let combined = "";

    for (const node of textNodes) {
      const value = node.nodeValue;
      segments.push({
        node,
        start: cursor,
        end: cursor + value.length
      });
      combined += value;
      cursor += value.length;
    }

    // Build a normalized-whitespace index map so selections spanning newlines
    // or extra spaces still map back to exact original Text node offsets.
    const normChars = [];
    const normToOrig = [];
    let prevWasSpace = false;

    for (let i = 0; i < combined.length; i++) {
      const ch = combined[i];
      if (/\s/.test(ch)) {
        if (!prevWasSpace && normChars.length > 0) {
          normChars.push(" ");
          normToOrig.push(i);
          prevWasSpace = true;
        }
      } else {
        normChars.push(ch);
        normToOrig.push(i);
        prevWasSpace = false;
      }
    }

    const normCombined = normChars.join("");
    const normTarget = target.replace(/\s+/g, " ").trim();

    let matchIndex = combined.indexOf(target);
    let matchEnd = matchIndex !== -1 ? matchIndex + target.length : -1;

    if (matchIndex === -1) {
      matchIndex = combined.toLowerCase().indexOf(target.toLowerCase());
      matchEnd = matchIndex !== -1 ? matchIndex + target.length : -1;
    }

    if (matchIndex === -1 && normTarget) {
      let normMatch = normCombined.indexOf(normTarget);
      if (normMatch === -1) {
        normMatch = normCombined.toLowerCase().indexOf(normTarget.toLowerCase());
      }
      if (normMatch !== -1) {
        matchIndex = normToOrig[normMatch];
        matchEnd = normToOrig[normMatch + normTarget.length - 1] + 1;
      }
    }

    if (matchIndex === -1) {
      return false;
    }
    const intersecting = segments.filter(
      (seg) => seg.end > matchIndex && seg.start < matchEnd
    );

    // Wrap slices in reverse order so earlier node offsets stay unaffected.
    for (let i = intersecting.length - 1; i >= 0; i--) {
      const seg = intersecting[i];
      const localStart = Math.max(0, matchIndex - seg.start);
      const localEnd = Math.min(seg.node.length, matchEnd - seg.start);
      wrapTextNodeSlice(seg.node, localStart, localEnd, verdict);
    }

    return intersecting.length > 0;
  }

  // Expose globally for direct testing/inspection if needed.
  window.injectHighlight = injectHighlight;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") {
      return false;
    }

    if (message.type === "GET_SELECTED_TEXT") {
      sendResponse({ text: getHighlightedText() });
      return false;
    }

    if (message.type === "INJECT_HIGHLIGHT") {
      const applied = injectHighlight(message.text, message.verdict);
      sendResponse({ applied });
      return false;
    }

    return false;
  });
})();
