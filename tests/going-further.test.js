'use strict';
/* Tests: Going further (Volume Index, Life Map, Codex), the Steward's Handbook, Next volume.html, and symbols
   suggested from the history. The quote check is tried against real sample outputs, kept in tests/fixtures/. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../src/core.js');
const H = require('./helpers.js');
const GF = require('../src/further.js');
const HB = require('../src/handbook.js');
const LM = require('../src/lifemap.js');
const CON = require('../src/console.js');
const T = require('../src/texts.js');
const { screen } = require('./shapes.js');

const FIXTURES = path.join(__dirname, 'fixtures');
const sample = (dir, who, file) => fs.readFileSync(path.join(FIXTURES, dir, who, file), 'utf8');
const NAMES = { being: 'Wren', steward: 'Ana' };

let practice = null;
async function practiceLib() {
  if (practice) return practice;
  const L = await C.loadExport([await H.practiceFile('gpt-4o-practice-chatgpt-export.zip')]);
  const opts = { chosen: L.conversations.map((c) => c.key), beingName: 'Wren', stewardName: 'Ana', timeZone: 'America/New_York', volumeSize: 30000 };
  practice = { L, opts, lib: C.makeLibrary(L.conversations, opts) };
  return practice;
}

/* ------------------------------------------------------------------ the quote check */

test('the quote check gives the numbers of the real sample outputs', async () => {
  const { lib } = await practiceLib();
  const got = {};
  for (const [dir, file] of [['life-map', 'Life Map.md'], ['codex', 'Codex.md'], ['index', 'Volume Index.md']]) {
    for (const who of ['archivist', 'being']) {
      const ch = GF.checkText(sample(dir, who, file), lib);
      got[dir + ' ' + who] = [ch.quotes.length, ch.exact, ch.spacing, ch.notFound, ch.noLocator, ch.locators.missing.length];
    }
  }
  const want = [got['life-map archivist'], got['life-map being']].map((x) => x[0]).sort((a, b) => b - a);
  assert.deepEqual(want, [29, 16], 'life map: 29 and 16 quotes');
  for (const k of ['life-map archivist', 'life-map being']) assert.equal(got[k][1], got[k][0], k + ': all word for word');
  const codex = [got['codex archivist'], got['codex being']].sort((a, b) => b[0] - a[0]);
  assert.deepEqual(codex[0], [42, 39, 3, 0, 0, 0], 'codex: 42 with 3 spacing-only');
  assert.deepEqual(codex[1], [34, 33, 0, 1, 0, 0], 'codex: 34 with 1 not found');
  for (const k of ['index archivist', 'index being']) assert.deepEqual(got[k], [14, 14, 0, 0, 0, 0], k);
});

test('a quote not found is listed with the words near it; the Locators cited are counted', async () => {
  const { lib } = await practiceLib();
  const texts = ['archivist', 'being'].map((w) => sample('codex', w, 'Codex.md'));
  const ch = texts.map((t) => GF.checkText(t, lib)).find((c) => c.notFound === 1);
  const bad = GF.failed(ch);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].result, 'notFound');
  assert.ok(bad[0].nearby && bad[0].nearby.says.length > 0, 'nearby text');
  assert.ok(ch.locators.cited > 0 && ch.locators.missing.length === 0);
  const rep = GF.report(ch).join('\n');
  assert.match(rep, /34 quotes: 33 word for word and 1 not found\./);
  assert.ok(!/—/.test(rep));
});

test('a Locator that names no message, and a block that cannot be read, are said', async () => {
  const { lib } = await practiceLib();
  const ch = GF.checkText('QUOTE\nSome words.\nLocator: V999 C9999 M9999 id:nothing\nEND QUOTE\n\nQUOTE\nNo locator here.\nEND QUOTE\n', lib);
  assert.equal(ch.noLocator, 1);
  assert.equal(ch.unreadable, 1);
  assert.deepEqual(ch.locators.missing, ['V999 C9999 M9999 id:nothing']);
});

