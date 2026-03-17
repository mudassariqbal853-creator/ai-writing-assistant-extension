const LOG_PREFIX = "[AI Writing Assistant][Content]";
const ACTIONS = [
  { key: "rewrite", label: "Rewrite" },
  { key: "summarize", label: "Summarize" },
  { key: "improve", label: "Improve" }
];

let rootEl = null;
let actionBarEl = null;
let resultCardEl = null;
let statusEl = null;
let resultTextEl = null;
let closeBtnEl = null;
let activeSelectionText = "";
let processing = false;
let hideTimer = null;
let selectionListenerBound = false;
let floatingLauncherEl = null;
let assistantModalEl = null;
let assistantModalInputEl = null;
let assistantModalOutputEl = null;
let assistantModalStatusEl = null;
let assistantModalActionButtons = [];
let assistantModalApplyBtn = null;
let assistantModalCopyBtn = null;
let assistantModalOpen = false;

initializeInlineAssistant();
initializeFloatingAssistantModal();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "AI_WRITING_REPLACE_SELECTION") {
    return false;
  }

  const text = message?.payload?.text;
  if (!text) {
    sendResponse({ ok: false, error: "No replacement text was provided." });
    return false;
  }

  const replacement = replaceCurrentSelection(text);
  console.debug(`${LOG_PREFIX} Replace request`, replacement);
  sendResponse(replacement);
  return false;
});

function initializeInlineAssistant() {
  if (rootEl) {
    return;
  }

  rootEl = document.createElement("div");
  rootEl.id = "ai-writing-inline-root";
  rootEl.style.cssText = "position:fixed;z-index:2147483645;display:none;";

  actionBarEl = document.createElement("div");
  actionBarEl.style.cssText = getActionBarStyles();
  actionBarEl.addEventListener("mouseenter", cancelHideTimer);
  actionBarEl.addEventListener("mouseleave", scheduleHideIfNoSelection);

  ACTIONS.forEach((action) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    button.dataset.action = action.key;
    button.style.cssText = getActionButtonStyles(false);
    button.addEventListener("mouseenter", () => {
      button.style.cssText = getActionButtonStyles(true);
    });
    button.addEventListener("mouseleave", () => {
      button.style.cssText = getActionButtonStyles(false);
    });
    button.addEventListener("click", () => handleInlineAction(action.key, button));
    actionBarEl.appendChild(button);
  });

  resultCardEl = document.createElement("div");
  resultCardEl.style.cssText = getResultCardStyles();
  resultCardEl.addEventListener("mouseenter", cancelHideTimer);
  resultCardEl.addEventListener("mouseleave", scheduleHideIfNoSelection);

  const cardHeader = document.createElement("div");
  cardHeader.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;";

  const title = document.createElement("strong");
  title.textContent = "AI Result";
  title.style.cssText = "font-size:12px;color:#e2e8f0;";
  cardHeader.appendChild(title);

  closeBtnEl = document.createElement("button");
  closeBtnEl.type = "button";
  closeBtnEl.textContent = "Close";
  closeBtnEl.style.cssText = getMiniButtonStyles();
  closeBtnEl.addEventListener("click", () => hideInlineAssistant(true));
  cardHeader.appendChild(closeBtnEl);

  statusEl = document.createElement("div");
  statusEl.style.cssText = "font-size:12px;color:#fbbf24;margin-bottom:8px;min-height:16px;";

  resultTextEl = document.createElement("textarea");
  resultTextEl.readOnly = true;
  resultTextEl.style.cssText =
    "width:100%;min-height:100px;max-height:180px;resize:vertical;border:1px solid rgba(148,163,184,.35);border-radius:10px;background:rgba(2,6,23,.45);color:#e2e8f0;padding:10px;font-size:12px;line-height:1.4;outline:none;";

  const cardActions = document.createElement("div");
  cardActions.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:8px;";

  const insertBtn = document.createElement("button");
  insertBtn.type = "button";
  insertBtn.textContent = "Insert";
  insertBtn.style.cssText = getMiniButtonStyles("primary");
  insertBtn.addEventListener("click", () => {
    const text = (resultTextEl.value || "").trim();
    if (!text) {
      setStatus("Nothing to insert yet.", "error");
      return;
    }
    const result = replaceCurrentSelection(text);
    if (!result.ok) {
      setStatus(result.error || "Could not insert here.", "error");
      return;
    }
    setStatus("Inserted into editor.", "success");
  });

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.textContent = "Copy";
  copyBtn.style.cssText = getMiniButtonStyles();
  copyBtn.addEventListener("click", async () => {
    const text = (resultTextEl.value || "").trim();
    if (!text) {
      setStatus("Nothing to copy yet.", "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Copied to clipboard.", "success");
    } catch {
      setStatus("Clipboard blocked by browser.", "error");
    }
  });

  cardActions.appendChild(copyBtn);
  cardActions.appendChild(insertBtn);

  resultCardEl.appendChild(cardHeader);
  resultCardEl.appendChild(statusEl);
  resultCardEl.appendChild(resultTextEl);
  resultCardEl.appendChild(cardActions);

  rootEl.appendChild(actionBarEl);
  rootEl.appendChild(resultCardEl);
  document.documentElement.appendChild(rootEl);

  if (!selectionListenerBound) {
    document.addEventListener("selectionchange", debounce(handleSelectionChange, 120), { passive: true });
    window.addEventListener("scroll", handleSelectionChange, { passive: true });
    window.addEventListener("resize", handleSelectionChange, { passive: true });
    document.addEventListener("click", handleDocumentClick, { passive: true });
    selectionListenerBound = true;
  }

  console.debug(`${LOG_PREFIX} Inline assistant initialized.`);
}

