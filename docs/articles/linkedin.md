I just open-sourced **flow-google-mcp** — a Chrome extension + local MCP server + CLI that lets AI agents create images and videos on Google Flow (flow.google.com) using your own signed-in account.

Google Flow has no public API. Exporting cookies is brittle and unsafe, and generation is protected by reCAPTCHA. So instead of replaying hidden endpoints, the extension drives Flow's real UI in a tab you already have open — while read-only data (credits, projects, media, signed download URLs) comes from Flow's own page-context RPC.

What it does:
• Images (Nano Banana) — 0 credits
• Video with Veo 3.1 Lite / Omni 1.2 Flash: Ingredients or Frames, 16:9 / 9:16, 360p / 720p, Length 3–15s, count 1–4
• Image-to-video: start frame or “+” ingredients reference image
• Edit image / edit video / extend video via Flow Agent
• MCP server (`flow-mcp`) for Claude Desktop, Cursor, Claude Code, OpenCode — plus a CLI (`flow`)
• Credit caps, project reuse, no cookie export, localhost-only bridge

Tested: Omni 360p 3s → 640×360 MP4 for 3 credits; Veo 3.1 Lite image-to-video 720p 8s → 10 credits.

It's MIT licensed and unofficial (not affiliated with Google).

Repo: https://github.com/umerwaqas92/flow-google-mcp
Setup guide with screenshots: https://github.com/umerwaqas92/flow-google-mcp/blob/main/docs/SETUP.md

If you try it, I'd love your feedback — and a ⭐ on GitHub helps others find it.

#MCP #AIAgents #GoogleFlow #OpenSource #ChromeExtension #AIVideo #GenerativeAI
