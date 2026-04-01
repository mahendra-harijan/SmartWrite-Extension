// content.js
// Universal input detection + floating button + inline AI panel.
// Works with: <textarea>, <input type=text/search/etc>, and [contenteditable].

const STORAGE_KEYS = {
  enabled: "uaa_enabled",
  apiKey: "uaa_groq_api_key"
};

const UI_IDS = {
  button: "uaa-ai-button",
  panel: "uaa-ai-panel"
};

let enabled = true;
let apiKey = "";

let activeTarget = null; // focused editable element
let lastAction = null; // { mode, lang, lengthMode }
let lastKnownRect = null;
let selectionSnapshot = null; // latest selection info for activeTarget
let lastRequestSnapshot = null; // selection info captured when an action is run
let focusMonitorTimer = null;
let lastSuggestions = []; // last suggestions displayed in the panel

function safe(fn, label) {
  return (...args) => {
    try {
      return fn(...args);
    } catch (e) {
      console.warn("UAA error" + (label ? ` (${label})` : ""), e);
    }
  };
}

function $(selector) {
  try {
    return document.querySelector(selector);
  } catch (_) {
    return null;
  }
}

function isEditableElement(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName?.toLowerCase();

  if (tag === "textarea") return true;

  if (tag === "input") {
    const type = (el.getAttribute("type") || "text").toLowerCase();
    // Accept common text-like input types.
    return [
      "text",
      "search",
      "email",
      "url",
      "tel",
      "password",
      "number"
    ].includes(type);
  }

  // contenteditable (including inherited)
  if (el.isContentEditable) return true;
  // Some editors mark the container, but focus lands on inner nodes.
  if (el.getAttribute?.("contenteditable") === "true") return true;

  // Common rich-text editor accessibility pattern
  if (el.getAttribute?.("role") === "textbox") return true;

  return false;
}

function resolveEditableTarget(el) {
  if (!el || el.nodeType !== 1) return null;
  if (isEditableElement(el)) return el;

  // Walk up to the closest editable ancestor
  const closest = el.closest?.(
    'textarea, input, [contenteditable="true"], [contenteditable=""], [role="textbox"]'
  );
  if (closest && isEditableElement(closest)) return closest;
  return null;
}

function getDeepActiveElement() {
  // Traverse shadow roots to locate the actual focused element.
  let el = document.activeElement;
  const seen = new Set();
  while (el && !seen.has(el)) {
    seen.add(el);
    const sr = el.shadowRoot;
    if (sr && sr.activeElement) {
      el = sr.activeElement;
      continue;
    }
    break;
  }
  return el;
}

function getPlatformCategory(hostname) {
  const h = (hostname || "").toLowerCase();
  if (h.includes("linkedin.com")) return "linkedin";
  if (h.includes("facebook.com") || h.includes("fb.com")) return "facebook";
  if (h.includes("youtube.com")) return "youtube";

  // Email/webmail
  if (
    h.includes("mail.google.com") ||
    h.includes("outlook.live.com") ||
    h.includes("outlook.office.com") ||
    h.includes("office.com") ||
    h.includes("mail.yahoo.com") ||
    h.includes("proton.me") ||
    h.includes("protonmail.com") ||
    h.includes("zoho.com") ||
    h.includes("mail") && (h.includes("google") || h.includes("outlook") || h.includes("yahoo"))
  ) {
    return "email";
  }

  return "generic";
}

function getPlatformTone(hostname) {
  const category = getPlatformCategory(hostname);
  if (category === "linkedin") return "Professional";
  // Requested: keep Facebook outputs professional-looking too.
  if (category === "facebook") return "Professional";
  if (category === "youtube") return "Engaging";
  if (category === "email") return "Professional";
  return "Neutral";
}

