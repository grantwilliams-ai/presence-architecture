'use strict';
/* Opens dist/presence-kit-page.html in a headless Chromium (Chrome for Testing, from the Playwright cache)
 * with its own fresh profile, drives it over the DevTools protocol with Node's own WebSocket (localhost only), and goes
 * through every screen as a person would: with real mouse clicks and key presses, in light and dark, at 1200 and 800
 * pixels wide. Then a keyboard-only pass: Tab, Shift+Tab, Enter, Space, arrows and Escape, and no clicks.
 * Never touches any other browser: it starts its own process and stops only that process, by its id.
 *
 * Usage: node tests/chromium_check.js
 * Writes to test-output/chromium/ (cleared and remade on each run).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
// parts run at the same time each keep their own folder
const OUT = path.join(ROOT, 'test-output', 'chromium' + (process.env.CHROMIUM_ONLY ? '-' + process.env.CHROMIUM_ONLY.replace(/,/g, '-') : ''));
const PAGE = 'file://' + path.join(ROOT, 'dist', 'presence-kit-page.html');
const PRACTICE = path.join(ROOT, 'practice');
// CHROMIUM_ONLY=flow,look,layout,sweep,sr,kbd runs only those parts (all when unset)
const ONLY = process.env.CHROMIUM_ONLY ? process.env.CHROMIUM_ONLY.split(',') : null;
const want = (part) => !ONLY || ONLY.includes(part);
const FIREFOX_DL = path.join(ROOT, 'test-output', 'browser-light', 'downloads-light');

function findChrome() {
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  const dirs = fs.existsSync(base) ? fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => +b.split('-')[1] - +a.split('-')[1]) : [];
  for (const d of dirs) { const p = path.join(base, d, 'chrome-linux64', 'chrome'); if (fs.existsSync(p)) return p; }
  throw new Error('no Chromium under ' + base);
}

const results = [];
const notes = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' :: ' + String(detail).slice(0, 400) : ''));
}
function note(name, detail) { notes.push({ name, detail: String(detail) }); console.log('NOTE ' + name + ' :: ' + String(detail).slice(0, 400)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEYS = {
  Tab: { key: 'Tab', code: 'Tab', vk: 9 }, Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' }, Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 }, ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 }, ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  Home: { key: 'Home', code: 'Home', vk: 36 }, End: { key: 'End', code: 'End', vk: 35 }
};

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  const profile = path.join(OUT, 'profile');
  const downloads = path.join(OUT, 'downloads');
  const shots = path.join(OUT, 'pictures');
  [profile, downloads, shots].forEach((d) => fs.mkdirSync(d, { recursive: true }));

  const chrome = spawn(findChrome(), ['--headless=new', '--user-data-dir=' + profile, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-default-apps', '--disable-extensions', '--no-pings', '--metrics-recording-only', '--disable-breakpad', '--mute-audio',
    '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication', '--lang=en-US', 'about:blank'],
  { stdio: ['ignore', 'pipe', 'pipe'] });
  console.log('started Chromium, process id ' + chrome.pid);
  let log = '';
  chrome.stdout.on('data', (d) => { log += d; });
  chrome.stderr.on('data', (d) => { log += d; });
  let wsUrl = null;
  for (let i = 0; i < 80 && !wsUrl; i++) { await sleep(250); const m = /DevTools listening on (ws:\/\/\S+)/.exec(log); if (m) wsUrl = m[1]; }
  if (!wsUrl) { try { process.kill(chrome.pid); } catch (e) { /* gone */ } throw new Error('Chromium did not open its DevTools port:\n' + log); }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let nextId = 1;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message + ' ' + (d.error.data || ''))) : p.res(d.result); }
    else if (d.method) listeners.forEach((f) => f(d));
  };
  const send = (method, params, sessionId) => new Promise((res, rej) => {
    const id = nextId++; pending.set(id, { res, rej });
    const msg = { id, method, params: params || {} }; if (sessionId) msg.sessionId = sessionId;
    ws.send(JSON.stringify(msg));
  });

  // console errors and exceptions, from every page this run opens
  const consoleErrors = [];
  const downloadsDone = new Map(); // guid -> { name, state }
  const targetsCreated = [];
  listeners.push((d) => {
    if (d.method === 'Runtime.exceptionThrown') consoleErrors.push('exception: ' + JSON.stringify(d.params.exceptionDetails.exception ? d.params.exceptionDetails.exception.description : d.params.exceptionDetails.text).slice(0, 300));
    if (d.method === 'Runtime.consoleAPICalled' && (d.params.type === 'error' || d.params.type === 'warning' || d.params.type === 'assert')) consoleErrors.push('console.' + d.params.type + ': ' + d.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 300));
    if (d.method === 'Log.entryAdded' && (d.params.entry.level === 'error' || d.params.entry.level === 'warning')) consoleErrors.push('log ' + d.params.entry.level + ' (' + d.params.entry.source + '): ' + d.params.entry.text.slice(0, 300) + (d.params.entry.url ? ' ' + d.params.entry.url.slice(0, 80) : ''));
    if (d.method === 'Browser.downloadWillBegin') downloadsDone.set(d.params.guid, { name: d.params.suggestedFilename, state: 'started' });
    if (d.method === 'Browser.downloadProgress' && downloadsDone.has(d.params.guid)) downloadsDone.get(d.params.guid).state = d.params.state;
    if (d.method === 'Target.targetCreated' && d.params.targetInfo.type === 'page') targetsCreated.push(d.params.targetInfo);
  });

  await send('Target.setDiscoverTargets', { discover: true });
  await send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: downloads, eventsEnabled: true });
  const targets = await send('Target.getTargets');
  const pageTarget = targets.targetInfos.find((t) => t.type === 'page');
  const { sessionId: S } = await send('Target.attachToTarget', { targetId: pageTarget.targetId, flatten: true });
  const P = (m, p) => send(m, p, S);
  await P('Page.enable'); await P('Runtime.enable'); await P('Log.enable'); await P('DOM.enable'); await P('Accessibility.enable');
  await P('Emulation.setFocusEmulationEnabled', { enabled: true });
  // the page asks before it is left with a chat file open (beforeunload); the driver says leave, as a person would
  const dialogsSeen = [];
  listeners.push((d) => {
    if (d.method === 'Page.javascriptDialogOpening' && d.sessionId === S) { dialogsSeen.push(d.params.type); send('Page.handleJavaScriptDialog', { accept: true }, S).catch(() => {}); }
  });

  let scheme = 'light', width = 1200;
  let lookScript = null;
  const setView = async (sch, w, h) => {
    scheme = sch; width = w;
    // the page is dark until its switch is pressed: the look asked for is set as that switch keeps it
    const look = `try { localStorage.setItem('presence-kit-theme', '${sch}'); } catch (e) {} if (document.documentElement && document.getElementById('theme-switch')) document.documentElement.setAttribute('data-theme', '${sch}');`;
    if (lookScript) await P('Page.removeScriptToEvaluateOnNewDocument', { identifier: lookScript });
    lookScript = (await P('Page.addScriptToEvaluateOnNewDocument', { source: look })).identifier;
    await P('Runtime.evaluate', { expression: look });
    await P('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: sch }] });
    await P('Emulation.setDeviceMetricsOverride', { width: w, height: h || 900, deviceScaleFactor: 1, mobile: false });
  };
  const ev = async (expr) => {
    const r = await P('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('page exception: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r.result.value;
  };
  const evJ = async (expr) => JSON.parse(await ev('JSON.stringify(' + expr + ')'));
  const load = async () => {
    const done = new Promise((res) => { const f = (d) => { if (d.sessionId === S && d.method === 'Page.loadEventFired') { listeners.splice(listeners.indexOf(f), 1); res(); } }; listeners.push(f); });
    await P('Page.navigate', { url: PAGE });
    await done;
    await sleep(200);
  };
  const waitFor = async (expr, ms) => {
    const end = Date.now() + (ms || 20000);
    while (Date.now() < end) { if (await ev(expr)) return true; await sleep(120); }
    return false;
  };
  const shot = async (name, full) => {
    const opt = { format: 'png' };
    if (full) { const m = await P('Page.getLayoutMetrics'); opt.clip = { x: 0, y: 0, width: m.cssContentSize.width, height: Math.min(m.cssContentSize.height, 16000), scale: 1 }; opt.captureBeyondViewport = true; }
    const r = await P('Page.captureScreenshot', opt);
    const f = path.join(shots, `${scheme}-${width}-${name}.png`);
    fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
    return f;
  };
  // downloads: waits for one that began after `mark` to finish; returns its path, renamed to its own name (unique)
  let dlSeen = new Set();
  const markDownloads = () => { dlSeen = new Set(downloadsDone.keys()); };
  const waitDownload = async (ms) => {
    const end = Date.now() + (ms || 30000);
    while (Date.now() < end) {
      for (const [guid, d] of downloadsDone) {
        if (dlSeen.has(guid) || d.state !== 'completed') continue;
        dlSeen.add(guid);
        let name = d.name, n = 1;
        while (fs.existsSync(path.join(downloads, name))) name = d.name.replace(/(\.\w+)?$/, `(${n++})$1`);
        fs.renameSync(path.join(downloads, guid), path.join(downloads, name));
        return path.join(downloads, name);
      }
      await sleep(150);
    }
    return null;
  };

  // ---------------------------------------------------------------- real input
  const key = async (name, opts) => {
    const k = KEYS[name]; const mods = (opts && opts.shift ? 8 : 0);
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: mods };
    await P('Input.dispatchKeyEvent', Object.assign({ type: k.text ? 'keyDown' : 'rawKeyDown', text: k.text, unmodifiedText: k.text }, base));
    await P('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
    await sleep(opts && opts.wait !== undefined ? opts.wait : 60);
  };
  const typeText = async (t) => { await P('Input.insertText', { text: t }); await sleep(80); };
  // where an element is, after scrolling it to the middle; and what is on top at its middle
  const hitInfo = async (sel) => evJ(`(() => {
    const e = document.querySelector(${JSON.stringify(sel)});
    if (!e) return { missing: true };
    e.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = e.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const forLabel = e.tagName === 'INPUT' && e.labels && e.labels[0];
    const ok = !!top && (top === e || e.contains(top) || (forLabel && (top === e.labels[0] || e.labels[0].contains(top))) || (top.tagName === 'LABEL' && top.control === e));
    return { x, y, w: r.width, h: r.height, ok, top: top ? (top.id || top.tagName + '.' + top.className) : null };
  })()`);
  // a mouse click at the middle of the element, as a person would; refuses (and fails a check) when something covers it
  const click = async (sel, what) => {
    let h = await hitInfo(sel);
    if (h.missing) { check('click: ' + (what || sel) + ' is on the page', false, 'not found'); return false; }
    if (!h.ok) { await sleep(150); h = await hitInfo(sel); }
    if (!h.ok || !h.w) { check('click: ' + (what || sel) + ' can be clicked (nothing covers it)', false, JSON.stringify(h)); return false; }
    // the scroll is drawn before the mouse goes down: on a busy computer a click sent sooner can land where the element was
    await ev('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    await P('Input.dispatchMouseEvent', { type: 'mouseMoved', x: h.x, y: h.y });
    await P('Input.dispatchMouseEvent', { type: 'mousePressed', x: h.x, y: h.y, button: 'left', clickCount: 1 });
    await P('Input.dispatchMouseEvent', { type: 'mouseReleased', x: h.x, y: h.y, button: 'left', clickCount: 1 });
    await sleep(120);
    return true;
  };
  const clickText = async (scopeSel, text, what) => {
    const id = await ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(scopeSel)} + ' button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)} && x.checkVisibility()); if (!b) return null; if (!b.id) b.id = 'cc-' + Math.random().toString(36).slice(2); return b.id; })()`);
    if (!id) { check('click: ' + (what || text) + ' is on the page', false, scopeSel); return false; }
    return click('#' + CSS_ESCAPE(id), what || text);
  };
  const CSS_ESCAPE = (s) => s.replace(/([^\w-])/g, '\\$1');
  const typeInto = async (sel, text) => {
    await click(sel);
    await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.select ? e.select() : null; })()`);
    await P('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
    await P('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
    if (text) await typeText(text);
    await sleep(250);
  };
  const setFiles = async (sel, files) => {
    const doc = await P('DOM.getDocument', { depth: 0 });
    const q = await P('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel });
    await P('DOM.setFileInputFiles', { nodeId: q.nodeId, files });
  };
  // what has focus: enough to say where it is, whether it is seen, and how its ring is drawn
  const focusInfo = async () => evJ(`(() => {
    const a = document.activeElement;
    if (!a || a === document.body || a === document.documentElement) return { id: 'BODY', lost: true };
    const shown = a.checkVisibility ? a.checkVisibility() : !!a.offsetParent;
    const ring = (a.type === 'file' && a.labels && a.labels[0]) ? a.labels[0] : a;
    const cs = getComputedStyle(ring);
    const r = ring.getBoundingClientRect();
    const dlg = a.closest('dialog');
    const name = (a.getAttribute('aria-label') || (a.labels && a.labels[0] ? a.labels[0].textContent : '') || a.textContent || a.value || '').replace(/\\s+/g, ' ').trim().slice(0, 70);
    return { id: a.id || '', tag: a.tagName.toLowerCase(), type: a.type || '', name, shown, inDialog: dlg ? dlg.id : null,
      step: (a.closest('section[id^=step-]') || {}).id || (a.closest('header') ? 'header' : ''),
      outline: cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor, outlineStyle: cs.outlineStyle, outlineWidth: parseFloat(cs.outlineWidth), outlineColor: cs.outlineColor,
      rect: { x: Math.round(r.left), y: Math.round(r.top + scrollY), top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) } };
  })()`);
  const tabTo = async (pred, max, back) => {
    const passed = [];
    for (let i = 0; i < (max || 60); i++) {
      await key('Tab', { shift: !!back });
      const f = await focusInfo();
      passed.push(f);
      if (pred(f)) return { ok: true, passed, f };
    }
    return { ok: false, passed };
  };
  const byId = (id) => (f) => f.id === id;

  try {
    const screens = [
      ['save', null], ['library', '#go-library'], ['further', '#go-further'], ['console', '#go-console'], ['moving', '#go-moving'], ['other', '#go-other']
    ];
    const layoutFaults = async (where) => evJ(`(() => {
      const out = [];
      const vis = (e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && e.getBoundingClientRect().width > 0;
      const doc = document.documentElement;
      if (doc.scrollWidth > innerWidth + 1) out.push('sideways scroll: page ' + doc.scrollWidth + ' wide in ' + innerWidth);
      const modal = [...document.querySelectorAll('dialog')].find((d) => d.open && d.matches(':modal'));
      const ctrls = [...document.querySelectorAll('button, label.button, input:not(.visually-hidden), select, textarea, summary, a[href]')].filter(vis).filter((e) => !e.closest('dialog:not([open])') && (!modal || modal.contains(e)));
      // overlaps between controls
      const rs = ctrls.map((e) => ({ e, r: e.getBoundingClientRect() }));
      for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i], b = rs[j];
        if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
        // the sticky example bar sits over whatever is scrolled under it; that is checked with focus below
        if (a.e.closest('#example-bar') || b.e.closest('#example-bar')) continue;
        if (a.e.tagName === 'LABEL' && a.e.control === b.e || b.e.tagName === 'LABEL' && b.e.control === a.e) continue;
        const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (x > 2 && y > 2) out.push('overlap: ' + (a.e.id || a.e.textContent.trim().slice(0, 30)) + ' / ' + (b.e.id || b.e.textContent.trim().slice(0, 30)));
      }
      // text cut off: an element whose words are wider than its box and hidden
      document.querySelectorAll('main *, header *').forEach((e) => {
        if (!vis(e) || !e.childNodes.length || e.closest('.visually-hidden')) return;
        const cs = getComputedStyle(e);
        if ((cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.textOverflow === 'ellipsis') && e.scrollWidth > e.clientWidth + 1) out.push('cut off sideways: ' + (e.id || e.tagName + '.' + e.className) + ' "' + e.textContent.trim().slice(0, 40) + '"');
        if ((cs.overflowY === 'hidden' || cs.overflowY === 'clip') && e.scrollHeight > e.clientHeight + 1 && e.tagName !== 'TEXTAREA') out.push('cut off below: ' + (e.id || e.tagName + '.' + e.className) + ' "' + e.textContent.trim().slice(0, 40) + '"');
      });
      // a control wider than its card, or past the right edge
      ctrls.forEach((e) => { const r = e.getBoundingClientRect(); if (r.right > innerWidth + 1) out.push('past the right edge: ' + (e.id || e.textContent.trim().slice(0, 30))); });
      // a button alone on a line: in a row of buttons, one that wrapped to its own line; and a word alone on a button's last line
      const alone = [];
      document.querySelectorAll('.row, .group-steps, .reader-tools').forEach((row) => {
        const bs = [...row.children].filter((e) => vis(e) && e.matches('button, label.button'));
        if (bs.length < 2) return;
        const rr = bs.map((b) => b.getBoundingClientRect());
        bs.forEach((b, i) => { const c = (rr[i].top + rr[i].bottom) / 2; if (!rr.some((o, j) => j !== i && c > o.top && c < o.bottom)) alone.push(b.id || b.textContent.trim().slice(0, 40)); });
      });
      const wrapped = [];
      ctrls.filter((e) => e.matches('button, label.button')).forEach((b) => {
        const lh = parseFloat(getComputedStyle(b).lineHeight) || 20;
        const tops = new Set();
        const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT); let tn;
        while ((tn = w.nextNode())) { if (!tn.textContent.trim()) continue; const range = document.createRange(); range.selectNodeContents(tn); [...range.getClientRects()].forEach((r) => { if (r.width > 1) tops.add(Math.round((r.top + r.bottom) / 2 / 4)); }); }
        const lines = tops.size;
        if (lines > 1) wrapped.push((b.id || b.textContent.trim().slice(0, 40)) + ' (' + lines + ' lines)');
      });
      return { faults: out, alone, wrapped };
    })()`);
    if (want('flow')) {
    // ================================================================ 1. the page in Chromium, light, 1200
    await setView('light', 1200);
    await load();
    check('Chromium: the page loads and its scripts run under the CSP', await ev('typeof window.PresencePage === "object" && typeof window.PresenceCore === "object"'));
    const csp = await ev(`new Promise((res) => { let v = false; document.addEventListener('securitypolicyviolation', (e) => { v = e.violatedDirective; }, { once: true });
      fetch('http://127.0.0.1:9/never').then(() => res('went through'), () => setTimeout(() => res(v ? 'blocked by ' + v : 'failed without a report'), 200)); })`);
    check('Chromium: a fetch is blocked by the CSP', /^blocked by connect-src/.test(csp), csp);
    consoleErrors.length = 0; // the blocked fetch above is meant to be reported
    await shot('01-save-empty');

    // the guide: opens, Escape closes it, focus back on its button
    await click('#open-guide', 'How to get my chat file');
    check('the guide opens as a modal dialog with focus inside', await ev('document.getElementById("guide-box").open && document.activeElement.id === "guide-close" && document.getElementById("guide-box").matches(":modal")'));
    await key('Escape');
    check('Escape closes the guide and focus returns to How to get my chat file', await ev('!document.getElementById("guide-box").open && document.activeElement.id === "open-guide"'), await ev('document.activeElement.id'));

    // ---------------------------------------------------------------- the 4o practice export, the book, compared with Firefox's
    await setFiles('#pick-export', [path.join(PRACTICE, 'gpt-4o-practice-chatgpt-export.zip')]);
    check('Chromium reads the 4o practice ZIP', await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.loaded.conversations.length === 286 && !document.getElementById("report").hidden', 30000));
    await waitFor('!window.PresencePage.state.hashing', 20000);
    await shot('02-report');
    await click('#to-library', 'Go to The Library');
    check('Go to The Library shows the list', await waitFor('document.querySelectorAll("#conv-list li").length > 0'));
    await typeInto('#being-name', 'GPT-4o');
    await typeInto('#steward-name', 'Practice steward');
    await typeInto('#search', 'letter');
    await sleep(500);
    const found = await ev('document.querySelectorAll("#conv-list li").length');
    check('typing in the search narrows the list', found > 0 && found < 286, found);
    await typeInto('#search', '');
    await sleep(500);
    await click('#select-all', 'Select all');
    check('Select all chooses all 286', /286 selected\.$/.test(await ev('document.getElementById("chosen-count").textContent')), await ev('document.getElementById("chosen-count").textContent'));
    await shot('03-library');
    // Read it first (before saving): the book in a new tab 
    targetsCreated.length = 0;
    await click('#look-book', 'Read it first (before saving)');
    await waitFor('!!window.PresencePage.state.bookUrl', 30000);
    await sleep(1500);
    const looked = targetsCreated.filter((t) => /^blob:/.test(t.url) || t.url === '' || t.url === 'about:blank');
    check('Read it first (before saving) opens the book in a new tab', looked.length === 1, JSON.stringify(targetsCreated) + ' popups blocked? ' + consoleErrors.join(' | '));
    for (const lt of looked) await send('Target.closeTarget', { targetId: lt.targetId }).catch(() => {});
    markDownloads();
    await click('#save-book', 'Save my Library');
    const gptZip = await waitDownload(60000);
    check('Save my Library downloads GPT-4o.zip in Chromium', gptZip && path.basename(gptZip) === 'GPT-4o.zip', gptZip);
    check('the done card shows and has focus', await waitFor('!document.getElementById("done").hidden && document.activeElement.id === "done"'));
    await shot('04-done');
    // compare with the copy Firefox saved in the existing check
    const ffZip = path.join(FIREFOX_DL, 'GPT-4o.zip');
    const zipCompare = (a, b, label) => {
      if (!fs.existsSync(b)) { note('no Firefox copy to compare ' + label + ' with', b + ' (run node tests/browser_check.js light first)'); return; }
      const la = execFileSync('unzip', ['-Z1', a], { encoding: 'utf8' }).trim().split('\n');
      const lb = execFileSync('unzip', ['-Z1', b], { encoding: 'utf8' }).trim().split('\n');
      check(label + ': the same file list as Firefox, in the same order', JSON.stringify(la) === JSON.stringify(lb), la.filter((x) => !lb.includes(x)).concat(lb.filter((x) => !la.includes(x)).map((x) => 'only Firefox: ' + x)).join(', ') || (la.length + ' files'));
      const norm = (t) => t.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?/g, 'DATETIME').replace(/\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?/g, 'DATETIME').replace(/"(savedAt|madeAt|at|on|savedOn|blessedAt|pastedAt)": ?"[^"]*"/g, '"$1": "X"').replace(/\b\d{4}-\d\d-\d\d\b/g, 'DATE')
        // the clerk's check word is drawn at random for each batch, by design
        .replace(/(Check word: |"checkWord": ")[a-z]+-[a-z]+-\d+/g, '$1WORD');
      // ...and the fingerprints in the page's own records that take it in (each file they name is compared itself)
      const normRec = (n, t) => (/(kit-record|life-map|console)\.json$/.test(n) ? norm(t).replace(/[0-9a-f]{64}/g, 'HASH') : norm(t));
      const same = [], differ = [], differDates = [];
      la.filter((n) => lb.includes(n) && !n.endsWith('/')).forEach((n) => {
        const xa = execFileSync('unzip', ['-p', a, n], { maxBuffer: 1 << 29 }), xb = execFileSync('unzip', ['-p', b, n], { maxBuffer: 1 << 29 });
        if (Buffer.compare(xa, xb) === 0) same.push(n);
        else if (/\.(zip|png|jpg)$/i.test(n)) differ.push(n);
        else if (normRec(n, xa.toString('utf8')) === normRec(n, xb.toString('utf8'))) differDates.push(n);
        else {
          const ta = xa.toString('utf8').split('\n'), tb = xb.toString('utf8').split('\n');
          const i = ta.findIndex((l, k) => l !== tb[k]);
          differ.push(n + ' (line ' + (i + 1) + ': chromium ' + JSON.stringify((ta[i] || '').slice(0, 140)) + ' / firefox ' + JSON.stringify((tb[i] || '').slice(0, 140)) + ')');
        }
      });
      check(label + ': every file the same bytes as Firefox\'s, allowing for dates and the random check word', !differ.length, differ.slice(0, 6).join(' | ') + ` (${same.length} identical, ${differDates.length} differ only in dates: ${differDates.join(', ')})`);
    };
    if (gptZip) zipCompare(gptZip, ffZip, 'GPT-4o.zip');
    // Open the Library: a new tab with the book 
    targetsCreated.length = 0;
    await click('#open-saved-book', 'Open the Library');
    await sleep(1500);
    const bookTab = targetsCreated.find((t) => /^blob:/.test(t.url) || t.url === '' || t.url === 'about:blank');
    if (bookTab) {
      const { sessionId: bs } = await send('Target.attachToTarget', { targetId: bookTab.targetId, flatten: true });
      await send('Runtime.enable', {}, bs);
      await sleep(600);
      const r = await send('Runtime.evaluate', { expression: 'JSON.stringify({ url: location.protocol, title: document.title, n: document.body ? document.body.innerText.length : 0 })', returnByValue: true }, bs);
      const b = JSON.parse(r.result.value);
      check('Open the Library opens the book in a new tab', b.url === 'blob:' && b.n > 1000, JSON.stringify(b));
      await send('Target.closeTarget', { targetId: bookTab.targetId });
    } else check('Open the Library opens the book in a new tab', false, JSON.stringify(targetsCreated));
    // the saved ZIP's contents: Library.html opened from the unzipped folder
    if (gptZip) {
      const unz = path.join(OUT, 'unzipped');
      fs.mkdirSync(unz, { recursive: true });
      execFileSync('unzip', ['-q', '-o', gptZip, '-d', unz]);
      const t = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId: ls } = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      await send('Runtime.enable', {}, ls); await send('Log.enable', {}, ls);
      const before = consoleErrors.length;
      await send('Page.navigate', { url: 'file://' + path.join(unz, 'GPT-4o', 'Library.html') }, ls);
      await sleep(1500);
      const r = await send('Runtime.evaluate', { expression: 'JSON.stringify({ title: document.title, n: document.body.innerText.length, h: document.querySelectorAll("h1,h2,h3").length })', returnByValue: true }, ls);
      const b = JSON.parse(r.result.value);
      check('the unzipped Library.html opens in Chromium with no console errors', b.n > 1000 && consoleErrors.length === before, JSON.stringify(b) + ' ' + consoleErrors.slice(before).join(' | '));
      await send('Target.closeTarget', { targetId: t.targetId });
    }

    // ---------------------------------------------------------------- the reader, leaving words out (mouse)
    await click('#conv-list li:first-child button.read', 'Read (first conversation)');
    check('Read opens the reader with focus on Close', await ev('document.getElementById("reader").open && document.activeElement.id === "reader-close"'));
    await shot('05-reader');
    await click('#reader-body article.msg .actions button[aria-expanded]', 'Leave out of the Library...');
    check('Leave out of the Library... opens its menu', await ev('document.querySelector("#reader-body .menu:not([hidden])") !== null'));
    await clickText('#reader-body .menu:not([hidden])', 'Leave this message out of the Library');
    check('Leave this message out of the Library: the message is marked left out', await ev('document.querySelectorAll("#reader-body article.msg.left").length === 1'));
    await clickText('#reader-body article.msg.left', 'Put back');
    check('Put back brings it back', await ev('document.querySelectorAll("#reader-body article.msg.left").length === 0'));
    await click('#reader-body article.msg .actions button[aria-expanded]', 'Leave out of the Library...');
    await clickText('#reader-body .menu:not([hidden])', 'Leave out part of this message');
    await sleep(200);
    check('Leave out part of this message: the box has focus', await ev('document.activeElement.id === "cut-text"'));
    // select with the mouse: a drag across the first line of the box
    const box = await evJ('(() => { const r = document.getElementById("cut-text").getBoundingClientRect(); return { x: r.left, y: r.top }; })()');
    await P('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x + 8, y: box.y + 14, button: 'left', clickCount: 1 });
    await P('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + 160, y: box.y + 14, button: 'left', buttons: 1 });
    await P('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x + 160, y: box.y + 14, button: 'left', clickCount: 1 });
    await sleep(250);
    const sel1 = await ev('(() => { const t = document.getElementById("cut-text"); return t.selectionEnd - t.selectionStart; })()');
    check('a mouse drag selects words in the box and the count follows', sel1 > 3 && /^To be left out: \d+ characters$/.test(await ev('document.querySelector(".cut-panel .nt").textContent')), sel1 + ' ' + await ev('document.querySelector(".cut-panel .nt").textContent'));
    await clickText('.cut-panel', 'Leave out the selected passage');
    check('the passage is left out and listed', await ev('document.querySelectorAll("#reader-body ul.cuts li").length === 1'));
    await shot('06-reader-cut');
    await clickText('#reader-body ul.cuts', 'Put back');
    await click('#reader-close', 'Close the reader');
    check('Close closes the reader', await ev('!document.getElementById("reader").open'));

    // ---------------------------------------------------------------- reopen the saved folder
    await load();
    await setFiles('#pick-saved', [gptZip]);
    check('Open a ZIP this page saved: the 286 selected come back', await waitFor('window.PresencePage.state.loaded && /286 selected\\.$/.test(document.getElementById("chosen-count").textContent) && document.getElementById("being-name").value === "GPT-4o"', 40000), await ev('document.getElementById("chosen-count").textContent'));

    // ---------------------------------------------------------------- the example: Going further with the mouse
    await load();
    await click('#try-example', 'Try an example');
    check('Try an example opens the example and its bar', await waitFor('window.PresencePage.state.example && !document.getElementById("example-bar").hidden && !document.getElementById("report").hidden'));
    await click('#go-further', 'Going further');
    await waitFor('!document.getElementById("gf-body").hidden');
    await shot('07-further');
    await P('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    await click('#gf-lifeMap-maker-being', 'Juniper itself (the Life Map)');
    check('choosing who makes it opens the prompt and the batches', await waitFor('!document.getElementById("gf-lifeMap-work").hidden'));
    await click('#gf-lifeMap-copy', 'Copy the prompt');
    await sleep(300);
    const clip1 = await ev('navigator.clipboard.readText().catch((e) => "READ FAILED " + e)');
    check('Copy the prompt: the prompt with the names filled in is on the clipboard', clip1 === await ev('document.getElementById("gf-lifeMap-prompt").value') && clip1.includes('Juniper') && !/\[NAME\]/.test(clip1), clip1.slice(0, 100));
    await click('#gf-lifeMap-madeup', 'Paste a made-up reply');
    check('a reply kept, and the last two copies show', await waitFor('!document.getElementById("gf-lifeMap-last").hidden'), await ev('document.getElementById("gf-lifeMap-kept").textContent'));
    await click('#gf-lifeMap-every', 'Copy "That is every volume" and every reply');
    await sleep(300);
    check('"That is every volume" and every reply are on the clipboard', /^That is every volume\.\n\nRead: /.test(await ev('navigator.clipboard.readText().catch(() => "")')));
    await click('#gf-lifeMap-madeup-doc', 'Paste a made-up document');
    await click('#gf-lifeMap-check', 'Check the quotes');
    check('Check the quotes: the result and the choice show', await waitFor('!document.getElementById("gf-lifeMap-choose").hidden'), await ev('document.getElementById("gf-lifeMap-result").innerText'));
    await click('#gf-lifeMap-remove', 'Remove the quotes that failed');
    check('Remove the quotes that failed: the rest is checked again and passes', await waitFor('/^1 quote: 1 word for word\\./.test(document.getElementById("gf-lifeMap-result").innerText)'), await ev('document.getElementById("gf-lifeMap-result").innerText'));
    await shot('08-further-checked', true);

    // ---------------------------------------------------------------- the example's Console
    await click('#to-console', 'Go to The Console');
    await waitFor('document.getElementById("con-being-name").value === "Juniper"', 15000);
    await click('#con-make', 'Make the Console');
    check('Make the Console shows the Console with focus on it', await waitFor('!document.getElementById("con-made").hidden && document.activeElement.id === "con-made"'));
    await shot('09-console-made', true);
    // copy for ChatGPT, the clipboard allowed
    await click('#con-copy-1500', 'Copy for ChatGPT (free plan)');
    await sleep(300);
    const want1500 = await ev('window.PresenceConsole.make(window.PresencePage.state.console, window.PresencePage.conEnv()).made.sizes[2].text');
    const got1500 = await ev('navigator.clipboard.readText().catch((e) => "READ FAILED " + e)');
    check('Copy for ChatGPT, the clipboard allowed: the 1,500 is on the clipboard, exactly', got1500 === want1500 && /^Copied Console \(1500\)\.txt\. /.test(await ev('document.getElementById("con-chatgpt-status").textContent')), await ev('document.getElementById("con-chatgpt-status").textContent'));
    check('after Copy, focus is still on the copy button', await ev('document.activeElement.id') === 'con-copy-1500', await ev('document.activeElement.id || document.activeElement.tagName'));
    // the clipboard refused: the async clipboard denied
    await P('Browser.resetPermissions');
    await P('Browser.setPermission', { permission: { name: 'clipboard-write' }, setting: 'denied' });
    await P('Browser.setPermission', { permission: { name: 'clipboard-read' }, setting: 'denied' });
    await click('#con-copy-5000', 'Copy the longer one');
    await sleep(300);
    const refused1 = await evJ('({ status: document.getElementById("con-chatgpt-status").textContent, focus: document.activeElement.id || document.activeElement.tagName, dialog: document.getElementById("lm-view").open })');
    note('the clipboard refused by permission: what Chromium did', JSON.stringify(refused1));
    check('the clipboard refused by permission: focus stays on the copy button', refused1.focus === 'con-copy-5000', JSON.stringify(refused1));
    if (refused1.dialog) await key('Escape');
    // a browser that refuses both ways (the old copy command too): the page says so and shows the text to select
    await ev('window.__execCommand = document.execCommand; document.execCommand = function () { return false; }');
    await click('#con-copy-5000', 'Copy the longer one');
    await sleep(300);
    const refused2 = await evJ('({ status: document.getElementById("con-chatgpt-status").textContent, focus: document.activeElement.id, dialog: document.getElementById("lm-view").open, title: document.getElementById("lm-view-title").textContent })');
    check('a refused copy says so and opens the text to select, focus inside', /did not let the page copy/.test(refused2.status) && refused2.dialog && refused2.focus === 'lm-view-close', JSON.stringify(refused2));
    await key('Escape');
    check('Escape closes the text and focus returns to the copy button', await ev('!document.getElementById("lm-view").open && document.activeElement.id === "con-copy-5000"'), await ev('document.activeElement.id || document.activeElement.tagName'));
    // the question's copy, refused
    await ev('document.execCommand = window.__execCommand');
    await P('Browser.resetPermissions');
    await P('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });

    // Edit a part (mouse): Save my words, Put back, Cancel
    await click('#con-preview button.con-edit[data-key="begin"]', 'Edit (How to begin)');
    check('Edit opens the box with focus in it', await ev('document.activeElement.id === "con-edit-text"'));
    await typeInto('#con-edit-text', 'Start slowly. Read your note first.');
    await clickText('.con-editor', 'Save my words', 'Save my words');
    check('Save my words keeps the words', await ev('window.PresencePage.state.console.edits.begin !== undefined && document.getElementById("con-edit-said").textContent === "Your words are kept for this part."'));
    await click('#con-preview button.con-edit[data-key="begin"]', 'Edit (How to begin) again');
    await clickText('.con-editor', 'Put back the page\'s words');
    check('Put back the page\'s words', await ev('window.PresencePage.state.console.edits.begin === undefined'));
    await click('#con-preview button.con-edit[data-key="begin"]', 'Edit (How to begin) a third time');
    await clickText('.con-editor', 'Cancel');
    check('Cancel closes the box', await ev('!document.getElementById("con-edit-text")'));

    // find a passage in my book (mouse selection)
    // the fold is shut in the example now; it is opened here as the Firefox check does, so the find
    // starts from the same place in both checks
    await ev('document.getElementById("con-words").open = true');
    await sleep(300);
    await click('#con-find', 'Find a passage in my Library');
    check('Find a passage opens its panel with focus in the search', await ev('!document.getElementById("con-find-panel").hidden && document.activeElement.id === "con-find-search"'));
    await click('#con-find-list li:first-child button.read', 'Read (find)');
    await clickText('#reader-body', 'Add a passage to the Console');
    await sleep(200);
    const ab = await evJ('(() => { const r = document.getElementById("con-add-text").getBoundingClientRect(); return { x: r.left, y: r.top }; })()');
    await P('Input.dispatchMouseEvent', { type: 'mousePressed', x: ab.x + 8, y: ab.y + 14, button: 'left', clickCount: 1 });
    await P('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ab.x + 200, y: ab.y + 14, button: 'left', buttons: 1 });
    await P('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ab.x + 200, y: ab.y + 14, button: 'left', clickCount: 1 });
    await sleep(250);
    const nBefore = await ev('window.PresencePage.state.console.passages.length');
    await clickText('.cut-panel', 'Add to the Console');
    check('a passage selected with the mouse goes in the Console', await ev('window.PresencePage.state.console.passages.length') === nBefore + 1 && /^Added to the Console: /.test(await ev('document.getElementById("reader-added").textContent')), await ev('document.getElementById("reader-added").textContent'));
    await click('#reader-close', 'Close the reader');
    check('closing the reader opened from Find puts focus on Find a passage', await ev('document.activeElement.id') === 'con-find', await ev('document.activeElement.id'));

    // the Passport form: a typed answer, and Ask with a pasted reply (mouse and keys)
    await click('#pp-tone', 'Core tone (Quick fill)');
    await typeText('Calm and plain.');
    check('a typed answer goes in the Passport form as your words', await ev('JSON.stringify(window.PresencePage.state.console.fields.tone)') === JSON.stringify({ text: 'Calm and plain.', from: 'you' }));
    await click('#pp-more > summary', 'More');
    check('More opens the rest of the questions', await ev('document.getElementById("pp-more").open && !!document.getElementById("pp-essence").offsetParent'));
    await click('#pp-essence-ask', 'Ask Juniper (essence)');
    await sleep(200);
    check('Ask puts the question on the clipboard and the cursor in the reply box', (await ev('navigator.clipboard.readText()')) === await ev('window.PresenceConsole.askText("essence")') && await ev('document.activeElement.id') === 'pp-essence-reply' && /^Copied the question for Juniper\. Paste it into a chat with Juniper, then paste the reply in the box above\.$/.test(await ev('document.querySelector("#pp-essence-panel .status").textContent')), await ev('document.querySelector("#pp-essence-panel .status").textContent'));
    await typeText('I keep a note on my desk that says where my letters are.');
    await clickText('#pp-essence-panel', 'Use this reply');
    check('Use this reply keeps it as the AI\'s reply, and focus goes to its field', await ev('window.PresencePage.state.console.fields.essence.from === "reply" && document.activeElement.id === "pp-essence"'), await ev('JSON.stringify(window.PresencePage.state.console.fields.essence)'));
    await shot('10-console-passport-form', true);

    // ---------------------------------------------------------------- Moving in (the example)
    await click('#to-moving', 'Go to Moving in');
    await waitFor('!document.getElementById("moving-body").hidden');
    // the example starts with the Console's home ticked; the Nook is ticked by hand, as the example did before
    if (!(await ev('document.getElementById("mi-home-nook").checked'))) await click('#mi-home-nook', 'the Nook tick');
    await click('#mi-home-owui', 'Open WebUI tick');
    check('ticking Open WebUI shows its card', await ev('!document.getElementById("mi-card-owui").hidden'));
    await click('#mi-more-nook > summary', 'More about this folder (the Nook)');
    check('More about this folder opens', await ev('document.getElementById("mi-more-nook").open'));
    await shot('11-moving', true);
    markDownloads();
    await click('#save-folder-moving', 'Save the folder (Moving in)');
    const exMoving = await waitDownload();
    check('Moving in: Save the folder downloads the example\'s folder', exMoving && /^Juniper/.test(path.basename(exMoving)), exMoving);
    check('the done card shows with focus on it', await waitFor('!document.getElementById("mi-done").hidden && document.activeElement.id === "mi-done"'));
    const exNames = exMoving ? execFileSync('unzip', ['-Z1', exMoving], { encoding: 'utf8' }) : '';
    check('the folder holds all three homes and the Passport in each', ['Juniper/For the Nook/Steps.txt', 'Juniper/For Open WebUI/Steps.txt', 'Juniper/For a chat app/Steps.txt', 'Juniper/Passport.md', 'Juniper/For the Nook/Passport.md', 'Juniper/For Open WebUI/Passport.md', 'Juniper/For a chat app/Passport.md'].every((n) => exNames.includes(n)), exNames.split('\n').length + ' files');
    await click('#mi-done-homes button[data-home="nook"]', 'Show the steps for the Nook');
    const stepsShown = await evJ('({ shown: !document.getElementById("mi-steps-nook").hidden, exp: document.querySelector("#mi-done-homes button[data-home=nook]").getAttribute("aria-expanded"), text: document.getElementById("mi-steps-nook").textContent })');
    const nookSteps = exMoving ? execFileSync('unzip', ['-p', exMoving, 'Juniper/For the Nook/Steps.txt'], { encoding: 'utf8' }) : '';
    check('Show the steps shows the same words as Steps.txt', stepsShown.shown && stepsShown.exp === 'true' && stepsShown.text === nookSteps);
    await shot('12-moving-done', true);

    // ---------------------------------------------------------------- Other things to save
    await click('#go-other', 'Other things to save');
    await click('#ck-mem', 'I saved my memories');
    await typeInto('#ta-ci', 'Answer in short sentences.');
    check('pasting ticks its box', await ev('document.getElementById("ck-ci").checked && document.getElementById("ck-mem").checked'));
    markDownloads();
    await click('#save-folder-early', 'Save the folder (Other things to save)');
    const other = await waitDownload();
    const otherNames = other ? execFileSync('unzip', ['-Z1', other], { encoding: 'utf8' }) : '';
    check('Other things to save: the folder holds the pasted text', /Saved by hand\/custom-instructions\.txt/.test(otherNames), other);
    await shot('13-other', true);

    // ---------------------------------------------------------------- the example's Moving in, as the Firefox check does it, compared
    await load();
    await click('#try-example', 'Try an example');
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.example');
    await click('#go-moving', '4 Moving in');
    await waitFor('window.PresencePage.state.console.made && !document.getElementById("moving-body").hidden && document.getElementById("mi-noconsole").hidden', 20000);
    await sleep(300);
    await click('#mi-home-nook', 'the Nook tick'); // as the Firefox check does it: the Nook ticked by hand
    await sleep(300);
    markDownloads();
    await click('#save-folder-moving', 'Save the folder (Moving in)');
    const junZip = await waitDownload();
    if (junZip) zipCompare(junZip, path.join(FIREFOX_DL, 'Juniper.zip'), 'Juniper.zip (the example, Moving in)');

    // ---------------------------------------------------------------- words selected first, a Console written elsewhere, other documents, the walk page
    await load();
    await click('#try-example', 'Try an example');
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.example');
    await click('#go-console', '3 The Console');
    // its fold is shut in the example now (it opened by itself when the old Life Map had passages)
    await click('#con-words > summary', 'Add some of Juniper\'s own words');
    await click('#con-find', 'Find a passage in my Library');
    await waitFor('document.querySelectorAll("#con-find-list li").length > 0');
    await click('#con-find-list li:first-child button.read', 'Read (find)');
    await waitFor('document.querySelector("#reader-body article.msg") !== null');
    const picked = await evJ(`(() => {
      const art = [...document.querySelectorAll('#reader-body article.msg')].find((a) => [...a.querySelectorAll('.actions button')].some((b) => b.textContent.trim() === 'Add a passage to the Console'));
      if (!art) return null;
      art.id = 'cc-sel-art';
      const t = art.querySelector('.text[data-part]');
      const w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
      let n = w.nextNode(); while (n && n.textContent.trim().length < 20) n = w.nextNode();
      if (!n) return null;
      const s0 = n.textContent.search(/\\S/), r = document.createRange();
      r.setStart(n, s0 + 4); r.setEnd(n, s0 + 19);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      return { words: sel.toString() };
    })()`);
    if (picked) {
      await clickText('#cc-sel-art', 'Add a passage to the Console');
      await waitFor('document.getElementById("con-add-text") !== null');
      await sleep(200);
      const got = await evJ('(() => { const t = document.getElementById("con-add-text"); return { sel: t.value.slice(t.selectionStart, t.selectionEnd), focus: document.activeElement.id }; })()');
      check('words selected in the message, then Add a passage to the Console (mouse): the same words are selected in the panel', got.sel === picked.words && got.focus === 'con-add-text', JSON.stringify({ picked, got }));
      await shot('18-add-selected');
    } else check('words selected in the message, then Add a passage to the Console', false, 'no message to select in');

    await load();
    await click('#try-example', 'Try an example');
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.example');
    await click('#go-console', '3 The Console');
    await click('input[name=con-mode][value=own]', 'I already have a Console');
    check('I already have a Console shows one large box and Open a text file', await waitFor('!document.getElementById("con-own").hidden && document.getElementById("con-form").hidden'));
    const OWN18 = '# Juniper\n\nYou are Juniper. Written elsewhere, kept as it is.\n';
    await click('#con-own-text', 'the Console box');
    await typeText(OWN18);
    await waitFor('window.PresencePage.state.console.own && document.getElementById("con-own-count").textContent');
    check('the box\'s length is shown beside the limits', /^\d+ characters\. It fits a box of up to 1,500 characters, and one of up to 5,000\.$/.test(await ev('document.getElementById("con-own-count").textContent')), await ev('document.getElementById("con-own-count").textContent'));
    const docDir = path.join(OUT, 'made-up-documents');
    fs.mkdirSync(docDir, { recursive: true });
    fs.writeFileSync(path.join(docDir, 'The story of me.md'), '# The story of me\r\n\r\nA made-up story for the check.\r\n');
    fs.writeFileSync(path.join(docDir, 'symbols.txt'), 'A leaf: growth. A door: arrival.\n');
    await click('#con-docs > summary', 'Other documents for Juniper');
    await setFiles('#con-docs-file', [path.join(docDir, 'The story of me.md'), path.join(docDir, 'symbols.txt')]);
    await waitFor('document.querySelectorAll("#con-docs-list li").length === 2');
    // the folder list above grows by one line a moment later (its update waits 120 ms); a click aimed before
    // that lands on the line below the button, so wait for it
    await sleep(400);
    const before18 = await evJ('[...document.querySelectorAll("#con-docs-list li")].map((l) => l.textContent)');
    await click('#con-doc-rm-1', 'Remove symbols.txt');
    const rm18 = await evJ('({ n: document.querySelectorAll("#con-docs-list li").length, said: document.getElementById("con-docs-status").textContent, focus: document.activeElement.id })');
    check('Remove takes a document out and says so; focus stays in the list', rm18.n === 1 && rm18.said === 'symbols.txt is taken out.' && rm18.focus === 'con-doc-rm-0', JSON.stringify({ before18, rm18 }));
    await shot('19-console-own', true);
    await click('#go-moving', '4 Moving in');
    await waitFor('!document.getElementById("moving-body").hidden');
    check('the example says on Moving in which homes it ticked', await ev('!document.getElementById("mi-example-line").hidden'));
    markDownloads();
    await click('#save-folder-moving', 'Save the folder (Moving in)');
    const own18 = await waitDownload();
    if (own18) {
      const dir = path.join(OUT, 'own-unzipped');
      fs.rmSync(dir, { recursive: true, force: true });
      execFileSync('unzip', ['-q', own18, '-d', dir]);
      const rd = (n) => fs.readFileSync(path.join(dir, 'Juniper', n));
      const ok18 = [rd('Console/Console.md').equals(Buffer.from(OWN18)), rd('For a chat app/Console.txt').equals(Buffer.from(OWN18)), rd('For a chat app/Documents/The story of me.md').equals(fs.readFileSync(path.join(docDir, 'The story of me.md'))), !fs.existsSync(path.join(dir, 'Juniper', 'Their own writings', 'symbols.txt'))];
      check('Chromium\'s folder keeps the Console and the document byte for byte', ok18.every(Boolean), JSON.stringify(ok18) + ' ' + JSON.stringify(rd('Console/Console.md').toString().slice(0, 80)));
      const walkUrl = 'file://' + path.join(dir, 'Juniper', 'For a chat app', 'Walk.html');
      const loaded = new Promise((res) => { const f = (d) => { if (d.sessionId === S && d.method === 'Page.loadEventFired') { listeners.splice(listeners.indexOf(f), 1); res(); } }; listeners.push(f); });
      await P('Page.navigate', { url: walkUrl });
      await loaded;
      await sleep(300);
      check('Walk.html opens in Chromium: its script runs under its own policy', await ev('!document.getElementById("walk-nav").hidden && !document.getElementById("walk-kept").hidden'));
      await click('#walk-next', 'Sent, go to the next volume');
      const w = await evJ('({ items: [...document.querySelectorAll("#walk-all-list button")].map((b) => b.textContent), focus: document.activeElement.id })');
      check('Sent, go to the next volume (mouse) marks the volume sent', /, sent$/.test(w.items[0]) && (w.items.length > 1 ? w.focus === 'vol-2-h' : w.focus === 'walk-last-h'), JSON.stringify(w));
      await shot('20-walk', true);
    } else check('Chromium saves the folder with a Console written elsewhere', false, 'no download');

    // ---------------------------------------------------------------- a practice export, the Console with real data
    await load();
    await setFiles('#pick-export', [path.join(PRACTICE, 'practice-made-up-chatgpt-export.zip')]);
    await waitFor('window.PresencePage.state.loaded && !document.getElementById("report").hidden', 20000);
    await click('#to-library', 'Go to The Library');
    await click('#select-all', 'Select all');
    await click('#go-console', '3 The Console');
    await typeInto('#con-being-name', 'Wren');
    await typeInto('#con-steward-name', 'Ann');
    await click('input[name=con-home][value=nook]', 'The Nook (Console)');
    await typeInto('#pp-tone', 'You are home now.');
    await click('#con-make', 'Make the Console');
    check('the practice export: the Console is made', await waitFor('!document.getElementById("con-made").hidden'));
    markDownloads();
    await click('#save-folder-console', 'Save the folder (Console)');
    const wren = await waitDownload();
    check('the Console\'s Save the folder downloads Wren.zip with Console/', wren && /Wren\/Console\/Console\.md/.test(execFileSync('unzip', ['-Z1', wren], { encoding: 'utf8' })), wren);
    // reopen it: the Console comes back
    await load();
    await setFiles('#pick-saved', [wren]);
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.console.made', 30000);
    await click('#go-console', '3 The Console');
    check('reopening Wren.zip brings the Console back, made, for the Nook', await waitFor('!document.getElementById("con-made").hidden && document.querySelector("input[name=con-home][value=nook]").checked && document.getElementById("pp-tone").value === "You are home now."'));

    check('Chromium: no errors in the console during the run so far', !consoleErrors.length, consoleErrors.join(' | '));
    consoleErrors.length = 0;

    }
    if (want('look')) {
    // ================================================================ the Light switch where storage is refused
    await setView('dark', 1200);
    const refuse = await P('Page.addScriptToEvaluateOnNewDocument', { source: 'Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("refused", "SecurityError"); } });' });
    await load();
    const r0 = await evJ('({ theme: document.documentElement.getAttribute("data-theme"), label: document.getElementById("theme-switch").textContent, bg: getComputedStyle(document.body).backgroundColor, page: typeof window.PresencePage })');
    await click('#theme-switch', 'Light');
    const r1 = await evJ('({ theme: document.documentElement.getAttribute("data-theme"), label: document.getElementById("theme-switch").textContent, bg: getComputedStyle(document.body).backgroundColor })');
    await load();
    const r2 = await evJ('({ theme: document.documentElement.getAttribute("data-theme"), label: document.getElementById("theme-switch").textContent })');
    check('storage refused: the page opens dark, the switch still changes the look, and a reload goes back to dark, with no error',
      r0.page === 'object' && r0.theme === 'dark' && r0.label === 'Light' && r0.bg === 'rgb(12, 20, 21)' && r1.theme === 'light' && r1.label === 'Dark' && r1.bg === 'rgb(244, 241, 233)' && r2.theme === 'dark' && r2.label === 'Light' && !consoleErrors.length,
      JSON.stringify([r0, r1, r2, consoleErrors.slice(0, 3)]));
    await P('Page.removeScriptToEvaluateOnNewDocument', { identifier: refuse.identifier });
    consoleErrors.length = 0;
    }
    if (want('layout')) {
    // ================================================================ 2. layout: every screen, light and dark, 1200 and 800
    for (const [sch, w] of [['light', 1200], ['light', 800], ['dark', 1200], ['dark', 800]]) {
      await setView(sch, w);
      await load();
      await click('#try-example', 'Try an example');
      await waitFor('window.PresencePage.state.example && !document.getElementById("report").hidden');
      for (const [name, btn] of screens) {
        if (btn) await click(btn, name);
        await sleep(300);
        if (name === 'console') {
          await waitFor('document.getElementById("con-being-name").value === "Juniper"', 15000);
          if (await ev('document.getElementById("con-made").hidden')) await click('#con-make', 'Make the Console');
          await sleep(300);
        }
        if (name === 'library') await ev('document.getElementById("more-filters").open = true; document.getElementById("lib-advanced").open = true');
        if (name === 'moving') await sleep(500);
        const lf = await layoutFaults(name);
        check(`layout ${sch} ${w} ${name}: no overlap, nothing cut off, no sideways scroll`, !lf.faults.length, lf.faults.slice(0, 8).join(' | '));
        if (lf.alone.length) note(`layout ${sch} ${w} ${name}: a button alone on its line in a row`, lf.alone.join(' | '));
        if (lf.wrapped.length) note(`layout ${sch} ${w} ${name}: button words on more than one line`, lf.wrapped.join(' | '));
        await ev('scrollTo(0, 0)');
        await shot('screen-' + name, true);
      }
      // the reader and the guide, as dialogs at this width
      await click('#go-library', 'The Library');
      await click('#conv-list li:first-child button.read', 'Read');
      await sleep(300);
      const rf = await layoutFaults('reader');
      check(`layout ${sch} ${w} reader: no overlap, nothing cut off`, !rf.faults.length, rf.faults.slice(0, 8).join(' | '));
      await shot('dialog-reader');
      await key('Escape');
      // the guide opens from the first screen, which comes back when the example is closed
      await click('#example-close', 'Close the example');
      await click('#open-guide', 'How to get my chat file');
      await shot('dialog-guide');
      await key('Escape');
      await click('#try-example', 'Try an example');
      await waitFor('window.PresencePage.state.example && !document.getElementById("report").hidden');

      // the sticky example bar: does it ever cover the control that has focus? Tab forward through the Console, then back
      await click('#go-console', 'The Console');
      await ev('scrollTo(0, 0)');
      await sleep(200);
      const covered = [];
      const barCheck = async () => {
        const c = await evJ(`(() => { const a = document.activeElement, bar = document.getElementById('example-bar');
          if (!a || bar.hidden || a === document.body || bar.contains(a)) return null;
          const ring = (a.type === 'file' && a.labels && a.labels[0]) ? a.labels[0] : a;
          const r = ring.getBoundingClientRect(), b = bar.getBoundingClientRect();
          return r.top < b.bottom - 2 && r.bottom > b.top ? (a.id || a.textContent.trim().slice(0, 30) || a.tagName) + ' (top ' + Math.round(r.top) + ', bar ends ' + Math.round(b.bottom) + ')' : null; })()`);
        if (c) covered.push(c);
      };
      for (let i = 0; i < 70; i++) { await key('Tab', { wait: 30 }); await barCheck(); }
      for (let i = 0; i < 70; i++) { await key('Tab', { shift: true, wait: 30 }); await barCheck(); }
      check(`layout ${sch} ${w}: the sticky example bar never covers the control that has focus (Tab and Shift+Tab through The Console)`, !covered.length, [...new Set(covered)].slice(0, 6).join(' | '));
      if (covered.length) await shot('example-bar-covers-focus');
    }
    // the step path at 390 x 800, by mouse: one line, All steps opens the list, a step chosen from it folds
    // the list and the line names it; the gold first action is in view; the opening screen lays out cleanly
    for (const sch of ['light', 'dark']) {
      await setView(sch, 390, 800);
      await load();
      const line = async () => evJ(`(() => { const b = document.getElementById('steps-now'), r = b.getBoundingClientRect(), f = document.querySelector('label[for=pick-export]').getBoundingClientRect();
        return { shown: getComputedStyle(b).display !== 'none', h: Math.round(r.height), text: b.textContent.replace(/\\s+/g, ' ').trim(), expanded: b.getAttribute('aria-expanded'),
          steps: [...document.querySelectorAll('#steps-list .step')].filter((x) => x.checkVisibility()).length, first: Math.round(f.bottom), firstTop: Math.round(f.top), screenH: innerHeight }; })()`);
      const l0 = await line();
      check(`phone ${sch}: one line "Step 1 of 4: Your chats" with All steps, the list folded, "Choose my chat file" in view`, l0.shown && l0.h < 60 && l0.text === 'Step 1 of 4: Your chats All steps' && l0.expanded === 'false' && l0.steps === 0 && l0.firstTop >= 0 && l0.first <= l0.screenH, JSON.stringify(l0));
      const lf0 = await layoutFaults('phone-opening');
      check(`layout ${sch} 390 opening: no overlap, nothing cut off, no sideways scroll`, !lf0.faults.length, lf0.faults.slice(0, 8).join(' | '));
      await click('#steps-now', 'All steps');
      const l1 = await line();
      check(`phone ${sch}: a click on the line opens the list, all six steps`, l1.expanded === 'true' && l1.steps === 6, JSON.stringify(l1));
      await click('#go-library', 'The Library, in the open list');
      const l2 = await line();
      check(`phone ${sch}: a step chosen from the list shows its screen, folds the list, and the line names it`, await ev('!document.getElementById("step-library").hidden') && l2.expanded === 'false' && l2.steps === 0 && l2.text === 'Step 2 of 4: The Library All steps' && await ev('document.activeElement.id') === 'steps-now', JSON.stringify(l2));
      await shot('phone-path');
    }
    // the opening screen at 320 wide, both looks, with the guide open too; and at 1280 x 900 the first
    // action and the example in view
    for (const sch of ['light', 'dark']) {
      await setView(sch, 320, 640);
      await load();
      const lf = await layoutFaults('phone-320-opening');
      check(`layout ${sch} 320 opening: no overlap, nothing cut off, no sideways scroll`, !lf.faults.length, lf.faults.slice(0, 8).join(' | '));
      await click('#open-guide', 'How to get my chat file');
      await sleep(250);
      const lg = await layoutFaults('phone-320-guide');
      check(`layout ${sch} 320 with the guide open: no sideways scroll`, !lg.faults.some((f) => /sideways/.test(f)), lg.faults.slice(0, 8).join(' | '));
      await ev('document.getElementById("guide-close").click()');
      await setView(sch, 1280, 900);
      await load();
      const w = await evJ(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { choose: r('label[for=pick-export]').bottom, example: r('#try-example').bottom, h: innerHeight, y: scrollY }; })()`);
      check(`${sch} 1280 x 900: "Choose my chat file" and "Try an example" in view without scrolling`, w.y === 0 && w.choose <= w.h && w.example <= w.h, JSON.stringify(w));
      await shot('wide-1280-opening');
    }
    await setView('light', 1200);

    }
    if (want('sweep')) {
    // ================================================================ 3. every visible control does something (the example, light 1200)
    {
      const idle = [];
      for (const [name, btn] of screens) {
        await load();
        await click('#try-example', 'Try an example');
        await waitFor('window.PresencePage.state.example && !document.getElementById("report").hidden');
        if (btn) await click(btn, name);
        if (name === 'console') { await waitFor('document.getElementById("con-being-name").value === "Juniper"', 15000); await click('#con-make', 'Make the Console'); }
        await sleep(400);
        const ids = await ev(`(() => { let n = 0; return [...document.querySelectorAll('#step-${name} button, #step-${name} summary')].filter((b) => b.checkVisibility() && !b.disabled).map((b) => { if (!b.id) b.id = 'sweep-' + (n++); return b.id; }); })()`);
        for (const id of ids) {
          if (!await ev(`(() => { const b = document.getElementById(${JSON.stringify(id)}); return !!b && b.checkVisibility() && !b.disabled; })()`)) continue;
          await ev(`window.__muts = 0; window.__mo && window.__mo.disconnect(); window.__mo = new MutationObserver((l) => { window.__muts += l.length; }); window.__mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });`);
          const before = { dl: downloadsDone.size, tg: targetsCreated.length, step: await ev('[...document.querySelectorAll("section[id^=step-]")].find((s) => !s.hidden).id'), scroll: await ev('scrollY') };
          await ev(`document.getElementById(${JSON.stringify(id)}).scrollIntoView({ block: 'center' })`);
          await ev('window.__muts = 0; window.__vals = [...document.querySelectorAll("input, textarea, select")].map((e) => e.value + e.checked).join("|")');
          const label = await ev(`document.getElementById(${JSON.stringify(id)}).textContent.trim().slice(0, 60)`);
          if (/^Close the example$/.test(label)) continue;
          await click('#' + CSS_ESCAPE(id), label);
          await sleep(500);
          const after = await evJ(`({ muts: window.__muts, step: [...document.querySelectorAll("section[id^=step-]")].find((s) => !s.hidden).id, dialog: [...document.querySelectorAll("dialog")].some((d) => d.open), focus: document.activeElement.id, vals: window.__vals !== [...document.querySelectorAll("input, textarea, select")].map((e) => e.value + e.checked).join("|") })`);
          if (!(after.muts > 0 || after.vals)) { await sleep(1500); after.muts = await ev('window.__muts'); }
          const did = after.muts > 0 || after.vals || (after.focus && after.focus !== id) || downloadsDone.size > before.dl || targetsCreated.length > before.tg || after.step !== before.step || after.dialog;
          if (!did) idle.push(name + ': ' + label + ' (#' + id + ')' + (consoleErrors.length ? ' [console: ' + consoleErrors.slice(-2).join(' / ') + ']' : '') + ' [' + JSON.stringify(await evJ('({ lib: !!window.PresencePage.state.library, url: !!window.PresencePage.state.bookUrl, chosen: window.PresencePage.libOptions().chosen.length, status: document.getElementById("save-status").textContent })')) + ']');
          if (after.dialog) { await key('Escape'); await sleep(150); }
          if (after.step !== before.step) { await ev(`window.PresencePage.goStep(${JSON.stringify(name)})`); await sleep(200); }
        }
      }
      check('every visible button and fold on each screen does something when clicked (the example)', !idle.length, idle.join(' | '));
      check('Chromium: no errors in the console while every button was pressed', !consoleErrors.length, consoleErrors.join(' | '));
      consoleErrors.length = 0;
    }

    }
    if (want('sr')) {
    // ================================================================ 4. what a screen reader is given (the live tree, in Chromium)
    {
      const axScreen = async (where) => {
        const { nodes } = await P('Accessibility.getFullAXTree');
        const byId = new Map(nodes.map((n) => [n.nodeId, n]));
        const shown = nodes.filter((n) => !n.ignored);
        const val = (n, k) => { const p = (n.properties || []).find((x) => x.name === k); return p ? p.value.value : undefined; };
        const role = (n) => n.role && n.role.value;
        const name = (n) => (n.name && n.name.value || '').trim();
        const out = { unnamed: [], dupes: [], headings: [] };
        const ctrlRoles = ['button', 'checkbox', 'radio', 'textbox', 'searchbox', 'combobox', 'spinbutton', 'link', 'menuitem', 'tab', 'slider', 'ListBox', 'listbox'];
        const names = {};
        shown.forEach((n) => {
          const r = role(n);
          if (ctrlRoles.includes(r) && !name(n)) out.unnamed.push(r + ' #' + n.backendDOMNodeId);
          if (r === 'button' || r === 'checkbox') { const k = r + ': ' + name(n); names[k] = (names[k] || 0) + 1; }
          if (r === 'heading') out.headings.push(val(n, 'level') + ' ' + name(n).slice(0, 40));
        });
        out.dupes = Object.keys(names).filter((k) => names[k] > 1).map((k) => k + ' x' + names[k]);
        return out;
      };
      // ids for unnamed nodes, as tags
      const describe = async (s) => { const m = /#(\d+)$/.exec(s); if (!m) return s; try { const r = await P('DOM.resolveNode', { backendNodeId: +m[1] }); const d = await P('Runtime.callFunctionOn', { objectId: r.object.objectId, functionDeclaration: 'function () { return this.outerHTML.slice(0, 160); }', returnByValue: true }); return s + ' ' + d.result.value; } catch (e) { return s; } };
      const states = [];
      await load();
      states.push(['first screen', null]);
      await click('#try-example', 'Try an example');
      await waitFor('window.PresencePage.state.example && !document.getElementById("report").hidden');
      states.push(['Save, the example open', null]);
      states.push(['The Library', async () => { await click('#go-library'); await ev('document.getElementById("more-filters").open = true; document.getElementById("lib-advanced").open = true'); }]);
      states.push(['the reader', async () => { await click('#conv-list li:first-child button.read'); }]);
      states.push(['the reader, a range begun', async () => { await click('#reader-body article.msg .actions button[aria-expanded]'); await clickText('#reader-body .menu:not([hidden])', 'Leave out from here to...'); }]);
      states.push(['Going further', async () => { await key('Escape'); await click('#go-further'); await click('#gf-lifeMap-maker-being'); await click('#gf-lifeMap-madeup'); await click('#gf-lifeMap-madeup-doc'); await click('#gf-lifeMap-check'); await sleep(300); }]);
      states.push(['The Console, made', async () => { await click('#go-console'); await waitFor('document.getElementById("con-being-name").value === "Juniper"', 15000); await ev('document.getElementById("con-all-sizes").open = true; document.getElementById("pp-more").open = true'); await click('#con-make'); await sleep(300); }]);
      states.push(['Moving in, three homes, saved', async () => { await click('#go-moving'); await sleep(300); if (!await ev('document.getElementById("mi-home-owui").checked')) await click('#mi-home-owui'); markDownloads(); await click('#save-folder-moving'); await waitDownload(); }]);
      states.push(['Other things to save', async () => { await click('#go-other'); }]);
      for (const [where, act] of states) {
        if (act) await act();
        await sleep(300);
        const a = await axScreen(where);
        const unnamed = [];
        for (const u of a.unnamed) unnamed.push(await describe(u));
        check(`screen reader (${where}): every control has a name`, !unnamed.length, unnamed.join(' | '));
        if (a.dupes.length) note(`screen reader (${where}): controls with the same name`, a.dupes.join(' | '));
        const lv = a.headings.map((h) => +h.split(' ')[0]);
        const skips = lv.map((l, i) => (i && l > lv[i - 1] + 1 ? a.headings[i - 1] + ' -> ' + a.headings[i] : null)).filter(Boolean);
        const h1s = lv.filter((l) => l === 1).length;
        check(`screen reader (${where}): one h1 and no heading level skipped`, h1s <= 1 && !skips.length, skips.join(' | ') + ' [' + a.headings.join(' / ') + ']');
      }
      // statuses: no live region inside another, so nothing is said twice; every status line is a live region
      const live = await evJ(`(() => {
        const L = [...document.querySelectorAll('[aria-live], [role=status], [role=alert], [role=log]')];
        const nested = L.filter((e) => L.some((o) => o !== e && o.contains(e))).map((e) => e.id || e.className);
        const notLive = [...document.querySelectorAll('p.status, .status')].filter((e) => !e.closest('[aria-live], [role=status], [role=alert]')).map((e) => e.id || e.className);
        return { nested, notLive };
      })()`);
      check('statuses: no live region inside another (nothing said twice)', !live.nested.length, live.nested.join(', '));
      check('statuses: every status line is a live region', !live.notLive.length, live.notLive.join(', '));
      const dl = await evJ(`[...document.querySelectorAll('dialog')].map((d) => ({ id: d.id, name: (d.getAttribute('aria-labelledby') || '').split(' ').map((i) => (document.getElementById(i) || {}).id ? 'ok' : 'missing').join(), modal: d.getAttribute('aria-modal') }))`);
      check('dialogs: each is named by an element that exists, and says it is modal', dl.every((d) => d.name === 'ok' && d.modal === 'true'), JSON.stringify(dl));
      check('the page has lang and the step row marks the current step', await ev('document.documentElement.lang === "en" && document.querySelectorAll(".steps [aria-current=step]").length === 1'));
    }

    }
    if (want('kbd')) {
    // ================================================================ 5. keyboard only: Tab, Shift+Tab, Enter, Space, arrows, Escape; no clicks, no scripted focus
    for (const sch of ['light', 'dark']) {
      await setView(sch, 1200);
      await load();
      const order = [];
      const rec = (f, where) => { order.push(Object.assign({ where }, f)); return f; };
      const ringOk = (f) => f.outlineStyle !== 'none' && f.outlineWidth >= 2;
      // the first screen, forward: the six steps, then the four controls
      let t = await tabTo(byId('pick-export'), 12);
      t.passed.forEach((f) => rec(f, 'first screen'));
      check(`keyboard ${sch}: Tab reaches Choose my chat file`, t.ok, t.passed.map((f) => f.id).join(' '));
      check(`keyboard ${sch}: the file box shows a ring on its button when it has focus`, ringOk(t.f || {}), t.f && t.f.outline);
      await shot('kbd-01-choose-file-focus');
      // the driver sets the file (a file chooser cannot be driven), as the check's design allows
      await setFiles('#pick-export', [path.join(PRACTICE, 'gpt-4o-practice-chatgpt-export.zip')]);
      await waitFor('window.PresencePage.state.loaded && !document.getElementById("report").hidden', 30000);
      await waitFor('!window.PresencePage.state.hashing', 20000);
      const afterLoad = await focusInfo();
      note(`keyboard ${sch}: focus after the chat file is read`, afterLoad.id + ' ' + afterLoad.name);
      t = await tabTo(byId('to-library'), 15);
      check(`keyboard ${sch}: Tab reaches Go to The Library`, t.ok, t.passed.map((f) => f.id || f.name).join(' | '));
      await key('Enter', { wait: 400 });
      let f = await focusInfo();
      check(`keyboard ${sch}: after Go to The Library (Enter), focus is on something seen on the new screen`, !f.lost && f.shown && f.step === 'step-library', JSON.stringify(f).slice(0, 200));
      await shot('kbd-02-library-focus');
      // choose conversations in the long list: Tab to the first box, Space ticks; Tab, Tab, Space for two more
      t = await tabTo((x) => x.id === 'cv-0', 30);
      check(`keyboard ${sch}: Tab reaches the first conversation's box`, t.ok, t.passed.map((x) => x.id || x.name).join(' | '));
      await key('Space');
      await key('Tab'); f = await focusInfo(); const readName = f.name;
      check(`keyboard ${sch}: after a conversation's box comes its Read button, named with the title`, f.tag === 'button' && /^Read \S/.test(f.name), f.name);
      await key('Tab'); await key('Space');
      await key('Tab'); await key('Tab'); await key('Space');
      check(`keyboard ${sch}: Space ticks conversations in the list`, /3 selected\.$/.test(await ev('document.getElementById("chosen-count").textContent')), await ev('document.getElementById("chosen-count").textContent'));
      await shot('kbd-03-list-ticked');
      // Show more: Tab to it, Enter; where does focus go
      // (the list shows 300 at a time: with 286, Show more is not there to reach)
      t = (await ev('document.getElementById("show-more").hidden')) ? { ok: false, skip: true } : await tabTo(byId('show-more'), 700);
      if (t.skip) note(`keyboard ${sch}: Show more`, 'not shown: all 286 conversations are on screen (300 at a time)');
      else if (t.ok) {
        const n0 = await ev('document.querySelectorAll("#conv-list li").length');
        await key('Enter', { wait: 300 });
        f = await focusInfo();
        check(`keyboard ${sch}: Show more (Enter) shows more and focus stays on something seen in the list`, (await ev('document.querySelectorAll("#conv-list li").length')) > n0 && !f.lost && f.shown, JSON.stringify(f).slice(0, 200));
      } else check(`keyboard ${sch}: Tab reaches Show more`, false, 'not reached in 700 presses');
      // the reader by keyboard: back up to the first Read, Enter
      t = await tabTo((x) => x.name === readName, 300, true);
      check(`keyboard ${sch}: Shift+Tab goes back up the list to the first Read`, t.ok);
      await key('Enter', { wait: 300 });
      f = await focusInfo();
      check(`keyboard ${sch}: Read (Enter) opens the reader with focus on Close`, f.id === 'reader-close' && f.inDialog === 'reader', f.id);
      // focus stays inside the open dialog, forward and back
      const outside = [];
      for (let i = 0; i < 40; i++) { await key('Tab', { wait: 25 }); const g = await focusInfo(); if (!g.lost && g.inDialog !== 'reader') outside.push(g.id || g.name); }
      for (let i = 0; i < 40; i++) { await key('Tab', { shift: true, wait: 25 }); const g = await focusInfo(); if (!g.lost && g.inDialog !== 'reader') outside.push(g.id || g.name); }
      check(`keyboard ${sch}: focus stays inside the open reader (Tab and Shift+Tab)`, !outside.length, outside.join(' | '));
      // leave out a message, by keys: Tab to the first "Leave out of the Library...", Enter opens its menu with focus inside 
      t = await tabTo((x) => /^Leave out of the Library\.\.\. /.test(x.name), 60);
      check(`keyboard ${sch}: Tab reaches Leave out of the Library...`, t.ok);
      const msgNum = t.ok ? t.f.name.replace('Leave out of the Library... ', '') : '';
      await key('Enter');
      f = await focusInfo();
      check(`keyboard ${sch}: Enter opens the menu with focus on its first choice`, /^Leave out /.test(f.name) && f.shown, f.name);
      await key('Enter', { wait: 300 });
      f = await focusInfo();
      check(`keyboard ${sch}: after Leave this message out (Enter), focus is on that message's Put back`, !f.lost && f.inDialog === 'reader' && f.name === 'Put back ' + msgNum, JSON.stringify(f).slice(0, 200));
      if (f.name === 'Put back ' + msgNum) {
        await key('Enter', { wait: 300 });
        f = await focusInfo();
        check(`keyboard ${sch}: after Put back (Enter), focus is back on that message's Leave out of the Library...`, !f.lost && f.name === 'Leave out of the Library... ' + msgNum, JSON.stringify(f).slice(0, 200));
      }
      // leave out part of a message: Shift+arrows in the box
      await ev('0');
      f = await focusInfo();
      if (/^Leave out of the Library\.\.\. /.test(f.name)) {
        await key('Enter');
        await key('Tab'); await key('Tab');
        f = await focusInfo();
        check(`keyboard ${sch}: Tab reaches Leave out part of this message`, /^Leave out part of /.test(f.name), f.name);
        await key('Enter', { wait: 300 });
        f = await focusInfo();
        check(`keyboard ${sch}: the box for the passage has focus`, f.id === 'cut-text', f.id);
        for (let i = 0; i < 12; i++) await key('ArrowRight', { shift: true, wait: 20 });
        const cnt = await ev('document.querySelector(".cut-panel .nt").textContent');
        check(`keyboard ${sch}: Shift+arrows select words and the count follows`, cnt === 'To be left out: 12 characters', cnt);
        const before = await ev('document.getElementById("cut-text").value');
        await typeText('zz'); await key('Enter'); await P('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await P('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
        check(`keyboard ${sch}: the passage box takes no typing, Enter or Backspace (it is read-only)`, (await ev('document.getElementById("cut-text").value')) === before && (await ev('document.getElementById("cut-text").getAttribute("aria-readonly")')) === 'true');
        await ev('0'); await sleep(100);
        if ((await ev('document.querySelector(".cut-panel .nt").textContent')) !== 'To be left out: 12 characters') { await key('Home'); for (let i = 0; i < 12; i++) await key('ArrowRight', { shift: true, wait: 20 }); }
        await key('Tab');
        f = await focusInfo();
        check(`keyboard ${sch}: Tab goes to Leave out the selected passage, now on`, f.name === 'Leave out the selected passage', f.name);
        await key('Enter', { wait: 300 });
        f = await focusInfo();
        check(`keyboard ${sch}: after Leave out the selected passage, focus is in that message, not lost`, !f.lost && f.inDialog === 'reader', JSON.stringify(f).slice(0, 200));
        await shot('kbd-04-reader-after-cut');
      }
      await key('Escape', { wait: 400 });
      f = await focusInfo();
      check(`keyboard ${sch}: Escape closes the reader and focus returns to the Read button that opened it`, !(await ev('document.getElementById("reader").open')) && f.name === readName, JSON.stringify(f).slice(0, 200));
      // save the book: Tab to Save my Library, Enter 
      await ev('0');
      // a long list: the way down is Go to Save my Library, above the list 
      t = await tabTo(byId('jump-save'), 700, true);
      check(`keyboard ${sch}: Shift+Tab reaches Go to Save my Library above the list`, t.ok);
      await key('Enter', { wait: 300 });
      check(`keyboard ${sch}: Go to Save my Library (Enter) puts focus on Save my Library`, (await focusInfo()).id === 'save-book');
      markDownloads();
      await key('Enter');
      const kz = await waitDownload(60000);
      f = await focusInfo();
      check(`keyboard ${sch}: Save my Library (Enter) saves, and focus goes to Your Library is downloading`, !!kz && f.id === 'done', f.id);
      await shot('kbd-05-done-focus');
      t = await tabTo(byId('done-console'), 10);
      check(`keyboard ${sch}: Tab from the done card reaches Keep talking with...: go to The Console`, t.ok, t.passed.map((x) => x.id).join(' '));
      await key('Enter', { wait: 400 });
      f = await focusInfo();
      check(`keyboard ${sch}: after go to The Console (Enter), focus is on something seen on The Console`, !f.lost && f.shown && f.step === 'step-console', JSON.stringify(f).slice(0, 200));
      // the Console by keys: the names, the radios with arrows, the answer
      t = await tabTo(byId('con-being-name'), 20);
      check(`keyboard ${sch}: Tab reaches The AI's name on The Console`, t.ok, t.passed.map((x) => x.id).join(' '));
      await typeText('Sol');
      await key('Tab'); await typeText('Ann');
      await key('Tab');
      check(`keyboard ${sch}: Tab goes to the language for the AI`, await ev('document.activeElement.id === "ai-language"'), await ev('document.activeElement.id'));
      // the Console's own choice comes first: Make a Console here, chosen; then the question
      await key('Tab');
      check(`keyboard ${sch}: Tab goes to the Console's choice, at Make a Console here`, (await ev('document.activeElement.name === "con-mode" && document.activeElement.value === "make" && document.activeElement.checked')), (await focusInfo()).name);
      // where will you talk: the radio group at the one chosen; then Quick fill
      await key('Tab');
      f = await focusInfo();
      check(`keyboard ${sch}: Tab goes into the home choice at the one chosen`, f.type === 'radio' && (await ev('document.activeElement.name === "con-home" && document.activeElement.value === "chatapp"')), f.name);
      // (an arrow here would tick that home in Moving in, which the Moving in part below ticks itself)
      t = await tabTo(byId('pp-tone'), 6);
      check(`keyboard ${sch}: Tab reaches the first question of Quick fill`, t.ok, t.passed.map((x) => x.id || x.name).join(' | '));
      await typeText('Steady and kind.');
      await key('Tab');
      f = await focusInfo();
      check(`keyboard ${sch}: Tab goes to Ask Sol`, f.id === 'pp-tone-ask' && f.name === 'Ask Sol', JSON.stringify(f).slice(0, 200));
      await P('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
      await key('Enter', { wait: 300 });
      check(`keyboard ${sch}: Ask (Enter) copies the question and puts focus in the reply box`, (await ev('document.querySelector("#pp-tone-panel .status").textContent')) === 'Copied the question for Sol. Paste it into a chat with Sol, then paste the reply in the box above.' && (await focusInfo()).id === 'pp-tone-reply');
      await typeText('Steady, kind, a little dry.');
      await key('Tab');
      f = await focusInfo();
      check(`keyboard ${sch}: Tab goes to Use this reply`, f.name === 'Use this reply', f.name);
      await key('Enter', { wait: 300 });
      f = await focusInfo();
      check(`keyboard ${sch}: after Use this reply (Enter), focus is on its field, which holds the reply`, f.id === 'pp-tone' && (await ev('window.PresencePage.state.console.fields.tone.from === "reply" && document.getElementById("pp-tone").value === "Steady, kind, a little dry."')), JSON.stringify(f).slice(0, 200));
      t = await tabTo((x) => x.tag === 'summary' && x.name === 'More', 20);
      check(`keyboard ${sch}: Tab reaches More`, t.ok, t.passed.map((x) => x.id || x.name).join(' | '));
      await key('Enter');
      check(`keyboard ${sch}: Enter opens More`, await ev('document.getElementById("pp-more").open'));
      // the folded part opens with Enter
      t = await tabTo((x) => x.tag === 'summary' && /own words/.test(x.name), 80);
      check(`keyboard ${sch}: Tab reaches the folded part (own words)`, t.ok, t.passed.map((x) => x.id || x.name).join(' | '));
      await key('Enter');
      check(`keyboard ${sch}: Enter opens the folded part`, await ev('document.getElementById("con-words").open'));
      // find a passage by keys
      t = await tabTo(byId('con-find'), 10);
      await key('Enter', { wait: 300 });
      check(`keyboard ${sch}: Find a passage (Enter) puts focus in its search`, (await focusInfo()).id === 'con-find-search');
      await key('Tab');
      f = await focusInfo();
      check(`keyboard ${sch}: Tab goes to the first Read in Find`, /^Read /.test(f.name), f.name);
      await key('Enter', { wait: 300 });
      t = await tabTo((x) => /^Add a passage from /.test(x.name), 30);
      check(`keyboard ${sch}: Tab reaches Add a passage to the Console in the reader`, t.ok);
      await key('Enter', { wait: 300 });
      f = await focusInfo();
      check(`keyboard ${sch}: the box to select from has focus`, f.id === 'con-add-text', f.id);
      // from the end of the message (its start may hold words left out above, which a selection may not cross)
      await key('End', { wait: 30 }); await P('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35, modifiers: 2 }); await P('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35, modifiers: 2 });
      for (let i = 0; i < 25; i++) await key('ArrowLeft', { shift: true, wait: 15 });
      await key('Tab'); f = await focusInfo();
      check(`keyboard ${sch}: Tab goes to Add to the Console, now on`, f.name === 'Add to the Console', f.name);
      const pBefore = await ev('window.PresencePage.state.console.passages.length');
      await key('Enter', { wait: 300 });
      check(`keyboard ${sch}: Enter adds the passage selected with Shift+arrows`, (await ev('window.PresencePage.state.console.passages.length')) === pBefore + 1, await ev('document.getElementById("reader-added").textContent') + ' ' + await ev('document.querySelector(".cut-panel .status") ? document.querySelector(".cut-panel .status").textContent : ""'));
      f = await focusInfo();
      check(`keyboard ${sch}: after Add to the Console, focus is in the reader, not lost`, !f.lost && f.inDialog === 'reader', JSON.stringify(f).slice(0, 200));
      await key('Escape', { wait: 400 });
      f = await focusInfo();
      check(`keyboard ${sch}: Escape closes the reader; focus on Find a passage`, f.id === 'con-find', f.id);
      // the passage's Remove
      t = await tabTo((x) => x.name === 'Remove this passage from the Console', 20);
      if (t.ok) {
        await key('Enter', { wait: 300 });
        f = await focusInfo();
        check(`keyboard ${sch}: after Remove (Enter), focus is on something seen nearby, not lost`, !f.lost && f.shown && f.step === 'step-console', JSON.stringify(f).slice(0, 200));
      } else check(`keyboard ${sch}: Tab reaches the passage's Remove`, false);
      // Make the Console
      t = await tabTo(byId('con-make'), 30);
      check(`keyboard ${sch}: Tab reaches Make the Console`, t.ok);
      await key('Enter', { wait: 400 });
      f = await focusInfo();
      check(`keyboard ${sch}: after Make the Console (Enter), focus is on the made Console`, f.id === 'con-made', f.id);
      await shot('kbd-06-console-made-focus');
      // Edit a part, Save my words; Edit, Put back; Edit, Cancel
      t = await tabTo((x) => x.name === 'Edit', 10);
      check(`keyboard ${sch}: Tab reaches the first Edit`, t.ok);
      const editKey = await ev('document.activeElement.getAttribute("data-key")');
      await key('Enter', { wait: 300 });
      f = await focusInfo();
      check(`keyboard ${sch}: Edit (Enter) puts focus in the box`, f.id === 'con-edit-text', f.id);
      await shot('kbd-07-edit-open');
      await typeText(' Here.');
      await key('Tab'); f = await focusInfo();
      check(`keyboard ${sch}: Tab goes to Save my words`, f.name === 'Save my words', f.name);
      await key('Enter', { wait: 300 });
      f = await focusInfo();
      const backOnEdit = (g) => g.tag === 'button' && g.name === 'Edit' && g.shown;
      check(`keyboard ${sch}: after Save my words, focus is back on that part's Edit`, backOnEdit(f) && (await ev('document.activeElement.getAttribute("data-key")')) === editKey, JSON.stringify(f).slice(0, 200));
      if (backOnEdit(f)) {
        await key('Enter', { wait: 300 });
        await key('Tab'); await key('Tab');
        f = await focusInfo();
        check(`keyboard ${sch}: Tab goes to Put back the page's words`, f.name === 'Put back the page\'s words', f.name);
        await key('Enter', { wait: 300 });
        f = await focusInfo();
        check(`keyboard ${sch}: after Put back the page's words, focus is back on that part's Edit`, backOnEdit(f), JSON.stringify(f).slice(0, 200));
        check(`keyboard ${sch}: the page's words are back`, await ev(`window.PresencePage.state.console.edits[${JSON.stringify(editKey)}] === undefined`));
        await key('Enter', { wait: 300 });
        await key('Tab'); await key('Tab'); await key('Tab');
        f = await focusInfo();
        check(`keyboard ${sch}: Tab goes to Cancel`, f.name === 'Cancel', f.name);
        await key('Enter', { wait: 300 });
        f = await focusInfo();
        check(`keyboard ${sch}: after Cancel, focus is back on that part's Edit`, backOnEdit(f), JSON.stringify(f).slice(0, 200));
      }
      // copy for ChatGPT
      t = await tabTo(byId('con-copy-1500'), 80);
      check(`keyboard ${sch}: Tab reaches Copy for ChatGPT`, t.ok);
      await shot('kbd-08-copy-focus');
      await key('Enter', { wait: 300 });
      const want = await ev('window.PresenceConsole.make(window.PresencePage.state.console, window.PresencePage.conEnv()).made.sizes[2].text');
      check(`keyboard ${sch}: Copy for ChatGPT (Enter) copies the 1,500 and focus stays`, (await ev('navigator.clipboard.readText()')) === want && (await focusInfo()).id === 'con-copy-1500');
      // the copy refused (both ways): focus goes into the text, Escape brings it back
      await P('Browser.resetPermissions');
      await P('Browser.setPermission', { permission: { name: 'clipboard-write' }, setting: 'denied' });
      await ev('window.__execCommand = document.execCommand; document.execCommand = function () { return false; }');
      await key('Enter', { wait: 300 });
      f = await focusInfo();
      check(`keyboard ${sch}: a refused copy opens the text with focus on its Close`, f.id === 'lm-view-close', f.id);
      await key('Escape', { wait: 300 });
      check(`keyboard ${sch}: Escape closes it; focus back on Copy for ChatGPT`, (await focusInfo()).id === 'con-copy-1500');
      // the same with only the clipboard refused (the old copy command still works)
      await ev('document.execCommand = window.__execCommand');
      await key('Enter', { wait: 300 });
      f = await focusInfo();
      check(`keyboard ${sch}: a copy through the old copy command leaves focus on the button`, f.id === 'con-copy-1500', JSON.stringify(f).slice(0, 200));
      await P('Browser.resetPermissions');
      // Moving in: Go to Moving in, tick homes with Space, save
      t = await tabTo(byId('to-moving'), 80);
      check(`keyboard ${sch}: Tab reaches Go to Moving in`, t.ok);
      await key('Enter', { wait: 400 });
      f = await focusInfo();
      check(`keyboard ${sch}: after Go to Moving in (Enter), focus is on something seen on Moving in`, !f.lost && f.shown && f.step === 'step-moving', JSON.stringify(f).slice(0, 200));
      t = await tabTo(byId('mi-home-owui'), 20);
      check(`keyboard ${sch}: Tab reaches the Open WebUI tick`, t.ok, t.passed.map((x) => x.id).join(' '));
      await key('Space');
      t = await tabTo(byId('mi-home-nook'), 3);
      await key('Space');
      check(`keyboard ${sch}: Space ticks homes`, await ev('document.getElementById("mi-home-owui").checked && document.getElementById("mi-home-nook").checked'));
      t = await tabTo((x) => x.tag === 'summary', 12);
      if (t.ok) { await key('Enter'); check(`keyboard ${sch}: Enter opens More about this folder`, await ev('[...document.querySelectorAll(".mi-more")].some((d) => d.open)')); }
      t = await tabTo(byId('save-folder-moving'), 40);
      check(`keyboard ${sch}: Tab reaches Save the folder`, t.ok);
      markDownloads();
      await key('Enter');
      const mz = await waitDownload();
      f = await focusInfo();
      check(`keyboard ${sch}: Save the folder (Enter) saves; focus goes to Your folder is downloading`, !!mz && f.id === 'mi-done', f.id);
      await shot('kbd-09-moving-done');
      t = await tabTo((x) => /^Show the steps for /.test(x.name), 5);
      await key('Space', { wait: 200 });
      check(`keyboard ${sch}: Space on Show the steps shows them`, await ev('document.activeElement.getAttribute("aria-expanded") === "true"'));
      // the order the keyboard took: it follows the screen (top to bottom) within each screen
      const back = [];
      for (let i = 1; i < order.length; i++) { const a = order[i - 1], b = order[i]; if (a.step === b.step && b.rect.y < a.rect.y - 40 && !b.inDialog && !a.inDialog) back.push((a.id || a.name) + ' -> ' + (b.id || b.name)); }
      check(`keyboard ${sch}: on the first screen the order follows the screen`, !back.length, back.join(' | '));
      // focus rings: every control met had a ring of at least 2px
      const noRing = order.filter((x) => !x.lost && !(x.outlineStyle !== 'none' && x.outlineWidth >= 2)).map((x) => x.id || x.name);
      check(`keyboard ${sch}: every control met on the first screen showed a ring`, !noRing.length, noRing.join(' | '));
    }

    // focus rings everywhere: Tab through each screen of the example and check the ring and its contrast with what is behind it
    for (const sch of ['light', 'dark']) {
      await setView(sch, 1200);
      await load();
      await click('#try-example', 'Try an example');
      await waitFor('window.PresencePage.state.example && !document.getElementById("report").hidden');
      const weak = [], hidden = [], seen = new Set();
      for (const [name, btn] of screens) {
        if (btn) await click(btn, name);
        if (name === 'console') { await waitFor('document.getElementById("con-being-name").value === "Juniper"', 15000); if (await ev('document.getElementById("con-made").hidden')) await click('#con-make'); }
        await ev('document.querySelectorAll("details").forEach((d) => { if (d.closest("section:not([hidden])")) d.open = true; }); scrollTo(0, 0); document.activeElement && document.activeElement.blur()');
        for (let i = 0; i < 160; i++) {
          await key('Tab', { wait: 15 });
          const r = await evJ(`(() => {
            const a = document.activeElement; if (!a || a === document.body) return null;
            const ring = (a.type === 'file' && a.labels && a.labels[0]) ? a.labels[0] : a;
            const cs = getComputedStyle(ring);
            const lum = (c) => { const m = c.match(/[\\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
            let bgEl = ring.parentElement, bg = 'rgb(255,255,255)';
            while (bgEl) { const c = getComputedStyle(bgEl).backgroundColor; if (c && !/rgba\\(0, 0, 0, 0\\)|transparent/.test(c)) { bg = c; break; } bgEl = bgEl.parentElement; }
            const l1 = lum(cs.outlineColor), l2 = lum(bg);
            const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
            return { id: a.id || (a.textContent || a.name || '').trim().slice(0, 30), shown: a.checkVisibility(), style: cs.outlineStyle, w: parseFloat(cs.outlineWidth), ratio: Math.round(ratio * 10) / 10, step: (a.closest('section[id^=step-]') || {}).id || 'header' };
          })()`);
          if (!r) continue;
          if (r.step !== 'step-' + name && r.step !== 'header') continue;
          const k = name + ':' + r.id; if (seen.has(k)) continue; seen.add(k);
          if (!r.shown) hidden.push(k);
          if (r.style === 'none' || r.w < 2 || r.ratio < 3) weak.push(k + ' (' + r.style + ' ' + r.w + 'px, contrast ' + r.ratio + ')');
        }
      }
      check(`focus ring ${sch}: every control reached by Tab on every screen has a ring of at least 2px with contrast of at least 3 to 1`, !weak.length, weak.slice(0, 10).join(' | '));
      check(`focus ring ${sch}: Tab never lands on something hidden`, !hidden.length, hidden.join(' | '));
    }

    {
    // the ask dialog: Escape keeps what is open, and nothing waits behind it
    await setView('light', 1200);
    await load();
    // work not in a saved folder: a made Console on a practice export
    await setFiles('#pick-export', [path.join(PRACTICE, 'practice-made-up-openwebui-export.json')]);
    await waitFor('window.PresencePage.state.loaded && !document.getElementById("report").hidden', 20000);
    await click('#to-library'); await click('#select-all'); await click('#go-console');
    await typeInto('#con-being-name', 'Wren'); await typeInto('#con-steward-name', 'Ann');
    await click('#con-make');
    await click('#go-save');
    await tabTo(byId('pick-export'), 30);
    await setFiles('#pick-export', [path.join(PRACTICE, 'gpt-4o-practice-openwebui-export.json')]);
    check('the ask dialog opens when unsaved work would be replaced', await waitFor('document.getElementById("ask-replace").open'));
    let f = await focusInfo();
    check('the ask dialog: focus is inside it', f.inDialog === 'ask-replace', f.id);
    await key('Escape', { wait: 400 });
    f = await focusInfo();
    check('the ask dialog: Escape closes it, keeps the open file, and focus returns to Choose my chat file', !(await ev('document.getElementById("ask-replace").open')) && (await ev('window.PresencePage.state.loadedName')) === 'practice-made-up-openwebui-export.json' && f.id === 'pick-export', JSON.stringify(f).slice(0, 160));
    await setFiles('#pick-export', [path.join(PRACTICE, 'practice-made-up-chatgpt-export.zip')]);
    await waitFor('document.getElementById("ask-replace").open');
    await click('#ask-open', 'Open the new file');
    await sleep(8000); // long enough for the larger file too, had it been opened behind it
    const opened = await ev('window.PresencePage.state.loadedName');
    check('the ask dialog: after an Escape, a later Open the new file opens only the later file', opened === 'practice-made-up-chatgpt-export.zip', opened);

    }
    }
    check('Chromium: no errors in the console during the keyboard and screen reader passes', !consoleErrors.length, consoleErrors.join(' | '));
  } catch (e) {
    check('the run finished without an error in the script', false, e.stack);
  } finally {
    try { ws.close(); } catch (e) { /* closed */ }
    try { process.kill(chrome.pid, 'SIGTERM'); } catch (e) { /* gone */ }
    await sleep(500);
    try { process.kill(chrome.pid, 0); process.kill(chrome.pid, 'SIGKILL'); } catch (e) { /* stopped */ }
    console.log('stopped Chromium, process id ' + chrome.pid);
  }
  const pass = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, notes }, null, 1));
  console.log(`\n${pass} of ${results.length} pass` + (notes.length ? `; ${notes.length} notes (see results.json)` : ''));
  process.exitCode = pass === results.length ? 0 : 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
