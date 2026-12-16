// Parsers for the undocumented Google Flow `batchexecute` payloads used by the
// extension bridge. Shapes were observed live on flow.google.com (December 2026);
// every parser is defensive because Google can change positional fields at any time.

export class FlowFormatError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'FlowFormatError';
    if (details !== undefined) this.details = details;
  }
}

/** Read the credit balance from an `nzlxg` payload: `[total, ..., subscription-ish, ...]`. */
export function parseCredits(frame) {
  if (!Array.isArray(frame)) {
    throw new FlowFormatError('Unexpected credits reply (expected an array).');
  }
  const total = frame[0];
  if (total === null || total === undefined) {
    // Flow omits default-zero fields at a zero balance. Validate the rest of the frame loosely.
    if (Array.isArray(frame[6]) || frame.length >= 3) return { credits: 0 };
    throw new FlowFormatError('Unexpected credits reply shape.');
  }
  if (typeof total !== 'number' || !Number.isFinite(total) || total < 0) {
    throw new FlowFormatError('Unexpected credits value in Flow reply.');
  }
  return { credits: Math.trunc(total) };
}

/** Parse one `UpteDb` project listing page. */
export function parseProjectsPage(frame, { limit = 50 } = {}) {
  if (frame === null || frame === undefined) return { projects: [], nextPageToken: null };
  if (!Array.isArray(frame)) throw new FlowFormatError('Unexpected project listing reply.');
  const rows = Array.isArray(frame[0]) ? frame[0] : [];
  const nextPageToken = typeof frame[1] === 'string' && frame[1] ? frame[1] : null;
  const projects = [];
  for (const row of rows.slice(0, limit)) {
    if (!Array.isArray(row)) continue;
    const id = row[0];
    if (typeof id !== 'string' || !Array.isArray(row[1])) continue;
    const meta = row[1];
    const title = typeof meta[0] === 'string' ? cleanText(meta[0]) : '';
    const ts = Array.isArray(meta[2]) ? meta[2] : null;
    const updatedAt = ts && typeof ts[0] === 'number'
      ? new Date(ts[0] * 1000 + Math.floor((ts[1] || 0) / 1e6)).toISOString()
      : null;
    const thumbnail = firstUrl(meta[3]) || firstUrl(meta[5]) || null;
    const lastMediaId = typeof meta[4] === 'string' ? meta[4] : null;
    projects.push({ id, title, updatedAt, thumbnail, lastMediaId });
  }
  return { projects, nextPageToken };
}

/**
 * Parse one `Zzl0ze` project-contents payload.
 * Returns items (workflow tiles: primary media id + caption) and media records.
 */
export function parseProjectContents(frame) {
  if (!Array.isArray(frame)) throw new FlowFormatError('Unexpected project contents reply.');
  const rawItems = Array.isArray(frame[1]) ? frame[1] : [];
  const rawMedia = Array.isArray(frame[2]) ? frame[2] : [];

  const mediaById = new Map();
  const media = [];
  for (const raw of rawMedia) {
    if (!Array.isArray(raw)) continue;
    const id = raw[0];
    if (typeof id !== 'string') continue;
    const m5 = Array.isArray(raw[5]) ? raw[5] : [];
    const m7 = Array.isArray(raw[7]) ? raw[7] : null;
    const urls = uniqueUrls([
      typeof m5[10] === 'string' ? m5[10] : null,
      typeof m5[5] === 'string' ? m5[5] : null,
      ...collectUrls(raw),
    ]);
    const prompt = typeof m5[1] === 'string' ? cleanText(m5[1], false) : null;
    const model = extractModelKey(m5[6]);
    const kind = inferKind({ m5, m7, raw, urls });
    const dims = readDims(m7);
    const ts = Array.isArray(m5[0]) ? m5[0] : null;
    const rec = {
      id,
      projectId: typeof raw[1] === 'string' ? raw[1] : null,
      workflowId: typeof raw[2] === 'string' ? raw[2] : null,
      kind,
      model,
      prompt,
      dims,
      sizeBytes: Number.isFinite(m5[13]) ? m5[13] : null,
      createdAt: ts && typeof ts[0] === 'number'
        ? new Date(ts[0] * 1000 + Math.floor((ts[1] || 0) / 1e6)).toISOString()
        : null,
      url: typeof m5[10] === 'string' && /^https?:/.test(m5[10])
        ? m5[10]
        : (typeof m5[5] === 'string' && /^https?:/.test(m5[5]) ? m5[5] : (urls[0] || null)),
      urls,
    };
    media.push(rec);
    mediaById.set(id, rec);
  }

  const items = [];
  const seenItems = new Set();
  for (const raw of rawItems) {
    if (!Array.isArray(raw)) continue;
    const itemId = typeof raw[0] === 'string' ? raw[0] : null;
    if (!itemId || seenItems.has(itemId)) continue;
    seenItems.add(itemId);
    const meta = Array.isArray(raw[3]) ? raw[3] : [];
    const caption = typeof meta[0] === 'string' ? cleanText(meta[0]) : '';
    const mediaId = typeof meta[4] === 'string' ? meta[4] : null;
    const rec = mediaId ? mediaById.get(mediaId) || null : null;
    if (rec) rec.caption = caption || rec.caption || '';
    items.push({
      id: itemId,
      caption,
      mediaId,
      projectId: typeof raw[4] === 'string' ? raw[4] : null,
      media: rec,
    });
  }

  return { items, media, mediaById };
}

/**
 * Resolve a downloadable URL from an `as29s` media record.
 * `as29s [mediaId]` returns a signed flow-content.google/image or /video URL.
 */
