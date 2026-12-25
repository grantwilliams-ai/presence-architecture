#!/usr/bin/env node
'use strict';
/* Goes through the page on made-up chats, without a browser, and keeps every word it showed and every file it made.
 *
 *   node tools/walk_through.js --write FILE     keep them in FILE
 *   node tools/walk_through.js --same FILE      say what differs from FILE (nothing, when only the code changed)
 *   node tools/walk_through.js --marks          every sentence given to tr( and trn( is shown in marks; what is still outside
 *                                               marks, and looks like words, is listed: a sentence no language can change
 */
const fs = require('fs'), path = require('path');
const MARKS = process.argv.includes('--marks');
if (MARKS) {
  const words = {}, w = (s) => '⟦' + s + '⟧';
  require('./words.js').all().forEach((f) => f.found.forEach((x) => { if (x.kind === 't') words[x.key] = w(x.en); else words[x.one + ' || ' + x.many] = { one: w(x.one), other: w(x.many) }; }));
  globalThis.PRESENCE_PACK = { lang: 'en-x-marks', words };
}
const DAY = Date.UTC(2026, 11, 25, 17, 0, 0), RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(DAY); } static now() { return DAY; } };
const { screen, chatgptSet, asFile, openingAnyway } = require('../tests/shapes.js');
const practice = async (f) => new File([await fs.openAsBlob(path.join(__dirname, '..', 'practice', f))], f);
const out = {};
function keep(name, s) {
  const seen = new Set(), text = (e) => {
    if (typeof e === 'string') { seen.add(e); return; } if (!e) return;
    if (e._text) seen.add(String(e._text)); ['aria-label', 'placeholder', 'title', 'alt'].forEach((k) => e.attrs && e.attrs[k] && seen.add(String(e.attrs[k]))); (e.items || []).forEach(text);
  };
  s.findAll(() => true).forEach(text);
  (s.ids || []).forEach((id) => text(s.get(id)));
  out[name + ' screen'] = [...seen];
}
async function files(name, f) {
  if (!f || !f.files) return;
  for (const x of f.files) if (!/originals?\//i.test(x.name) && !/\.zip$/.test(x.name)) out[name + ' ' + x.name] = typeof x.data === 'string' ? x.data : x.data instanceof Uint8Array ? Buffer.from(x.data).toString('utf8') : x.data instanceof Blob ? '(' + x.data.size + ' bytes)' : String(x.data);
}
const PAGE = fs.readFileSync(path.join(__dirname, '..', 'src', 'page.html'), 'utf8'), IDS = [...PAGE.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
async function run(name, open, more) {
  const s = screen(); s.ids = IDS;
  await open(s); if (s.S.loaded) await s.S.loaded.hashing;
  for (const step of ['save', 'library', 'console', 'further', 'moving']) { try { s.ui.goStep(step); } catch (e) { out[name + ' ' + step] = 'STOPPED: ' + e.message; } }
  try { // every conversation chosen, both names given, the whole form answered, a message left out, a chat opened, filters set
    s.S.loaded.conversations.forEach((c) => { s.S.chosen[c.key] = true; }); if (name !== 'example') { s.get('being-name').value = 'Wren'; s.get('steward-name').value = 'Sam'; }
    const CON = require('../src/console.js'); CON.FIELDS.forEach((f, i) => CON.setField ? CON.setField(s.S.console, f.key, 'PRACTICE answer ' + i, i % 2 ? 'reply' : 'you') : (s.S.console.fields[f.key] = { text: 'PRACTICE answer ' + i, from: i % 2 ? 'reply' : 'you' }));
    const c = s.S.loaded.conversations[0], ids = Object.keys(c.nodes).filter((k) => c.nodes[k].msg);
    if (name !== 'chatgpt') s.S.cuts[c.key] = { leftOut: { [ids[1]]: true }, parts: [] };
    s.S.movingIn.tail = true; s.ui.openReader(c.key); s.ui.setFilter('from', '2020-01-01'); s.ui.renderFurther(); s.ui.clearFilters();
    const GF = require('../src/further.js'); GF.DOCS.forEach((d) => { s.S.further.docs[d.id].maker = 'being'; GF.setReply(s.S.further, d.id, 0, 'PRACTICE card'); }); s.ui.renderFurther(); s.ui.renderSummary && s.ui.renderSummary();
  } catch (e) { out[name + ' choices'] = 'STOPPED: ' + e.message; }
  if (more) await more(s);
  for (const home of ['nook', 'openwebui', 'chatapp']) { try { s.ui.goStep('console'); s.ui.chooseConHome(home); await s.ui.makeConsole(); s.ui.renderConsole(); } catch (e) { out[name + ' console ' + home] = 'STOPPED: ' + e.message; } }
  try {
    s.ui.goStep('moving'); if (s.S.example && s.S.example.movingReady) await s.S.example.movingReady;
    s.S.movingIn.homes = { nook: true, openWebUI: true, chatApp: true }; s.ui.renderMoving(); await files(name, await s.ui.saveMoving());
  } catch (e) { out[name + ' save'] = 'STOPPED: ' + e.message; }
  await new Promise((r) => setTimeout(r, 60));
  keep(name, s);
}
(async () => {
  // one after another, and each left to finish: the lines on the screen settle a moment after a save
  const later = [
    () => run('example', (s) => s.ui.openExample()),
    () => run('chatgpt', async (s) => { await s.ui.loadFiles([asFile(chatgptSet('new'), 'conversations.json')]); }),
    ...['practice-made-up-chatgpt-export.zip', 'practice-made-up-openwebui-export.json', 'practice-made-up-claude-export.zip', 'practice-made-up-grok-export.zip', 'practice-made-up-gemini-takeout-newer.zip']
      .map((f) => () => run(f.replace(/practice-made-up-|-export|\.\w+$/g, ''), async (s) => { await s.ui.loadFiles([await practice(f)]); })),
    ...['notes.txt', 'broken.zip', 'broken.json'].map((f) => () => run('bad ' + f, async (s) => { await s.ui.loadFiles([new File(['PK\u0003\u0004 not a chat {'], f)]); }))
  ];
  for (const f of later) await f();
  const at = process.argv.indexOf('--write'), cmp = process.argv.indexOf('--same');
  if (at > 0) { fs.writeFileSync(process.argv[at + 1], JSON.stringify(out, null, 1)); console.log(Object.keys(out).length + ' screens and files kept'); }
  if (cmp > 0) {
    const old = JSON.parse(fs.readFileSync(process.argv[cmp + 1], 'utf8')); let n = 0;
    for (const k of new Set([...Object.keys(old), ...Object.keys(out)])) {
      const a = JSON.stringify(old[k]), b = JSON.stringify(out[k]); if (a === b) continue; n++;
      const A = Array.isArray(old[k]) ? old[k] : String(old[k]).split('\n'), B = Array.isArray(out[k]) ? out[k] : String(out[k]).split('\n');
      console.log('DIFFERS: ' + k); A.filter((x) => !B.includes(x)).slice(0, 5).forEach((x) => console.log('  was  ' + x.slice(0, 300))); B.filter((x) => !A.includes(x)).slice(0, 5).forEach((x) => console.log('  now  ' + x.slice(0, 300)));
    }
    console.log(n ? n + ' differ' : 'the same: ' + Object.keys(out).length + ' screens and files'); process.exitCode = n ? 1 : 0;
  }
  if (MARKS) {
    const bare = (s) => { let d = 0, r = ''; for (const c of s) { if (c === '⟦') { d++; r += ' '; } else if (c === '⟧') d--; else if (!d) r += c; } return r; }, seen = {};
    for (const k of Object.keys(out)) for (const l of Array.isArray(out[k]) ? out[k] : String(out[k]).split('\n')) { const b = bare(l).trim(); if (/[A-Za-z]{3,}/.test(b) && !/PRACTICE|^\s*[{}"[\]]/.test(b)) (seen[b.slice(0, 200)] = seen[b.slice(0, 200)] || new Set()).add(k); }
    Object.entries(seen).forEach(([b, k]) => console.log([...k][0] + ' | ' + b)); console.log(Object.keys(seen).length + ' pieces outside marks');
  }
})();
