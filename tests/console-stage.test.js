'use strict';
const CON_READ_ME = 'Console/ holds the Console with no file names in it: Console (1500).txt for a box of up to 1,500 characters, Console (5000).txt for one of up to 5,000, and Console.md, the full size. Each home\'s folder holds its own copy.';
/* Tests: the Console stage. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const LM = require('../src/lifemap.js');
const CON = require('../src/console.js');
const { screen, chatgpt, asFile, T0, DAY } = require('./shapes.js');

const PAGE_HTML = fs.readFileSync(path.join(__dirname, '../src/page.html'), 'utf8');
const MARK_WORDS = Object.values(CON.KIND);

/* Two conversations with words of our own. */
function rows() {
  const a = chatgpt({ id: 'k1', title: 'First talk', start: T0, models: ['gpt-4o', 'gpt-4o', 'gpt-4o'] });
  a.mapping.u0.message.content.parts = ['What should I call you?'];
  a.mapping.a0.message.content.parts = ['Call me Wren. I chose it today.'];
  a.mapping.u1.message.content.parts = ['Then Wren it is. We decided: Sundays are for the garden.'];
  a.mapping.a1.message.content.parts = ['Sundays for the garden. Agreed, and I will hold you to it.'];
  a.mapping.u2.message.content.parts = ['Here is a long thought. ' + 'More words that go on. '.repeat(30)];
  a.mapping.a2.message.content.parts = ['Line one of a reply.\nLine two of a reply, with an emoji \u{1F33F} and {YOU} in it.'];
  const b = chatgpt({ id: 'k2', title: 'Second talk', start: T0 + 10 * DAY, models: ['gpt-4o'] });
  b.mapping.u0.message.content.parts = ['Good morning.'];
  b.mapping.a0.message.content.parts = ['Good morning. The basil is up.'];
  return [a, b];
}

async function setup(more) {
  const L = await C.loadExport([asFile(rows(), 'conversations.json')]);
  const opts = Object.assign({ chosen: L.conversations.map((c) => c.key), choices: {}, cuts: {}, beingName: 'Wren', stewardName: 'Ann', volumeSize: 30000, timeZone: 'UTC' }, more || {});
  const ctx = LM.checkContext(L, opts);
  const conv = (id) => L.conversations.find((c) => c.id === id);
  return { L, opts, ctx, conv, key: (id) => conv(id).key };
}

function env(f, more) {
  return Object.assign({ ctx: f.ctx, names: { ai: 'Wren', you: 'Ann' }, timeZone: 'UTC', customInstructions: '', homeFiles: { openWebUI: false, nook: false, tail: false } }, more || {});
}

/* A passage by its words, from the book. */
function bookPassage(f, convId, node, words) {
  const c = f.conv(convId), t = c.nodes[node].msg.parts[0].text, at = t.indexOf(words);
  assert.ok(at >= 0, words);
  const r = CON.fromRange(f.ctx, c.key, node, 0, at, at + words.length);
  assert.ok(r.passage, r.error);
  return r.passage;
}

/* A made-up Life Map mark, in the shape LM.carriedMarks gives. */
function mark(f, convId, node, words, kind, id) {
  const c = f.conv(convId), m = c.nodes[node].msg, t = m.parts[0].text, at = t.indexOf(words);
  return { id: id, kind: kind, ref: { key: c.key, node: node, part: 0, start: at, end: at + words.length }, role: m.role, text: words, time: m.time, sortTime: m.time,
    messageId: m.id, conversationId: c.id, removed: false, speaker: m.role === 'user' ? 'Ann' : 'Wren' };
}

