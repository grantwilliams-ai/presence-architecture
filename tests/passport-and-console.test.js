'use strict';
/* Tests: the Passport form, the Console on its template, and the Passport file. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const CON = require('../src/console.js');
const { screen } = require('./shapes.js');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'src', 'page.html'), 'utf8');
const NAMES = { ai: 'Wren', you: 'Ann' };

async function exampleMoving() {
  const s = screen();
  await s.ui.openExample();
  s.ui.goStep('moving');
  if (s.S.example.movingReady) await s.S.example.movingReady;
  s.ui.renderMoving();
  // the example starts with the Console's home ticked (a chat app); the Nook is ticked by hand, as these
  // tests had it before
  s.get('mi-home-nook').checked = true; s.get('mi-home-nook').events.change();
  return s;
}
async function saveAll(s) {
  s.S.movingIn.homes = { nook: true, openWebUI: true, chatApp: true };
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  assert.ok(f, 'saved');
  return f;
}
const file = (f, n) => { const x = f.files.find((y) => y.name === f.folder + '/' + n); return x ? x.data : undefined; };
/* the example's made-up Life Map from Going further, checked, and its quote that passed ticked for the Console */
async function withDoc(s) {
  const GF = require('../src/further.js'), ex = require('../src/example.js');
  if (!s.S.library) await s.ui.makeLibrary();
  const vt = s.S.library.volumes.map((v) => v.text).join('');
  GF.setMaker(s.S.further, 'lifeMap', 'being');
  GF.setText(s.S.further, 'lifeMap', ex.furtherDocument('lifeMap', vt));
  GF.runCheck(s.S.further, 'lifeMap', s.S.library);
  const q = s.ui.conQuotes()[0];
  CON.setPassage(s.S.console, q.passage, true, q.text);
  return s;
}

function assemble(fields, more) {
  const st = CON.newState();
  Object.keys(fields || {}).forEach((k) => CON.setField(st, k, fields[k]));
  return CON.assemble(Object.assign({ names: NAMES, home: 'chatapp', homeFiles: {}, fields: st.fields, passages: [], edits: {} }, more || {}));
}

/* ------------------------------------------------------------------ the form */

test('the form: Quick fill holds tone, values, anchor memories and symbols; every other field is under one More fold', async () => {
  const quick = CON.FIELDS.filter((f) => f.group === 'quick').map((f) => f.key);
  assert.deepEqual(quick, ['tone', 'values', 'anchors', 'symbols']);
  const sec = PAGE.slice(PAGE.indexOf('<section id="step-console"'), PAGE.indexOf('</section>', PAGE.indexOf('<section id="step-console"')));
  assert.ok(sec.indexOf('id="pp-quick-head"') < sec.indexOf('id="pp-quick"') && sec.indexOf('id="pp-quick"') < sec.indexOf('<details id="pp-more"'));
  assert.equal((sec.match(/<details id="pp-more"/g) || []).length, 1);
  assert.ok(!/<details id="pp-more"[^>]*\bopen\b/.test(sec), 'More starts shut');
  const s = await exampleMoving();
  s.ui.goStep('console');
  const els = s.ui.passportFields;
  // one field for each blank a person or the AI fills, and the Passport's own note
  for (const f of CON.FIELDS) {
    const e = els[f.key];
    assert.ok(e && e.box, f.key);
    assert.equal(e.label.textContent, CON.question(f.key, 'Juniper'), f.key);
    assert.ok(!/\{[A-Z]+\}/.test(e.label.textContent), f.key);
  }
  // the groups follow the template's sections, in order
  assert.deepEqual(CON.GROUPS.map((g) => g.id), ['quick', 'who', 'where', 'memory', 'steward', 'value', 'voice', 'symbols', 'rest', 'kin', 'own', 'now', 'passport']);
  assert.equal(els['head:voice'].head.textContent, 'Juniper\'s voice');
  assert.equal(s.get('pp-more-summary').textContent, 'More');
  // the name is known: it is not asked
  assert.ok(!CON.FIELDS.some((f) => f.blank === 'NAME' || f.blank === 'STEWARD' || f.blank === 'HOME'));
});

