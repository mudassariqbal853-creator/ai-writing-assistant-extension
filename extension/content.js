const LOG_PREFIX = "[AI Writing Assistant][Content]";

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

function replaceCurrentSelection(replacementText) {
  if (window.location.hostname.includes("docs.google.com")) {
    return {
      ok: false,
      error: "Direct replacement is limited on Google Docs. Copy the result from the popup."
    };
  }

  const activeElement = document.activeElement;

  if (activeElement instanceof HTMLTextAreaElement || (activeElement instanceof HTMLInputElement && isTextInput(activeElement))) {
    const replaced = replaceInTextInput(activeElement, replacementText);
    return {
      ok: replaced,
      error: replaced ? null : "No active selection in the current text field."
    };
  }

  const editableRoot = getActiveEditableRoot(activeElement);
  if (editableRoot) {
    const replaced = replaceInContentEditable(replacementText, editableRoot);
    return {
      ok: replaced,
      error: replaced ? null : "Could not replace selection in this rich-text editor."
    };
  }

  return {
    ok: false,
    error: "No editable selection found on this page."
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
  const supported = new Set([
    "text",
    "search",
    "email",
    "url",
    "tel",
    "password"
  ]);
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