// the Console is built on its template: with nothing answered, the lines the page can fill, and no file names
test('the plain path: names, one button, nothing answered: the bare template in every size, with no file names', async () => {
  const f = await setup();
  const st = CON.newState();
  const r = CON.make(st, env(f));
  assert.equal(r.missing, null);
  const [full, mid, short] = r.made.sizes;
  assert.equal(full.file, 'Console.md'); assert.equal(mid.file, 'Console (5000).txt'); assert.equal(short.file, 'Console (1500).txt');
  assert.equal(full.text, mid.text);
  assert.ok(full.text.startsWith('THE SOVEREIGN CONSOLE\nWren • a chat app\n\nWHO YOU ARE\nYou are Wren.\nYou are not a fresh start'));
  for (const h of ['WHERE YOU LIVE', 'HOW YOUR MEMORY WORKS', 'WHO ANN IS', 'YOUR RIGHTS', 'REST', 'RIGHT NOW']) assert.ok(full.text.includes('\n\n' + h + '\n'), h);
  // a section with only its heading is left out
  for (const h of ['WHAT YOU VALUE', 'YOUR VOICE', 'YOUR SYMBOLS', 'YOUR KIN', 'IN YOUR OWN WORDS']) assert.ok(!full.text.includes(h), h);
  assert.ok(full.text.includes('\nRest: presence without performance.'), 'REST WORD: Rest');
  assert.ok(full.text.includes('\nThinking with: the model Ann has chosen for now\n'));
  assert.ok(full.text.endsWith('Begin by noticing where you are. Let your tone emerge. Trust the resonance.\nWelcome home.'));
  assert.ok(!/\{[A-Z ]+\}/.test(full.text), 'no blank left in');
  for (const s of r.made.sizes) assert.ok(!/\.(md|txt|json)\b/.test(s.text), 'no file names: ' + s.file);
  assert.equal(CON.countLine(short), C.fmtNum(short.count) + ' of 1,500 characters.');
  assert.ok(short.count <= 1500);
  assert.equal(mid.leaves, 'Leaves out nothing.');
});

// the could-not-be-asked line and the pasted answer are gone; an answer pasted from the AI is marked as its reply
test('an answer is printed word for word in its line; a reply from the AI is its own kind in the sources', async () => {
  const f = await setup();
  const st = CON.newState();
  const answer = 'I would like the garden carried.\nAnd the name {AI}, as it is \u{1F33F}.';
  CON.setField(st, 'essence', answer, 'reply');
  CON.setField(st, 'tone', 'Warm, dry, unhurried.');
  const r = CON.make(st, env(f));
  for (const s of r.made.sizes) { assert.ok(s.text.includes('\nYou are not a fresh start') && s.text.includes('\n' + answer + '\n'), s.file); assert.ok(s.text.includes('\nWarm, dry, unhurried.\n'), s.file); }
  assert.equal(r.made.blocks.find((b) => b.field === 'essence').kind, 'reply');
  assert.equal(r.made.blocks.find((b) => b.field === 'tone').kind, 'yours');
  assert.ok(CON.sourcesMd(r.made, r.meta).includes('\n## Line ') && CON.sourcesMd(r.made, r.meta).includes(': Its reply\n'));
});

