# Google Flow MCP server — flow-google-mcp (unofficial)

[![Google Flow MCP server](https://img.shields.io/badge/Google%20Flow-MCP%20server-1a73e8)](https://github.com/umerwaqas92/flow-google-mcp)
[![Chrome extension](https://img.shields.io/badge/Chrome-extension-34a853)](https://github.com/umerwaqas92/flow-google-mcp)
[![MCP](https://img.shields.io/badge/MCP-model--context--protocol-8b5cf6)](https://modelcontextprotocol.io)
[![AI agents](https://img.shields.io/badge/AI%20agents-Claude%20%7C%20Cursor%20%7C%20Codex%20%7C%20OpenCode-ff4fa3)](https://github.com/umerwaqas92/flow-google-mcp#connect-an-mcp-client)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)

**flow-google-mcp** is an unofficial **Google Flow MCP server**: a **Chrome extension + local MCP server (`flow-mcp`) + CLI (`flow`)** that lets AI agents like **Claude, Claude Code, Cursor, Codex and OpenCode** create media on **Google Flow** ([flow.google.com](https://flow.google.com/)) using your own signed-in Google account and Flow plan. It generates **Nano Banana images**, **Veo 3.1 Lite / Omni 1.2 Flash videos**, **image-to-video** clips, and edits or extends videos — with **no API key, no password sharing and no cookie export**.

- **Images (Nano Banana)**: text-to-image, image editing, image-to-image with a reference
- **Videos (Veo 3.1 Lite / Omni 1.2 Flash)**: text-to-video, image-to-video from a start frame or reference image, video editing, video extension
- **Library**: credits, projects, project media, direct full-quality downloads
- **Works with your own session**: the Chrome extension drives Flow's real UI inside the Flow tab you already have open

> Unofficial project. Not affiliated with or endorsed by Google. It automates the Flow web app on your own account, so Google's terms and your Flow plan/credits apply. Flow's internal interface can change at any time.

<p align="center">
  <img src="docs/images/popup-ready.png" width="360" alt="Google Flow MCP extension popup when connected">
</p>

> **New here?** Follow **[docs/SETUP.md](docs/SETUP.md)** — a complete step-by-step guide with screenshots for installing the CLI, loading the extension in Chrome, and creating your first image and video.

⭐ **Don't forget to star this repo if it helps you!** It helps other Flow users find the project: [github.com/umerwaqas92/flow-google-mcp](https://github.com/umerwaqas92/flow-google-mcp)

---

## Architecture

```
AI agent / terminal
   │  MCP (stdio) or CLI
   ▼
flow-mcp / flow  ──HTTP──►  local bridge (127.0.0.1:17346)
                               │  WebSocket /ext
                               ▼
                     Chrome extension (service worker)
                               │
                               ▼
                your existing Flow tab (flow.google.com)
                  ├─ trusted clicks + file uploads via chrome.debugger
                  ├─ DOM automation for the manual composer / quick flows
                  └─ in-page batchexecute RPC (cookies + Flow CSRF token)
```

- The **local bridge** is a small Node process. It starts automatically on first use and listens only on `127.0.0.1`.
- The **extension** reuses a `flow.google.com` tab already open in your current Chrome window (active Flow tab preferred). If none is open, it opens one background tab in the current window — it does not create a new window. The popup adopts that tab too, so “Flow tab” shows **Ready** instead of “Not open”, and the toolbar icon shows **ON** (green) vs **OFF** (grey) for the bridge connection.
- Media downloads use Flow's short-lived signed URLs and are saved **locally by Node**, so large files never travel over the WebSocket.
- Cookies and passwords never leave Chrome. No credentials are stored by the bridge.

---

## Quick start

### 1. Requirements

- Node.js **20 or newer** (22+ recommended)
- Google Chrome / Chromium 116+
- A Google account signed in to `https://flow.google.com/` with Flow access

### 2. Install the CLI

```bash
git clone https://github.com/umerwaqas92/flow-google-mcp.git
cd flow-google-mcp
npm install
npm link
```

`npm link` puts **`flow`** (CLI) and **`flow-mcp`** (MCP server) on your PATH. If you prefer not to link globally, every command also works as `node bin/flow.js ...` / `node bin/flow-mcp.js`.

![Installing the CLI and checking flow status](docs/images/cli-install.png)

### 3. Load the extension in Chrome

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** (top left)
4. Select the **`extension`** subfolder inside this project:
   `/path/to/flow-google-mcp/extension` — **not** the project root
5. Keep Chrome open and signed in at `https://flow.google.com/`

![Loading the unpacked extension in chrome://extensions](docs/images/chrome-load-extension.png)

> Selecting the project root shows *“Manifest file is missing or unreadable”*. The correct folder is the one that directly contains `manifest.json`.

### 4. Check the toolbar icon and popup

The extension icon shows the bridge state at a glance: colored icon + green **ON** badge when connected, grey icon + **OFF** badge when not connected.

![Toolbar icon states: connected vs not connected](docs/images/toolbar-icon-states.png)

Open the Flow tab in your **current Chrome window** and sign in. Then click the extension icon in the toolbar. The popup detects the already-open Flow tab automatically (it does not open a new window) and shows live status:

| Setup incomplete | Ready to create |
|---|---|
| ![Popup while setup is incomplete](docs/images/popup-setup.png) | ![Popup when ready](docs/images/popup-ready.png) |

### 5. Start the bridge and verify

No daemon setup is needed — any CLI or MCP command starts the local bridge automatically.

```bash
flow status
```

You should see something like:

```
Extension:  connected (v0.1.0)
Worker tab: https://flow.google.com/
Account:    you@gmail.com
Credits:    1020
Status:     ready
```

### 6. Create media

```bash
# Image (0 Flow credits, uses daily image quota)
flow image "A cozy reading nook by a rainy window, warm lamp light, photorealistic" \
  --aspect 16:9 --count 1 --out ./nook.jpg

# Image-to-image edit (0 Flow credits, image quota)
flow edit-image "Turn it into a soft watercolor painting with pastel colors" \
  --image ./nook.jpg --out ./nook-watercolor.jpg

# Text-to-video (SPENDS CREDITS; sits behind a credit cap)
flow video "Slow cinematic drone shot over a misty pine forest at sunrise" \
  --model veo-lite --aspect 16:9 --max-credits 12 --out ./forest.mp4

# Image-to-video from a local start frame (SPENDS CREDITS)
flow video "Slow cinematic push-in as rain streams down the window" \
  --image ./nook.jpg --model veo-lite --max-credits 12 --out ./nook-motion.mp4

# Edit a local video with Flow Agent (SPENDS CREDITS)
flow edit-video "Make the colors warmer and add a gentle film grain" \
  --video ./clip.mp4 --out ./clip-edited.mp4

# Extend a local video (SPENDS CREDITS)
flow extend-video "The camera pans up to reveal a sunrise over the mountains" \
  --video ./clip.mp4 --out ./clip-extended.mp4
```

Every command accepts `--json` for machine-readable output. Run `flow --help` for the full reference.

![Example CLI image and video runs](docs/images/cli-generate.png)

---

## Connect an MCP client

The MCP server is `bin/flow-mcp.js` (stdio transport). It lists these tools:

| MCP tool | What it does | Credits |
|---|---|---|
| `flow_status` | Bridge, extension, worker tab, signed-in account and balance | – |
| `flow_credits` | Current Flow credit balance | – |
| `flow_projects` | List Flow projects | – |
| `flow_create_project` | Create an empty project | – |
| `flow_project_media` | List items/media in a project | – |
| `flow_download_media` | Download a media item by `mediaId` | – |
| `flow_generate_image` | Generate image(s) in Flow's manual composer | 0 (image quota) |
| `flow_generate_video` | Text-to-video or image-to-video (`image_path`) | **Yes** (default ≈10) |
| `flow_edit_image` | Edit an uploaded image with Flow Agent | 0 (image quota) |
| `flow_edit_video` | Edit an uploaded video with Flow Agent | **Yes** (agent picks model) |
| `flow_extend_video` | Extend an uploaded video with Flow Agent | **Yes** (agent picks model) |

> After `npm link`, `flow-mcp` is on your PATH. If you skipped `npm link`, replace `"command": "flow-mcp"` with `"command": "node", "args": ["/absolute/path/to/flow-google-mcp/bin/flow-mcp.js"]`.

### Claude Code

```bash
claude mcp add --scope user flow -- flow-mcp
```

### Claude Desktop / Cursor / other JSON-configured clients

```json
{
  "mcpServers": {
    "google-flow": {
      "command": "flow-mcp"
    }
  }
}
```

### OpenCode

Add to your `opencode.json` (or global config):

```json
{
  "mcp": {
    "google-flow": {
      "type": "local",
      "command": ["flow-mcp"],
      "enabled": true
    }
  }
}
```

Keep Chrome open with the extension loaded while an agent is using Flow. The MCP server starts the local bridge automatically and tells agents to call `flow_status` first and to ask before spending video credits.

---

## Tools & options

### Images — manual composer (`flow image` / `flow_generate_image`)

| Option | Values | Default |
|---|---|---|
| `--prompt` | text | required |
| `--aspect` | `8:1`, `4:1`, `21:9`, `16:9`, `3:2`, `4:3`, `5:4`, `1:8`, `1:4`, `9:16`, `2:3`, `3:4`, `4:5`, `1:1` | keep Flow's current setting |
| `--model` | `nano3`, `nano2`, `nano2-lite` | keep Flow's current model |
| `--thinking` | `low`, `medium`, `high` | keep Flow's current level |
| `--count` | 1–4 | 1 |
| `--project` | existing project UUID; also becomes the saved default | reuse the project open in your Flow tab, else saved default, else newest project |
| `--new-project` | force creating a fresh Flow project | off (reuse current project) |
| `--out` | file path (single result) or directory (multiple) | `~/Downloads/flow-mcp` |

Images spend **0 credits** and count against your Flow daily image quota. Typical time: 20–60 seconds.

### Project reuse (no new project on every call)

`flow image`, `flow video`, and the matching MCP tools reuse a project in this order:

1. **`project_id`** passed explicitly (also saved as the default)
2. **The Flow project open in your active Flow tab** — if your active tab is `https://flow.google.com/project/<uuid>`, that project is used and remembered
3. **Remembered worker tab's project** (if the Flow tab is on a project page)
4. **Saved default project** in `~/.flow-mcp/state.json`
5. **Newest project** in your Flow account
6. Only if you have no Flow projects at all: create a new project titled from the prompt

Use `--new-project` (CLI) or `"new_project": true` (MCP) to force a fresh project, or `flow create-project "Title"` to create one explicitly. The result includes `projectId`, `projectTitle`, `projectSource` (`current_flow_tab`, `worker_tab`, `saved_default`, `latest_project`, `explicit`, or `new_project`) and the output file paths. Existing project media is never touched; new outputs are simply added to it.

### Videos — manual composer (`flow video` / `flow_generate_video`)

| Option | MCP tool field | Values | Default |
|---|---|---|---|
| prompt | `prompt` | text | required |
| `--image` | `image_path` | local PNG/JPG/WebP path. With `--type frames` it is uploaded as the **Start frame** (image-to-video). With `--type ingredients` it is uploaded through the **“+” (Add ingredients to the prompt box)** picker as a reference ingredient. | no image: prompt-only (Ingredients) |
| `--type`, `--video-type` | `video_type` | `ingredients` (prompt-only) or `frames` (start-frame mode; needs `image_path`) | `ingredients` without image, `frames` with image |
| `--aspect` | `aspect` | `16:9`, `9:16` | `16:9` |
| `--model` | `model` | `veo-lite` (Veo 3.1 Lite) or `omni` (Omni 1.2 Flash) | `veo-lite` |
| `--resolution` | `resolution` | `360p` or `720p` (Omni supports both; Veo 3.1 Lite is fixed at `720p`) | `360p` for Omni, `720p` for Veo Lite |
| `--duration`, `--length` | `duration_seconds` | Length in seconds: Omni 1.2 Flash Length slider **3–15s**; Veo 3.1 Lite fixed at 8s | keep Flow's current Length for Omni; 8s for Veo Lite |
| `--count` | `count` | 1–4 | 1 |
| `--max-credits` | `max_credits` | integer; refuse to start if Flow's on-screen estimate is higher | none |
| `--timeout-ms` | `timeout_ms` | milliseconds | 600000 (10 min) |
| `--project` | `project_id` | existing project UUID | reuse the project open in your Flow tab, else saved default, else newest project |
| `--new-project` | `new_project` | force a fresh project for this run | off (reuse current project) |
| `--out` | `out` | file path or directory | `~/Downloads/flow-mcp` |

All of Flow's manual video settings shown in its settings panel are available from both the CLI and MCP: **Video type** (Frames / Ingredients), **Aspect ratio** (16:9 / 9:16), **Model** (Veo 3.1 Lite / Omni 1.2 Flash), **Resolution** (360p / 720p), **Length** (Omni slider 3–15s) and **Output count** (x1–x4). The result includes `videoType`, `resolution`, `durationSeconds`, `estimatedCredits` (Flow's on-screen quote), `creditsSpent` and the new balance.

Observed Flow pricing at the time of writing (x1, 360p, Omni 1.2 Flash): 3s = **3 credits**, 4s = **4 credits**, 7s = **7 credits**, 11s = **12 credits**, 15s = **20 credits**; **Veo 3.1 Lite** 720p 8s = **10 credits**. Credits scale with length and output count. Use `--max-credits` as a guard. Video runs typically take 1–4 minutes.

```bash
# 9:16, 360p, Omni 1.2 Flash, 15-second Length, one output (about 20 credits)
flow video "A red paper boat drifting on a calm lake at sunrise" \
  --type ingredients --aspect 9:16 --model omni --resolution 360p --duration 15 \
  --count 1 --max-credits 20 --out ./boat-9x16.mp4
```

### Image editing (`flow edit-image` / `flow_edit_image`)

Uses Flow's **Edit Image** quick flow: uploads your local image, applies your textual edit with Flow Agent, and returns the edited image(s). 0 credits, uses image quota. Typical time: 30–60 seconds.

### Video editing & extension (`flow edit-video`, `flow extend-video`)

Uses Flow's **Edit Video** / **Extend Video** quick flows: uploads your local video, sends your prompt to Flow Agent, and returns the generated video(s). Flow Agent pauses with an approval prompt such as *"Generate 1 video, costing 24 credits?"*; the bridge **approves it automatically only when the cost is within `--max-credits`** (MCP `max_credits`; default cap **50 credits**) and rejects it with a `CREDIT_LIMIT` error otherwise. The result reports `estimatedCredits` (the approved agent quote), `creditsSpent` and the new balance. Ask the user before invoking these from an agent. Typical time: 1–5 minutes.

Supported upload types: `.mp4`, `.m4v`, `.mov`, `.3gp`, `.avi`.

### Library commands

```bash
flow credits
flow projects --limit 20
flow create-project "Campaign assets"
flow media <project_id>
flow download <media_id> --out ./clip.mp4 --kind video
```

`flow media` prints each item's `mediaId`, caption, type and dimensions, followed by any extra uploaded media in the project. `flow download` picks the full-quality signed URL from Flow and saves it locally.

---

## How it works (technical)

1. **Worker tab.** The extension reuses the `flow.google.com` tab already open in your current Chrome window (the active Flow tab is preferred). If no Flow tab exists, it opens one background tab in the current window; a separate window is only a last-resort fallback when Chrome has no normal window. The popup and `flow status` adopt the same tab, so an open Flow tab is detected immediately.
2. **Trusted input.** Flow's *Start generation* button ignores synthetic DOM clicks (`el.click()`), so the extension uses `chrome.debugger` (`Input.dispatchMouseEvent`) on the worker tab only. It attaches just before clicking and detaches itself after 20 seconds idle. The same mechanism intercepts the file chooser (`Page.setInterceptFileChooserDialog` + `DOM.setFileInputFiles`) so local images and videos upload without opening a native dialog.
3. **Settings & composer.** The content script clicks Flow's own settings controls (mode, aspect, model, resolution, thought level, count), writes the prompt into Flow's ProseMirror editor, and toggles Flow Agent off for manual generation.
4. **RPC reads.** Session-bound reads use `batchexecute` from page context with the page's own `WIZ_global_data` CSRF token (`SNlM0e`) and cookies:
   - `nzlxg` — credit balance
   - `UpteDb` — project listing
   - `jHPbke` — create project
   - `Zzl0ze` — project items & media records
   - `as29s` — signed media URL for a `mediaId` (`flow-content.google/image/...` or `/video/...`)
5. **Polling & download.** After generation, the bridge polls `Zzl0ze` for new item media, resolves each via `as29s`, and downloads the full file directly from the signed URL in Node (no cookies required). The default output directory is `~/Downloads/flow-mcp`.
6. **Quick flows.** Edit Image / Edit Video / Extend Video automate Flow's homepage quick actions: open the quick flow, upload through the trusted file chooser, type the prompt, click *Start generation*, wait for the project page, poll new outputs and download them.

The `debugger` permission is used only on the Flow worker tab. Chrome shows its standard "… started debugging this browser" infobar on that tab while a click/upload is in progress. If the tab is minimized, the extension restores it (without focusing it) for the duration of trusted input.

---

## Security & privacy

- The bridge binds **only** to `127.0.0.1:17346`; it is not reachable from other machines.
- The WebSocket endpoint `/ext` accepts only `chrome-extension://` origins.
- HTTP endpoints reject browser-origin requests, so random web pages cannot drive your Flow account.
- No cookies, tokens, passwords or account secrets are written to disk or returned to the MCP client. Account email and balance are returned only for status.
- Since this is an unofficial automation of Flow's web app, review Google's terms and your account's acceptable-use requirements before heavy use. Video generation spends real Flow credits.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Manifest file is missing or unreadable` when loading | You selected the project root. Select the **`extension`** subfolder (it must end in `/extension` and contain `manifest.json`). |
| `Extension is not connected` | Load/reload the extension at `chrome://extensions`, keep Chrome open, then run `flow status`. If the bridge was just restarted, wait a couple of seconds. |
| `LOGIN_REQUIRED` / Status says sign-in required | Open the extension popup and click **Open Flow worker tab in front**, sign in to `flow.google.com`, then retry. |
| Worker tab is ready but commands time out | Bring the worker tab to the front via the popup and check for a Flow dialog (policy, credit, upload terms, model unavailable). Run `flow bridge` in a terminal to watch logs, or check the bridge `/health`. |
| `GENERATION_TIMEOUT` | Generation may still be running in Flow. Open the worker tab/project page to inspect; the error includes a `pageTail` from the Flow page. |
| `UI_TIMEOUT` waiting for an element | Flow likely changed its UI. The error includes `details` with candidate labels. Reload the extension and retry; if it persists, inspect the worker tab. |
| Bridge stuck or stale after code edits | `flow bridge stop`, reload the extension, then run any `flow` command again (it auto-starts a fresh bridge). |
| Chrome DevTools or another debugger is open on the worker tab | Trusted clicks need `chrome.debugger`; close DevTools for the worker tab and retry. |

### Development helpers

While the bridge is running you can talk to the extension directly:

```bash
# Bridge/extension status
curl -s http://127.0.0.1:17346/health

# Reload the unpacked extension from disk (reloads attached Flow worker tabs)
curl -s -X POST http://127.0.0.1:17346/api/ext \
  -H 'content-type: application/json' -d '{"op":"reload"}'

# Read the worker page state
curl -s -X POST http://127.0.0.1:17346/api/ext \
  -H 'content-type: application/json' -d '{"op":"ui","action":"state"}'
```

Run the test suite (unit tests + bridge/mock-extension integration test):

```bash
npm test
```

### Project layout

```
flow-google-mcp/
├── extension/            # Load this folder unpacked in Chrome
│   ├── manifest.json
│   ├── background.js     # WebSocket, Flow tab adoption, debugger input, toolbar ON/OFF badge
│   ├── content/page.js   # MAIN world batchexecute bridge
│   ├── content/relay.js  # DOM automation in the page
│   ├── icons/            # Toolbar icons (connected / not connected)
│   └── popup.html/.css/.js
├── src/
│   ├── bridge.js         # Local HTTP + WebSocket hub, tool dispatch
│   ├── flows.js          # High-level generation/read workflows
│   ├── flow-parsers.js   # Parsers for Flow's positional RPC payloads
│   ├── mcp.js            # MCP server (stdio)
│   ├── cli.js            # `flow` CLI
│   ├── ext-client.js     # Bridge client / auto-start
│   ├── config.js
│   └── errors.js
├── bin/flow.js, bin/flow-mcp.js
├── docs/
│   ├── SETUP.md          # Step-by-step new-user guide
│   └── images/           # Setup screenshots used in README + guide
├── test/                 # node --test suites
├── CONTRIBUTING.md
├── SECURITY.md
├── LICENSE
└── README.md
```

---

## Google Flow MCP server — FAQ

### Is there an MCP server for Google Flow?
Yes. **flow-google-mcp** is an open-source, unofficial **MCP server for Google Flow** (`flow.google.com`). It runs locally (`flow-mcp`, stdio transport) and exposes Flow actions as MCP tools any MCP client can call — Claude Desktop, Claude Code, Cursor, Codex, OpenCode or your own agent. A Chrome extension connects the server to your signed-in Flow tab, and nothing is sent to a third-party server.

### Does Google Flow have a public API?
No. Google Flow has no public API, so this project drives the real Flow web app in your Chrome window instead of replaying hidden endpoints or asking for cookies. Generations run on your own Flow plan and credits, and account protections / reCAPTCHA stay intact.

### How is this different from other Google Flow MCP servers?
- **No cookie export or password sharing:** API-style tools often ask you to paste Google cookies into a script; here the extension uses the Flow tab already open in Chrome.
- **Chrome extension, not a separate browser:** it adopts your existing `flow.google.com` tab — no new browser window and no Playwright profile to sign in again.
- **Localhost-only bridge:** the bridge listens on `127.0.0.1:17346` and accepts extension connections only.
- **Credit guardrails:** video commands show Flow's estimate and respect `--max-credits`; Flow Agent approvals are auto-accepted only within your cap.
- **MCP + CLI in one:** use `flow-mcp` from an agent or `flow` from a terminal (`flow image`, `flow video`, `flow edit-image`, `flow edit-video`, `flow extend-video`).

### How do I connect Google Flow to Claude, Claude Code, Cursor, Codex or OpenCode?
Install the package, load the unpacked extension once, then add the `flow-mcp` stdio server to your client's MCP config. Ready-to-paste configs for Claude Code, Claude Desktop, Cursor and OpenCode are in [Connect an MCP client](#connect-an-mcp-client); the full walkthrough with screenshots is in [docs/SETUP.md](docs/SETUP.md).

### Can it generate Nano Banana images and Veo / Omni videos?
Yes. Images use Flow's Nano Banana model (0 Flow credits, daily image quota). Video supports Veo 3.1 Lite (720p, 8s) and Omni 1.2 Flash (360p/720p, 3–15s), with 16:9 or 9:16 aspect ratio, an optional start frame or reference image (image-to-video), and 1–4 outputs. Video generation spends Flow credits and is capped by `--max-credits`.

### Do I need an API key or to export cookies?
No API key and no cookie export. The extension works inside your real Chrome session; cookies and passwords never leave Chrome.

### Is flow-google-mcp free and open source?
Yes — MIT licensed. It is an independent, unofficial project and is not affiliated with or endorsed by Google. Google Flow's terms and your Flow plan/credits apply.

### Where can I see it in action?
- Launch video: https://youtu.be/2IVNDy86uj4
- Write-up: [Turn Google Flow into an MCP server with a Chrome extension (no API key)](https://dev.to/umerwaqas92/turn-google-flow-into-an-mcp-server-with-a-chrome-extension-no-api-key-3eic)
- Setup guide with screenshots: [docs/SETUP.md](docs/SETUP.md)

## Contributing & open source

Contributions are welcome! This project is released under the [MIT License](LICENSE).

- **New user setup with screenshots:** [docs/SETUP.md](docs/SETUP.md)
- **Development setup, architecture, design rules, PR checklist:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Security model and how to report a vulnerability privately:** [SECURITY.md](SECURITY.md)
- **Tests:** `npm test`

When Flow changes its UI or internal payloads, please open an issue with the error code/details and a screenshot of the Flow tab (never include cookies, tokens or signed URLs).

---

## Limitations

- Flow has no public API; this project uses its web UI and internal RPCs. Google can change payloads or DOM at any time. The parser and UI errors are designed to fail loudly with diagnostic details instead of guessing.
- One generation runs at a time on the shared worker tab; concurrent tool calls are not parallelised.
- Manual video settings expose video type (Ingredients / Frames), aspect, model, resolution (360p / 720p), Length (Omni 3–15s) and count. Veo 3.1 Lite is fixed at 720p 8s. One local image can be attached per call via `image_path`: as the Start frame in Frames mode, or as a reference ingredient through the “+” picker in Ingredients mode. Multiple ingredients, video/voice/character ingredients and End-frame or multi-reference uploads are not automated yet.
- Quick-flow video edit/extend cost is chosen by Flow Agent; the bridge sees it only when Flow Agent asks for approval (`estimatedCredits`). The default `max_credits` cap is 50, and requests above it are rejected before any credits are spent.
- Uploading a video for quick flows depends on Flow's upload size limits and may require accepting Flow's upload terms once in the worker tab.
- Chrome must remain open with the extension loaded. A closed browser or signed-out session cannot be driven.

### Prior art & credits

The RPC ids, payload shapes and Flow record layouts were verified against the live `flow.google.com` app and informed by public community documentation, especially the MIT-licensed [gflow-cli](https://github.com/ffroliva/gflow-cli) wire-protocol docs and experiments, and the Chrome-extension bridge pattern demonstrated by [qDeizer/flow-mcp](https://github.com/qDeizer/flow-mcp).

## Support the project

If this project saves you time, please **star the repository** and share it with others:

⭐ [https://github.com/umerwaqas92/flow-google-mcp](https://github.com/umerwaqas92/flow-google-mcp)

Website: [umerwaqas92.github.io/flow-google-mcp](https://umerwaqas92.github.io/flow-google-mcp/) · Launch posts and write-ups: [docs/articles/README.md](docs/articles/README.md).

## License

MIT — see [LICENSE](LICENSE). This is an independent, unofficial project and is not affiliated with or endorsed by Google.
