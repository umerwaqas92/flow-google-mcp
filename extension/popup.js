const $ = (id) => document.getElementById(id);

const els = {
  version: $('version'),
  hero: $('hero'),
  heroIcon: $('hero-icon'),
  heroTitle: $('hero-title'),
  heroText: $('hero-text'),
  bridgeDot: $('bridge-dot'),
  bridgeStatus: $('bridge-status'),
  workerDot: $('worker-dot'),
  workerStatus: $('worker-status'),
  workerUrl: $('worker-url'),
  accountDivider: $('account-divider'),
  accountRow: $('account-row'),
  accountDot: $('account-dot'),
  accountEmail: $('account-email'),
  creditsChip: $('credits-chip'),
  openBtn: $('open-flow'),
  openLabel: $('open-flow-label'),
  setupSection: $('setup-section'),
  readySection: $('ready-section'),
  stepFlow: $('step-flow'),
};

let lastStatus = null;
let lastAccount = null;
let accountLoaded = false;
let accountFetchedAt = 0;
let accountBusy = false;
let accountFetchedForTab = null;
let statusBusy = false;
let actionError = null;

function setPill(el, text, kind) {
  el.textContent = text;
  el.className = `pill pill-${kind}`;
}

function setDot(el, kind) {
  el.className = `dot dot-${kind}`;
}

function setHero(kind, icon, title, text) {
  els.hero.className = `hero hero-${kind}`;
  els.heroIcon.textContent = icon;
  els.heroTitle.textContent = title;
  els.heroText.textContent = text;
}

function workerReady(status) {
  return !!(status?.worker && status.worker.relayConnected);
}

function signedIn() {
  return !!(lastAccount && lastAccount.email);
}

function render() {
  const s = lastStatus;
  if (!s) return;
  els.version.textContent = `v${s.version}`;

  const bridgeOk = !!s.bridgeConnected;
  const worker = s.worker || null;
  const readyTab = workerReady(s);
  const workerLoading = !!worker && !worker.relayConnected;

  // ---- status card
  if (bridgeOk) {
    setDot(els.bridgeDot, 'ok');
    setPill(els.bridgeStatus, 'Connected', 'ok');
  } else if (s.wsStatus === 'connecting') {
    setDot(els.bridgeDot, 'wait');
    setPill(els.bridgeStatus, 'Connecting…', 'wait');
  } else {
    setDot(els.bridgeDot, 'bad');
    setPill(els.bridgeStatus, 'Not connected', 'bad');
  }

  if (readyTab) {
    setDot(els.workerDot, 'ok');
    setPill(els.workerStatus, 'Ready', 'ok');
  } else if (workerLoading) {
    setDot(els.workerDot, 'wait');
    setPill(els.workerStatus, 'Loading…', 'wait');
  } else {
    setDot(els.workerDot, 'wait');
    setPill(els.workerStatus, 'Not open', 'wait');
  }

  if (worker && worker.url) {
    els.workerUrl.hidden = false;
    els.workerUrl.textContent = worker.url;
  } else {
    els.workerUrl.hidden = true;
  }

  // ---- account row (only meaningful while a Flow tab is attached)
  const showAccount = readyTab;
  els.accountDivider.hidden = !showAccount;
  els.accountRow.hidden = !showAccount;
  if (showAccount) {
    if (!accountLoaded) {
      setDot(els.accountDot, 'wait');
      els.accountEmail.textContent = 'Reading account…';
      els.creditsChip.hidden = true;
    } else if (signedIn()) {
      setDot(els.accountDot, 'ok');
      els.accountEmail.textContent = lastAccount.email;
      els.accountEmail.title = lastAccount.email;
      if (typeof lastAccount.credits === 'number') {
        els.creditsChip.hidden = false;
        els.creditsChip.textContent = `${lastAccount.credits.toLocaleString()} credits`;
      } else {
        els.creditsChip.hidden = true;
      }
    } else {
      setDot(els.accountDot, 'bad');
      els.accountEmail.textContent = 'Not signed in';
      els.creditsChip.hidden = true;
    }
  }

  // ---- primary action label
  if (worker) {
    els.openLabel.textContent = readyTab ? 'Switch to Flow tab' : 'Open Flow tab';
  } else {
    els.openLabel.textContent = 'Open flow.google.com';
  }

  // ---- hero + sections
  const ready = bridgeOk && readyTab && accountLoaded && signedIn();
  const signInMissing = bridgeOk && readyTab && accountLoaded && !signedIn();

  if (actionError && !bridgeOk) {
    setHero('warn', '!', 'Could not open Flow tab', actionError);
  } else if (ready) {
    setHero('ok', '✓', "You're ready to create", 'Your Flow tab is connected to the local bridge.');
  } else if (!bridgeOk) {
    setHero(
      'warn',
      '!',
      'Start the local bridge',
      readyTab
        ? 'Your Flow tab is ready. Run this in your terminal to connect it.'
        : 'Run the command below in your terminal. It starts the bridge automatically.',
    );
  } else if (!worker) {
    setHero('warn', '!', 'Open and sign in to Flow', 'Open flow.google.com in Chrome, then keep the tab open.');
  } else if (workerLoading) {
    setHero('wait', '…', 'Waiting for the Flow tab', 'Give the page a moment to finish loading.');
  } else if (!accountLoaded) {
    setHero('wait', '…', 'Checking your Flow account', 'Reading the signed-in account and credit balance.');
  } else if (signInMissing) {
    setHero('warn', '!', 'Sign in to Flow', 'Sign in at flow.google.com in the open tab, then wait a moment.');
  } else {
    setHero('wait', '…', 'Finishing setup', 'Checking the Flow tab connection.');
  }

  els.setupSection.hidden = ready;
  els.readySection.hidden = !ready;

  if (!ready) {
    const flowDone = readyTab && signedIn();
    els.stepFlow.textContent = flowDone ? 'Done' : (readyTab ? 'Sign in' : 'To do');
    els.stepFlow.className = `step-state${flowDone ? ' done' : ''}`;
  }
}

