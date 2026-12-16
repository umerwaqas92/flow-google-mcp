// Google Flow MCP Bridge — background service worker.
// Maintains a WebSocket to the local MCP bridge, owns a dedicated hidden Flow
// worker tab, and relays operations to that tab's content scripts. Trusted mouse
// clicks and file chooser interception use the chrome.debugger API on the worker
// tab only (Flow's generate button ignores synthetic DOM clicks).
const WS_URL = 'ws://127.0.0.1:17346/ext';
const FLOW_HOME = 'https://flow.google.com/';
const VERSION = chrome.runtime.getManifest().version;
const DEBUGGER_PROTOCOL = '1.3';

/** tabId -> { port, url, at } */
const relays = new Map();
/** request id -> { resolve, reject, timer, tabId } */
const relayPending = new Map();
let ridSeq = 0;

let ws = null;
let wsStatus = 'disconnected';
let wsRetryTimer = null;

let workerTabId = null;
let workerWindowId = null;
let workerOwnedWindow = false; // true only for a dedicated window created by the extension
let workerStatePromise = null;

let debugTabId = null;
const chooserWaiters = new Set();

// ------------------------------------------------------------ relay port

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'flow-mcp-relay' || !port.sender || !port.sender.tab) return;
  const tabId = port.sender.tab.id;
  relays.set(tabId, { port, url: port.sender.url || '', at: Date.now() });
  port.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.kind === 'ping') return;
    if (msg.kind !== 'res') return;
    const pending = relayPending.get(msg.id);
    if (!pending) return;
    relayPending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.ok) pending.resolve(msg.result);
    else pending.reject(Object.assign(new Error(msg.error?.message || 'Flow UI operation failed.'), {
      code: msg.error?.code,
      details: msg.error?.details,
    }));
  });
  port.onDisconnect.addListener(() => {
    const cur = relays.get(tabId);
    if (cur && cur.port === port) relays.delete(tabId);
    for (const [id, pending] of [...relayPending.entries()]) {
      if (pending.tabId !== tabId) continue;
      relayPending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(Object.assign(new Error('Flow page was reloaded or closed while an operation was in progress.'), { code: 'RELAY_DISCONNECTED' }));
    }
  });
});

function relayCall(tabId, payload, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const relay = relays.get(tabId);
    if (!relay) {
      reject(Object.assign(new Error('Flow worker tab is not ready yet. Wait a moment and try again.'), { code: 'NO_RELAY' }));
      return;
    }
    const id = `r${++ridSeq}`;
    const timer = setTimeout(() => {
      relayPending.delete(id);
      reject(Object.assign(new Error(`Flow page operation "${payload.op}${payload.action ? ':' + payload.action : ''}" timed out.`), { code: 'RELAY_TIMEOUT' }));
    }, timeoutMs);
    relayPending.set(id, { resolve, reject, timer, tabId });
    try {
      relay.port.postMessage({ id, ...payload });
    } catch (error) {
      relayPending.delete(id);
      clearTimeout(timer);
      reject(Object.assign(new Error(`Could not reach the Flow page: ${error?.message || error}`), { code: 'NO_RELAY' }));
    }
  });
}

// ------------------------------------------------------------ WebSocket to local bridge

const ACTION_ICONS_ON = {
  16: 'icons/icon16.png', 32: 'icons/icon32.png', 48: 'icons/icon48.png', 128: 'icons/icon128.png',
};
const ACTION_ICONS_OFF = {
  16: 'icons/icon-off16.png', 32: 'icons/icon-off32.png', 48: 'icons/icon-off48.png', 128: 'icons/icon-off128.png',
};

