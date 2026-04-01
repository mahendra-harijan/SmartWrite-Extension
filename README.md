# 🚀 SmartWrite Extension

**SmartWrite Extension** is a universal AI-powered Chrome extension that enhances writing across multiple platforms by providing real-time suggestions, caption generation, grammar improvement, and translation using the **Groq API**.

It works seamlessly on platforms like LinkedIn, Facebook, YouTube, email clients, and any website with text input fields.

---

## ✨ Key Features

* 🧠 **AI-Powered Suggestions**
  Generate 2–3 high-quality, context-aware text suggestions instantly.

* ✍️ **Smart Text Improvement**
  Improve grammar, clarity, tone, and structure of your content.

* 🌍 **Multi-Language Translation**
  Translate selected text, full input, or generated suggestions.

* 🎯 **Context-Aware Writing**
  Automatically adjusts tone:

  * LinkedIn → Professional
  * Facebook → Professional
  * YouTube → Engaging
  * Email → Professional

* ⚡ **Universal Input Detection**
  Works with:

  * `textarea`
  * `input` fields
  * `contenteditable`
  * `[role="textbox"]`

* ✨ **Floating AI Assist Button**
  Appears automatically when you focus on a text field.

* 🧩 **Interactive AI Panel**

  * Generate
  * Improve
  * Translate
  * Regenerate
  * Clickable suggestions to insert directly

* 📏 **Length Control**

  * Short
  * Caption
  * Detailed

* 🎛️ **ON/OFF Toggle**

  * Enable or disable anytime
  * API key stored securely using `chrome.storage.local`

---

## 🏗️ Tech Stack

* **Frontend:** Chrome Extension (Manifest V3), JavaScript, HTML, CSS
* **AI Integration:** Groq API (LLM)
* **Architecture:** Client-side DOM manipulation + AI processing

---

## 📁 Project Structure

```
smartwrite-extension/
│── manifest.json
│── content.js
│── background.js
│── popup.html
│── popup.js
│── styles.css
```

---

## 📦 Requirements

* Google Chrome (or Chromium-based browser)
* Groq API Key

---

## 🔧 Installation (For Any User)

Follow these steps to install and use the extension locally:

### 1. Download the Project

Option A: Clone using Git

```bash
git clone https://github.com/your-username/smartwrite-extension.git
```

Option B: Download ZIP

* Click **Code → Download ZIP**
* Extract the ZIP file

---

### 2. Load Extension in Chrome

1. Open Chrome
2. Go to:

```
chrome://extensions/
```

3. Enable **Developer Mode** (top-right)
4. Click **Load unpacked**
5. Select the extracted project folder

✅ Extension is now installed

---

### 3. Configure Groq API Key

1. Click the extension icon in Chrome
2. Toggle **ON**
3. Paste your Groq API key (e.g., `gsk_...`)
4. Click **Save**

---

## 🚀 How to Use

1. Open any website (LinkedIn, Facebook, YouTube, Gmail, etc.)
2. Click inside a text field
3. You will see **✨ AI Assist** button
4. Click it to open AI panel

### Actions:

* **Generate**

  * Creates suggestions when input is empty
  * Acts like Improve if text exists

* **Improve**

  * Enhances grammar and tone

* **Translate**

  * Translates selected or full text

* **Regenerate**

  * Generates new variations

---

## 🔄 Updating After Code Changes

If you modify the code:

1. Go to `chrome://extensions/`
2. Click **Reload** on the extension
3. Refresh the website

---

## 🛠️ Troubleshooting

### ❌ Button not appearing

* Ensure extension is ON
* Reload extension
* Refresh page

### ❌ API Key error

* Check if key is saved properly

### ❌ No response from AI

* Verify internet connection
* Check Groq API status

### 🔍 Debugging

* Go to `chrome://extensions/`
* Click **Details → Inspect views**
* Check console logs

---

## 🔐 Security Notes

* API key is stored locally in browser
* Do NOT share your API key publicly
* For production use, consider backend integration

---

## 🚀 Future Enhancements

* Backend integration for secure API handling
* User authentication
* Usage analytics
* Custom tone selection
* Chrome Web Store deployment

---

## 📄 License

This project is for educational and personal use. Modify and extend as needed.

---

## 🙌 Author

Developed as a real-world AI productivity tool to demonstrate:

* Chrome Extension Development
* AI Integration
* Cross-platform UI interaction

---