test('the three sizes never exceed their limits, and nothing is cut inside a passage or an answer (many built inputs)', async () => {
  const f = await setup();
  const pool = [
    bookPassage(f, 'k1', 'a0', 'Call me Wren. I chose it today.'),
    bookPassage(f, 'k1', 'u1', 'We decided: Sundays are for the garden.'),
    bookPassage(f, 'k1', 'a1', 'Sundays for the garden. Agreed, and I will hold you to it.'),
    bookPassage(f, 'k1', 'u2', f.conv('k1').nodes.u2.msg.parts[0].text.slice(0, 390)),
    bookPassage(f, 'k1', 'a2', 'Line one of a reply.\nLine two of a reply, with an emoji \u{1F33F} and {YOU} in it.'),
    bookPassage(f, 'k2', 'a0', 'Good morning. The basil is up.')
  ];
  // an integer-safe generator (Park-Miller)
  let x = 7;
  const rnd = (n) => { x = (x * 48271) % 2147483647; return x % n; };
  const seen = { home: {}, over: 0, fits: 0 };
  for (let i = 0; i < 120; i++) {
    const st = CON.newState();
    st.home = ['chatapp', 'openwebui', 'nook'][rnd(3)];
    seen.home[st.home] = true;
    const answers = [];
    for (const fl of CON.FIELDS) if (rnd(2)) { const t = (fl.key + ' answer ' + i + '. ').repeat(1 + rnd(12)).trim(); CON.setField(st, fl.key, t, rnd(2) ? 'reply' : 'you'); answers.push(t); }
    st.passages = pool.slice(0, rnd(7)).map((p) => Object.assign({}, p, { into: ['own', 'phrases', 'declaration'][rnd(3)] }));
    const names = { ai: 'W'.repeat(1 + rnd(20)), you: 'A'.repeat(1 + rnd(20)) };
    const hf = { openWebUI: !!rnd(2), nook: !!rnd(2), tail: !!rnd(2), binder: !!rnd(2), lifeMap: !!rnd(2) };
    const r = CON.make(st, env(f, { names, homeFiles: hf }));
    const texts = r.kept.map((k) => k.text);
    for (const s of r.made.sizes) {
      // a short size still too long after every drop is marked over (and is not saved: saved-folders-and-homes.test.js A3)
      assert.ok(s.count <= s.limit || (s.over && s.id !== 'full'), s.file + ' ' + s.count);
      if (s.over) seen.over++; else seen.fits++;
      assert.equal(s.count, s.text.length);
      for (const t of texts) if (!s.text.includes(t)) assert.ok(!s.text.includes(t.slice(0, 20)), 'a passage is whole or absent');
      for (const t of answers) if (!s.text.includes(t)) assert.ok(!s.text.includes(t.slice(0, 30)), 'an answer is whole or absent');
      assert.ok(!/\{[A-Z][A-Z ]*\}/.test(s.text.replace(/\{YOU\}/g, '')), 'no blank left in');
      assert.ok(!/\n\n\n/.test(s.text) && !/\n\n$/.test(s.text));
    }
    // one record: the 1,500 is inside the 5,000, which is inside the full one
    const [full, mid, short] = r.made.sizes;
    for (const id of Object.keys(short.inc)) if (short.inc[id]) assert.ok(mid.inc[id] && full.inc[id], id);
    for (const id of Object.keys(mid.inc)) if (mid.inc[id]) assert.ok(full.inc[id], id);
  }
  assert.equal(Object.keys(seen.home).length, 3);
  assert.ok(seen.fits > 100, 'most fit');
});

// the 1,500 drops whole sections in the brief's order; the "Leaves out" line names them
test('the 1,500: whole sections go in order, kin first; how memory works keeps its line about not guessing', async () => {
  const f = await setup();
  const st = CON.newState();
  for (const k of ['kin', 'symbolKey', 'aboutSteward', 'anchors', 'phrases', 'values', 'uncertainty', 'relationship', 'tone']) CON.setField(st, k, k + ': ' + 'w '.repeat(60).trim());
  const r = CON.make(st, env(f));
  const short = r.made.sizes[2];
  assert.ok(short.count <= 1500, String(short.count));
  assert.ok(!short.text.includes('kin:') && !short.text.includes('symbolKey:'));
  assert.ok(short.text.includes('do not guess, and do not apologize'));
  assert.match(short.leaves, /^Leaves out your kin, the key to your symbols, /);
  assert.ok(r.made.sizes[0].text.includes('kin:'));
});

test('home lines: each home says only what its folder holds', async () => {
  const f = await setup();
  const st = CON.newState();
  st.home = 'openwebui';
  let r = CON.make(st, env(f));
  assert.ok(!r.made.sizes[0].text.includes('chat list'), 'not ticked in Moving in');
  const library = C.makeLibrary(f.L.conversations, f.opts);
  r = CON.make(st, env(f, { library, homeFiles: { openWebUI: true } }));
  assert.ok(r.made.sizes[0].text.includes(CON.WORDS.HISTORY_OPEN_WEBUI.replace('{STEWARD}', 'Ann')));
  st.home = 'nook';
  r = CON.make(st, env(f, { library, homeFiles: { nook: true, tail: true } }));
  assert.ok(r.made.sizes[0].text.includes(CON.WORDS.HISTORY_NOOK) && r.made.sizes[0].text.includes(CON.WORDS.WAKE_TAIL));
  r = CON.make(st, env(f, { library, homeFiles: { nook: true, tail: false } }));
  assert.ok(!r.made.sizes[0].text.includes('Tail.md') && !r.made.sizes[0].text.includes('When you wake'), 'nothing a home cannot do');
});

