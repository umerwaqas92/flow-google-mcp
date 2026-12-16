#!/usr/bin/env node
import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { HOST, PORT, VERSION, WS_PATH } from './config.js';
import { FlowError, errorMessage } from './errors.js';
import { createFlows } from './flows.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const ALLOW_ANY_ORIGIN = process.env.FLOW_MCP_ALLOW_ANY_ORIGIN === '1';

let extSocket = null;
let extInfo = { version: null, connectedAt: null, client: null };
let extSeq = 0;
const extPending = new Map();

function log(...args) {
  console.error(`[flow-bridge ${new Date().toISOString()}]`, ...args);
}

function extensionConnected() {
  return !!(extSocket && extSocket.readyState === WebSocket.OPEN);
}

function callExt(op, params = {}, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    if (!extensionConnected()) {
      reject(new FlowError(
        'The Google Flow MCP Bridge Chrome extension is not connected to the local bridge.',
        {
          code: 'EXTENSION_NOT_CONNECTED',
          hint: `Load the unpacked extension from flow-google-mcp/extension in Chrome (chrome://extensions → Developer mode → Load unpacked) and keep Chrome open. Then run "flow bridge" if it is not already running.`,
        },
      ));
      return;
    }
    const id = `s${++extSeq}`;
    const timer = setTimeout(() => {
      extPending.delete(id);
      reject(new FlowError(`Extension operation "${op}" timed out after ${Math.round(timeoutMs / 1000)}s.`, { code: 'EXT_TIMEOUT' }));
    }, timeoutMs);
    extPending.set(id, { resolve, reject, timer, op });
    try {
      extSocket.send(JSON.stringify({ id, op, ...params }));
    } catch (error) {
      extPending.delete(id);
      clearTimeout(timer);
      reject(new FlowError(`Could not send "${op}" to the extension: ${errorMessage(error)}`, { code: 'EXT_SEND_FAILED' }));
    }
  });
}

function rejectAllPending(message, code) {
  for (const [id, pending] of [...extPending.entries()]) {
    extPending.delete(id);
    clearTimeout(pending.timer);
    pending.reject(new FlowError(message, { code }));
  }
}

const flows = createFlows({
  callExt,
  extStatus: () => ({ connected: extensionConnected(), ...extInfo, pending: extPending.size }),
});

const TOOLS = {
  status: (args) => flows.status(args),
  credits: (args) => flows.credits(args),
  projects: (args) => flows.projects(args),
  create_project: (args) => flows.createProject(args),
  project_media: (args) => flows.projectMedia(args),
  download_media: (args) => flows.downloadMedia(args),
  generate_image: (args) => flows.generateImage(args),
  generate_video: (args) => flows.generateVideo(args),
  edit_image: (args) => flows.editImage(args),
  edit_video: (args) => flows.editVideo(args),
  extend_video: (args) => flows.extendVideo(args),
};

function errorPayload(error) {
  if (error instanceof FlowError) return error.toJSON();
  return { code: 'FLOW_ERROR', message: errorMessage(error) };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new FlowError('Request body is too large.', { code: 'BODY_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new FlowError('Request body is not valid JSON.', { code: 'BAD_JSON' }));
      }
    });
    req.on('error', reject);
  });
}