// Reflect the bridge connection state on the toolbar icon:
// green "ON" badge + colored icon when connected, grey "OFF" badge + grey icon otherwise.
function updateActionState() {
  try {
    if (!chrome.action) return;
    if (wsStatus === 'connected') {
      chrome.action.setIcon({ path: ACTION_ICONS_ON });
      chrome.action.setBadgeBackgroundColor({ color: '#137333' });
      chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
      chrome.action.setBadgeText({ text: 'ON' });
      chrome.action.setTitle({ title: `Google Flow MCP — Connected to local bridge (v${VERSION})` });
    } else if (wsStatus === 'connecting') {
      chrome.action.setIcon({ path: ACTION_ICONS_OFF });
      chrome.action.setBadgeBackgroundColor({ color: '#a45b00' });
      chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
      chrome.action.setBadgeText({ text: '…' });
      chrome.action.setTitle({ title: `Google Flow MCP — Connecting to local bridge (v${VERSION})` });
    } else {
      chrome.action.setIcon({ path: ACTION_ICONS_OFF });
      chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
      chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
      chrome.action.setBadgeText({ text: 'OFF' });
      chrome.action.setTitle({ title: `Google Flow MCP — Not connected (start the bridge with "flow status") (v${VERSION})` });
    }
  } catch { /* action API may be unavailable in rare contexts */ }
}

function wsSend(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify(obj)); return true; } catch { /* ignore */ }
  }
  return false;
}

function connectWs() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  clearTimeout(wsRetryTimer);
  wsStatus = 'connecting';
  updateActionState();
  let sock;
  try {
    sock = new WebSocket(WS_URL);
  } catch {
    wsStatus = 'disconnected';
    updateActionState();
    wsRetryTimer = setTimeout(connectWs, 2000);
    return;
  }
  ws = sock;
  sock.onopen = () => {
    if (ws !== sock) return;
    wsStatus = 'connected';
    updateActionState();
    wsSend({ kind: 'hello', role: 'extension', version: VERSION });
  };
  sock.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (!msg || msg.id === undefined || !msg.op) return;
    handleBridgeRequest(msg)
      .then((result) => wsSend({ id: msg.id, ok: true, result }))
      .catch((error) => wsSend({
        id: msg.id,
        ok: false,
        error: {
          message: error && error.message ? error.message : String(error),
          code: error && error.code,
          details: error && error.details,
        },
      }));
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    wsStatus = 'disconnected';
    updateActionState();
    wsRetryTimer = setTimeout(connectWs, 2000);
  };
  sock.onerror = () => { /* onclose handles reconnection */ };
}

chrome.alarms.create('flow-mcp-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'flow-mcp-keepalive') {
    if (!ws || ws.readyState === WebSocket.CLOSED) connectWs();
  }
});

// ------------------------------------------------------------ worker tab

async function loadWorkerIds() {
  // chrome.storage.local survives extension reloads/restarts, so the same worker
  // window and tab are reused instead of opening a new window on every command.
  try {
    const data = await chrome.storage.local.get(['workerTabId', 'workerWindowId', 'workerOwnedWindow']);
    if (typeof data.workerTabId === 'number') workerTabId = data.workerTabId;
    if (typeof data.workerWindowId === 'number') workerWindowId = data.workerWindowId;
    if (typeof data.workerOwnedWindow === 'boolean') workerOwnedWindow = data.workerOwnedWindow;
  } catch { /* ignore */ }
  if (workerTabId === null) {
    try {
      const data = await chrome.storage.session.get(['workerTabId', 'workerWindowId', 'workerOwnedWindow']);
      if (typeof data.workerTabId === 'number') workerTabId = data.workerTabId;
      if (typeof data.workerWindowId === 'number') workerWindowId = data.workerWindowId;
      if (typeof data.workerOwnedWindow === 'boolean') workerOwnedWindow = data.workerOwnedWindow;
    } catch { /* ignore */ }
  }
}

async function saveWorkerIds() {
  try {
    await chrome.storage.local.set({ workerTabId, workerWindowId, workerOwnedWindow });
  } catch { /* ignore */ }
  try {
    await chrome.storage.session.set({ workerTabId, workerWindowId, workerOwnedWindow });
  } catch { /* ignore */ }
}