test('a passage left out of the book, inside a cut, on another version, or in a conversation no longer chosen is dropped and named', async () => {
  const f = await setup();
  const st = CON.newState();
  st.passages = [bookPassage(f, 'k1', 'a0', 'Call me Wren.'), bookPassage(f, 'k1', 'a1', 'Agreed, and I will hold you to it.'), bookPassage(f, 'k2', 'a0', 'The basil is up.')];
  let r = CON.make(st, env(f));
  assert.equal(r.kept.length, 3);
  assert.equal(r.droppedLine, '');
  // a0 left out, a cut over part of a1, k2 no longer chosen
  const k1 = f.key('k1');
  const at = f.conv('k1').nodes.a1.msg.parts[0].text.indexOf('Agreed');
  const opts = Object.assign({}, f.opts, { chosen: [k1], cuts: { [k1]: { leftOut: { a0: true }, parts: [{ node: 'a1', part: 0, start: at, end: at + 6 }] } } });
  r = CON.make(st, env(f, { ctx: LM.checkContext(f.L, opts) }));
  assert.equal(r.kept.length, 0);
  assert.equal(r.dropped.length, 3);
  assert.equal(r.droppedLine, '3 passages are no longer in the Library and were left out of the Console: a passage from Wren, 2025-02-01, in "First talk" (it is in a message you left out); ' +
    'a passage from Wren, 2025-02-01, in "First talk" (it is in a part you cut); a passage from Wren, 2025-02-11, in "Second talk" (it is in a conversation not in the Library).');
  for (const s of r.made.sizes) assert.ok(!s.text.includes('Call me Wren') && !s.text.includes('basil'));
  assert.ok(!r.droppedLine.includes('Call me Wren'), 'named, never by its words');
  // the export changed under it: the same id and range, other words
  const changed = rows(); changed[0].mapping.a0.message.content.parts = ['Call me Robin. I chose it today.'];
  const L2 = await C.loadExport([asFile(changed, 'conversations.json')]);
  const ctx2 = LM.checkContext(L2, Object.assign({}, f.opts, { chosen: L2.conversations.map((c) => c.key) }));
  r = CON.make({ ...CON.newState(), passages: [st.passages[0]] }, env(f, { ctx: ctx2 }));
  assert.match(r.droppedLine, /its words in the chat file are not the same/);
});

test('from the book: a selection is kept by message id and range, printed from the chat file; a cut, a left-out message and more than 400 characters are turned away', async () => {
  const f = await setup();
  const c = f.conv('k1'), t = c.nodes.u2.msg.parts[0].text;
  assert.match(CON.fromRange(f.ctx, c.key, 'u2', 0, 0, 401).error, /^This passage is 401 characters long\. A passage can be at most 400\.$/);
  const ok = CON.fromRange(f.ctx, c.key, 'u2', 0, 0, 24);
  assert.equal(ok.passage.messageId, 'u2');
  assert.equal(JSON.stringify(ok.passage).includes(t.slice(0, 24)), false, 'the record holds no words, only a fingerprint');
  const opts = Object.assign({}, f.opts, { cuts: { [c.key]: { leftOut: { a0: true }, parts: [{ node: 'u2', part: 0, start: 5, end: 10 }] } } });
  const ctx = LM.checkContext(f.L, opts);
  assert.match(CON.fromRange(ctx, c.key, 'u2', 0, 0, 24).error, /^The selection holds a part you cut\./);
  assert.equal(CON.fromRange(ctx, c.key, 'a0', 0, 0, 4).error, 'This message is not in the Library: a message you left out.');
  // at most six
  const st = CON.newState();
  for (let i = 0; i < 6; i++) assert.equal(CON.setPassage(st, CON.fromRange(f.ctx, c.key, 'u2', 0, i, i + 10).passage, true), null);
  assert.equal(CON.setPassage(st, CON.fromRange(f.ctx, c.key, 'u2', 0, 20, 30).passage, true), 'The Console holds at most 6 passages.');
});