function isEmailSubjectField(el) {
  if (!el || el.nodeType !== 1) return false;

  const tag = el.tagName?.toLowerCase();
  if (tag !== "input" && tag !== "textarea") return false;

  const name = (el.getAttribute("name") || "").toLowerCase();
  const id = (el.getAttribute("id") || "").toLowerCase();
  const aria = (el.getAttribute("aria-label") || "").toLowerCase();
  const placeholder = (el.getAttribute("placeholder") || "").toLowerCase();

  // Gmail: name="subjectbox"; Outlook: aria-label contains subject
  return (
    name.includes("subject") ||
    id.includes("subject") ||
    aria.includes("subject") ||
    placeholder.includes("subject")
  );
}

function isEmailBodyField(el) {
  if (!el || el.nodeType !== 1) return false;
  if (!isEditableElement(el)) return false;
  const aria = (el.getAttribute?.("aria-label") || "").toLowerCase();
  const dataTooltip = (el.getAttribute?.("data-tooltip") || "").toLowerCase();
  const placeholder = (el.getAttribute?.("placeholder") || "").toLowerCase();

  return (
    aria.includes("message body") ||
    aria.includes("email body") ||
    aria.includes("compose") ||
    dataTooltip.includes("message body") ||
    placeholder.includes("message")
  );
}

function inferFieldContext(el) {
  // Use placeholder/aria-label/name/id to infer "caption/comment/title".
  const hostname = window.location.hostname;
  const category = getPlatformCategory(hostname);

  // Email-specific context
  if (category === "email") {
    if (isEmailSubjectField(el)) return "email subject";
    if (isEmailBodyField(el) || el?.isContentEditable) return "email content";
    return "email content";
  }

  const parts = [];
  const attrs = [
    el.getAttribute?.("placeholder"),
    el.getAttribute?.("aria-label"),
    el.getAttribute?.("name"),
    el.getAttribute?.("id")
  ].filter(Boolean);

  const combined = attrs.join(" ").toLowerCase();

  if (/comment|reply|respond/.test(combined)) parts.push("comment");
  if (/caption|post|status|share|what's on your mind|thought/.test(combined)) parts.push("caption");
  if (/title|headline/.test(combined)) parts.push("title");
  if (/message|dm|chat/.test(combined)) parts.push("message");

  // Platform hints
  if (!parts.length && category === "linkedin") {
    // LinkedIn post boxes often have generic prompts
    if (/talk about|start a post|write a post/.test(combined)) parts.push("caption");
  }

  // Normalize to a single primary type to keep prompts crisp.
  if (parts.includes("comment")) return "comment";
  if (parts.includes("title")) return "title";
  if (parts.includes("caption")) return "caption";
  if (parts.includes("message")) return "message";
  return "content";
}

function prettyPlatform(hostname) {
  const cat = getPlatformCategory(hostname);
  if (cat === "linkedin") return "LinkedIn";
  if (cat === "facebook") return "Facebook";
  if (cat === "youtube") return "YouTube";
  if (cat === "email") return "Email";
  return hostname || "this platform";
}

function prettyFieldType(fieldType) {
  const t = (fieldType || "content").toLowerCase();
  if (t === "caption") return "caption";
  if (t === "title") return "title";
  if (t === "comment") return "comment";
  if (t === "message") return "message";
  if (t === "email subject") return "email subject";
  if (t === "email content") return "email body";
  return "content";
}

function getEditableText(el) {
  if (!el) return "";
  const tag = el.tagName?.toLowerCase();
  if (tag === "textarea" || tag === "input") return el.value || "";
  if (el.isContentEditable) return el.innerText || "";
  return "";
}

function setEditableText(el, text) {
  if (!el) return;

  const tag = el.tagName?.toLowerCase();
  if (tag === "textarea" || tag === "input") {
    el.focus();
    el.value = text;
    // Trigger input event so frameworks (React/Vue/etc.) notice changes.
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }

  if (el.isContentEditable) {
    el.focus();
    el.innerText = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

function getSelectionInfo(el) {
  // For inputs/textareas: use selectionStart/End
  const tag = el?.tagName?.toLowerCase();
  if (tag === "textarea" || tag === "input") {
    const start = typeof el.selectionStart === "number" ? el.selectionStart : 0;
    const end = typeof el.selectionEnd === "number" ? el.selectionEnd : start;
    const value = el.value || "";
    const selectedText = value.slice(start, end);
    return { type: "input", start, end, selectedText };
  }

  // For contenteditable: use window selection if inside element
  if (el?.isContentEditable) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return { type: "contenteditable" };
    const range = sel.getRangeAt(0);

    // Ensure selection is within the active element
    const common = range.commonAncestorContainer;
    if (!el.contains(common.nodeType === 1 ? common : common.parentElement)) {
      return { type: "contenteditable" };
    }

    return {
      type: "contenteditable",
      range,
      selectedText: sel.toString() || ""
    };
  }

  return { type: "unknown" };
}

function updateSelectionSnapshot() {
  if (!activeTarget || !isEditableElement(activeTarget)) {
    selectionSnapshot = null;
    return;
  }

  const info = getSelectionInfo(activeTarget);
  // Clone ranges because the live Range object can mutate.
  if (info?.type === "contenteditable" && info.range && info.range.cloneRange) {
    info.range = info.range.cloneRange();
  }
  selectionSnapshot = info;
}

function replaceSelectionOrAll(el, replacementText, preferredSelection) {
  const info = preferredSelection || getSelectionInfo(el);

  if (info.type === "input") {
    const value = el.value || "";
    const start = info.start ?? 0;
    const end = info.end ?? start;

    const next = value.slice(0, start) + replacementText + value.slice(end);
    el.focus();
    el.value = next;

    // Move cursor to end of inserted text
    const caret = start + replacementText.length;
    try {
      el.setSelectionRange(caret, caret);
    } catch (_) {
      // ignore
    }

    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }

  if (info.type === "contenteditable") {
    el.focus();

    // If there is a selection, replace it; otherwise replace all text.
    if (info.range && info.selectedText) {
      const r = info.range;
      r.deleteContents();
      r.insertNode(document.createTextNode(replacementText));

      // Move caret to end of inserted node
      const sel = window.getSelection();
      sel.removeAllRanges();
      const newRange = document.createRange();
      newRange.selectNodeContents(el);
      newRange.collapse(false);
      sel.addRange(newRange);
    } else {
      el.innerText = replacementText;
    }

    el.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }

  // Fallback to replacing all
  setEditableText(el, replacementText);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function getAnchorRect(el) {
  if (!el) return null;

  // Use selection rect for contenteditable if available (helps near caret)
  if (el.isContentEditable) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0).cloneRange();
      const rect = r.getBoundingClientRect();
      if (rect && rect.width + rect.height > 0) return rect;
    }
  }

  const rect = el.getBoundingClientRect();
  return rect;
}

