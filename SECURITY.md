# Security policy

Google Flow MCP is a local-first automation tool. Please help keep it safe for everyone who runs it with their own Google account.

## How the project handles access

- The local bridge listens only on `127.0.0.1:17346` and is not exposed to the network.
- The WebSocket endpoint `/ext` accepts `chrome-extension://` origins only.
- The Chrome extension uses the user's existing browser session on `flow.google.com`. Passwords, cookies and CSRF tokens are never sent to the MCP client, stored on disk, or logged.
- The `chrome.debugger` permission is used only on the Flow worker tab to send trusted clicks and file uploads.
- Account email and credit balance are returned only to the local popup/CLI for status display.
- No telemetry is collected.

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Use the repository's private vulnerability reporting / GitHub Security Advisory feature, or contact the maintainer directly.

Include:
- a short description and impact,
- steps to reproduce,
- affected version (`package.json` and `extension/manifest.json`),
- any suggested fix.

## What not to share

When filing any bug report, never paste:
- cookies or `Authorization` headers,
- CSRF/`at` tokens or full signed media URLs,
- Google account passwords or verification codes,
- personal prompts or media you do not want public.

`flow status --json` and `flow bridge --status` are safe starting points for diagnostics, but review their output before posting.