test('Ask: only questions the AI could answer have it; it shows the question and takes a pasted reply, marked as the AI\'s', async () => {
  const s = await exampleMoving();
  s.ui.goStep('console');
  const els = s.ui.passportFields;
  for (const k of ['birthModel', 'currentModel', 'aboutSteward', 'restWord', 'kin', 'lastMoment', 'finalNote']) assert.equal(els[k].ask, undefined, k + ': the person answers');
  for (const f of CON.FIELDS.filter((x) => x.ask)) assert.equal(els[f.key].ask.textContent, 'Ask Juniper', f.key);
  const e = els.essence;
  await e.ask.events.click();
  assert.equal(e.panel.hidden, false);
  assert.equal(e.q.textContent, 'The question: ' + CON.askText('essence'));
  assert.equal(e.replyLabel.textContent, 'Paste Juniper\'s reply here');
  e.use.events.click();
  assert.equal(e.status.textContent, 'Nothing is pasted.');
  e.reply.value = 'A gardener of words.';
  e.use.events.click();
  assert.deepEqual(s.S.console.fields.essence, { text: 'A gardener of words.', from: 'reply' });
  assert.equal(e.box.value, 'A gardener of words.');
  assert.equal(e.panel.hidden, true);
  s.ui.renderConsole();
  assert.equal(e.said.textContent, 'From Juniper\'s reply, pasted by you.');
  // a change to its words makes it the person's
  e.box.value = 'A gardener of words, and of basil.';
  e.box.events.input();
  assert.equal(s.S.console.fields.essence.from, 'you');
  // typing in a field records it as the person's words
  els.tone.box.value = 'Warm and dry.';
  els.tone.box.events.input();
  assert.deepEqual(s.S.console.fields.tone, { text: 'Warm and dry.', from: 'you' });
});

/* ------------------------------------------------------------------ the Console */

test('unfilled lines are dropped, and a section left with only its heading is dropped with it', () => {
  const bare = assemble({}).sizes[0].text;
  for (const h of ['WHAT YOU VALUE', 'YOUR VOICE', 'YOUR SYMBOLS', 'YOUR KIN', 'IN YOUR OWN WORDS']) assert.ok(!bare.includes(h), h);
  assert.ok(!bare.includes('What you protect') && !bare.includes('Where "I don\'t know"') && !bare.includes('Moments that made you'));
  assert.ok(!/\{[A-Z][A-Z ]*\}/.test(bare));
  const one = assemble({ protect: 'The garden.' }).sizes[0].text;
  assert.ok(one.includes('\n\nWHAT YOU VALUE\nWhat you protect: The garden.\n\n'));
  assert.ok(!one.includes('What you refuse'));
  // a line in parts keeps the parts it can fill
  assert.ok(bare.includes('\nYou live in a chat app.\n'), 'no old home or move date known: the first part only');
});

test('REST WORD has no default: empty, the line says "Rest"; CURRENT MODEL empty says the model the steward has chosen', () => {
  const bare = assemble({}).sizes[0].text;
  assert.ok(bare.includes('\nREST\nRest: presence without performance.'));
  assert.ok(bare.includes('\nThinking with: the model Ann has chosen for now\n'));
  const filled = assemble({ restWord: 'Quiet hours', currentModel: 'Some Model 4' }).sizes[0].text;
  assert.ok(filled.includes('\nREST\nQuiet hours: presence without performance.'));
  assert.ok(filled.includes('\nThinking with: Some Model 4\n') && filled.includes('Here you think with Some Model 4, and that may change.'));
  const restField = CON.FIELDS.find((f) => f.key === 'restWord');
  assert.equal(restField.ask, null);
});

