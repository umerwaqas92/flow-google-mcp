Hi r/mcp — I built an unofficial MCP server for **Google Flow** (`flow.google.com`) and wanted to share it.

**The problem:** Flow has no public API. Most automation either exports your Google cookies (fragile and sketchy) or tries to replay hidden requests, which breaks because generation is protected by reCAPTCHA. I wanted my agent to use Flow with my own account and credits, without handing over cookies.

**What I built — [flow-google-mcp](https://github.com/umerwaqas92/flow-google-mcp):**

- **Chrome extension** adopts the `flow.google.com` tab already open in your current window (active Flow tab preferred). No new window, no cookie export. Toolbar icon shows **ON** / **OFF**; popup shows live bridge, Flow tab, account and credit status.
- **Local bridge** on `127.0.0.1:17346` exposes an MCP stdio server (`flow-mcp`) + CLI (`flow`).
- **Tools:** `flow_generate_image`, `flow_generate_video`, `flow_edit_image`, `flow_edit_video`, `flow_extend_video`, `flow_projects`, `flow_project_media`, `flow_download_media`, `flow_status`, `flow_credits`.

**How it works:**
- Generation goes through Flow's **real UI** (trusted clicks/uploads via `chrome.debugger`), so Flow's own frontend handles its tokens and reCAPTCHA.
- Reads (credits, projects, project media, signed download URLs) use Flow's `batchexecute` RPC from page context with the page's session. Node downloads the file from the signed URL.
- Video settings exposed: **Ingredients / Frames, 16:9 / 9:16, Veo 3.1 Lite or Omni 1.2 Flash, 360p / 720p, Length 3–15s (Omni), count 1–4**.
- Image attachment: start frame via Frames mode, or a local image through the **“+” Add ingredients** picker in Ingredients mode.
- **Project reuse:** active Flow tab's project → remembered project → saved default → newest project → new project only if none exists (or `--new-project`).
- **Cost guardrails:** images are 0 credits; video shows Flow's estimate and respects `--max-credits`; Flow Agent approvals are auto-accepted only if within `max_credits` (default cap 50).
- No cookies, tokens or passwords are stored or sent to MCP clients.

**Quick tests on my account:**
- Omni 1.2 Flash, 360p, 3s, 16:9 → 640×360 MP4, **3 credits**
- Omni 1.2 Flash, 360p, 4s → **4 credits**; 15s 360p = 20 credits
- Veo 3.1 Lite image-to-video, 720p 8s → 1280×720 MP4, **10 credits**

**Setup (about 5 minutes):**

```bash
git clone https://github.com/umerwaqas92/flow-google-mcp.git
cd flow-google-mcp
npm install
npm link
```

Load the `extension/` subfolder via `chrome://extensions` → Developer mode → **Load unpacked**, keep `flow.google.com` open and signed in, then run `flow status`.

MCP config:

```json
{
  "mcpServers": {
    "google-flow": { "command": "flow-mcp" }
  }
}
```

- **Repo:** https://github.com/umerwaqas92/flow-google-mcp
- **Setup guide + screenshots:** https://github.com/umerwaqas92/flow-google-mcp/blob/main/docs/SETUP.md
- **Longer write-up:** https://dev.to/umerwaqas92/turn-google-flow-into-an-mcp-server-with-a-chrome-extension-no-api-key-3eic

**Caveats:** unofficial and not affiliated with Google; Flow UI changes can break selectors; Chrome must stay open; one generation at a time; one image attachment per call for now. MIT licensed.

I'd love feedback from MCP folks: what would make this more useful in your agent workflows? And if it's useful, a ⭐ on the repo helps a lot.
