// background.js (service worker, MV3)
// Handles Groq API requests so the content script never needs direct network/CORS handling.

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
// Groq model availability changes over time. Keep a small fallback list so the
// extension continues working if a model is deprecated/decommissioned.
const MODEL_FALLBACKS = [
  "llama-3.1-70b-versatile",
  "llama-3.1-8b-instant",
  "mixtral-8x7b-32768",
  "gemma2-9b-it"
];
const DEFAULT_MODEL = MODEL_FALLBACKS[0];

function withTimeout(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return {
    signal: controller.signal,
    cancel: () => clearTimeout(timer)
  };
}

async function readResponseBody(res) {
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  try {
    if (contentType.includes("application/json")) {
      return { kind: "json", body: await res.json() };
    }
  } catch (_) {
    // ignore
  }
  try {
    return { kind: "text", body: await res.text() };
  } catch (_) {
    return { kind: "text", body: "" };
  }
}

function extractGroqErrorMessage(payload) {
  if (!payload) return "";
  if (typeof payload === "string") return payload;
  // OpenAI-style errors: { error: { message, type, code } }
  const msg = payload?.error?.message;
  if (typeof msg === "string") return msg;
  try {
    return JSON.stringify(payload);
  } catch (_) {
    return "";
  }
}

/**
 * Best-effort extraction of 3 suggestions from model output.
 * We ask for JSON, but still defensively parse bullets/numbered lists.
 */
function extractSuggestions(text) {
  if (!text) return [];

  // 1) Try JSON array first
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      return parsed
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter(Boolean)
        .slice(0, 3);
    }
  } catch (_) {
    // ignore
  }

  // 2) Try to locate a JSON array inside the text
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start !== -1 && end !== -1 && end > start) {
    const maybeJson = text.slice(start, end + 1);
    try {
      const parsed = JSON.parse(maybeJson);
      if (Array.isArray(parsed)) {
        return parsed
          .map((s) => (typeof s === "string" ? s.trim() : ""))
          .filter(Boolean)
          .slice(0, 3);
      }
    } catch (_) {
      // ignore
    }
  }

  // 3) Fallback: split lines, remove numbering/bullets
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^(-|\*|\d+\.|\d+\)|•)\s+/, "").trim())
    .filter(Boolean);

  // If model returned a single paragraph with "1) ... 2) ... 3) ..."
  if (lines.length < 3) {
    const parts = text
      .split(/\s*(?:\n|\r\n|\t|\s)*(?:1\)|1\.|2\)|2\.|3\)|3\.)\s*/g)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 3) return parts.slice(-3).slice(0, 3);
  }

  return lines.slice(0, 3);
}

function isModelError(status, errorText) {
  if (status !== 400 && status !== 404) return false;
  const t = (errorText || "").toLowerCase();
  return (
    t.includes("model") &&
    (t.includes("decommission") ||
      t.includes("no longer supported") ||
      t.includes("not supported") ||
      t.includes("invalid model") ||
      t.includes("does not exist"))
  );
}

async function callGroq({ apiKey, prompt, model }) {
  if (!apiKey) {
    throw new Error(
      "Missing Groq API key. Open the extension popup and set your Groq API key."
    );
  }
  if (!prompt) {
    throw new Error("Missing prompt.");
  }

  const requestedModel = model || DEFAULT_MODEL;
  const modelsToTry = [requestedModel, ...MODEL_FALLBACKS.filter((m) => m !== requestedModel)];

  let lastErr = null;

  for (const candidateModel of modelsToTry) {
    const body = {
      model: candidateModel,
      temperature: 0.7,
      messages: [{ role: "user", content: prompt }]
    };

    const timeout = withTimeout(25000);
    let res;
    try {
      res = await fetch(GROQ_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(body),
        signal: timeout.signal
      });
    } catch (e) {
      timeout.cancel();
      const msg = e?.name === "AbortError" ? "Request timed out." : (e?.message || String(e));
      throw new Error(`Groq request failed: ${msg}`);
    }
    timeout.cancel();

    if (!res.ok) {
      const payload = await readResponseBody(res);
      const details = extractGroqErrorMessage(payload.body) || res.statusText;
      lastErr = new Error(`Groq API error (${res.status}) using model ${candidateModel}: ${details}`);

      // If this looks like a model deprecation/invalid model, try the next one.
      if (isModelError(res.status, details)) {
        continue;
      }

      throw lastErr;
    }

    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content || "";
    const suggestions = extractSuggestions(text);

    if (!suggestions.length) {
      lastErr = new Error("No suggestions returned by the model.");
      continue;
    }

    return { raw: text, suggestions, modelUsed: candidateModel };
  }

  throw lastErr || new Error("Groq request failed.");
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      if (message?.type !== "GROQ_REQUEST") return;

      const result = await callGroq({
        apiKey: message.apiKey,
        prompt: message.prompt,
        model: message.model
      });

      sendResponse({ ok: true, result });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();

  // Keep the message channel open for async response
  return true;
});
