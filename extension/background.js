const OPENAI_MODEL = "gpt-4o-mini";
const BUILD_TIME_API_KEY = (globalThis?.process?.env?.OPENAI_API_KEY || "__OPENAI_API_KEY__").trim();
const STRIPE_PAYMENT_LINK = (globalThis?.process?.env?.STRIPE_PAYMENT_LINK || "__STRIPE_PAYMENT_LINK__").trim();
const PRO_ACCESS_CODE_HASH = (globalThis?.process?.env?.PRO_ACCESS_CODE_HASH || "__PRO_ACCESS_CODE_HASH__").trim();
const FREE_DAILY_LIMIT = 10;
const CONTEXT_MENU_ID = "rewrite-with-ai";
const OPENAI_TIMEOUT_MS = 25000;
const LOG_PREFIX = "[AI Writing Assistant][Background]";
const SUPPORTED_MESSAGE_TYPES = new Set([
  "AI_WRITING_PROCESS_TEXT",
  "AI_WRITING_GET_USAGE",
  "AI_WRITING_GET_BILLING_CONFIG",
  "AI_WRITING_ACTIVATE_PRO"
]);

const TASK_PROMPTS = {
  rewrite: "Rewrite the text to make it clearer and more polished while preserving the meaning and tone.",
  summarize: "Summarize the text in concise, easy-to-read bullet points.",
  improve: "Improve grammar, spelling, punctuation, and clarity while preserving the original intent."
};

chrome.runtime.onInstalled.addListener(() => {
  console.log(`${LOG_PREFIX} Extension installed/updated. Rebuilding context menu.`);
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: "Rewrite with AI",
      contexts: ["selection"]
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !info.selectionText || !tab?.id) {
    return;
  }

  console.log(`${LOG_PREFIX} Context menu rewrite started`, { tabId: tab.id, textLength: info.selectionText.length });
  try {
    await assertUsageAvailable();
    const result = await processTextWithOpenAI("rewrite", info.selectionText);
    const usage = await consumeUsage();

    await chrome.storage.local.set({
      lastSelection: info.selectionText,
      lastResult: result,
      lastAction: "rewrite",
      lastError: null,
      lastUsage: usage,
      lastUpdatedAt: Date.now()
    });

    try {
      const replaceResult = await chrome.tabs.sendMessage(tab.id, {
        type: "AI_WRITING_REPLACE_SELECTION",
        payload: { text: result }
      });

      if (!replaceResult?.ok) {
        const reason = replaceResult?.error || "Selection replacement is not supported on this page.";
        console.warn(`${LOG_PREFIX} Replace selection skipped`, { tabId: tab.id, reason });
        await chrome.storage.local.set({
          lastError: `${reason} Result is available in the popup for manual copy.`,
          lastUpdatedAt: Date.now()
        });
      }
    } catch (messageError) {
      console.warn(`${LOG_PREFIX} Could not message content script`, messageError);
      await chrome.storage.local.set({
        lastError: "Could not inject replacement into this page. Result is available in the popup.",
        lastUpdatedAt: Date.now()
      });
    }
  } catch (error) {
    console.error(`${LOG_PREFIX} Context-menu rewrite failed`, error);
    await chrome.storage.local.set({
      lastError: getErrorMessage(error),
      lastUpdatedAt: Date.now()
    });
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message?.type) {
    return false;
  }

  if (!SUPPORTED_MESSAGE_TYPES.has(message.type)) {
    return false;
  }

  (async () => {
    console.log(`${LOG_PREFIX} Runtime message`, { type: message.type });
    switch (message?.type) {
      case "AI_WRITING_PROCESS_TEXT": {
        const { action, text } = message.payload || {};
        await assertUsageAvailable();
        const result = await processTextWithOpenAI(action, text);
        const usage = await consumeUsage();

        await chrome.storage.local.set({
          lastSelection: text,
          lastResult: result,
          lastAction: action,
          lastError: null,
          lastUsage: usage,
          lastUpdatedAt: Date.now()
        });
        sendResponse({ ok: true, result, usage });
        return;
      }

      case "AI_WRITING_GET_USAGE": {
        const usage = await getUsageState();
        sendResponse({ ok: true, usage });
        return;
      }

      case "AI_WRITING_GET_BILLING_CONFIG": {
        sendResponse({
          ok: true,
          billing: {
            hasStripeLink: hasConfiguredStripeLink(),
            stripeLink: hasConfiguredStripeLink() ? STRIPE_PAYMENT_LINK : "",
            freeDailyLimit: FREE_DAILY_LIMIT,
            hasProActivation: hasConfiguredProCodeHash()
          }
        });
        return;
      }

      case "AI_WRITING_ACTIVATE_PRO": {
        const code = String(message?.payload?.code || "").trim();
        if (!code) {
          throw new Error("Enter your Pro access code.");
        }
        if (!hasConfiguredProCodeHash()) {
          throw new Error("Pro activation is not configured in this build.");
        }

        const hash = await sha256(code);
        if (hash !== PRO_ACCESS_CODE_HASH) {
          throw new Error("Invalid Pro access code.");
        }

        await chrome.storage.local.set({
          isPro: true,
          proActivatedAt: Date.now()
        });
        const usage = await getUsageState();
        sendResponse({ ok: true, usage });
        return;
      }
    }
  })().catch(async (error) => {
    const errorMessage = getErrorMessage(error);
    console.error(`${LOG_PREFIX} Message handling error`, { type: message.type, error: errorMessage });
    await chrome.storage.local.set({
      lastError: errorMessage,
      lastUpdatedAt: Date.now()
    });
    sendResponse({ ok: false, error: errorMessage });
  });

  return true;
});

