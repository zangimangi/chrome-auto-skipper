(() => {
  "use strict";

  const SELECTORS = [
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-skip-ad-button"
  ];
  const LABEL_PATTERN = /^(skip(?: ads?)?|広告をスキップ|スキップ)$/i;
  const NEXT_VIDEO_SELECTORS = [
    ".ytp-autonav-endscreen-upnext-play-button"
  ];
  const NEXT_VIDEO_LABEL_PATTERN = /^(?:play now|今から再生|今すぐ再生|すぐに再生)$/i;
  const COUNTDOWN_SELECTORS = ".ytp-autonav-endscreen-countdown-container, .ytp-autonav-endscreen-countdown-overlay";

  function isVisible(element) {
    if (!(element instanceof HTMLElement) || !element.isConnected) return false;

    const style = window.getComputedStyle(element);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.pointerEvents !== "none" &&
      Number.parseFloat(style.opacity || "1") > 0 &&
      element.offsetWidth > 0 &&
      element.offsetHeight > 0
    );
  }

  function hasSkipLabel(element) {
    const values = [
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.textContent
    ];
    return values.some((value) => LABEL_PATTERN.test((value || "").trim()));
  }

  function isSkipButton(element) {
    if (!(element instanceof HTMLElement)) return false;
    return SELECTORS.some((selector) => element.matches(selector)) || hasSkipLabel(element);
  }

  function isClickable(element) {
    return (
      isVisible(element) &&
      !element.disabled &&
      element.getAttribute("aria-disabled") !== "true"
    );
  }

  function findSkipButtons(root = document) {
    if (!(root instanceof Document || root instanceof Element)) return [];

    const candidates = new Set();
    if (root instanceof Element && isSkipButton(root)) candidates.add(root);

    root.querySelectorAll(SELECTORS.join(",")).forEach((element) => candidates.add(element));
    root.querySelectorAll("button, [role='button']").forEach((element) => {
      if (hasSkipLabel(element)) candidates.add(element);
    });

    return [...candidates].filter(isClickable);
  }

  function isNextVideoButton(element) {
    if (!(element instanceof HTMLElement)) return false;
    const labelValues = [element.getAttribute("aria-label"), element.getAttribute("title"), element.textContent];
    const labelText = labelValues.map((value) => (value || "").trim()).join(" ");
    const className = typeof element.className === "string" ? element.className : "";
    if (/cancel|キャンセル|中止/i.test(`${className} ${labelText}`)) return false;
    if (NEXT_VIDEO_SELECTORS.some((selector) => element.matches(selector))) return true;
    if (!element.matches("button, [role='button']") || !element.closest(COUNTDOWN_SELECTORS)) return false;
    return labelValues.some((label) => NEXT_VIDEO_LABEL_PATTERN.test((label || "").trim()));
  }

  function findNextVideoButtons(root = document) {
    if (!(root instanceof Document || root instanceof Element)) return [];
    const candidates = new Set();
    if (root instanceof Element && isNextVideoButton(root)) candidates.add(root);
    root.querySelectorAll(NEXT_VIDEO_SELECTORS.join(",")).forEach((element) => candidates.add(element));
    root.querySelectorAll(`${COUNTDOWN_SELECTORS} button, ${COUNTDOWN_SELECTORS} [role='button']`).forEach((element) => {
      if (isNextVideoButton(element)) candidates.add(element);
    });
    return [...candidates].filter(isClickable);
  }

  window.YouTubeAutoSkipButton = {
    selectors: SELECTORS,
    findSkipButtons,
    isSkipButton,
    isVisible,
    isClickable,
    nextVideoSelectors: NEXT_VIDEO_SELECTORS,
    findNextVideoButtons,
    isNextVideoButton
  };
})();
