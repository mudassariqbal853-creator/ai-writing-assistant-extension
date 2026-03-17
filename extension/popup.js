const sourceTextEl = document.getElementById("sourceText");
const resultTextEl = document.getElementById("resultText");
const statusEl = document.getElementById("status");
const copyBtn = document.getElementById("copyBtn");
const apiKeyInput = document.getElementById("apiKeyInput");
const saveKeyBtn = document.getElementById("saveKeyBtn");
const clearKeyBtn = document.getElementById("clearKeyBtn");
const toastEl = document.getElementById("toast");
const densityToggleBtn = document.getElementById("densityToggle");
const shortcutHintEl = document.getElementById("shortcutHint");
const popupEl = document.querySelector(".popup");
const planNameEl = document.getElementById("planName");
const usageBadgeEl = document.getElementById("usageBadge");
const upgradeBtn = document.getElementById("upgradeBtn");
const refreshUsageBtn = document.getElementById("refreshUsageBtn");
const proCodeInput = document.getElementById("proCodeInput");
const activateProBtn = document.getElementById("activateProBtn");
const actionButtons = Array.from(document.querySelectorAll("[data-action]"));
const actionByType = Object.fromEntries(
  actionButtons.map((button) => [button.getAttribute("data-action"), button])
);
const LOG_PREFIX = "[AI Writing Assistant][Popup]";

let toastTimer = null;
let activeAction = "rewrite";
let currentDensity = "expanded";
let isProcessing = false;
let billingConfig = {
  hasStripeLink: false,
  stripeLink: "",
  freeDailyLimit: 10,
  hasProActivation: false
};

init().catch((error) => {
  console.error(`${LOG_PREFIX} Init failed`, error);
  setStatus(getErrorMessage(error), "error");
});

actionButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const action = button.getAttribute("data-action");
    setActiveAction(action);
    performAction(action);
  });
});

document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    performAction(activeAction);
  }
});

copyBtn.addEventListener("click", async () => {
  const text = resultTextEl.value.trim();
  if (!text) {
    setStatus("No result to copy yet.", "error");
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    setStatus("Result copied to clipboard.", "success");
    showToast("Copied to clipboard", "success");
  } catch {
    setStatus("Clipboard permission denied. Copy manually.", "error");
    showToast("Clipboard permission denied", "error");
  }
});

saveKeyBtn.addEventListener("click", async () => {
  const key = apiKeyInput.value.trim();
  if (!key) {
    setStatus("Enter an API key first.", "error");
    return;
  }

  await chrome.storage.local.set({ openaiApiKey: key });
  apiKeyInput.value = "";
  setStatus("API key saved securely in extension storage.", "success");
  showToast("API key saved", "success");
});

clearKeyBtn.addEventListener("click", async () => {
  await chrome.storage.local.remove(["openaiApiKey"]);
  setStatus("Saved API key removed.", "success");
  showToast("API key removed", "success");
});

densityToggleBtn.addEventListener("click", async () => {
  currentDensity = currentDensity === "compact" ? "expanded" : "compact";
  applyDensity(currentDensity);
  await chrome.storage.local.set({ uiDensity: currentDensity });
  showToast(`${capitalize(currentDensity)} layout enabled`, "success");
});

upgradeBtn.addEventListener("click", async () => {
  if (!billingConfig.hasStripeLink || !billingConfig.stripeLink) {
    showToast("Stripe payment link is not configured", "error");
    return;
  }

  console.debug(`${LOG_PREFIX} Opening Stripe link`);
  window.open(billingConfig.stripeLink, "_blank", "noopener,noreferrer");
});

refreshUsageBtn.addEventListener("click", async () => {
  try {
    await refreshUsageState();
    showToast("Usage refreshed", "success");
  } catch (error) {
    showToast(getErrorMessage(error), "error");
  }
});

activateProBtn.addEventListener("click", async () => {
  try {
    const code = proCodeInput.value.trim();
    if (!code) {
      showToast("Enter your Pro access code", "error");
      return;
    }

    const response = await chrome.runtime.sendMessage({
      type: "AI_WRITING_ACTIVATE_PRO",
      payload: { code }
    });

    if (!response?.ok) {
      showToast(response?.error || "Unable to activate Pro", "error");
      return;
    }

    proCodeInput.value = "";
    updateUsageUI(response.usage);
    showToast("Pro activated successfully", "success");
  } catch (error) {
    showToast(getErrorMessage(error), "error");
  }
});

async function init() {
  console.debug(`${LOG_PREFIX} Initializing popup`);
  const selectionText = await getSelectionFromActiveTab();
  const { lastSelection, lastResult, lastError, lastAction, uiDensity } = await chrome.storage.local.get([
    "lastSelection",
    "lastResult",
    "lastError",
    "lastAction",
    "uiDensity"
  ]);

  if (selectionText) {
    sourceTextEl.value = selectionText;
  } else if (lastSelection) {
    sourceTextEl.value = lastSelection;
  }
  if (lastResult) {
    resultTextEl.value = lastResult;
  }
  if (lastError) {
    setStatus(lastError, "error");
  }

  setActiveAction(lastAction || "rewrite", false);
  currentDensity = uiDensity === "compact" ? "compact" : "expanded";
  applyDensity(currentDensity);
  await loadBillingConfig();
  await refreshUsageState();
}

async function getSelectionFromActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    return "";
  }

  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.getSelection()?.toString()?.trim() || ""
    });
    return result || "";
  } catch (error) {
    console.debug(`${LOG_PREFIX} Could not read active tab selection`, error);
    return "";
  }
}