async function refreshAccount(force = false) {
  const s = lastStatus;
  if (!workerReady(s)) {
    lastAccount = null;
    accountLoaded = false;
    accountFetchedAt = 0;
    accountFetchedForTab = null;
    return;
  }
  const tabId = s.worker.tabId ?? s.worker.url;
  if (!force && accountLoaded && accountFetchedForTab === tabId && Date.now() - accountFetchedAt < 10000) return;
  if (accountBusy) return;
  accountBusy = true;
  if (accountFetchedForTab !== tabId) {
    accountLoaded = false;
    accountFetchedForTab = tabId;
  }
  try {
    const res = await chrome.runtime.sendMessage({ type: 'popup-account' });
    lastAccount = res && res.account ? res.account : null;
    accountLoaded = true;
    accountFetchedAt = Date.now();
  } catch {
    lastAccount = null;
    accountLoaded = true;
    accountFetchedAt = Date.now();
  } finally {
    accountBusy = false;
    render();
  }
}

async function refreshStatus() {
  if (statusBusy) return;
  statusBusy = true;
  try {
    const status = await chrome.runtime.sendMessage({ type: 'popup-status' });
    if (!status) return;
    lastStatus = status;
    if (status.worker && workerReady(status)) {
      actionError = null;
      render();
      refreshAccount(false);
    } else {
      render();
      refreshAccount(false);
    }
  } catch {
    setPill(els.bridgeStatus, 'Unknown', 'bad');
    setPill(els.workerStatus, 'Unknown', 'bad');
    setDot(els.bridgeDot, 'bad');
    setDot(els.workerDot, 'bad');
  } finally {
    statusBusy = false;
  }
}

els.openBtn.addEventListener('click', async () => {
  els.openBtn.disabled = true;
  const previousLabel = els.openLabel.textContent;
  els.openLabel.textContent = 'Opening…';
  actionError = null;
  try {
    const result = await chrome.runtime.sendMessage({ type: 'popup-open-flow' });
    if (!result || !result.ok) {
      actionError = (result && result.error) || 'Chrome could not open a Flow tab.';
    }
  } catch (error) {
    actionError = error && error.message ? error.message : 'Chrome could not open a Flow tab.';
  } finally {
    els.openBtn.disabled = false;
    if (actionError) {
      els.openLabel.textContent = previousLabel;
      setHero('warn', '!', 'Could not open Flow tab', actionError);
      setTimeout(() => { actionError = null; }, 4000);
    }
    await refreshStatus();
    if (workerReady(lastStatus)) await refreshAccount(true);
  }
});

// Copy buttons (commands + MCP config)
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

document.addEventListener('click', async (event) => {
  const btn = event.target instanceof Element ? event.target.closest('.copy') : null;
  if (!btn) return;
  const targetId = btn.getAttribute('data-copy-target');
  const text = targetId
    ? (document.getElementById(targetId)?.textContent || '')
    : (btn.getAttribute('data-copy') || '');
  if (!text) return;
  const ok = await copyText(text);
  const original = 'Copy';
  btn.textContent = ok ? 'Copied!' : 'Press ⌘C';
  btn.classList.toggle('copied', ok);
  clearTimeout(btn._copyTimer);
  btn._copyTimer = setTimeout(() => {
    btn.textContent = original;
    btn.classList.remove('copied');
  }, 1500);
});

refreshStatus();
setInterval(refreshStatus, 1500);