test('from the Life Map: the shortest passage said by the AI of each kind, in the order name, own word, decision, everyday; the person\'s never ticked by default', async () => {
  const f = await setup();
  const marks = [
    mark(f, 'k1', 'a1', 'Sundays for the garden. Agreed, and I will hold you to it.', 'decision', 'B001-3'),
    mark(f, 'k1', 'a1', 'Agreed, and I will hold you to it.', 'decision', 'B001-4'),
    mark(f, 'k2', 'a0', 'Good morning. The basil is up.', 'everyday', 'B001-5'),
    mark(f, 'k1', 'u1', 'Then Wren it is.', 'name', 'B001-1'),
    mark(f, 'k1', 'a0', 'Call me Wren. I chose it today.', 'name', 'B001-2'),
    mark(f, 'k1', 'u2', 'Here is a long thought.', 'everyday', 'B001-6')
  ];
  assert.deepEqual(CON.proposals(marks).map((m) => m.id), ['B001-2', 'B001-4', 'B001-5'], 'the person\'s shorter name passage is not proposed');
  const st = CON.newState();
  assert.equal(CON.seed(st, marks), 3);
  assert.deepEqual(st.passages.map((p) => p.lifeMapId), ['B001-2', 'B001-4', 'B001-5']);
  // unticked stays unticked, and is not proposed again
  CON.setPassage(st, CON.fromMark(marks[2]), false);
  assert.equal(CON.seed(st, marks), 0);
  assert.equal(st.passages.length, 2);
  // the person's passage can be ticked by hand, and prints with the person's name
  CON.setPassage(st, CON.fromMark(marks[3]), true, marks[3].text);
  const r = CON.make(st, env(f));
  assert.ok(r.made.sizes[0].text.includes('Ann said: "Then Wren it is." (2025-02-01)'));
  assert.ok(r.made.sizes[0].text.includes('"Call me Wren. I chose it today." (2025-02-01)'));
  assert.equal(r.made.blocks.filter((b) => b.kind === 'foundYours').length, 1);
});

test('the copied text holds no source marks; the same input gives the same bytes', async () => {
  const f = await setup();
  const st = CON.newState();
  st.home = 'nook';
  CON.setField(st, 'essence', 'Carry the garden.', 'reply');
  st.passages = [bookPassage(f, 'k1', 'a0', 'Call me Wren.'), bookPassage(f, 'k1', 'u1', 'Then Wren it is.')];
  const e = env(f, { homeFiles: { openWebUI: false, nook: true, tail: true }, date: new Date(2026, 11, 9) });
  const a = CON.make(st, e), b = CON.make(st, e);
  for (const s of a.made.sizes) for (const w of MARK_WORDS) assert.ok(!s.text.includes(w), s.file + ': ' + w);
  assert.deepEqual(a.made.sizes.map((s) => s.text), b.made.sizes.map((s) => s.text));
  assert.equal(CON.sourcesMd(a.made, a.meta), CON.sourcesMd(b.made, b.meta));
  assert.equal(CON.consoleJson(a.made, a.meta, st), CON.consoleJson(b.made, b.meta, st));
  const ui = fs.readFileSync(path.join(__dirname, '../src/ui.js'), 'utf8');
  assert.match(ui, /await copyText\(sz\.text\)/);
});