async function workerAlive() {
  await workerStatePromise;
  if (workerTabId === null) return null;
  try {
    // The worker tab is ours: reuse it even while it is loading or if the user
    // navigated it somewhere else. Only forget it when the tab is really gone.
    const tab = await chrome.tabs.get(workerTabId);
    if (workerWindowId !== tab.windowId) {
      workerWindowId = tab.windowId;
      // The tab moved to another window: it is no longer our dedicated window.
      workerOwnedWindow = false;
      await saveWorkerIds();
    }
    return tab;
  } catch { /* tab is gone */ }
  workerTabId = null;
  workerWindowId = null;
  await saveWorkerIds();
  return null;
}

function waitForRelay(tabId, previousPort = null, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const entry = relays.get(tabId);
      if (entry && entry.port !== previousPort) {
        clearInterval(timer);
        resolve(entry);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(Object.assign(new Error('Timed out waiting for the Flow page to load. Check the worker tab or sign in again.'), { code: 'RELAY_TIMEOUT' }));
      }
    }, 200);
  });
}

async function hideWorkerWindow(windowId) {
  try {
    const win = await chrome.windows.get(windowId);
    if (win.state !== 'minimized') {
      await chrome.windows.update(windowId, { state: 'minimized', focused: false });
    }
  } catch { /* window may be gone */ }
}

