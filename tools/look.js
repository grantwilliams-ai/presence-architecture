#!/usr/bin/env node
'use strict';
/* Pictures of the page in one language, in a headless Chromium of its own, to look at with one's own eyes.
 *   node tools/look.js es OUTFOLDER [page.html]     the example, step by step, wide and phone; says what runs past the edge of the screen */
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const [, , lang, out, file] = process.argv, base = path.join(os.homedir(), '.cache/ms-playwright');
const chrome = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).map((d) => path.join(base, d, 'chrome-linux64/chrome')).filter(fs.existsSync).pop();
const url = 'file://' + path.resolve(file || path.join(__dirname, '../dist/presence-kit-page.html')) + '?lang=' + lang;
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-look-')), p = spawn(chrome, ['--headless=new', '--user-data-dir=' + dir, '--remote-debugging-port=0', '--no-first-run', '--disable-background-networking', '--hide-scrollbars', '--force-prefers-reduced-motion', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const ws = await new Promise((ok) => { let b = ''; p.stderr.on('data', (d) => { b += d; const m = /ws:\/\/\S+/.exec(b); if (m) ok(m[0]); }); });
  const s = new WebSocket(ws); await new Promise((ok) => { s.onopen = ok; });
  let n = 0; const wait = {}; s.onmessage = (e) => { const m = JSON.parse(e.data); if (wait[m.id]) { wait[m.id](m); delete wait[m.id]; } };
  const send = (method, params, sessionId) => new Promise((ok) => { const id = ++n; wait[id] = ok; s.send(JSON.stringify({ id, method, params: params || {}, sessionId })); });
  const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' }), { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, sessionId); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    for (const [look, w] of [['wide', 1200], ['phone', 390]]) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
      await send('Page.navigate', { url }, sessionId); await pause(900);
      const shot = async (name) => {
        await pause(250);
        const over = await ev(`JSON.stringify([...document.querySelectorAll('main *, header *, body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.visually-hidden, [hidden], svg') && (r.right > innerWidth + 1 || r.left < -1); }).slice(0, 5).map((e) => (e.id || e.className || e.tagName) + ': ' + e.textContent.trim().slice(0, 60)))`);
        if (over !== '[]') console.log(look, name, 'past the edge', over);
        const h = Math.min(6500, await ev('document.documentElement.scrollHeight'));
        const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } }, sessionId);
        fs.writeFileSync(path.join(out, look + '-' + name + '.png'), Buffer.from(r.result.data, 'base64'));
      };
      await shot('1-first');
      if (look === 'wide') { await ev("document.getElementById('open-guide').click()"); await pause(200); await ev("document.getElementById('guide-close').click()"); }
      await ev("document.getElementById('try-example').click()"); await pause(700); await shot('2-found');
      for (const [i, k] of ['library', 'console', 'moving', 'further', 'other'].entries()) {
        await ev(`document.getElementById('go-${k}').click()`); await pause(500);
        if (k === 'console') await ev("document.querySelectorAll('#con-make')[0].click()");
        await ev("document.querySelectorAll('details').forEach((d) => { if (d.offsetParent) d.open = true; })"); await shot((i + 3) + '-' + k);
      }
      fs.writeFileSync(path.join(out, look + '-words.txt'), await ev('document.body.innerText'));
    }
  } finally { p.kill(); await pause(300); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