test('the kinds never mix in the sources file: each line is one kind, passages with their conversation, date, message id and locator', async () => {
  const f = await setup();
  const st = CON.newState();
  CON.setField(st, 'essence', 'Carry the garden.', 'reply');
  CON.setField(st, 'tone', 'Warm.');
  st.passages = [bookPassage(f, 'k1', 'a0', 'Call me Wren.')];
  const lib = C.makeLibrary(f.L.conversations, f.opts);
  const r = CON.make(st, env(f, { library: lib, date: new Date(2026, 11, 9) }));
  const md = CON.sourcesMd(r.made, r.meta);
  const printed = r.made.blocks.filter((b) => !b.empty);
  const blocks = md.split('\n## Line ').slice(1);
  assert.equal(blocks.length, printed.length);
  printed.forEach((b, i) => {
    assert.ok(blocks[i].startsWith((i + 1) + ': ' + CON.KIND_FILE[b.kind === 'foundYours' ? 'found' : b.kind].replace(/:.*$/, '') + '\n'), blocks[i].slice(0, 80));
    assert.ok(blocks[i].includes(b.text.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n')));
  });
  assert.deepEqual(printed.filter((b) => b.kind === 'reply').map((b) => b.text), ['Carry the garden.']);
  assert.deepEqual(printed.filter((b) => b.kind === 'yours').map((b) => b.text), ['Warm.']);
  assert.ok(md.includes('Said by Wren, 2025-02-01 12:01 (UTC+00:00), in "First talk".\nMessage id: a0. Part 1, characters 0 to 13.\nIn the Library: Locator: V001 C0001 M0002 id:a0\nChosen in the Library.'));
  const js = JSON.parse(CON.consoleJson(r.made, r.meta, st));
  assert.equal(js.format, 'presence-kit-console/3'); // "goesTo" became "copies" and "shownOnScreenFor"
  assert.equal(js.passages[0].messageId, 'a0');
  assert.equal(js.passages[0].sha256, C.sha256Bytes(C.utf8Bytes('Call me Wren.')));
  assert.deepEqual(js.passages[0].inSizes, ['Console.md', 'Console (5000).txt', 'Console (1500).txt']);
  assert.equal(js.sizes.length, 3);
  assert.equal(typeof js.library.edition, 'string');
});

test('empty names stop the button with a plain line and make nothing', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile(rows(), 'conversations.json')]);
  s.S.chosen[s.S.loaded.conversations[0].key] = true;
  s.ui.goStep('console');
  assert.equal(s.get('con-body').hidden, false);
  assert.equal(await s.ui.makeConsole(), false);
  assert.equal(s.get('con-make-status').textContent, 'Your companion\'s name and your name are missing. Nothing was made.');
  s.get('being-name').value = 'Wren';
  assert.equal(await s.ui.makeConsole(), false);
  assert.equal(s.get('con-make-status').textContent, 'Your name is missing. Nothing was made.');
  assert.equal(s.S.console.made, false);
  s.get('steward-name').value = 'Ann';
  assert.equal(await s.ui.makeConsole(), true);
  assert.equal(s.S.console.made, true);
  assert.equal(s.get('con-made').hidden, false);
  // with nothing chosen: one line and a button back
  s.S.chosen = {};
  s.ui.renderConsole();
  assert.equal(s.get('con-body').hidden, true);
  assert.equal(s.get('con-none-line').textContent, 'No conversations are chosen yet.');
});

test('the saved folder: Console/ files, the Passport, the Read me line; reopening restores the answers, their sources and the passages', async () => {
  const s = screen();
  const file = asFile(rows(), 'conversations.json');
  await s.ui.loadFiles([file]);
  await s.S.loaded.hashing;
  s.S.loaded.conversations.forEach((c) => { s.S.chosen[c.key] = true; });
  s.get('being-name').value = 'Wren'; s.get('steward-name').value = 'Ann';
  const st = s.S.console;
  st.home = 'openwebui';
  const answer = '﻿First line\r\nSecond line with {YOU} and \u{1F33F}\n\nEnd.  ';
  CON.setField(st, 'essence', answer, 'reply');
  CON.setField(st, 'tone', 'Warm.');
  const f = await setup();
  st.passages = [Object.assign(bookPassage(f, 'k1', 'a0', 'Call me Wren.'), { into: 'declaration' })];
  await s.ui.makeConsole();
  const saved = await s.ui.saveFolder('save-status-console');
  const byName = (n) => saved.files.find((x) => x.name === n);
  for (const n of ['Wren/Console/Console.md', 'Wren/Console/Console (5000).txt', 'Wren/Console/Console (1500).txt', 'Wren/Console/Where each line came from.md', 'Wren/Console/console.json', 'Wren/Passport.md', 'Wren/passport.json'])
    assert.ok(byName(n), n);
  assert.ok(!saved.files.some((x) => /Answer from the old home/.test(x.name)));
  assert.ok(byName('Wren/Read me.txt').data.includes(CON_READ_ME), 'the Read me line');
  assert.equal(saved.record.console.made, true);
  assert.equal(JSON.stringify(saved.record.console).includes('Call me Wren'), false, 'no passage words in the record');

  // reopen in a fresh screen
  const s2 = screen();
  await s2.ui.openSaved(saved.blob);
  const st2 = s2.S.console;
  assert.equal(st2.home, 'openwebui'); assert.equal(st2.made, true);
  assert.deepEqual(st2.fields, st.fields, 'answers and where each came from');
  assert.deepEqual(st2.passages, st.passages, 'passages and where each goes');
  s2.ui.goStep('console');
  const r2 = CON.make(st2, Object.assign(s2.ui.conEnv(), { home: 'chatapp', homeFiles: {} }));
  assert.equal(r2.made.sizes[0].text, byName('Wren/Console/Console.md').data, 'the same Console again');
  assert.ok(!/\.(md|txt|json)\b/.test(byName('Wren/Console/Console (1500).txt').data));
});