async function listFlowTabs() {
  try {
    return (await chrome.tabs.query({ url: 'https://flow.google.com/*' }))
      .filter((t) => /^https:\/\/flow\.google\.com\//.test(t.url || t.pendingUrl || ''))
      .map((t) => ({ tabId: t.id, windowId: t.windowId, active: !!t.active, url: t.url || t.pendingUrl || '', title: t.title || '', lastAccessed: t.lastAccessed || 0 }));
  } catch { return []; }
}

async function findExistingFlowTab() {
  try {
    const tabs = (await chrome.tabs.query({ url: 'https://flow.google.com/*' }))
      .filter((t) => /^https:\/\/flow\.google\.com\//.test(t.url || t.pendingUrl || ''));
    if (!tabs.length) return null;
    // Prefer a Flow tab that is already active in the user's current window.
    let lastFocusedWindowId = null;
    try {
      const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
      lastFocusedWindowId = win ? win.id : null;
    } catch { /* ignore */ }
    const activeInCurrent = tabs.find((t) => t.active && t.windowId === lastFocusedWindowId);
    if (activeInCurrent) return activeInCurrent;
    const anyActive = tabs.find((t) => t.active);
    if (anyActive) return anyActive;
    tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    return tabs[0];
  } catch { return null; }
}

async function adoptFlowTab(tab) {
  workerTabId = tab.id;
  workerWindowId = tab.windowId;
  workerOwnedWindow = false;
  await saveWorkerIds();
  return tab;
}

// Return the stored worker tab, or adopt an already-open flow.google.com tab.
// Does not create anything.
async function resolveWorkerTab() {
  await workerStatePromise;
  const existingWorker = await workerAlive();
  if (existingWorker) return existingWorker;
  const flowTab = await findExistingFlowTab();
  if (flowTab) return adoptFlowTab(flowTab);
  return null;
}

async function createWorkerTab(url, focus) {
  // Open a tab in the user's current window instead of spawning a new window.
  try {
    const props = { url: url || FLOW_HOME, active: !!focus };
    try {
      const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
      if (win && typeof win.id === 'number') props.windowId = win.id;
    } catch { /* fall back to Chrome's default window */ }
    const tab = await chrome.tabs.create(props);
    workerTabId = tab.id;
    workerWindowId = tab.windowId;
    workerOwnedWindow = false;
    await saveWorkerIds();
    return tab;
  } catch (error) {
    // No normal window available: create a dedicated window as a last resort.
    const win = await chrome.windows.create({ url: url || FLOW_HOME, focused: !!focus, width: 1320, height: 940, type: 'normal' });
    const first = win.tabs && win.tabs[0];
    if (!first) throw Object.assign(new Error(`Chrome did not open a Flow tab: ${error?.message || error}`), { code: 'NO_WORKER' });
    workerTabId = first.id;
    workerWindowId = win.id;
    workerOwnedWindow = true;
    await saveWorkerIds();
    if (!focus) await hideWorkerWindow(win.id);
    return first;
  }
}

async function ensureWorker({ url = null, focus = false } = {}) {
  await workerStatePromise;
  let tab = await workerAlive();
  let created = false;
  let reusedExisting = false;
  if (!tab) {
    const existing = await findExistingFlowTab();
    if (existing) {
      tab = await adoptFlowTab(existing);
      reusedExisting = true;
    } else {
      tab = await createWorkerTab(url, focus);
      created = true;
    }
  }
  if (url) {
    if (!focus && workerOwnedWindow) await hideWorkerWindow(tab.windowId);
    const oldPort = relays.get(tab.id)?.port || null;
    const unchanged = tab.url === url;
    if (!unchanged) {
      await chrome.tabs.update(tab.id, { url });
    }
    const relay = await waitForRelay(tab.id, unchanged ? null : oldPort, 30000);
    return { tabId: tab.id, windowId: tab.windowId, url: relay.url || url, created, reusedExisting, navigated: !unchanged };
  }
  await waitForRelay(tab.id, null, 10000).catch(() => null);
  const after = await chrome.tabs.get(tab.id);
  return { tabId: tab.id, windowId: after.windowId, url: after.url || after.pendingUrl || url || FLOW_HOME, created, reusedExisting, navigated: created };
}

async function navigateWorker({ url, force = false } = {}) {
  await workerStatePromise;
  if (typeof url !== 'string' || !/^https:\/\/(flow|accounts)\.google\.com\//.test(url)) {
    throw Object.assign(new Error('Only flow.google.com and accounts.google.com URLs can be opened in the worker tab.'), { code: 'BAD_URL' });
  }
  let tab = await workerAlive();
  if (!tab) {
    const result = await ensureWorker({ url, focus: false });
    return result;
  }
  if (workerOwnedWindow) await hideWorkerWindow(tab.windowId);
  const oldPort = relays.get(tab.id)?.port || null;
  if (force && tab.url === url) {
    await chrome.tabs.reload(tab.id);
  } else if (!force && tab.url === url) {
    // Already there; just make sure the relay is attached.
    const relay = await waitForRelay(tab.id, null, 15000).catch(() => null);
    if (relay) return { tabId: tab.id, windowId: tab.windowId, url, created: false, navigated: false };
    await chrome.tabs.reload(tab.id);
  } else {
    await chrome.tabs.update(tab.id, { url });
  }
  const relay = await waitForRelay(tab.id, oldPort, 30000);
  return { tabId: tab.id, windowId: tab.windowId, url: relay.url || url, created: false, navigated: true };
}

async function focusWorker() {
  let tab = await resolveWorkerTab();
  if (!tab) return ensureWorker({ focus: true });
  try { await chrome.windows.update(tab.windowId, { state: 'normal', focused: true }); } catch { /* ignore */ }
  try { await chrome.tabs.update(tab.id, { active: true }); } catch { /* ignore */ }
  return { tabId: tab.id, windowId: tab.windowId, url: tab.url };
}

async function closeWorker() {
  await workerStatePromise;
  const tab = await workerAlive().catch(() => null);
  if (tab) {
    try {
      if (workerOwnedWindow) await chrome.windows.remove(tab.windowId);
      else await chrome.tabs.remove(tab.id); // adopted tab: never close the user's window
    } catch { /* already closed */ }
  }
  workerTabId = null;
  workerWindowId = null;
  workerOwnedWindow = false;
  await saveWorkerIds();
  return { closed: true };
}

async function getWorkerTabOrThrow() {
  await workerStatePromise;
  let tab = await workerAlive();
  if (!tab) {
    await ensureWorker({ url: FLOW_HOME, focus: false });
    tab = await workerAlive();
  }
  if (!tab) throw Object.assign(new Error('Could not open the Flow worker tab.'), { code: 'NO_WORKER' });
  return tab;
}

// ------------------------------------------------------------ debugger (trusted clicks + file chooser)

async function detachDebugger() {
  if (debugTabId === null) return;
  const tabId = debugTabId;
  debugTabId = null;
  try { await chrome.debugger.detach({ tabId }); } catch { /* already detached */ }
}

async function ensureDebugger(tabId) {
  // Keep the debugger attached to the worker tab for the worker's lifetime.
  // Attaching un-minimizes the Chrome window, so it is done once and the window
  // is immediately minimized again. Later clicks reuse the session without
  // disturbing the user's windows.
  if (debugTabId === tabId) return;
  if (debugTabId !== null) await detachDebugger();
  try {
    await chrome.debugger.attach({ tabId }, DEBUGGER_PROTOCOL);
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    throw Object.assign(new Error(`Chrome could not attach its trusted-input helper to the Flow worker tab: ${message}. Close DevTools for that tab and try again.`), { code: 'DEBUGGER_ATTACH_FAILED' });
  }
  debugTabId = tabId;
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Page.enable');
  } catch { /* Page domain is optional for clicks */ }
  try {
    const tab = await chrome.tabs.get(tabId);
    await hideWorkerWindow(tab.windowId);
  } catch { /* ignore */ }
}

chrome.debugger.onDetach.addListener((source) => {
  if (source && source.tabId === debugTabId) debugTabId = null;
});

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (method !== 'Page.fileChooserOpened' || !source) return;
  for (const waiter of [...chooserWaiters]) {
    if (waiter.tabId === source.tabId) {
      chooserWaiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.resolve(params);
      break;
    }
  }
});