function setStatus(message, type = "info") {
  statusEl.textContent = message;
  statusEl.dataset.type = type;
}

function toggleLoading(loading, activeButton = null) {
  for (const button of actionButtons) {
    button.disabled = loading;
    button.classList.remove("btn--loading");
  }
  if (copyBtn) {
    copyBtn.disabled = loading;
  }

  if (loading && activeButton) {
    activeButton.classList.add("btn--loading");
    const label = activeButton.querySelector(".btn__label");
    if (label) {
      label.textContent = "Working...";
    }
    return;
  }

  const defaults = {
    rewriteBtn: "Rewrite",
    summarizeBtn: "Summarize",
    improveBtn: "Improve"
  };

  Object.entries(defaults).forEach(([id, text]) => {
    const button = document.getElementById(id);
    const label = button?.querySelector(".btn__label");
    if (label) {
      label.textContent = text;
    }
  });
}

async function performAction(action) {
  if (isProcessing) {
    return;
  }

  const text = sourceTextEl.value.trim();

  if (!text) {
    setStatus("Select text on the page or paste text first.", "error");
    showToast("Please add text first", "error");
    return;
  }

  const activeButton = actionByType[action];
  toggleLoading(true, activeButton);
  setStatus("Processing...", "loading");
  isProcessing = true;
  console.debug(`${LOG_PREFIX} Action started`, { action, textLength: text.length });

  try {
    const response = await chrome.runtime.sendMessage({
      type: "AI_WRITING_PROCESS_TEXT",
      payload: { action, text }
    });

    if (!response?.ok) {
      throw new Error(response?.error || "Request failed.");
    }

    resultTextEl.value = response.result;
    if (response.usage) {
      updateUsageUI(response.usage);
    } else {
      await refreshUsageState();
    }
    setStatus("Done.", "success");
    showToast(`${capitalize(action)} complete`, "success");
    console.debug(`${LOG_PREFIX} Action completed`, { action });
  } catch (error) {
    const errorMessage = getErrorMessage(error);
    console.error(`${LOG_PREFIX} Action failed`, { action, error: errorMessage });
    setStatus(errorMessage, "error");
    showToast(errorMessage, "error");
    try {
      await refreshUsageState();
    } catch (refreshError) {
      console.error(`${LOG_PREFIX} Usage refresh after failure failed`, refreshError);
    }
  } finally {
    toggleLoading(false);
    isProcessing = false;
  }
}

function setActiveAction(action, persist = true) {
  if (!actionByType[action]) {
    action = "rewrite";
  }

  activeAction = action;

  for (const button of actionButtons) {
    button.classList.toggle("btn--active", button.getAttribute("data-action") === action);
  }

  if (shortcutHintEl) {
    shortcutHintEl.textContent = `Ctrl+Enter runs ${capitalize(action)}`;
  }

  if (persist) {
    chrome.storage.local.set({ lastAction: action });
  }
}

function applyDensity(density) {
  if (!popupEl) {
    return;
  }

  popupEl.classList.toggle("popup--compact", density === "compact");
  if (densityToggleBtn) {
    densityToggleBtn.title = density === "compact" ? "Switch to expanded mode" : "Switch to compact mode";
  }
}

async function loadBillingConfig() {
  const response = await chrome.runtime.sendMessage({ type: "AI_WRITING_GET_BILLING_CONFIG" });
  if (!response?.ok) {
    console.warn(`${LOG_PREFIX} Billing config unavailable`);
    return;
  }

  billingConfig = {
    ...billingConfig,
    ...response.billing
  };

  if (!billingConfig.hasProActivation) {
    activateProBtn.disabled = true;
    proCodeInput.disabled = true;
    proCodeInput.placeholder = "Pro activation not configured";
  }
}

async function refreshUsageState() {
  const response = await chrome.runtime.sendMessage({ type: "AI_WRITING_GET_USAGE" });
  if (!response?.ok) {
    setStatus(response?.error || "Could not read usage state.", "error");
    throw new Error(response?.error || "Could not read usage state.");
  }
  updateUsageUI(response.usage);
}

function updateUsageUI(usage) {
  if (!usage || !planNameEl || !usageBadgeEl) {
    return;
  }

  if (usage.isPro) {
    planNameEl.textContent = "Pro";
    usageBadgeEl.textContent = "Unlimited";
    usageBadgeEl.dataset.plan = "pro";
    usageBadgeEl.dataset.limit = "false";
    return;
  }

  const remaining = Number(usage.remaining ?? 0);
  const used = Number(usage.used ?? 0);
  const limit = Number(usage.limit ?? billingConfig.freeDailyLimit ?? 10);

  planNameEl.textContent = "Free";
  usageBadgeEl.textContent = `${remaining} left today`;
  usageBadgeEl.dataset.plan = "free";
  usageBadgeEl.dataset.limit = remaining <= 0 ? "true" : "false";

  if (remaining <= 0) {
    setStatus(`Free limit reached (${used}/${limit}). Upgrade to Pro for unlimited usage.`, "error");
  }
}

function showToast(message, type = "success") {
  if (!toastEl || !message) {
    return;
  }

  toastEl.textContent = message;
  toastEl.dataset.type = type;
  toastEl.dataset.show = "true";

  if (toastTimer) {
    clearTimeout(toastTimer);
  }

  toastTimer = setTimeout(() => {
    toastEl.dataset.show = "false";
  }, 1800);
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

function capitalize(value) {
  if (!value) {
    return "";
  }
  return value.charAt(0).toUpperCase() + value.slice(1);
}