function handleSelectionChange() {
  if (processing) {
    return;
  }

  const selection = window.getSelection();
  const selectedText = selection?.toString()?.trim() || "";
  activeSelectionText = selectedText;

  if (!selectedText || !selection || selection.rangeCount === 0 || selection.isCollapsed) {
    scheduleHideIfNoSelection();
    return;
  }

  const range = selection.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    scheduleHideIfNoSelection();
    return;
  }

  cancelHideTimer();
  positionRootNearRect(rect);
  rootEl.style.display = "block";
  actionBarEl.style.display = "flex";
  resultCardEl.style.display = "none";
}

async function handleInlineAction(action, triggerButton) {
  if (processing) {
    return;
  }

  const selectedText = getLiveSelectedText();
  if (!selectedText) {
    setStatus("Please select text first.", "error");
    resultCardEl.style.display = "block";
    actionBarEl.style.display = "none";
    return;
  }

  processing = true;
  setActionButtonsEnabled(false, triggerButton, "Working...");
  setStatus("Processing with AI...", "loading");
  resultTextEl.value = "";

  try {
    console.debug(`${LOG_PREFIX} Inline action started`, { action, textLength: selectedText.length });
    const response = await sendRuntimeMessage({
      type: "AI_WRITING_PROCESS_TEXT",
      payload: { action, text: selectedText }
    });

    if (!response?.ok) {
      throw new Error(response?.error || "Request failed.");
    }

    const result = String(response.result || "").trim();
    if (!result) {
      throw new Error("Empty AI result.");
    }

    resultTextEl.value = result;
    const replaced = replaceCurrentSelection(result);

    resultCardEl.style.display = "block";
    actionBarEl.style.display = "none";

    if (replaced.ok) {
      setStatus("Replaced selected text successfully.", "success");
    } else {
      setStatus(replaced.error || "Could not replace here. Use Copy/Insert.", "error");
    }
  } catch (error) {
    const message = getErrorMessage(error);
    console.error(`${LOG_PREFIX} Inline action failed`, message);
    resultCardEl.style.display = "block";
    actionBarEl.style.display = "none";
    setStatus(message, "error");
  } finally {
    processing = false;
    setActionButtonsEnabled(true);
  }
}

function replaceCurrentSelection(replacementText) {
  if (window.location.hostname.includes("docs.google.com")) {
    return {
      ok: false,
      error: "Google Docs editing is restricted. Use Copy and paste manually."
    };
  }

  const activeElement = document.activeElement;

  if (activeElement instanceof HTMLTextAreaElement || (activeElement instanceof HTMLInputElement && isTextInput(activeElement))) {
    const replaced = replaceInTextInput(activeElement, replacementText);
    return {
      ok: replaced,
      error: replaced ? null : "No active selection in this text field."
    };
  }

  const editableRoot = getActiveEditableRoot(activeElement);
  if (editableRoot) {
    const replaced = replaceInContentEditable(replacementText, editableRoot);
    return {
      ok: replaced,
      error: replaced ? null : "Could not replace inside this editor."
    };
  }

  return {
    ok: false,
    error: "No editable target found. Use Copy and paste manually."
  };
}