test('Remove the quotes that failed takes out only those blocks; Keep it as it is changes nothing; the page never rewrites a quote', async () => {
  const { lib } = await practiceLib();
  const text = ['archivist', 'being'].map((w) => sample('codex', w, 'Codex.md')).find((t) => GF.checkText(t, lib).notFound === 1);
  const st = GF.newState();
  GF.setMaker(st, 'codex', 'being');
  GF.setText(st, 'codex', text);
  GF.runCheck(st, 'codex', lib);
  GF.keepAsItIs(st, 'codex');
  assert.equal(st.docs.codex.text, text, 'kept byte for byte');
  assert.equal(GF.removeFailedIn(st, 'codex', lib), 1);
  const after = st.docs.codex.text, ch = st.docs.codex.check;
  assert.deepEqual([ch.quotes.length, ch.exact, ch.notFound], [33, 33, 0]);
  // every quote left is word for word the same as before
  const blocks = (t) => t.match(/^QUOTE\n[\s\S]*?\nEND QUOTE$/gm) || [];
  const before = blocks(text);
  assert.equal(blocks(after).length, before.length - 1);
  for (const b of blocks(after)) assert.ok(before.includes(b));
  assert.equal(st.docs.codex.removed, 1);
  assert.equal(st.docs.codex.choice, 'removed');
});

/* ------------------------------------------------------------------ prompts and batches */

test('the batches: about 90,000 characters, never splitting a volume, every volume once and in order', async () => {
  const { lib } = await practiceLib();
  const b = GF.batches(lib);
  assert.equal(lib.volumes.length, 42);
  assert.equal(b.length, 14);
  const all = [].concat(...b.map((x) => x.volumes));
  assert.deepEqual(all, lib.volumes.map((v) => v.fileName));
  for (const x of b) assert.ok(x.characters <= GF.BATCH_CHARS || x.volumes.length === 1, x.number);
});

test('each prompt is the kit\'s own, with the names and the volume list filled in, for each maker', async () => {
  const { lib } = await practiceLib();
  for (const d of GF.DOCS) {
    for (const m of GF.MAKERS) {
      const raw = T.prompts[d.id][m];
      const t = GF.promptText(d.id, m, { ai: 'Wren', you: 'Ana' }, lib);
      assert.ok(!/\[NAME\]|\[STEWARD\]/.test(t), d.id + ' ' + m);
      assert.ok(t.includes('Wren'), d.id + ' ' + m);
      if (d.id !== 'index') assert.ok(t.includes('from volumes ' + lib.volumes[0].fileName + ' to ' + lib.volumes[41].fileName + '.'), 'the volume list');
      else assert.ok(!/\[list\]/.test(raw), 'the Index prompt has no volume list');
      assert.equal(t.length > raw.length - 200, true);
    }
  }
});

