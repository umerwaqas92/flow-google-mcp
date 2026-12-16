// Google Flow MCP Bridge — MAIN world page bridge.
// Runs in flow.google.com's page context so batchexecute requests use the page's
// own cookies, build label, session id and CSRF token (WIZ_global_data).
(() => {
  if (window.__flowMcpPageBridgeInstalled) return;
  window.__flowMcpPageBridgeInstalled = true;

  const REQ_EVENT = 'flow-mcp:rpc';
  const RES_EVENT = 'flow-mcp:rpc-res';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function getWiz(timeoutMs = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const w = window.WIZ_global_data;
      if (w && typeof w === 'object' && w.SNlM0e && w.cfb2h && w.FdrFJe) return w;
      await sleep(150);
    }
    return null;
  }

  function parseRpcText(text, rpcid) {
    const frames = [];
    for (const line of String(text).split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('[')) continue;
      let parsed;
      try { parsed = JSON.parse(trimmed); } catch { continue; }
      const stack = [parsed];
      while (stack.length) {
        const cur = stack.pop();
        if (!Array.isArray(cur)) continue;
        if (cur[0] === 'wrb.fr') {
          if (cur[1] === rpcid) frames.push(cur);
        } else {
          for (const child of cur) if (Array.isArray(child)) stack.push(child);
        }
      }
    }
    if (!frames.length) {
      return { found: false, code: null, payload: null, raw: String(text).slice(0, 400) };
    }
    const frame = frames[0];
    const code = Array.isArray(frame[5]) && typeof frame[5][0] === 'number' ? frame[5][0] : null;
    let payload = null;
    if (typeof frame[2] === 'string' && frame[2].length) {
      try { payload = JSON.parse(frame[2]); } catch { payload = frame[2]; }
    }
    return { found: true, code, payload };
  }

  async function pageInfo() {
    const w = window.WIZ_global_data || {};
    return {
      email: typeof w.oPEP7c === 'string' ? w.oPEP7c : null,
      bl: typeof w.cfb2h === 'string' ? w.cfb2h : null,
      hasAt: !!w.SNlM0e,
      path: location.pathname,
      title: document.title,
    };
  }

  async function callRpc({ rpcid, payload, sourcePath }) {
    if (rpcid === '__pageInfo') return pageInfo();
    if (!rpcid || typeof rpcid !== 'string' || !/^[A-Za-z0-9_]+$/.test(rpcid)) {
      throw new Error('Invalid RPC id.');
    }
    const w = await getWiz();
    if (!w) {
      throw new Error('Flow session data is not ready on this page. Reload the Flow worker tab or sign in again.');
    }
    const base = typeof w.Im6cmf === 'string' && w.Im6cmf ? w.Im6cmf : '/_/AiSandboxAngularFrontend';
    const qs = new URLSearchParams({
      rpcids: rpcid,
      'source-path': sourcePath || '/',
      bl: w.cfb2h,
      'f.sid': w.FdrFJe,
      hl: 'en',
      _reqid: String(Math.floor(100000 + Math.random() * 900000)),
      rt: 'c',
    });
    const url = `${location.origin}${base}/data/batchexecute?${qs.toString()}`;
    const body = new URLSearchParams({
      'f.req': JSON.stringify([[[rpcid, JSON.stringify(payload ?? []), null, 'generic']]]),
      at: w.SNlM0e,
    });
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'x-same-domain': '1',
        },
        body,
      });
    } catch (error) {
      throw new Error(`Flow RPC ${rpcid} network error: ${error && error.message ? error.message : error}`);
    }
    const text = await response.text();
    if (!response.ok) {
      const error = new Error(`Flow RPC ${rpcid} failed with HTTP ${response.status}. Your Flow session may have expired.`);
      error.httpStatus = response.status;
      throw error;
    }
    const parsed = parseRpcText(text, rpcid);
    if (!parsed.found) {
      const error = new Error(`Flow RPC ${rpcid} returned no frame.`);
      error.raw = parsed.raw;
      throw error;
    }
    if (parsed.code) {
      const error = new Error(`Flow RPC ${rpcid} was rejected (code ${parsed.code}).`);
      error.rpcCode = parsed.code;
      throw error;
    }
    return parsed.payload;
  }

  document.addEventListener(REQ_EVENT, async (event) => {
    let request;
    try { request = JSON.parse(event.detail); } catch { return; }
    if (!request || !request.id) return;
    try {
      const result = await callRpc(request);
      document.dispatchEvent(new CustomEvent(RES_EVENT, {
        detail: JSON.stringify({ id: request.id, ok: true, result }),
      }));
    } catch (error) {
      document.dispatchEvent(new CustomEvent(RES_EVENT, {
        detail: JSON.stringify({
          id: request.id,
          ok: false,
          error: {
            message: error && error.message ? error.message : String(error),
            httpStatus: error && error.httpStatus,
            rpcCode: error && error.rpcCode,
            raw: error && error.raw,
          },
        }),
      }));
    }
  });
})();