function replaceInTextInput(element, replacementText) {
  const start = element.selectionStart;
  const end = element.selectionEnd;
  if (start === null || end === null || start === end) {
    return false;
  }

  const original = element.value;
  element.value = `${original.slice(0, start)}${replacementText}${original.slice(end)}`;
  const caret = start + replacementText.length;
  element.setSelectionRange(caret, caret);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function replaceInContentEditable(replacementText, editableRoot) {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return false;
  }

  if (typeof document.execCommand === "function") {
    const inserted = document.execCommand("insertText", false, replacementText);
    if (inserted) {
      dispatchEditorInputEvents(editableRoot);
      return true;
    }
  }

  const range = selection.getRangeAt(0).cloneRange();
  range.deleteContents();
  const textNode = document.createTextNode(replacementText);
  range.insertNode(textNode);
  const caret = document.createRange();
  caret.setStartAfter(textNode);
  caret.collapse(true);
  selection.removeAllRanges();
  selection.addRange(caret);
  dispatchEditorInputEvents(editableRoot);
  return true;
}

function isTextInput(input) {
  const supported = new Set(["text", "search", "email", "url", "tel", "password"]);
  return supported.has((input.type || "").toLowerCase());
}

function getActiveEditableRoot(activeElement) {
  if (activeElement instanceof HTMLElement && activeElement.isContentEditable) {
    return activeElement;
  }

  const selection = window.getSelection();
  const anchor = selection?.anchorNode;
  if (!anchor) {
    return null;
  }

  if (anchor instanceof HTMLElement) {
    return anchor.closest("[contenteditable='true']");
  }
  if (anchor.parentElement) {
    return anchor.parentElement.closest("[contenteditable='true']");
  }

  return null;
}

function dispatchEditorInputEvents(editableRoot) {
  try {
    editableRoot.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText" }));
    editableRoot.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
  } catch {
    editableRoot.dispatchEvent(new Event("input", { bubbles: true }));
  }
  editableRoot.dispatchEvent(new Event("change", { bubbles: true }));
}

function getLiveSelectedText() {
  const text = window.getSelection()?.toString()?.trim() || "";
  return text || activeSelectionText;
}

function setStatus(message, type = "loading") {
  if (!statusEl) {
    return;
  }

  statusEl.textContent = message;
  if (type === "success") {
    statusEl.style.color = "#86efac";
  } else if (type === "error") {
    statusEl.style.color = "#fca5a5";
  } else {
    statusEl.style.color = "#fbbf24";
  }
}

function setActionButtonsEnabled(enabled, loadingButton = null, loadingLabel = "Working...") {
  const buttons = actionBarEl?.querySelectorAll("button") || [];
  buttons.forEach((button) => {
    button.disabled = !enabled;
    if (enabled) {
      const match = ACTIONS.find((item) => item.key === button.dataset.action);
      button.textContent = match?.label || "Action";
      button.style.opacity = "1";
      return;
    }

    if (loadingButton && button === loadingButton) {
      button.textContent = loadingLabel;
      button.style.opacity = "1";
    } else {
      button.style.opacity = "0.6";
    }
  });
}

function positionRootNearRect(rect) {
  const viewportPadding = 8;
  const top = Math.max(viewportPadding, rect.bottom + 8);
  let left = Math.max(viewportPadding, rect.left);
  const maxLeft = window.innerWidth - 280 - viewportPadding;
  if (left > maxLeft) {
    left = Math.max(viewportPadding, maxLeft);
  }

  rootEl.style.top = `${top}px`;
  rootEl.style.left = `${left}px`;
}

function handleDocumentClick(event) {
  if (!rootEl || rootEl.style.display === "none") {
    return;
  }

  const target = event.target;
  if (target instanceof Node && rootEl.contains(target)) {
    return;
  }

  if (!window.getSelection()?.toString()?.trim()) {
    hideInlineAssistant(true);
  }
}

function scheduleHideIfNoSelection() {
  cancelHideTimer();
  hideTimer = window.setTimeout(() => {
    if (processing) {
      return;
    }

    if (!window.getSelection()?.toString()?.trim()) {
      hideInlineAssistant(false);
    }
  }, 350);
}

