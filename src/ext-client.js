import http from 'node:http';
import https from 'node:https';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_URL } from './config.js';
import { FlowError } from './errors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_SCRIPT = path.join(__dirname, 'bridge.js');

// Use node:http instead of global fetch: undici's fetch aborts a request after
// 300s without response headers, while a video generation tool call can
// legitimately run for many minutes before the bridge answers.
function requestJson(url, { method = 'GET', body, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(url); } catch (error) { reject(error); return; }
    const mod = target.protocol === 'https:' ? https : http;
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { 'x-flow-mcp': '1' };
    if (payload) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(payload.length);
    }
    const req = mod.request({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      method,
      headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let data = null;
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* non-JSON */ }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const message = data?.error?.message || `Bridge request failed with HTTP ${res.statusCode}.`;
          reject(new FlowError(message, { code: data?.error?.code || 'BRIDGE_HTTP_ERROR', details: data?.error?.details }));
          return;
        }
        resolve(data);
      });
    });
    if (timeoutMs && timeoutMs > 0) {
      req.setTimeout(timeoutMs, () => {
        req.destroy(Object.assign(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`), { code: 'ETIMEDOUT' }));
      });
    }
    req.on('error', (error) => {
      const timedOut = error?.code === 'ETIMEDOUT';
      reject(new FlowError(
        timedOut
          ? `The local Flow bridge did not answer within ${Math.round(timeoutMs / 1000)}s. Check the bridge and the worker tab.`
          : `Could not reach the local Flow bridge at ${BRIDGE_URL}: ${error?.message || error}`,
        { code: timedOut ? 'BRIDGE_TIMEOUT' : 'BRIDGE_UNREACHABLE' },
      ));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

export const bridgeClient = {
  baseUrl: BRIDGE_URL,

  async health(timeoutMs = 1500) {
    try {
      return await requestJson(`${BRIDGE_URL}/health`, { timeoutMs });
    } catch {
      return null;
    }
  },

  async call(tool, args = {}, timeoutMs = 30 * 60_000) {
    const retryable = new Set(['EXTENSION_NOT_CONNECTED', 'EXTENSION_DISCONNECTED', 'EXTENSION_RECONNECTED']);
    for (let attempt = 0; attempt < 6; attempt++) {
      let data;
      try {
        data = await requestJson(`${BRIDGE_URL}/api/call`, { method: 'POST', body: { tool, args }, timeoutMs });
      } catch (error) {
        // The bridge may still be starting; retry briefly before giving up.
        if (attempt < 5 && error instanceof FlowError && error.code === 'BRIDGE_UNREACHABLE') {
          await new Promise((resolve) => setTimeout(resolve, 700));
          continue;
        }
        throw error;
      }
      if (data && data.ok === true) return data.result;
      const err = data?.error || {};
      // The extension reconnects within a couple of seconds after the bridge
      // starts or reloads; give it a short grace period before failing.
      if (attempt < 5 && retryable.has(err.code)) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        continue;
      }
      throw new FlowError(err.message || `Tool ${tool} failed.`, { code: err.code || 'TOOL_ERROR', details: err.details, hint: err.hint });
    }
    throw new FlowError(`Tool ${tool} failed after retries.`, { code: 'TOOL_ERROR' });
  },

  async ext(op, params = {}, timeoutMs = 60_000) {
    const data = await requestJson(`${BRIDGE_URL}/api/ext`, { method: 'POST', body: { op, ...params }, timeoutMs });
    if (!data || data.ok !== true) {
      const err = data?.error || {};
      throw new FlowError(err.message || `Extension operation ${op} failed.`, { code: err.code || 'EXT_ERROR', details: err.details });
    }
    return data.result;
  },

  async shutdown() {
    try {
      return await requestJson(`${BRIDGE_URL}/api/shutdown`, { method: 'POST', body: {}, timeoutMs: 2000 });
    } catch {
      return null;
    }
  },
};

/**
 * Make sure a local bridge process is reachable. If none is running, start a
 * detached one and wait for /health to answer.
 */
export async function ensureBridge({ quiet = false } = {}) {
  const existing = await bridgeClient.health(1200);
  if (existing?.ok) return existing;

  const child = spawn(process.execPath, [BRIDGE_SCRIPT], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env },
  });
  child.unref();

  const start = Date.now();
  while (Date.now() - start < 8000) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    const health = await bridgeClient.health(800);
    if (health?.ok) return health;
  }
  if (!quiet) {
    throw new FlowError(
      'Could not start the local Flow bridge. Run `flow bridge` in a terminal to see the error.',
      { code: 'BRIDGE_NOT_RUNNING' },
    );
  }
  return null;
}