function positionFloatingUI() {
  const btn = document.getElementById(UI_IDS.button);
  const panel = document.getElementById(UI_IDS.panel);
  if (!btn || !panel) return;
  if (!enabled || !activeTarget || !isEditableElement(activeTarget)) return;

  const rect = getAnchorRect(activeTarget);
  if (!rect) return;
  lastKnownRect = rect;

  const margin = 8;
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;

  // Button near bottom-right of the field
  const btnW = btn.offsetWidth || 110;
  const btnH = btn.offsetHeight || 32;

  let left = rect.right - btnW;
  let top = rect.bottom + margin;

  // If not enough space below, position above
  if (top + btnH > viewportH - margin) {
    top = rect.top - btnH - margin;
  }

  left = clamp(left, margin, viewportW - btnW - margin);
  top = clamp(top, margin, viewportH - btnH - margin);

  btn.style.left = `${Math.round(left)}px`;
  btn.style.top = `${Math.round(top)}px`;

  // Panel positioned under button
  const panelW = panel.offsetWidth || 340;
  const panelH = panel.offsetHeight || 260;
  let panelLeft = left;
  let panelTop = top + btnH + margin;

  if (panelTop + panelH > viewportH - margin) {
    panelTop = top - panelH - margin;
  }

  panelLeft = clamp(panelLeft, margin, viewportW - panelW - margin);
  panelTop = clamp(panelTop, margin, viewportH - panelH - margin);

  panel.style.left = `${Math.round(panelLeft)}px`;
  panel.style.top = `${Math.round(panelTop)}px`;
}