function cancelHideTimer() {
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

function hideInlineAssistant(force = false) {
  if (!rootEl) {
    return;
  }

  if (!force && processing) {
    return;
  }

  rootEl.style.display = "none";
  actionBarEl.style.display = "flex";
  resultCardEl.style.display = "none";
  activeSelectionText = "";
}

function getActionBarStyles() {
  return [
    "display:flex",
    "gap:6px",
    "padding:6px",
    "border-radius:12px",
    "border:1px solid rgba(148,163,184,.35)",
    "background:rgba(15,23,42,.96)",
    "box-shadow:0 8px 20px rgba(0,0,0,.35)",
    "backdrop-filter:blur(8px)"
  ].join(";");
}

function getActionButtonStyles(hover) {
  return [
    "appearance:none",
    "border:1px solid rgba(99,102,241,.5)",
    `background:${hover ? "linear-gradient(180deg,#6366f1 0%,#4f46e5 100%)" : "linear-gradient(180deg,#818cf8 0%,#6366f1 100%)"}`,
    "color:#f8fafc",
    "font-size:11px",
    "font-weight:600",
    "line-height:1",
    "padding:8px 10px",
    "border-radius:9px",
    "cursor:pointer",
    "white-space:nowrap"
  ].join(";");
}

function getResultCardStyles() {
  return [
    "display:none",
    "width:min(360px,calc(100vw - 16px))",
    "padding:10px",
    "border-radius:12px",
    "border:1px solid rgba(148,163,184,.35)",
    "background:rgba(15,23,42,.96)",
    "box-shadow:0 8px 20px rgba(0,0,0,.35)",
    "backdrop-filter:blur(8px)"
  ].join(";");
}

function getMiniButtonStyles(variant = "default") {
  const isPrimary = variant === "primary";
  return [
    "appearance:none",
    `border:1px solid ${isPrimary ? "rgba(99,102,241,.65)" : "rgba(148,163,184,.45)"}`,
    `background:${isPrimary ? "linear-gradient(180deg,#818cf8 0%,#6366f1 100%)" : "rgba(30,41,59,.85)"}`,
    "color:#e2e8f0",
    "font-size:11px",
    "font-weight:600",
    "padding:7px 10px",
    "border-radius:8px",
    "cursor:pointer"
  ].join(";");
}

function getErrorMessage(error) {
  if (typeof error === "string") {
    return error;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  if (error && typeof error === "object") {
    const maybeMessage = error.message || error.error;
    if (typeof maybeMessage === "string" && maybeMessage.trim()) {
      return maybeMessage;
    }
    try {
      const asJson = JSON.stringify(error);
      if (asJson && asJson !== "{}") {
        return asJson;
      }
    } catch {
      // ignore JSON errors
    }
  }

  return "Unexpected error.";
}

function debounce(fn, waitMs) {
  let timer = null;
  return (...args) => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = window.setTimeout(() => fn(...args), waitMs);
  };
}

async function sendRuntimeMessage(message) {
  if (!chrome?.runtime?.id) {
    throw new Error("Extension was updated. Refresh this page and try again.");
  }

  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    const messageText = getErrorMessage(error).toLowerCase();
    if (messageText.includes("extension context invalidated")) {
      throw new Error("Extension updated in background. Refresh this page and retry.");
    }
    throw error instanceof Error ? error : new Error(getErrorMessage(error));
  }
}