async function processTextWithOpenAI(action, text) {
  if (!text || !String(text).trim()) {
    throw new Error("Please select or enter text first.");
  }

  if (!TASK_PROMPTS[action]) {
    throw new Error("Unsupported action requested.");
  }

  const apiKey = await getApiKey();
  const userText = String(text).trim();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OPENAI_TIMEOUT_MS);

  let response;
  try {
    response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: "You are an expert writing assistant. Return only the transformed text without commentary."
              }
            ]
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: `${TASK_PROMPTS[action]}\n\nText:\n${userText}`
              }
            ]
          }
        ],
        temperature: 0.4,
        max_output_tokens: 800
      }),
      signal: controller.signal
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("The request timed out. Please try again.");
    }
    throw new Error("Network error while contacting OpenAI.");
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const errorBody = await safeReadJson(response);
    const apiMessage = errorBody?.error?.message || `OpenAI request failed (${response.status}).`;
    throw new Error(apiMessage);
  }

  const data = await response.json();
  const outputText = extractOutputText(data);

  if (!outputText) {
    throw new Error("OpenAI returned an empty result.");
  }

  return outputText.trim();
}

async function getApiKey() {
  const { openaiApiKey } = await chrome.storage.local.get(["openaiApiKey"]);
  const key = (openaiApiKey || BUILD_TIME_API_KEY).trim();

  if (!key || key === "__OPENAI_API_KEY__") {
    throw new Error("OpenAI API key not configured. Add OPENAI_API_KEY at build time or save a key in the popup settings.");
  }

  return key;
}

async function assertUsageAvailable() {
  const state = await getUsageState();
  if (state.isPro) {
    return;
  }
  if (state.used >= FREE_DAILY_LIMIT) {
    throw new Error("Daily free limit reached. Upgrade to Pro for unlimited requests.");
  }
}

async function consumeUsage() {
  const state = await getUsageState();
  if (state.isPro) {
    return state;
  }

  if (state.used >= FREE_DAILY_LIMIT) {
    throw new Error("Daily free limit reached. Upgrade to Pro for unlimited requests.");
  }

  const nextUsed = state.used + 1;
  const usageCounter = {
    date: state.date,
    count: nextUsed
  };
  await chrome.storage.local.set({ usageCounter });

  return {
    ...state,
    used: nextUsed,
    remaining: Math.max(0, FREE_DAILY_LIMIT - nextUsed)
  };
}

async function getUsageState() {
  const today = getTodayKey();
  const { usageCounter, isPro } = await chrome.storage.local.get(["usageCounter", "isPro"]);
  const isPaid = Boolean(isPro);

  if (isPaid) {
    return {
      isPro: true,
      limit: null,
      used: 0,
      remaining: null,
      date: today
    };
  }

  const currentDate = usageCounter?.date === today ? usageCounter.date : today;
  const usedCount = usageCounter?.date === today ? Number(usageCounter?.count || 0) : 0;

  if (usageCounter?.date !== today) {
    await chrome.storage.local.set({
      usageCounter: {
        date: today,
        count: 0
      }
    });
  }

  return {
    isPro: false,
    limit: FREE_DAILY_LIMIT,
    used: usedCount,
    remaining: Math.max(0, FREE_DAILY_LIMIT - usedCount),
    date: currentDate
  };
}

function getTodayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function hasConfiguredStripeLink() {
  return Boolean(STRIPE_PAYMENT_LINK) && STRIPE_PAYMENT_LINK !== "__STRIPE_PAYMENT_LINK__";
}

function hasConfiguredProCodeHash() {
  return Boolean(PRO_ACCESS_CODE_HASH) && PRO_ACCESS_CODE_HASH !== "__PRO_ACCESS_CODE_HASH__";
}

async function sha256(value) {
  const input = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", input);
  const bytes = Array.from(new Uint8Array(digest));
  return bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function extractOutputText(data) {
  if (typeof data?.output_text === "string" && data.output_text.trim()) {
    return data.output_text;
  }

  if (Array.isArray(data?.output)) {
    const chunks = [];
    for (const item of data.output) {
      if (!Array.isArray(item?.content)) {
        continue;
      }

      for (const part of item.content) {
        if (part?.type === "output_text" && typeof part.text === "string") {
          chunks.push(part.text);
        }
      }
    }
    return chunks.join("\n").trim();
  }

  return "";
}

async function safeReadJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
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

  return "Something went wrong while processing your request.";
}
