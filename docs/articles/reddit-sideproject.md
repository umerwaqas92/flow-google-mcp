Hey r/SideProject 👋

I've been using **Google Flow** (`flow.google.com`) for AI images and videos, and I wanted my agents (Claude, Cursor, etc.) to create media there too — without API keys or handing over my Google cookies.

So I built **[flow-google-mcp](https://github.com/umerwaqas92/flow-google-mcp)**: an open-source Chrome extension + local MCP server + CLI.

**What it does**
- Creates images and videos on Flow using the account and plan you already have
- Text-to-video and image-to-video (start frame or reference image via the “+” ingredients picker)
- Edits images/videos and extends videos through Flow Agent
- Exposes everything as MCP tools (`flow-mcp`) and CLI commands (`flow`)
- Saves full-quality outputs locally

**Why it's a bit different**
- **No cookie export.** The extension uses the Flow tab already open in your Chrome window. You can see its status right in the toolbar: green **ON** badge when connected, grey **OFF** when not.
- **Popup that actually helps:** live bridge/Flow tab/account/credits status, copy-ready setup commands, and an MCP snippet.
- **No surprise spending:** video shows Flow's credit estimate and respects `--max-credits`; image generation is 0 credits.
- **Reuses your project:** outputs go to the project open in your Flow tab (or your saved default/latest project) instead of creating a new project every time.
- **Local-first:** the bridge binds to `127.0.0.1` only and accepts extension connections only. No telemetry.

**Try it**

```bash
git clone https://github.com/umerwaqas92/flow-google-mcp.git
cd flow-google-mcp
npm install && npm link
```

Then load the `extension/` folder in `chrome://extensions` (Developer mode → Load unpacked), keep `flow.google.com` open and signed in, and run:

```bash
flow image "A paper boat at sunrise"
flow video "Waves at sunrise" --model omni --resolution 360p --duration 3 --max-credits 12
```

Screenshots + full setup: https://github.com/umerwaqas92/flow-google-mcp/blob/main/docs/SETUP.md

It's unofficial (not affiliated with Google) and MIT licensed. My first paid test was an Omni 360p 3s video: 640×360, 3 credits.

If you try it, tell me what breaks or what you'd want next. And a ⭐ on GitHub genuinely helps! 🙏