function initializeFloatingAssistantModal() {
  if (floatingLauncherEl || !document.body) {
    return;
  }

  floatingLauncherEl = document.createElement("button");
  floatingLauncherEl.type = "button";
  floatingLauncherEl.textContent = "AI";
  floatingLauncherEl.setAttribute("aria-label", "Open AI Writing Assistant");
  floatingLauncherEl.style.cssText = [
    "position:fixed",
    "right:16px",
    "bottom:18px",
    "z-index:2147483646",
    "width:42px",
    "height:42px",
    "border:none",
    "border-radius:999px",
    "background:linear-gradient(180deg,#818cf8 0%,#6366f1 100%)",
    "color:#fff",
    "font-size:12px",
    "font-weight:700",
    "cursor:pointer",
    "box-shadow:0 10px 24px rgba(0,0,0,.35)"
  ].join(";");
  floatingLauncherEl.addEventListener("click", toggleAssistantModal);

  assistantModalEl = document.createElement("div");
  assistantModalEl.style.cssText = [
    "display:none",
    "position:fixed",
    "inset:0",
    "z-index:2147483647",
    "background:rgba(2,6,23,.45)",
    "backdrop-filter:blur(2px)"
  ].join(";");
  assistantModalEl.addEventListener("click", (event) => {
    if (event.target === assistantModalEl) {
      closeAssistantModal();
    }
  });

  const card = document.createElement("div");
  card.style.cssText = [
    "position:absolute",
    "right:16px",
    "bottom:70px",
    "width:min(380px,calc(100vw - 20px))",
    "max-height:min(78vh,700px)",
    "overflow:auto",
    "border:1px solid rgba(148,163,184,.35)",
    "border-radius:14px",
    "background:rgba(15,23,42,.97)",
    "box-shadow:0 16px 36px rgba(0,0,0,.45)",
    "padding:12px"
  ].join(";");

  const header = document.createElement("div");
  header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;";

  const title = document.createElement("strong");
  title.textContent = "AI Writing Assistant";
  title.style.cssText = "color:#f8fafc;font-size:14px;";
  header.appendChild(title);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "Close";
  closeBtn.style.cssText = getMiniButtonStyles();
  closeBtn.addEventListener("click", closeAssistantModal);
  header.appendChild(closeBtn);

  const inputLabel = document.createElement("div");
  inputLabel.textContent = "Input text";
  inputLabel.style.cssText = "font-size:12px;color:#cbd5e1;margin-bottom:6px;";

  assistantModalInputEl = document.createElement("textarea");
  assistantModalInputEl.style.cssText =
    "width:100%;min-height:92px;resize:vertical;border:1px solid rgba(148,163,184,.35);border-radius:10px;background:rgba(2,6,23,.5);color:#e2e8f0;padding:10px;font-size:12px;line-height:1.4;outline:none;";
  assistantModalInputEl.placeholder = "Select text on page or type here...";

  const actionRow = document.createElement("div");
  actionRow.style.cssText = "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:10px;";

  ACTIONS.forEach((action) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = action.label;
    btn.dataset.action = action.key;
    btn.style.cssText = getActionButtonStyles(false);
    btn.addEventListener("mouseenter", () => {
      if (!btn.disabled) {
        btn.style.cssText = getActionButtonStyles(true);
      }
    });
    btn.addEventListener("mouseleave", () => {
      if (!btn.disabled) {
        btn.style.cssText = getActionButtonStyles(false);
      }
    });
    btn.addEventListener("click", () => handleModalAction(action.key));
    assistantModalActionButtons.push(btn);
    actionRow.appendChild(btn);
  });

  assistantModalStatusEl = document.createElement("div");
  assistantModalStatusEl.style.cssText = "font-size:12px;color:#94a3b8;margin:10px 0 6px;min-height:16px;";

  const outputLabel = document.createElement("div");
  outputLabel.textContent = "Result";
  outputLabel.style.cssText = "font-size:12px;color:#cbd5e1;margin-bottom:6px;";

  assistantModalOutputEl = document.createElement("textarea");
  assistantModalOutputEl.readOnly = true;
  assistantModalOutputEl.style.cssText =
    "width:100%;min-height:110px;resize:vertical;border:1px solid rgba(148,163,184,.35);border-radius:10px;background:rgba(2,6,23,.5);color:#e2e8f0;padding:10px;font-size:12px;line-height:1.4;outline:none;";
  assistantModalOutputEl.placeholder = "AI result will appear here...";

  const footerActions = document.createElement("div");
  footerActions.style.cssText = "display:flex;justify-content:flex-end;gap:8px;margin-top:10px;";

  assistantModalCopyBtn = document.createElement("button");
  assistantModalCopyBtn.type = "button";
  assistantModalCopyBtn.textContent = "Copy";
  assistantModalCopyBtn.style.cssText = getMiniButtonStyles();
  assistantModalCopyBtn.addEventListener("click", copyModalOutput);

  assistantModalApplyBtn = document.createElement("button");
  assistantModalApplyBtn.type = "button";
  assistantModalApplyBtn.textContent = "Insert";
  assistantModalApplyBtn.style.cssText = getMiniButtonStyles("primary");
  assistantModalApplyBtn.addEventListener("click", applyModalOutput);

  footerActions.appendChild(assistantModalCopyBtn);
  footerActions.appendChild(assistantModalApplyBtn);

  card.appendChild(header);
  card.appendChild(inputLabel);
  card.appendChild(assistantModalInputEl);
  card.appendChild(actionRow);
  card.appendChild(assistantModalStatusEl);
  card.appendChild(outputLabel);
  card.appendChild(assistantModalOutputEl);
  card.appendChild(footerActions);
  assistantModalEl.appendChild(card);

  document.body.appendChild(floatingLauncherEl);
  document.body.appendChild(assistantModalEl);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && assistantModalOpen) {
      closeAssistantModal();
    }
  });

  console.debug(`${LOG_PREFIX} Floating modal assistant initialized.`);
}