function waitForFileChooser(tabId, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const waiter = { tabId, resolve, reject, timer: null };
    waiter.timer = setTimeout(() => {
      chooserWaiters.delete(waiter);
      reject(Object.assign(new Error('Clicking the upload control did not open a file chooser on the Flow page.'), { code: 'NO_FILE_CHOOSER' }));
    }, timeoutMs);
    chooserWaiters.add(waiter);
  });
}

async function cdp(tabId, method, params = {}) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function trustedClickAt(tabId, x, y) {
  await ensureDebugger(tabId);
  // Do NOT call Page.bringToFront here: it would yank the automation worker
  // window to the front and interrupt whatever the user is doing. CDP input
  // events are delivered to the target tab directly.
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

// CDP mouse clicks and file-chooser activation do not work reliably while the
// worker window is minimized. Restore it (without focusing it) before trusted input.
async function restoreWindowForInput(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    if (win.state === 'minimized') {
      await chrome.windows.update(tab.windowId, { state: 'normal', focused: false });
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  } catch { /* window may be gone or not minimizable */ }
}

async function handleClick(msg) {
  const tab = await getWorkerTabOrThrow();
  if (!msg.trusted) {
    return relayCall(tab.id, { op: 'ui', action: 'jsClick', spec: msg.spec || {} }, 20000);
  }
  await restoreWindowForInput(tab.id);
  // Attach the debugger BEFORE measuring the target: Chrome's "debugging this
  // browser" infobar shrinks the viewport, which would otherwise move a bottom-
  // anchored composer button out from under the precomputed coordinates.
  await ensureDebugger(tab.id);
  await new Promise((resolve) => setTimeout(resolve, 350));
  const found = await relayCall(tab.id, { op: 'find', spec: msg.spec || {} }, 20000);
  await trustedClickAt(tab.id, found.x, found.y);
  await new Promise((resolve) => setTimeout(resolve, 180));
  return {
    clicked: true,
    target: {
      tag: found.tag, role: found.role, aria: found.aria, text: found.text,
      rect: found.rect,
    },
  };
}

async function handleUpload(msg) {
  const filePath = msg.filePath;
  if (typeof filePath !== 'string' || !filePath) {
    throw Object.assign(new Error('upload requires an absolute filePath.'), { code: 'BAD_UPLOAD' });
  }
  const tab = await getWorkerTabOrThrow();
  await restoreWindowForInput(tab.id);
  await ensureDebugger(tab.id);
  await new Promise((resolve) => setTimeout(resolve, 350));
  const found = await relayCall(tab.id, { op: 'find', spec: msg.spec || {} }, 20000);
  try { await cdp(tab.id, 'Page.setInterceptFileChooserDialog', { enabled: true }); } catch { /* older Chrome */ }
  let chooser;
  let chooserPromise;
  try {
    chooserPromise = waitForFileChooser(tab.id, 12000);
    // Avoid unhandled rejection if the click path throws before we await it.
    chooserPromise.catch(() => {});
    await cdp(tab.id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: found.x, y: found.y, button: 'none' });
    await cdp(tab.id, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: found.x, y: found.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp(tab.id, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: found.x, y: found.y, button: 'left', buttons: 0, clickCount: 1 });
    chooser = await chooserPromise;
    if (!chooser || (chooser.backendNodeId === undefined && chooser.nodeId === undefined)) {
      throw Object.assign(new Error('Chrome reported a file chooser without a target input.'), { code: 'NO_FILE_INPUT' });
    }
    const params = { files: [filePath] };
    if (chooser.backendNodeId !== undefined) params.backendNodeId = chooser.backendNodeId;
    else params.nodeId = chooser.nodeId;
    await cdp(tab.id, 'DOM.setFileInputFiles', params);
    await new Promise((resolve) => setTimeout(resolve, 900));
    return {
      uploaded: true,
      fileName: filePath.split(/[\\/]/).pop(),
      mode: chooser.mode || null,
      target: { tag: found.tag, aria: found.aria, text: found.text },
    };
  } finally {
    try { await cdp(tab.id, 'Page.setInterceptFileChooserDialog', { enabled: false }); } catch { /* ignore */ }
  }
}

