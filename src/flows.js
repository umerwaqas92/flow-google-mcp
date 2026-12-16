import fs from 'node:fs';
import path from 'node:path';
import {
  FLOW_ORIGIN,
  HOME_DIR,
  OUTPUT_DIR,
  TIMEOUTS,
} from './config.js';
import { FlowError, errorMessage } from './errors.js';
import {
  FlowFormatError,
  parseCredits,
  parseMediaLookup,
  parseProjectContents,
  parseProjectsPage,
} from './flow-parsers.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FLOW_HOME = `${FLOW_ORIGIN}/`;
const STATE_FILE = path.join(HOME_DIR, 'state.json');
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';

const QUICK_FLOWS = {
  edit_image: {
    label: 'Edit Image',
    uploadButton: 'Add your image',
    kind: 'image',
    timeoutMs: TIMEOUTS.editImage,
    description: 'Edit an image with Flow Agent',
  },
  edit_video: {
    label: 'Edit Video',
    uploadButton: 'Add your video',
    kind: 'video',
    timeoutMs: TIMEOUTS.editVideo,
    description: 'Edit a video with Flow Agent',
  },
  extend_video: {
    label: 'Extend Video',
    uploadButton: 'Add your video',
    kind: 'video',
    timeoutMs: TIMEOUTS.editVideo,
    description: 'Extend a video with Flow Agent',
  },
};