function toggleAssistantModal() {
  if (!assistantModalEl) {
    return;
  }
  if (assistantModalOpen) {
    closeAssistantModal();
    return;
  }
  openAssistantModal();
}

function openAssistantModal() {
  if (!assistantModalEl || !assistantModalInputEl || !assistantModalOutputEl) {
    return;
  }

  const preferredInput = getPreferredInputText();
  assistantModalInputEl.value = preferredInput;
  assistantModalOutputEl.value = "";
  setModalStatus("Ready.", "info");
  assistantModalEl.style.display = "block";
  assistantModalOpen = true;
  assistantModalInputEl.focus();
}

function closeAssistantModal() {
  if (!assistantModalEl) {
    return;
  }
  assistantModalEl.style.display = "none";
  assistantModalOpen = false;
}

async function handleModalAction(action) {
  if (processing || !assistantModalInputEl || !assistantModalOutputEl) {
    return;
  }

  const text = assistantModalInputEl.value.trim();
  if (!text) {
    setModalStatus("Please provide text first.", "error");
    return;
  }

  processing = true;
  setModalButtonsEnabled(false, action);
  setModalStatus("Processing with AI...", "loading");
  assistantModalOutputEl.value = "";

  try {
    const response = await sendRuntimeMessage({
      type: "AI_WRITING_PROCESS_TEXT",
      payload: { action, text }
    });

    if (!response?.ok) {
      throw new Error(response?.error || "Request failed.");
    }

    const result = String(response.result || "").trim();
    if (!result) {
      throw new Error("Empty AI result.");
    }

    assistantModalOutputEl.value = result;
    const replaced = replaceCurrentSelection(result);

    if (replaced.ok) {
      setModalStatus("Result generated and inserted.", "success");
    } else {
      setModalStatus(`${replaced.error || "Could not insert automatically."} Use Copy/Insert.`, "error");
    }
  } catch (error) {
    setModalStatus(getErrorMessage(error), "error");
  } finally {
    processing = false;
    setModalButtonsEnabled(true);
  }
}

function setModalButtonsEnabled(enabled, loadingAction = null) {
  assistantModalActionButtons.forEach((button) => {
    button.disabled = !enabled;
    if (!enabled && loadingAction && button.dataset.action === loadingAction) {
      button.textContent = "Working...";
    } else {
      const action = ACTIONS.find((item) => item.key === button.dataset.action);
      button.textContent = action?.label || "Action";
    }
    button.style.opacity = enabled ? "1" : "0.65";
  });

  if (assistantModalApplyBtn) {
    assistantModalApplyBtn.disabled = !enabled;
  }
  if (assistantModalCopyBtn) {
    assistantModalCopyBtn.disabled = !enabled;
  }
}

function setModalStatus(message, type = "info") {
  if (!assistantModalStatusEl) {
    return;
  }

  assistantModalStatusEl.textContent = message;
  if (type === "success") {
    assistantModalStatusEl.style.color = "#86efac";
  } else if (type === "error") {
    assistantModalStatusEl.style.color = "#fca5a5";
  } else if (type === "loading") {
    assistantModalStatusEl.style.color = "#fbbf24";
  } else {
    assistantModalStatusEl.style.color = "#94a3b8";
  }
}

async function copyModalOutput() {
  if (!assistantModalOutputEl) {
    return;
  }
  const text = assistantModalOutputEl.value.trim();
  if (!text) {
    setModalStatus("Nothing to copy.", "error");
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    setModalStatus("Copied to clipboard.", "success");
  } catch {
    setModalStatus("Clipboard access blocked.", "error");
  }
}

function applyModalOutput() {
  if (!assistantModalOutputEl) {
    return;
  }
  const text = assistantModalOutputEl.value.trim();
  if (!text) {
    setModalStatus("Nothing to insert.", "error");
    return;
  }

  const result = replaceCurrentSelection(text);
  if (result.ok) {
    setModalStatus("Inserted into editor.", "success");
  } else {
    setModalStatus(result.error || "Could not insert automatically.", "error");
  }
}

function getPreferredInputText() {
  const selected = window.getSelection()?.toString()?.trim();
  if (selected) {
    return selected;
  }

  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLTextAreaElement || (activeElement instanceof HTMLInputElement && isTextInput(activeElement))) {
    const start = activeElement.selectionStart ?? 0;
    const end = activeElement.selectionEnd ?? 0;
    if (end > start) {
      return activeElement.value.slice(start, end).trim();
    }
    return activeElement.value.trim().slice(0, 1500);
  }

  return "";
}
