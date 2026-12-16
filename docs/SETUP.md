# Setup guide — from zero to your first image & video

This guide is for a **new user** who has never installed the project before. It takes about **5 minutes**. You only need Node.js, Chrome, and a Google account that can open [flow.google.com](https://flow.google.com/).

## What you are installing

```
Terminal / AI agent
   │  flow / flow-mcp
   ▼
Local bridge (127.0.0.1:17346)  ◄──WebSocket──►  Chrome extension
                                                     │
                                                     ▼
                                      your signed-in flow.google.com tab
```

- The **CLI + MCP server** run on your computer and start the local bridge automatically.
- The **Chrome extension** reuses the Flow tab already open in your current Chrome window and drives Flow's real UI with your own session.
- No API key or password is needed. Cookies never leave Chrome.

---

## 1. Get the code

```bash
git clone https://github.com/umerwaqas92/flow-google-mcp.git
cd flow-google-mcp
```

No Git? Download the repository as a ZIP from GitHub, unzip it, and open a terminal in the `flow-google-mcp` folder.

**Requirements**

- **Node.js 20 or newer** (22+ recommended) — check with `node --version`
- **Google Chrome or Chromium 116+**
- Signed in to `https://flow.google.com/` in Chrome

---

## 2. Install the CLI

In a terminal, from the `flow-google-mcp` folder:

```bash
npm install
npm link
```

![Installing the CLI and checking flow status](images/cli-install.png)

`npm link` makes two commands available everywhere: **`flow`** (CLI) and **`flow-mcp`** (MCP server).

> If `flow: command not found` after linking, you can always run the CLI with `node bin/flow.js ...` from the project folder instead. On Windows, run the same commands in PowerShell; if linking is blocked, run `npm install -g .` instead of `npm link`.

---

## 3. Load the Chrome extension

Keep the `flow-google-mcp` folder handy — you will select its **`extension/`** subfolder.

1. In Chrome, open a new tab and go to **`chrome://extensions`**
2. Turn on **Developer mode** (toggle in the top-right corner)
3. Click **Load unpacked** (top-left)
4. Select the **`extension`** folder inside `flow-google-mcp` — the folder that directly contains `manifest.json`
5. Click **Select / Open**

![Loading the unpacked extension in chrome://extensions](images/chrome-load-extension.png)

✅ You should see **Google Flow MCP Bridge** in the extensions list with no error.

> **Important:** choose `flow-google-mcp/extension`, **not** the `flow-google-mcp` project root. If Chrome says *“Manifest file is missing or unreadable”*, it selected the wrong folder — try again and pick the `extension` subfolder.
>
> Tip: click the puzzle-piece icon in Chrome's toolbar and pin **Google Flow MCP** so you can see its status icon and open the popup easily.

### The toolbar icon tells you the connection state

![Toolbar icon: ON vs OFF](images/toolbar-icon-states.png)

| Toolbar icon | Meaning |
|---|---|
| Colored icon + green **ON** badge | The local bridge is running and connected |
| Grey icon + grey **OFF** badge | The local bridge is not running yet |

The badge updates automatically. Hover the icon to see the state in the tooltip. When it says **OFF**, just run `flow status` in your terminal (step 5).

---

## 4. Open Flow in your current Chrome window

1. Keep a tab open at **`https://flow.google.com/`** in your **current Chrome window** and sign in.
2. Open it in a project if you want new images/videos added to that project — or leave it on the home page.
3. Open the extension popup by clicking its toolbar icon.

The popup checks everything for you:

**If something is missing**, it shows a short checklist:

![Popup while setup is incomplete](images/popup-setup.png)

**When everything is connected**, it shows:

![Popup when ready](images/popup-ready.png)

The popup shows:

- **Local bridge** — Connected / Not connected
- **Flow tab** — Ready + the URL of the Flow tab being used
- **Account** — signed-in email and current credit balance
- **Switch to Flow tab** — brings the Flow tab to the front
- Copy-ready CLI commands and the MCP config snippet

No new Chrome window is opened: the extension **adopts the Flow tab you already have open** (the active Flow tab in your current window is preferred). If no Flow tab exists, it opens one background tab in the current window.

---

## 5. Start the bridge and verify

In your terminal, from anywhere:

```bash
flow status
```

The first `flow` command starts the local bridge automatically (a small Node process on `127.0.0.1:17346`). Expected output:

```
Extension:  connected (v0.1.0)
Worker tab: https://flow.google.com/project/…
Account:    you@gmail.com
Credits:    1020
Status:     ready
```

The toolbar icon turns **ON** and the popup shows **You're ready to create**.

Useful bridge commands:

```bash
flow bridge            # run the bridge in the foreground (Ctrl+C to stop)
flow bridge --status   # show bridge + extension connection
flow bridge stop       # stop a background bridge
```

> Keep Chrome open while using the CLI or an agent. If you close Chrome, the extension disconnects (`OFF`); start Chrome again and run any `flow` command.

---

## 6. Create your first image and video

### Image — 0 Flow credits, uses your daily image quota

```bash
flow image "A paper boat on a calm lake at sunrise, soft watercolor"
```

Files are saved to `~/Downloads/flow-mcp/` by default. Add `--out ./boat.jpg` to choose the exact path, or `--aspect 16:9 --count 2` to change the output.

### Video — spends Flow credits

```bash
flow video "Waves on a calm lake at sunrise, gentle camera push-in" \
  --model omni --resolution 360p --duration 3 --max-credits 12
```

`--max-credits 12` makes the command refuse to start if Flow's on-screen estimate is higher than 12 credits. Omni 1.2 Flash 360p costs 3 credits at 3s and 20 credits at 15s (x1); Veo 3.1 Lite is 720p 8s for about 10 credits.

### Image-to-video / attaching an image

```bash
# Start frame (Frames mode)
flow video "The paper boat gently rocks as ripples spread" --type frames --image ./boat.jpg

# Reference image through the "+" (Add ingredients) picker (Ingredients mode)
flow video "The camera pushes in as rain streams down the window" \
  --type ingredients --image ./window.jpg --model omni --resolution 360p --duration 3
```

![Example CLI image and video runs](images/cli-generate.png)

### Which Flow project is used?

You do **not** need to create a new project for every command. By default outputs go to:

1. the project open in your active Flow tab, else
2. the remembered worker tab's project, else
3. the saved default in `~/.flow-mcp/state.json`, else
4. your newest Flow project, else
5. a new project (only if you have none).

Pass `--project <uuid>` to target one explicitly, or `--new-project` to force a fresh project. The result shows `projectSource` so you can see where the media landed.

Run `flow --help` for every command and option.

---

## 7. Use it with an AI agent (MCP)

After `npm link`, `flow-mcp` is on your PATH. Add it to your MCP client:

**Claude Code (one line):**

```bash
claude mcp add --scope user flow -- flow-mcp
```

**Claude Desktop / Cursor / other JSON-configured clients:**

```json
{
  "mcpServers": {
    "google-flow": {
      "command": "flow-mcp"
    }
  }
}
```

**OpenCode (`opencode.json`):**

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

Ask your agent to call **`flow_status`** first. The MCP server exposes `flow_generate_image`, `flow_generate_video`, `flow_edit_image`, `flow_edit_video`, `flow_extend_video`, `flow_projects`, `flow_project_media`, `flow_download_media`, and more. Agents are instructed to ask before spending video credits.

---

## Updating & uninstalling

**Update:**

```bash
cd flow-google-mcp
git pull
npm install
```

Then reload the extension in `chrome://extensions` and restart the bridge with `flow bridge stop` (the next `flow` command starts a fresh bridge).

**Uninstall:**

```bash
npm unlink -g flow-google-mcp   # removes flow / flow-mcp commands
flow bridge stop                # if the bridge is still running
```

Then remove the extension from `chrome://extensions` and delete the project folder. Generated files stay in `~/Downloads/flow-mcp/`; you can delete them manually.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Chrome says **“Manifest file is missing or unreadable”** | You selected the project root. Load unpacked again and choose the **`extension`** subfolder that contains `manifest.json`. |
| **Toolbar icon is grey / OFF** | The local bridge is not running. Run `flow status` in a terminal; keep Chrome open. |
| Popup says **Flow tab: Not open** | Open `https://flow.google.com/` in your current Chrome window and sign in. The popup adopts an existing Flow tab automatically; if none exists, click **Open flow.google.com**. |
| `flow: command not found` | Run `npm link` again in the project folder, or use `node bin/flow.js ...`. |
| **Not signed in** / `LOGIN_REQUIRED` | Click **Switch to Flow tab** in the popup, sign in at `flow.google.com`, then check the popup again. |
| **Video button disabled / model not offered** | Some models are plan-dependent. Veo 3.1 Lite is fixed at 720p/8s; 360p and the 3–15s Length slider require `--model omni`. |
| `CREDIT_LIMIT` | Flow's quote was higher than `--max-credits` (or an agent approval exceeded `max_credits`). Nothing was generated. Raise the cap or choose a shorter duration. |
| `GENERATION_TIMEOUT` | The job may still be running. Open the Flow tab/project in Chrome to inspect; policy/credit errors appear there. |
| `UI_TIMEOUT` | Flow likely changed its web UI. Update the repository, reload the extension and retry; the error includes candidate labels for fixes. See [CONTRIBUTING.md](../CONTRIBUTING.md). |
| **Chrome needs a debugger** error | Close DevTools for the Flow tab. The extension uses `chrome.debugger` briefly for trusted clicks and file uploads. |

Still stuck? Open an issue with `flow status --json` and `flow bridge --status` output (remove anything private first). See [SECURITY.md](../SECURITY.md) for what never to share.

---

## Enjoying it?

⭐ **Don't forget to star the repository!** It helps other Flow users find the setup guide and project:

[https://github.com/umerwaqas92/flow-google-mcp](https://github.com/umerwaqas92/flow-google-mcp)
