// Google Flow MCP Bridge — ISOLATED world relay.
// Receives operations from the background service worker, performs DOM work on
// flow.google.com, and forwards batchexecute calls to the MAIN world page bridge.
(() => {
  const REQ_EVENT = 'flow-mcp:rpc';
  const RES_EVENT = 'flow-mcp:rpc-res';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ------------------------------------------------------------ port plumbing
  let port = null;
  function connect() {
    try {
      port = chrome.runtime.connect({ name: 'flow-mcp-relay' });
    } catch {
      port = null;
      setTimeout(connect, 1000);
      return;
    }
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => {
      port = null;
      setTimeout(connect, 1000);
    });
  }
  function reply(msg) {
    if (!port) return;
    try { port.postMessage({ kind: 'res', ...msg }); } catch { /* extension reloaded */ }
  }
  connect();
  setInterval(() => {
    if (port) {
      try { port.postMessage({ kind: 'ping' }); } catch { /* ignore */ }
    }
  }, 20000);

  // ------------------------------------------------------------ page RPC bridge
  let rpcSeq = 0;
  const rpcPending = new Map();
  document.addEventListener(RES_EVENT, (event) => {
    let msg;
    try { msg = JSON.parse(event.detail); } catch { return; }
    const pending = rpcPending.get(msg.id);
    if (!pending) return;
    rpcPending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.ok) pending.resolve(msg.result);
    else pending.reject(makeError(msg.error?.message || 'Flow RPC failed', msg.error?.rpcCode || msg.error?.httpStatus || 'RPC_ERROR', msg.error));
  });

  function callPageRpc(rpcid, payload = [], timeoutMs = 40000) {
    return new Promise((resolve, reject) => {
      const id = `rpc-${Date.now()}-${++rpcSeq}`;
      const timer = setTimeout(() => {
        rpcPending.delete(id);
        reject(makeError(`Flow RPC ${rpcid} timed out in the page.`, 'RPC_TIMEOUT'));
      }, timeoutMs);
      rpcPending.set(id, { resolve, reject, timer });
      document.dispatchEvent(new CustomEvent(REQ_EVENT, {
        detail: JSON.stringify({ id, rpcid, payload, sourcePath: '/' }),
      }));
    });
  }

  // ------------------------------------------------------------ DOM helpers
  function makeError(message, code, details) {
    const error = new Error(message);
    if (code) error.code = code;
    if (details !== undefined) error.details = details;
    return error;
  }

  const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const low = (s) => norm(s).toLowerCase();

  const IMPLICIT_SELECTORS = {
    button: 'button',
    radio: 'input[type="radio"]',
    menuitem: '[role="menuitem"]',
    menuitemradio: '[role="menuitemradio"]',
    option: 'option,[role="option"]',
    tab: '[role="tab"]',
    heading: 'h1,h2,h3,h4,h5,h6',
    link: 'a[href]',
    textbox: 'textarea,input[type="text"],[contenteditable="true"]',
  };

  function isVisible(el) {
    if (!el || !el.isConnected || !(el instanceof Element)) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function elementInfo(el) {
    const rect = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role'),
      aria: el.getAttribute('aria-label'),
      text: norm(el.innerText || el.textContent).slice(0, 140),
      disabled: !!(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      checked: el.getAttribute('aria-checked'),
      pressed: el.getAttribute('aria-pressed'),
      rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
    };
  }

  function haystack(el) {
    return low(`${el.innerText || el.textContent || ''} ${el.getAttribute('aria-label') || ''}`);
  }

  function matchesText(el, spec) {
    const tv = spec.text;
    const av = spec.aria;
    const textVal = low(el.innerText || el.textContent);
    const ariaVal = low(el.getAttribute('aria-label'));
    if (av !== undefined) {
      const target = low(av);
      const ok = spec.exact ? ariaVal === target : ariaVal.includes(target);
      if (!ok) return false;
    }
    if (tv !== undefined) {
      const target = low(tv);
      if (spec.exact) {
        if (textVal !== target && ariaVal !== target) return false;
      } else if (!haystack(el).includes(target)) {
        return false;
      }
    }
    return true;
  }

  function candidateElements(spec = {}) {
    let nodes = [];
    if (spec.selector) {
      nodes = [...document.querySelectorAll(spec.selector)];
    } else if (spec.role) {
      const set = new Set(document.querySelectorAll(`[role="${spec.role}"]`));
      const implicit = IMPLICIT_SELECTORS[spec.role];
      if (implicit) for (const el of document.querySelectorAll(implicit)) set.add(el);
      nodes = [...set];
    } else if (spec.text !== undefined || spec.aria !== undefined) {
      nodes = [...document.querySelectorAll('button,[role="button"],[role="menuitem"],[role="menuitemradio"],[role="option"],[role="radio"],[role="tab"],a[href]')];
    } else {
      nodes = [];
    }
    return nodes;
  }

  function resolveSpec(spec = {}) {
    const includeHidden = spec.includeHidden === true;
    const all = candidateElements(spec);
    const visible = includeHidden ? all : all.filter(isVisible);
    const matched = visible.filter((el) => matchesText(el, spec));
    if (!matched.length) {
      const available = visible.slice(0, 10).map((el) => `${elementInfo(el).tag}:${elementInfo(el).aria || elementInfo(el).text}`.slice(0, 70));
      throw makeError(
        `Element not found (${describeSpec(spec)}).`,
        'ELEMENT_NOT_FOUND',
        { matched: 0, candidateCount: all.length, visibleCount: visible.length, sample: available },
      );
    }
    const nth = Number.isInteger(spec.nth) ? spec.nth : 0;
    if (nth < 0 || nth >= matched.length) {
      throw makeError(`Element index ${nth} out of range (${describeSpec(spec)}).`, 'ELEMENT_NOT_FOUND', { matched: matched.length });
    }
    return matched[nth];
  }

  function describeSpec(spec = {}) {
    const parts = [];
    if (spec.selector) parts.push(`selector="${spec.selector}"`);
    if (spec.role) parts.push(`role=${spec.role}`);
    if (spec.text !== undefined) parts.push(`${spec.exact ? 'exact text' : 'text'}="${spec.text}"`);
    if (spec.aria !== undefined) parts.push(`aria="${spec.aria}"`);
    return parts.join(', ') || 'empty spec';
  }

  function centerOf(el, scroll = true) {
    if (scroll) {
      try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch { el.scrollIntoView(); }
    }
    const rect = el.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      width: rect.width,
      height: rect.height,
    };
  }

  async function waitFor(fn, { timeoutMs = 6000, intervalMs = 150, label = 'condition' } = {}) {
    const start = Date.now();
    let lastError = null;
    while (Date.now() - start < timeoutMs) {
      try {
        const value = await fn();
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(intervalMs);
    }
    const suffix = lastError ? ` (${lastError.message || lastError})` : '';
    throw makeError(`Timed out waiting for ${label}${suffix}.`, 'UI_TIMEOUT');
  }

  function visibleButtons() {
    return [...document.querySelectorAll('button,[role="button"]')].filter(isVisible);
  }

  function findButtonByTextOrAria(text, { exact = false } = {}) {
    const target = low(text);
    return visibleButtons().find((el) => {
      const t = low(el.innerText || el.textContent);
      const a = low(el.getAttribute('aria-label'));
      return exact ? (t === target || a === target) : (t.includes(target) || a.includes(target));
    }) || null;
  }

  function assetPickerIsOpen() {
    // Both pickers (Start/End frame picker and the "+" ingredients picker) expose
    // an "Upload media" button. An empty ingredients picker ("No assets found.")
    // has no options and no "Add to prompt" button until a file is selected.
    return !!(findButtonByTextOrAria('Upload media') || findButtonByTextOrAria('Add to prompt'));
  }

  function ingredientCount() {
    return [...document.querySelectorAll('button[aria-label="Ingredient"], button.chip-container')].filter(isVisible).length;
  }

  // ------------------------------------------------------------ composer state
  function findEditor() {
    const all = [...document.querySelectorAll('.ProseMirror[contenteditable="true"], [role="textbox"], textarea, input[type="text"]')]
      .filter(isVisible)
      .filter((el) => !el.disabled && !el.readOnly);
    let el = all.find((e) => e.classList.contains('ProseMirror') && /what do you want to create|what’s next|what's next/i.test(e.getAttribute('aria-label') || ''));
    if (!el) el = all.find((e) => e.classList.contains('ProseMirror'));
    if (!el) {
      el = all.find((e) => /^(describe|what do you want|what’s next|what's next|what happens next)/i.test(norm(e.getAttribute('aria-label'))));
    }
    if (!el) el = all.find((e) => e.tagName === 'TEXTAREA');
    if (!el) {
      el = all.find((e) => e.tagName === 'INPUT' && !/editable text|search/i.test(e.getAttribute('aria-label') || ''));
    }
    return el || null;
  }

  function editorState() {
    const el = findEditor();
    if (!el) return { found: false, text: '', tag: null, aria: null };
    return {
      found: true,
      text: norm(el.innerText || el.value || el.textContent).slice(0, 300),
      tag: el.tagName.toLowerCase(),
      aria: el.getAttribute('aria-label'),
    };
  }

  function getStartState() {
    const buttons = visibleButtons();
    // The quick-flow composer on the home page uses the same arrow button and
    // aria-label as the project composer. It is distinguished by the absence of
    // the project composer controls (Settings trigger / Flow Agent).
    const hasProjectControls = buttons.some((b) => {
      const aria = b.getAttribute('aria-label') || '';
      return aria === 'Settings trigger' || aria === 'Flow Agent';
    });
    let btn = buttons.find((b) => (b.getAttribute('aria-label') || '') === 'Start generation');
    let kind = hasProjectControls ? 'manual' : 'quick';
    if (!btn) {
      btn = buttons.find((b) => norm(b.innerText || b.textContent) === 'Start generation');
      kind = 'quick';
    }
    if (!btn) return { found: false, kind: null, disabled: true };
    const disabled = !!(btn.disabled || btn.getAttribute('aria-disabled') === 'true' || /(^|-)disabled($|\s)/.test(btn.className || ''));
    return {
      found: true,
      kind,
      disabled,
      info: elementInfo(btn),
    };
  }

  function settingsOpen() {
    const radios = [...document.querySelectorAll('[role="radio"]')].filter(isVisible);
    return radios.some((r) => /image|video|frames|ingredients/i.test(r.textContent || ''))
      && radios.some((r) => /(^|\s)(x1|x2|x3|x4)/i.test(norm(r.textContent)));
  }

  function settingsSummary() {
    const radios = [...document.querySelectorAll('[role="radio"]')].filter(isVisible).map((el) => ({
      text: norm(el.innerText || el.textContent).replace(/^[a-z0-9_]+(?=[A-Z0-9])/i, '') || norm(el.getAttribute('aria-label')),
      raw: norm(el.textContent).slice(0, 60),
      aria: el.getAttribute('aria-label'),
      checked: el.getAttribute('aria-checked') === 'true',
      disabled: !!(el.disabled || el.getAttribute('aria-disabled') === 'true'),
    }));
    const aspectBtn = [...document.querySelectorAll('button')].filter(isVisible)
      .find((b) => /^aspect ratio/i.test(b.getAttribute('aria-label') || ''));
    const modelBtn = [...document.querySelectorAll('button')].filter(isVisible)
      .find((b) => (b.getAttribute('aria-label') || '') === 'Select model family');
    const creditEl = [...document.querySelectorAll('a')].filter(isVisible).find((a) => /credit/i.test(a.textContent || ''));
    const lengthEl = [...document.querySelectorAll('.duration-slider-value')].filter(isVisible)[0];
    const lengthText = lengthEl ? norm(lengthEl.innerText || lengthEl.textContent) : null;
    const lengthMatch = lengthText ? lengthText.match(/(\d+)\s*sec/i) : null;
    return {
      radios,
      aspect: aspectBtn ? aspectBtn.getAttribute('aria-label') : null,
      model: modelBtn ? norm(modelBtn.innerText || modelBtn.textContent) : null,
      creditsText: creditEl ? norm(creditEl.textContent) : null,
      lengthText,
      lengthSeconds: lengthMatch ? Number(lengthMatch[1]) : null,
    };
  }

  async function setDurationSlider(desiredSeconds) {
    const desired = Number(desiredSeconds);
    if (!Number.isFinite(desired)) throw makeError('duration_seconds must be a number.', 'BAD_ARGUMENT');
    // Material's range input is a transparent overlay (opacity 0), so use a
    // layout-based visibility check instead of isVisible() here.
    const findLengthSlider = () => [...document.querySelectorAll('input[type="range"][aria-label="Length"]')]
      .find((el) => {
        if (!el.isConnected || !el.getClientRects().length) return false;
        const style = getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
      }) || null;
    let slider = null;
    const waitStart = Date.now();
    while (!slider && Date.now() - waitStart < 2500) {
      slider = findLengthSlider();
      if (!slider) await sleep(150);
    }
    if (!slider) {
      // Models such as Veo 3.1 Lite have a fixed duration and hide the Length slider.
      const summary = document.body.innerText.match(/Video\s*·\s*\d+p\s*·\s*(\d+)s/i);
      const fixed = summary ? Number(summary[1]) : 8;
      if (Math.round(desired) !== fixed) {
        throw makeError(
          `This model is fixed at ${fixed}s; duration_seconds=${desired} is not available. Use model "omni" for a 3-15s Length slider.`,
          'BAD_OPTION',
          { available: [fixed] },
        );
      }
      return { seconds: fixed, fixed: true, changed: false };
    }
    const value = Number(slider.value);
    const min = Number(slider.min || 0);
    const max = Number(slider.max || 0);
    const step = Number(slider.step || 1) || 1;
    const section = slider.closest('.duration-slider-section') || document;
    const readHeaderSeconds = () => {
      const el = section.querySelector('.duration-slider-value') || [...document.querySelectorAll('.duration-slider-value')].find(isVisible);
      const m = el ? norm(el.innerText || el.textContent).match(/(\d+)\s*sec/i) : null;
      return m ? Number(m[1]) : null;
    };
    const currentSec = readHeaderSeconds();
    // Observed Flow mapping: slider input 0..12 maps to 3..15 seconds (offset = 3).
    const offset = currentSec !== null && Number.isFinite(value) ? currentSec - value : 3;
    const allowedMin = min + offset;
    const allowedMax = max + offset;
    const targetValue = desired - offset;
    const valid = Number.isInteger(desired) && desired >= allowedMin && desired <= allowedMax
      && Math.abs((targetValue - min) / step - Math.round((targetValue - min) / step)) < 1e-9;
    if (!valid) {
      throw makeError(`Length ${desired}s is not available for this model. It supports ${allowedMin}-${allowedMax}s${step > 1 ? ` in steps of ${step}` : ''}.`, 'BAD_OPTION', { available: { min: allowedMin, max: allowedMax, step } });
    }
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    const apply = async (v) => {
      if (setter) setter.call(slider, String(v)); else slider.value = String(v);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(550);
      return readHeaderSeconds();
    };
    let after = await apply(targetValue);
    if (after !== desired) {
      // A second pass helps when Angular re-renders the control right after a model switch.
      await sleep(300);
      const sliderAgain = findLengthSlider() || slider;
      const setter2 = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter2) setter2.call(sliderAgain, String(targetValue)); else sliderAgain.value = String(targetValue);
      sliderAgain.dispatchEvent(new Event('input', { bubbles: true }));
      sliderAgain.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(550);
      after = readHeaderSeconds();
    }
    if (after !== desired) {
      throw makeError(`Flow's Length slider did not accept ${desired}s (it shows ${after ?? 'an unknown value'}).`, 'UI_STATE', { available: { min: allowedMin, max: allowedMax, step } });
    }
    return { seconds: desired, sliderValue: targetValue, changed: true };
  }

  function pageState() {
    const headingEls = [...document.querySelectorAll('h1')].filter(isVisible);
    const headings = headingEls.map((e) => norm(e.innerText || e.textContent))
      .filter((t) => t && t.toLowerCase() !== 'google flow' && t.toLowerCase() !== 'flow');
    const dialogHeadings = [...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(isVisible)
      .map((e) => norm(e.innerText || e.textContent)).filter((t) => t && t.toLowerCase() !== 'google flow');
    const trigger = findButtonByTextOrAria('Settings trigger');
    const agentBtn = [...document.querySelectorAll('button')].filter(isVisible)
      .find((b) => (b.getAttribute('aria-label') || '') === 'Flow Agent');
    const start = getStartState();
    const loginPage = /accounts\.google\.com/.test(location.href);
    const pathMatch = location.pathname.match(/\/project\/([0-9a-f-]{36})/i);
    const projectId = pathMatch ? pathMatch[1] : null;
    const bodyText = document.body ? document.body.innerText : '';
    const quickPrompt = /^(describe the|describe your|what happens next|create an ad)/i;
    const editor = editorState();
    const quickFlowOpen = !!(editor.found && quickPrompt.test(editor.aria || '') && !trigger);
    let frameStartEmpty = false;
    if (!quickFlowOpen) {
      frameStartEmpty = visibleButtons().some((b) => b.classList.contains('empty-chip') && norm(b.innerText || b.textContent) === 'Start');
    }
    const approvalMatch = bodyText.match(/Generate\s+(\d+)\s+(video|image)s?,\s+costing\s+([\d,]+)\s+credits\?/i);
    const approveBtn = visibleButtons().find((b) => /^approve$/i.test(norm(b.innerText || b.textContent)) || /^approve$/i.test(b.getAttribute('aria-label') || ''));
    const rejectBtn = visibleButtons().find((b) => /^reject$/i.test(norm(b.innerText || b.textContent)) || /^reject$/i.test(b.getAttribute('aria-label') || ''));
    const approval = approvalMatch && approveBtn ? {
      pending: true,
      count: Number(approvalMatch[1]),
      kind: approvalMatch[2].toLowerCase(),
      cost: Number(approvalMatch[3].replace(/,/g, '')),
      text: norm(approvalMatch[0]),
      canReject: !!rejectBtn,
    } : { pending: false };
    return {
      url: location.href,
      title: document.title,
      headings,
      heading: headings[0] || '',
      dialogHeadings,
      projectId,
      signedIn: !loginPage && !!document.querySelector('button[aria-label*="Google Account"]'),
      loginPage,
      hasSettingsTrigger: !!trigger,
      agentToggle: !!agentBtn,
      agentPressed: agentBtn ? agentBtn.getAttribute('aria-pressed') === 'true' : null,
      settingsOpen: settingsOpen(),
      editor,
      quickFlowOpen,
      start,
      frameStartEmpty,
      approval,
      assetPickerOpen: assetPickerIsOpen(),
      ingredientCount: ingredientCount(),
      uploadAttached: visibleButtons().some((b) => /remove uploaded/i.test(`${b.innerText || b.textContent} ${b.getAttribute('aria-label') || ''}`)),
      uploading: /Uploading/i.test(bodyText),
      readyState: document.readyState,
      viewport: { width: window.innerWidth, height: window.innerHeight, scrollY: Math.round(window.scrollY) },
      bodyTail: bodyText.slice(-700),
    };
  }

  // ------------------------------------------------------------ actions
  async function openSettings() {
    if (settingsOpen()) return { opened: true, already: true };
    const trigger = findButtonByTextOrAria('Settings trigger');
    if (!trigger) throw makeError('Flow composer settings button was not found.', 'NO_COMPOSER');
    trigger.click();
    await waitFor(() => settingsOpen(), { label: 'the settings panel to open' });
    return { opened: true, already: false };
  }

  async function closeSettings() {
    if (!settingsOpen()) return { closed: true, already: true };
    const trigger = findButtonByTextOrAria('Settings trigger');
    if (!trigger) return { closed: false, already: false };
    trigger.click();
    await sleep(500);
    if (settingsOpen()) {
      await sleep(400);
      if (settingsOpen()) trigger.click();
      await sleep(500);
    }
    return { closed: !settingsOpen(), already: false };
  }

  function radioVisible(predicate) {
    return [...document.querySelectorAll('[role="radio"]')].filter(isVisible).find((r) => predicate(r, norm(r.innerText || r.textContent).toLowerCase())) || null;
  }

  async function ensureRadio(labelPredicate, name, { requireEnabled = false } = {}) {
    const radio = await waitFor(() => radioVisible(labelPredicate), { label: `${name} option`, timeoutMs: 5000 });
    const disabled = !!(radio.disabled || radio.getAttribute('aria-disabled') === 'true' || /disabled/i.test(radio.className || ''));
    if (disabled && requireEnabled) throw makeError(`Flow option "${name}" is disabled for this account.`, 'OPTION_DISABLED');
    if (radio.getAttribute('aria-checked') !== 'true') {
      radio.click();
      await sleep(350);
    }
    return radio;
  }

  async function configureSettings(args = {}) {
    await openSettings();
    const mode = (args.mode || 'image').toLowerCase();
    const sleepShort = () => sleep(450);

    // 1. Mode
    const modeRe = mode === 'video' ? /video/ : /image/;
    const modeRadio = await waitFor(() => radioVisible((r, text) => modeRe.test(text) && !/frames|ingredients/.test(text)), { label: `mode ${mode}` });
    if (modeRadio.getAttribute('aria-checked') !== 'true') {
      modeRadio.click();
      await sleep(550);
    }

    // 2. Video type
    if (mode === 'video' && args.videoType) {
      const wanted = args.videoType.toLowerCase();
      const re = wanted === 'frames' ? /frames/ : /ingredients/;
      await waitFor(() => radioVisible((r, text) => re.test(text)), { label: `video type ${wanted}` });
      const vt = radioVisible((r, text) => re.test(text));
      if (vt.getAttribute('aria-checked') !== 'true') {
        vt.click();
        await sleep(550);
      }
    }

    // 3. Aspect ratio
    if (args.aspect) {
      const aspect = String(args.aspect).trim();
      if (mode === 'image') {
        const aspectBtn = [...document.querySelectorAll('button')].filter(isVisible)
          .find((b) => /^aspect ratio/i.test(b.getAttribute('aria-label') || ''));
        if (!aspectBtn) throw makeError('Aspect ratio control was not found in Flow image settings.', 'NO_ASPECT');
        const current = (aspectBtn.getAttribute('aria-label') || '').replace(/^aspect ratio:\s*/i, '').trim();
        if (current !== aspect) {
          aspectBtn.click();
          const items = await waitFor(() => {
            const list = [...document.querySelectorAll('[role="menuitemradio"],[role="menuitem"]')].filter(isVisible);
            return list.length ? list : null;
          }, { label: 'aspect ratio menu' });
          const target = items.find((it) => norm(it.innerText || it.textContent).toLowerCase().startsWith(aspect.toLowerCase()) || norm(it.innerText || it.textContent).toLowerCase().includes(aspect.toLowerCase()));
          if (!target) {
            const available = items.map((it) => norm(it.innerText || it.textContent));
            throw makeError(`Aspect ratio "${aspect}" is not offered for images. Available: ${available.join(', ')}`, 'BAD_OPTION', { available });
          }
          target.click();
          await sleep(450);
        }
      } else {
        const aspectRadio = await waitFor(() => radioVisible((r, text) => text.includes(aspect.toLowerCase())), { label: `aspect ratio ${aspect}` });
        if (aspectRadio.getAttribute('aria-checked') !== 'true') {
          aspectRadio.click();
          await sleep(450);
        }
      }
    }

    // 4. Model family
    if (args.model) {
      const displayName = resolveModelDisplayName(mode, args.model);
      if (!displayName) {
        throw makeError(`Unknown ${mode} model "${args.model}".`, 'BAD_OPTION');
      }
      const modelBtn = [...document.querySelectorAll('button')].filter(isVisible)
        .find((b) => (b.getAttribute('aria-label') || '') === 'Select model family');
      if (!modelBtn) throw makeError('Model selector was not found in Flow settings.', 'NO_MODEL');
      const currentLabel = norm(modelBtn.innerText || modelBtn.textContent).toLowerCase();
      if (!currentLabel.includes(displayName.toLowerCase())) {
        modelBtn.click();
        const items = await waitFor(() => {
          const list = [...document.querySelectorAll('[role="menuitem"]')].filter(isVisible);
          return list.length ? list : null;
        }, { label: 'model menu' });
        const target = items.find((it) => norm(it.innerText || it.textContent).toLowerCase().includes(displayName.toLowerCase()));
        if (!target) {
          const available = items.map((it) => norm(it.innerText || it.textContent));
          try { modelBtn.click(); } catch { /* close the menu best-effort */ }
          throw makeError(`Model "${args.model}" (${displayName}) is not offered for ${mode}. Available: ${available.join(', ')}`, 'BAD_OPTION', { available });
        }
        target.click();
        await sleep(500);
      }
    }

    // 5. Video resolution. Omni 1.2 Flash exposes 360p/720p; Veo 3.1 Lite is
    // fixed at 720p and hides the resolution selector after being chosen.
    if (mode === 'video' && args.resolution) {
      const res = String(args.resolution).toLowerCase().replace(/\s+/g, '');
      await sleep(300);
      const findResRadios = () => [...document.querySelectorAll('[role="radio"]')].filter(isVisible)
        .filter((r) => /\d{3,4}p/i.test(norm(r.innerText || r.textContent)));
      let resRadios = findResRadios();
      const resWaitStart = Date.now();
      while (!resRadios.length && Date.now() - resWaitStart < 2500) {
        await sleep(150);
        resRadios = findResRadios();
      }
      if (resRadios.length) {
        const wanted = resRadios.find((r) => low(r.innerText || r.textContent).includes(res));
        if (!wanted) {
          const available = resRadios.map((r) => (norm(r.innerText || r.textContent).match(/\d{3,4}p/i) || ['?'])[0]);
          throw makeError(`Resolution "${res}" is not offered for the selected model. Available: ${available.join(', ')}.`, 'BAD_OPTION', { available });
        }
        const disabled = !!(wanted.disabled || wanted.getAttribute('aria-disabled') === 'true' || /disabled/i.test(wanted.className || ''));
        if (disabled) throw makeError(`Resolution "${res}" is disabled for the selected model.`, 'OPTION_DISABLED');
        if (wanted.getAttribute('aria-checked') !== 'true') {
          wanted.click();
          await sleepShort();
        }
      } else if (res !== '720p') {
        throw makeError(
          `Resolution ${res} is not offered for the selected model. Veo 3.1 Lite is fixed at 720p; choose Omni 1.2 Flash for 360p.`,
          'BAD_OPTION',
        );
      }
    }

    // 5b. Video length (Omni 1.2 Flash Length slider: 3-15s; Veo fixed at 8s).
    if (mode === 'video' && args.durationSeconds !== undefined && args.durationSeconds !== null) {
      await setDurationSlider(args.durationSeconds);
      await sleepShort();
    }

    // 6. Thinking level (images)
    if (mode === 'image' && args.thinking) {
      const think = String(args.thinking).toLowerCase();
      const radio = await waitFor(() => radioVisible((r, text) => new RegExp(`(^|\\s)${think}(\\s|$)`).test(text)), { label: `thinking level ${think}` });
      if (radio.getAttribute('aria-checked') !== 'true') {
        radio.click();
        await sleepShort();
      }
    }

    // 7. Output count
    if (args.count !== undefined && args.count !== null) {
      const n = Number(args.count);
      const radio = await waitFor(() => radioVisible((r, text) => text === `x${n}` || text.endsWith(`x${n}`)), { label: `output count x${n}` });
      if (radio.getAttribute('aria-checked') !== 'true') {
        radio.click();
        await sleepShort();
      }
    }

    await sleep(300);
    return { mode, settings: settingsSummary() };
  }

  function resolveModelDisplayName(mode, input) {
    const raw = String(input || '').trim().toLowerCase();
    if (!raw) return null;
    const imageModels = [
      { keys: ['nano3', 'nano-3', 'nano-banana-3', 'banana3'], name: 'Nano Banana 3' },
      { keys: ['nano2.1', 'nano2', 'nano-2.1', 'nano-banana-2.1', 'banana2.1', 'pro'], name: 'Nano Banana 2.1' },
      { keys: ['nano2-lite', 'nano-2-lite', 'nano-lite', 'lite', 'banana2lite'], name: 'Nano Banana 2 Lite' },
    ];
    const videoModels = [
      { keys: ['veo-lite', 'veo', 'veo3.1-lite', 'veo-3.1-lite', 'veo_lite'], name: 'Veo 3.1 - Lite' },
      { keys: ['omni', 'omni-1.2', 'omni1.2', 'omni-flash', 'omni-1.2-flash'], name: 'Omni 1.2 Flash' },
    ];
    if (raw === 'nano banana 3' || raw === 'nano banana 2.1' || raw === 'nano banana 2 lite' || raw === 'veo 3.1 - lite' || raw === 'omni 1.2 flash') {
      return input.trim().replace(/\b\w/g, (c) => c.toUpperCase());
    }
    const table = mode === 'video' ? videoModels : imageModels;
    for (const entry of table) {
      if (entry.keys.includes(raw) || entry.name.toLowerCase() === raw) return entry.name;
    }
    // Allow passing the display name directly, case-insensitively.
    const allNames = [...imageModels, ...videoModels].map((m) => m.name);
    return allNames.find((n) => n.toLowerCase() === raw) || null;
  }

  async function setPrompt(text) {
    const value = String(text ?? '');
    const el = findEditor();
    if (!el) throw makeError('Flow prompt editor was not found on the page.', 'NO_EDITOR');
    const isContentEditable = el.isContentEditable || el.getAttribute('contenteditable') === 'true';
    if (isContentEditable) {
      el.focus();
      try {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
      } catch { /* ignore */ }
      let ok = false;
      try { ok = document.execCommand('insertText', false, value); } catch { ok = false; }
      const current = norm(el.innerText || el.textContent);
      if (!ok || current !== norm(value)) {
        // Fallback for browsers where execCommand is unavailable. ProseMirror usually
        // commits DOM changes on the next input event.
        el.textContent = value;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
      }
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      el.focus();
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await sleep(500);
    return { editorText: editorState().text, start: getStartState() };
  }

  async function selectFrameAsset(args = {}) {
    const base = String(args.fileName || '').replace(/\.[a-z0-9]{1,8}$/i, '').toLowerCase();
    await waitFor(() => !/Uploading/i.test(document.body.innerText), { timeoutMs: 60000, intervalMs: 300, label: 'video upload to finish' });
    const options = await waitFor(() => {
      const list = [...document.querySelectorAll('[role="option"]')].filter(isVisible);
      return list.length ? list : null;
    }, { timeoutMs: 15000, label: 'uploaded asset to appear in the picker' });
    const target = (base && options.find((o) => low(o.innerText || o.textContent).includes(base))) || options[0];
    const selected = norm(target.innerText || target.textContent).slice(0, 120);
    target.click();
    await sleep(600);
    // Works for both the frame picker (Start/End frames) and the "+" ingredients
    // picker. Clicking an asset can either select it (an "Add to prompt" button
    // appears) or immediately attach it and close the picker.
    if (!assetPickerIsOpen()) {
      return { selected, options: options.map((o) => norm(o.innerText || o.textContent).slice(0, 80)), attached: true, needsAddClick: false };
    }
    let addBtn = findButtonByTextOrAria('Add to prompt');
    if (!addBtn) {
      await sleep(1500);
      if (!assetPickerIsOpen()) {
        return { selected, options: options.map((o) => norm(o.innerText || o.textContent).slice(0, 80)), attached: true, needsAddClick: false };
      }
      addBtn = findButtonByTextOrAria('Add to prompt');
    }
    if (!addBtn) throw makeError('The asset picker did not offer an "Add to prompt" button.', 'NO_ADD_BUTTON');
    return {
      selected,
      options: options.map((o) => norm(o.innerText || o.textContent).slice(0, 80)),
      attached: false,
      needsAddClick: true,
      addButton: elementInfo(addBtn),
    };
  }

  function findQuickAction(name) {
    const target = low(name);
    return visibleButtons().find((b) => {
      const t = low(b.innerText || b.textContent);
      const a = low(b.getAttribute('aria-label') || '');
      return (t.startsWith(target) || a === target) && (b.classList.contains('quick-action-card') || a === target || t.startsWith(target));
    }) || null;
  }

  async function handleUi(action, msg) {
    switch (action) {
      case 'state':
        return pageState();
      case 'text':
        return { text: document.body ? document.body.innerText.slice(0, msg.maxChars || 4000) : '' };
      case 'openSettings':
        return openSettings();
      case 'closeSettings':
        return closeSettings();
      case 'configureSettings':
        return configureSettings(msg.args || {});
      case 'settingsSummary':
        return settingsSummary();
      case 'setPrompt':
        return setPrompt(msg.text);
      case 'selectFrameAsset':
        return selectFrameAsset(msg.args || {});
      case 'jsClick': {
        const el = resolveSpec(msg.spec || {});
        const info = elementInfo(el);
        el.click();
        return { clicked: true, target: info };
      }
      default:
        throw makeError(`Unknown UI action: ${action}`, 'BAD_ACTION');
    }
  }

  async function handleMessage(msg) {
    const { op } = msg;
    if (op === 'ping') return { url: location.href, title: document.title };
    if (op === 'rpc') return callPageRpc(msg.rpcid, msg.payload ?? []);
    if (op === 'find') {
      const el = resolveSpec(msg.spec || {});
      const center = centerOf(el, msg.scroll !== false);
      return { ...center, ...elementInfo(el) };
    }
    if (op === 'ui') return handleUi(msg.action, msg);
    throw makeError(`Unknown relay operation: ${op}`, 'BAD_OP');
  }

  function onMessage(msg) {
    if (!msg || msg.id === undefined) return;
    const { id } = msg;
    Promise.resolve()
      .then(() => handleMessage(msg))
      .then((result) => reply({ id, ok: true, result }))
      .catch((error) => reply({
        id,
        ok: false,
        error: {
          message: error && error.message ? error.message : String(error),
          code: error && error.code,
          details: error && error.details,
        },
      }));
  }
})();