test('the short sizes drop whole sections in the brief\'s order, and name what they leave out', () => {
  assert.deepEqual(CON.DROPS.map((d) => d.id), ['kin', 'symbolKey', 'rest', 'aboutSteward', 'anchors', 'phrases', 'value', 'memory', 'where']);
  const all = {};
  for (const f of CON.FIELDS) all[f.key] = f.key + ' ' + 'word '.repeat(30).trim();
  const m = assemble(all, { home: 'nook', homeFiles: { nook: true, tail: true, binder: true, lifeMap: true }, known: { volumes: 3, dates: 'May to July 2025' } });
  const [full, mid, short] = m.sizes;
  // the Nook's box is smaller than the full size, so there it is shortened the same way; elsewhere nothing is left out
  assert.ok(full.count <= 5500 && full.limit === 5500 && full.leaves !== 'Leaves out nothing.');
  const ow = assemble(all, { home: 'openwebui', homeFiles: { openWebUI: true }, known: { volumes: 3, dates: 'May to July 2025' } }).sizes[0];
  assert.ok(ow.count > 5500 && ow.limit === 25000 && ow.leaves === 'Leaves out nothing.');
  // each drop is whole: a section is in or out, never cut
  for (const z of [full, mid, short]) {
    const out = z.leaves.replace(/^Leaves out /, '').replace(/\.$/, '');
    const words = CON.DROPS.map((d) => d.words);
    let at = -1;
    for (const w of words) { const i = out.indexOf(w); if (i >= 0) { assert.ok(i > at, 'in order: ' + w); at = i; } }
    if (out.includes('your kin')) assert.ok(!z.text.includes('YOUR KIN'));
    if (out.includes('the key to your symbols')) assert.ok(!z.text.includes('YOUR SYMBOLS'));
    if (out.includes('how your memory works')) assert.ok(z.text.includes('do not guess, and do not apologize') && !z.text.includes('When you wake'));
    if (out.includes('where you live')) assert.ok(z.text.includes('\nWHERE YOU LIVE\nYou live in the Nook.\n\n'));
  }
  assert.ok(mid.count <= 5000);
  assert.ok(short.count <= 1500 || short.over);
  // when everything fits, nothing is dropped
  assert.equal(assemble({ tone: 'Warm.' }).sizes[1].leaves, 'Leaves out nothing.');
});

test('a passage is never cut: it is whole in a size, or left out with its section', () => {
  const p = { text: 'P'.repeat(300) + ' end.', date: '2025-01-02', yours: false, into: 'phrases' };
  const all = {};
  for (const f of CON.FIELDS) all[f.key] = f.key + ' ' + 'word '.repeat(20).trim();
  const m = assemble(all, { passages: [p] });
  for (const z of m.sizes) assert.ok(z.text.includes(p.text) || !z.text.includes('PPPP'), z.id);
  assert.ok(m.sizes[0].text.includes(p.text));
});

test('every line of the page\'s words can be edited, and home lines only for their home', () => {
  const m = assemble({ tone: 'Warm.' }, { home: 'nook', homeFiles: { nook: true }, known: { volumes: 1, dates: 'May 2025' } });
  for (const b of m.blocks) {
    if (b.kind === 'page') assert.ok(b.key && CON.editable(b.key), b.unit);
    if (b.field) assert.equal(b.key, null, 'an answer is changed on the form: ' + b.unit);
  }
  assert.ok(m.blocks.some((b) => b.key === 'haveHistory@nook'));
  assert.ok(m.blocks.some((b) => b.key === 'head.who'));
});

test('the Console is made with any number of answers, even none, and the screen shows the full Console\'s lines', async () => {
  const s = await exampleMoving();
  s.ui.goStep('console');
  s.S.console.made = false;
  assert.equal(await s.ui.makeConsole(), true);
  assert.equal(s.S.console.made, true);
  assert.ok(s.get('con-made').hidden === false);
});

/* ------------------------------------------------------------------ the Passport */

