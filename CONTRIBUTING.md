# Contributing

Thanks for helping improve Google Flow MCP! This is an unofficial, community-maintained project. Flow's web UI and internal APIs change often, so small focused fixes and clear bug reports are especially valuable.

## Ways to help

- Report setup problems or UI/API breakage with clear reproduction steps.
- Improve the extension popup, docs, screenshots, and error messages.
- Add support for more Flow video settings (under **Development** below).
- Test on different operating systems and Chrome versions.

## Development setup

Requirements: Node.js 20+, Google Chrome / Chromium 116+, and a Google account with Flow access.

```bash
git clone <your-fork-url> flow-google-mcp
cd flow-google-mcp
npm install
npm test
```

Load the unpacked extension from the **`extension/`** subfolder in `chrome://extensions` (Developer mode → Load unpacked). Keep a signed-in `https://flow.google.com/` tab open in Chrome.

Useful commands:

```bash
node bin/flow.js bridge          # run the local bridge in the foreground
node bin/flow.js status          # bridge + extension + account + credits
node bin/flow.js --help          # CLI reference
npm test                         # unit tests + bridge/mock-extension test
```

After editing extension files:

1. Open the extension popup → run `curl -s -X POST http://127.0.0.1:17346/api/ext -H 'content-type: application/json' -d '{"op":"reload"}'` (reloads the unpacked extension and attached Flow tabs), **or** click the reload icon on the extension card in `chrome://extensions`.
2. If you changed files under `src/`, stop/restart the bridge: `node bin/flow.js bridge stop`, then run any `flow` command again.

## Project layout

```
extension/            Chrome MV3 extension (load this folder unpacked)
  background.js       WebSocket, tab adoption, debugger clicks/uploads, toolbar badge
  content/page.js     MAIN-world batchexecute bridge
  content/relay.js    DOM automation + settings/pickers
  popup.*             Toolbar popup UI
src/
  bridge.js           local HTTP + WebSocket hub
  flows.js            high-level generation/library workflows
  flow-parsers.js     parsers for Flow RPC payloads
  mcp.js              MCP stdio server
  cli.js              flow CLI
  ext-client.js       bridge client + auto-start
docs/                 setup guide and screenshots
test/                 node --test suites
```

## Design rules

- Keep the bridge local-only (`127.0.0.1`) and reject non-extension WebSocket origins.
- Never store or transmit cookies, CSRF tokens, passwords, or full signed media URLs in logs/docs.
- Do not bypass Flow's UI protections or reCAPTCHA; the extension clicks Flow's real controls and lets Flow create its own requests.
- Reuse the signed-in Flow tab and current/default Flow project unless `--new-project` / `new_project` is passed.
- Fail with helpful, typed errors (`FlowError` codes such as `UI_TIMEOUT`, `BAD_OPTION`, `CREDIT_LIMIT`) rather than guessing.
- Keep the popup compact enough for Chrome's popup window and make status understandable without opening DevTools.

## Pull requests

1. Fork and create a topic branch.
2. Keep changes focused; update `README.md` / `docs/SETUP.md` when user-facing behavior changes.
3. Run `npm test` and `node --check` on changed JS files.
4. Describe what you tested and include Flow credits spent, if any live video tests were run.
5. For UI changes, attach before/after screenshots if possible.

## Reporting UI/API drift

Flow changes its web app often. A good bug report includes:

- `flow status --json` (review it first — remove anything you do not want public),
- `flow bridge --status`,
- extension + Node versions,
- the command and `error.code` / `details` from the failure,
- a screenshot of the Flow tab if a button or panel moved.

Do **not** include secrets or signed media URLs. See [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the MIT License in [LICENSE](LICENSE).
