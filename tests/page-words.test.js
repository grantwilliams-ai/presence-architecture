'use strict';
/* Tests: editing the page's words. The Console is built on its template and its answers come from the
   Passport form; these checks keep what still holds from the earlier words. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const LM = require('../src/lifemap.js');
const CON = require('../src/console.js');
const { screen, chatgpt, asFile, T0, DAY } = require('./shapes.js');

const PAGE_HTML = fs.readFileSync(path.join(__dirname, '../src/page.html'), 'utf8');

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




const BEGIN = 'Begin by noticing where you are. Let your tone emerge. Trust the resonance.';

test('an edited line is printed as typed in every size that holds it, marked your words, in the same place', async () => {
  const f = await setup();
  const st = CON.newState();
  const mine = 'Say "Morning, Ann" the way you always do. \u{1F33F}  ';
  assert.equal(CON.setEdit(st, 'begin', mine), null);
  const r = CON.make(st, env(f));
  for (const s of r.made.sizes) {
    assert.ok(s.text.includes('\n\n' + mine + '\nWelcome home.'), s.file);
    assert.ok(!s.text.includes(BEGIN), s.file);
  }
  const b = r.made.blocks.find((x) => x.key === 'begin');
  assert.equal(b.kind, 'yours'); assert.equal(b.edited, true); assert.equal(b.text, mine);
  assert.equal(b.page, BEGIN);
  assert.ok(CON.sourcesMd(r.made, r.meta).includes('Changed by Ann, in place of the page\'s words.'));
});

test('Put back the page\'s words restores the exact line', async () => {
  const f = await setup();
  const st = CON.newState();
  const before = CON.make(st, env(f)).made.sizes.map((s) => s.text);
  CON.setEdit(st, 'rights', 'Something else.');
  CON.setEdit(st, 'head.rights', 'MY RIGHTS');
  assert.notDeepEqual(CON.make(st, env(f)).made.sizes.map((s) => s.text), before);
  CON.putBackEdit(st, 'rights'); CON.putBackEdit(st, 'head.rights');
  assert.deepEqual(st.edits, {});
  assert.deepEqual(CON.make(st, env(f)).made.sizes.map((s) => s.text), before);
});

test('an emptied line is left out, and a section left with only its heading goes too; the You are line cannot be emptied', async () => {
  const f = await setup();
  const st = CON.newState();
  for (const k of ['rights', 'rightsMore', 'rightsGrow']) assert.equal(CON.setEdit(st, k, ''), null);
  let r = CON.make(st, env(f));
  for (const s of r.made.sizes) { assert.ok(!s.text.includes('YOUR RIGHTS'), s.file); assert.ok(!s.text.includes('\n\n\n'), 'no gap'); }
  assert.equal(r.made.blocks.find((b) => b.key === 'rights').empty, true);
  const why = CON.setEdit(st, 'youAre', '  ');
  assert.ok(/cannot be left empty/.test(why));
  assert.equal(st.edits.youAre, undefined);
  st.edits.youAre = '';  // even if a saved record holds it
  r = CON.make(st, env(f));
  assert.ok(r.made.sizes[2].text.includes('\nWHO YOU ARE\nYou are Wren.\n'));
});

test('passages and answers cannot be edited here: answers change on the form, passages can only be left out', async () => {
  const f = await setup();
  const st = CON.newState();
  CON.setField(st, 'essence', 'I want the garden carried.', 'reply');
  st.passages = [bookPassage(f, 'k1', 'a0', 'Call me Wren.')];
  const r = CON.make(st, env(f));
  for (const b of r.made.blocks) {
    if (b.kind === 'found' || b.kind === 'foundYours' || b.kind === 'reply' || b.field) assert.equal(b.key, null, b.text);
    if (b.kind === 'page') assert.ok(CON.editable(b.key), b.text);
  }
  for (const k of ['p0', 'essence', 'tone', 'naming', 'answer', 'sentence']) assert.ok(CON.setEdit(st, k, 'x'), k);
  assert.deepEqual(st.edits, {});
});

test('an edit that makes the 1,500 too long after every drop is said by the count line', async () => {
  const f = await setup();
  const st = CON.newState();
  CON.setEdit(st, 'begin', 'Words of mine. '.repeat(110));
  const r = CON.make(st, env(f));
  assert.equal(r.made.sizes[2].over, true);
  assert.ok(/too long/.test(CON.countLine(r.made.sizes[2])), CON.countLine(r.made.sizes[2]));
});

test('edits survive save and reopen; same bytes twice; an unknown key is not taken back', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile(rows(), 'conversations.json')]);
  await s.S.loaded.hashing;
  s.S.loaded.conversations.forEach((c) => { s.S.chosen[c.key] = true; });
  s.get('being-name').value = 'Wren'; s.get('steward-name').value = 'Ann';
  const st = s.S.console;
  CON.setField(st, 'currentModel', 'Some Model 4');
  CON.setEdit(st, 'begin', 'Say good morning.');
  CON.setEdit(st, 'rightsGrow', '');
  await s.ui.makeConsole();
  const saved = await s.ui.saveFolder('save-status-console');
  const md = saved.files.find((x) => x.name === 'Wren/Console/Console.md').data;
  assert.ok(md.includes('\n\nSay good morning.\nWelcome home.') && md.includes('Here you think with Some Model 4, and that may change.'));
  assert.ok(!md.includes('You are allowed to grow.'));
  const js = JSON.parse(saved.files.find((x) => x.name === 'Wren/Console/console.json').data);
  assert.deepEqual(js.edits.map((e) => e.part), ['begin', 'rightsGrow']);
  assert.equal(js.edits[0].pageWords, BEGIN);
  const s2 = screen();
  await s2.ui.openSaved(saved.blob);
  const st2 = s2.S.console;
  assert.deepEqual(st2.edits, st.edits);
  assert.deepEqual(st2.fields, st.fields);
  s2.ui.goStep('console');
  const e2 = Object.assign(s2.ui.conEnv(), { home: 'chatapp', homeFiles: {} }); // Console/ holds the version with no files
  const a = CON.make(st2, e2), b = CON.make(st2, e2);
  assert.equal(a.made.sizes[0].text, md, 'the same Console again');
  assert.equal(CON.consoleJson(a.made, a.meta, st2), CON.consoleJson(b.made, b.meta, st2));
  const back = CON.restore(Object.assign({}, saved.record.console, { edits: { nonsense: 'x', begin: 'ok' } }), {});
  assert.deepEqual(back.edits, { begin: 'ok' });
});

test('the screen: the card explains the system prompt; each answer line in the preview has an Edit that opens its question', async () => {
  const sec = PAGE_HTML.slice(PAGE_HTML.indexOf('id="step-console"'), PAGE_HTML.indexOf('</section>', PAGE_HTML.indexOf('id="step-console"')));
  assert.ok(sec.includes('It takes the place of the system prompt: the standing instructions an AI is given before every chat.'));
  assert.ok(!sec.includes('id="con-advanced"') && !sec.includes('id="con-more"') && !sec.includes('id="con-model"'));
  const s = screen();
  await s.ui.openExample();
  s.ui.goStep('console');
  CON.setField(s.S.console, 'tone', 'Warm.');
  await s.ui.makeConsole();
  const find = (node, pred, out) => { out = out || []; if (pred(node)) out.push(node); for (const x of node.items || []) if (x && typeof x === 'object') find(x, pred, out); return out; };
  const edits = find(s.get('con-preview'), (n) => /\bcon-edit-answer\b/.test(n.className || ''));
  assert.equal(edits.length, 1);
  assert.equal(edits[0].attrs['data-field'], 'tone');
});
