import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = 17398;
const MEDIA_PORT = 17397;
const BASE = `http://127.0.0.1:${PORT}`;
const MEDIA_BASE = `http://127.0.0.1:${MEDIA_PORT}`;
const PID = '55edd618-9976-4051-b746-a14f9f3b9caa';
const IMG_ID = '112336eb-f54a-48ab-b0bd-e177989d02a6';
const VID_ID = '01b39a15-04c8-4bdd-afd7-ceaad2ed1022';
const WF_ID = '43c354d5-2735-4234-a383-fa844e274074';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHealth(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return await r.json();
    } catch { /* retry */ }
    await sleep(120);
  }
  throw new Error('bridge did not become healthy');
}

async function api(tool, args = {}) {
  const r = await fetch(`${BASE}/api/call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-flow-mcp': '1' },
    body: JSON.stringify({ tool, args }),
  });
  return { status: r.status, body: await r.json() };
}

test('bridge + mock extension: status, reads, downloads', async (t) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-mcp-test-'));
  const mediaServer = http.createServer((req, res) => {
    if (req.url.startsWith('/image/')) {
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      res.end(Buffer.from('FAKE-JPEG-BYTES'));
    } else if (req.url.startsWith('/video/')) {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      res.end(Buffer.from('FAKE-MP4-BYTES'));
    } else {
      res.writeHead(404); res.end('no');
    }
  });
  await new Promise((resolve) => mediaServer.listen(MEDIA_PORT, '127.0.0.1', resolve));

  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'bridge.js')], {
    cwd: ROOT,
    env: { ...process.env, FLOW_MCP_PORT: String(PORT), FLOW_OUTPUT_DIR: outDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let bridgeLog = '';
  child.stdout.on('data', (d) => { bridgeLog += d; });
  child.stderr.on('data', (d) => { bridgeLog += d; });

  t.after(async () => {
    try { await fetch(`${BASE}/api/shutdown`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); } catch { /* ignore */ }
    await sleep(200);
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
    await new Promise((resolve) => mediaServer.close(resolve));
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  await waitForHealth();
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ext`, { headers: { Origin: 'chrome-extension://mocktest' } });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.send(JSON.stringify({ kind: 'hello', role: 'extension', version: '0.1.0-mock' }));

  const state = {
    url: 'https://flow.google.com/',
    title: 'Google Flow - Mock',
    headings: ['Flow MCP Test'],
    heading: 'Flow MCP Test',
    dialogHeadings: [],
    projectId: PID,
    signedIn: true,
    loginPage: false,
    hasSettingsTrigger: true,
    agentToggle: true,
    agentPressed: false,
    settingsOpen: false,
    editor: { found: true, text: '', tag: 'div', aria: 'What do you want to create?' },
    quickFlowOpen: false,
    start: { found: true, kind: 'manual', disabled: false },
    frameStartEmpty: false,
    uploadAttached: false,
    uploading: false,
    readyState: 'complete',
    bodyTail: 'mock page',
  };

  const sendResult = (id, result) => ws.send(JSON.stringify({ id, ok: true, result }));
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.kind === 'hello') return;
    const { id, op } = msg;
    try {
      if (op === 'info') {
        sendResult(id, { version: '0.1.0-mock', wsStatus: 'connected', worker: { tabId: 1, windowId: 1, url: 'https://flow.google.com/', title: 'Google Flow - Mock', relayConnected: true }, debuggerAttached: false, relayTabs: [] });
      } else if (op === 'navigate') {
        state.url = msg.url;
        sendResult(id, { tabId: 1, windowId: 1, url: msg.url, created: false, navigated: true });
      } else if (op === 'ui') {
        if (msg.action === 'state') sendResult(id, state);
        else if (msg.action === 'setPrompt') { state.editor.text = msg.text; sendResult(id, { editorText: msg.text, start: state.start }); }
        else sendResult(id, { ok: true });
      } else if (op === 'rpc') {
        if (msg.rpcid === '__pageInfo') sendResult(id, { email: 'mock@example.com', path: '/' });
        else if (msg.rpcid === 'nzlxg') sendResult(id, [100, 1, 2, 2, null, 100, [1, 2]]);
        else if (msg.rpcid === 'UpteDb') sendResult(id, [[[PID, ['Mock Project', null, [1797426495, 0], null, IMG_ID]]], null]);
        else if (msg.rpcid === 'Zzl0ze') {
          const image = [IMG_ID, PID, WF_ID, null, null, [[1, 2], 'A test image', null, null, null, 'https://lh3.example/preview', null, null, null, null, 'https://lh3.example/full', null, null, 1234], null, null];
          const frame = [null, [[WF_ID, null, null, ['A test image', [1, 2], null, null, IMG_ID, null, null], PID]], [image], []];
          sendResult(id, frame);
        } else if (msg.rpcid === 'as29s') {
          const mid = msg.payload?.[0];
          const url = `${MEDIA_BASE}/image/${mid}?sig=1`;
          const frame = [mid, PID, WF_ID, null, null, [[1, 2], 'p', null, null, null, 'https://lh3.example/preview', null, null, null, null, url, null, null, 15], null, null];
          sendResult(id, frame);
        } else {
          ws.send(JSON.stringify({ id, ok: false, error: { message: `unexpected rpc ${msg.rpcid}` } }));
        }
      } else {
        ws.send(JSON.stringify({ id, ok: false, error: { message: `unexpected op ${op}` } }));
      }
    } catch (error) {
      ws.send(JSON.stringify({ id, ok: false, error: { message: error.message } }));
    }
  });

  // Wait for hello to be processed.
  await sleep(150);
  const health = await waitForHealth();
  assert.equal(health.extensionConnected, true);

  const status = await api('status');
  assert.equal(status.body.ok, true, JSON.stringify(status.body));
  const statusResult = status.body.result;
  assert.equal(statusResult.credits, 100);
  assert.equal(statusResult.account.email, 'mock@example.com');
  assert.equal(statusResult.page.signedIn, true);

  const credits = await api('credits');
  assert.equal(credits.body.result.credits, 100);

  const projects = await api('projects', { limit: 5 });
  assert.equal(projects.body.result.projects[0].title, 'Mock Project');

  const media = await api('project_media', { project_id: PID });
  assert.equal(media.body.result.items.length, 1);
  assert.equal(media.body.result.items[0].mediaId, IMG_ID);
  assert.equal(media.body.result.items[0].ready, true);

  const dl = await api('download_media', { media_id: IMG_ID, kind: 'image' });
  assert.equal(dl.body.ok, true, JSON.stringify(dl.body));
  assert.equal(fs.readFileSync(dl.body.result.path, 'utf8'), 'FAKE-JPEG-BYTES');
  assert.match(dl.body.result.path, /flow-image-.*\.jpg$/);

  const bad = await api('nope');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'UNKNOWN_TOOL');

  ws.close();
  await sleep(150);
  const afterClose = await api('credits');
  assert.equal(afterClose.body.ok, false);
  assert.equal(afterClose.body.error.code, 'EXTENSION_NOT_CONNECTED');
  assert.ok(bridgeLog.includes('listening'));
});