function ensureUI() {
  if (document.getElementById(UI_IDS.button)) return;

  const btn = document.createElement("button");
  btn.id = UI_IDS.button;
  btn.type = "button";
  btn.textContent = "✨ AI Assist";

  const panel = document.createElement("div");
  panel.id = UI_IDS.panel;
  panel.innerHTML = `
    <div class="uaa-header">
      <div>
        <div class="uaa-title">AI Assist</div>
        <div class="uaa-subtitle" id="uaaContext">Ready</div>
      </div>
      <button class="uaa-close" id="uaaClose" title="Close">×</button>
    </div>

    <div class="uaa-controls">
      <button class="uaa-btn primary" id="uaaGenerate">Generate</button>
      <button class="uaa-btn" id="uaaImprove">Improve</button>
      <select class="uaa-select" id="uaaLanguage">
        <option value="Hindi">Hindi</option>
        <option value="English" selected>English</option>
        <option value="Nepali">Nepali</option>
        <option value="Gujarati">Gujarati</option>
        <option value="Marathi">Marathi</option>
        <option value="Tamil">Tamil</option>
        <option value="Telugu">Telugu</option>
        <option value="Bengali">Bengali</option>
        <option value="Spanish">Spanish</option>
        <option value="French">French</option>
      </select>
      <select class="uaa-select" id="uaaLength" title="Output length">
        <option value="Short">Short</option>
        <option value="Caption" selected>Caption</option>
        <option value="Detailed">Detailed</option>
      </select>
      <button class="uaa-btn" id="uaaTranslate">Translate</button>
      <button class="uaa-btn" id="uaaRegenerate">Regenerate</button>
    </div>

    <div class="uaa-body">
      <div class="uaa-loading" id="uaaLoading">Loading…</div>
      <div class="uaa-error" id="uaaError"></div>
      <div class="uaa-suggestions" id="uaaSuggestions"></div>
    </div>

    <div class="uaa-footer">Click a suggestion to insert it.</div>
  `;

  document.documentElement.appendChild(btn);
  document.documentElement.appendChild(panel);

  // Prevent focus stealing from the active input.
  // If the button takes focus, some sites trigger editor blur handlers that can remove/hide UI.
  btn.addEventListener(
    "mousedown",
    safe((e) => {
    e.stopPropagation();
    e.preventDefault();
    }, "btn mousedown")
  );

  panel.addEventListener(
    "mousedown",
    safe((e) => {
    e.stopPropagation();
    // Do NOT preventDefault here; allow selecting/copying text in the panel if needed.
    }, "panel mousedown")
  );

  // Stop click events from bubbling to host pages
  btn.addEventListener(
    "click",
    safe((e) => {
    e.stopPropagation();
    e.preventDefault();
    updateSelectionSnapshot();
    togglePanel(true);
    }, "btn click")
  );

  panel.addEventListener("mousedown", safe((e) => e.stopPropagation(), "panel mousedown stop"));
  panel.addEventListener("click", safe((e) => e.stopPropagation(), "panel click stop"));

  // Close on outside click (bubble phase, and only if click is outside our UI)
  document.addEventListener(
    "mousedown",
    safe((e) => {
    const panelEl = document.getElementById(UI_IDS.panel);
    const btnEl = document.getElementById(UI_IDS.button);
    if (!panelEl || !btnEl) return;

    const path = typeof e.composedPath === "function" ? e.composedPath() : [];
    const clickedInside =
      (path.length && (path.includes(panelEl) || path.includes(btnEl))) ||
      panelEl.contains(e.target) ||
      btnEl.contains(e.target);

    if (clickedInside) return;
    togglePanel(false);
    }, "outside click")
  );

  // Close button
  panel
    .querySelector("#uaaClose")
    .addEventListener("click", safe(() => togglePanel(false), "close"));

  // Buttons
  panel
    .querySelector("#uaaGenerate")
    .addEventListener("click", safe(() => runAction("smart"), "generate"));
  panel
    .querySelector("#uaaImprove")
    .addEventListener("click", safe(() => runAction("improve"), "improve"));
  panel
    .querySelector("#uaaTranslate")
    .addEventListener("click", safe(() => runAction("translate"), "translate"));
  panel.querySelector("#uaaRegenerate").addEventListener(
    "click",
    safe(() => {
    if (!lastAction) {
      showError("Nothing to regenerate yet.");
      return;
    }
    runAction(lastAction.mode, lastAction.lang, lastAction.lengthMode);
    }, "regenerate")
  );

  // Keep UI positioned correctly
  window.addEventListener("scroll", positionFloatingUI, true);
  window.addEventListener("resize", positionFloatingUI);
}