const VIDEO_MODELS = new Set(['veo-lite', 'veo', 'veo3.1-lite', 'veo-3.1-lite', 'veo_lite', 'omni', 'omni-1.2', 'omni1.2', 'omni-flash', 'omni-1.2-flash', 'Veo 3.1 - Lite', 'Omni 1.2 Flash']);
const IMAGE_MODELS = new Set(['nano3', 'nano-3', 'nano-banana-3', 'banana3', 'nano2.1', 'nano2', 'nano-2.1', 'nano-banana-2.1', 'banana2.1', 'pro', 'nano2-lite', 'nano-2-lite', 'nano-lite', 'lite', 'banana2lite', 'Nano Banana 3', 'Nano Banana 2.1', 'Nano Banana 2 Lite']);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function norm(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

function cleanTitle(text, fallback) {
  const cleaned = String(text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > 60 ? `${cleaned.slice(0, 57).trimEnd()}…` : cleaned;
}

function expandHome(p) {
  if (!p) return p;
  if (p === '~') return process.env.HOME || p;
  if (p.startsWith('~/')) return path.join(process.env.HOME || '', p.slice(2));
  return p;
}

function assertUuid(value, name = 'id') {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new FlowError(`${name} must be a UUID, got: ${JSON.stringify(value)}`, { code: 'BAD_ARGUMENT' });
  }
  return value;
}

function localStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function extForKind(kind) {
  return kind === 'video' ? 'mp4' : kind === 'image' ? 'jpg' : 'bin';
}

function resolveOutputTarget(out, { kind, mediaId, index, total, stamp }) {
  const shortId = mediaId.slice(0, 8);
  const ext = extForKind(kind);
  const autoSingle = `flow-${kind}-${stamp}-${shortId}.${ext}`;
  if (!out) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    return path.join(OUTPUT_DIR, autoSingle);
  }
  const target = path.resolve(expandHome(out));
  const extName = path.extname(target);
  const isDir = (fs.existsSync(target) && fs.statSync(target).isDirectory()) || /[\\/]$/.test(out);
  if (total === 1) {
    if (isDir) {
      fs.mkdirSync(target, { recursive: true });
      return path.join(target, autoSingle);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    return target;
  }
  if (extName) {
    const dir = path.dirname(target);
    const base = path.basename(target, extName);
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${base}-${index + 1}${extName || `.${ext}`}`);
  }
  fs.mkdirSync(target, { recursive: true });
  return path.join(target, `flow-${kind}-${stamp}-${shortId}-${index + 1}.${ext}`);
}

function readStateFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

function writeStateFile(patch) {
  try {
    fs.mkdirSync(HOME_DIR, { recursive: true });
    const next = { ...readStateFile(), ...patch };
    fs.writeFileSync(STATE_FILE, `${JSON.stringify(next, null, 2)}\n`);
    return next;
  } catch { return { ...readStateFile(), ...patch }; }
}

function projectIdFromUrl(url) {
  const m = String(url || '').match(/\/project\/([0-9a-f-]{36})/i);
  return m && UUID_RE.test(m[1]) ? m[1] : null;
}

export function createFlows(ctx) {
  const ext = (op, params = {}, timeoutMs = 60_000) => ctx.callExt(op, params, timeoutMs);

  async function ui(action, extra = {}, timeoutMs = 60_000) {
    return ext('ui', { action, ...extra }, timeoutMs);
  }

  async function rpcCall(rpcid, payload, { ensure = true } = {}) {
    try {
      return await ext('rpc', { rpcid, payload }, TIMEOUTS.rpc);
    } catch (error) {
      const retryable = ['NO_RELAY', 'NO_WORKER', 'RELAY_DISCONNECTED', 'RELAY_TIMEOUT'];
      if (ensure && retryable.includes(error.code)) {
        await ext('navigate', { url: FLOW_HOME, force: false }, 45_000);
        await sleep(700);
        return ext('rpc', { rpcid, payload }, TIMEOUTS.rpc);
      }
      throw error;
    }
  }

  async function getState() {
    return ui('state', {}, 15_000);
  }

  async function waitForState(predicate, { timeoutMs = 25_000, label = 'Flow page state', intervalMs = 400 } = {}) {
    const start = Date.now();
    let last = null;
    let lastError = null;
    while (Date.now() - start < timeoutMs) {
      try {
        const state = await getState();
        last = state;
        if (predicate(state)) return state;
      } catch (error) {
        lastError = error;
      }
      await sleep(intervalMs);
    }
    const details = last
      ? { url: last.url, heading: last.heading, dialogHeadings: last.dialogHeadings, bodyTail: last.bodyTail }
      : { lastError: errorMessage(lastError) };
    throw new FlowError(`Timed out waiting for ${label}.`, { code: 'UI_TIMEOUT', details });
  }

  async function throwIfLoginRequired(error) {
    if (!(error instanceof FlowError) || !['UI_TIMEOUT', 'RELAY_TIMEOUT', 'NO_RELAY'].includes(error.code)) return;
    try {
      const info = await ext('info', {}, 10_000);
      const url = info?.worker?.url || '';
      if (/accounts\.google\.com/.test(url)) {
        throw new FlowError('Sign in to Google Flow in the worker tab.', {
          code: 'LOGIN_REQUIRED',
          hint: 'Open the Google Flow MCP Bridge extension popup and click "Open Flow worker tab in front", then sign in to flow.google.com. Retry afterwards.',
        });
      }
    } catch (inner) {
      if (inner instanceof FlowError && inner.code === 'LOGIN_REQUIRED') throw inner;
    }
  }

  async function clickTrusted(spec, { attempts = 1, delayMs = 500 } = {}) {
    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        return await ext('click', { spec, trusted: true }, 30_000);
      } catch (error) {
        lastError = error;
        if (error.code !== 'ELEMENT_NOT_FOUND' || attempt === attempts - 1) throw error;
        await sleep(delayMs);
      }
    }
    throw lastError;
  }

  async function clickJs(spec) {
    return ext('click', { spec, trusted: false }, 20_000);
  }

  async function readCredits() {
    const frame = await rpcCall('nzlxg', []);
    return parseCredits(frame);
  }

  async function creditsSafe() {
    try { return (await readCredits()).credits; } catch { return null; }
  }

  async function createProject(title) {
    const clean = cleanTitle(title, 'Flow MCP');
    const frame = await rpcCall('jHPbke', ['projects/*', [null, [clean]], [null, 22]]);
    if (!Array.isArray(frame) || typeof frame[0] !== 'string') {
      throw new FlowError('Flow did not return a new project id. The project may not have been created.', { code: 'PROJECT_CREATE_FAILED', details: { reply: frame } });
    }
    return { id: frame[0], title: Array.isArray(frame[1]) && typeof frame[1][0] === 'string' ? frame[1][0] : clean };
  }

  async function readProjectContents(projectId) {
    assertUuid(projectId, 'project_id');
    const frame = await rpcCall('Zzl0ze', [`projects/${projectId}`, null, null, null, [1]]);
    try {
      return parseProjectContents(frame);
    } catch (error) {
      if (error instanceof FlowFormatError) throw new FlowError(error.message, { code: 'FLOW_FORMAT', details: error.details });
      throw error;
    }
  }

  async function readProjectContentsWithRetry(projectId, attempts = 4, delayMs = 1200) {
    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try { return await readProjectContents(projectId); } catch (error) {
        lastError = error;
        if (attempt < attempts - 1) await sleep(delayMs);
      }
    }
    throw lastError;
  }

  function rememberProject(projectId) {
    if (typeof projectId === 'string' && UUID_RE.test(projectId)) {
      writeStateFile({ defaultProjectId: projectId, updatedAt: new Date().toISOString() });
    }
  }

  // Reuse the project the user is already working in instead of creating a new
  // one for every call: explicit project_id > project open in the Flow tab >
  // saved default project > newest Flow project > create a new project.
  async function resolveProjectForGeneration(args, title) {
    if (args.project_id) {
      const id = assertUuid(args.project_id, 'project_id');
      rememberProject(id);
      return { projectId: id, projectTitle: null, source: 'explicit' };
    }
    if (!args.new_project) {
      let info = null;
      try { info = await ext('info', {}, 10_000); } catch { /* ignore */ }
      // Prefer the project in the user's currently active Flow tab, then the
      // remembered worker tab's project.
      const tabs = Array.isArray(info?.flowTabs) ? info.flowTabs : [];
      const activeProjectTab = tabs.find((t) => t.active && projectIdFromUrl(t.url));
      const workerProject = projectIdFromUrl(info?.worker?.url || '');
      const current = (activeProjectTab && projectIdFromUrl(activeProjectTab.url)) || workerProject;
      if (current) {
        rememberProject(current);
        return { projectId: current, projectTitle: null, source: activeProjectTab ? 'current_flow_tab' : 'worker_tab' };
      }
      const saved = readStateFile().defaultProjectId;
      if (typeof saved === 'string' && UUID_RE.test(saved)) {
        try {
          await readProjectContents(saved);
          rememberProject(saved);
          return { projectId: saved, projectTitle: null, source: 'saved_default' };
        } catch { writeStateFile({ defaultProjectId: null }); }
      }
      try {
        const frame = await rpcCall('UpteDb', ['projects/*', 1, null, null, null, null, [1]]);
        const page = parseProjectsPage(frame, { limit: 1 });
        if (page.projects[0]) {
          rememberProject(page.projects[0].id);
          return { projectId: page.projects[0].id, projectTitle: page.projects[0].title || null, source: 'latest_project' };
        }
      } catch { /* fall through and create a project */ }
    }
    const created = await createProject(title);
    rememberProject(created.id);
    return { projectId: created.id, projectTitle: created.title, source: 'new_project' };
  }

  async function lookupMedia(mediaId, kind) {
    assertUuid(mediaId, 'media_id');
    const frame = await rpcCall('as29s', [mediaId]);
    try {
      return parseMediaLookup(frame, mediaId, { kind });
    } catch (error) {
      if (error instanceof FlowFormatError) throw new FlowError(error.message, { code: 'FLOW_FORMAT', details: error.details });
      throw error;
    }
  }

  async function downloadOutput(mediaId, kind, targetPath, attempts = 4) {
    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const lookup = await lookupMedia(mediaId, kind);
        const response = await fetch(lookup.downloadUrl, {
          method: 'GET',
          redirect: 'follow',
          headers: { 'user-agent': USER_AGENT },
        });
        if (!response.ok) {
          const error = new FlowError(`Flow media download failed with HTTP ${response.status}.`, { code: 'DOWNLOAD_FAILED' });
          error.retryable = response.status === 403 || response.status === 404 || response.status >= 500;
          throw error;
        }
        const contentType = response.headers.get('content-type') || '';
        if (/text\/html/i.test(contentType)) {
          const error = new FlowError('Flow returned an HTML page instead of media. The signed URL may have expired.', { code: 'DOWNLOAD_FAILED' });
          error.retryable = true;
          throw error;
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (!bytes.length) throw new FlowError('Flow returned an empty media file.', { code: 'DOWNLOAD_FAILED' });
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, bytes);
        return {
          mediaId,
          kind: lookup.kind || kind,
          path: targetPath,
          bytes: bytes.length,
          contentType: contentType || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
        };
      } catch (error) {
        lastError = error;
        const retryable = error instanceof FlowError
          ? (error.retryable !== false && ['FLOW_FORMAT', 'DOWNLOAD_FAILED', 'RPC_TIMEOUT', 'RELAY_TIMEOUT', 'RPC_ERROR', 'EXT_TIMEOUT'].includes(error.code))
          : true;
        if (!retryable || attempt === attempts - 1) break;
        await sleep(1600);
      }
    }
    throw lastError instanceof FlowError
      ? lastError
      : new FlowError(`Could not download media ${mediaId}: ${errorMessage(lastError)}`, { code: 'DOWNLOAD_FAILED' });
  }

  async function downloadOutputs(outputs, { kind, out }) {
    const total = outputs.length;
    const stamp = localStamp();
    const files = [];
    for (let i = 0; i < outputs.length; i++) {
      const output = outputs[i];
      const target = resolveOutputTarget(out, { kind, mediaId: output.mediaId, index: i, total, stamp });
      const file = await downloadOutput(output.mediaId, kind, target);
      files.push({
        ...file,
        index: i + 1,
        itemId: output.itemId,
        caption: output.caption,
        dims: output.dims,
        model: output.model,
        sizeBytes: output.sizeBytes,
      });
    }
    return files;
  }

  function mergeReadyOutputs(parsed, baseline, kind) {
    const ready = [];
    const seen = new Set();
    for (const item of parsed.items) {
      const mediaId = item.mediaId;
      if (!mediaId || baseline.has(mediaId) || seen.has(mediaId)) continue;
      const rec = item.media || parsed.mediaById.get(mediaId);
      if (!rec || !rec.url) continue;
      if (kind && rec.kind && rec.kind !== 'unknown' && rec.kind !== kind) continue;
      seen.add(mediaId);
      ready.push({
        mediaId,
        itemId: item.id,
        caption: item.caption || rec.caption || '',
        kind: rec.kind || kind || 'unknown',
        model: rec.model || null,
        dims: rec.dims || null,
        sizeBytes: rec.sizeBytes || null,
        prompt: rec.prompt || null,
      });
    }
    return ready;
  }

  async function waitForOutputs(projectId, baseline, { expectedCount = null, timeoutMs, quietMs = 6000, kind = null, autoApprove = false, maxCredits = null } = {}) {
    const start = Date.now();
    let ready = [];
    let lastCountChange = 0;
    let lastError = null;
    let lastState = null;
    const approvals = [];
    let lastApprovalAction = 0;
    while (Date.now() - start < timeoutMs) {
      // Flow Agent (quick flows) may pause and ask for explicit approval of the
      // credit cost, e.g. "Generate 1 video, costing 24 credits?". Handle it
      // through the same trusted-click path, honouring the caller's cap.
      if (autoApprove) {
        try {
          const st = await getState();
          lastState = st;
          if (st.approval && st.approval.pending && Date.now() - lastApprovalAction > 2500) {
            lastApprovalAction = Date.now();
            const cost = Number(st.approval.cost);
            if (Number.isFinite(cost) && cost > Number(maxCredits)) {
              try { await clickTrusted({ role: 'button', text: 'Reject', exact: true }); } catch { /* ignore */ }
              throw new FlowError(
                `Flow Agent asked to spend ${cost} credits, which exceeds max_credits=${maxCredits}. The request was rejected.`,
                { code: 'CREDIT_LIMIT', details: { estimatedCredits: cost, maxCredits: Number(maxCredits), approval: st.approval } },
              );
            }
            await clickTrusted({ role: 'button', text: 'Approve', exact: true });
            approvals.push({ cost, kind: st.approval.kind, count: st.approval.count, text: st.approval.text });
            await sleep(900);
          }
        } catch (error) {
          if (error instanceof FlowError && error.code === 'CREDIT_LIMIT') throw error;
          // Transient state/click errors: the next loop iteration will retry.
        }
      }

      let parsed;
      try {
        parsed = await readProjectContents(projectId);
      } catch (error) {
        lastError = error;
        await sleep(2000);
        continue;
      }
      const next = mergeReadyOutputs(parsed, baseline, kind);
      if (next.length !== ready.length) lastCountChange = Date.now();
      ready = next;
      const elapsed = Date.now() - start;

      if (expectedCount && ready.length >= expectedCount) {
        await sleep(2200);
        try {
          const again = await readProjectContents(projectId);
          const combined = mergeReadyOutputs(again, baseline, kind);
          return { outputs: combined.length ? combined : ready, waitedMs: Date.now() - start, approvals };
        } catch {
          return { outputs: ready, waitedMs: elapsed, approvals };
        }
      }
      if (!expectedCount && ready.length > 0 && Date.now() - lastCountChange >= quietMs) {
        return { outputs: ready, waitedMs: elapsed, approvals };
      }
      await sleep(2000);
    }
    if (ready.length) {
      return {
        outputs: ready,
        waitedMs: Date.now() - start,
        approvals,
        warning: `Timed out before all expected outputs arrived; returning ${ready.length} completed output(s).`,
      };
    }
    let pageTail = null;
    try { pageTail = (lastState || (await getState())).bodyTail; } catch { /* ignore */ }
    throw new FlowError(`Flow did not finish generating within ${Math.round(timeoutMs / 1000)} seconds.`, {
      code: 'GENERATION_TIMEOUT',
      details: {
        projectId,
        waitedMs: Date.now() - start,
        pageTail,
        pendingApproval: lastState?.approval?.pending ? lastState.approval : undefined,
        lastRpcError: lastError ? errorMessage(lastError) : undefined,
      },
      hint: 'The generation may still be running in Flow. Open the worker tab from the extension popup to check for policy, credit or account messages.',
    });
  }

  // ---------------------------------------------------------- status/read tools

  async function status() {
    let info = await ext('info', {}, 15_000);
    let loginUrl = info.worker && /accounts\.google\.com/.test(info.worker.url || '') ? info.worker.url : null;
    if (!info.worker) {
      try {
        await ext('navigate', { url: FLOW_HOME, force: false }, 45_000);
        info = await ext('info', {}, 15_000);
      } catch (error) {
        await throwIfLoginRequired(error);
        throw error;
      }
      if (info.worker && /accounts\.google\.com/.test(info.worker.url || '')) loginUrl = info.worker.url;
    }
    if (loginUrl) {
      return {
        ok: false,
        loginRequired: true,
        extension: info,
        message: 'Sign in to Google Flow in the worker tab.',
        hint: 'Open the extension popup and click "Open Flow worker tab in front". After signing in, run flow_status again.',
      };
    }

    let state = null;
    let pageInfo = null;
    let credits = null;
    let rpcError = null;
    try {
      state = await waitForState((s) => s.readyState === 'complete' && (s.signedIn || s.loginPage || s.heading), { timeoutMs: 20_000, label: 'Flow page' });
    } catch (error) {
      rpcError = errorMessage(error);
    }
    if (state) {
      try { pageInfo = await ext('rpc', { rpcid: '__pageInfo', payload: [] }, 15_000); } catch { /* optional */ }
      try { credits = (await readCredits()).credits; } catch (error) { rpcError = errorMessage(error); }
    }
    const signedIn = !!(state && (state.signedIn || pageInfo?.email || credits !== null));
    return {
      ok: signedIn,
      loginRequired: !signedIn,
      extension: { version: info.version, bridgeConnected: true, debuggerAttached: info.debuggerAttached },
      worker: info.worker,
      page: state ? {
        url: state.url,
        title: state.title,
        heading: state.heading,
        projectId: state.projectId,
        signedIn,
      } : null,
      account: pageInfo ? { email: pageInfo.email } : null,
      credits,
      ...(state ? {} : { error: rpcError || 'Flow page did not respond.' }),
      ...(signedIn ? {} : { hint: 'Make sure the worker tab is signed in to flow.google.com. Use the extension popup to bring it to the front.' }),
    };
  }

  async function credits() {
    const beforeInfo = await ext('info', {}, 10_000);
    if (beforeInfo.worker && /accounts\.google\.com/.test(beforeInfo.worker.url || '')) {
      throw new FlowError('Sign in to Google Flow in the worker tab first.', { code: 'LOGIN_REQUIRED', hint: 'Open the extension popup and bring the Flow worker tab to the front.' });
    }
    return readCredits();
  }

  async function projects(args = {}) {
    const limit = Math.min(Math.max(Number(args.limit) || 30, 1), 100);
    const token = args.page_token || null;
    const frame = await rpcCall('UpteDb', ['projects/*', limit, token, null, null, null, [1]]);
    let page;
    try { page = parseProjectsPage(frame, { limit }); } catch (error) {
      if (error instanceof FlowFormatError) throw new FlowError(error.message, { code: 'FLOW_FORMAT' });
      throw error;
    }
    return { count: page.projects.length, projects: page.projects, nextPageToken: page.nextPageToken };
  }

  async function projectMedia(args = {}) {
    const projectId = assertUuid(args.project_id, 'project_id');
    const parsed = await readProjectContents(projectId);
    const items = parsed.items.map((item) => {
      const rec = item.media;
      return {
        itemId: item.id,
        caption: item.caption || '',
        mediaId: item.mediaId,
        kind: rec?.kind || 'unknown',
        model: rec?.model || null,
        dims: rec?.dims || null,
        sizeBytes: rec?.sizeBytes || null,
        ready: !!(rec && rec.url),
      };
    });
    const media = parsed.media.map((rec) => ({
      mediaId: rec.id,
      workflowId: rec.workflowId,
      kind: rec.kind,
      model: rec.model,
      dims: rec.dims,
      sizeBytes: rec.sizeBytes,
      prompt: rec.prompt,
      caption: rec.caption || '',
      createdAt: rec.createdAt,
    }));
    return { projectId, items, media };
  }

  async function downloadMedia(args = {}) {
    const mediaId = assertUuid(args.media_id, 'media_id');
    const kind = args.kind === 'video' || args.kind === 'image' ? args.kind : undefined;
    const target = resolveOutputTarget(args.out, { kind: kind || 'media', mediaId, index: 0, total: 1, stamp: localStamp() });
    let result;
    if (kind) {
      result = await downloadOutput(mediaId, kind, target);
    } else {
      // Resolve kind from as29s first, then download to a file name with the right extension.
      const lookup = await lookupMedia(mediaId, undefined);
      const finalKind = lookup.kind === 'video' ? 'video' : 'image';
      let finalTarget = target;
      if (!args.out) finalTarget = resolveOutputTarget(args.out, { kind: finalKind, mediaId, index: 0, total: 1, stamp: localStamp() });
      else if (path.extname(target).toLowerCase() === '.bin') finalTarget = target.replace(/\.bin$/i, `.${extForKind(finalKind)}`);
      result = await downloadOutput(mediaId, finalKind, finalTarget);
    }
    return result;
  }

  // ---------------------------------------------------------- manual composer helpers

  async function openProjectComposer(projectId) {
    const url = `${FLOW_ORIGIN}/project/${projectId}`;
    try {
      await ext('navigate', { url, force: false }, 45_000);
      let state = await waitForState(
        (s) => s.projectId === projectId && s.readyState !== 'loading' && (s.hasSettingsTrigger || s.agentToggle) && s.editor.found,
        { timeoutMs: TIMEOUTS.uiReady, label: 'Flow project composer' },
      );
      if (state.agentPressed === true) {
        // New projects may open with Flow Agent mode on. Toggle it off once and wait
        // for the manual composer; only retry with a JS click if the trusted click
        // did not change the state (otherwise a second click would switch it back on).
        let toggled = false;
        try {
          await clickTrusted({ role: 'button', aria: 'Flow Agent' });
          await waitForState(
            (s) => s.projectId === projectId && (s.agentPressed !== true || s.hasSettingsTrigger),
            { timeoutMs: 5000, label: 'Flow Agent toggle' },
          );
          toggled = true;
        } catch { /* fall back to JS click below */ }
        if (!toggled) {
          try { await clickJs({ role: 'button', aria: 'Flow Agent' }); } catch { /* ignore */ }
        }
        state = await waitForState((s) => s.projectId === projectId && s.agentPressed !== true && s.hasSettingsTrigger, { timeoutMs: 12_000, label: 'manual Flow composer' });
      }
      if (!state.hasSettingsTrigger) {
        throw new FlowError('Flow did not show its manual composer for this project.', { code: 'NO_COMPOSER', details: { url: state.url, bodyTail: state.bodyTail } });
      }
      return state;
    } catch (error) {
      await throwIfLoginRequired(error);
      throw error;
    }
  }

  async function applySettings(settingsArgs) {
    const clean = {};
    for (const key of ['mode', 'videoType', 'aspect', 'model', 'resolution', 'durationSeconds', 'thinking', 'count']) {
      if (settingsArgs[key] !== undefined && settingsArgs[key] !== null && settingsArgs[key] !== '') clean[key] = settingsArgs[key];
    }
    let result;
    try {
      result = await ui('configureSettings', { args: clean }, 45_000);
    } catch (error) {
      try { await ui('closeSettings', {}, 5000); } catch { /* ignore */ }
      throw error;
    }
    let closeResult = await ui('closeSettings', {}, 5000);
    if (!closeResult.closed) {
      try { await clickTrusted({ role: 'button', aria: 'Settings trigger' }); } catch { /* ignore */ }
      await waitForState((s) => !s.settingsOpen, { timeoutMs: 6000, label: 'settings panel to close' }).catch(() => {});
    }
    return result;
  }

  function parseCreditsText(text) {
    const m = /(\d[\d,]*)\s*credit/i.exec(String(text || ''));
    return m ? Number(m[1].replace(/,/g, '')) : null;
  }

  function assertPrompt(prompt) {
    if (typeof prompt !== 'string' || !prompt.trim()) {
      throw new FlowError('prompt is required and must be a non-empty string.', { code: 'BAD_ARGUMENT' });
    }
    return prompt.trim();
  }

  function assertExistingFile(p, name = 'file') {
    const resolved = path.resolve(expandHome(String(p || '')));
    let stat;
    try { stat = fs.statSync(resolved); } catch { stat = null; }
    if (!stat || !stat.isFile()) {
      throw new FlowError(`${name} does not exist or is not a file: ${resolved || p}`, { code: 'BAD_ARGUMENT' });
    }
    return resolved;
  }

  async function setPromptAndWait(prompt, { kind = 'manual', timeoutMs = 8000 } = {}) {
    const result = await ui('setPrompt', { text: prompt }, 20_000);
    const wanted = lowFirst(norm(prompt).slice(0, 28));
    if (!wanted || !lowFirst(norm(result.editorText)).includes(wanted)) {
      throw new FlowError('Flow prompt editor did not accept the prompt text.', { code: 'PROMPT_NOT_SET', details: { editorText: result.editorText, wanted: prompt.slice(0, 80) } });
    }
    const state = await waitForState(
      (s) => s.start.found && s.start.kind === kind && !s.start.disabled,
      { timeoutMs, label: 'Start generation to become available' },
    );
    return { state, editorText: result.editorText };
  }

  function lowFirst(s) { return String(s || '').toLowerCase(); }

  async function attachStartFrame(filePath) {
    await clickTrusted({ selector: 'button.empty-chip', text: 'Start', exact: true }, { attempts: 4, delayMs: 500 });
    try {
      await waitForState((s) => s.dialogHeadings.some((h) => /select a frame image/i.test(h)), { timeoutMs: 15_000, label: 'frame image picker' });
    } catch (error) { await throwIfLoginRequired(error); throw error; }
    await ext('upload', { spec: { role: 'button', text: 'Upload media' }, filePath }, 120_000);
    const selection = await ui('selectFrameAsset', { args: { fileName: path.basename(filePath) } }, 90_000);
    if (selection.needsAddClick) {
      await clickTrusted({ role: 'button', text: 'Add to prompt' }, { attempts: 5, delayMs: 400 });
    }
    await waitForState(
      (s) => !s.assetPickerOpen && !s.dialogHeadings.some((h) => /select a frame image/i.test(h)) && s.frameStartEmpty === false,
      { timeoutMs: 20_000, label: 'start frame to be attached' },
    );
    return selection;
  }

  // Attach a local image as an ingredient through the manual composer's "+"
  // (Add ingredients to the prompt box) picker, using the same upload/asset
  // picker as the Start-frame flow.
  async function attachIngredient(filePath) {
    const before = await getState();
    const beforeCount = Number(before.ingredientCount) || 0;
    try {
      // The "+" button opens reliably with a plain DOM click; fall back to a
      // trusted CDP click if a future build needs real pointer events.
      await clickJs({ role: 'button', aria: 'Add ingredients to the prompt box' });
      await waitForState((s) => s.assetPickerOpen === true, { timeoutMs: 4000, label: 'ingredients picker' });
    } catch (firstError) {
      try {
        await clickTrusted({ role: 'button', aria: 'Add ingredients to the prompt box' }, { attempts: 3, delayMs: 500 });
        await waitForState((s) => s.assetPickerOpen === true, { timeoutMs: 12_000, label: 'ingredients picker' });
      } catch (error) {
        await throwIfLoginRequired(error);
        throw error;
      }
    }
    await ext('upload', { spec: { role: 'button', text: 'Upload media' }, filePath }, 120_000);
    const selection = await ui('selectFrameAsset', { args: { fileName: path.basename(filePath) } }, 90_000);
    if (selection.needsAddClick) {
      await clickTrusted({ role: 'button', text: 'Add to prompt' }, { attempts: 5, delayMs: 400 });
    }
    await waitForState(
      (s) => !s.assetPickerOpen && (Number(s.ingredientCount) || 0) > beforeCount,
      { timeoutMs: 20_000, label: 'ingredient image to be attached' },
    );
    return { ...selection, ingredientCount: beforeCount + 1 };
  }

  // ---------------------------------------------------------- manual image generation

  async function generateImage(args = {}) {
    const prompt = assertPrompt(args.prompt);
    const count = args.count === undefined || args.count === null ? 1 : Number(args.count);
    if (!Number.isInteger(count) || count < 1 || count > 4) throw new FlowError('count must be an integer from 1 to 4.', { code: 'BAD_ARGUMENT' });
    if (args.model && !IMAGE_MODELS.has(args.model)) {
      throw new FlowError(`Unsupported image model "${args.model}". Try nano3, nano2, or nano2-lite.`, { code: 'BAD_ARGUMENT' });
    }
    const creditsBefore = await creditsSafe();
    const resolvedProject = await resolveProjectForGeneration(args, cleanTitle(prompt, 'Flow MCP Image'));
    const projectId = resolvedProject.projectId;
    const projectTitle = resolvedProject.projectTitle;
    const projectSource = resolvedProject.source;
    const state = await openProjectComposer(projectId);
    rememberProject(projectId);
    const baseline = new Set((await readProjectContentsWithRetry(projectId)).items.map((i) => i.mediaId).filter(Boolean));
    const settings = await applySettings({
      mode: 'image',
      aspect: args.aspect || null,
      model: args.model || null,
      thinking: args.thinking || null,
      count,
    });
    await setPromptAndWait(prompt, { kind: 'manual' });
    // Confirm we are still on the same manual composer page and settings are closed.
    const before = await getState();
    if (before.projectId !== projectId || before.start.kind !== 'manual' || before.settingsOpen) {
      throw new FlowError('Flow composer is not in the expected state before generation.', { code: 'UI_STATE', details: { projectId, state: { url: before.url, start: before.start, settingsOpen: before.settingsOpen } } });
    }
    await clickTrusted({ role: 'button', aria: 'Start generation' });
    await sleep(700);

    const { outputs, warning, waitedMs } = await waitForOutputs(projectId, baseline, {
      expectedCount: count,
      timeoutMs: Number(args.timeout_ms) || TIMEOUTS.image,
      kind: 'image',
    });
    const files = await downloadOutputs(outputs.filter((o) => o.kind !== 'video'), { kind: 'image', out: args.out || null });
    const creditsAfter = await creditsSafe();
    return {
      ok: true,
      kind: 'image',
      projectId,
      projectTitle: projectTitle || projectId,
      projectSource,
      prompt,
      settings: normalizeSettingsSummary(settings),
      outputs: files.length,
      files: files.map(publicFile),
      media: outputs.map((o) => ({ mediaId: o.mediaId, itemId: o.itemId, caption: o.caption })),
      ...(creditsBefore !== null && creditsAfter !== null ? { creditsBefore, creditsAfter, creditsSpent: creditsBefore - creditsAfter } : {}),
      waitedMs,
      ...(warning ? { warning } : {}),
    };
  }

  // ---------------------------------------------------------- manual video generation

  async function generateVideo(args = {}) {
    const prompt = assertPrompt(args.prompt);
    const count = args.count === undefined || args.count === null ? 1 : Number(args.count);
    if (!Number.isInteger(count) || count < 1 || count > 4) throw new FlowError('count must be an integer from 1 to 4.', { code: 'BAD_ARGUMENT' });
    const model = args.model || 'veo-lite';
    if (!VIDEO_MODELS.has(model)) throw new FlowError(`Unsupported video model "${model}". Try veo-lite or omni.`, { code: 'BAD_ARGUMENT' });
    const aspect = args.aspect || '16:9';
    if (!['16:9', '9:16'].includes(aspect)) throw new FlowError('Video aspect must be 16:9 or 9:16.', { code: 'BAD_ARGUMENT' });
    const imagePath = args.image_path ? assertExistingFile(args.image_path, 'image_path') : null;
    let videoType;
    if (args.video_type !== undefined && args.video_type !== null && args.video_type !== '') {
      videoType = String(args.video_type).toLowerCase();
      if (!['frames', 'ingredients'].includes(videoType)) {
        throw new FlowError('video_type must be "frames" or "ingredients".', { code: 'BAD_ARGUMENT' });
      }
    } else {
      videoType = imagePath ? 'frames' : 'ingredients';
    }
    if (videoType === 'frames' && !imagePath) {
      throw new FlowError('video_type="frames" needs image_path (the start frame). Use video_type="ingredients" or omit video_type for prompt-only text-to-video.', { code: 'BAD_ARGUMENT' });
    }
    const resolution = args.resolution || (String(model).toLowerCase().includes('omni') ? '360p' : '720p');
    if (!['360p', '720p'].includes(resolution)) throw new FlowError('resolution must be 360p or 720p.', { code: 'BAD_ARGUMENT' });
    let durationSeconds = null;
    if (args.duration_seconds !== undefined && args.duration_seconds !== null && args.duration_seconds !== '') {
      durationSeconds = Number(args.duration_seconds);
      if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 60) {
        throw new FlowError('duration_seconds must be a whole number of seconds (Omni 1.2 Flash: 3-15s; Veo 3.1 Lite: fixed 8s).', { code: 'BAD_ARGUMENT' });
      }
    }

    const creditsBefore = await creditsSafe();
    const resolvedProject = await resolveProjectForGeneration(args, cleanTitle(prompt, 'Flow MCP Video'));
    const projectId = resolvedProject.projectId;
    const projectTitle = resolvedProject.projectTitle;
    const projectSource = resolvedProject.source;
    await openProjectComposer(projectId);
    rememberProject(projectId);
    const baseline = new Set((await readProjectContentsWithRetry(projectId)).items.map((i) => i.mediaId).filter(Boolean));
    const settings = await applySettings({
      mode: 'video',
      videoType,
      aspect,
      model,
      resolution,
      durationSeconds,
      count,
    });
    const estimatedCredits = parseCreditsText(settings?.settings?.creditsText);
    if (args.max_credits !== undefined && args.max_credits !== null && estimatedCredits !== null && estimatedCredits > Number(args.max_credits)) {
      throw new FlowError(`Flow estimates ${estimatedCredits} credit(s), which exceeds max_credits=${args.max_credits}.`, {
        code: 'CREDIT_LIMIT',
        details: { estimatedCredits, maxCredits: Number(args.max_credits), settings: normalizeSettingsSummary(settings) },
      });
    }
    let frameSelection = null;
    let ingredientSelection = null;
    if (imagePath) {
      if (videoType === 'frames') frameSelection = await attachStartFrame(imagePath);
      else ingredientSelection = await attachIngredient(imagePath);
      // Uploading an image can add an item to the project. Re-snapshot the
      // baseline so the uploaded still image is never mistaken for a generated video.
      try {
        const pre = await readProjectContents(projectId);
        for (const item of pre.items) if (item.mediaId) baseline.add(item.mediaId);
      } catch { /* best-effort */ }
    }
    await setPromptAndWait(prompt, { kind: 'manual' });
    const before = await getState();
    if (before.projectId !== projectId || before.start.kind !== 'manual' || before.settingsOpen) {
      throw new FlowError('Flow composer is not in the expected state before generation.', { code: 'UI_STATE', details: { projectId, state: { url: before.url, start: before.start, settingsOpen: before.settingsOpen } } });
    }
    await clickTrusted({ role: 'button', aria: 'Start generation' });
    await sleep(700);

    const { outputs, warning, waitedMs } = await waitForOutputs(projectId, baseline, {
      expectedCount: count,
      timeoutMs: Number(args.timeout_ms) || TIMEOUTS.video,
      kind: 'video',
    });
    const videoOutputs = outputs.filter((o) => o.kind !== 'image');
    const files = await downloadOutputs(videoOutputs.length ? videoOutputs : outputs, { kind: 'video', out: args.out || null });
    const creditsAfter = await creditsSafe();
    const summary = normalizeSettingsSummary(settings, { model, resolution, videoType, aspect });
    return {
      ok: true,
      kind: 'video',
      mode: videoType === 'frames' ? 'image-to-video' : (imagePath ? 'reference-to-video' : 'text-to-video'),
      projectId,
      projectTitle: projectTitle || projectId,
      projectSource,
      prompt,
      videoType,
      resolution: summary.resolution,
      durationSeconds: summary.lengthSeconds,
      aspect,
      settings: summary,
      estimatedCredits: estimatedCredits ?? undefined,
      startedFromImage: frameSelection ? { path: imagePath, selectedAsset: frameSelection.selected || null } : null,
      attachedIngredient: ingredientSelection ? { path: imagePath, selectedAsset: ingredientSelection.selected || null, ingredientCount: ingredientSelection.ingredientCount } : null,
      outputs: files.length,
      files: files.map(publicFile),
      media: outputs.map((o) => ({ mediaId: o.mediaId, itemId: o.itemId, caption: o.caption })),
      ...(creditsBefore !== null && creditsAfter !== null ? { creditsBefore, creditsAfter, creditsSpent: creditsBefore - creditsAfter } : {}),
      waitedMs,
      ...(warning ? { warning } : {}),
    };
  }

  // ---------------------------------------------------------- quick-flow (Flow Agent) generation

  async function openQuickFlow(cfg) {
    await ext('navigate', { url: FLOW_HOME, force: true }, 45_000);
    try {
      await waitForState((s) => s.readyState === 'complete' && /what should we create/i.test(s.heading), { timeoutMs: 25_000, label: 'Flow home page' });
      // Flow remembers whether the home page last showed Quick Flows or Projects.
      // Make sure the Quick Flows tab is selected before looking for quick actions.
      try {
        await clickTrusted({ role: 'tab', text: 'Quick Flows' }, { attempts: 3, delayMs: 400 });
        await sleep(450);
      } catch (error) {
        if (error.code !== 'ELEMENT_NOT_FOUND') throw error;
      }
      try {
        await clickTrusted({ role: 'button', text: 'See all quick actions' }, { attempts: 3, delayMs: 450 });
      } catch (error) {
        if (error.code !== 'ELEMENT_NOT_FOUND') throw error;
      }
      await sleep(900);
      await clickTrusted({ role: 'button', text: cfg.label }, { attempts: 8, delayMs: 500 });
      return await waitForState(
        (s) => s.quickFlowOpen && /^let['’]s/i.test(s.heading) && s.start.found && s.start.kind === 'quick',
        { timeoutMs: 15_000, label: `${cfg.label} quick flow` },
      );
    } catch (error) {
      await throwIfLoginRequired(error);
      throw error;
    }
  }

  async function runQuickFlow(flowKey, args = {}) {
    const cfg = QUICK_FLOWS[flowKey];
    if (!cfg) throw new FlowError(`Unknown quick flow: ${flowKey}`, { code: 'BAD_ARGUMENT' });
    const prompt = assertPrompt(args.prompt);
    const filePath = assertExistingFile(args.file, 'file');
    const maxCredits = args.max_credits !== undefined && args.max_credits !== null ? Number(args.max_credits) : 50;
    if (!Number.isFinite(maxCredits) || maxCredits < 0) throw new FlowError('max_credits must be a non-negative number.', { code: 'BAD_ARGUMENT' });
    const creditsBefore = await creditsSafe();

    await openQuickFlow(cfg);
    await ext('upload', { spec: { role: 'button', text: cfg.uploadButton }, filePath }, 120_000);
    await waitForState((s) => s.uploadAttached && !s.uploading, { timeoutMs: 90_000, label: 'the uploaded file to be attached' });
    await setPromptAndWait(prompt, { kind: 'quick', timeoutMs: 10_000 });
    await clickTrusted({ role: 'button', text: 'Start generation', exact: true });
    await sleep(700);

    let projectState;
    try {
      projectState = await waitForState((s) => !!s.projectId && !s.quickFlowOpen, { timeoutMs: 35_000, label: 'the new Flow project page' });
    } catch (error) {
      await throwIfLoginRequired(error);
      throw error;
    }
    const projectId = projectState.projectId;
    let baseline = new Set();
    try {
      const parsed = await readProjectContentsWithRetry(projectId, 4, 1000);
      baseline = new Set(parsed.items.map((i) => i.mediaId).filter(Boolean));
    } catch { /* baseline stays empty; outputs are still detected */ }

    const { outputs, warning, waitedMs, approvals } = await waitForOutputs(projectId, baseline, {
      expectedCount: null,
      timeoutMs: Number(args.timeout_ms) || cfg.timeoutMs,
      quietMs: 6500,
      kind: cfg.kind,
      autoApprove: true,
      maxCredits,
    });
    const relevant = outputs.filter((o) => !o.kind || o.kind === 'unknown' || o.kind === cfg.kind);
    const chosen = relevant.length ? relevant : outputs;
    const files = await downloadOutputs(chosen, { kind: cfg.kind, out: args.out || null });
    const creditsAfter = await creditsSafe();
    const info = await ext('info', {}, 10_000).catch(() => null);
    const approvedCredits = (approvals || []).reduce((sum, a) => sum + (Number(a.cost) || 0), 0);
    return {
      ok: true,
      kind: cfg.kind,
      mode: flowKey,
      flow: cfg.description,
      projectId,
      projectTitle: projectState.heading || projectId,
      prompt,
      uploadedFile: path.basename(filePath),
      outputs: files.length,
      files: files.map(publicFile),
      media: outputs.map((o) => ({ mediaId: o.mediaId, itemId: o.itemId, caption: o.caption })),
      ...(approvals && approvals.length ? { estimatedCredits: approvedCredits, agentApproval: approvals } : {}),
      ...(creditsBefore !== null && creditsAfter !== null ? { creditsBefore, creditsAfter, creditsSpent: creditsBefore - creditsAfter } : {}),
      ...(info?.worker?.url ? { workerUrl: info.worker.url } : {}),
      waitedMs,
      ...(warning ? { warning } : {}),
    };
  }

  function normalizeSettingsSummary(result, hints = {}) {
    const s = result?.settings || {};
    const radios = Array.isArray(s.radios) ? s.radios : [];
    const checked = radios.filter((r) => r.checked).map((r) => r.text || r.aria).filter(Boolean);
    const checkedRes = radios.find((r) => r.checked && /\d{3,4}p/i.test(`${r.raw || ''} ${r.text || ''} ${r.aria || ''}`));
    const resMatch = checkedRes ? `${checkedRes.raw || ''} ${checkedRes.text || ''}`.match(/\d{3,4}p/i) : null;
    const modelText = `${s.model || ''} ${hints.model || ''}`.toLowerCase();
    const isFixedVeo = /veo/.test(modelText) && !/omni/.test(modelText);
    let lengthSeconds = typeof s.lengthSeconds === 'number' ? s.lengthSeconds : null;
    if (lengthSeconds === null && isFixedVeo) lengthSeconds = 8;
    const selectedVideoType = checked.find((t) => /frames|ingredients/i.test(t));
    const checkedAspect = checked.map((t) => (String(t).match(/\d+:\d+/) || [])[0]).find(Boolean) || null;
    return {
      mode: result?.mode || null,
      aspect: s.aspect || checkedAspect || hints.aspect || null,
      model: s.model || null,
      resolution: (resMatch ? resMatch[0].toLowerCase() : null) || hints.resolution || null,
      videoType: hints.videoType || (selectedVideoType ? selectedVideoType.toLowerCase() : null),
      lengthSeconds,
      lengthText: s.lengthText || (lengthSeconds !== null ? `${lengthSeconds} Sec` : null),
      creditsText: s.creditsText || null,
      selected: checked,
    };
  }

  function publicFile(file) {
    return {
      index: file.index,
      path: file.path,
      mediaId: file.mediaId,
      kind: file.kind,
      bytes: file.bytes,
      contentType: file.contentType,
      dims: file.dims || undefined,
      itemId: file.itemId || undefined,
    };
  }

  return {
    status,
    credits,
    projects,
    createProject: async (args = {}) => {
      const title = cleanTitle(args.title, '');
      if (!title) throw new FlowError('title is required.', { code: 'BAD_ARGUMENT' });
      const created = await createProject(title);
      rememberProject(created.id);
      return created;
    },
    projectMedia,
    downloadMedia,
    generateImage,
    generateVideo,
    editImage: (args = {}) => runQuickFlow('edit_image', args),
    editVideo: (args = {}) => runQuickFlow('edit_video', args),
    extendVideo: (args = {}) => runQuickFlow('extend_video', args),
    opener: { openQuickFlow, getState, waitForState, readCredits, lookupMedia },
  };
}