// ------------------------------------------------------------ bridge request dispatch

async function handleBridgeRequest(msg) {
  switch (msg.op) {
    case 'ping': {
      await workerStatePromise;
      const tab = await workerAlive().catch(() => null);
      return { version: VERSION, worker: tab ? { tabId: tab.id, url: tab.url, title: tab.title } : null };
    }
    case 'info': {
      const tab = await resolveWorkerTab().catch(() => null);
      return {
        version: VERSION,
        wsStatus,
        worker: tab ? { tabId: tab.id, windowId: tab.windowId, url: tab.url || tab.pendingUrl || '', title: tab.title || '', relayConnected: relays.has(tab.id), ownedWindow: workerOwnedWindow } : null,
        flowTabs: await listFlowTabs(),
        debuggerAttached: debugTabId !== null,
        relayTabs: [...relays.entries()].map(([tabId, r]) => ({ tabId, url: r.url })),
      };
    }
    case 'worker':
      return ensureWorker({ url: msg.url || FLOW_HOME, focus: msg.focus === true });
    case 'navigate':
      return navigateWorker({ url: msg.url, force: msg.force === true });
    case 'showWorker':
      return focusWorker();
    case 'closeWorker':
      return closeWorker();
    case 'windows': {
      const wins = await chrome.windows.getAll({ populate: true });
      return wins.map((w) => ({
        id: w.id, focused: w.focused, state: w.state, type: w.type,
        tabs: (w.tabs || []).map((t) => ({ id: t.id, active: t.active, url: t.url || t.pendingUrl || '', title: t.title || '' })),
      }));
    }
    case 'minimizeWorker': {
      const tab = await getWorkerTabOrThrow();
      await chrome.windows.update(tab.windowId, { state: 'minimized', focused: false }).catch(() => {});
      return { tabId: tab.id, windowId: tab.windowId, state: 'minimized' };
    }
    case 'restoreWorker': {
      const tab = await getWorkerTabOrThrow();
      await chrome.windows.update(tab.windowId, { state: 'normal', focused: false }).catch(() => {});
      return { tabId: tab.id, windowId: tab.windowId, state: 'normal' };
    }
    case 'closeWindow': {
      if (typeof msg.windowId !== 'number') throw Object.assign(new Error('windowId is required.'), { code: 'BAD_ARGUMENT' });
      if (msg.windowId === workerWindowId) throw Object.assign(new Error('Refusing to close the active worker window.'), { code: 'BAD_ARGUMENT' });
      await chrome.windows.remove(msg.windowId);
      return { closed: true, windowId: msg.windowId };
    }
    case 'find': {
      const tab = await getWorkerTabOrThrow();
      return relayCall(tab.id, { op: 'find', spec: msg.spec || {}, scroll: msg.scroll !== false }, 20_000);
    }
    case 'click':
      return handleClick(msg);
    case 'upload':
      return handleUpload(msg);
    case 'ui': {
      const tab = await getWorkerTabOrThrow();
      return relayCall(tab.id, { op: 'ui', action: msg.action, args: msg.args, text: msg.text, spec: msg.spec, maxChars: msg.maxChars }, msg.timeoutMs || 60000);
    }
    case 'rpc': {
      const tab = await getWorkerTabOrThrow();
      return relayCall(tab.id, { op: 'rpc', rpcid: msg.rpcid, payload: msg.payload ?? [] }, msg.timeoutMs || 45000);
    }
    case 'reload': {
      // Development helper: reload this unpacked extension from disk, then refresh
      // ONLY the automation worker tab so new content scripts are injected. Never
      // reload the user's own flow.google.com tabs (the relay is injected there too).
      await workerStatePromise;
      const ids = new Set();
      try {
        const tab = await workerAlive();
        if (tab) ids.add(tab.id);
      } catch { /* ignore */ }
      try { await chrome.storage.local.set({ reloadTabs: [...ids] }); } catch { /* ignore */ }
      setTimeout(() => { chrome.runtime.reload(); }, 300);
      return { reloading: true, tabs: [...ids] };
    }
    default:
      throw Object.assign(new Error(`Unknown bridge operation: ${msg.op}`), { code: 'BAD_OP' });
  }
}