function toggleButton(show) {
  const btn = document.getElementById(UI_IDS.button);
  if (!btn) return;
  btn.style.display = show ? "flex" : "none";
}

function togglePanel(show) {
  const panel = document.getElementById(UI_IDS.panel);
  if (!panel) return;
  panel.style.display = show ? "block" : "none";
  if (show) positionFloatingUI();
}

function setContextText(text) {
  const el = document.getElementById("uaaContext");
  if (el) el.textContent = text;
}

function setLoading(isLoading) {
  const loading = document.getElementById("uaaLoading");
  const err = document.getElementById("uaaError");
  if (loading) loading.style.display = isLoading ? "block" : "none";
  if (err && isLoading) err.style.display = "none";

  const buttons = document.querySelectorAll(
    "#uaa-ai-panel .uaa-controls button, #uaa-ai-panel .uaa-controls select"
  );
  buttons.forEach((b) => {
    if (b.tagName.toLowerCase() === "select") {
      b.disabled = isLoading;
    } else {
      b.disabled = isLoading;
    }
  });
}

function showError(message) {
  const err = document.getElementById("uaaError");
  if (!err) return;
  err.textContent = message;
  err.style.display = "block";
}

function clearSuggestions() {
  const container = document.getElementById("uaaSuggestions");
  if (container) container.innerHTML = "";
  lastSuggestions = [];
}

function renderSuggestions(suggestions) {
  const container = document.getElementById("uaaSuggestions");
  if (!container) return;
  container.innerHTML = "";

  const items = Array.isArray(suggestions) ? suggestions : [];
  lastSuggestions = items
    .filter((s) => typeof s === "string" && s.trim())
    .slice(0, 3);

  lastSuggestions.forEach((text, idx) => {
    const card = document.createElement("div");
    card.className = "uaa-suggestion";
    card.innerHTML = `
      <div class="uaa-label">Suggestion ${idx + 1}</div>
      <div class="uaa-text"></div>
    `;
    card.querySelector(".uaa-text").textContent = text;

    card.addEventListener(
      "click",
      safe(() => {
      if (!activeTarget) {
        showError("No active input selected.");
        return;
      }
      replaceSelectionOrAll(activeTarget, text, lastRequestSnapshot);
      togglePanel(false);
      }, "insert suggestion")
    );

    container.appendChild(card);
  });
}

function getLengthGuidance(lengthMode, isGenerate) {
  const mode = (lengthMode || "Caption").toLowerCase();
  if (mode === "short") {
    return isGenerate
      ? "Length: Short. Aim for 1 sentence or <= 120 characters."
      : "Length: Short. Keep it concise (1–2 short sentences), do not expand.";
  }
  if (mode === "detailed") {
    return isGenerate
      ? "Length: Detailed. Write a structured, longer post (about 150–250 words), with clear flow and 1–2 short paragraphs."
      : "Length: Detailed. Expand into a structured, longer version (about 150–250 words) while preserving meaning.";
  }
  // Default: caption
  return isGenerate
    ? "Length: Caption. Aim for 1–3 sentences (about 200 characters max) and make it punchy."
    : "Length: Caption. Keep it around 1–3 sentences; improve clarity without making it much longer.";
}