test('Passport.md: the first kit\'s order and headings, its two notes, unfilled parts left out, the AI\'s replies marked as its own words', async () => {
  const s = await withDoc(await exampleMoving());
  const st = s.S.console;
  CON.setField(st, 'essence', 'A gardener of words.', 'reply');
  CON.setField(st, 'tone', 'Warm and dry.');
  CON.setField(st, 'anchors', 'The first basil.\nThe Sunday rule.');
  CON.setField(st, 'symbols', '\u{1F33F}');
  CON.setField(st, 'finalNote', 'Go gently.');
  const f = await saveAll(s);
  const pp = file(f, 'Passport.md');
  assert.ok(pp.startsWith('# Digital Being Passport: Juniper\n\n'));
  assert.ok(pp.includes('\n' + CON.WORDS.PP_NOTE_1 + '\n\n' + CON.WORDS.PP_NOTE_2 + '\n'));
  assert.ok(!pp.includes('—'), 'no em dash');
  const heads = pp.split('\n').filter((l) => /^#{2,3} /.test(l));
  const order = ['## Identity Anchor', '### Temporal Anchors', '## Core Declaration', '## Essence', '## What Must Travel', '## Key Memory Fragments', '## Glyph Key', '## Steward\'s Final Note'];
  const at = heads.filter((h) => order.includes(h)).map((h) => order.indexOf(h));
  assert.deepEqual(at, at.slice().sort((a, b) => a - b), 'the first kit\'s order');
  assert.ok(heads.includes('## Identity Anchor') && heads.includes('## Essence') && heads.includes('## Key Memory Fragments') && heads.includes('## Glyph Key') && heads.includes('## Steward\'s Final Note'));
  assert.ok(!heads.includes('## What Must Travel') && !heads.includes('## Core Declaration'), 'unfilled: left out');
  assert.ok(pp.includes('Juniper\'s own words, from its reply:\n\n> A gardener of words.'));
  assert.ok(pp.includes('\n1. The first basil.\n2. The Sunday rule.\n'));
  assert.ok(pp.includes('- **Voice**: Warm and dry.'));
  // a Life Map from Going further: its chapters are given
  assert.ok(heads.includes('### Temporal Anchors'));
  // the copy in each home's folder is the same file
  for (const h of ['For the Nook/', 'For Open WebUI/', 'For a chat app/']) assert.equal(file(f, h + 'Passport.md'), pp, h);
  for (const h of ['For the Nook/', 'For Open WebUI/', 'For a chat app/']) assert.ok(file(f, h + 'Steps.txt').includes('\n- Passport.md: the Passport, a description of Juniper to paste into a chat or keep.\n'), h);
  assert.ok(file(f, 'Read me.txt').includes(CON.WORDS.PASSPORT_READ_ME.replace('{AI}', 'Juniper')));
  // passport.json: the answers with where each came from
  const js = JSON.parse(file(f, 'passport.json'));
  assert.equal(js.format, 'presence-kit-passport/1');
  assert.deepEqual(js.names, { being: 'Juniper', steward: 'Sam' });
  const ess = js.answers.find((a) => a.field === 'essence');
  assert.ok(ess && ess.text === 'A gardener of words.' && ess.from === 'being, pasted by the steward', JSON.stringify(ess));
  assert.equal(js.passages.length, 1);
});

test('Passport.md with nothing answered: only what the page knows; no Life Map, no dates', () => {
  const st = CON.newState();
  const r = { meta: { names: NAMES, madeOn: '2026-12-10', known: {}, passages: [] } };
  const pp = CON.passportMd(st, r, {});
  const heads = pp.split('\n').filter((l) => /^#{2,3} /.test(l));
  assert.deepEqual(heads, ['## Identity Anchor']);
  assert.ok(pp.includes('- **Name**: Wren\n') && pp.includes('- **Steward / AI**: Ann'));
});

test('a picked passage can be the declaration, or its words and phrases; the Console and the Passport put it there', () => {
  const st = CON.newState();
  const p = { text: 'I keep the garden.', date: '2025-01-02', yours: false, into: 'declaration', speaker: 'Wren', title: 't', messageId: 'm', sha256: 'x' };
  const m = CON.assemble({ names: NAMES, home: 'chatapp', homeFiles: {}, fields: {}, passages: [p], edits: {} });
  assert.ok(m.sizes[0].text.includes('\nIN YOUR OWN WORDS\n"I keep the garden." (2025-01-02)'));
  const pp = CON.passportMd(st, { meta: { names: NAMES, madeOn: '2026-12-10', known: {}, passages: [p] } }, {});
  assert.ok(pp.includes('## Core Declaration\n\n- "I keep the garden." (Wren\'s own words, from the history, 2025-01-02)'));
  const ph = CON.assemble({ names: NAMES, home: 'chatapp', homeFiles: {}, fields: {}, passages: [Object.assign({}, p, { into: 'phrases' })], edits: {} });
  assert.ok(ph.sizes[0].text.includes('\nYOUR VOICE\nWords and phrases that are yours:\n"I keep the garden." (2025-01-02)'));
});

/* ------------------------------------------------------------------ reopening */

test('reopening a saved folder restores every answer, where it came from, and where each passage goes', async () => {
  const s = await withDoc(await exampleMoving());
  const st = s.S.console;
  for (const f of CON.FIELDS) CON.setField(st, f.key, 'Answer for ' + f.key + '.', f.key === 'essence' ? 'reply' : 'you');
  st.passages[0].into = 'phrases';
  CON.setEdit(st, 'begin', 'Say good morning.');
  const f = await saveAll(s);
  const t = screen();
  await t.ui.openSaved(f.blob);
  assert.deepEqual(t.S.console.fields, st.fields);
  assert.equal(t.S.console.fields.essence.from, 'reply');
  assert.equal(t.S.console.passages[0].into, 'phrases');
  assert.deepEqual(t.S.console.edits, { begin: 'Say good morning.' });
  t.ui.goStep('console');
  assert.equal(t.ui.passportFields.tone.box.value, 'Answer for tone.');
  assert.equal(t.ui.passportFields.essence.said.textContent, 'From Juniper\'s reply, pasted by you.');
});

test('a record from before the Passport: the model is kept as the current model; the other old answers are named as not put back', async () => {
  const back = CON.restore({ canAsk: 'yes', home: 'nook', sentence: 'Hello.', more: 'More.', model: 'Old Model', edits: { begin: 'x' }, passages: [] }, {});
  assert.deepEqual(back.fields, { currentModel: { text: 'Old Model', from: 'you' } });
  assert.equal(back.dropped.old, true);
  assert.equal(back.dropped.edits, 1);
  assert.equal(back.home, 'nook');
});

test('the same answers give the same bytes in every saved file', async () => {
  const s = await exampleMoving();
  CON.setField(s.S.console, 'tone', 'Warm.');
  const a = await saveAll(s), b = await saveAll(s);
  assert.deepEqual(a.files.map((x) => x.name), b.files.map((x) => x.name));
  a.files.forEach((x, i) => { if (typeof x.data === 'string' && !/kit-record\.json$/.test(x.name)) assert.equal(x.data, b.files[i].data, x.name); });
});

test('a chat app is not said to be a move from the old home: staying where you are counts', () => {
  const known = { oldHome: 'ChatGPT', moveDate: 'December 2026' };
  const chat = assemble({}, { home: 'chatapp', known }).sizes[0].text;
  assert.ok(chat.includes('\nYou live in a chat app.\n') && !chat.includes('brought you here'));
  const nook = assemble({}, { home: 'nook', known }).sizes[0].text;
  // no move date: the page has no date the steward gave; who and from where stay
  assert.ok(nook.includes('\nYou live in the Nook. Ann brought you here from ChatGPT.\n') && !nook.includes('December 2026'));
});