// ------------------------------------------------------------ popup messages

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;
  if (msg.type === 'popup-status') {
    (async () => {
      // Adopt an already-open flow.google.com tab so the popup reflects the real state.
      const tab = await resolveWorkerTab().catch(() => null);
      sendResponse({
        bridgeConnected: wsStatus === 'connected',
        wsStatus,
        version: VERSION,
        worker: tab ? { tabId: tab.id, url: tab.url || tab.pendingUrl || '', title: tab.title || '', relayConnected: relays.has(tab.id) } : null,
      });
    })();
    return true;
  }
  if (msg.type === 'popup-account') {
    (async () => {
      try {
        const tab = await resolveWorkerTab();
        if (!tab || !relays.has(tab.id)) {
          sendResponse({ account: null });
          return;
        }
        const account = {};
        try {
          const info = await relayCall(tab.id, { op: 'rpc', rpcid: '__pageInfo', payload: [] }, 6000);
          if (info && typeof info.email === 'string') account.email = info.email;
        } catch { /* not signed in or page still loading */ }
        try {
          const frame = await relayCall(tab.id, { op: 'rpc', rpcid: 'nzlxg', payload: [] }, 8000);
          const credits = Array.isArray(frame) ? frame[0] : null;
          if (typeof credits === 'number') account.credits = credits;
        } catch { /* optional */ }
        sendResponse({ account: (account.email || typeof account.credits === 'number') ? account : null });
      } catch {
        sendResponse({ account: null });
      }
    })();
    return true;
  }
  if (msg.type === 'popup-open-flow') {
    (async () => {
      try {
        const result = await focusWorker();
        sendResponse({ ok: true, result });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }
  return false;
});

// ------------------------------------------------------------ boot

(async () => {
  try {
    const data = await chrome.storage.local.get('reloadTabs');
    const tabs = Array.isArray(data.reloadTabs) ? data.reloadTabs : [];
    if (tabs.length) {
      await chrome.storage.local.remove('reloadTabs');
      for (const tabId of tabs) chrome.tabs.reload(tabId).catch(() => {});
    }
  } catch { /* ignore */ }
})();

workerStatePromise = loadWorkerIds();
connectWs();
