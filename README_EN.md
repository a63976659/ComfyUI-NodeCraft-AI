# 🚀 NodeCraft AI — Full-Stack AI Coding Assistant for ComfyUI

> **From building to optimizing to visualizing — let AI walk you through the whole ComfyUI plugin workflow.**

NodeCraft AI is a full-stack AI coding platform deeply integrated into the ComfyUI sidebar. It ships with three AI workspaces (Develop / Optimize / Visualize) and a scenario-scoped knowledge base, so the AI truly understands your project and can generate, improve, and explain plugin code directly. No doc hunting, no window switching — one sidebar covers the whole ComfyUI plugin workflow.

📌 **GitHub**: https://github.com/a63976659/ComfyUI-NodeCraft-AI

---

## 💡 Design Philosophy

When you use general-purpose AI such as Claude or Codex to write ComfyUI plugins, every output is different and may not even run — because the underlying model predicts by probability, has no standard answer, and therefore produces unstable results.

NodeCraft AI takes a different approach: for ComfyUI plugin development we provide a **dedicated knowledge base** and **code examples**, turning fixed patterns such as node registration, input/output definitions, and project structure into standardized references. The AI stops improvising and follows the right template — **write once and it works, without endless bug fixing**.

---

## ✨ Features

| | Feature | Description |
|---|---|---|
| 🧩 | **Three tabs, three workspaces** | Build plugin / Optimize plugin / Visualize features, each with its own workflow |
| 📚 | **Scenario-scoped knowledge base** | Manifest-driven snippet assembly per tab (shared / task / topic) + hybrid BM25/TF-IDF search |
| 💬 | **Streaming chat** | Typewriter-style SSE replies + function calling to read/write plugin files directly (25 tool rounds for API models) |
| 🔗 | **Mutually exclusive folder selection** | Plugin list and session folder exclude each other to avoid conflicts |
| 🔄 | **Two model sources** | Online API (OpenAI-compatible) and local models, switch with one click; image input supported |
| 🧠 | **Context compression** | Automatically summarizes older messages in long chats without losing key information |
| 🖱️ | **Web page control** | Read, click, and type on the open ComfyUI page, read/write the current workflow, screenshot the node canvas, read page errors |
| 🎨 | **Two themes** | Neo-Noir dark + elegant light, responsive on mobile |
| 📂 | **Multi-session management** | Independent history, editable titles, file/image attachment uploads |
| 🐙 | **Auto-publish to GitHub** | One-click publish of plugin projects to GitHub: same-name repositories update automatically or are created if missing; uploads resume after interruption |
| 🛠️ | **Developer tools** | REST + WebSocket with performance monitoring |

---

## 📸 Screenshots

<img width="160" height="300" alt="01" src="https://github.com/user-attachments/assets/1ef03efd-90ff-4bf3-a965-28963af3e021" />
<img width="160" height="300" alt="02" src="https://github.com/user-attachments/assets/e570f46a-4b84-4ce7-8146-9110aea4a307" />
<img width="160" height="300" alt="03" src="https://github.com/user-attachments/assets/3711caa6-1d2e-4af2-9b36-94f0eb7133d7" />

---

## 📦 Installation

### Install via ComfyUI-Ranking (recommended)

1. Open the community list, search for NodeCraft AI and click install
2. Restart ComfyUI; the NodeCraft AI icon appears in the sidebar

## ComfyUI-Ranking installation

1. Open a terminal and go to ComfyUI's `custom_nodes` directory:

```bash
cd ComfyUI/custom_nodes
```

2. Clone the project:

```bash
git clone https://github.com/a63976659/ComfyUI-Ranking.git
```

3. Restart ComfyUI; the Community Picks icon appears in the sidebar.

---

## 🎯 Quick Start

1. **Open the sidebar** — start ComfyUI and click the NodeCraft AI icon in the sidebar
2. **Configure a model** — first-time users need to set up an AI model in Settings (online API or local model)
3. **Pick a workspace** — switch tabs at the top: Build plugin / Optimize plugin / Visualize features
4. **Start a session** — click "New session" and describe what you need, or upload a plugin to analyze
5. **Get results** — the AI combines the matching knowledge base to generate code / suggestions / structure diagrams

💡 **Tip**: the more specific your description, the better the result. For example, "Write an image resize node that supports both percentage and fixed-size modes."

---

## 🧠 Automatic Long-Conversation Cleanup (Context Compression)

The longer a chat goes, the more content piles up, and the AI can only remember so much. The plugin tidies things up in the background; you don't have to do anything:

- **Only when nearly full** — triggers only when the conversation approaches the AI's memory limit; otherwise nothing changes
- **Recent turns kept intact** — the last 10 turns stay unchanged, so the current discussion is untouched
- **Older content becomes a summary** — earlier turns are condensed into a short summary that keeps the key points
- **Work has a record** — which files the AI read or changed is recorded in one line, so it doesn't repeat work
- **Your chat history stays intact** — cleanup only affects what is sent to the AI; the chat log in the UI is always kept in full
- **Your global requirements are never dropped** — global requirements in Settings and project rules in the plugin folder's AGENTS.md are told to the AI again on every turn

---

## ⚙️ Model Configuration

### Online API mode

Enter the endpoint and key from your model provider in Settings:
- Any OpenAI-compatible provider works
- Keys are stored only on your machine and never uploaded
- Streaming responses supported, shown as they are generated

### Local mode

Put model files in `ComfyUI/models/LLM/`; the plugin detects available models automatically.

### Supported local model families

| Family | Notes |
|---|---|
| **Qwen3 / Qwen3.5** | Supports thinking mode; generated with officially recommended parameters |
| **Qwen2.5** (incl. Coder) | Strong coding and Chinese understanding |
| **Llama 3.x** | Uses officially recommended parameters; optimized against repetition in long chats |
| **Gemma 4** | Multimodal, supports image recognition; 12B/E2B/E4B also accept audio input, but **Chinese speech is not supported** (uploading Chinese audio won't error, but the model may misunderstand; use English speech) |

Unlisted families can also be loaded; they run with generic default parameters.

### Recommended local model

`Qwen2.5-Coder-7B-Instruct` — strong coding, good Chinese, friendly VRAM use, great for node code generation.

### Recommended API model

`GLM-5.2` — strong coding, good Chinese, zero local VRAM use, great for node code generation.

---

## 📂 Project Structure

```
ComfyUI-NodeCraft-AI/
├── 前端/              # UI rendering and interaction (modular JS/CSS, dual themes, responsive)
├── 后端/              # REST + WebSocket (chat, sessions, sync, auth, etc.)
├── 智能体/            # AI engine (model clients, tool router, context compression)
├── 知识库/            # Manifest-driven snippet knowledge base (资料目录.json)
│   ├── 00-总览.md     # Catalog and assembly notes (not sent to the model)
│   ├── 资料目录.json  # Task snippet / conditional snippet manifest
│   ├── 共享/          # Core rules and fixed terms shared by all tasks
│   ├── 任务/          # Task guides per tab (Develop / Optimize / Visualize)
│   └── 专项/          # Build plugin / Optimize plugin / Visualize / Technical solutions
├── 数据/              # Sessions, global requirements, and settings storage (created at runtime)
└── __init__.py        # Plugin entry point
```

---

## 🏗️ Architecture

NodeCraft AI uses a clean four-layer architecture:

```
┌───────────────────────────────────────────────┐
│  Presentation — frontend JS/CSS               │  Three-tab sidebar + dual themes + responsive
├───────────────────────────────────────────────┤
│  Service — aiohttp REST + WebSocket           │  Routing, auth, sync, file management
├───────────────────────────────────────────────┤
│  Intelligence — LLM + BM25 knowledge base     │  Retrieval, function calling, context compression
├───────────────────────────────────────────────┤
│  Data — local storage                         │  Sessions, global requirements, knowledge base, plugin files
└───────────────────────────────────────────────┘
```

---

## 📋 Changelog

| Date | Version | What changed |
|------|---------|--------------|
| 2027-01-01 | v0.19.2 | Security and polish: other websites can no longer use your browser to read plugin settings and keys, and plugin paths can no longer escape their folder; removed "Package plugin" — plugin projects now publish straight to GitHub; the input box saves drafts automatically, long chats can jump back to the bottom in one click, sessions show placeholders while loading, and pop-ups close with Esc; the visualization graph has clearer labels, fits the whole graph on open, and keeps the legend and help tips collapsed by default; removed the Monitor tab from Settings, the login page can be skipped, and the project check no longer falsely flags newer plugins; knowledge base adds the "Node inline editor frontend design methodology" solution |
| 2026-12-31 | v0.19.1 | Memory management simplified: Settings keeps only one "Global requirements" box (shared by all plugins, one line each), and project rules go into the plugin folder's AGENTS.md; click "记" on a chat message to save it as a global requirement or a project rule; the old plugin memory, pitfall management panel, memory feedback, and import/export were removed, and old data migrates automatically |
| 2026-12-31 | v0.19.0 | Added web page control: the AI can read, click, and type on the open ComfyUI page, read and write the current workflow, screenshot the node canvas, and read page errors; running page scripts is off by default and can be enabled in Settings |
| 2026-12-28 | v0.18.16 | The knowledge base now loads only the snippets relevant to the current task and request from a manifest (资料目录.json), combining shared rules, task guides, and topic docs in layers, so the AI finds references more accurately and uses less context |
| 2026-09-27 | v0.18.15 | Knowledge base expanded: added 4 verified UI solutions (settings persistence, capsule segmented switch, dual-UI-compatible menu button insertion, linked settings UI; 36 solutions in total) and updated docs on code quality review, rich node UI frontend development, and dynamic inputs/type matching |
| 2026-08-14 | v0.18.14 | Knowledge base expanded: added 6 verified node UI interaction solutions (linked show/hide, option enable/disable, node scaling edge padding, canvas layer height, hidden input ports), so the AI has better references for advanced node development |
| 2026-08-11 | v0.18.13 | The visualization display box no longer pops up the right-click menu or triggers copy/drag by mistake, and dragging to rotate no longer pops up the node name tooltip |
| 2026-08-10 | v0.18.12 | Fixed long replies from DeepSeek online models being cut off and interrupting the task; it now continues writing automatically |
| 2026-08-09 | v0.18.11 | Fixed mid-reply errors in some environments; new plugins created by the AI now have tidier files and a more professional README; you can always see how much memory space the AI has left at the bottom of the screen |
| 2026-08-08 | v0.18.8 | Newer Qwen models can now accept images; fixed the attachment button not responding and chat history not loading; entering a session jumps to the latest message; added a shortcut to have the AI plan before starting big projects |
| 2026-08-07 | v0.18.3 | Added a small sunrise/sunset animation to the theme toggle; the language button always shows text you can recognize so you can switch back; you can clear a single wrongly remembered item for a plugin |
| 2026-08-06 | v0.18.1 | Visualization analysis of large plugins is much faster and skips unrelated files; added one-click setup for another model provider |
| 2026-07-31 | v0.18.0 | Fixed local models repeating the same sentence in long conversations; model detection is more accurate and replies are more stable |
| 2026-07-30 | v0.17.9 | Local models can now understand audio files, and support for the newest local models was added |
| 2026-07-28 | v0.17.8 | For big tasks, the AI first lists a task checklist and ticks items off one by one, making edits more accurate, faster, and lighter on traffic; added models whose thinking process is visible and adjustable thinking depth |
| 2026-07-25 | v0.17.3 | All three views can upload attachments (up to 6), and unreadable text in the light theme was fixed |
| 2026-07-16 | v0.17.2 | Fully local now; all data stays on your own computer |
| 2026-07-09 | v0.17.1 | Creating a plugin from a template generates a tidy folder structure; task plans can be folded; the same features across the three views now work the same way |
| 2026-07-08 | v0.17.0 | Local models can now understand images; the AI's thinking process is collapsed by default and can be expanded anytime |
| 2026-07-07 | v0.16.0 | Fixed balance display and membership permission issues; the visualization view is cleaner and reference lookup is faster |
| 2026-07-06 | v0.15.0 | Shows conversation cost and balance directly; starts on the login page by default |
| 2026-07-03 | v0.14.0 | Top-up system launched: buy credits with balance, and failed top-ups are refunded automatically |
| 2026-06-30 | v0.13.0 | Simplified connecting to online AI services; no longer need to configure a key separately on your machine |
| 2026-06-22 | v0.12.0 | Local models can now make the AI do hands-on work, and a single task can get more done |
| 2026-06-21 | v0.11.0 | Login unified to RanKing account; folder selection no longer conflicts between views |
| 2026-06-20 | v0.10.0 | Each of the three views has its own session list; added buttons to free GPU memory and cancel tasks |
| 2026-06-17 | v0.9.0 | References are managed separately per view; the AI automatically learns from past pitfalls; data supports cloud sync |
| 2026-06-15 | v0.8.0 | Added dark and light themes; the interface is more refined |
| 2026-06-14 | v0.7.0 | Security issues were fully checked and fixed |
| 2026-06-13 | v0.6.0 | Established the three-view architecture; the AI can read and write plugin files directly; cloud backup supported |
| 2026-06-12 | v0.5.0 | First release; AI replies appear character by character; safer login |

---

## 🗺️ Roadmap

- ✅ Local model tool-calling adapter (text marker parsing) — done
- ✅ TF-IDF retriever for higher knowledge base accuracy — done
- ✅ Plugin template market — done
- 🔜 More knowledge base content (optimize, visualize)

---

## 📄 License

This project is open source under [GNU GPL-3.0](LICENSE).

## 🙏 Acknowledgements

- [ComfyUI](https://github.com/comfyanonymous/ComfyUI) — powerful node-based AI image generation platform
- [comfyui-custom-node-skills](https://github.com/comfyanonymous/comfyui-custom-node-skills) — source of ComfyUI custom node development knowledge

---

<p align="center">
  <b>If you find it useful, please give it a ⭐ Star!</b>
</p>