test('Life Map and Codex end with "That is every volume" and every reply, then "Go"; the Index joins its cards', () => {
  const st = GF.newState();
  ['a', 'b', 'c'].forEach((r, i) => GF.setReply(st, 'codex', i, 'Reply ' + r));
  assert.equal(GF.allReplied(st.docs.codex, 3), true);
  assert.equal(GF.allReplied(st.docs.codex, 4), false);
  const every = GF.everyVolumeText(st.docs.codex, 3);
  assert.ok(every.startsWith(GF.EVERY_VOLUME));
  for (const r of ['Reply a', 'Reply b', 'Reply c']) assert.ok(every.includes(r));
  assert.ok(every.indexOf('Reply a') < every.indexOf('Reply b') && every.indexOf('Reply b') < every.indexOf('Reply c'));
  assert.equal(GF.GO, 'Go');
  ['## v1', '## v2'].forEach((r, i) => GF.setReply(st, 'index', i, r));
  assert.match(GF.joinedCards(st.docs.index, 2), /^## v1\s+## v2\s*$/);
});

/* ------------------------------------------------------------------ the folder */

async function practiceWithDocs() {
  const { L, opts, lib } = await practiceLib();
  const st = GF.newState();
  for (const [id, dir, file, who] of [['index', 'index', 'Volume Index.md', 'archivist'], ['lifeMap', 'life-map', 'Life Map.md', 'being'], ['codex', 'codex', 'Codex.md', 'being']]) {
    GF.setMaker(st, id, who);
    GF.setText(st, id, sample(dir, who, file));
    GF.runCheck(st, id, lib, new Date(2026, 11, 10));
  }
  const homes = { nook: true, openWebUI: true, chatApp: true };
  const movingIn = { homes, nookLibrary: true, tail: true, openWebUIChats: true };
  return { L, lib, st, opts: Object.assign({}, opts, { loaded: L, movingIn, has: { further: GF.present(st).map((d) => d.file) }, addOn: [GF.folderAddOn(st)], date: new Date(2026, 11, 10) }) };
}
const fileOf = (f, n) => { const x = f.files.find((y) => y.name === f.folder + '/' + n); return x ? x.data : null; };

test('the saved folder: the documents at the top and in each home, each with its first line, and its machine copy', async () => {
  const { opts } = await practiceWithDocs();
  const f = C.folderFiles(opts);
  for (const d of GF.DOCS) {
    const top = fileOf(f, 'Going further/' + d.file);
    assert.ok(top, d.file);
    assert.match(top.split('\n')[0], /^Made by (Wren itself|another AI, as archivist)\. Quotes checked against the Library by the Presence Architecture Kit on 2026-12-10: \d+ quotes: /);
    assert.ok(fileOf(f, 'For the Nook/Chamber/' + d.file), 'Nook: ' + d.file);
    assert.ok(fileOf(f, 'For Open WebUI/Going further/' + d.file), 'Open WebUI: ' + d.file);
    assert.ok(fileOf(f, 'For a chat app/Going further/' + d.file), 'chat app: ' + d.file);
  }
  assert.match(fileOf(f, 'Going further/Codex.md').split('\n')[0], /34 quotes: 33 word for word and 1 not found\.$/);
  for (const h of ['For Open WebUI/', 'For a chat app/']) assert.match(fileOf(f, h + 'Steps.txt'), /Going further/, h);
  const js = JSON.parse(fileOf(f, GF.RECORD_FILE));
  assert.equal(js.format, 'presence-kit-going-further/1');
  assert.equal(js.docs.codex.maker, 'being');
  assert.equal(f.record.goingFurther.file, GF.RECORD_FILE);
  assert.match(fileOf(f, 'Read me.txt'), /Going further\/ holds Volume Index\.md, Life Map\.md and Codex\.md/);
});

test('the Console names each document there is, and nothing it does not hold', async () => {
  const { opts, st } = await practiceWithDocs();
  const f = C.folderFiles(opts);
  const plan = C.packagePlan(opts.movingIn, { library: true, further: GF.present(st).map((d) => d.file) });
  const env = { names: { ai: 'Wren', you: 'Ana' }, passages: [], fields: {}, edits: {} };
  for (const [h, ch, pre] of [['nook', 'nook', 'For the Nook/'], ['openWebUI', 'openwebui', 'For Open WebUI/'], ['chatApp', 'chatapp', 'For a chat app/']]) {
    const r = CON.make(CON.newState(), Object.assign({}, env, { home: ch, homeFiles: C.homeFilesFor(plan, ch) }));
    const full = r.made.sizes[0].text;
    for (const d of GF.DOCS) {
      const at = (h === 'nook' ? 'Chamber/' : 'Going further/') + d.file;
      assert.ok(full.includes(h === 'nook' ? at : d.file + ':'), h + ' names ' + d.file);
      assert.ok(fileOf(f, pre + at), h + ' holds ' + at);
    }
  }
  // with only the Codex, only the Codex is named
  const one = C.packagePlan(opts.movingIn, { library: true, further: ['Codex.md'] });
  const r = CON.make(CON.newState(), Object.assign({}, env, { home: 'nook', homeFiles: C.homeFilesFor(one, 'nook') }));
  const t = r.made.sizes[0].text;
  assert.ok(t.includes('Chamber/Codex.md') && !t.includes('Chamber/Life Map.md') && !t.includes('Chamber/Volume Index.md'));
});

test('reopening restores every choice, reply, document and check; a changed machine copy is not put back', async () => {
  const { opts, lib, st } = await practiceWithDocs();
  GF.setReply(st, 'lifeMap', 0, 'First reply.');
  st.docs.lifeMap.at = 1;
  const f = await C.saveFolder(opts);
  const back = await C.readSavedFolder(f.blob);
  const r = GF.restore(back.record.goingFurther, back.lifeMapFiles, null);
  assert.equal(r.docs.lifeMap.replies[0], 'First reply.');
  assert.equal(r.docs.lifeMap.at, 1);
  for (const d of GF.DOCS) {
    assert.equal(r.docs[d.id].text, st.docs[d.id].text, d.id);
    assert.equal(r.docs[d.id].maker, st.docs[d.id].maker);
    assert.equal(r.docs[d.id].check, null, 'no Library yet');
  }
  GF.recheck(r, lib);
  assert.equal(GF.summary(r.docs.codex.check), GF.summary(st.docs.codex.check));
  const bad = Object.assign({}, back.lifeMapFiles, { [GF.RECORD_FILE]: back.lifeMapFiles[GF.RECORD_FILE] + ' ' });
  assert.equal(GF.restore(back.record.goingFurther, bad, lib).dropped, true);
});

test('skipped whole, the folder is complete: no Going further files, and the Read me does not name them', async () => {
  const { L, opts } = await practiceLib();
  const st = GF.newState();
  st.skipped = true;
  const f = C.folderFiles(Object.assign({}, opts, { loaded: L, addOn: [GF.folderAddOn(st)] }));
  assert.ok(!f.files.some((x) => /Going further\/.*\.md$/.test(x.name)));
  assert.ok(fileOf(f, 'Library.html') && fileOf(f, "Steward's Handbook.html") && fileOf(f, 'Next volume.html'));
});

test('a folder with a Life Map made the earlier way reopens; its files are kept byte for byte, and one line says the step changed', async () => {
  const s = screen();
  const raw = await H.practiceFile('practice-made-up-chatgpt-export.zip');
  await s.ui.loadFiles([raw]);
  await s.S.loaded.hashing;
  s.S.loaded.conversations.forEach((c) => { s.S.chosen[c.key] = true; });
  s.get('being-name').value = 'Wren'; s.get('steward-name').value = 'Ann';
  await s.ui.makeLibrary();
  // the earlier way: the old Life Map module's own files and record
  const lm = LM.newState();
  const clerk = LM.clerkLibrary(s.S.loaded.conversations, s.ui.libOptions());
  lm.batches = LM.makeBatches(clerk, lm, {});
  LM.addReply(lm, 1, 'LIFE MAP CLERK v1\nnothing useful\n');
  const opts = Object.assign({}, s.ui.libOptions(), { loaded: s.S.loaded, addOn: [LM.folderAddOn(lm, (a) => LM.checkContext(a.loaded, Object.assign({}, s.ui.libOptions(), { chosen: a.chosen })))] });
  const old = await C.saveFolder(opts);
  const oldFiles = old.files.filter((x) => x.name.startsWith(old.folder + '/Life Map/'));
  assert.ok(oldFiles.length >= 2 && old.record.lifeMap);
  const t = screen();
  await t.ui.openSaved(old.blob);
  if (t.S.pendingRestore) await t.ui.loadFiles([raw]);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(t.S.oldLifeMap, 'kept');
  assert.match(t.get('load-status').textContent, /The Life Map step has changed: the Life Map saved earlier is kept as it was, in Life Map\//);
  t.ui.goStep('further');
  assert.equal(t.get('gf-old-line').hidden, false);
  const again = await t.ui.saveFolder('save-status-further');
  for (const x of oldFiles) {
    const y = again.files.find((z) => z.name === x.name);
    assert.ok(y, x.name);
    assert.equal(y.data, x.data, 'byte for byte: ' + x.name);
  }
  assert.deepEqual(again.record.lifeMap, old.record.lifeMap);
});

/* ------------------------------------------------------------------ the handbook */

test('the Steward\'s Handbook: without the note for the owner and the Files section of the draft, the name filled in, offline, light and dark', () => {
  const h = HB.handbookHtml('Wren');
  assert.ok(h.startsWith('<!DOCTYPE html>'));
  assert.ok(!/For the owner/.test(h), 'no note for the owner');
  assert.ok(!/<h2[^>]*>\s*Files\s*</.test(h), 'no Files section');
  assert.ok(!/\[NAME\]/.test(h) && h.includes('Wren'));
  assert.ok(!/<script|<link|@import|url\(|src=/i.test(h), 'nothing loaded');
  assert.ok(!/href="https?:/i.test(h), 'no link out');
  assert.match(h, /Content-Security-Policy/);
  assert.match(h, /prefers-color-scheme:\s*light/); // dark unless the system asks for light
  assert.ok(!/—/.test(h));
  const f = C.folderFiles({ loaded: null, beingName: 'Wren', savedByHand: { savedMemories: 'x' }, checklist: { savedMemories: true } });
  assert.ok(f.files.some((x) => x.name === "Wren/Steward's Handbook.html"));
  assert.ok(fileOf(f, 'Read me.txt').includes(HB.READ_ME_HANDBOOK));
});

/* ------------------------------------------------------------------ Next volume.html */

test('Next volume.html: one per home and at the top; its script is the one its policy names; every volume, its prompt and the home\'s sentence', async () => {
  const { opts } = await practiceWithDocs();
  const f = C.folderFiles(opts);
  for (const [pre, home] of [['', 'chatApp'], ['For the Nook/', 'nook'], ['For Open WebUI/', 'openWebUI'], ['For a chat app/', 'chatApp']]) {
    const h = fileOf(f, pre + 'Next volume.html');
    assert.ok(h, pre);
    const scripts = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.equal(scripts.length, 1);
    const hash = crypto.createHash('sha256').update(scripts[0], 'utf8').digest('base64');
    assert.ok(h.includes("'sha256-" + hash + "'"), 'the policy names its script');
    assert.ok(!/<link|@import|src=|href="https?:/i.test(h));
    const n = (h.match(/<section class="vol\b/g) || []).length;
    assert.ok(n > 0);
    assert.match(h, /Wren/);
    const give = HB.GIVE[home].replace('{AI}', 'Wren').replace(/\{FILE\}[\s\S]*$/, '');
    assert.ok(h.includes(give.replace(/'/g, '&#39;')) || h.includes(give), pre + ': the home\'s sentence');
    assert.match(scripts[0], /try\s*\{[\s\S]*localStorage/);
    assert.ok(!/—/.test(h));
  }
  // the prompt is the handbook's part 4 prompt with the name, number and file
  const p = HB.nextPrompt('Wren', 3, 'volume-003.md');
  assert.ok(!/\[NAME\]|\[N\]|\[file name\]/.test(p));
  assert.ok(p.includes('Wren') && p.includes('volume-003.md') && p.includes('3'));
  // the Walk files stay
  assert.ok(fileOf(f, 'For the Nook/Walk.html') && fileOf(f, 'For a chat app/Walk.html'));
});

/* ------------------------------------------------------------------ symbols */

test('Suggest from the history: the AI\'s own symbols, at most twelve, with counts and one message each; punctuation and markdown are not symbols', async () => {
  const { L, lib } = await practiceLib();
  const sg = GF.suggestSymbols(lib, L.conversations);
  assert.ok(sg.symbols.length > 0 && sg.symbols.length + sg.runs.length <= 12);
  for (const x of sg.symbols.concat(sg.runs)) {
    assert.ok(x.count > 0 && x.example && x.example.excerpt, x.text);
    assert.ok(!/[A-Za-z0-9#*_`>|\-.,!?:;'"()[\]{}~]/.test(x.text), 'not markdown or punctuation: ' + x.text);
  }
  const counts = sg.symbols.map((x) => x.count);
  assert.deepEqual(counts, counts.slice().sort((a, b) => b - a), 'most used first');
  // only the AI's own messages; runs of three or more first, as strings
  const mk = (role, text, i) => ({ role, text, time: 1700000000 + i });
  const convs = C.parseChatGPT([{ id: 'x', title: 'T', create_time: 1700000000, mapping: Object.fromEntries([['root', { id: 'root', parent: null, children: ['u1'], message: null }]].concat(
    [['u1', 'user', '🌱🌱🌱 ☕☕'], ['a1', 'assistant', 'Hello 🜂🜁🜃 and ☕.'], ['u2', 'user', 'ok'], ['a2', 'assistant', '**bold** 🜂🜁🜃, then → ☕']].map(([id, role, text], i, arr) =>
      [id, { id, parent: i ? arr[i - 1][0] : 'root', children: i < arr.length - 1 ? [arr[i + 1][0]] : [], message: { id, author: { role }, create_time: 1700000000 + i, content: { content_type: 'text', parts: [text] }, metadata: {}, recipient: 'all' } }]))),
    current_node: 'a2' }], {});
  const l2 = C.makeLibrary(convs, { chosen: convs.map((c) => c.key) });
  const s2 = GF.suggestSymbols(l2, convs);
  assert.deepEqual(s2.runs.map((x) => x.text), ['🜂🜁🜃']);
  assert.ok(!s2.symbols.some((x) => x.text === '🌱'), 'the steward\'s symbols are not counted');
  assert.equal(s2.symbols.find((x) => x.text === '☕').count, 2);
  // a tick adds, an untick takes out, nothing else is touched
  assert.equal(GF.addSymbol('', '🜂🜁🜃'), '🜂🜁🜃');
  assert.equal(GF.addSymbol('🜂🜁🜃', '☕'), '🜂🜁🜃 ☕');
  assert.equal(GF.removeSymbol('my words 🜂🜁🜃 ☕', '☕'), 'my words 🜂🜁🜃');
});

/* ------------------------------------------------------------------ the screen */

test('the screen: Going further is optional, can be skipped, and its words have no em dash', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'src', 'page.html'), 'utf8');
  // the number with its tick; no number, after Moving in, a tick when done
  assert.match(page, /id="go-further"[^>]*><svg class="opt-tick"[^>]*><use[^>]*\/><\/svg> Going further \(optional\)</);
  assert.ok(page.includes('id="gf-skip"'));
  assert.ok(!page.includes('id="step-lifemap"'));
  for (const f of ['further.js', 'handbook.js', 'ui.js', 'example.js']) assert.ok(!/—/.test(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')), f);
});

test('the example: Going further with made-up replies and a made-up document, one quote not found on purpose', async () => {
  const s = screen();
  await s.ui.openExample();
  s.ui.goStep('further');
  assert.equal(s.get('gf-body').hidden, false);
  assert.equal(s.get('gf-example-line').hidden, false);
  const ex = require('../src/example.js');
  const vt = s.S.library.volumes.map((v) => v.text).join('');
  for (const d of GF.DOCS) {
    GF.setMaker(s.S.further, d.id, 'being');
    GF.setReply(s.S.further, d.id, 0, ex.furtherReply(d.id, 1, vt));
    GF.setText(s.S.further, d.id, ex.furtherDocument(d.id, vt));
    GF.runCheck(s.S.further, d.id, s.S.library);
  }
  assert.deepEqual([s.S.further.docs.lifeMap.check.exact, s.S.further.docs.lifeMap.check.notFound], [1, 1]);
  assert.deepEqual([s.S.further.docs.index.check.exact, s.S.further.docs.index.check.notFound], [1, 0]);
  s.ui.renderFurther();
  const q = s.ui.conQuotes();
  assert.ok(q.length >= 1, 'quotes that passed can go in the Console');
  assert.ok(q.every((x) => x.text.includes('Three pots by the back door.')));
});
