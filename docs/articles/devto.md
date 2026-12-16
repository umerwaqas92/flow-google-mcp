Google Flow (`flow.google.com`) is one of the most fun creative tools I've used lately: Nano Banana images, Veo 3.1 Lite and Omni 1.2 Flash video, start frames, reference images, quick edit flows. But there's no public API, and I wanted my coding agent to use it with **my own account and credits** — without pasting cookies into a tool or sharing a password.

So I built **[flow-google-mcp](https://github.com/umerwaqas92/flow-google-mcp)**: a Chrome extension + local MCP server + CLI that turns the Flow tab already open in Chrome into agent tools.

- **Images:** text-to-image in Flow's manual composer (`flow image`)
- **Videos:** text-to-video, image-to-video with a start frame, and reference-image video via the "+" ingredients picker (`flow video`)
- **Image & video editing:** Edit Image, Edit Video and Extend Video through Flow Agent (`flow edit-image`, `flow edit-video`, `flow extend-video`)
- **Library:** credits, projects, project media and full-quality downloads
- **Agents:** an MCP stdio server (`flow-mcp`) for Claude Desktop, Claude Code, Cursor, OpenCode and any MCP client

![Google Flow MCP extension popup](https://raw.githubusercontent.com/umerwaqas92/flow-google-mcp/main/docs/images/popup-ready.png)

No API key. No cookie export. No password sharing.

## Why a Chrome extension?

Two reasons: **authentication** and **reCAPTCHA**.

Flow lives behind a normal Google session in the browser. Exporting cookies to Node is fragile, and Google rotates session cookies constantly. Generation requests are also protected by reCAPTCHA Enterprise, which Flow's own frontend mints for every real submit. Trying to replay those requests from a script is exactly the kind of brittle thing that breaks every week.

The extension takes a different route. It uses a Flow tab you already have open, in your current Chrome window, and drives Flow's real UI:

- It adopts the existing `flow.google.com` tab (the active Flow tab is preferred). No new browser window is opened.
- Trusted clicks and file uploads go through `chrome.debugger` on that tab only, because Flow's **Start generation** button ignores synthetic `element.click()` calls.
- Settings like Frames/Ingredients, 16:9/9:16, model, 360p/720p, Length and output count are set by clicking Flow's own controls.
- Read-only data (credits, projects, project media, signed media URLs) is fetched with Flow's own `batchexecute` calls from page context, using the page's session and CSRF token.
- The generated file is downloaded by Node directly from Flow's short-lived signed URL.

Your cookies never leave Chrome. The local bridge listens on `127.0.0.1:17346`, accepts WebSocket connections only from `chrome-extension://` origins, and stores no credentials.

## What it looks like in practice

Generate an image (0 Flow credits, uses the daily image quota):

```bash
flow image "A paper boat on a calm lake at sunrise, soft watercolor" \
  --aspect 16:9 --count 1
```

Generate a video with Omni 1.2 Flash at 360p, 3 seconds long, with a hard credit cap:

```bash
flow video "Waves on a calm lake at sunrise, gentle camera push-in" \
  --model omni --resolution 360p --duration 3 --max-credits 12
```

On my account that returned a 640×360, 3.0s MP4 and spent **3 credits**. Flow's pricing scaled with the Length slider: 4s cost 4 credits, and 15s at 360p was 20 credits. Veo 3.1 Lite at 720p/8s was 10 credits.

Image-to-video uses the **Start frame** in Frames mode:

```bash
flow video "The paper boat gently rocks as ripples spread" \
  --type frames --image ./boat.jpg --model veo-lite --max-credits 12
```

That one produced a 1280×720, 8s clip for 10 credits.

You can also attach a local image through the manual composer's **"+" (Add ingredients to the prompt box)** picker:

```bash
flow video "The camera pushes in as rain streams down the window" \
  --type ingredients --image ./window.jpg \
  --model omni --resolution 360p --duration 3
```

![Example CLI image and video runs](https://raw.githubusercontent.com/umerwaqas92/flow-google-mcp/main/docs/images/cli-generate.png)

Every command also supports `--json`, and Flow's on-screen credit estimate and the actual `creditsSpent` are returned.

## A few details I cared about

**Reuse the project I'm working in.** Early versions created a new Flow project on every call, which gets messy fast. Now `flow image` and `flow video` use the project in your active Flow tab first, then the remembered worker tab's project, then the saved default in `~/.flow-mcp/state.json`, then your newest Flow project. A new project is created only when you have none, or when you pass `--new-project`.

**Don't surprise me with spending.** Manual video generation shows `estimatedCredits` from Flow and refuses to start if it is above `--max-credits`. Quick-flow edit/extend uses Flow Agent, which pauses with an approval prompt like *"Generate 1 video, costing 24 credits?"*. The bridge sees that prompt and approves it only if the quoted cost is within `max_credits` (default cap: 50). Otherwise it rejects the request and spends nothing.

**Make setup obvious.** The extension icon shows a green **ON** badge when the local bridge is connected and a grey **OFF** badge when it is not. The popup has live status for the bridge, the adopted Flow tab, the signed-in account and the credit balance, plus copy-ready setup commands.

![Toolbar icon states](https://raw.githubusercontent.com/umerwaqas92/flow-google-mcp/main/docs/images/toolbar-icon-states.png)

**No new Chrome window.** The extension adopts the Flow tab you already have open. If none exists, it opens a background tab in your current window. The popup "Flow tab" row shows exactly which tab it is using.

## How to try it

Requirements: Node.js 20+, Chrome/Chromium 116+, and a Google account that can open Flow.

```bash
git clone https://github.com/umerwaqas92/flow-google-mcp.git
cd flow-google-mcp
npm install
npm link
```

Then:

1. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and choose the **`extension`** subfolder (not the project root).
2. Keep `https://flow.google.com/` open and signed in in your current Chrome window.
3. Run `flow status` — the first command starts the local bridge automatically.

![Installing the CLI](https://raw.githubusercontent.com/umerwaqas92/flow-google-mcp/main/docs/images/cli-install.png)

The full guide with screenshots for every step is in [docs/SETUP.md](https://github.com/umerwaqas92/flow-google-mcp/blob/main/docs/SETUP.md).

For an MCP client:

```json
{
  "mcpServers": {
    "google-flow": {
      "command": "flow-mcp"
    }
  }
}
```

## Limitations (being honest)

- This is **unofficial** and not affiliated with Google. It automates Flow's web app on your own account, so Google's terms and your Flow plan apply.
- Flow has no public API. Its DOM and internal RPC payloads can change; when that happens the tool fails with diagnostic errors instead of guessing. Updates will be needed from time to time.
- Chrome must stay open and signed in. Nothing runs when the browser is closed.
- One generation runs at a time on the shared Flow tab.
- Veo 3.1 Lite is fixed at 720p/8s. 360p/720p and the Length slider are exposed for Omni 1.2 Flash.
- Attaching images currently supports one local image per call. Multiple reference images, video/voice/character ingredients and end-frame uploads are not automated yet.

## What's next?

A few things I'm considering: multi-image ingredient attachments, end-frame uploads, a batch mode for running several prompts in one project, and better recovery messages when Flow changes its UI.

If you try it, I'd love to hear what breaks and what you'd want next. And if this saves you from writing your own browser automation, **don't forget to star the repo** — it helps other Flow users find it.

⭐ **GitHub:** https://github.com/umerwaqas92/flow-google-mcp

*Tested on macOS with Chrome 159 and Node 24. Built with Node, a Manifest V3 extension, and the official `@modelcontextprotocol/sdk`.*