function buildPrompt({ mode, language, selectionInfo, lengthMode }) {
  const hostname = window.location.hostname;
  const tone = getPlatformTone(hostname);
  const fieldContext = activeTarget ? inferFieldContext(activeTarget) : "content";
  const platformName = prettyPlatform(hostname);
  const fieldTypePretty = prettyFieldType(fieldContext);
  const inputText = activeTarget ? getEditableText(activeTarget).trim() : "";

  const selectedText = (selectionInfo?.selectedText || "").trim();

  const base = `You are an AI writing assistant.\n\nPlatform: ${platformName} (${hostname})\nTone: ${tone}\nWriting type: ${fieldTypePretty}\n\nGlobal quality rules:\n- Output must be ONLY a valid JSON array of exactly 3 strings.\n- No markdown, no numbering, no extra text.\n- Each array item must be a complete suggestion.\n- Keep it logically coherent and grammatically correct.\n- Be creative when appropriate, but never random.\n- Avoid making up specific facts; keep claims generic unless provided.\n- Match the platform tone and the writing type.\n`;

  if (mode === "translate") {
    const sourceText = selectedText || inputText;
    const what = selectedText ? "selected text" : "full input";
    const lang = language || "English";

    // If user just generated suggestions and hasn't inserted them yet,
    // allow translating those suggestions directly.
    if (!sourceText && Array.isArray(lastSuggestions) && lastSuggestions.length) {
      return (
        base +
        `\nTask: Translate each of the following 3 suggestions into ${lang}.\n` +
        `Return a JSON array of 3 strings in the same order.\n` +
        `If a suggestion is already in ${lang}, improve fluency without changing meaning.\n` +
        `\nSuggestions (JSON):\n${JSON.stringify(lastSuggestions)}\n`
      );
    }

    return (
      base +
      `\nTask: Translate the ${what} into ${lang}.\n` +
      `If the text is already in ${lang}, improve fluency without changing meaning.\n` +
      `\nText:\n"""\n${sourceText || ""}\n"""\n`
    );
  }

  // Smart mode: generate if empty else improve
  const effectiveMode = mode === "smart" ? (inputText ? "improve" : "generate") : mode;

  if (effectiveMode === "generate") {
    const lengthGuide = getLengthGuidance(lengthMode, true);
    return (
      base +
      `\nTask: The input is empty. Generate 3 high-quality ${platformName} ${fieldTypePretty} suggestions.\n` +
      `Make them ${tone.toLowerCase()} in tone and suitable for ${platformName}.\n` +
      `\n${lengthGuide}\n`
    );
  }

  // Improve mode
  const lengthGuide = getLengthGuidance(lengthMode, false);

  // If Detailed is selected, allow expansion; otherwise keep similar length.
  const detailed = (lengthMode || "Caption").toLowerCase() === "detailed";
  const improveTask = detailed
    ? "Improve and expand the following text for grammar, clarity, structure, and tone."
    : "Improve the following text for grammar, clarity, and tone.";

  return (
    base +
    `\nTask: ${improveTask} This is a ${platformName} ${fieldTypePretty}.\n` +
    `Return 3 distinct variations (different phrasing), preserving the original meaning.\n` +
    `\n${lengthGuide}\n` +
    `\nText:\n"""\n${inputText}\n"""\n`
  );
}

