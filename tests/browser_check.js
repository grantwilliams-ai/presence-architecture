'use strict';
/* Opens dist/presence-kit-page.html in a headless Firefox with its own fresh profile, drives it over
 * WebDriver BiDi (localhost only), and checks the page end to end. Never touches any other Firefox:
 * it starts its own process with --no-remote and stops only that process, by its id.
 *
 * Usage: node tests/browser_check.js [light|dark]
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCHEME0 = process.argv[2] === 'dark' ? 'dark' : 'light';
const OUT = path.join(ROOT, 'test-output', 'browser-' + SCHEME0);
const SCHEME = process.argv[2] === 'dark' ? 'dark' : 'light';
const PORT = SCHEME === 'dark' ? 9474 : 9473;
const PAGE = 'file://' + path.join(ROOT, 'dist', 'presence-kit-page.html');
const PRACTICE = path.join(ROOT, 'practice');
const WALK = require('../src/walk.js');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' :: ' + String(detail).slice(0, 300) : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  const profile = path.join(OUT, 'profile-' + SCHEME);
  const downloads = path.join(OUT, 'downloads-' + SCHEME);
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(downloads, { recursive: true });
  const prefs = {
    'browser.download.dir': downloads, 'browser.download.folderList': 2, 'browser.download.useDownloadDir': true,
    'browser.download.always_ask_before_handling_new_types': false, 'browser.download.start_downloads_in_tmp_dir': false,
    'browser.shell.checkDefaultBrowser': false, 'toolkit.telemetry.enabled': false, 'datareporting.policy.dataSubmissionEnabled': false,
    'app.update.enabled': false, 'app.normandy.enabled': false, 'network.captive-portal-service.enabled': false,
    'network.connectivity-service.enabled': false, 'browser.safebrowsing.malware.enabled': false,
    'browser.safebrowsing.phishing.enabled': false, 'extensions.update.enabled': false, 'browser.newtabpage.enabled': false,
    'browser.startup.homepage': 'about:blank', 'browser.startup.page': 0,
    'layout.css.prefers-color-scheme.content-override': SCHEME === 'dark' ? 0 : 1,
    'remote.prefs.recommended': true
  };
  fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n') + '\n');

  const ff = spawn('firefox', ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', String(PORT), 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  console.log('started Firefox, process id ' + ff.pid);
  let log = '';
  ff.stdout.on('data', (d) => { log += d; });
  ff.stderr.on('data', (d) => { log += d; });

  let ws;
  for (let i = 0; i < 60 && !ws; i++) {
    await sleep(500);
    if (/WebDriver BiDi listening/.test(log)) {
      ws = new WebSocket(`ws://127.0.0.1:${PORT}/session`);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    }
  }
  if (!ws) throw new Error('Firefox did not open its BiDi port:\n' + log);

  let nextId = 1;
  const pending = new Map();
  const events = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.type === 'error' ? p.rej(new Error(d.error + ': ' + d.message)) : p.res(d.result); }
    else if (d.type === 'event') events.push(d);
  };
  const send = (method, params) => new Promise((res, rej) => { const id = nextId++; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params: params || {} })); });

  try {
    await send('session.new', { capabilities: {} });
    await send('session.subscribe', { events: ['network.beforeRequestSent', 'log.entryAdded', 'browsingContext.contextCreated'] });
    const tree = await send('browsingContext.getTree', {});
    const ctx = tree.contexts[0].context;
    await send('browsingContext.setViewport', { context: ctx, viewport: { width: 1200, height: 900 } });
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });

    const ev = async (expr) => {
      const r = await send('script.evaluate', { expression: expr, target: { context: ctx }, awaitPromise: true, resultOwnership: 'none' });
      if (r.type === 'exception') throw new Error('page exception: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
      return r.result.value;
    };
    const node = async (sel) => {
      const r = await send('script.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)})`, target: { context: ctx }, awaitPromise: false, resultOwnership: 'root' });
      return r.result.sharedId;
    };
    const waitFor = async (expr, ms) => {
      const end = Date.now() + (ms || 20000);
      while (Date.now() < end) { if (await ev(expr)) return true; await sleep(150); }
      return false;
    };
    const waitDownload = async (before) => {
      for (let i = 0; i < 80; i++) {
        await sleep(250);
        const now = fs.readdirSync(downloads);
        const fresh = now.filter((n) => n.endsWith('.zip') && !before.has(n));
        if (fresh.length && !now.some((n) => n.endsWith('.part'))) { await sleep(300); return path.join(downloads, fresh[0]); }
      }
      return null;
    };
    const seenTexts = [], dataTexts = new Set();
    const collect = async (where) => {
      const r = JSON.parse(await ev(`(() => {
        const out = [];
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          const p = n.parentElement;
          if (!p || p.closest('script,style,[hidden],#language,#ai-language') || p.closest('dialog:not([open])')) continue;
          const t = n.textContent.replace(/\\s+/g, ' ').trim();
          if (t) out.push(t);
        }
        document.querySelectorAll('[aria-label],[placeholder]').forEach((e) => {
          if (e.closest('[hidden]') || e.closest('dialog:not([open])')) return;
          ['aria-label', 'placeholder'].forEach((a) => { const v = e.getAttribute(a); if (v) out.push(v); });
        });
        const data = [];
        const L = window.PresencePage.state.loaded;
        if (L) {
          L.conversations.forEach((c) => {
            data.push(c.title, c.id); if (c.group && c.group.name) data.push(c.group.name); if (c.app) data.push(c.app); c.models.forEach((m) => data.push(m));
            Object.values(c.nodes).forEach((nd) => { if (nd.msg) nd.msg.parts.forEach((p) => { if (p.text) data.push(p.text); if (p.kind) data.push(p.kind); }); });
          });
          L.given.forEach((g) => data.push(g.name)); L.zipOthers.forEach((z) => data.push(z.name)); (L.readFiles || []).forEach((x) => data.push(x));
          (L.missingNumbered || []).forEach((x) => data.push(x));
        }
        const gf = window.PresencePage.state.further; // the replies and documents pasted in Going further
        if (gf) Object.values(gf.docs).forEach((d) => { d.replies.forEach((r) => { if (r) data.push(...r.split('\\n')); }); data.push(...d.text.split('\\n')); document.querySelectorAll('#gf-docs textarea').forEach((t) => data.push(...t.value.split('\\n'))); });
        const con = window.PresencePage.state.console;
        if (con) { Object.values(con.fields || {}).forEach((f) => data.push(...f.text.split('\\n'))); Object.values(con.edits).forEach((e) => data.push(...e.split('\\n'))); if (con.own) data.push(...con.own.text.split('\\n')); (con.docs || []).forEach((d) => data.push(d.name)); }
        data.push(...document.getElementById('paste-text').value.split('\\n').filter((x) => x.trim())); // the chat pasted by hand
        data.push(...document.getElementById('ta-ci').value.split('\\n'));
        document.querySelectorAll('#con-form textarea').forEach((t) => data.push(...t.value.split('\\n')));
        data.push(document.getElementById('being-name').value, document.getElementById('steward-name').value, window.PresencePage.state.loadedName || '');
        // the template's headings hold the steward's name in capitals
        data.push(document.getElementById('being-name').value.toUpperCase(), document.getElementById('steward-name').value.toUpperCase());
        return JSON.stringify({ out, data });
      })()`));
      const data = [...new Set(r.data.filter(Boolean).map((d) => d.replace(/\s+/g, ' ').trim()))].filter((d) => d.length >= 2).sort((a, b) => b.length - a.length);
      r.out.forEach((t) => seenTexts.push({ where, t, data }));
    };
    const wordList = Object.values(JSON.parse(execFileSync('python3', [path.join(ROOT, 'tools/list_words.py'), '--json'], { encoding: 'utf8' })))
      .flat().map((w) => w.trim()).filter((w) => w.length >= 2).sort((a, b) => b.length - a.length);
    const coverage = () => {
      const missing = [];
      const exact = new Set(wordList);
      for (const { where, t, data } of seenTexts) {
        if (exact.has(t) || data.some((d) => d.includes(t))) continue;
        // tried two ways: file names out first (as before), and the word list out first, so a listed line
        // that names a file in a folder ("For Open WebUI/conversations-for-open-webui.json: ") is still found whole
        const strip = (filesFirst) => {
          // a third way, 'data': the data out first, then file names, so a file name with spaces in it
          // ("The story of me.md") is found whole
          let rest = filesFirst === true ? t.replace(/[\w.()-]+\.(zip|json|md|txt|html)\b/g, ' ') : t;
          for (const d of data) if (rest.includes(d)) rest = rest.split(d).join(' ');
          if (filesFirst === 'data') rest = rest.replace(/[\w.()-]+\.(zip|json|md|txt|html)\b/g, ' ');
          for (const w of wordList) if (rest.includes(w)) rest = rest.split(w).join(' ');
          // the words that join a list, and months in words, are the page's dictionary's and the browser's own (src/words.js)
          rest = rest.replace(/\bLife Map\.md\b|\b(and|January|February|March|April|May|June|July|August|September|October|November|December)\b/g, ' ');
          // a file name whose stem was data (Juniper.zip) leaves its bare extension, taken out too
          return rest.replace(/[\w.()-]*\.(zip|json|md|txt|html)\b/g, ' ').replace(/UTC[+-]\d\d:\d\d/g, ' ').replace(/\b[MCV]\d{3,4}\b/g, ' ').replace(/[^A-Za-z]+/g, ' ').trim();
        };
        let rest = strip(true);
        if (/[A-Za-z]{2,}/.test(rest)) { const other = strip(false); if (!/[A-Za-z]{2,}/.test(other)) rest = other; }
        if (/[A-Za-z]{2,}/.test(rest)) { const other = strip('data'); if (!/[A-Za-z]{2,}/.test(other)) rest = other; }
        // what is left must be no word at all
        if (/[A-Za-z]{2,}/.test(rest)) missing.push(where + ': ' + t + ' => ' + rest);
      }
      return [...new Set(missing)];
    };
    const shot = async (name, c, origin) => {
      const r = await send('browsingContext.captureScreenshot', { context: c || ctx, origin: origin || 'document' });
      fs.writeFileSync(path.join(OUT, `${SCHEME}-${name}.png`), Buffer.from(r.data, 'base64'));
    };
    const tab = async () => { await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE004' }, { type: 'keyUp', value: '\uE004' }] }] }); };
    const focusId = async () => ev('document.activeElement && document.activeElement.id');
    /* Keys act on a page only while its window has focus. Headless Firefox over BiDi starts with the window
       unfocused (document.hasFocus() is false, and neither a script's focus(), window.focus() nor browsingContext.activate
       changes that), so Enter on a focused button is never turned into a click. Tabbing past the page's last control
       sends focus out of the page and back in, which gives the window focus, as a person's click into the window does.
       The check does this on purpose before its keyboard steps (before, it happened by chance in the first Tab walk,
       until the About link became the page's last control) and says when it did not work. */
    const focusPage = async () => {
      // (a page that has focus keeps it: one more Tab past its end would hand focus to the browser)
      for (let i = 0; i < 3 && !(await ev('document.hasFocus()')); i++) {
        await ev('(() => { const l = [...document.querySelectorAll("a[href], button, input, select, textarea, summary, [tabindex]")].filter((e) => e.offsetParent && e.tabIndex >= 0 && !e.disabled); l[l.length - 1].focus(); })()');
        await tab();
      }
      const has = await ev('document.hasFocus()');
      if (!has) console.log('NOTE the page did not get the window\'s focus; the keyboard steps below may fail for that reason');
      return has;
    };
    // Tab until the element with this id has focus (at most n presses); returns the ids passed on the way
    const tabTo = async (id, n) => { const passed = []; for (let i = 0; i < (n || 40); i++) { await tab(); const f = await focusId(); passed.push(f); if (f === id) return passed; } return null; };
    const newTab = async (before) => { await sleep(1500); const t = await send('browsingContext.getTree', {}); return t.contexts.find((c) => c.context !== ctx && !before.includes(c.context)); };
    const setFiles = async (sel, files) => send('input.setFiles', { context: ctx, element: { sharedId: await node(sel) }, files });

    check('page loads and the script runs under its CSP', await ev('typeof window.PresencePage === "object" && typeof window.PresenceCore === "object"'));
    check('page has the CSP meta tag', await ev(`document.querySelector('meta[http-equiv="Content-Security-Policy"]').content.includes("connect-src 'none'")`));
    check('body font size is 17px', await ev('getComputedStyle(document.body).fontSize') === '17px', await ev('getComputedStyle(document.body).fontSize'));
    const cspBlocked = await ev(`new Promise((res) => {
      let violated = false;
      document.addEventListener('securitypolicyviolation', (e) => { violated = e.violatedDirective; }, { once: true });
      fetch('http://127.0.0.1:9/never').then(() => res('fetch went through'), () => setTimeout(() => res(violated ? 'blocked by ' + violated : 'failed without a CSP report'), 200));
    })`);
    check('a fetch is blocked by the CSP', /^blocked by connect-src/.test(cspBlocked), cspBlocked);
    await shot('01-save-empty');

    // ---------------------------------------------------------------- the look
    // dark unless the system asks for light; the Light switch, kept after a reload; contrast in both looks; the step path
    const LOOK = `(() => {
      const rgb = (c) => { c = c.trim(); if (c[0] === '#') { const h = c.slice(1); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); } return c.match(/[\\d.]+/g).slice(0, 3).map(Number); };
      const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; const m = rgb(c); return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100; };
      const bgOf = (e) => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c && !/rgba\\(0, 0, 0, 0\\)|transparent/.test(c) && !/rgba\\(.*, 0\\.\\d+\\)$/.test(c)) return c; } return getComputedStyle(document.body).backgroundColor; };
      const q = (s) => document.querySelector(s), cs = (e) => getComputedStyle(e), v = (n) => cs(document.documentElement).getPropertyValue(n);
      const card = q('#step-save .card');
      return {
        theme: document.documentElement.getAttribute('data-theme'), label: q('#theme-switch').textContent, bg: cs(document.body).backgroundColor,
        text: { 'body text': ratio(cs(document.body).color, cs(document.body).backgroundColor), 'card text': ratio(cs(q('.lede')).color, bgOf(card)),
          'muted text on a card': ratio(cs(q('.intro .lede')).color, bgOf(card)), 'muted text in the header': ratio(cs(q('.about-line')).color, bgOf(q('.about-line'))),
          'gold link on a card': ratio(v('--gold'), bgOf(card)), 'gold button text': ratio(cs(q('label[for=pick-export]')).color, cs(q('label[for=pick-export]')).backgroundColor),
          'outlined button text': ratio(cs(q('#try-example')).color, bgOf(q('#try-example'))), 'the switch text': ratio(cs(q('#theme-switch')).color, bgOf(q('#theme-switch'))),
          'step number still to come': ratio(cs(q('#go-library .num')).color, bgOf(q('#go-library'))), 'current step number': ratio(cs(q('#go-save .num')).color, cs(q('#go-save .num')).backgroundColor) },
        edges: { 'outlined button edge': ratio(cs(q('#try-example')).borderTopColor, bgOf(q('#try-example'))), 'switch edge': ratio(cs(q('#theme-switch')).borderTopColor, bgOf(q('#theme-switch'))),
          'gold button on a card': ratio(cs(q('label[for=pick-export]')).backgroundColor, bgOf(card)), 'focus ring on a card': ratio(v('--focus'), bgOf(card)), 'focus ring in the header': ratio(v('--focus'), bgOf(q('.about-line'))),
          'text box edge': ratio(v('--ctl-line'), v('--bg')) }
      };
    })()`;
    const looks = [];
    const l0 = JSON.parse(await ev('JSON.stringify(' + LOOK + ')'));
    looks.push(l0);
    check('before any choice, the page is dark, with the system set to ' + SCHEME, l0.theme === 'dark' && l0.bg === 'rgb(12, 20, 21)' && l0.label === 'Light', JSON.stringify([l0.theme, l0.bg, l0.label]));
    await ev('document.getElementById("theme-switch").click()');
    const l1 = JSON.parse(await ev('JSON.stringify(' + LOOK + ')'));
    looks.push(l1);
    const other = 'light';
    check('the switch changes the look and its own word, and the choice is kept in storage', l1.theme === other && l1.label === (other === 'dark' ? 'Light' : 'Dark') && l1.bg !== l0.bg && await ev('localStorage.getItem("presence-kit-theme")') === other &&
      await ev('document.getElementById("theme-switch").getAttribute("aria-label")') === 'Switch to the ' + (other === 'dark' ? 'light' : 'dark') + ' look', JSON.stringify([l1.theme, l1.label, l1.bg]));
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    const l2 = JSON.parse(await ev('JSON.stringify(' + LOOK + ')'));
    check('after a reload, the chosen look is kept', l2.theme === other && l2.bg === l1.bg && l2.label === l1.label, JSON.stringify([l2.theme, l2.bg, l2.label]));
    for (const l of looks) {
      const weakText = Object.entries(l.text).filter(([, r]) => !(r >= 4.5)), weakEdge = Object.entries(l.edges).filter(([, r]) => !(r >= 3));
      check('contrast, ' + (l.theme || SCHEME) + ' look: every text at least 4.5 to 1, button edges, the gold button and focus rings at least 3 to 1', !weakText.length && !weakEdge.length, JSON.stringify(weakText.concat(weakEdge)) + ' ' + JSON.stringify(l.text));
    }
    await ev('localStorage.removeItem("presence-kit-theme")');
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    check('with the choice taken away, the page is dark again', await ev('document.documentElement.getAttribute("data-theme") === "dark" && document.getElementById("theme-switch").textContent') === 'Light');
    // Start over: with work in no saved folder it asks; Keep what I have changes nothing; Start over gives an empty page
    {
      const BAR = `JSON.stringify({ bar: !!document.getElementById('open-bar').offsetParent, text: document.getElementById('open-text').textContent, ask: document.getElementById('ask-replace').open, loaded: !!window.PresencePage.state.loaded, report: !!document.getElementById('report').offsetParent,
        fields: ['being-name', 'steward-name', 'ta-ci', 'ta-mem'].map((i) => document.getElementById(i).value).join(''), ticks: document.querySelectorAll('.checklist input:checked, #include-hidden:checked').length, size: document.querySelector('input[name=vsize]:checked').value, step: document.querySelector('.step[aria-current=step]').id })`;
      const until = async (expr) => { for (let i = 0; i < 100; i++) { if (await ev(expr).catch(() => false)) return true; await sleep(100); } return false; };
      const s0 = JSON.parse(await ev(BAR));
      await setFiles('#pick-export', [path.join(ROOT, 'practice', 'practice-made-up-claude-export.zip')]);
      await until('!!(window.PresencePage && window.PresencePage.state.loaded)');
      await ev(`(() => { const set = (i, v) => { const e = document.getElementById(i); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; set('being-name', 'Wren'); set('steward-name', 'Sam'); set('ta-ci', 'made up'); document.getElementById('include-hidden').checked = true; document.querySelector('input[name=vsize][value="10000"]').checked = true; document.getElementById('go-moving').click(); })()`);
      await sleep(300);
      const s1 = JSON.parse(await ev(BAR));
      await shot('open-bar', ctx, 'viewport');
      await ev('document.getElementById("start-over").click()');
      const s2 = JSON.parse(await ev(BAR));
      await shot('start-over-asks', ctx, 'viewport');
      await ev('document.getElementById("ask-keep").click()');
      const s3 = JSON.parse(await ev(BAR));
      await ev('document.getElementById("start-over").click()');
      await ev('setTimeout(() => document.getElementById("ask-open").click(), 50)');
      const fresh = await until('!!(window.PresencePage && !window.PresencePage.state.loaded)');
      const s4 = JSON.parse(await ev(BAR));
      check('Start over: the bar is on every step once a file is open, and away before', !s0.bar && s1.bar && s1.text === 'Open now: practice-made-up-claude-export.zip' && s1.step === 'go-moving', JSON.stringify([s0, s1]));
      check('Start over: it asks when work is in no saved folder, and Keep what I have changes nothing', s2.ask && !s3.ask && s3.loaded && s3.fields === 'WrenSammade up', JSON.stringify([s2, s3]));
      check('Start over: then the page is empty, on Your chats, with no field left filled in', fresh && !s4.bar && !s4.report && s4.fields === '' && s4.ticks === 0 && s4.size === '30000' && s4.step === 'go-save', JSON.stringify(s4));
    }
    // the rest of the run is in the look it was asked for
    if (SCHEME === 'light') { await ev('localStorage.setItem("presence-kit-theme", "light")'); await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' }); }
    // the numbered path is Save, The Library, The Console, Moving in; Going further has no number (below)
    const PATH = `JSON.stringify(['save', 'library', 'console', 'moving'].map((k) => { const b = document.getElementById('go-' + k), n = b.querySelector('.num'), t = b.querySelector('.tick');
      return { k, state: b.getAttribute('data-state'), current: b.getAttribute('aria-current') === 'step', ring: getComputedStyle(n).borderTopStyle, tick: getComputedStyle(t).display !== 'none', numShown: getComputedStyle(n.querySelector('.n')).width !== '1px', fill: getComputedStyle(n).backgroundColor, weight: getComputedStyle(b).fontWeight }; }))`;
    const p0 = JSON.parse(await ev(PATH));
    check('the step path at the start: Save current (filled circle, bold), the rest still to come (dashed ring, number, no tick)',
      p0[0].state === 'current' && p0[0].current && p0[0].ring === 'solid' && +p0[0].weight >= 600 && p0.slice(1).every((x) => x.state === 'todo' && x.ring === 'dashed' && !x.tick && x.numShown && !x.current), JSON.stringify(p0));
    const gfStep = JSON.parse(await ev(`JSON.stringify((() => { const b = document.getElementById('go-further'); return { state: b.getAttribute('data-state'), num: !!b.querySelector('.num'), tick: getComputedStyle(b.querySelector('.opt-tick')).display, prev: b.previousElementSibling && b.previousElementSibling.id }; })())`));
    check('Going further: no number, after Moving in, still to come, its tick hidden', gfStep.state === 'todo' && !gfStep.num && gfStep.tick === 'none' && gfStep.prev === 'go-moving', JSON.stringify(gfStep));
    const first = JSON.parse(await ev(`JSON.stringify({ fields: [...document.querySelectorAll('#step-save textarea, #step-save input:not([type=file]), #step-save select')].filter((e) => !e.closest('[hidden]')).length, controls: [...document.querySelectorAll('#step-save button, #step-save label.button')].filter((e) => e.offsetParent).map((e) => e.textContent.trim()), other: !!document.querySelector('#step-save #ck-ci') })`));
    check('the first screen: the heading lines, the five controls and nothing to fill in', first.fields === 0 && !first.other && JSON.stringify(first.controls) === JSON.stringify(['Choose my chat file', 'Try an example', 'Paste a chat', 'How to get my chat file', 'Open a ZIP this page saved']), JSON.stringify(first));
    // three groups in place of the extras label
    const extras = await ev('[...document.querySelectorAll(".steps .step-group")].map((g) => (g.querySelector(".group-label") ? g.querySelector(".group-label").textContent + " " : "") + [...g.querySelectorAll(".step")].map((b) => b.id).join(" ")).join(" | ")');
    check('the step row in three groups', extras === 'The Library: go-save go-library | To keep talking with your AI: go-console go-moving go-further | go-other', extras);

    // the first screen: five controls, reached by keyboard in order
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE004' }, { type: 'keyUp', value: '\uE004' }] }] });
    const tabs = [];
    for (let i = 0; i < 13; i++) {
      tabs.push(await ev('(() => { const a = document.activeElement; return a.id + ":" + (a.id === "language" ? a.getAttribute("aria-label") : a.labels && a.labels[0] ? a.labels[0].textContent.trim() : a.textContent.trim()); })()'));
      await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE004' }, { type: 'keyUp', value: '\uE004' }] }] });
    }
    // the Light switch comes first, in the header's top line
    const wantTabs = ['language:Language', 'theme-switch:' + (SCHEME === 'dark' ? 'Light' : 'Dark'), 'go-save:1 Your chats', 'go-library:2 The Library', 'go-console:3 The Console', 'go-moving:4 Moving in', 'go-further:Going further (optional)', 'go-other:Other things to save', 'pick-export:Choose my chat file', 'try-example:Try an example', 'paste-chat:Paste a chat', 'open-guide:How to get my chat file', 'pick-saved:Open a ZIP this page saved'];
    check('the first screen: five controls, reached by keyboard in order', JSON.stringify(tabs) === JSON.stringify(wantTabs), tabs.join(' | '));
    await collect('first screen');

    // ---------------------------------------------------------------- the step path on a small screen
    // at 390 x 800: one line, "Step N of 5: name" with All steps, which opens the full list; the gold first action is in
    // view without scrolling; Enter opens, Escape folds and gives focus back; a step chosen from the list folds it
    const PHONE = `JSON.stringify((() => { const q = (s) => document.querySelector(s), r = (s) => q(s).getBoundingClientRect(), d = (s) => getComputedStyle(q(s)).display;
      return { line: d('#steps-now'), lineH: Math.round(r('#steps-now').height), cut: q('#steps-now-text').scrollWidth > q('#steps-now-text').clientWidth, text: q('#steps-now').textContent.replace(/\\s+/g, ' ').trim(), expanded: q('#steps-now').getAttribute('aria-expanded'), controls: q('#steps-now').getAttribute('aria-controls'),
        list: d('#steps-list'), shown: [...document.querySelectorAll('#steps-list .step')].filter((b) => b.getBoundingClientRect().height > 0).length, about: d('.about-line'),
        first: Math.round(r('label[for=pick-export]').bottom), firstTop: Math.round(r('label[for=pick-export]').top), h: window.innerHeight, wide: document.documentElement.scrollWidth <= window.innerWidth, focus: document.activeElement.id }; })())`;
    await send('browsingContext.setViewport', { context: ctx, viewport: { width: 390, height: 800 } });
    await sleep(300);
    await ev('window.scrollTo(0, 0)');
    const ph0 = JSON.parse(await ev(PHONE));
    check('at 390 x 800 the step path is one line, "Step 1 of 4: Your chats" with All steps, shut, naming the list it opens', ph0.line === 'flex' && ph0.lineH < 60 && ph0.text === 'Step 1 of 4: Your chats All steps' && ph0.cut === false && ph0.expanded === 'false' && ph0.controls === 'steps-list' && ph0.list === 'none' && ph0.shown === 0, JSON.stringify(ph0));
    check('at 390 x 800 "Choose my chat file" is in view without scrolling; nothing is wider than the window', ph0.firstTop >= 0 && ph0.first <= ph0.h && ph0.wide, JSON.stringify(ph0));
    const phName = await ev('(() => { const b = document.getElementById("steps-now"); return [...b.childNodes].filter((n) => !(n.nodeType === 1 && n.getAttribute("aria-hidden") === "true")).map((n) => n.textContent).join("").replace(/\\s+/g, " ").trim(); })()');
    check('the line\'s name for screen readers: "Step 1 of 4: Your chats All steps"', phName === 'Step 1 of 4: Your chats All steps', phName);
    await shot('r22-phone-opening-closed', ctx, 'viewport');
    await focusPage();
    await ev('document.getElementById("theme-switch").focus()');
    await tab();
    const phFocus = await focusId();
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE007' }, { type: 'keyUp', value: '\uE007' }] }] });
    await sleep(200);
    const ph1 = JSON.parse(await ev(PHONE));
    check('Tab from the switch reaches the line; Enter opens the list: all six steps, the state said', phFocus === 'steps-now' && ph1.expanded === 'true' && ph1.list === 'flex' && ph1.shown === 6 && ph1.focus === 'steps-now', phFocus + ' ' + JSON.stringify(ph1));
    await shot('r22-phone-opening-open', ctx, 'viewport');
    await tab();
    const phNext = await focusId();
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE00C' }, { type: 'keyUp', value: '\uE00C' }] }] });
    await sleep(200);
    const ph2 = JSON.parse(await ev(PHONE));
    check('the next Tab goes into the list; Escape folds it and focus goes back to the line', phNext === 'go-save' && ph2.expanded === 'false' && ph2.list === 'none' && ph2.focus === 'steps-now', phNext + ' ' + JSON.stringify(ph2));
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE007' }, { type: 'keyUp', value: '\uE007' }] }] });
    await sleep(150);
    await tabTo('go-console', 8);
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE007' }, { type: 'keyUp', value: '\uE007' }] }] });
    await sleep(300);
    const ph3 = JSON.parse(await ev(PHONE.replace("label[for=pick-export]", "#h-console").replace("label[for=pick-export]", "#h-console")));
    check('a step chosen from the list: its screen shows, the list folds, the line names it, focus is on the line', await ev('!document.getElementById("step-console").hidden') && ph3.text === 'Step 3 of 4: The Console All steps' && ph3.lineH < 60 && ph3.expanded === 'false' && ph3.list === 'none' && ph3.focus === 'steps-now', JSON.stringify(ph3));
    await shot('r22-phone-console-closed', ctx, 'viewport');
    await ev('document.getElementById("steps-now").click()');
    await sleep(200);
    await shot('r22-phone-console-open', ctx, 'viewport');
    await ev('document.getElementById("steps-now").click()');
    await ev('document.getElementById("go-further").click()');
    await sleep(200);
    const ph4 = JSON.parse(await ev(PHONE.replace(/label\[for=pick-export\]/g, '#go-other')));
    await ev('document.getElementById("go-other").click()');
    await sleep(200);
    check('Other things to save and Going further: the line holds the name alone, with no number, whole on one line', JSON.parse(await ev(PHONE.replace(/label\[for=pick-export\]/g, '#go-other'))).text === 'Other things to save All steps' && ph4.text === 'Going further (optional) All steps' && !ph4.cut && ph4.lineH < 60, JSON.stringify(ph4));
    await send('browsingContext.setViewport', { context: ctx, viewport: { width: 1280, height: 900 } });
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await sleep(300);
    const wide22 = JSON.parse(await ev('JSON.stringify({ line: getComputedStyle(document.getElementById("steps-now")).display, shown: [...document.querySelectorAll("#steps-list .step")].filter((b) => b.getBoundingClientRect().height > 0).length, about: getComputedStyle(document.querySelector(".about-line")).display })'));
    check('at 1280 the path is as before: no one-line form, all six steps and the description shown', wide22.line === 'none' && wide22.shown === 6 && wide22.about !== 'none', JSON.stringify(wide22));
    await shot('r22-wide-opening', ctx, 'viewport');
    // at 1280 x 900 "Choose my chat file" and "Try an example" are in view without scrolling
    const r23w = JSON.parse(await ev('JSON.stringify((() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { header: Math.round(r("header.top").height), choose: [Math.round(r("label[for=pick-export]").top), Math.round(r("label[for=pick-export]").bottom)], example: [Math.round(r("#try-example").top), Math.round(r("#try-example").bottom)], h: window.innerHeight, y: window.scrollY }; })())'));
    check('at 1280 x 900 "Choose my chat file" and "Try an example" are in view without scrolling', r23w.y === 0 && r23w.choose[0] >= 0 && r23w.choose[1] <= r23w.h && r23w.example[0] >= 0 && r23w.example[1] <= r23w.h, JSON.stringify(r23w));
    // at 320 and 390 wide: nothing wider than the window on the first screen, with the step list open, or
    // with the guide open
    const OVER = `JSON.stringify((() => { const W = document.documentElement.clientWidth; const out = [...document.querySelectorAll('body *')].filter((e) => { if (!e.checkVisibility() || e.classList.contains('visually-hidden')) return false; const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > W + 0.5 || b.left < -0.5); }).map((e) => (e.id || e.tagName.toLowerCase() + '.' + e.className) + ' ' + Math.round(e.getBoundingClientRect().left) + '-' + Math.round(e.getBoundingClientRect().right));
      return { scroll: document.documentElement.scrollWidth, W, out: out.slice(0, 6) }; })())`;
    for (const [w, h] of [[320, 640], [390, 800]]) {
      await send('browsingContext.setViewport', { context: ctx, viewport: { width: w, height: h } });
      await sleep(300);
      const o0 = JSON.parse(await ev(OVER));
      await ev('document.getElementById("steps-now").click()');
      await sleep(150);
      const o1 = JSON.parse(await ev(OVER));
      await ev('document.getElementById("steps-now").click()');
      await ev('document.getElementById("open-guide").click()');
      await sleep(250);
      const o2 = JSON.parse(await ev(OVER));
      await shot('r23-' + w + '-guide', ctx, 'viewport');
      await ev('document.getElementById("guide-close").click()');
      await ev('window.scrollTo(0, 0)');
      if (w === 320) await shot('r23-320-opening', ctx, 'viewport');
      check('at ' + w + ' wide nothing runs past the window: the first screen, the step list open, the guide open', [o0, o1, o2].every((o) => o.scroll <= o.W && !o.out.length), JSON.stringify([o0, o1, o2]));
    }
    // an address ending "#example" starts the made-up example, as Try an example does; nothing is fetched
    await send('browsingContext.setViewport', { context: ctx, viewport: { width: 1200, height: 900 } });
    const reqsBefore = events.filter((e) => e.method === 'network.beforeRequestSent').length;
    await send('browsingContext.navigate', { context: ctx, url: 'about:blank', wait: 'complete' });
    await send('browsingContext.navigate', { context: ctx, url: PAGE + '#example', wait: 'complete' });
    const exStarted = await waitFor('!document.getElementById("example-bar").hidden && !document.getElementById("report").hidden && !!window.PresencePage.state.example && !!window.PresencePage.state.loaded');
    await sleep(300);
    const ex23 = JSON.parse(await ev('JSON.stringify({ bar: document.getElementById("example-text").textContent, file: window.PresencePage.state.loadedName, n: window.PresencePage.state.loaded.conversations.length, y: window.scrollY, headerTop: Math.round(document.querySelector("header.top").getBoundingClientRect().top) })'));
    check('opened at "#example", the page stays at its top', ex23.y === 0 && ex23.headerTop === 0, JSON.stringify(ex23));
    const reqs23 = events.filter((e) => e.method === 'network.beforeRequestSent').slice(reqsBefore).map((e) => e.params.request.url).filter((u) => !/^(file|blob|data|about):/.test(u));
    check('the page opened at "#example" starts the made-up example, with its banner and its report, and fetches nothing', exStarted && ex23.n > 0 && ex23.bar.length > 0 && !reqs23.length, JSON.stringify(ex23) + ' ' + reqs23.join(', '));
    await ev('document.getElementById("example-close").click()');
    await send('browsingContext.navigate', { context: ctx, url: 'about:blank', wait: 'complete' });
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await sleep(300);

    // an unreadable file
    const bad = path.join(OUT, 'bad.json');
    fs.writeFileSync(bad, '{"not": "an export"');
    await setFiles('#pick-export', [bad]);
    await waitFor('!document.getElementById("alert").hidden');
    const alertText = await ev('document.getElementById("alert-text").textContent');
    check('an unknown file gives the plain message, by name', alertText === 'bad.json could not be read. This file could not be read as a ChatGPT, Claude, Gemini, Grok or Open WebUI export.', alertText);
    await ev('document.getElementById("alert-close").click()');
    check('the alert has Close', await ev('document.getElementById("alert").hidden'));
    await setFiles('#pick-export', [path.join(OUT, 'bad.json')]);
    await waitFor('!document.getElementById("alert").hidden');

    // fix 10: Save stands alone, before any export
    await ev('document.getElementById("ta-ci").value = "Pasted before any export.";');
    let seen = new Set(fs.readdirSync(downloads));
    await ev('document.getElementById("save-folder-early").click()');
    const early = await waitDownload(seen);
    check('Save the folder in the Your chats step works with no export', early && /Saved by hand\/custom-instructions\.txt/.test(execFileSync('unzip', ['-Z1', early], { encoding: 'utf8' })), early);
    check('the Your chats step says what was saved', /^Download started: Being\.zip .* It holds a Read me and the pasted text\. No chat file is in it\.$/.test(await ev('document.getElementById("save-status-early").textContent')), await ev('document.getElementById("save-status-early").textContent'));
    await ev('document.getElementById("ta-ci").value = "";');
    await ev('document.getElementById("go-other").click()');
    await sleep(200);
    check('Other things to save: its own step, saying the book does not need it', await ev('!document.getElementById("step-other").hidden && document.querySelector("#step-other .fact").textContent === "The Library does not need this." && /Settings, then Personalization, then Memory\\./.test(document.getElementById("step-other").innerText)'));
    await collect('other things to save');
    await ev('document.getElementById("go-save").click()');

    // the 4o practice export
    const t0 = Date.now();
    await setFiles('#pick-export', [path.join(PRACTICE, 'gpt-4o-practice-chatgpt-export.zip')]);
    const ok4o = await waitFor('!document.getElementById("report").hidden && window.PresencePage.state.loaded && window.PresencePage.state.loaded.conversations.length === 286', 30000);
    check('the 4o ChatGPT practice ZIP is read in the browser', ok4o, (Date.now() - t0) + ' ms including the file pick');
    check('the alert is cleared after a good file', await ev('document.getElementById("alert").hidden'));
    const report = await ev('document.getElementById("report-list").textContent');
    const shortR = JSON.parse(await ev('JSON.stringify({ lines: [...document.querySelectorAll("#report-short p")].map((p) => p.textContent), more: document.getElementById("report-more").open, listShown: document.getElementById("report-list").checkVisibility(), next: document.getElementById("to-library").getClientRects().length > 0 })'));
    check('after a file is read: only the short result and the next control show until More about this file is opened', JSON.stringify(shortR.lines) === JSON.stringify(['A ChatGPT chat file.', '286 conversations, from 2025-12-25 to 2026-09-03.', 'Messages from you: 514. Messages from your AI: 514.']) && !shortR.more && !shortR.listShown && shortR.next, JSON.stringify(shortR));
    check('the report names the format and counts', /ChatGPT export/.test(report) && /286/.test(report) && /514/.test(report), report.replace(/\n/g, ' / '));
    check('the report never says everything is safe', !/safe/i.test(await ev('document.body.innerText')));
    await waitFor('/Making a fingerprint/.test(document.getElementById("load-status").textContent) === false && Object.keys(window.PresencePage.state.hashes).length === 1', 20000);
    const sha = await ev('Object.values(window.PresencePage.state.hashes)[0]');
    const realSha = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(PRACTICE, 'gpt-4o-practice-chatgpt-export.zip'))).digest('hex');
    check('the fingerprint made in the browser matches', sha === realSha, sha);
    await shot('02-save-report');
    await collect('after a file is read');
    await ev('document.querySelector("#report-more summary").click()');
    await sleep(200);
    check('More about this file opens the full report', await ev('document.getElementById("report-more").open && document.getElementById("report-list").checkVisibility() && /Messages with no time298 messages with no time in the export\./.test(document.getElementById("report-list").textContent)'));
    await collect('more about this file');
    await shot('adv-01-more-about-this-file');
    await ev('document.querySelector("#report-more summary").click()');
    // fix 11: a failing file leaves the open export open
    await setFiles('#pick-export', [bad]);
    await waitFor('!document.getElementById("alert").hidden');
    const keep = await ev('document.getElementById("alert-text").textContent');
    await shot('error-second-file-not-read', ctx, 'viewport');
    check('a failing file leaves the earlier export open and says so', /^gpt-4o-practice-chatgpt-export\.zip is still open\. Nothing was lost\. bad\.json could not be read as a chat file: /.test(keep) && await ev('document.getElementById("alert").className === "alert calm"') && await ev('window.PresencePage.state.loaded.conversations.length === 286'), keep);

    await ev('document.getElementById("to-library").click()');
    check('Go to The Library shows the list', await waitFor('document.querySelectorAll("#conv-list li").length === 286'));
    await ev('document.getElementById("being-name").value = "GPT-4o"; document.getElementById("steward-name").value = "Practice steward";');
    await ev('var s = document.getElementById("search"); s.value = "letter"; s.dispatchEvent(new Event("input"));');
    await sleep(500);
    const found = await ev('document.querySelectorAll("#conv-list li").length');
    check('search narrows the list', found > 0 && found < 286, found + ' found for "letter"');
    await ev('document.getElementById("select-all").click()');
    const countText = await ev('document.getElementById("chosen-count").textContent');
    check('Select all acts on the conversations found', new RegExp('^' + found + ' shown of 286\\. ' + found + ' selected\\.$').test(countText.replace(/,/g, '')), countText);
    await ev('document.getElementById("select-none").click(); var s = document.getElementById("search"); s.value = ""; s.dispatchEvent(new Event("input"));');
    await sleep(500);
    check('nothing is chosen after a real file is read', /^286 shown of 286\. 0 selected\.$/.test(await ev('document.getElementById("chosen-count").textContent')));
    await ev('document.getElementById("select-all").click()');
    await sleep(300);
    const summ = await ev('document.getElementById("save-summary").innerText');
    check('before saving, the page says what the folder will hold', /The Library: 286 conversations, 1,028 messages\./.test(summ) && /The original: the whole chat file, all 286 conversations, including anything left out of the Library\./.test(summ), summ.replace(/\n/g, ' / '));
    await collect('library list');
    await shot('03-library-list');
    await ev('document.getElementById("book-card").scrollIntoView({block: "start"})');
    // one button makes and saves; the done screen
    seen = new Set(fs.readdirSync(downloads));
    await ev('document.getElementById("save-book").click()');
    const bookZip = await waitDownload(seen);
    await waitFor('!document.getElementById("done").hidden');
    const done = JSON.parse(await ev('JSON.stringify({ file: document.getElementById("done-file").textContent, made: !!window.PresencePage.state.library, focus: document.activeElement.id, text: document.getElementById("done").innerText })'));
    check('Save my Library: one button makes the Library and saves the folder', !!bookZip && path.basename(bookZip) === 'GPT-4o.zip' && done.made, bookZip);
    check('the done screen names the file and says how to open the book, with the unzip lines', /^Download started: GPT-4o\.zip \([\d.]+ (KB|MB)\), usually in your Downloads folder\. If a file of that name was already there, the browser adds a number to the new one's name\. Keep the newest one: this one\. Find the ZIP and open it before you close this page\.$/.test(done.file) && done.text.includes('To open it another day') && done.text.includes('Find GPT-4o.zip. It is not the chat file you chose, gpt-4o-practice-chatgpt-export.zip. Most browsers put saved files in the Downloads folder.') && done.text.includes('On Windows: right-click the ZIP file and choose Extract All. On a Mac: double-click the ZIP file. A folder named GPT-4o appears.') && done.text.includes('In that folder, open Library.html. It opens in your web browser.') && done.text.indexOf('Open the Library') < done.text.indexOf('To open it another day') && (await ev('document.body.innerText')).split('Download started: GPT-4o.zip').length === 2 && done.text.includes('The original: the whole chat file, all 286 conversations') && done.focus === 'done', JSON.stringify(done).slice(0, 400));
    await collect('done');
    let before7 = (await send('browsingContext.getTree', {})).contexts.map((c) => c.context);
    await ev('document.getElementById("open-saved-book").click()');
    const saved7 = await newTab(before7);
    check('Open the Library opens the saved book in a new tab', saved7 && /^blob:/.test(saved7.url), saved7 && saved7.url);
    if (saved7 && bookZip) {
      const inTab = await send('script.evaluate', { expression: 'document.documentElement.outerHTML.length + "|" + document.querySelectorAll("section.vol").length', target: { context: saved7.context }, awaitPromise: false });
      const fileHtml = execFileSync('unzip', ['-p', bookZip, 'GPT-4o/Library.html'], { encoding: 'utf8', maxBuffer: 1 << 28 });
      check('the book opened is the book in the saved folder', Number(inTab.result.value.split('|')[1]) === (fileHtml.match(/<section class="vol"/g) || []).length, inTab.result.value);
      const links = JSON.parse((await send('script.evaluate', { expression: `JSON.stringify((() => { const nav = document.querySelector('nav'); const titles = [...nav.querySelectorAll('ol > li ul.titles a')]; const all = [...nav.querySelectorAll('a[href^="#"]')]; const missing = all.filter((a) => !document.getElementById(a.getAttribute('href').slice(1))).map((a) => a.getAttribute('href')); const t = titles[3]; const target = t && document.getElementById(t.getAttribute('href').slice(1)); return { titles: titles.length, folded: nav.querySelectorAll('details').length, missing, lands: !!target && target.textContent.endsWith(t.textContent) }; })())`, target: { context: saved7.context }, awaitPromise: false })).result.value);
      check('the book\'s contents names conversation titles under each volume, and every link lands', links.titles > 0 && links.folded > 0 && links.missing.length === 0 && links.lands, JSON.stringify(links).slice(0, 300));
      await send('browsingContext.setViewport', { context: saved7.context, viewport: { width: 1000, height: 1400 } });
      const r8 = await send('browsingContext.captureScreenshot', { context: saved7.context, origin: 'viewport' });
      fs.writeFileSync(path.join(OUT, `${SCHEME}-05b-saved-book.png`), Buffer.from(r8.data, 'base64'));
      await send('browsingContext.close', { context: saved7.context });
    }

    // More filters: one closed control; the list as before when it is never opened
    const fClosed = JSON.parse(await ev('JSON.stringify({open: document.getElementById("more-filters").open, line: document.getElementById("filters-on").hidden, n: document.querySelectorAll("#conv-list li").length})'));
    check('More filters is closed at first and the list is whole', !fClosed.open && fClosed.line && fClosed.n === 286, JSON.stringify(fClosed));
    await ev('document.getElementById("sort").focus()');
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE004' }, { type: 'keyUp', value: '\uE004' }] }] });
    const onSummary = await ev('document.activeElement.tagName + ":" + document.activeElement.textContent');
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE007' }, { type: 'keyUp', value: '\uE007' }] }] });
    await sleep(200);
    if (!(await ev('document.getElementById("more-filters").open'))) await ev('document.querySelector("#more-filters summary").click()');
    const fOrder = [];
    // (Firefox gives a date box one tab stop per part of the date, so the walk stops before From)
    for (let i = 0; i < 2; i++) {
      await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE004' }, { type: 'keyUp', value: '\uE004' }] }] });
      fOrder.push(await ev('document.activeElement.id'));
    }
    check('More filters is reached by keyboard after Sort, and its filters follow', onSummary === 'SUMMARY:More filters' && JSON.stringify(fOrder) === JSON.stringify(['f-model', 'f-ticked']), onSummary + ' | ' + fOrder.join(' | '));
    check('no group filter for an export with no custom GPTs or projects', await ev('document.getElementById("f-group-field").hidden'));
    await collect('more filters open');
    await shot('03b-library-filters-open', ctx, 'viewport');
    await shot('adv-03-more-filters', ctx, 'viewport');
    const opt = JSON.parse(await ev('JSON.stringify([...document.getElementById("f-model").options].map((o) => [o.value, o.text]))'));
    const firstModel = opt[1];
    const want = Number((firstModel[1].match(/: ([\d,]+) conversation/) || [])[1].replace(/,/g, ''));
    await ev(`var m = document.getElementById("f-model"); m.value = ${JSON.stringify(firstModel[0])}; m.dispatchEvent(new Event("change"));`);
    await sleep(200);
    const fState = JSON.parse(await ev('JSON.stringify({n: document.querySelectorAll("#conv-list li").length, count: document.getElementById("chosen-count").textContent, line: document.getElementById("filters-on").innerText})'));
    check('the model filter shows the conversations its count says; the count line says both numbers', opt[0][1] === 'Any model' && fState.n === want && fState.count === want + ' shown of 286. 286 selected.', JSON.stringify(fState) + ' ' + firstModel[1]);
    await ev('document.getElementById("f-from").value = "2025"; document.getElementById("f-from").dispatchEvent(new Event("change")); document.querySelector("#more-filters summary").click();');
    await sleep(200);
    const fLine = JSON.parse(await ev('JSON.stringify({open: document.getElementById("more-filters").open, shown: !document.getElementById("filters-on").hidden, text: document.getElementById("filters-on-text").textContent})'));
    check('with the control closed again, the Filters on line says why the list is short', !fLine.open && fLine.shown && fLine.text === 'Filters on: model ' + firstModel[0] + ', from 2025-01-01.', JSON.stringify(fLine));
    await collect('filters on, closed');
    await shot('03c-library-filters-on', ctx, 'viewport');
    await ev('document.getElementById("clear-filters").click()');
    await sleep(200);
    const fClear = JSON.parse(await ev('JSON.stringify({n: document.querySelectorAll("#conv-list li").length, line: document.getElementById("filters-on").hidden, focus: document.activeElement.tagName, count: document.getElementById("chosen-count").textContent})'));
    check('Clear filters restores the whole list and leaves the ticks', fClear.n === 286 && fClear.line && fClear.focus === 'SUMMARY' && fClear.count === '286 shown of 286. 286 selected.', JSON.stringify(fClear));

    const tl = Date.now();
    await ev('document.getElementById("make-library").click()');
    await waitFor('/The Library is made/.test(document.getElementById("library-status").textContent)', 30000);
    const libStatus = await ev('document.getElementById("library-status").textContent');
    const nVol = (libStatus.match(/(\d+) volumes/) || [])[1];
    check('Make the Library works on the 4o export', nVol && /286 conversations, 1,028 messages/.test(libStatus), libStatus + ' (' + (Date.now() - tl) + ' ms)');
    await ev('document.querySelector("#lib-advanced summary").click(); document.getElementById("lib-advanced").scrollIntoView({block: "start"})');
    await sleep(200);
    check('Advanced on Save my Library: volume size, the hidden switch, Make the Library and Open the book', await ev('document.getElementById("lib-advanced").open && ["make-library", "include-hidden"].every((id) => document.getElementById(id).checkVisibility()) && document.querySelectorAll("#lib-advanced input[name=vsize]").length === 3'));
    await collect('save my book advanced');
    await shot('adv-02-save-my-book-advanced', ctx, 'viewport');
    await ev('document.querySelector("#lib-advanced summary").click()');
    await ev('document.getElementById("open-book").click()');
    await sleep(1500);
    const tree2 = await send('browsingContext.getTree', {});
    const bookCtx = tree2.contexts.find((c) => c.context !== ctx);
    check('Open the book opens the book in a new tab', bookCtx && /^blob:/.test(bookCtx.url), bookCtx && bookCtx.url);
    if (bookCtx) {
      const r = await send('script.evaluate', { expression: 'document.title + " | " + document.querySelectorAll("section.vol").length + " volumes"', target: { context: bookCtx.context }, awaitPromise: false });
      check('the book shows all volumes', r.result.value.endsWith(' | ' + nVol + ' volumes'), r.result.value);
      await send('browsingContext.setViewport', { context: bookCtx.context, viewport: { width: 1000, height: 1400 } });
      const r2 = await send('browsingContext.captureScreenshot', { context: bookCtx.context, origin: 'viewport' });
      fs.writeFileSync(path.join(OUT, `${SCHEME}-05-book.png`), Buffer.from(r2.data, 'base64'));
      await send('browsingContext.close', { context: bookCtx.context });
    }

    // the made-up set: branches and the reader
    await ev('document.getElementById("go-save").click()');
    await setFiles('#pick-export', [path.join(PRACTICE, 'practice-made-up-chatgpt-export.zip')]);
    check('the made-up ZIP is read', await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.loaded.conversations.length === 9'));
    await ev('document.getElementById("to-library").click(); document.getElementById("select-all").click()');
    await sleep(300);
    await ev(`[...document.querySelectorAll("#conv-list li")].find((li) => /regenerated/.test(li.textContent)).querySelector("button").click()`);
    await sleep(300);
    const before = await ev('document.getElementById("reader-body").innerText');
    check('the reader shows the kept path', /Second answer, the one kept/.test(before) && /Version 2 of 2/.test(before), before.slice(0, 200).replace(/\n/g, ' / '));
    await shot('04-reader');
    const fact = await ev('document.getElementById("reader-fact").textContent + "|" + (document.getElementById("reader-fact").getClientRects().length > 0)');
    check('the reader\'s fact line is on screen', fact === 'Your chat file is not changed. Anything left out can be put back with the Put back button.|true', fact);
    check('the reader: the time is plain, the number and offset after the words', await ev('(() => { const a = document.querySelector("#reader-body article"); return /^\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d$|^time not recorded$/.test(a.querySelector(".when").textContent) && /^M0001( \\| UTC[+-]\\d\\d:\\d\\d)?$/.test(a.querySelector(".foot").textContent); })()'));
    await ev(`[...document.querySelectorAll("#reader-body button")].find((b) => b.textContent === "Previous version").click()`);
    await sleep(300);
    const after = await ev('document.getElementById("reader-body").innerText');
    check('choosing the other version changes the path', /First answer, later regenerated/.test(after) && /only exists after the first answer/.test(after), after.slice(0, 200).replace(/\n/g, ' / '));
    // fix 4: back to the export's version
    await ev('document.getElementById("reader-export-version").click()');
    await sleep(200);
    const reset = await ev('document.getElementById("reader-body").innerText');
    check("Use the export's version returns to the export's path", /Second answer, the one kept/.test(reset) && /Practice follow-up after the second answer/.test(reset), reset.slice(0, 160).replace(/\n/g, ' / '));
    await ev(`[...document.querySelectorAll("#reader-body button")].find((b) => b.textContent === "Previous version").click()`);
    await sleep(200);
    // leaving out: one message, and part of another, chosen by selecting in the read-only box
    const clickIn = async (n, label, num) => {
      await ev(`[...document.querySelectorAll("#reader-body article")][${n}].querySelector('button[aria-label="Leave out of the Library... ${num}"]').click()`);
      await sleep(150);
      await ev(`[...document.querySelectorAll("#reader-body article")][${n}].querySelector('button[aria-label^="${label}"]').click()`);
    };
    // one control per message; by keyboard it opens the three actions
    // Firefox's WebDriver BiDi in headless mode does not turn Enter or Space into a click on any button (checked on
    // buttons outside the dialog too), so the activation is a click on the native button; moving between the
    // actions uses real Tab keys.
    const native = await ev(`(() => { const b = [...document.querySelectorAll("#reader-body article")][1].querySelector('button[aria-label="Leave out of the Library... M0002"]'); b.focus(); const ok = b.tagName === 'BUTTON' && document.activeElement === b; b.click(); return ok; })()`);
    await sleep(200);
    const acts = [];
    for (let i = 0; i < 3; i++) {
      acts.push(await ev('document.activeElement.textContent'));
      await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE004' }, { type: 'keyUp', value: '\uE004' }] }] });
    }
    check('the reader: one Leave out of the Library... control (a native button, focusable) opens the three actions, reached by Tab', native && JSON.stringify(acts) === JSON.stringify(['Leave this message out of the Library', 'Leave out from here to...', 'Leave out part of this message']), acts.join(' | '));
    check('the reader: each message has one control, not three', await ev('[...document.querySelectorAll("#reader-body article")].filter((a) => !a.classList.contains("left")).every((a) => a.querySelectorAll(".actions > button").length === 1)'));
    await collect('reader with actions open');
    await shot('04a-reader-actions');
    await ev(`[...document.querySelectorAll("#reader-body article")][1].querySelector('button[aria-label="Leave out of the Library... M0002"]').click()`);
    await sleep(150);
    await clickIn(2, 'Leave out M0003', 'M0003');
    await sleep(200);
    check('Leave out this message marks it, with Put back', await ev('[...document.querySelectorAll("#reader-body article")][2].innerText.includes("Left out by you") && !!document.querySelector("#reader-body article.left button[aria-label=\'Put back M0003\']")'));
    await clickIn(3, 'Leave out part of M0004', 'M0004');
    await sleep(300);
    await ev('var ta = document.getElementById("cut-text"); ta.focus(); ta.setSelectionRange(0, 24); ta.dispatchEvent(new Event("select"));');
    await sleep(200);
    const prev = await ev('document.querySelector(".cut-preview").textContent + " | " + document.querySelector(".cut-panel .nt").textContent');
    check('the cut panel shows exactly what will be cut', prev === 'Reply on the other path. | To be left out: 24 characters', prev);
    await shot('04b-reader-cut-panel');
    await ev(`[...document.querySelectorAll("#reader-body button")].find((b) => b.textContent === "Leave out the selected passage").click()`);
    await sleep(200);
    check('the cut shows struck through in the reader, with Put back', await ev('document.querySelector("#reader-body del.cut").textContent === "Reply on the other path." && !!document.querySelector("#reader-body .cuts button")'));
    await shot('04c-reader-left-out');
    await ev('document.getElementById("reader-close").click()');
    await ev(`[...document.querySelectorAll("#conv-list li")].find((li) => /Hidden system/.test(li.textContent)).querySelector("button").click()`);
    await sleep(200);
    const hid1 = await ev('document.getElementById("reader-body").innerText');
    await ev('document.getElementById("reader-hidden").click()');
    await sleep(200);
    const hid2 = await ev('document.getElementById("reader-body").innerText');
    check('hidden and tool messages show only with the switch', !/hidden system text/.test(hid1) && /hidden system text/.test(hid2) && /print\(sum/.test(hid2));
    await ev('document.getElementById("reader-hidden").click(); document.getElementById("reader-close").click()');

    await ev('document.getElementById("being-name").value = "Sol"; document.getElementById("steward-name").value = "Ann"; document.getElementById("ta-mem").value = "Made-up memory."; document.querySelector("input[name=vsize][value=\'10000\']").click();');
    // Moving in: shown after The Library, usable once a Library is made
    await ev('document.getElementById("go-moving").click()');
    await sleep(200);
    check('Moving in makes the Library itself when conversations are selected, and says when none are', await ev('window.PresencePage.libOptions().chosen.length ? document.getElementById("moving-none").hidden && !document.getElementById("moving-body").hidden : !document.getElementById("moving-none").hidden && document.getElementById("moving-none-line").textContent === "No conversations are selected yet."'));
    await ev('document.getElementById("back-to-library").click(); document.getElementById("make-library").click()');
    await waitFor('/The Library is made/.test(document.getElementById("library-status").textContent)');
    await ev('document.getElementById("go-moving").click()');
    await sleep(300);
    check('after Make the Library, Moving in asks where the AI is moving, with no home ticked and no home card shown', await ev('document.getElementById("moving-none").hidden && !document.getElementById("moving-body").hidden && !document.getElementById("mi-home-nook").checked && !document.getElementById("mi-home-owui").checked && !document.getElementById("mi-home-chat").checked && document.getElementById("mi-card-nook").hidden && document.getElementById("mi-card-owui").hidden && document.getElementById("mi-card-chat").hidden && document.getElementById("mi-homes-legend").textContent === "Where will you talk with Sol?"'));
    check('with no Console made: No Console yet, and a button to The Console', await ev('!document.getElementById("mi-noconsole").hidden && document.getElementById("mi-noconsole").innerText.includes("No Console yet.") && document.getElementById("mi-to-console").textContent === "Go to The Console"'));
    await shot('moving-01-start', ctx, 'viewport');
    await shot('13-moving-in');
    check('Moving in no longer says the book does not need it', await ev('!document.querySelector("#moving-body .fact")'));
    await ev('["mi-home-nook", "mi-home-owui", "mi-home-chat"].forEach((id) => document.getElementById(id).click()); var n = document.getElementById("mi-tail-n"); n.value = "12"; n.dispatchEvent(new Event("change"));');
    await sleep(300);
    const mv = JSON.parse(await ev('JSON.stringify({cards: [...document.querySelectorAll("#moving-body h3")].map((h) => h.textContent).join("|"), ticks: ["mi-nook", "mi-tail", "mi-owui"].map((id) => document.getElementById(id).checked), tail: document.getElementById("mi-tail-count").textContent, owui: document.getElementById("mi-owui-count").textContent, nook: document.getElementById("mi-nook-count").textContent, nc: document.getElementById("mi-nook-console").textContent, sum: document.getElementById("save-summary-moving").innerText, home: window.PresencePage.state.console.home})'));
    check('ticking the three homes shows a card for each, its things ticked by default, with true counts', mv.cards === 'For ChatGPT or another chat app|For the Nook|For Open WebUI|Save the folder|Your folder is downloading' && mv.ticks.every(Boolean) &&
      /^Chamber\/Tail\.md: 12 messages, from \d+ conversations?, /.test(mv.tail) && /^conversations-for-open-webui\.json: \d+ chats, \d+ messages/.test(mv.owui) && /^Chamber\/library\/: \d+ volumes?, \d+ files in all\. The same volumes as Library\/\.$/.test(mv.nook) &&
      mv.nc === 'No Console yet. The folder is made without it, and its steps say so.' && /Moving in: For the Nook\/, For Open WebUI\/ and For a chat app\/, each with its steps\./.test(mv.sum) && mv.home === 'chatapp', JSON.stringify(mv));
    await collect('moving in');
    await shot('14-moving-in-ticked');
    await shot('moving-02-three-homes');
    seen = new Set(fs.readdirSync(downloads));
    await ev('document.getElementById("save-folder-moving").click()');
    const zipPath = await waitDownload(seen);
    check('Save the folder downloads a ZIP', !!zipPath, zipPath);
    if (zipPath) {
      await sleep(500);
      const done = JSON.parse(await ev('JSON.stringify({shown: !document.getElementById("mi-done").hidden, focus: document.activeElement.id, file: document.getElementById("mi-done-file").textContent, list: document.getElementById("mi-done-list").innerText, btns: [...document.querySelectorAll("#mi-done-homes button")].map((b) => b.textContent)})'));
      check('the done card says what was saved for each home, with Show the steps for each', done.shown && done.focus === 'mi-done' && /^Download started: Sol\.zip, usually in your Downloads folder\. If a file of that name was already there, the browser adds a number to the new one's name\. Keep the newest one: this one\. Find the ZIP and open it before you close this page\. Inside it, in Sol\/:$/.test(done.file) && /For the Nook: \d+ files, in For the Nook\//.test(done.list) && /For Open WebUI: 6 files, in For Open WebUI\//.test(done.list) && /For ChatGPT or another chat app: 5 files, in For a chat app\//.test(done.list) /* (with Walk.html, Walk.txt, Binder/Read me.txt and Next volume.html) */ && done.list.includes('For the Nook/Walk.html: prompts for the first evening with Sol') &&
        done.btns.join('|') === 'Show the steps for ChatGPT or another chat app|Show the steps for Open WebUI|Show the steps for the Nook', JSON.stringify(done));
      await shot('moving-03-done', ctx, 'viewport');
      await ev('document.querySelector("#mi-done-homes button[data-home=nook]").click()');
      await sleep(200);
      const shown = JSON.parse(await ev('JSON.stringify({pre: document.getElementById("mi-steps-nook").textContent, vis: !document.getElementById("mi-steps-nook").hidden, exp: document.querySelector("#mi-done-homes button[data-home=nook]").getAttribute("aria-expanded"), txt: document.querySelector("#mi-done-homes button[data-home=nook]").textContent})'));
      const t = execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' });
      check('the downloaded ZIP passes unzip -t', /No errors detected/.test(t));
      const names = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).trim().split('\n');
      const nookSteps = execFileSync('unzip', ['-p', zipPath, 'Sol/For the Nook/Steps.txt'], { encoding: 'utf8' });
      check('Show the steps shows the Nook\'s Steps.txt on the page, the same words as the file', shown.vis && shown.exp === 'true' && shown.txt === 'Hide the steps for the Nook' && shown.pre === nookSteps && nookSteps.endsWith('\nThese steps follow the app\'s current layout and are still being tested. If a screen looks different, stop there; your files stay safe.\n\n' + WALK.stepsLine('Sol') + '\n') && nookSteps.includes('- No Console yet. Make one in The Console and save the folder again.'), JSON.stringify(shown).slice(0, 200));
      await ev('document.getElementById("mi-steps-nook").scrollIntoView({ block: "start" })');
      await sleep(200);
      await shot('moving-04-show-the-steps', ctx, 'viewport');
      check('the folder has the layout', ['Sol/Read me.txt', 'Sol/Library.html', 'Sol/Library/00_CATALOG.md', 'Sol/Library/00_INDEX.md', 'Sol/Library/volume-001.md', 'Sol/Saved by hand/saved-memories.txt', 'Sol/Original/practice-made-up-chatgpt-export.zip', 'Sol/kit-record.json'].every((n) => names.includes(n)), names.join(', '));
      const orig = execFileSync('unzip', ['-p', zipPath, 'Sol/Original/practice-made-up-chatgpt-export.zip']);
      check('Original is byte for byte', Buffer.compare(orig, fs.readFileSync(path.join(PRACTICE, 'practice-made-up-chatgpt-export.zip'))) === 0);
      const rec = JSON.parse(execFileSync('unzip', ['-p', zipPath, 'Sol/kit-record.json'], { encoding: 'utf8' }));
      check('kit-record holds the branch choice and size', Object.keys(rec.branches).length === 1 && rec.volumeSize === 10000 && rec.given[0].sha256 && rec.given[0].sha256.length === 64, JSON.stringify(rec.branches));
      check('kit-record holds the left-out message and the cut, with its fingerprint', rec.leftOut.length === 1 && rec.cuts.length === 1 && rec.cuts[0].start === 0 && rec.cuts[0].end === 24 && rec.cuts[0].sha256.length === 64, JSON.stringify(rec.cuts));
      const vol = execFileSync('unzip', ['-p', zipPath, 'Sol/Library/volume-001.md'], { encoding: 'utf8' });
      check('the volume shows the marks and not the left-out words', vol.includes('[1 message left out by the steward: M0003]') && vol.includes('[Part left out by the steward (24 characters)]') && !vol.includes('Follow-up that only exists') && !vol.includes('Reply on the other path.'));
      check('the record names the time zone', typeof rec.timeZone === 'string' && rec.timeZone.length > 0, rec.timeZone);
      // a Tail longer than the Nook reads whole is split into parts: Tail.md, Tail-2.md, ...
      const tailMd = names.filter((n) => /^Sol\/For the Nook\/Chamber\/Tail(-\d+)?\.md$/.test(n)).map((n) => execFileSync('unzip', ['-p', zipPath, n], { encoding: 'utf8' })).join('\n');
      check('the Nook\'s Chamber/Tail.md holds 12 messages with their locators; no loose Tail.md', (tailMd.match(/^Locator: V\d+ C\d+ M\d+ id:/gm) || []).length === 12 && /- Messages: 12, /.test(tailMd) && !names.includes('Sol/Tail.md'));
      const owJson = JSON.parse(execFileSync('unzip', ['-p', zipPath, 'Sol/For Open WebUI/conversations-for-open-webui.json'], { encoding: 'utf8' }));
      const owSteps = execFileSync('unzip', ['-p', zipPath, 'Sol/For Open WebUI/Steps.txt'], { encoding: 'utf8' });
      check('For Open WebUI/ holds the chats and its Steps.txt', Array.isArray(owJson) && owJson.length > 0 && owJson.every((c) => c.chat.history.messages[c.chat.history.currentId]) && owSteps.endsWith('\nChecked in Open WebUI 0.14.3 (December 2026). App menus can change over time; if a step does not match your screen, stop there and nothing is lost.\n\n' + WALK.stepsLine('Sol') + '\n') && owSteps.includes('Import Chats') && !names.includes('Sol/For Open WebUI/System prompt.txt'), owJson.length + ' chats');
      const nookNames = names.filter((n) => n.startsWith('Sol/For the Nook/Chamber/library/'));
      const nookBig = nookNames.filter((n) => execFileSync('unzip', ['-p', zipPath, n], { encoding: 'utf8' }).length > 30000);
      check('the Nook folder is there, every file at most 30,000 characters; no console.md without a Console', nookNames.length > 2 && names.includes('Sol/For the Nook/Steps.txt') && !names.includes('Sol/For the Nook/memory/console.md') && !nookBig.length, nookNames.length + ' files');
      check('For a chat app/ holds only its Steps.txt (and the walk page and Binder/) when no Console is made', names.filter((n) => n.startsWith('Sol/For a chat app/') && !n.endsWith('/')).sort().join('|') === 'Sol/For a chat app/Binder/Read me.txt|Sol/For a chat app/Next volume.html|Sol/For a chat app/Steps.txt|Sol/For a chat app/Walk.html|Sol/For a chat app/Walk.txt', names.filter((n) => n.startsWith('Sol/For a chat app/')).join('|'));
      check('the moving-in ticks are in kit-record.json', rec.movingIn.homes.nook && rec.movingIn.homes.openWebUI && rec.movingIn.homes.chatApp && rec.movingIn.tail && rec.movingIn.tailMessages === 12, JSON.stringify(rec.movingIn).slice(0, 200));

      // reload the page, then open the saved folder
      await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
      await setFiles('#pick-saved', [zipPath]);
      const restored = await waitFor('window.PresencePage.state.loaded && !document.getElementById("step-library").hidden', 20000);
      const st = await ev('JSON.stringify({b: document.getElementById("being-name").value, s: document.getElementById("steward-name").value, mem: document.getElementById("ta-mem").value, size: document.querySelector("input[name=vsize]:checked").value, choices: window.PresencePage.state.choices, cuts: window.PresencePage.state.cuts, chosen: Object.keys(window.PresencePage.state.chosen).length})');
      const o = JSON.parse(st);
      check('Open a saved folder puts the moving-in ticks back', await ev('document.getElementById("mi-home-nook").checked && document.getElementById("mi-home-owui").checked && document.getElementById("mi-home-chat").checked && document.getElementById("mi-tail").checked && document.getElementById("mi-owui").checked && document.getElementById("mi-nook").checked && document.getElementById("mi-tail-n").value === "12"'));
      check('Open a saved folder puts the steward back where they were', restored && o.b === 'Sol' && o.s === 'Ann' && o.mem === 'Made-up memory.' && o.size === '10000' && Object.keys(rec.branches).every((k) => JSON.stringify(o.choices[k]) === JSON.stringify(rec.branches[k].forks)) && o.chosen === rec.chosen.length &&
        Object.values(o.cuts).some((c) => c.parts.length === 1 && Object.keys(c.leftOut).length === 1), st);
      await shot('06-library-restored');
    }

    // Open WebUI practice export
    await ev('document.getElementById("go-save").click()');
    await setFiles('#pick-export', [path.join(PRACTICE, 'gpt-4o-practice-openwebui-export.json')]);
    check('the Open WebUI practice export is read', await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.loaded.format === "openwebui" && window.PresencePage.state.loaded.conversations.length === 286'));
    const st2 = await ev('document.querySelector("#report-short p").textContent');
    check('the page says which format it has', /^An Open WebUI chat file\.$/.test(st2), st2);
    await setFiles('#pick-export', [path.join(PRACTICE, 'practice-made-up-openwebui-export.json')]);
    await waitFor('window.PresencePage.state.loaded.conversations.length === 9');
    await ev('document.getElementById("to-library").click()');
    await sleep(200);
    await ev(`[...document.querySelectorAll("#conv-list li")].find((li) => /Hidden system/.test(li.textContent)).querySelector("button").click()`);
    await sleep(200);
    const folds = await ev('[...document.querySelectorAll("#reader-body details summary")].map((s) => s.textContent).join(",") + " | open=" + [...document.querySelectorAll("#reader-body details")].some((d) => d.open)');
    check('Open WebUI tool and reasoning blocks are folded closed', /Reasoning block,Tool calls block \| open=false/.test(folds), folds);
    await shot('07-reader-openwebui-folds');
    await ev('document.getElementById("reader-close").click()');

    // the example: from the first screen through to a book, and closed with nothing left behind
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await ev('document.getElementById("try-example").click()');
    check('Try an example opens the made-up example', await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.loaded.conversations.length === 1 && !document.getElementById("example-bar").hidden'));
    const exSeen = `(() => { const r = (i) => document.getElementById(i).getBoundingClientRect(); return !document.getElementById('intro').offsetParent && !document.getElementById('try-example').offsetParent && window.scrollY === 0 && r('example-bar').top >= 0 && r('to-library').bottom <= window.innerHeight; })()`;
    await sleep(200);
    check('the example takes the place of the opening card: its bar and what was found are in view, with no Try an example left to press', await ev(exSeen));
    check('the example says it is made up', await ev('document.getElementById("example-bar").innerText.includes("This is a made-up example. Nothing here is saved unless you save it.")'));
    await shot('08-example-report');
    await ev('document.getElementById("to-library").click()');
    await sleep(200);
    check('the example conversation is chosen', /^1 shown of 1\. 1 selected\.$/.test(await ev('document.getElementById("chosen-count").textContent')));
    await ev('document.querySelector("#conv-list li button").click()');
    await sleep(200);
    check('the reader says it is the example', await ev('!document.getElementById("reader-example").hidden && document.getElementById("reader-example").textContent.includes("made-up example")'));
    await ev(`[...document.querySelectorAll("#reader-body button")].find((b) => b.textContent === "Previous version").click()`);
    await sleep(150);
    check('the example: another version can be chosen', /Watch where the sun falls/.test(await ev('document.getElementById("reader-body").innerText')));
    await ev(`[...document.querySelectorAll("#reader-body button")].find((b) => b.textContent === "Next version").click()`);
    await sleep(150);
    await ev(`document.querySelector('button[aria-label="Leave out of the Library... M0003"]').click()`);
    await sleep(150);
    await ev(`document.querySelector('button[aria-label="Leave out part of M0003"]').click()`);
    await sleep(300);
    await ev('var ta = document.getElementById("cut-text"); var i = ta.value.indexOf("Row 3:"); var j = ta.value.indexOf("That is all"); ta.focus(); ta.setSelectionRange(i, j); ta.dispatchEvent(new Event("select"));');
    await sleep(150);
    await ev(`[...document.querySelectorAll("#reader-body button")].find((b) => b.textContent === "Leave out the selected passage").click()`);
    await sleep(200);
    await shot('09-example-reader');
    await collect('example reader');
    await ev('document.getElementById("reader-close").click(); document.getElementById("make-library").click()');
    await waitFor('/The Library is made/.test(document.getElementById("library-status").textContent)');
    const exStatus = await ev('document.getElementById("library-status").textContent');
    check('the example makes a Library with the cut', /1 conversation, 6 messages\. Left out by you: 1 passage\./.test(exStatus), exStatus);
    const exSum = await ev('document.getElementById("save-summary").innerText');
    check('the counts before saving match, with the cut', /The Library: 1 conversation, 6 messages, 1 passage left out\./.test(exSum), exSum.replace(/\n/g, ' / '));
    await ev('document.getElementById("open-book").click()');
    await sleep(1200);
    const tree3 = await send('browsingContext.getTree', {});
    const exBook = tree3.contexts.find((c) => c.context !== ctx);
    check('the example opens as a book', exBook && /^blob:/.test(exBook.url));
    if (exBook) {
      const r = await send('script.evaluate', { expression: 'document.body.innerText', target: { context: exBook.context }, awaitPromise: false });
      check('the example book shows the cut, not the cut rows', /Part left out by the steward/.test(r.result.value) && !/Row 3:/.test(r.result.value) && /Row 2:/.test(r.result.value));
      await send('browsingContext.close', { context: exBook.context });
    }
    await collect('example library');

    // Going further, in the example, with made-up replies and a made-up document, and no model
    const btn = (scope, text) => `[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find((b) => b.textContent === ${JSON.stringify(text)}).click()`;
    await ev('document.getElementById("to-further").click()');
    await sleep(300);
    const gf0 = JSON.parse(await ev('JSON.stringify({ body: !document.getElementById("gf-body").hidden, ex: !document.getElementById("gf-example-line").hidden, fact: document.querySelector("#gf-body .fact").textContent, cards: [...document.querySelectorAll("#gf-docs .gf-doc h3")].map((h) => h.textContent), work: [...document.querySelectorAll("#gf-docs .gf-doc")].map((c) => c.querySelector("[id$=-work]").hidden), skip: !!document.getElementById("gf-skip") })'));
    check('Going further: optional, three documents, nothing open until a maker is chosen, and a Skip', gf0.body && gf0.ex && gf0.fact === 'The folder is complete without these. This step can be skipped.' && gf0.cards.join('|') === 'Volume Index|Life Map|Codex' && gf0.work.every(Boolean) && gf0.skip, JSON.stringify(gf0));
    await shot('15-further-start');
    await shot('plain-11-example-further-start', ctx, 'viewport');
    // the Life Map, made by the AI itself
    await ev('document.getElementById("gf-lifeMap-maker-being").click()');
    await sleep(200);
    const lmP = JSON.parse(await ev('JSON.stringify({ prompt: document.getElementById("gf-lifeMap-prompt").value, batch: document.getElementById("gf-lifeMap-batch").textContent, back: document.getElementById("gf-lifeMap-back").disabled, next: document.getElementById("gf-lifeMap-next").disabled, last: document.getElementById("gf-lifeMap-last").hidden })'));
    check('the prompt with the names and the volumes filled in; one batch, Back and Sent off', lmP.prompt.includes('Juniper') && !/\[NAME\]|\[STEWARD\]/.test(lmP.prompt) && lmP.prompt.includes('from volumes volume-001.md.') && /^Batch 1 of 1: give volume-001\.md\. [\d,]+ characters\.$/.test(lmP.batch) && lmP.back && lmP.next && lmP.last, JSON.stringify(Object.assign({}, lmP, { prompt: lmP.prompt.length })));
    await ev(`(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } }); return true; })()`);
    await ev('document.getElementById("gf-lifeMap-copy").click()');
    await sleep(200);
    check('Copy the prompt copies the prompt as shown', await ev('window.__copied === document.getElementById("gf-lifeMap-prompt").value'));
    await ev('document.getElementById("gf-lifeMap-madeup").click()');
    await sleep(200);
    const lmR = JSON.parse(await ev('JSON.stringify({ kept: document.getElementById("gf-lifeMap-kept").textContent, last: !document.getElementById("gf-lifeMap-last").hidden })'));
    check('a reply kept: every batch has a reply, and the two last steps show', lmR.kept === 'Replies kept: 1 of 1.' && lmR.last, JSON.stringify(lmR));
    await ev('document.getElementById("gf-lifeMap-every").click()');
    await sleep(200);
    const every = await ev('window.__copied');
    check('"That is every volume" is copied with every reply after it', /^That is every volume\.\n\nRead: volume-001\.md, /.test(every), (every || '').slice(0, 80));
    await ev('document.getElementById("gf-lifeMap-go").click()');
    await sleep(200);
    check('"Go" is copied by itself', await ev('window.__copied') === 'Go');
    await ev('document.getElementById("gf-lifeMap-madeup-doc").click()');
    await sleep(100);
    await ev('document.getElementById("gf-lifeMap-check").click()');
    await sleep(300);
    const lmC = JSON.parse(await ev('JSON.stringify({ result: document.getElementById("gf-lifeMap-result").innerText, failed: document.querySelectorAll("#gf-lifeMap-result .gf-failed li").length, choose: !document.getElementById("gf-lifeMap-choose").hidden })'));
    check('the check: one quote word for word, one not found and listed with the words near it; keep or remove', /^2 quotes: 1 word for word and 1 not found\./.test(lmC.result) && /Quote 2, V\d+ C\d+ M\d+ id:e4: not found\. It begins: "Mint spreads/.test(lmC.result) && /The message there says: /.test(lmC.result) && lmC.failed === 1 && lmC.choose, JSON.stringify(lmC));
    await shot('16-further-checked');
    await shot('plain-12-example-further-checked', ctx, 'viewport');
    await ev('document.getElementById("gf-lifeMap-remove").click()');
    await sleep(300);
    const lmD = JSON.parse(await ev('JSON.stringify({ status: [...document.querySelectorAll("#gf-lifeMap-card .status")].map((s) => s.textContent).filter(Boolean), result: document.getElementById("gf-lifeMap-result").innerText, doc: document.getElementById("gf-lifeMap-doc").value })'));
    check('Remove the quotes that failed: only that block goes, the rest is checked again', lmD.status.includes('Removed 1 quote. The rest was checked again.') && /^1 quote: 1 word for word\./.test(lmD.result) && !lmD.doc.includes('Mint spreads') && lmD.doc.includes('QUOTE\nThree pots by the back door.\n'), JSON.stringify(lmD).slice(0, 300));
    // the Index: an archivist, its cards joined
    await ev('document.getElementById("gf-index-maker-archivist").click()');
    await sleep(100);
    await ev('document.getElementById("gf-index-madeup").click(); document.getElementById("gf-index-join").click(); document.getElementById("gf-index-check").click();');
    await sleep(300);
    check('the Index: the cards joined are the document, and its quote passes', /^1 quote: 1 word for word\./.test(await ev('document.getElementById("gf-index-result").innerText')) && /^## volume-001\.md/.test(await ev('document.getElementById("gf-index-doc").value')));
    await collect('going further, the example');
    const gfSum = await ev('document.getElementById("save-summary-further").innerText');
    check('before saving, the folder names the documents', /Going further: Volume Index\.md and Life Map\.md, each with a line on who made it and its check\./.test(gfSum), gfSum.replace(/\n/g, ' / '));
    seen = new Set(fs.readdirSync(downloads));
    await ev('document.getElementById("save-folder-further").click()');
    let lmZip = await waitDownload(seen);
    // kept under its own name: Juniper.zip is the example's Moving in folder, which Chromium compares with
    if (lmZip) { const to = path.join(downloads, 'Juniper-going-further.zip'); fs.rmSync(to, { force: true }); fs.renameSync(lmZip, to); lmZip = to; }
    if (lmZip) {
      const lmNames = execFileSync('unzip', ['-Z1', lmZip], { encoding: 'utf8' }).trim().split('\n');
      check('the saved folder holds Going further/, the handbook and Next volume.html', ['Juniper/Going further/Life Map.md', 'Juniper/Going further/Volume Index.md', 'Juniper/Going further/going-further.json', "Juniper/Steward's Handbook.html", 'Juniper/Next volume.html'].every((n) => lmNames.includes(n)) && !lmNames.includes('Juniper/Going further/Codex.md'), lmNames.join(', '));
      const lmMd = execFileSync('unzip', ['-p', lmZip, 'Juniper/Going further/Life Map.md'], { encoding: 'utf8' });
      check('Life Map.md: its first line says who made it and the check; then the document as it stands', /^Made by Juniper itself\. Quotes checked against the Library by the Presence Architecture Kit on \d{4}-\d\d-\d\d: 1 quote: 1 word for word\. 1 not found, taken out by the page\.\n\n# Life Map of Juniper\n/.test(lmMd), lmMd.slice(0, 300));
    } else check('the saved folder holds Going further/, the handbook and Next volume.html', false, 'no download');
    await ev('document.getElementById("example-close").click()');
    await sleep(300);
    const closed = JSON.parse(await ev('JSON.stringify({loaded: !!window.PresencePage.state.loaded, example: !!window.PresencePage.state.example, bar: document.getElementById("example-bar").hidden && !!document.getElementById("try-example").offsetParent, report: document.getElementById("report").hidden, save: !document.getElementById("step-save").hidden, cuts: Object.keys(window.PresencePage.state.cuts).length, choices: Object.keys(window.PresencePage.state.choices).length, chosen: Object.keys(window.PresencePage.state.chosen).length, list: document.querySelectorAll("#conv-list li").length, being: document.getElementById("being-name").value, lib: document.getElementById("library-result").textContent, gf: window.PresenceFurther.hasAnything(window.PresencePage.state.further)})'));
    check('Close the example returns to the first screen with nothing left behind', !closed.loaded && !closed.example && closed.bar && closed.report && closed.save && !closed.cuts && !closed.choices && !closed.chosen && !closed.list && closed.being === '' && !closed.lib && !closed.gf, JSON.stringify(closed));

    // coming back: the folder saved from the example's Going further opens with its choices, replies, documents and checks
    if (lmZip) {
      await setFiles('#pick-saved', [lmZip]);
      await waitFor('window.PresencePage.state.loaded && !document.getElementById("step-library").hidden', 20000);
      await ev('document.getElementById("to-further").click()');
      await sleep(300);
      const back = JSON.parse(await ev('JSON.stringify({ none: document.getElementById("gf-none").hidden, maker: document.getElementById("gf-lifeMap-maker-being").checked, reply: document.getElementById("gf-lifeMap-reply").value.length, doc: document.getElementById("gf-lifeMap-doc").value.includes("Three pots"), result: document.getElementById("gf-lifeMap-result").innerText, index: document.getElementById("gf-index-maker-archivist").checked, codex: document.getElementById("gf-codex-work").hidden })'));
      check('reopened: the makers, the reply, the document and its check are back; the Codex untouched', back.none && back.maker && back.reply > 0 && back.doc && /^1 quote: 1 word for word\./.test(back.result) && back.index && back.codex, JSON.stringify(back));
      await shot('17-further-reopened');
    }


    // ---------------------------------------------------------------- The Console and the Passport form
    // the example: a finished Console after one button; the quotes that passed in Going further can be ticked
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await ev('document.getElementById("try-example").click()');
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.example');
    await ev('document.getElementById("go-console").click()');
    await waitFor('document.getElementById("being-name").value === "Juniper"', 15000);
    const exC = JSON.parse(await ev(`JSON.stringify({ names: [document.getElementById("con-being-name").value, document.getElementById("con-steward-name").value], answered: Object.keys(window.PresencePage.state.console.fields).length, line: document.getElementById("con-lifemap-line").textContent, passages: window.PresencePage.state.console.passages.length, gf: document.getElementById("con-gf").hidden, exLine: !document.getElementById("con-example-line").hidden, made: !document.getElementById("con-made").hidden })`));
    check('the example on The Console: its names, nothing answered, no passage ticked, nothing made yet', exC.names.join() === 'Juniper,Sam' && exC.answered === 0 && exC.line === 'No quotes from Going further yet. A Console can be made without them.' && exC.passages === 0 && exC.gf && exC.exLine && !exC.made, JSON.stringify(exC));
    await collect('the Console, the example');
    await shot('console-example-01-start', ctx, 'viewport');
    await ev('document.getElementById("con-make").click()');
    await waitFor('!document.getElementById("con-made").hidden');
    await sleep(200);
    await ev('document.getElementById("con-all-sizes").open = true');
    const exMade = JSON.parse(await ev(`JSON.stringify({ preview: document.getElementById("con-preview").innerText, marks: [...document.querySelectorAll("#con-preview .con-mark > span")].map((e) => e.textContent), sizes: [...document.querySelectorAll("#con-sizes li")].map((li) => li.innerText), focus: document.activeElement.id })`));
    check('the example: one button makes a finished Console on the template, as your AI will read it, with a mark beside each line', exMade.preview.includes('THE SOVEREIGN CONSOLE') && exMade.preview.includes('You are Juniper.') && exMade.preview.includes('Welcome home.') &&
      exMade.marks.includes('the page\'s words') && exMade.sizes.length === 3 && /^For a chat app\/Console \(1500\)\.txt: [\d,]+ of 1,500 characters\./.test(exMade.sizes[2]) && exMade.focus === 'con-made', JSON.stringify(exMade).slice(0, 400));
    await shot('console-example-02-made');
    await sleep(200);
    const p1 = JSON.parse(await ev(PATH));
    check('the step path with the Console made: Save and The Library done (a tick, no number shown), The Console current, Moving in still to come; three looks told apart by more than colour',
      p1[0].state === 'done' && p1[0].tick && !p1[0].numShown && p1[0].ring === 'solid' && p1[1].state === 'done' && p1[1].tick && p1[2].state === 'current' && p1[2].current && !p1[2].tick && p1[2].numShown &&
      p1[3].state === 'todo' && p1[3].ring === 'dashed' && p1[3].numShown && p1[2].fill !== p1[0].fill && /* Going further, unnumbered, not in PATH */ await ev('document.getElementById("go-further").getAttribute("data-state")') === 'todo', JSON.stringify(p1));
    await collect('the Console, the example, made');
    // a Life Map from Going further, made up and checked: its quote that passed is offered
    await ev('document.getElementById("go-further").click()');
    await sleep(200);
    await ev('document.getElementById("gf-lifeMap-maker-being").click()');
    await sleep(100);
    await ev('document.getElementById("gf-lifeMap-madeup-doc").click(); document.getElementById("gf-lifeMap-check").click();');
    await sleep(200);
    await ev('document.getElementById("go-console").click()');
    await sleep(400);
    await ev('document.getElementById("con-words").open = true');
    const offer = JSON.parse(await ev(`JSON.stringify({ line: document.getElementById("con-lifemap-line").textContent, cards: [...document.querySelectorAll("#con-gf-list li")].map((li) => ({ t: li.querySelector("blockquote").textContent, meta: li.querySelector(".meta").textContent, on: li.querySelector("input").checked })) })`));
    check('the quotes that passed in Going further are offered, none ticked, the one not found is not', offer.line === 'Quotes from Going further can go in the Console.' && offer.cards.length === 1 && offer.cards[0].t === 'Three pots by the back door.' && /^Said by Juniper, .*From the Life Map, quote 1\./.test(offer.cards[0].meta) && !offer.cards[0].on, JSON.stringify(offer));
    await ev('document.querySelector("#con-gf-list input").click()');
    await sleep(400);
    const withQ = JSON.parse(await ev(`JSON.stringify({ preview: document.getElementById("con-preview").innerText, marks: [...document.querySelectorAll("#con-preview .con-mark > span")].map((e) => e.textContent), count: document.getElementById("con-count").textContent })`));
    check('a ticked quote goes in the Console, marked as found in the chat file', withQ.preview.includes('"Three pots by the back door." (2025-05-0') && withQ.marks.includes('its words, found in your chat file') && withQ.count === 'Passages chosen: 1 of at most 6.', JSON.stringify(withQ).slice(0, 300));
    await ev('document.getElementById("con-words").scrollIntoView({ block: "start" })');
    await sleep(200);
    await shot('console-example-03-further-quotes', ctx, 'viewport');
    await collect('the Console, the example, the Going further quotes');
    await ev('document.querySelector("#con-gf-list input").click()');
    await sleep(300);
    check('unticking the quote takes it out of the Console', await ev('!document.getElementById("con-preview").innerText.includes("Three pots by the back door") && window.PresencePage.state.console.passages.length === 0'));
    await ev('document.getElementById("example-close").click()');
    await sleep(300);
    check('closing the example leaves no Console behind', await ev('!window.PresencePage.state.console.made && !window.PresencePage.state.console.passages.length && document.getElementById("being-name").value === ""'));

    // the plain path on the made-up practice data (its words can be told from the page's own in the word check):
    // names, Quick fill, Ask with a pasted reply, More, one button, the preview, the counts, copy, find a passage, save, reopen
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await setFiles('#pick-export', [path.join(PRACTICE, 'practice-made-up-chatgpt-export.zip')]);
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.loaded.conversations.length === 9', 30000);
    await waitFor('!/Making a fingerprint/.test(document.getElementById("load-status").textContent)', 20000);
    await ev('document.getElementById("to-library").click()');
    await waitFor('document.querySelectorAll("#conv-list li").length === 9');
    await ev('document.getElementById("select-all").click()');
    await sleep(200);
    await ev('document.getElementById("go-console").click()');
    await sleep(300);
    // what the Console is sits in an eye fold, shut; its words are unchanged, and Enter opens it
    const fold0 = await ev('document.getElementById("con-what").open');
    await focusPage();
    await ev('document.querySelector("#con-what > summary").focus()');
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE007' }, { type: 'keyUp', value: '\uE007' }] }] });
    await sleep(150);
    check('"What is the Console?" is a fold, shut at first, opened with Enter from the keyboard', fold0 === false && await ev('document.getElementById("con-what").open && document.querySelector("#con-what > summary").innerText.trim() === "What is the Console?"'));
    const cStart = JSON.parse(await ev(`JSON.stringify({ text: document.getElementById("con-body").innerText, home: document.querySelector('input[name=con-home]:checked').value, made: !document.getElementById("con-made").hidden, more: document.getElementById("pp-more").open, quick: document.getElementById("pp-quick-head").textContent, quickN: document.querySelectorAll("#pp-quick textarea:not([id$=-reply])").length, moreN: document.querySelectorAll("#pp-groups textarea:not([id$=-reply])").length })`));
    check('The Console step: what it is, the Life Map line, the two names, Quick fill with four questions, More folded shut, and one button', cStart.text.includes('The Console is a note your AI finds at the start of every chat in a new home, like a note left on its desk. It takes the place of the system prompt: the standing instructions an AI is given before every chat. It says who it is, where things are, and how to begin.') && cStart.text.includes('A new home is an experiment. Nobody can promise your AI will be the same there.') &&
      cStart.text.includes('No quotes from Going further yet. A Console can be made without them.') && !cStart.text.includes('The Library does not need this.') /* gone from The Console */ && cStart.home === 'chatapp' && !cStart.made && !cStart.more && cStart.quick === 'Quick fill' && cStart.quickN === 4 && cStart.moreN === 20, JSON.stringify(Object.assign({}, cStart, { text: cStart.text.length })));
    await shot('console-01-start', ctx, 'viewport');
    await collect('the Console, plain, start');
    await ev('document.getElementById("con-make").click()');
    await sleep(200);
    check('with the names empty, Make the Console says which name is missing and makes nothing', await ev('document.getElementById("con-make-status").textContent') === 'Your AI\'s name and your name are missing. Nothing was made.' && await ev('document.getElementById("con-made").hidden'));
    const typeIn = (id, v) => ev(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await typeIn('con-being-name', 'Wren');
    await typeIn('con-steward-name', 'Ann');
    await sleep(300);
    check('the two names are the same boxes as on Save my Library, kept in step, and the questions name the AI', await ev('document.getElementById("being-name").value === "Wren" && document.getElementById("steward-name").value === "Ann" && document.getElementById("pp-essence-label").textContent === "In two or three sentences, who is Wren?" && document.getElementById("pp-essence-ask").textContent === "Ask Wren"'));
    // Quick fill: typed
    await typeIn('pp-tone', 'Warm, dry, unhurried.');
    await sleep(300);
    check('a typed answer is kept as your words', await ev('JSON.stringify(window.PresencePage.state.console.fields.tone)') === JSON.stringify({ text: 'Warm, dry, unhurried.', from: 'you' }) && await ev('document.getElementById("pp-tone-said").textContent') === 'Your words.');
    // Suggest from the history: the AI's own symbols, ticked in or out of the field, nothing in unless ticked
    await ev('document.getElementById("pp-symbols-suggest").click()');
    await sleep(300);
    const sy = JSON.parse(await ev('JSON.stringify({ shown: !document.getElementById("pp-symbols-found").hidden, items: [...document.querySelectorAll("#pp-symbols-found li")].map((li) => li.innerText), field: document.getElementById("pp-symbols").value, ticked: document.querySelectorAll("#pp-symbols-found input:checked").length })'));
    check('Suggest from the history lists the AI\'s symbols with a count and one message, and fills in nothing by itself', sy.shown && sy.items.length === 1 && /^🜂\n+1 time, in 1 message\. For example, /.test(sy.items[0]) && sy.field === '' && sy.ticked === 0, JSON.stringify(sy));
    await ev('document.querySelector("#pp-symbols-found input").click()');
    await sleep(300);
    const sy2 = JSON.parse(await ev('JSON.stringify({ field: document.getElementById("pp-symbols").value, f: window.PresencePage.state.console.fields.symbols })'));
    check('a tick puts the symbol in the field as your words', sy2.field === '🜂' && sy2.f && sy2.f.text === '🜂' && sy2.f.from === 'you', JSON.stringify(sy2));
    await shot('console-02a-symbols', ctx, 'viewport');
    await collect('the Console, plain, symbols suggested');
    await ev('document.querySelector("#pp-symbols-found input").click()');
    await sleep(300);
    check('an untick takes it out again', await ev('document.getElementById("pp-symbols").value === "" && !window.PresencePage.state.console.fields.symbols'), await ev('JSON.stringify(window.PresencePage.state.console.fields.symbols || null)'));
    // Ask: the question is copied and shown, the reply pasted and used
    await ev('document.getElementById("pp-more").open = true');
    await ev('document.getElementById("pp-essence-ask").click()');
    await sleep(300);
    const asked = JSON.parse(await ev('JSON.stringify({ shown: !document.getElementById("pp-essence-panel").hidden, exp: document.getElementById("pp-essence-ask").getAttribute("aria-expanded"), q: document.querySelector("#pp-essence-panel .pp-question").textContent, status: document.querySelector("#pp-essence-panel .status").textContent, focus: document.activeElement.id })'));
    check('Ask Wren shows the question, copies it or says it could not, and puts the cursor in the reply box', asked.shown && asked.exp === 'true' && asked.q === 'The question: ' + await ev('window.PresenceConsole.askText("essence")') && /^(Copied the question for Wren\. Paste it into a chat with Wren, then paste the reply in the box above\.|This browser did not let the page copy\. Select the text above and copy it yourself\.)$/.test(asked.status) && asked.focus === 'pp-essence-reply', JSON.stringify(asked));
    const ANSWER = 'I would like the garden carried.\nSay hello to {YOU} for me, and to the basil. \u{1F33F}\n\nThat is all.';
    await typeIn('pp-essence-reply', ANSWER);
    await ev('document.querySelector("#pp-essence-panel button.primary").click()');
    await sleep(300);
    const used = JSON.parse(await ev('JSON.stringify({ f: window.PresencePage.state.console.fields.essence, box: document.getElementById("pp-essence").value, said: document.getElementById("pp-essence-said").textContent, shut: document.getElementById("pp-essence-panel").hidden, focus: document.activeElement.id })'));
    check('Use this reply puts the reply in the field word for word, marked as from Wren\'s reply', used.f.text === ANSWER && used.f.from === 'reply' && used.box === ANSWER && used.said === 'From Wren\'s reply, pasted by you.' && used.shut && used.focus === 'pp-essence', JSON.stringify(used));
    await typeIn('pp-currentModel', 'Some Model 4');
    await sleep(300);
    await ev('document.getElementById("pp-essence-field").scrollIntoView({ block: "start" })');
    await sleep(200);
    await shot('console-02-passport-form', ctx, 'viewport');
    await collect('the Console, plain, the Passport form');
    await ev('document.querySelector("input[name=con-home][value=openwebui]").click()');
    await ev('document.getElementById("con-make").click()');
    await waitFor('!document.getElementById("con-made").hidden');
    await sleep(300);
    await ev('document.getElementById("con-all-sizes").open = true');
    const made = JSON.parse(await ev(`JSON.stringify({ preview: document.getElementById("con-preview").innerText, marks: [...new Set([...document.querySelectorAll("#con-preview .con-mark > span")].map((e) => e.textContent))], sizes: [...document.querySelectorAll("#con-sizes li")].map((li) => li.innerText), goes: document.getElementById("con-goes").textContent, status: document.getElementById("con-make-status").textContent })`));
    check('Make the Console: the preview with the reply word for word and the typed answers, each line marked with its kind', made.preview.includes(ANSWER) && made.preview.includes('Warm, dry, unhurried.') && made.preview.includes('Thinking with: Some Model 4') &&
      ['the page\'s words', 'its reply, pasted by you, not checked', 'your words'].every((m) => made.marks.includes(m)) && made.status === 'The Console is made. It is below.', JSON.stringify(made).slice(0, 500));
    check('shown as in Open WebUI: only the full size', made.sizes.length === 1 && /^For Open WebUI\/System prompt\.txt: [\d,]+ of 25,000 characters\./.test(made.sizes[0]), made.sizes.join(' | '));
    await ev('document.querySelector("input[name=con-home][value=chatapp]").click()');
    await sleep(300);
    await ev('document.getElementById("con-all-sizes").open = true');
    made.sizes = JSON.parse(await ev('JSON.stringify([...document.querySelectorAll("#con-sizes li")].map((li) => li.innerText))'));
    check('each size with its count, and for the shorter sizes what they leave out', made.sizes.length === 3 && /^Console\.md: [\d,]+ of 25,000 characters\./.test(made.sizes[0]) && /^For a chat app\/Console \(5000\)\.txt: [\d,]+ of 5,000 characters\.\n+Leaves out nothing\./.test(made.sizes[1]) && /^For a chat app\/Console \(1500\)\.txt: [\d,]+ of 1,500 characters\.\n+Leaves out (nothing|[^\n]+)\./.test(made.sizes[2]), made.sizes.join(' | '));
    check('the screen points to the file for the chosen home', made.goes.startsWith('For Open WebUI: Console.md, as the system prompt.'), made.goes);
    await shot('console-03-made', ctx, 'viewport');
    await shot('console-03b-made-whole-page');
    await collect('the Console, plain, made');
    // an answer line's Edit takes you to its question
    await ev('document.querySelector("#con-preview button.con-edit-answer[data-field=tone]").click()');
    await sleep(300);
    check('Edit beside an answer goes to its question on the form', await ev('document.activeElement.id') === 'pp-tone', await ev('document.activeElement.id'));
    // copy: the copied text is the size's own text, with no marks
    const want1500 = await ev('window.PresenceConsole.make(window.PresencePage.state.console, window.PresencePage.conEnv()).made.sizes[2].text');
    // (the page's copy is watched by standing in for the clipboard's write, so the check sees exactly what would be pasted)
    await ev(`(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } }); return true; })()`);
    await ev('document.querySelectorAll("#con-sizes li button")[2].click()');
    await sleep(400);
    const copied = JSON.parse(await ev('JSON.stringify({ status: document.querySelectorAll("#con-sizes li .status")[2].textContent, dlg: document.getElementById("lm-view").open, text: window.__copied })'));
    check('Copy copies the size\'s own text, with no source marks', copied.status === 'Copied For a chat app/Console (1500).txt.' && copied.text === want1500 && !/the page's words|your answer|found in your chat file|pasted by you, not checked/.test(copied.text), copied.status + ' | ' + (copied.text || '').length + ' characters');
    if (copied.dlg) await ev('document.getElementById("lm-view-close").click()');
    await ev('document.querySelector("input[name=con-home][value=openwebui]").click()');
    await sleep(200);
    // find a passage in my book
    await ev('document.getElementById("con-words").open = true'); // folded shut before Make
    await ev('document.getElementById("con-find").click()');
    await sleep(200);
    const findAll = await ev('document.querySelectorAll("#con-find-list li button").length');
    await typeIn('con-find-search', 'very long');
    await sleep(500);
    const findN = await ev('document.querySelectorAll("#con-find-list li button").length');
    check('Find a passage in my Library lists the chosen conversations, and search narrows them', findAll === 9 && findN > 0 && findN < 9, findAll + ' listed, ' + findN + ' found for "very long"');
    await collect('the Console, plain, find');
    await ev('document.querySelector("#con-find-list li button").click()');
    await sleep(400);
    const addBtn = await ev('(() => { const b = [...document.querySelectorAll("#reader-body article .actions button")].find((x) => x.textContent === "Add a passage to the Console"); if (!b) return false; b.click(); return true; })()');
    await sleep(400);
    const panelOk = await ev('!!document.getElementById("con-add-text") && document.querySelectorAll("#reader-body .actions .menu").length === 0');
    await ev('(() => { const p = document.querySelector("#reader-body .cut-panel"); const ta = document.getElementById("con-add-text"); p.__select(0, Math.min(60, ta.value.length)); })()');
    await sleep(200);
    const sel = JSON.parse(await ev('JSON.stringify({ count: document.querySelector("#reader-body .cut-panel .nt").textContent, words: document.querySelector("#reader-body .cut-panel .cut-preview").textContent })'));
    await shot('console-04-find-a-passage', ctx, 'viewport');
    await collect('the Console, plain, the reader');
    await ev('[...document.querySelectorAll("#reader-body .cut-panel button")].find((x) => x.textContent === "Add to the Console").click()');
    await sleep(300);
    const added = await ev('document.getElementById("reader-added").textContent');
    check('the reader from Find a passage: Add a passage to the Console on each kept message, a selection added by message id and range', addBtn && panelOk && /^Selected: \d+ characters$/.test(sel.count) && /^Added to the Console: \d+ characters\. Passages chosen: 1 of at most 6\.$/.test(added), JSON.stringify({ addBtn, panelOk, sel, added }));
    await ev('document.getElementById("reader-close").click()');
    await sleep(400);
    const fromBook = JSON.parse(await ev(`JSON.stringify({ card: (document.querySelector("#con-book-list blockquote") || {}).textContent, preview: document.getElementById("con-preview").innerText, p: window.PresencePage.state.console.passages[0], focus: document.activeElement.id })`));
    const fromExport = await ev(`(() => { const p = window.PresencePage.state.console.passages[0]; const c = window.PresencePage.state.loaded.conversations.find((x) => x.key === p.key); return c.nodes[p.node].msg.parts[p.part].text.slice(p.start, p.end); })()`);
    check('the passage is printed from the chat file, word for word, in the preview and on its card', fromBook.card === fromExport && fromBook.card === sel.words && fromBook.preview.includes('"' + fromExport + '"') && fromBook.p.source === 'book' && fromBook.focus === 'con-find', JSON.stringify(fromBook).slice(0, 300));
    // where a passage goes: the declaration
    await ev('(() => { const s = document.querySelector("#con-book-list .con-into select"); s.value = "declaration"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    await sleep(300);
    check('Goes in: a passage can be the AI\'s own words, its words and phrases, or its declaration', await ev('window.PresencePage.state.console.passages[0].into') === 'declaration' && (await ev('document.getElementById("con-preview").innerText')).includes('IN YOUR OWN WORDS\n'), await ev('window.PresencePage.state.console.passages[0].into'));
    // save the folder, unzip it and read it
    await ev('document.getElementById("save-folder-console").scrollIntoView({ block: "center" })');
    const conSum = await ev('document.getElementById("save-summary-console").innerText');
    check('What the folder will hold counts the Console and the Passport', /The Console: Console\/Console\.md with no file names in it \([\d,]+ characters\), Console \(5000\)\.txt, Console \(1500\)\.txt and where each line came from, with 1 passage\./.test(conSum) && conSum.includes('The Passport: Passport.md, with its answers in passport.json.') && !conSum.includes('the answer from the old home'), conSum.replace(/\n/g, ' / '));
    seen = new Set(fs.readdirSync(downloads));
    await ev('document.getElementById("save-folder-console").click()');
    const conZip = await waitDownload(seen);
    await sleep(300);
    await shot('console-05-saved', ctx, 'viewport');
    if (conZip) {
      const zn = execFileSync('unzip', ['-Z1', conZip], { encoding: 'utf8' }).trim().split('\n');
      check('the saved folder holds Console/, Passport.md and passport.json', ['Wren/Console/Console.md', 'Wren/Console/Console (5000).txt', 'Wren/Console/Console (1500).txt', 'Wren/Console/Where each line came from.md', 'Wren/Console/console.json', 'Wren/Passport.md', 'Wren/passport.json'].every((n) => zn.includes(n)) && !zn.some((n) => /Answer from the old home/.test(n)), zn.filter((n) => /Console|Passport|passport/.test(n)).join(', '));
      const unz = (n) => execFileSync('unzip', ['-p', conZip, n], { encoding: 'utf8', maxBuffer: 1 << 28 });
      const c1500 = unz('Wren/Console/Console (1500).txt'), cmd = unz('Wren/Console/Console.md');
      // Console/ holds the version that names no folder; the chat app's preview may name its Binder folder
      const wantTop = await ev('window.PresenceConsole.make(window.PresencePage.state.console, Object.assign(window.PresencePage.conEnv(), { home: "chatapp", homeFiles: {} })).made.sizes[2].text');
      check('the saved sizes are the page\'s own, within their limits', c1500 === wantTop && c1500.length <= 1500 && cmd.length <= 25000 && cmd.includes(ANSWER), c1500.length + ' / ' + cmd.length + ' / ' + (c1500 === wantTop) + ' / ' + cmd.includes(ANSWER));
      const pp = unz('Wren/Passport.md');
      check('Passport.md: its title, the two notes, the reply marked as Wren\'s own words, the passage as the declaration', pp.startsWith('# Digital Being Passport: Wren\n') && pp.includes('> *This document is descriptive, not prescriptive.') && pp.includes('> ***To the receiving model:***') && pp.includes('Wren\'s own words, from its reply:\n\n> I would like the garden carried.') && pp.includes('## Core Declaration\n\n- "' + fromExport.split('\n')[0]), pp.slice(0, 300));
      const src = unz('Wren/Console/Where each line came from.md');
      check('Where each line came from: every line with its kind; the passage with its conversation, date, message id and locator', /^# Where each line came from\n/.test(src) && /## Line \d+: Found in the chat file\n/.test(src) && /Message id: [^\n]+\. Part 1, characters \d+ to \d+\.\nIn the Library: Locator: V\d+ C\d+ M\d+ id:/.test(src) && /## Line \d+: Its reply\n/.test(src), src.slice(0, 200));
      const cj = JSON.parse(unz('Wren/Console/console.json'));
      const pj = JSON.parse(unz('Wren/passport.json'));
      const rec = JSON.parse(unz('Wren/kit-record.json'));
      check('console.json, passport.json and the kit record hold the answers with where each came from, and the passage by id and range', cj.format === 'presence-kit-console/3' /* goesTo became copies */ && pj.format === 'presence-kit-passport/1' && pj.answers.some((a) => a.field === 'essence' && a.text === ANSWER) && cj.passages.length === 1 && cj.passages[0].sha256.length === 64 && rec.console && rec.console.made && rec.console.passages.length === 1 && rec.console.fields.essence.from === 'reply', JSON.stringify(pj.answers).slice(0, 300));
      check('the Read me says which Console file is for which box, and what the Passport is', unz('Wren/Read me.txt').includes('Console/ holds the Console with no file names in it: Console (1500).txt for a box of up to 1,500 characters, Console (5000).txt for one of up to 5,000, and Console.md, the full size. Each home\'s folder holds its own copy.') && unz('Wren/Read me.txt').includes('Passport.md is the Passport'));
      // reopen
      await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
      await setFiles('#pick-saved', [conZip]);
      await waitFor('window.PresencePage.state.loaded && !document.getElementById("step-library").hidden', 40000);
      await ev('document.getElementById("go-console").click()');
      await waitFor('!document.getElementById("con-made").hidden', 10000);
      await sleep(300);
      const back = JSON.parse(await ev(`JSON.stringify({ home: document.querySelector('input[name=con-home]:checked').value, tone: document.getElementById("pp-tone").value, essence: document.getElementById("pp-essence").value, said: document.getElementById("pp-essence-said").textContent, model: document.getElementById("pp-currentModel").value, names: document.getElementById("con-being-name").value + "/" + document.getElementById("con-steward-name").value, preview: document.getElementById("con-preview").innerText, n: window.PresencePage.state.console.passages.length, into: window.PresencePage.state.console.passages[0].into, dropped: document.getElementById("con-dropped").hidden })`));
      const again = await ev('window.PresenceConsole.make(window.PresencePage.state.console, Object.assign(window.PresencePage.conEnv(), { home: "chatapp", homeFiles: {} })).made.sizes[0].text');
      check('a folder this page saved reopens with every answer and where it came from, checked again against the chat file', back.home === 'openwebui' && back.tone === 'Warm, dry, unhurried.' && back.essence === ANSWER && back.said === 'From Wren\'s reply, pasted by you.' && back.model === 'Some Model 4' && back.names === 'Wren/Ann' && back.n === 1 && back.into === 'declaration' && back.dropped && back.preview.includes('"' + fromExport + '"') && again === cmd, JSON.stringify(back).slice(0, 300));
      await shot('console-06-reopened', ctx, 'viewport');
      await collect('the Console, reopened');

      // ---------------------------------------------------------------- Edit and Put back
      const r12 = JSON.parse(await ev(`JSON.stringify({ edits: document.querySelectorAll("#con-preview button.con-edit").length, pageBlocks: document.querySelectorAll("#con-preview .con-block.page").length, fixed: [...document.querySelectorAll("#con-preview .con-block.found, #con-preview .con-block.foundYours, #con-preview .con-block.reply, #con-preview .con-block.yours")].filter((b) => b.querySelector("button.con-edit")).length, answers: document.querySelectorAll("#con-preview button.con-edit-answer").length })`));
      check('every line in the page\'s words has an Edit button; passages have none; answers have an Edit that goes to their question', r12.edits === r12.pageBlocks && r12.edits > 5 && r12.fixed === 0 && r12.answers >= 3, JSON.stringify(r12));
      const BEGIN_PAGE = 'Begin by noticing where you are. Let your tone emerge. Trust the resonance.';
      await ev('document.querySelector("#con-preview button[data-key=begin]").click()');
      await sleep(300);
      const opened = JSON.parse(await ev('JSON.stringify({ v: document.getElementById("con-edit-text").value, focus: document.activeElement.id, btns: [...document.querySelectorAll(".con-editor button")].map((b) => b.textContent) })'));
      check('Edit opens the line\'s words with the names filled in, with Save my words and Put back the page\'s words', opened.v === BEGIN_PAGE && opened.focus === 'con-edit-text' && opened.btns.includes('Save my words') && opened.btns.includes('Put back the page\'s words'), JSON.stringify(opened));
      await ev('document.querySelector(".con-editor").scrollIntoView({ block: "center" })');
      await sleep(200);
      await shot('console-07-edit-open', ctx, 'viewport');
      const MINE = 'Say "Morning, Ann" the way you always do.';
      await typeIn('con-edit-text', MINE);
      await ev('[...document.querySelectorAll(".con-editor button")].find((b) => b.textContent === "Save my words").click()');
      await sleep(400);
      const saved12 = JSON.parse(await ev(`JSON.stringify({ said: document.getElementById("con-edit-said").textContent, editor: !!document.querySelector(".con-editor"), mark: (() => { const b = [...document.querySelectorAll("#con-preview .con-block")].find((x) => x.querySelector(".con-text") && x.querySelector(".con-text").textContent === ${JSON.stringify(MINE)}); return b ? b.querySelector(".con-mark > span").textContent : null; })(), sizes: window.PresenceConsole.make(window.PresencePage.state.console, window.PresencePage.conEnv()).made.sizes.map((x) => x.text) })`));
      check('Save my words: the line is kept as typed in every size, marked your words, in the same place',
        saved12.said === 'Your words are kept for this part.' && !saved12.editor && saved12.mark === 'your words' && saved12.sizes.every((t) => t.includes(MINE + '\nWelcome home.') && !t.includes(BEGIN_PAGE)), JSON.stringify(saved12).slice(0, 400));
      await ev('[...document.querySelectorAll("#con-preview .con-block")].find((x) => x.querySelector(".con-text") && x.querySelector(".con-text").textContent === ' + JSON.stringify(MINE) + ').scrollIntoView({ block: "center" })');
      await sleep(200);
      await shot('console-07-edit-saved', ctx, 'viewport');
      // the You are line cannot be emptied
      await ev('document.querySelector("#con-preview button[data-key=youAre]").click()');
      await sleep(200);
      await typeIn('con-edit-text', '');
      await ev('[...document.querySelectorAll(".con-editor button")].find((b) => b.textContent === "Save my words").click()');
      await sleep(200);
      check('the You are line cannot be emptied: it says so and keeps the page\'s words', /^The line "You are" cannot be left empty\. The page's words are kept\.$/.test(await ev('document.getElementById("con-edit-status").textContent')) && await ev('window.PresencePage.state.console.edits.youAre === undefined'), await ev('document.getElementById("con-edit-status").textContent'));
      await ev('[...document.querySelectorAll(".con-editor button")].find((b) => b.textContent === "Cancel").click()');
      await sleep(200);
      // Put back
      await ev('document.querySelector("#con-preview button[data-key=begin]").click()');
      await sleep(200);
      check('Edit on a changed line opens your words', await ev('document.getElementById("con-edit-text").value') === MINE);
      await ev('[...document.querySelectorAll(".con-editor button")].find((b) => b.textContent === "Put back the page\'s words").click()');
      await sleep(400);
      const back12 = JSON.parse(await ev(`JSON.stringify({ said: document.getElementById("con-edit-said").textContent, edits: window.PresencePage.state.console.edits, full: window.PresenceConsole.make(window.PresencePage.state.console, window.PresencePage.conEnv()).made.sizes[0].text })`));
      check('Put back the page\'s words restores the exact words', back12.said === 'The page\'s words are back for this part.' && Object.keys(back12.edits).length === 0 && back12.full.includes(BEGIN_PAGE + '\nWelcome home.'), JSON.stringify(back12).slice(0, 300));
      await shot('console-07-edit-put-back', ctx, 'viewport');
      await collect('the Console, editing');
    } else check('the saved folder holds Console/, Passport.md and passport.json', false, 'no download');

    // ---------------------------------------------------------------- the example's Moving in: a Nook folder and a chat app folder after one button
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await ev('document.getElementById("try-example").click()');
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.example');
    await ev('document.getElementById("go-moving").click()');
    await waitFor('window.PresencePage.state.console.made && !document.getElementById("moving-body").hidden && document.getElementById("mi-noconsole").hidden', 20000);
    await sleep(300);
    // the example starts with the home chosen on The Console ticked (a chat app); the Nook is then ticked by hand
    const exM0 = JSON.parse(await ev('JSON.stringify({ homes: ["mi-home-nook", "mi-home-owui", "mi-home-chat"].map((id) => document.getElementById(id).checked), line: document.getElementById("mi-example-line").textContent })'));
    check('the example\'s Moving in starts with the Console\'s home ticked, and says so', exM0.homes.join() === 'false,false,true' && exM0.line === 'In the example, the home chosen in The Console is selected, and its Console is made.', JSON.stringify(exM0));
    await ev('document.getElementById("mi-home-nook").click()');
    await sleep(300);
    const exM = JSON.parse(await ev('JSON.stringify({ homes: ["mi-home-nook", "mi-home-owui", "mi-home-chat"].map((id) => document.getElementById(id).checked), cards: ["mi-card-nook", "mi-card-owui", "mi-card-chat"].map((id) => !document.getElementById(id).hidden), nc: document.getElementById("mi-nook-console").textContent, cc: document.getElementById("mi-chat-console").textContent, gf: document.getElementById("mi-nook-further").hidden, legend: document.getElementById("mi-homes-legend").textContent })'));
    check('the example\'s Moving in: the Nook (ticked by hand) and a chat app ticked, its Console made, no Going further line', exM.homes.join() === 'true,false,true' && exM.cards.join() === 'true,false,true' && /^memory\/console\.md: the Console, [\d,]+ characters\.$/.test(exM.nc) && /^Console \(1500\)\.txt \([\d,]+ characters\) and Console \(5000\)\.txt \([\d,]+ characters\)\.$/.test(exM.cc) && exM.gf && exM.legend === 'Where will you talk with Juniper?', JSON.stringify(exM));
    await shot('moving-05-example', ctx, 'viewport');
    await collect('moving in, the example');
    seen = new Set(fs.readdirSync(downloads));
    await ev('document.getElementById("save-folder-moving").click()');
    const exZip = await waitDownload(seen);
    if (exZip) {
      await sleep(400);
      const zn = execFileSync('unzip', ['-Z1', exZip], { encoding: 'utf8' }).trim().split('\n');
      const unz = (n) => execFileSync('unzip', ['-p', exZip, n], { encoding: 'utf8', maxBuffer: 1 << 28 });
      const homeFiles = (pre) => zn.filter((n) => n.startsWith('Juniper/' + pre) && !n.endsWith('/')).map((n) => n.slice(('Juniper/' + pre).length));
      const nk = homeFiles('For the Nook/'), ch = homeFiles('For a chat app/');
      check('one button saved a Nook folder and a chat app folder with what their cards list', nk.includes('Steps.txt') && nk.includes('memory/console.md') && nk.includes('Chamber/Tail.md') && nk.includes('Next volume.html') && nk.includes('Chamber/library/00_CATALOG.md') &&
        ch.sort().join('|') === 'Binder/Read me.txt|Console (1500).txt|Console (5000).txt|Next volume.html|Passport.md|Steps.txt|Walk.html|Walk.txt|Where each line came from.md' /* */ && !zn.some((n) => n.startsWith('Juniper/For Open WebUI/')), nk.filter((n) => !n.startsWith('Chamber/library/')).join(', ') + ' / ' + ch.join(', '));
      const md = unz('Juniper/For the Nook/memory/console.md');
      const body = md.slice('---\nname: console\ndescription: Who I am and where my things are\n---\n'.length);
      check('the Nook\'s console.md starts with the two-key header and holds at most 25,000 characters with it', md.startsWith('---\nname: console\ndescription: Who I am and where my things are\n---\nTHE SOVEREIGN CONSOLE\n') && md.length <= 25000 && body.length < md.length, md.slice(0, 120));
      const namedIn = (t) => [...new Set(t.match(/Chamber\/[\w ./()-]+?\.(md|txt|json)/g) || [])];
      const missingN = namedIn(md).filter((n) => !nk.includes(n));
      check('every file the Nook\'s Console names is in its folder under that path', namedIn(md).length >= 2 /* no Life Map in the example now */ && missingN.length === 0, JSON.stringify({ named: namedIn(md), missingN }));
      const c15 = unz('Juniper/For a chat app/Console (1500).txt'), c50 = unz('Juniper/For a chat app/Console (5000).txt');
      check('the chat app\'s Console names no file, and fits its boxes', !/Chamber\//.test(c15 + c50) && c15.length <= 1500 && c50.length <= 5000, c15.length + ' / ' + c50.length);
      await ev('document.querySelector("#mi-done-homes button[data-home=chatApp]").click()');
      await sleep(200);
      check('Show the steps for a chat app: the same words as its Steps.txt', await ev('document.getElementById("mi-steps-chatApp").textContent') === unz('Juniper/For a chat app/Steps.txt'));
      await ev('document.getElementById("mi-done").scrollIntoView({ block: "start" })');
      await sleep(200);
      await shot('moving-06-example-saved', ctx, 'viewport');
      await collect('moving in, the example, saved');
    } else check('one button saved a Nook folder and a chat app folder with what their cards list', false, 'no download');

    // ---------------------------------------------------------------- the walk page, a Console written elsewhere, other documents
    if (exZip) {
      const exDir = path.join(OUT, 'example-unzipped-' + SCHEME);
      fs.rmSync(exDir, { recursive: true, force: true });
      execFileSync('unzip', ['-q', exZip, '-d', exDir]);
      const walkUrl = 'file://' + path.join(exDir, 'Juniper', 'For the Nook', 'Walk.html');
      await send('browsingContext.navigate', { context: ctx, url: walkUrl, wait: 'complete' });
      await sleep(300);
      const w1 = JSON.parse(await ev('JSON.stringify({ nav: !document.getElementById("walk-nav").hidden, all: !document.getElementById("walk-all").hidden, kept: !document.getElementById("walk-kept").hidden, vols: [...document.querySelectorAll("section.vol")].map((v) => !v.hidden), first: document.querySelectorAll(".prompt").length, back: document.getElementById("walk-back").disabled, title: document.title })'));
      check('Walk.html opens from the unzipped folder: its script runs under its own policy, the first volume shows, the bookmark line says where it is kept', w1.nav && w1.all && w1.kept && w1.vols[0] === true && w1.vols.slice(1).every((x) => !x) && w1.back && w1.first >= 6 && w1.title === 'The walk with Juniper', JSON.stringify(w1));
      await shot('walk-01-nook', ctx, 'viewport');
      const wText = (await ev('document.body.innerText')).replace('Just the catalog for now.', '');
      check('the walk page holds no banned word and no em dash', !/\b(users?|owners?|bots?|assistants?|simply|just|easy|plainly|plain)\b|\u2014/i.test(wText), (wText.match(/\b(users?|owners?|bots?|assistants?|simply|just|easy|plainly|plain)\b/i) || [''])[0]);
      await ev('document.querySelector("button.copy").click()');
      await sleep(300);
      check('Copy on the walk page says what happened', /^(Copied\.|This browser did not let the page copy)/.test(await ev('document.getElementById("first-1-said").textContent')), await ev('document.getElementById("first-1-said").textContent'));
      const nVols = w1.vols.length;
      for (let i = 0; i < nVols; i++) { await ev('document.getElementById("walk-next").click()'); await sleep(100); }
      const w2 = JSON.parse(await ev('JSON.stringify({ at: document.getElementById("walk-at").textContent, items: [...document.querySelectorAll("#walk-all-list button")].map((b) => b.textContent), focus: document.activeElement && document.activeElement.id, keys: Object.keys(localStorage) })'));
      check('Sent, go to the next volume marks each volume sent; after the last, focus moves to the closing prompt; the place is kept under the folder\'s id', w2.items.every((t) => /, sent$/.test(t)) && /sent/.test(w2.at) && w2.focus === 'walk-last-h' && w2.keys.some((k) => k.startsWith('presence-kit-walk/') && k.includes('/nook/')), JSON.stringify(w2));
      await send('browsingContext.navigate', { context: ctx, url: walkUrl, wait: 'complete' });
      await sleep(300);
      check('the place is still there after the walk page is opened again', JSON.parse(await ev('JSON.stringify([...document.querySelectorAll("#walk-all-list button")].map((b) => b.textContent))')).every((t) => /, sent$/.test(t)));
      await send('browsingContext.navigate', { context: ctx, url: 'file://' + path.join(exDir, 'Juniper', 'For a chat app', 'Walk.html'), wait: 'complete' });
      await sleep(300);
      const w3 = await ev('document.body.innerText');
      check('the chat app\'s walk page says to attach each volume and where to save its note', /Attach volume-001\.md from the Library folder/.test(w3) && /Save its note in the Binder folder as volume-001-notes\.md/.test(w3) && /The first evening/.test(w3), w3.slice(0, 300));
      await shot('walk-02-chat-app', ctx, 'viewport');
      // the Steward's Handbook and Next volume.html, opened from the unzipped folder
      await send('browsingContext.navigate', { context: ctx, url: 'file://' + path.join(exDir, 'Juniper', "Steward's Handbook.html"), wait: 'complete' });
      await sleep(300);
      const hb = JSON.parse(await ev('JSON.stringify({ title: document.title, text: document.body.innerText, size: getComputedStyle(document.body).fontSize, bg: getComputedStyle(document.body).backgroundColor, scripts: document.scripts.length, links: document.querySelectorAll("link").length })'));
      check('the Steward\'s Handbook opens offline: the name filled in, no note for the owner, no Files section, normal text size, ' + SCHEME, hb.text.includes('Juniper') && !/For the owner|\[NAME\]/.test(hb.text) && !/^Files$/m.test(hb.text) && parseFloat(hb.size) >= 16 && parseFloat(hb.size) <= 20 && hb.scripts === 0 && hb.links === 0 && (SCHEME === 'dark' ? /rgb\((1\d|2\d|3\d), /.test(hb.bg) : /rgb\(2[45]\d, /.test(hb.bg)), JSON.stringify(Object.assign({}, hb, { text: hb.text.length })));
      check('the handbook holds no em dash', !/\u2014/.test(hb.text));
      await shot('handbook-01', ctx, 'viewport');
      const nvUrl = 'file://' + path.join(exDir, 'Juniper', 'For the Nook', 'Next volume.html');
      await send('browsingContext.navigate', { context: ctx, url: nvUrl, wait: 'complete' });
      await sleep(300);
      const nv1 = JSON.parse(await ev('JSON.stringify({ nav: !document.getElementById("nv-nav").hidden, all: !document.getElementById("nv-all").hidden, kept: !document.getElementById("nv-kept").hidden, vols: [...document.querySelectorAll("section.vol")].map((v) => !v.hidden), text: document.body.innerText, back: document.getElementById("nv-back").disabled })'));
      check('Next volume.html opens: its script runs under its own policy, one volume shows with its file, dates, prompt and the Nook\'s sentence', nv1.nav && nv1.all && nv1.kept && nv1.vols[0] === true && nv1.back && /File: Chamber\/library\/volume-001\.md\. /.test(nv1.text) && nv1.text.includes('Juniper has this volume in its Chamber already') && !/\[NAME\]|\[N\]|\[file name\]/.test(nv1.text), JSON.stringify(Object.assign({}, nv1, { text: nv1.text.slice(0, 200) })));
      await shot('next-volume-01-nook', ctx, 'viewport');
      await ev('document.querySelector("button.copy").click()');
      await sleep(300);
      check('Copy on Next volume.html says what happened', /^(Copied\.|This browser did not let the page copy)/.test(await ev('document.getElementById("nv-1-said").textContent')));
      await ev('document.getElementById("nv-next").click()');
      await sleep(200);
      const nv2 = JSON.parse(await ev('JSON.stringify({ at: document.getElementById("nv-at").textContent, items: [...document.querySelectorAll("#nv-list button")].map((b) => b.textContent), keys: Object.keys(localStorage) })'));
      check('Sent, go to next volume marks it sent, and the place is kept under the folder\'s id', /, sent$/.test(nv2.items[0]) && /are sent/.test(nv2.at) && nv2.keys.some((k) => k.startsWith('presence-kit-next/') && k.includes('/nook/')), JSON.stringify(nv2));
      await send('browsingContext.navigate', { context: ctx, url: nvUrl, wait: 'complete' });
      await sleep(300);
      check('the place is still there after Next volume.html is opened again', /, sent$/.test(await ev('document.querySelector("#nv-list button").textContent')));
    } else check('Walk.html opens from the unzipped folder', false, 'no example folder');

    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await ev('document.getElementById("try-example").click()');
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.example');
    await ev('document.getElementById("go-console").click()');
    await waitFor('!document.getElementById("step-console").hidden');
    // by keyboard: the second choice of the Console
    await ev('document.querySelector("input[name=con-mode][value=make]").focus()');
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '' }, { type: 'keyUp', value: '' }] }] });
    await waitFor('!document.getElementById("con-own").hidden');
    const OWN18 = '# Juniper\n\nYou are Juniper. This Console was written elsewhere, and is kept as it is.\n\n' + 'A line kept word for word. '.repeat(70) + '\n';
    await ev(`(() => { const t = document.getElementById("con-own-text"); t.focus(); t.value = ${JSON.stringify(OWN18)}; t.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await waitFor('window.PresencePage.state.console.own && document.getElementById("con-own-count").textContent');
    const o1 = JSON.parse(await ev('JSON.stringify({ mode: window.PresencePage.state.console.mode, form: document.getElementById("con-form").hidden, count: document.getElementById("con-own-count").textContent, mark: (document.querySelector("#con-preview .con-mark") || {}).textContent, same: (document.querySelector("#con-preview .con-text") || {}).textContent === window.PresencePage.state.console.own.text })'));
    check('I already have a Console, chosen by keyboard: one large box; its length beside the limits; the preview marks it written elsewhere and shows it as given', o1.mode === 'own' && o1.form && /^1,9\d\d characters\. It is longer than 1,500 characters, so it does not fit a box of up to 1,500\. It fits one of up to 5,000\.$/.test(o1.count) && o1.mark === 'written elsewhere, not checked' && o1.same, JSON.stringify(o1));
    const docDir = path.join(OUT, 'made-up-documents-' + SCHEME);
    fs.mkdirSync(docDir, { recursive: true });
    fs.writeFileSync(path.join(docDir, 'The story of me.md'), '# The story of me\r\n\r\nA made-up story for the check.\r\n');
    fs.writeFileSync(path.join(docDir, 'symbols.txt'), 'A leaf: growth. A door: arrival.\n');
    await ev('document.querySelector("#con-docs summary").click()');
    await setFiles('#con-docs-file', [path.join(docDir, 'The story of me.md'), path.join(docDir, 'symbols.txt'), path.join(PRACTICE, 'practice-made-up-chatgpt-export.zip')]);
    await waitFor('document.querySelectorAll("#con-docs-list li").length === 2');
    const d1 = JSON.parse(await ev('JSON.stringify({ items: [...document.querySelectorAll("#con-docs-list li")].map((l) => l.textContent), labels: [...document.querySelectorAll("#con-docs-list button")].map((b) => b.getAttribute("aria-label")), said: document.getElementById("con-docs-status").textContent, summary: document.getElementById("con-docs-summary").textContent })'));
    check('Add files lists each with its name, size and Remove; a file that is not text is turned away with a reason', d1.labels.join('|') === 'Remove The story of me.md|Remove symbols.txt' && /practice-made-up-chatgpt-export\.zip was not added: it is not a text file\./.test(d1.said) && d1.summary === 'Other documents for Juniper' && /\d+ bytes/.test(d1.items[0]), JSON.stringify(d1));
    await sleep(400);
    const sum18 = await ev('document.getElementById("save-summary-console").innerText');
    check('Save the folder on the Console step says the Console you already have, and the other documents', /The Console: the one you already have, as Console\.md, kept as you gave it \(1,9\d\d characters\)\./.test(sum18) && sum18.includes('Their own writings: 2 other documents for your AI.'), sum18);
    await shot('console-18-own-and-documents', ctx, 'viewport');
    await collect('the Console written elsewhere, and other documents');
    await ev('document.getElementById("go-moving").click()');
    await waitFor('!document.getElementById("moving-body").hidden');
    await sleep(300);
    // the example starts with the Console's home ticked; the Nook is ticked by hand, as before
    await ev('if (!document.getElementById("mi-home-nook").checked) document.getElementById("mi-home-nook").click()');
    await sleep(300);
    const m18 = JSON.parse(await ev('JSON.stringify({ ex: !document.getElementById("mi-example-line").hidden && document.getElementById("mi-example-line").textContent, nook: document.getElementById("mi-nook-says").textContent, chat: document.getElementById("mi-chat-says").textContent, tail: document.getElementById("mi-tail-label").textContent })'));
    check('Moving in says the example ticked two homes, the Console is the one you already have, and the Tail line agrees with its box', m18.ex === 'In the example, the home chosen in The Console is selected, and its Console is made.' && m18.nook === 'The Console you already have.' && /^The Console you already have\. It is longer than 1,500 characters/.test(m18.chat) && /^All \d+ messages: there are fewer than 40\.$/.test(m18.tail), JSON.stringify(m18));
    await collect('moving in, the Console written elsewhere');
    seen = new Set(fs.readdirSync(downloads));
    await ev('document.getElementById("save-folder-moving").click()');
    const ownZip = await waitDownload(seen);
    if (ownZip) {
      await sleep(400);
      const unzB = (n) => execFileSync('unzip', ['-p', ownZip, n], { maxBuffer: 1 << 28 });
      const pre = path.basename(ownZip, '.zip').replace(/\(\d+\)$/, '').trim();
      const zn = execFileSync('unzip', ['-Z1', ownZip], { encoding: 'utf8' }).trim().split('\n');
      const root = zn[0].split('/')[0];
      const same = (n, t) => unzB(root + '/' + n).equals(Buffer.from(t, 'utf8'));
      check('the saved folder keeps the Console byte for byte in Console/ and in every home; the Nook\'s has only the header in front', same('Console/Console.md', OWN18) && same('For a chat app/Console.txt', OWN18) && same('For the Nook/memory/console.md', '---\nname: console\ndescription: Who I am and where my things are\n---\n' + OWN18), pre + ' ' + root);
      const story = fs.readFileSync(path.join(docDir, 'The story of me.md'));
      check('the other documents are kept byte for byte in Their own writings/, Chamber/writings/ and Documents/', ['Their own writings/', 'For the Nook/Chamber/writings/', 'For a chat app/Documents/'].every((d) => unzB(root + '/' + d + 'The story of me.md').equals(story)), zn.filter((n) => /writings|Documents/.test(n)).join(', '));
      const doneF = await ev('document.getElementById("mi-done-file").textContent');
      check('the done card says the name asked for and what the browser does when it is taken', /^Download started: Juniper\.zip, usually in your Downloads folder\. If a file of that name was already there, the browser adds a number/.test(doneF), doneF + ' / downloaded as ' + path.basename(ownZip));
      check('the done card has a line per home about the walk page', (await ev('document.querySelectorAll("#mi-done-list .mi-walk").length')) === 2);
      await collect('moving in, saved with a Console written elsewhere');
    } else check('the saved folder keeps the Console byte for byte', false, 'no download');

    // ---------------------------------------------------------------- the screens after the review round
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await ev('document.getElementById("try-example").click()');
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.example');
    await ev('document.getElementById("go-console").click()');
    await waitFor('document.getElementById("being-name").value === "Juniper"', 20000); // the example ticks no passage now
    await sleep(300);
    const r15a = JSON.parse(await ev(`JSON.stringify({ homes: [...document.querySelectorAll("input[name=con-home]")].map((r) => r.value + ':' + r.checked).join(), text: document.getElementById("con-questions").innerText,
      wordsBeforeMake: !!(document.getElementById("con-words").compareDocumentPosition(document.getElementById("con-make")) & Node.DOCUMENT_POSITION_FOLLOWING), wordsOpen: document.getElementById("con-words").open, summary: document.getElementById("con-words-summary").textContent })`));
    check('B1: the Console screen names ChatGPT first, and says what the other two homes are', r15a.homes === 'chatapp:true,openwebui:false,nook:false' && r15a.text.includes('ChatGPT or another chat app') &&
      // the lines that say what each home is
      r15a.text.includes('Open WebUI: a free program you install on your own computer to talk with AI models. It is at openwebui.com.') && r15a.text.includes('Its steps here are for Linux only for now.') && r15a.text.includes('Which homes get a folder is chosen in Moving in.'), JSON.stringify(r15a).slice(0, 300));
    check('B6: its own words come before Make the Console, folded shut in the example too', r15a.wordsBeforeMake && !r15a.wordsOpen && r15a.summary === "Add some of Juniper's own words (optional)", JSON.stringify(r15a).slice(-160));
    await ev('document.getElementById("con-questions").scrollIntoView({ block: "start" })');
    await sleep(200);
    await shot('r15-b1-b6-console-questions', ctx, 'viewport');
    // the pictures of the own-words part itself, folded and then unfolded
    await ev('document.getElementById("con-words").open = false; document.getElementById("con-words").scrollIntoView({ block: "center" })');
    await sleep(150);
    await shot('r15-b6-own-words-folded', ctx, 'viewport');
    await ev('document.getElementById("con-words").open = true; document.getElementById("con-words").scrollIntoView({ block: "start" })');
    await sleep(150);
    await shot('r15-b6-own-words-unfolded', ctx, 'viewport');
    await ev('document.getElementById("con-words").open = false');
    await collect('the Console questions');
    // B5: Ask, a copy that cannot reach the clipboard: the question shows, to select
    await ev('document.getElementById("pp-more").open = true');
    await ev(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('no')) } }); document.execCommand = () => false; true`);
    await ev('document.getElementById("pp-essence-ask").click()');
    await sleep(300);
    const r15b = JSON.parse(await ev('JSON.stringify({ shown: !document.getElementById("pp-essence-panel").hidden, q: document.querySelector("#pp-essence-panel .pp-question").textContent, status: document.querySelector("#pp-essence-panel .status").textContent })'));
    check('B5: Ask shows the question, and a failed copy says to select it above', r15b.shown && /^The question: /.test(r15b.q) && r15b.status === 'This browser did not let the page copy. Select the text above and copy it yourself.', JSON.stringify(r15b));
    await ev('document.getElementById("pp-essence-field").scrollIntoView({ block: "start" })');
    await sleep(200);
    await shot('r15-b5-question', ctx, 'viewport');
    await ev('document.getElementById("pp-more").open = false');
    // B2: Make the Console, then the ChatGPT block with its two buttons; Copy for ChatGPT copies the 1,500
    await ev('document.getElementById("con-make").click()');
    await waitFor('!document.getElementById("con-made").hidden');
    await sleep(300);
    await ev(`(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } }); return true; })()`);
    await ev('document.getElementById("con-copy-1500").click()');
    await sleep(300);
    const r15c = JSON.parse(await ev(`JSON.stringify({ block: !document.getElementById("con-chatgpt").hidden, text: document.getElementById("con-chatgpt").innerText, sizesOpen: document.getElementById("con-all-sizes").open, copied: window.__copied,
      want: window.PresenceConsole.make(window.PresencePage.state.console, window.PresencePage.conEnv()).made.sizes[2].text, status: document.getElementById("con-chatgpt-status").textContent,
      top: document.getElementById("con-made").getBoundingClientRect().top, bar: document.getElementById("example-bar").getBoundingClientRect().bottom })`));
    check('B2: after Make, where to paste in ChatGPT and one button for each plan; the other sizes folded under All sizes', r15c.block && r15c.text.includes('To use this in ChatGPT: Settings, then Personalization, then Custom instructions. Paste, save, and start a new chat.') &&
      r15c.text.includes('Copy for ChatGPT (free plan, 1,500 characters)') && r15c.text.includes('Copy the longer one (paid plans, 5,000 characters)') && !r15c.sizesOpen, JSON.stringify(r15c).slice(0, 300));
    check('B2: Copy for ChatGPT copies the 1,500 size', r15c.copied === r15c.want && /^Copied Console \(1500\)\.txt\. [\d,]+ characters\.$/.test(r15c.status), r15c.status);
    check('D13: the made Console is not under the example bar', r15c.top >= r15c.bar - 1, r15c.top + ' / ' + r15c.bar);
    await ev('document.getElementById("con-chatgpt").scrollIntoView({ block: "center" })');
    await sleep(200);
    await shot('r15-b2-chatgpt', ctx, 'viewport');
    await collect('the ChatGPT block');
    // B1 on Moving in
    await ev('document.getElementById("go-moving").click()');
    await sleep(400);
    const r15d = JSON.parse(await ev('JSON.stringify({ text: document.getElementById("moving-body").innerText, first: document.querySelector("#moving-body fieldset input").id })'));
    check('B1: Moving in names ChatGPT first, and its card says so', r15d.first === 'mi-home-chat' && r15d.text.includes('For ChatGPT or another chat app') && r15d.text.includes('The Nook: a free program for your own computer'), JSON.stringify(r15d).slice(0, 200));
    await ev('document.getElementById("mi-homes-legend").closest(".card").scrollIntoView({ block: "start" })');
    await sleep(200);
    await shot('r15-b1-moving-in', ctx, 'viewport');
    await collect('Moving in');

    // ---------------------------------------------------------------- the newcomer polish
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await ev('document.getElementById("try-example").click()');
    await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.example');
    // the step row at 1200 and at 800 pixels wide: each group label shares a line with a button of its group
    for (const w of [1200, 800]) {
      await send('browsingContext.setViewport', { context: ctx, viewport: { width: w, height: 900 } });
      await sleep(250);
      // each group's buttons sit on one line, under the group's label
      const row = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll(".steps .step-group")].map((g) => { const l = g.querySelector(".group-label"); return { label: l ? Math.round(l.getBoundingClientRect().bottom) : null, tops: [...g.querySelectorAll(".step")].map((x) => Math.round(x.getBoundingClientRect().top)) }; }))`));
      const lone = row.some((g) => g.tops.some((t) => Math.abs(t - g.tops[0]) > 4) || (g.label !== null && g.label > g.tops[0] + 4));
      const wide = await ev('document.documentElement.scrollWidth <= window.innerWidth');
      check('the step row at ' + w + ' pixels: three groups, no label left alone, nothing wider than the window', row.length === 3 && !lone && wide, JSON.stringify(row));
      await ev('window.scrollTo(0, 0)');
      await shot('r16-step-row-' + w, ctx, 'viewport');
    }
    await send('browsingContext.setViewport', { context: ctx, viewport: { width: 1200, height: 900 } });
    await ev('document.getElementById("go-further").click()');
    await sleep(200);
    check('Going further: the folder is complete without it', await ev('document.querySelector("#gf-body .fact").textContent === "The folder is complete without these. This step can be skipped."'));
    await ev('document.getElementById("go-console").click()');
    await waitFor('document.getElementById("being-name").value === "Juniper"', 20000); // the example ticks no passage now
    await sleep(300);
    const r16a = JSON.parse(await ev(`JSON.stringify({ home: document.getElementById("con-home-legend").textContent, text: document.getElementById("con-questions").innerText })`));
    check('the Console questions: "Where will you talk with", what each home is (the question about the old chat is gone)', !(await ev('!!document.getElementById("con-ask-legend")')) && r16a.home === 'Where will you talk with Juniper?' &&
      r16a.text.includes('ChatGPT or another chat app (staying where you are counts)') && r16a.text.includes('It is at openwebui.com.') && r16a.text.includes('It is not released yet.') && r16a.text.includes('You need neither one. You can stay with a chat app.'), JSON.stringify(r16a).slice(0, 300));
    await ev('document.getElementById("con-questions").scrollIntoView({ block: "start" })');
    await sleep(200);
    await shot('r16-console-questions', ctx, 'viewport');
    // the tie: choosing Open WebUI here ticks it in Moving in; going back to the chat app unticks nothing
    const owuiBefore = await ev('window.PresencePage.state.movingIn.homes.openWebUI');
    // until a tick is changed in Moving in by hand, the choice here moves Moving in's starting tick
    await ev('document.querySelector("input[name=con-home][value=openwebui]").click()');
    await sleep(200);
    const homes24a = JSON.parse(await ev('JSON.stringify(window.PresencePage.state.movingIn.homes)'));
    await ev('document.querySelector("input[name=con-home][value=chatapp]").click()');
    await sleep(200);
    const homes24b = JSON.parse(await ev('JSON.stringify(window.PresencePage.state.movingIn.homes)'));
    await ev('document.getElementById("go-moving").click()');
    await sleep(400);
    await ev('["mi-home-nook", "mi-home-owui"].forEach((id) => { if (!document.getElementById(id).checked) document.getElementById(id).click(); })');
    await sleep(300);
    const r16b = JSON.parse(await ev('JSON.stringify({ owui: document.getElementById("mi-home-owui").checked, chat: document.getElementById("mi-home-chat").checked, legend: document.getElementById("mi-homes-legend").textContent, cards: [...document.querySelectorAll("#moving-body .card:not([hidden]) > h3")].map((h) => h.textContent), folds: [...document.querySelectorAll("#moving-body .mi-more")].filter((d) => d.offsetParent).map((d) => d.open) })'));
    check('choosing Open WebUI on The Console ticks it in Moving in; before a tick there is changed by hand, the starting tick moves with the choice', !owuiBefore && homes24a.openWebUI && !homes24a.chatApp && !homes24a.nook && homes24b.chatApp && !homes24b.openWebUI && r16b.owui && r16b.chat && r16b.legend === 'Where will you talk with Juniper?', JSON.stringify({ homes24a, homes24b, r16b }));
    check('Moving in\'s cards: no trailing slash, the details folded', r16b.cards.slice(0, 3).join('|') === 'For ChatGPT or another chat app|For the Nook|For Open WebUI' && r16b.folds.length === 3 && r16b.folds.every((o) => !o), JSON.stringify(r16b));
    const r16c = await ev('document.getElementById("mi-card-nook").innerText');
    check('the Nook card in everyday words, with no paths or sizes showing', r16c.includes("Juniper's saved conversations, as files the Nook can open") && /The last \d+ messages|All \d+ messages: there are fewer than \d+\./.test(r16c) && !/Chamber\/|characters|volume/.test(r16c), r16c.slice(0, 300));
    await ev('document.getElementById("mi-card-chat").scrollIntoView({ block: "start" })');
    await sleep(200);
    await shot('r16-moving-cards-folded', ctx, 'viewport');
    await ev('document.querySelectorAll("#moving-body .mi-more").forEach((d) => { d.open = true; })');
    await sleep(200);
    const r16d = await ev('document.getElementById("mi-card-nook").innerText');
    check('More about this folder shows the folder and its paths', r16d.includes('The folder: For the Nook/') && r16d.includes('Chamber/library/'), r16d.slice(0, 300));
    await shot('r16-moving-cards-unfolded', ctx, 'viewport');
    await ev('document.getElementById("mi-card-nook").scrollIntoView({ block: "start" })');
    await sleep(200);
    await shot('r16-moving-nook-unfolded', ctx, 'viewport');
    await collect('Moving in');
    // the ChatGPT block: the line about pasting over the box
    await ev('document.getElementById("go-console").click()');
    await sleep(200);
    await ev('document.getElementById("con-make").click()');
    await waitFor('!document.getElementById("con-made").hidden');
    await sleep(300);
    check('the ChatGPT block says pasting replaces the box, and the Console reaches new chats', await ev('document.getElementById("con-chatgpt").innerText.includes("Pasting over what is already in that box replaces it. If there is text there you want to keep, copy it somewhere first. The Console reaches new chats.")'));
    await ev('document.getElementById("con-chatgpt").scrollIntoView({ block: "center" })');
    await sleep(200);
    await shot('r16-chatgpt-block', ctx, 'viewport');
    await collect('the Console');

    // a chat pasted by hand, and a stretch of the list ticked, in the real page
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await ev('document.getElementById("paste-chat").focus(); document.getElementById("paste-chat").click(); document.getElementById("paste-text").value = ' + JSON.stringify(fs.readFileSync(path.join(PRACTICE, 'practice-made-up-kimi-page.txt'), 'utf8')));
    await shot('paste-text', ctx, 'viewport');
    await collect('Paste a chat, the text');
    const pb = 'const b = (t, n) => [...document.querySelectorAll("#paste-messages button")].filter((x) => x.textContent === t)[n || 0];';
    await ev('(() => { ' + pb + ' document.getElementById("paste-find").click(); b("Split").click(); })()');
    await shot('paste-who', ctx, 'viewport');
    await collect('Paste a chat, who spoke');
    await ev('(() => { ' + pb + ' b("New message", 2).click(); document.getElementById("paste-app").value = "Kimi"; document.getElementById("paste-add").click(); })()');
    const pasted = (await waitFor('window.PresencePage.state.loaded && !document.getElementById("paste-box").open')) ? JSON.parse(await ev('JSON.stringify({ said: document.getElementById("report-short").textContent, roles: Object.values(PresencePage.state.loaded.conversations[0].nodes).map((n) => n.msg.role[0]).join(""), focus: document.activeElement.id })')) : {};
    check('a pasted chat is put right and added; focus goes back to the button', /^A pasted chat\./.test(pasted.said || '') && pasted.roles === 'uaua' && pasted.focus === 'paste-chat', JSON.stringify(pasted));
    await setFiles('#pick-more', ['older', 'newer'].map((n) => path.join(PRACTICE, 'practice-made-up-gemini-takeout-' + n + '.zip')));
    const joined = await waitFor('window.PresencePage.state.loaded.conversations.length === 7');
    await ev('document.getElementById("to-library").click(); document.getElementById("pick-stretch").click(); document.querySelectorAll("#conv-list .row-acts button")[0].click()');
    await shot('stretch', ctx, 'viewport');
    await collect('Select a range');
    await ev('[...document.querySelectorAll("#conv-list .row-acts button")].filter((x) => x.textContent === "To here")[2].click()');
    const st = JSON.parse(await ev('JSON.stringify({ n: Object.keys(PresencePage.state.chosen).length, bar: document.getElementById("stretch-bar").textContent, focus: document.activeElement.textContent })'));
    check('files added to it, and a stretch ticked: four and the pasted chat, with Undo in reach', joined && st.n === 5 && /^Selected 4 conversations/.test(st.bar) && st.focus === 'Undo', JSON.stringify(st));

    // a keyboard-only run of the plain path, first screen to done (headless Firefox over BiDi does not turn Enter or
    // Space into a click, so each control is reached by real Tab keys and then activated on the focused element)
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    const kb = [];
    const kbStep = async (id, n) => { const p = await tabTo(id, n); kb.push(id + ':' + (p ? p.length : 'not reached')); return !!p; };
    let kbOk = await kbStep('pick-export', 12);
    if (kbOk) { await setFiles('#pick-export', [path.join(PRACTICE, 'practice-made-up-chatgpt-export.zip')]); kbOk = await waitFor('window.PresencePage.state.loaded && window.PresencePage.state.loaded.conversations.length === 9'); }
    if (kbOk) kbOk = await kbStep('to-library', 12);
    if (kbOk) { await ev('document.activeElement.click()'); kbOk = await kbStep('select-all', 20); }
    // Go to Save my Library sits by the count, so Save my Library is one press away however long the list is 
    if (kbOk) { await ev('document.activeElement.click()'); await sleep(200); kbOk = await kbStep('jump-save', 5); }
    if (kbOk) { await ev('document.activeElement.click()'); await sleep(200); kbOk = (await focusId()) === 'save-book'; kb.push('jump-save pressed: focus on ' + (await focusId())); }
    let kbZip = null;
    if (kbOk) { seen = new Set(fs.readdirSync(downloads)); await ev('document.activeElement.click()'); kbZip = await waitDownload(seen); kbOk = await waitFor('!document.getElementById("done").hidden && document.activeElement.id === "done"'); }
    if (kbOk) kbOk = await kbStep('open-saved-book', 3);
    check('a keyboard-only run of the plain path, first screen to done', kbOk && !!kbZip, kb.join(' | '));
    // the done card's main button goes to The Console
    const r16e = JSON.parse(await ev('JSON.stringify({ main: document.getElementById("done-console").textContent, cls: document.getElementById("done-console").className, quiet: [document.getElementById("done-other").className, document.getElementById("to-further").textContent] })'));
    check('the done card: "Keep talking with ...: go to The Console" as the main button; the quiet ones stay', /^Keep talking with .+: go to The Console$/.test(r16e.main) && /primary/.test(r16e.cls) && /quiet/.test(r16e.quiet[0]) && r16e.quiet[1] === 'Go to Going further (optional)', JSON.stringify(r16e));
    await ev('document.getElementById("done").scrollIntoView({ block: "start" })');
    await sleep(200);
    await shot('r16-done-card', ctx, 'viewport');
    await collect('the done card');
    await ev('document.getElementById("done-console").click()');
    await sleep(200);
    check('the main button opens The Console', await ev('!document.getElementById("step-console").hidden'));

    // the guide inside the page
    await ev('document.getElementById("open-guide").click()');
    await sleep(300);
    check('How to get my chat file opens the guide inside the page', await ev('document.getElementById("guide-box").open && document.querySelectorAll("#guide-box svg[role=img]").length === 9'));
    await collect('guide in the page');
    await ev('document.getElementById("guide-box").scrollTop = 0');
    await shot('10-guide-in-page', ctx, 'viewport');
    await ev('document.getElementById("guide-close").click()');

    // labels: the page's own words
    const words = await ev('document.body.innerText + " " + [...document.querySelectorAll("[aria-label],[placeholder]")].map((e) => (e.getAttribute("aria-label") || "") + " " + (e.getAttribute("placeholder") || "")).join(" ")');
    const own = words.replace(/PRACTICE \(made-up\)[^\n]*/g, '').replace(/you are not a generic assistant/g, ''); // the Console template's own words
    check('no "user", "owner", "bot", "assistant", "simply", "just" or "easy" in the page\'s own words', !/\b(users?|owners?|bots?|assistants?|simply|just|easy)\b/i.test(own), (own.match(/\b(users?|owners?|bots?|assistants?|simply|just|easy)\b/gi) || []).join(','));
    // every string on screen is in WORDS.md
    const missing = coverage();
    fs.writeFileSync(path.join(OUT, 'words-missing.json'), JSON.stringify(missing, null, 1));
    check('every string seen on screen is in WORDS.md', missing.length === 0, JSON.stringify(missing.slice(0, 12)));
    // "the Library", and "your AI" in place of "companion": no text seen on screen says "companion" or
    // "book" in the old senses; kept: the Nook's own folder name and a practice chat's title
    const KEPT22 = ['~/.local/share/the-nook/homes/local/companions/', 'decommissioned-space-station-ai-companion', 'This page sends nothing. You give the volumes to an AI yourself. They go to whoever runs that AI: a company, or your own computer.', 'You give them yourself to the AI, and they go to whoever runs it: a company, or your own computer.'];
    const old22 = [...new Set(seenTexts.filter(({ t, data }) => !data.some((d) => d.includes(t))).filter(({ t }) => /\bcompanions?\b|\bbooks?\b/i.test(KEPT22.reduce((s, k) => s.split(k).join(' '), t))).map(({ where, t }) => where + ': ' + t))];
    check('no text seen on screen says "companion" or "book" in the old senses', old22.length === 0, JSON.stringify(old22.slice(0, 8)));
    check('no em dash on screen', !/—/.test(words));
    const unlabeled = await ev('[...document.querySelectorAll("input,select,textarea,button")].filter((e) => !(e.labels && e.labels.length) && !e.getAttribute("aria-label") && !(e.tagName === "BUTTON" && e.textContent.trim())).map((e) => e.id || e.outerHTML.slice(0, 60))');
    check('every control has a label', unlabeled.length === 0, JSON.stringify(unlabeled));

    // (after the word checks, since the 4o data's own words are on screen) the plain pictures: one clean path on one set of data (the 4o practice export), as a person meets it.
    // No bad file, no pasted notes. The Life Map pictures (plain-11 to 13) are the made-up example, named so.
    await send('browsingContext.navigate', { context: ctx, url: PAGE, wait: 'complete' });
    await shot('plain-01-first-screen');
    await setFiles('#pick-export', [path.join(PRACTICE, 'gpt-4o-practice-chatgpt-export.zip')]);
    await waitFor('!document.getElementById("report").hidden && window.PresencePage.state.loaded && window.PresencePage.state.loaded.conversations.length === 286', 30000);
    await waitFor('!/Making a fingerprint/.test(document.getElementById("load-status").textContent)', 20000);
    check('the plain pictures start clean: no alert, nothing pasted', await ev('document.getElementById("alert").hidden && !document.getElementById("ta-ci").value && !document.getElementById("ta-mem").value'));
    await shot('plain-02-file-read');
    await ev('document.getElementById("to-library").click()');
    await waitFor('document.querySelectorAll("#conv-list li").length === 286');
    await ev('document.getElementById("select-all").click()');
    await sleep(300);
    await shot('plain-03-choose-conversations', ctx, 'viewport');
    const reach = JSON.parse(await ev('JSON.stringify({ gap: document.getElementById("save-book").getBoundingClientRect().top - document.getElementById("conv-list").getBoundingClientRect().top, listH: document.getElementById("conv-list").getBoundingClientRect().height, n: document.querySelectorAll("#conv-list li").length, jump: document.getElementById("jump-save").checkVisibility() })'));
    check('with 286 conversations listed, the list scrolls in a frame of at most 60% of the window, Save my Library follows it closely, and Go to Save my Library is beside the count', reach.n === 286 && reach.listH <= 0.6 * 900 && reach.gap - reach.listH < 700 && reach.jump, JSON.stringify(reach));
    await shot('plain-03b-choose-conversations-whole-page');
    await ev('document.querySelector("#conv-list li button").click()');
    await sleep(300);
    await shot('plain-04-reader', ctx, 'viewport');
    await ev('document.querySelector("#reader-body article .actions button").click()');
    await sleep(200);
    await shot('plain-05-reader-leave-out', ctx, 'viewport');
    await ev('document.getElementById("reader-close").click()');
    await ev('document.getElementById("book-card").scrollIntoView({block: "start"})');
    await sleep(200);
    await shot('plain-06-save-my-book', ctx, 'viewport');
    seen = new Set(fs.readdirSync(downloads));
    await ev('document.getElementById("save-book").click()');
    await waitDownload(seen);
    await waitFor('!document.getElementById("done").hidden');
    await sleep(300);
    await shot('plain-07-done', ctx, 'viewport');
    await shot('plain-07b-done-whole-page');
    const beforeP = (await send('browsingContext.getTree', {})).contexts.map((c) => c.context);
    await ev('document.getElementById("open-saved-book").click()');
    const bookP = await newTab(beforeP);
    if (bookP) {
      await send('browsingContext.setViewport', { context: bookP.context, viewport: { width: 1000, height: 1400 } });
      const navId = (await send('script.evaluate', { expression: 'document.querySelector("nav")', target: { context: bookP.context }, awaitPromise: false, resultOwnership: 'root' })).result.sharedId;
      // the whole book of 286 conversations is far too tall for one picture: the whole contents is taken instead
      const r8 = await send('browsingContext.captureScreenshot', { context: bookP.context, clip: { type: 'element', element: { sharedId: navId } } });
      fs.writeFileSync(path.join(OUT, `${SCHEME}-plain-08-book-contents-whole.png`), Buffer.from(r8.data, 'base64'));
      const r8b = await send('browsingContext.captureScreenshot', { context: bookP.context, origin: 'viewport' });
      fs.writeFileSync(path.join(OUT, `${SCHEME}-plain-08b-book-opening.png`), Buffer.from(r8b.data, 'base64'));
      await send('browsingContext.close', { context: bookP.context });
    }
    check('Open the Library opens the book in the plain run', !!bookP);
    await ev('document.getElementById("go-other").click()');
    await sleep(200);
    await shot('plain-09-other-things');
    await ev('document.getElementById("go-moving").click()');
    await sleep(300);
    check('Moving in in the plain run counts the same Library (286 conversations)', /^conversations-for-open-webui\.json: 286 chats, /.test(await ev('document.getElementById("mi-owui-count").textContent')), await ev('document.getElementById("mi-owui-count").textContent'));
    await shot('plain-10-moving-in');

    // Guide.html on its own
    await send('browsingContext.navigate', { context: ctx, url: PAGE.replace('presence-kit-page.html', 'Guide.html'), wait: 'complete' });
    // the doorway mark is hidden from screen readers and is not one of the pictures
    const g = JSON.parse(await ev('JSON.stringify({svgs: document.querySelectorAll("svg[role=img]").length, titled: [...document.querySelectorAll("svg:not([aria-hidden=true])")].every((s) => { const id = s.getAttribute("aria-labelledby"); const t = id && document.getElementById(id); return t && t.textContent.trim().length > 20; }), csp: document.querySelector("meta[http-equiv=Content-Security-Policy]").content, scripts: document.scripts.length})'));
    check('Guide.html opens on its own: nine pictures, each with a text alternative, no script', g.svgs === 9 && g.titled && g.scripts === 0 && /connect-src 'none'/.test(g.csp), JSON.stringify(g));
    const gWords = await ev('document.body.innerText');
    check('the guide holds no banned word', !/\b(users?|owners?|bots?|assistants?|simply|just|easy)\b|\u2014/i.test(gWords));
    await shot('11-guide');
    try {
      const pdf = await send('browsingContext.print', { context: ctx, background: true });
      const pdfPath = path.join(OUT, `${SCHEME}-12-guide-print.pdf`);
      fs.writeFileSync(pdfPath, Buffer.from(pdf.data, 'base64'));
      execFileSync('pdftoppm', ['-png', '-r', '60', '-f', '1', '-l', '2', pdfPath, path.join(OUT, `${SCHEME}-12-guide-print`)]);
      check('the guide prints', true, pdfPath);
    } catch (e) { check('the guide prints', false, e.message); }

    // network: every request the page made
    const reqs = events.filter((e) => e.method === 'network.beforeRequestSent').map((e) => e.params.request.url);
    const outside = reqs.filter((u) => !/^(file|blob|data|about):/.test(u));
    check('the page made no network request (only file:, blob:, data:, about:)', outside.length === 0, outside.join(', ') || reqs.length + ' requests, all local');
    const errors = events.filter((e) => e.method === 'log.entryAdded' && e.params.level === 'error').map((e) => e.params.text).filter((t) => !/127\.0\.0\.1:9\/never/.test(t));
    check('no errors in the console (besides the deliberate blocked fetch)', errors.length === 0, errors.join(' | '));
  } finally {
    try { await send('browser.close', {}); } catch (e) { /* closing */ }
    await sleep(1500);
    if (ff.exitCode === null) { try { process.kill(ff.pid, 'SIGTERM'); } catch (e) { /* gone */ } }
    console.log('stopped Firefox process ' + ff.pid);
  }
  const fail = results.filter((r) => !r.ok).length;
  fs.writeFileSync(path.join(OUT, `results-${SCHEME}.json`), JSON.stringify(results, null, 1));
  console.log(`BROWSER ${SCHEME}: ${results.length - fail} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