export function parseMediaLookup(frame, mediaId, { kind } = {}) {
  if (!Array.isArray(frame)) {
    throw new FlowFormatError(
      `Flow returned no media record for ${mediaId}. It may have been deleted, or the generation may have failed.`,
    );
  }
  const urls = uniqueUrls(collectUrls(frame));
  const flowContent = urls.filter((u) => hostOf(u) === 'flow-content.google');
  const videoUrl = flowContent.find((u) => pathOf(u).startsWith('/video/'))
    || urls.find((u) => pathOf(u).includes('/video/'))
    || null;
  const imageUrl = flowContent.find((u) => pathOf(u).startsWith('/image/'))
    || flowContent.find((u) => pathOf(u) !== '/' && !pathOf(u).startsWith('/video/'))
    || urls.find((u) => hostOf(u) === 'lh3.googleusercontent.com')
    || urls.find((u) => pathOf(u).includes('/image/') && !pathOf(u).includes('/videofx/'))
    || null;

  let resolvedKind = kind || null;
  let downloadUrl = null;
  if (resolvedKind === 'video') {
    downloadUrl = videoUrl;
  } else if (resolvedKind === 'image') {
    downloadUrl = imageUrl || videoUrl;
  } else if (videoUrl) {
    resolvedKind = 'video';
    downloadUrl = videoUrl;
  } else if (imageUrl) {
    resolvedKind = 'image';
    downloadUrl = imageUrl;
  } else {
    resolvedKind = 'unknown';
    downloadUrl = flowContent[0] || urls[0] || null;
  }

  if (!downloadUrl) {
    throw new FlowFormatError(
      `No downloadable ${resolvedKind || 'media'} URL was found in Flow's reply for ${mediaId}.`,
      { urls },
    );
  }
  const m5 = Array.isArray(frame[5]) ? frame[5] : [];
  return {
    mediaId,
    kind: resolvedKind,
    downloadUrl,
    urls,
    sizeBytes: Number.isFinite(m5[13]) ? m5[13] : null,
  };
}

// ---------------------------------------------------------------- helpers

export function collectUrls(value, out = [], depth = 0) {
  if (depth > 12 || value === null || value === undefined) return out;
  if (typeof value === 'string') {
    if (/^https?:\/\//.test(value)) out.push(value);
    return out;
  }
  if (typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const v of value) collectUrls(v, out, depth + 1);
    return out;
  }
  for (const k of Object.keys(value)) collectUrls(value[k], out, depth + 1);
  return out;
}

export function uniqueUrls(urls) {
  const seen = new Set();
  const out = [];
  for (const raw of urls) {
    if (typeof raw !== 'string' || !/^https?:\/\//.test(raw)) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return ''; }
}
function pathOf(url) {
  try { return new URL(url).pathname; } catch { return ''; }
}

function firstUrl(v) {
  if (typeof v === 'string' && /^https?:\/\//.test(v)) return v;
  if (Array.isArray(v)) return firstUrl(v[0]);
  return null;
}

function cleanText(s, collapse = true) {
  const cleaned = String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  return collapse ? cleaned.replace(/\s+/g, ' ').trim() : cleaned.trim();
}

function extractModelKey(m6) {
  const strings = collectStrings(m6);
  // Typical keys: "macaron_cookie_t2v_15s_360p", "nano_banana_2", ...
  const key = strings.find((s) => /^[a-z0-9_]+_(t2v|i2v|r2v|image|flash)/i.test(s) || /^(veo|omni|nano|imagen)/i.test(s));
  return key || null;
}

function collectStrings(value, out = [], depth = 0) {
  if (depth > 10 || value === null || value === undefined) return out;
  if (typeof value === 'string') { out.push(value); return out; }
  if (typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const v of value) collectStrings(v, out, depth + 1);
    return out;
  }
  for (const k of Object.keys(value)) collectStrings(value[k], out, depth + 1);
  return out;
}

function inferKind({ m5, m7, urls }) {
  if (Array.isArray(m7?.[1]) && JSON.stringify(m7[1]).match(/\[null,null,\[\d/)) {
    // Video records carry [null, null, [durationSeconds]] in slot 1.
    if (!Array.isArray(m7?.[0]) || m7[0].some((v) => typeof v !== 'string')) return 'video';
  }
  const strings = [...collectStrings(m5[6]), ...collectStrings(m7)].map((s) => s.toLowerCase());
  const joined = strings.join(' ');
  if (/(^|\W)(t2v|i2v|r2v|veo|omni)(\W|$)/.test(joined) || joined.includes('video/') || joined.includes('video/mp4')) return 'video';
  if (joined.includes('image/jpeg') || joined.includes('image/png') || joined.includes('image/webp')
    || /(^|\W)(nano|banana|imagen)(\W|$)/.test(joined) || joined.includes('flow-content.google/image/')) return 'image';
  const paths = urls.map(pathOf).join(' ');
  if (paths.includes('/video/')) return 'video';
  if (paths.includes('/image/') || paths.includes('/asb/')) return 'image';
  return 'unknown';
}

function readDims(m7) {
  const candidates = [];
  for (const idx of [2, 1]) if (Array.isArray(m7?.[idx])) candidates.push(m7[idx]);
  if (Array.isArray(m7?.[0])) {
    for (const v of m7[0]) if (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number')) candidates.push(v);
  }
  for (const c of candidates) {
    if (c.length === 2 && c.every((n) => typeof n === 'number' && n > 0 && n < 20000)) return [c[0], c[1]];
  }
  return null;
}