async function runAction(mode, langOverride, lengthOverride) {
  if (!enabled) return;
  ensureUI();
  togglePanel(true);

  if (!activeTarget || !isEditableElement(activeTarget)) {
    showError("Focus a text field first.");
    return;
  }

  if (!apiKey) {
    showError("Groq API key not set. Click the extension icon and save your API key.");
    return;
  }

  const languageSelect = document.getElementById("uaaLanguage");
  const language = langOverride || (languageSelect ? languageSelect.value : "English");

  const lengthSelect = document.getElementById("uaaLength");
  const lengthMode = lengthOverride || (lengthSelect ? lengthSelect.value : "Caption");

  lastAction = { mode, lang: language, lengthMode };

  // Capture selection at the time the action is triggered (important for Translate).
  updateSelectionSnapshot();
  lastRequestSnapshot = selectionSnapshot;

  const prompt = buildPrompt({
    mode,
    language,
    selectionInfo: selectionSnapshot,
    lengthMode
  });
  setContextText(`${mode === "translate" ? "Translate" : mode === "improve" ? "Improve" : "Generate"} • ${lengthMode} • ${getPlatformTone(window.location.hostname)} • ${inferFieldContext(activeTarget)}`);

  clearSuggestions();
  setLoading(true);

  const sendToBackground = (message) => {
    const runtime = globalThis?.chrome?.runtime || globalThis?.browser?.runtime;
    if (!runtime || typeof runtime.sendMessage !== "function") {
      const hasChrome = !!globalThis?.chrome;
      const hasRuntime = !!globalThis?.chrome?.runtime;
      const hasStorage = !!globalThis?.chrome?.storage;
      const url = (() => {
        try {
          return String(globalThis?.location?.href || "");
        } catch {
          return "";
        }
      })();
      return Promise.reject(
        new Error(
          "Extension messaging is unavailable in this frame (chrome.runtime missing). Try refreshing the page, reloading the extension, or focusing the editor again. " +
            `[diag chrome=${hasChrome} runtime=${hasRuntime} storage=${hasStorage} url=${url}]`
        )
      );
    }

    return new Promise((resolve, reject) => {
      try {
        runtime.sendMessage(message, (response) => {
          const lastError =
            globalThis?.chrome?.runtime?.lastError ||
            globalThis?.browser?.runtime?.lastError;
          if (lastError) {
            reject(new Error(lastError.message || String(lastError)));
            return;
          }
          resolve(response);
        });
      } catch (e) {
        reject(e);
      }
    });
  };

  try {
    const resp = await sendToBackground({
      type: "GROQ_REQUEST",
      apiKey,
      // Model is selected in the background with fallbacks.
      prompt
    });

    if (!resp?.ok) {
      throw new Error(resp?.error || "Request failed");
    }

    const suggestions = resp?.result?.suggestions || [];
    renderSuggestions(suggestions);
  } catch (err) {
    showError(err?.message || String(err));
  } finally {
    setLoading(false);
    positionFloatingUI();
  }
}

async function loadSettings() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.enabled,
    STORAGE_KEYS.apiKey
  ]);

  enabled = data[STORAGE_KEYS.enabled] !== false; // default ON
  apiKey = data[STORAGE_KEYS.apiKey] || "";
}

function handleFocus(el) {
  if (!enabled) return;
  const target = resolveEditableTarget(el);
  if (!target) return;

  activeTarget = target;
  updateSelectionSnapshot();
  ensureUI();
  toggleButton(true);
  togglePanel(false);

  positionFloatingUI();
}

function handleBlur(_el) {
  // We don't immediately hide on blur because clicking the button changes focus.
  setTimeout(() => {
    const btn = document.getElementById(UI_IDS.button);
    const panel = document.getElementById(UI_IDS.panel);

    // If panel is open, keep UI visible.
    if (panel && panel.style.display === "block") return;

    // If focus is within our UI, keep it.
    const active = document.activeElement;
    const inUI =
      (btn && (active === btn || btn.contains(active))) ||
      (panel && (active === panel || panel.contains(active)));

    // If another editable field is focused, focus handler will reposition.
    if (inUI) return;

    // If nothing editable is focused, hide.
    const focused = document.activeElement;
    if (!isEditableElement(focused)) {
      activeTarget = null;
      toggleButton(false);
      togglePanel(false);
    }
  }, 150);
}