function requestIsLocal(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (/^chrome-extension:\/\//i.test(origin)) return true;
  return false;
}

let shuttingDown = false;

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    if (!requestIsLocal(req)) {
      sendJson(res, 403, { ok: false, error: { code: 'FORBIDDEN_ORIGIN', message: 'Browser-origin requests are not accepted.' } });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        name: 'flow-google-mcp',
        version: VERSION,
        port: PORT,
        extensionConnected: extensionConnected(),
        extension: extensionConnected() ? { version: extInfo.version, connectedAt: extInfo.connectedAt } : null,
        pendingRequests: extPending.size,
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/call') {
      const body = await readJsonBody(req);
      const tool = body.tool;
      const args = body.args && typeof body.args === 'object' ? body.args : {};
      if (typeof tool !== 'string' || !Object.hasOwn(TOOLS, tool)) {
        sendJson(res, 400, { ok: false, error: { code: 'UNKNOWN_TOOL', message: `Unknown tool: ${String(tool)}` } });
        return;
      }
      try {
        const result = await TOOLS[tool](args);
        sendJson(res, 200, { ok: true, result });
      } catch (error) {
        if (!(error instanceof FlowError)) log(`tool ${tool} failed:`, error);
        sendJson(res, 200, { ok: false, error: errorPayload(error) });
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/ext') {
      const body = await readJsonBody(req);
      const { op, ...params } = body;
      if (typeof op !== 'string' || !op) {
        sendJson(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message: 'op is required.' } });
        return;
      }
      try {
        const result = await callExt(op, params, Number(params.timeoutMs) || 60_000);
        sendJson(res, 200, { ok: true, result });
      } catch (error) {
        sendJson(res, 200, { ok: false, error: errorPayload(error) });
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/shutdown') {
      sendJson(res, 200, { ok: true });
      setImmediate(() => shutdown('shutdown requested'));
      return;
    }

    sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Not found.' } });
  } catch (error) {
    try {
      sendJson(res, 500, { ok: false, error: errorPayload(error) });
    } catch { /* response already closed */ }
  }
});

const wss = new WebSocketServer({ server, path: WS_PATH, maxPayload: 64 * 1024 * 1024 });

wss.on('connection', (ws, req) => {
  const origin = req.headers.origin || '';
  if (!ALLOW_ANY_ORIGIN && !/^chrome-extension:\/\//i.test(origin)) {
    try { ws.send(JSON.stringify({ kind: 'error', message: 'Only Chrome extension connections are accepted on /ext.' })); } catch { /* ignore */ }
    ws.close(1008, 'forbidden origin');
    return;
  }
  if (extSocket && extSocket !== ws) {
    try { extSocket.close(1000, 'replaced by a newer extension connection'); } catch { /* ignore */ }
    rejectAllPending('The extension reconnected; the previous request was interrupted.', 'EXTENSION_RECONNECTED');
  }
  extSocket = ws;
  extInfo = { version: null, connectedAt: new Date().toISOString(), client: origin || 'unknown' };

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'hello') {
      if (msg.role === 'extension' && typeof msg.version === 'string') extInfo.version = msg.version;
      return;
    }
    if (msg.id === undefined) return;
    const pending = extPending.get(msg.id);
    if (!pending) return;
    extPending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.ok) {
      pending.resolve(msg.result);
    } else {
      const err = msg.error || {};
      pending.reject(new FlowError(err.message || 'Extension operation failed.', { code: err.code || 'EXT_ERROR', details: err.details }));
    }
  });

  ws.on('close', () => {
    if (extSocket === ws) {
      extSocket = null;
      extInfo = { version: null, connectedAt: null, client: null };
      rejectAllPending('The Chrome extension disconnected before finishing the request.', 'EXTENSION_DISCONNECTED');
    }
  });
  ws.on('error', () => { /* close handler runs next */ });
});

server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.error(`Flow MCP bridge is already running on http://${HOST}:${PORT}.`);
    process.exit(0);
  }
  console.error('Flow MCP bridge failed to start:', error);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Flow MCP bridge v${VERSION} listening on http://${HOST}:${PORT} (WebSocket ${WS_PATH})`);
  console.log('Load the extension from flow-google-mcp/extension in Chrome. Press Ctrl+C to stop the bridge.');
});

function shutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`shutting down (${reason})`);
  rejectAllPending('The local Flow bridge is shutting down.', 'BRIDGE_SHUTDOWN');
  try { if (extSocket) extSocket.close(1001, 'bridge shutting down'); } catch { /* ignore */ }
  try { wss.close(); } catch { /* ignore */ }
  try {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 800).unref();
  } catch { process.exit(0); }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (error) => log('uncaughtException:', error));
process.on('unhandledRejection', (error) => log('unhandledRejection:', error));

export { flows, callExt, TOOLS };