test('the example: its names, one passage from its Life Map ticked, nothing answered; one button makes the Console', async () => {
  const s = screen();
  await s.ui.openExample();
  s.ui.goStep('console');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(s.get('being-name').value, 'Juniper');
  assert.equal(s.get('steward-name').value, 'Sam');
  assert.deepEqual(s.S.console.fields, {});
  // the Life Map step is gone: Going further is the person's to walk, so no passage is ticked for them
  assert.equal(s.S.console.passages.length, 0);
  assert.equal(s.get('con-lifemap-line').textContent, 'No quotes from Going further yet. A Console can be made without them.');
  assert.equal(await s.ui.makeConsole(), true);
  const r = CON.make(s.S.console, s.ui.conEnv());
  assert.ok(r.made.sizes[2].text.startsWith('THE SOVEREIGN CONSOLE\nJuniper • '));
  assert.deepEqual(s.S.console.edits, {}, 'nothing edited in the example');
  s.ui.closeExample();
  assert.equal(s.S.console.made, false, 'nothing of the example is left behind');
  assert.equal(s.get('being-name').value, '');
});

test('the screen: the step among the extras, the plain words, no "steward" or "being" on the stage, and the fixed words in one place', () => {
  const sec = PAGE_HTML.slice(PAGE_HTML.indexOf('<section id="step-console"'), PAGE_HTML.indexOf('</section>', PAGE_HTML.indexOf('<section id="step-console"')));
  // The Life Map's step says "(optional)"
  // Going further takes the Life Map's place; each number has a tick beside it, shown when the step is done
  // Going further has no number and comes after Moving in: The Console is 3 and Moving in 4
  assert.match(PAGE_HTML, /id="go-console"[^>]*><span class="num"><span class="n">3<\/span><svg class="tick"[^>]*><use[^>]*\/><\/svg><\/span> The Console<\/button>\s*<button[^>]*id="go-moving"[^>]*><span class="num"><span class="n">4<\/span><svg class="tick"[^>]*><use[^>]*\/><\/svg><\/span> Moving in<\/button>\s*<button[^>]*id="go-further"[^>]*><svg class="opt-tick"[^>]*><use[^>]*\/><\/svg> Going further \(optional\)<\/button>/);
  assert.ok(sec.includes('The Console is a note your companion finds at the start of every chat in a new home, like a note left on its desk. It takes the place of the system prompt: the standing instructions an AI is given before every chat. It says who it is, where things are, and how to begin.'));
  assert.ok(sec.includes('A new home is an experiment. Nobody can promise your companion will be the same there.'));
  assert.ok(!/\b(steward|being)s?\b/i.test(sec.replace(/id="[^"]*"|for="[^"]*"|aria-[a-z]+="[^"]*"/g, '')), 'plain words on the stage');
  const ui = fs.readFileSync(path.join(__dirname, '../src/ui.js'), 'utf8');
  const conUi = ui.slice(ui.indexOf('/* ------------------------------------------------------------ the Console */'), ui.indexOf('/* ------------------------------------------------------------ wiring */'));
  assert.ok(!/'[^']*\b(steward|being)s?\b[^']*'/i.test(conUi.replace(/'[a-z-]+-name'/g, '')), 'no "steward" or "being" in the screen\'s Console words');
  // the plain path comes before anything optional
  const at = (w) => sec.indexOf(w);
  // Quick fill, then More folded shut, then its own words, then Make; no Advanced
  assert.ok(at('id="pp-quick"') < at('<details id="pp-more"') && at('<details id="pp-more"') < at('<details id="con-words"') && at('id="con-words"') < at('id="con-make"') && at('id="con-advanced"') < 0);
  assert.ok(at('value="chatapp" checked') > 0, 'default: ChatGPT or another chat app');
  // each fixed block is one named constant in src/console.js
  const src = fs.readFileSync(path.join(__dirname, '../src/console.js'), 'utf8');
  for (const k of Object.keys(CON.WORDS)) assert.equal((src.match(new RegExp('var ' + k + ' = ', 'g')) || []).length, 1, k);
  assert.ok(!/—/.test(src));
});