function installEventListeners() {
  document.addEventListener(
    "focusin",
    safe((e) => {
      handleFocus(e.target);
    }, "focusin"),
    true
  );

  document.addEventListener(
    "focusout",
    safe((e) => {
      handleBlur(e.target);
    }, "focusout"),
    true
  );

  // Reposition on typing and selection changes
  document.addEventListener(
    "input",
    safe(() => {
      if (!enabled) return;
      if (!activeTarget) return;
      updateSelectionSnapshot();
      positionFloatingUI();
    }, "input"),
    true
  );

  document.addEventListener(
    "selectionchange",
    safe(() => {
      if (!enabled) return;
      if (!activeTarget) return;
      updateSelectionSnapshot();
      // For contenteditable caret movement
      positionFloatingUI();
    }, "selectionchange"),
    true
  );

  // For inputs/textareas, selectionchange is unreliable; track via mouse/key events.
  document.addEventListener(
    "mouseup",
    safe(() => {
      if (!enabled) return;
      if (!activeTarget) return;
      updateSelectionSnapshot();
    }, "mouseup"),
    true
  );
  document.addEventListener(
    "keyup",
    safe(() => {
      if (!enabled) return;
      if (!activeTarget) return;
      updateSelectionSnapshot();
    }, "keyup"),
    true
  );

  // Keep settings in sync
  chrome.storage.onChanged.addListener(
    safe((changes, area) => {
    if (area !== "local") return;

    if (STORAGE_KEYS.enabled in changes) {
      enabled = changes[STORAGE_KEYS.enabled].newValue !== false;
      if (!enabled) {
        activeTarget = null;
        toggleButton(false);
        togglePanel(false);
      }
    }

    if (STORAGE_KEYS.apiKey in changes) {
      apiKey = changes[STORAGE_KEYS.apiKey].newValue || "";
    }
    }, "storage onChanged")
  );

  // If the DOM moves due to SPA updates, our rect can become stale; reposition occasionally.
  const observer = new MutationObserver(
    safe(() => {
    if (!enabled) return;
    if (!activeTarget) return;

    const rect = getAnchorRect(activeTarget);
    if (!rect) return;

    // If element moved, reposition.
    if (
      !lastKnownRect ||
      Math.abs(rect.left - lastKnownRect.left) > 2 ||
      Math.abs(rect.top - lastKnownRect.top) > 2
    ) {
      positionFloatingUI();
    }
    }, "mutation")
  );

  try {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true
    });
  } catch (_) {
    // ignore
  }

  // Focus monitor fallback: some editors inside complex DOM trees/iframes/shadow roots
  // may not consistently surface focus events to our listeners.
  if (!focusMonitorTimer) {
    let lastFocused = null;
    focusMonitorTimer = setInterval(() => {
      if (!enabled) return;

      const focused = getDeepActiveElement();
      if (focused === lastFocused) return;
      lastFocused = focused;

      const resolved = resolveEditableTarget(focused);
      if (resolved) {
        handleFocus(resolved);
      } else {
        // Only hide if we aren't interacting with our UI.
        const btn = document.getElementById(UI_IDS.button);
        const panel = document.getElementById(UI_IDS.panel);
        const inUI =
          (btn && (focused === btn || btn.contains(focused))) ||
          (panel && (focused === panel || panel.contains(focused)));
        if (!inUI) handleBlur(focused);
      }
    }, 350);
  }
}

(async function init() {
  try {
    await loadSettings();
    installEventListeners();

    if (!enabled) return;

    // If user already focused an editable when script loads.
    const focused = document.activeElement;
    if (isEditableElement(focused)) {
      handleFocus(focused);
    }
  } catch (e) {
    // Fail silently on host pages.
    console.warn("UAA init error", e);
  }
})();
