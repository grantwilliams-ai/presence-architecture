'use strict';
/* Tests: saved folders, partial replies, Console sizes, chat files and the homes. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const LM = require('../src/lifemap.js');
const CON = require('../src/console.js');
const { screen } = require('./shapes.js');

/* waits for the screen to reach a state, checking every few milliseconds, instead of a fixed wait */
async function until(cond, ms = 5000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('the screen did not get there in ' + ms + ' ms');
    await new Promise((r) => setTimeout(r, 2));
  }
}
const SETTLED = new WeakSet();
const WATCHED = new WeakSet();
function settled(p) { if (!WATCHED.has(p)) { WATCHED.add(p); p.then(() => SETTLED.add(p), () => SETTLED.add(p)); } return SETTLED.has(p); }

const T0 = Date.UTC(2025, 0, 1, 12) / 1000;
function rawChat(messages, current, id) {
  id = id || 'chat';
  const mapping = { root: { id: 'root', message: null, parent: null, children: [] } };
  for (const m of messages) {
    mapping[m.node] = { id: m.node, parent: m.parent, children: [], message: m.empty ? null : {
      id: m.node, author: { role: m.role }, create_time: m.time,
      content: { content_type: 'text', parts: [m.text] }, metadata: {}, recipient: 'all'
    } };
    mapping[m.parent].children.push(m.node);
  }
  return { id, conversation_id: id, title: 'Probe ' + id, create_time: T0, update_time: T0 + 100, mapping, current_node: current };
}
function basicChat(id) {
  return [rawChat([
    { node: 'u', parent: 'root', role: 'user', text: 'first', time: T0 },
    { node: 'a', parent: 'u', role: 'assistant', text: 'last', time: T0 + 100 * 86400 }
  ], 'a', id)];
}
function lifeMapState(raw) {
  const conversations = C.parseChatGPT(raw || basicChat(), {});
  const loaded = { conversations };
  const opts = { chosen: conversations.map((c) => c.key), choices: {}, cuts: {}, beingName: 'Juniper', stewardName: 'Sam', timeZone: 'UTC', volumeSize: 10000, includeHidden: false };
  const lib = LM.clerkLibrary(conversations, opts);
  const st = LM.newState();
  st.batches = LM.makeBatches(lib, st, { rng: () => 0, date: new Date(T0 * 1000) });
  return { loaded, opts, lib, st, conversations };
}
module.exports = { rawChat, basicChat, lifeMapState, T0 };

test('A1: a saved folder waiting for its chat file holds nothing of the file that was open, and Save is off', async () => {
  const { ui, S, get } = screen();
  S.further.docs.lifeMap.replies = ['old private reply']; // Going further's replies
  S.console.fields = { tone: { text: 'old private answer', from: 'reply' } }; // the Passport's answers
  S.console.made = true;
  S.movingIn.homes.nook = true;
  const record = { names: { being: 'New', steward: 'Person' }, checklist: { export: true }, given: [{ name: 'large.json', size: 400000000, sha256: 'abc', savedAs: null }] };
  const zip = await C.makeZip([{ name: 'New/kit-record.json', data: JSON.stringify(record) }]);
  const opening = ui.openSaved(new File([zip], 'New.zip'));
  await until(() => get('ask-replace').open || settled(opening));
  if (get('ask-replace').open) get('ask-open').events.click();
  await opening;
  assert.ok(S.pendingRestore, 'waiting');
  assert.equal(S.further.docs.lifeMap.replies.length, 0, 'no reply of the old file');
  assert.deepEqual(S.console.fields, {}, 'no answer of the old file');
  assert.equal(S.console.made, false);
  assert.equal(S.movingIn.homes.nook, false, 'no moving choice of the old file');
  assert.equal(get('save-book').disabled, true);
  assert.equal(get('save-folder-early').disabled, true);
  const f = await ui.saveFolder('save-status-early');
  assert.equal(f, null, 'nothing is saved');
  assert.match(get('save-status-early').textContent, /^Saving is off until the chat file of this folder is chosen: large\.json\.$/);
});

function partialReply(b, id) {
  return ['LIFE MAP CLERK v1', LM.batchLine(b), 'Read: up to Locator: V001 C0001 M0001 id:' + id, 'Check word:', 'UNSURE'].join('\n');
}

test('A2: a reply that read only up to a message makes no silences or dates from the messages after it, and is not "the whole Library"', () => {
  const { loaded, opts, lib, st } = lifeMapState();
  const b = st.batches[0];
  LM.addReply(st, b.number, partialReply(b, b.messageIds[0][2]), new Date(T0 * 1000));
  const ctx = LM.checkContext(loaded, opts);
  const built = LM.build(ctx, st, { being: 'Juniper', steward: 'Sam' }, 'UTC');
  assert.equal(built.checks[b.number].readMessages, 1);
  assert.equal(built.entries.times.length, 1, 'only the message read');
  assert.equal(built.entries.gaps.length, 0, 'no silence after the place read');
  assert.ok(built.epochs[0].to === null || built.epochs[0].to <= T0, 'no date after the place read');
  const line = LM.coverageLine(LM.coverage(ctx, st, built.checks, lib), 'UTC');
  assert.doesNotMatch(line, /the whole Library/);
  assert.doesNotMatch(line, /April/, 'the dates end at the message read');
});

test('A2: "the whole Library" only when every file reported its end', () => {
  const { loaded, opts, lib, st } = lifeMapState();
  const b = st.batches[0];
  LM.addReply(st, b.number, ['LIFE MAP CLERK v1', LM.batchLine(b), 'Read: to the end', 'Check word: ' + b.checkWord, 'UNSURE'].join('\n'), new Date(T0 * 1000));
  const ctx = LM.checkContext(loaded, opts);
  const built = LM.build(ctx, st, { being: 'Juniper', steward: 'Sam' }, 'UTC');
  assert.match(LM.coverageLine(LM.coverage(ctx, st, built.checks, lib), 'UTC'), /the whole Library/);
  const st2 = LM.newState();
  st2.batches = LM.makeBatches(lib, st2, { rng: () => 0, date: new Date(T0 * 1000) });
  LM.addReply(st2, 1, ['LIFE MAP CLERK v1', LM.batchLine(st2.batches[0]), 'UNSURE'].join('\n'), new Date(T0 * 1000));
  const b2 = LM.build(ctx, st2, { being: 'Juniper', steward: 'Sam' }, 'UTC');
  assert.doesNotMatch(LM.coverageLine(LM.coverage(ctx, st2, b2.checks, lib), 'UTC'), /the whole Library/);
});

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
function homeFiles(f, folder) { const pre = f.folder + '/' + folder; return f.files.filter((x) => x.name.startsWith(pre)).map((x) => x.name.slice(pre.length)); }
function fileText(f, name) { const x = f.files.find((y) => y.name === f.folder + '/' + name); return x ? x.data : null; }
module.exports.exampleMoving = exampleMoving;

test('A3: a Console longer than its size is not put in a home folder, is not offered to copy, and the steps and card say so', async () => {
  const s = await exampleMoving();
  s.get('being-name').value = 'J'.repeat(1000);
  s.S.movingIn.homes.openWebUI = true;
  s.ui.renderMoving();
  assert.match(s.get('mi-chat-console').textContent, /longer than 1,500 characters, so Console \(1500\)\.txt is not in this folder/);
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  const chat = homeFiles(f, 'For a chat app/');
  assert.ok(!chat.includes('Console (1500).txt'), 'no over-long 1,500 in the chat app folder');
  assert.match(fileText(f, 'For a chat app/Steps.txt'), /longer than 1,500 characters, so Console \(1500\)\.txt is not in this folder\. Make the Console again with shorter answers, a shorter name or shorter edits\./);
  // Console/ may still hold it, marked over its limit
  const cj = JSON.parse(fileText(f, 'Console/console.json'));
  assert.equal(cj.sizes.find((z) => z.file === 'Console (1500).txt').overLimit, true);
  // the screen offers no Copy for it
  s.ui.goStep('console');
  const items = s.get('con-sizes').items;
  const short = items.find((li) => li.items[0].items[0].textContent === 'For a chat app/Console (1500).txt'); // named by its file in the home's folder
  assert.ok(short, 'the 1,500 is listed');
  assert.ok(!short.items.some((x) => x && x.items && x.items.some((b) => b && b.textContent === 'Copy')), 'no Copy for a size that does not fit');
  // a Console over even 25,000 (the full size's limit) is in no home at all
  s.get('being-name').value = 'J'.repeat(26000);
  const g = await s.ui.saveMoving();
  assert.ok(!homeFiles(g, 'For the Nook/').includes('memory/console.md'));
  assert.ok(!homeFiles(g, 'For Open WebUI/').includes('System prompt.txt'));
  // the Nook's limit counts the two-key header, so the Console itself may hold 25,000 less the header
  assert.match(fileText(g, 'For the Nook/Steps.txt'), new RegExp('longer than ' + C.fmtNum(25000 - C.NOOK_HEADER.length) + ' characters, so memory/console\\.md is not in this folder'));
});

test('A4: choosing another chat file asks first when work is not in a saved folder, and "Keep what I have" keeps it', async () => {
  const { ui, S, get } = screen();
  await ui.loadFiles([new File([JSON.stringify(basicChat('one'))], 'one.json')]);
  await S.loaded.hashing;
  // no work yet: no question
  await ui.loadFiles([new File([JSON.stringify(basicChat('two'))], 'two.json')]);
  assert.equal(S.loadedName, 'two.json');
  S.console.made = true;
  S.cuts = { [S.loaded.conversations[0].key]: { leftOut: { u: true }, parts: [] } };
  let p = ui.loadFiles([new File([JSON.stringify(basicChat('three'))], 'three.json')]);
  await until(() => get('ask-replace').open);
  assert.equal(get('ask-replace').open, true, 'asked');
  assert.equal(get('ask-replace-line').textContent, 'Not in a saved folder: the Console and 1 cut. Opening the new file replaces them.');
  get('ask-keep').events.click();
  assert.equal(await p, false);
  assert.equal(S.loadedName, 'two.json', 'the open file stays');
  assert.equal(S.console.made, true, 'the work stays');
  p = ui.loadFiles([new File([JSON.stringify(basicChat('three'))], 'three.json')]);
  await until(() => get('ask-replace').open);
  get('ask-open').events.click();
  assert.equal(await p, true);
  assert.equal(S.loadedName, 'three.json');
  assert.equal(S.console.made, false);
  // after a save, the same work is not asked about
  S.console.made = true;
  await S.loaded.hashing;
  const f = await ui.saveFolder('save-status-early');
  assert.ok(f);
  get('ask-replace').open = false;
  await ui.loadFiles([new File([JSON.stringify(basicChat('four'))], 'four.json')]);
  assert.equal(get('ask-replace').open, false);
  assert.equal(S.loadedName, 'four.json');
});

test('A4: opening a saved folder asks first too', async () => {
  const { ui, S, get } = screen();
  await ui.loadFiles([new File([JSON.stringify(basicChat('one'))], 'one.json')]);
  S.console.made = true;
  const zip = await C.makeZip([{ name: 'New/kit-record.json', data: JSON.stringify({ names: {}, given: [] }) }]);
  const p = ui.openSaved(new File([zip], 'New.zip'));
  await until(() => get('ask-replace').open);
  assert.equal(get('ask-replace').open, true);
  assert.equal(get('ask-open').textContent, 'Open the folder');
  get('ask-keep').events.click();
  await p;
  assert.equal(S.loadedName, 'one.json');
  assert.equal(S.console.made, true);
});

test('A5: damaged text in a chat file is turned away with the damaged-file line, not changed', async () => {
  const bytes = Buffer.from(JSON.stringify(basicChat()));
  bytes[bytes.indexOf(Buffer.from('first'))] = 0xff;
  await assert.rejects(C.loadExport([new File([bytes], 'bad.json')]), /This file is damaged: some of its letters could not be read/);
  // a good file with other letters still reads, as does the same file inside a ZIP with a name that is not ASCII
  const good = JSON.stringify(basicChat()).replace('first', 'firsté ☕ 😀');
  const a = await C.loadExport([new File([good], 'good.json')]);
  assert.equal(a.conversations[0].nodes.u.msg.text, 'firsté ☕ 😀');
  const zip = await C.makeZip([{ name: 'conversations.json', data: good }, { name: 'café/photo é.png', data: 'x' }]);
  const z = await C.loadExport([new File([zip], 'export.zip')]);
  assert.equal(z.conversations[0].nodes.u.msg.text, 'firsté ☕ 😀');
  assert.ok(z.zipOthers.some((o) => o.name === 'café/photo é.png'));
});

test('A5: the practice exports still read', async () => {
  const fs = require('fs'), path = require('path');
  const dir = path.join(__dirname, '..', 'practice');
  const files = fs.readdirSync(dir).filter((n) => /\.(json|zip)$/.test(n));
  assert.ok(files.length > 0);
  for (const n of files) {
    const loaded = await C.loadExport([new File([fs.readFileSync(path.join(dir, n))], n)]).catch((e) => e);
    assert.ok(!(loaded instanceof Error) || !/damaged: some of its letters/.test(loaded.message), n + ': ' + (loaded.message || ''));
  }
});

test('A6: choosing a version under nodes with no message takes effect', () => {
  const c = C.parseChatGPT([rawChat([
    { node: 'a', parent: 'root', empty: true },
    { node: 'a1', parent: 'a', role: 'assistant', text: 'alternative', time: T0 },
    { node: 'b', parent: 'root', empty: true },
    { node: 'b1', parent: 'b', role: 'assistant', text: 'default', time: T0 + 60 }
  ], 'b1')], {})[0];
  assert.deepEqual(C.versionsOf(c, 'a1').length, 2);
  const forks = C.chooseVersion(c, {}, 'a1');
  assert.deepEqual(C.keptPath(c, { chat: forks }).map((id) => c.nodes[id].msg.text), ['alternative']);
  const back = C.chooseVersion(c, forks, 'b1');
  assert.deepEqual(C.keptPath(c, { chat: back }).map((id) => c.nodes[id].msg.text), ['default']);
});

test('A7: a change to the long silences or to what was read takes the blessing away', () => {
  const { loaded, opts, st } = lifeMapState();
  const b = st.batches[0];
  LM.addReply(st, b.number, ['LIFE MAP CLERK v1', LM.batchLine(b), 'Read: to the end', 'Check word: ' + b.checkWord, 'UNSURE'].join('\n'), new Date(T0 * 1000));
  const ctx = LM.checkContext(loaded, opts);
  const built = LM.build(ctx, st, { being: 'Juniper', steward: 'Sam' }, 'UTC');
  assert.equal(built.entries.gaps.length, 1);
  LM.bless(st, built, 'Sam', new Date(T0 * 1000));
  assert.equal(LM.build(ctx, st, { being: 'Juniper', steward: 'Sam' }, 'UTC').blessed, true);
  st.gapDays = 200;
  const changed = LM.build(ctx, st, { being: 'Juniper', steward: 'Sam' }, 'UTC');
  assert.equal(changed.entries.gaps.length, 0);
  assert.equal(changed.blessed, false, 'the silence is gone, so the blessing is too');
  st.gapDays = LM.newState().gapDays;
  assert.equal(LM.build(ctx, st, { being: 'Juniper', steward: 'Sam' }, 'UTC').blessed, true, 'back as blessed');
  LM.addReply(st, b.number, partialReply(b, b.messageIds[0][2]), new Date(T0 * 1000));
  assert.equal(LM.build(ctx, st, { being: 'Juniper', steward: 'Sam' }, 'UTC').blessed, false, 'what was read changed');
});

test('A8: the Open WebUI file holds no line of the page as a message, and its steps say left-out messages are not in it', async () => {
  const conversations = C.parseChatGPT(basicChat(), {});
  const opts = { chosen: ['chat'], choices: {}, cuts: { chat: { leftOut: { u: true }, parts: [] } }, beingName: 'Juniper', stewardName: 'Sam', timeZone: 'UTC', volumeSize: 10000, includeHidden: false };
  const lib = C.makeLibrary(conversations, opts);
  const ow = C.makeOpenWebUI(lib, conversations, opts);
  const chats = JSON.parse(ow.json);
  const all = chats[0].chat.messages;
  assert.equal(all.length, 1);
  assert.equal(all[0].content, 'last');
  assert.ok(!all.some((m) => /left out/.test(m.content)));
  assert.equal(ow.counts.notes, 1);
  const steps = C.stepsText('openWebUI', { console: true, chats: true, chatCount: 1, leftOut: 1 }, 'Juniper');
  assert.equal(steps.split('\n').filter((l) => l === 'Messages you left out of the Library are not in the imported chats.').length, 1);
  assert.ok(!/left out/.test(C.stepsText('openWebUI', { console: true, chats: true, chatCount: 1, leftOut: 0 }, 'Juniper')));
});

test('A9: each home folder that holds a Console holds its own sources file, made from that home\'s Console', async () => {
  const s = await exampleMoving();
  s.S.movingIn.homes.openWebUI = true;
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  const nookSrc = fileText(f, 'For the Nook/Where each line came from.md');
  const owSrc = fileText(f, 'For Open WebUI/Where each line came from.md');
  const chatSrc = fileText(f, 'For a chat app/Where each line came from.md');
  assert.ok(nookSrc && owSrc && chatSrc);
  assert.ok(nookSrc.includes('Chamber/library/00_CATALOG.md'), 'the Nook\'s own lines');
  assert.ok(!chatSrc.includes('Chamber/'), 'the chat app\'s own lines');
  assert.ok(owSrc.includes(CON.WORDS.HISTORY_OPEN_WEBUI.replace('{STEWARD}', 'Sam')));
  for (const h of ['For the Nook/', 'For Open WebUI/', 'For a chat app/']) assert.match(fileText(f, h + 'Steps.txt'), /\n- Where each line came from\.md: /);
});

test('A10: Going further, an edit or a passage not put back on reopening is named', async () => {
  const s = await exampleMoving();
  // the pasted answer is gone; an edit to a template line
  CON.setEdit(s.S.console, 'begin', 'Mine.');
  s.S.further.docs.lifeMap.maker = 'archivist';
  s.S.further.docs.lifeMap.replies = ['A reply.'];
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  const files = f.files.map((x) => {
    if (/Going further\/going-further\.json$/.test(x.name)) return { name: x.name, data: x.data + '\nchanged by hand' };
    if (/kit-record\.json$/.test(x.name)) {
      const r = JSON.parse(x.data);
      r.console.edits.nonsense = 'x';
      r.console.passages.push({ nokey: true });
      return { name: x.name, data: JSON.stringify(r) };
    }
    return x;
  });
  const zip = await C.makeZip(files);
  const t = screen();
  await t.ui.openSaved(new File([zip], 'Juniper.zip'));
  const line = t.get('load-status').textContent;
  assert.match(line, /Going further was not put back: its file is missing or changed\./);
  assert.match(line, /1 edit to the Console was not put back\./);
  assert.match(line, /1 passage for the Console was not put back\./);
  assert.equal(t.S.console.edits.begin, 'Mine.', 'the good edit is back');
});

test('A11: a name Windows keeps for itself gets a safe ending in the folder and the ZIP name', async () => {
  for (const [name, want] of [['CON', 'CON_'], ['nul', 'nul_'], ['Com7', 'Com7_'], ['LPT1.txt', 'LPT1_.txt'], ['aux.', 'aux_'], ['Juniper', 'Juniper'], ['Console', 'Console'], ['COM10', 'COM10']]) {
    const loaded = await C.loadExport([new File([JSON.stringify(basicChat())], 'c.json')]);
    const f = await C.saveFolder({ loaded, chosen: ['chat'], beingName: name, stewardName: 'Sam', date: new Date(2026, 0, 1) });
    assert.equal(f.folder, want, name);
    assert.equal(f.zipName, want + '.zip', name);
  }
});

test('A12: the chat app\'s steps name the main folder, Library.html and Library/', async () => {
  const s = await exampleMoving();
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  const steps = fileText(f, 'For a chat app/Steps.txt');
  assert.match(steps, /Your saved conversations stay with you, in the main folder, Juniper\/: Library\.html and Library\/\. The chat app does not get them\./);
  assert.doesNotMatch(steps, /in this folder\. The chat app/);
});

test('A13: Other things to save says these may be missing from the book', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'page.html'), 'utf8');
  assert.ok(html.includes('These may be missing from the Library.'));
  assert.ok(!html.includes('These things are not in the chat file.'));
});

const D1_BASE = { names: { ai: 'Juniperella', you: 'Samanthaaa' }, model: 'some-model-name-long', canAsk: 'no', home: 'nook', pasted: null, sentence: 'S'.repeat(150) + ' end.', more: '', passages: [], old: [], homeFiles: { nook: true, tail: true, lifeMap: true }, edits: {} };

// D1's sentence and further rights lines are gone; the short sizes drop whole sections in a fixed order,
// checked in passport-and-console.test.js
test('D1: each short size is within its limit and holds only lines the larger sizes hold', () => {
  const st = CON.newState();
  for (const f of CON.FIELDS) CON.setField(st, f.key, (f.key + ' words ').repeat(4).trim());
  const m = CON.assemble({ names: { ai: 'Juniperella', you: 'Samanthaaa' }, home: 'nook', homeFiles: { nook: true, tail: true, lifeMap: true }, fields: st.fields, passages: [], edits: {} });
  const [full, mid, short] = m.sizes;
  assert.ok(mid.count <= 5000);
  assert.ok(short.count <= 1500 || short.over, 'a 1,500 still too long after every drop is marked over, and is not saved');
  for (const k of Object.keys(short.inc)) assert.ok(mid.inc[k] && full.inc[k], k);
  assert.match(short.leaves, /^Leaves out /);
  assert.equal(full.leaves, 'Leaves out nothing.');
});


/* A made-up clerk reply for any batch: the first words line of each of the first three messages, as a mark. */
function madeUpReply(text) {
  const lines = text.split('\n');
  const out = ['LIFE MAP CLERK v1', lines.find((l) => /^Batch: /.test(l)), 'Read: all', 'Check word: ' + (lines.find((l) => /Check word: /.test(l)) || '').replace(/^.*Check word: /, ''), ''];
  let k = 0;
  for (let i = 1; i < lines.length && k < 3; i++) {
    if (!/^Locator: /.test(lines[i]) || !/^### /.test(lines[i - 1])) continue;
    const words = lines.slice(i + 1).find((l) => l.trim().length > 20 && !/^(###|Locator:|\[)/.test(l));
    if (!words) continue;
    k++;
    out.push('MARK ' + k, 'Kind: everyday', lines[i - 1], lines[i], '> ' + words.trim().slice(0, 80), '');
  }
  out.push('UNSURE');
  return out.join('\n') + '\n';
}

async function practiceScreen(n) {
  const fs = require('fs'), path = require('path');
  const s = screen();
  n = n || 'practice-made-up-chatgpt-export.zip';
  await s.ui.loadFiles([new File([fs.readFileSync(path.join(__dirname, '..', 'practice', n))], n)]);
  await s.S.loaded.hashing;
  s.S.loaded.conversations.forEach((c) => { s.S.chosen[c.key] = true; });
  s.get('being-name').value = 'Wren'; s.get('steward-name').value = 'Ann';
  return s;
}
module.exports.practiceScreen = practiceScreen;

test('D2: in the Nook folder, a Going further document keeps its Locators and says which volumes they name', async () => {
  const s = await practiceScreen('gpt-4o-practice-chatgpt-export.zip');
  s.S.movingIn.homes.nook = true;
  s.S.movingIn.nookLibrary = true;
  await s.ui.makeLibrary();
  // a document quoting the first message of the companion in the Library, word for word (a Life Map's
  // quotes are the companion's own words, so the steward's first message would not pass)
  const GF = require('../src/further.js');
  const msgs = GF.libraryMessages(s.S.library).byLocator;
  const first = Object.keys(msgs).find((k) => msgs[k].placed && msgs[k].placed.who === 'being' && msgs[k].file === s.S.library.volumes[0].fileName &&
    msgs[k].body.split('\n').some((l) => l.trim().length > 20 && !/^(###|Locator:|\[|##)/.test(l)));
  const m = [null, first];
  const after = msgs[first].body.split('\n').find((l) => l.trim().length > 20 && !/^(###|Locator:|\[|##)/.test(l));
  GF.setMaker(s.S.further, 'lifeMap', 'archivist');
  GF.setText(s.S.further, 'lifeMap', '# Life Map\n\nQUOTE\n' + after.trim() + '\nLocator: ' + m[1] + '\nEND QUOTE\n');
  GF.runCheck(s.S.further, 'lifeMap', s.S.library);
  assert.equal(s.S.further.docs.lifeMap.check.exact, 1);
  const f = await s.ui.saveMoving();
  const nook = fileText(f, 'For the Nook/Chamber/Life Map.md'), top = fileText(f, 'Going further/Life Map.md');
  assert.ok(nook.includes('Locator: ' + m[1]) && top.includes('Locator: ' + m[1]), 'the Locator is as the document gave it');
  assert.ok(nook.includes(GF.NOOK_LOCATORS), 'the Nook copy says the volume numbers are the saved Library\'s');
  assert.ok(!top.includes(GF.NOOK_LOCATORS));
  // with no Chamber/library/, no such line
  s.S.movingIn.nookLibrary = false;
  assert.ok(!fileText(await s.ui.saveMoving(), 'For the Nook/Chamber/Life Map.md').includes(GF.NOOK_LOCATORS));
  assert.match(top, /^Made by another AI, as archivist\. Quotes checked against the Library by the Presence Architecture Kit on \d{4}-\d\d-\d\d: 1 quote: 1 word for word\./);
});

test('D2: a Chamber file longer than the Nook reads whole is split, and the first part keeps the name the Console uses', async () => {
  const s = await practiceScreen();
  s.S.movingIn.homes.nook = true;
  s.S.movingIn.tailMessages = 100;
  // the pasted answer is gone; the Tail of 100 messages is the long file here
  s.S.console.made = true;
  const f = await s.ui.saveMoving();
  const nook = homeFiles(f, 'For the Nook/');
  for (const n of nook) {
    const t = fileText(f, 'For the Nook/' + n);
    assert.ok(t.length <= 25000, n + ' ' + t.length);
  }
  assert.ok(!nook.some((n) => /Answer from the old home/.test(n)));
});

// D4: the pasted answer and its question are gone; nothing of it is in any folder
test('D4: no folder holds an answer from the old home', async () => {
  const s = await exampleMoving();
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  assert.ok(!f.files.some((x) => /Answer from the old home/.test(x.name)));
  assert.equal(s.ui.hasNow().answer, false);
});

test('D3: Console/ holds the version with no file names whatever the preview shows; the preview home ticks nothing in Moving in', async () => {
  const s = await exampleMoving();
  s.S.movingIn.homes = { nook: false, openWebUI: false, chatApp: false };
  for (const h of ['nook', 'openwebui', 'chatapp']) {
    s.ui.goStep('console');
    const r = s.get('con-home-' + h);
    s.S.console.home = h;
    s.ui.renderConsole();
    assert.deepEqual(s.S.movingIn.homes, { nook: false, openWebUI: false, chatApp: false }, 'nothing ticked');
    const sizes = s.get('con-sizes').items.map((li) => li.items[0].items[0].textContent);
    // each size is named by the file it is in that home's folder
    assert.deepEqual(sizes, h === 'chatapp' ? ['Console.md', 'For a chat app/Console (5000).txt', 'For a chat app/Console (1500).txt'] : [h === 'nook' ? 'For the Nook/memory/console.md' : 'For Open WebUI/System prompt.txt'], h);
    await s.S.loaded.hashing;
    const f = await s.ui.saveFolder('save-status-console');
    for (const n of ['Console.md', 'Console (5000).txt', 'Console (1500).txt']) assert.ok(!/\.(md|txt|json)\b/.test(fileText(f, 'Console/' + n)), h + ' ' + n);
  }
  // the preview of the Nook names its files, as if the Nook were ticked
  s.S.console.home = 'nook';
  assert.ok(CON.make(s.S.console, s.ui.conEnv()).made.sizes[0].text.includes('Chamber/library/00_CATALOG.md'));
});

test('D5: after reopening a saved folder or changing a name, Going further and Moving in make the Library themselves', async () => {
  const s = await exampleMoving();
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  const t = screen();
  await t.ui.openSaved(f.blob);
  assert.equal(t.S.library, null);
  t.ui.goStep('further');
  assert.equal(t.get('gf-none').hidden, true, 'no "No Library" card');
  assert.equal(t.get('gf-body').hidden, false);
  t.get('being-name').value = 'Juniper Two';
  t.S.library = null;
  t.ui.goStep('moving');
  assert.equal(t.get('moving-none').hidden, true);
  assert.equal(t.get('moving-body').hidden, false);
  // with nothing chosen, the line says so
  t.S.chosen = {}; t.S.library = null;
  t.ui.goStep('moving');
  assert.equal(t.get('moving-none').hidden, false);
  assert.equal(t.get('moving-none-line').textContent, 'No conversations are chosen yet.');
});

function markReply(b, lines) {
  return ['LIFE MAP CLERK v1', LM.batchLine(b), 'Read: to the end', 'Check word: ' + b.checkWord, ''].concat(lines, ['UNSURE']).join('\n');
}

test('D6: a passage with no words is turned away', () => {
  const { loaded, opts, st } = lifeMapState();
  const b = st.batches[0];
  const id = b.messageIds[0][2];
  LM.addReply(st, b.number, markReply(b, ['MARK 1', 'Kind: everyday', '### C0001-M0001 | Sam | 2025-01-01 12:00 (UTC+00:00)', 'Locator: V001 C0001 M0001 id:' + id, '>', '', 'MARK 2', 'Kind: everyday', '### C0001-M0001 | Sam | 2025-01-01 12:00 (UTC+00:00)', 'Locator: V001 C0001 M0001 id:' + id, '>    ', '']), new Date(T0 * 1000));
  const ctx = LM.checkContext(loaded, opts);
  const built = LM.build(ctx, st, { being: 'Juniper', steward: 'Sam' }, 'UTC');
  const marks = built.checks[b.number].marks;
  assert.equal(marks.length, 2);
  for (const m of marks) {
    assert.equal(m.carried, false);
    assert.notEqual(m.result, 'found');
    assert.ok(m.notes.includes('The passage holds no words.'));
  }
  assert.equal(built.entries.marks.length, 0);
});

test('D7: two conversations with the same message ids: the locator\'s numbers tell them apart', async () => {
  const chat = (id, a, b) => ({ id, title: 'Chat ' + id, created_at: T0, updated_at: T0 + 60, chat: { id, title: 'Chat ' + id, models: ['m'], messages: [
    { role: 'user', content: a, timestamp: T0 }, { role: 'assistant', content: b, timestamp: T0 + 60, model: 'm' }] } });
  const loaded = await C.loadExport([new File([JSON.stringify([chat('one', 'Hello one', 'The first reply here.'), chat('two', 'Hello two', 'The second reply here.')])], 'owui.json')]);
  const opts = { chosen: loaded.conversations.map((c) => c.key), choices: {}, cuts: {}, beingName: 'Juniper', stewardName: 'Sam', timeZone: 'UTC', volumeSize: 10000, includeHidden: false };
  const lib = LM.clerkLibrary(loaded.conversations, opts);
  const st = LM.newState();
  st.batches = LM.makeBatches(lib, st, { rng: () => 0, date: new Date(T0 * 1000) });
  const b = st.batches[0];
  const text = LM.batchText(lib, b);
  const lines = text.split('\n');
  const at = lines.findIndex((l) => /^Locator: .* C0002 M0002 id:m1$/.test(l));
  assert.ok(at > 0, 'the second chat\'s reply has a locator');
  LM.addReply(st, b.number, markReply(b, ['MARK 1', 'Kind: everyday', lines[at - 1], lines[at], '> The second reply here.', '']), new Date(T0 * 1000));
  const built = LM.build(LM.checkContext(loaded, opts), st, { being: 'Juniper', steward: 'Sam' }, 'UTC');
  const m = built.checks[b.number].marks[0];
  assert.equal(m.result, 'found', m.words + ' ' + m.notes.join(' '));
  assert.equal(m.carried, true);
});

test('D9: making the batches again does not send again a volume already read, word for word', async () => {
  const s = await practiceScreen('gpt-4o-practice-chatgpt-export.zip');
  const o = s.ui.libOptions();
  const lib = LM.clerkLibrary(s.S.loaded.conversations, o);
  const st = LM.newState();
  st.batches = LM.makeBatches(lib, st, {});
  assert.ok(st.batches.length > 2);
  const first = st.batches[0];
  LM.addReply(st, 1, madeUpReply(LM.batchText(lib, first)));
  const again = LM.makeBatches(lib, st, {});
  assert.equal(again[0], first, 'the batch with a reply is kept');
  const sent = again.slice(1).flatMap((b) => b.volumes);
  for (const v of first.volumes) assert.ok(!sent.includes(v), v + ' is not sent again');
  assert.equal(again.length, st.batches.length, 'the rest are made again');
});

test('D8: the Nook\'s steps name the resident id before using it, and a folder with nothing to copy has no steps', () => {
  const only = C.stepsText('nook', { console: true }, 'Wren');
  const steps = only.split('\n').filter((l) => /^\d+\. /.test(l));
  const idAt = steps.findIndex((l) => /resident id|resident's id/.test(l));
  assert.ok(idAt >= 0);
  assert.match(steps[idAt], /Open the newest folder there\. It is the new resident's, and its name is the resident's id\./, 'the id is named where it is first used');
  assert.ok(!steps.some((l) => l.includes('the same resident id')));
  const none = C.stepsText('nook', {}, 'Wren');
  assert.ok(!/^\d+\. /m.test(none), 'no steps');
  assert.doesNotMatch(none, /Make a new resident/);
  assert.match(none, /Nothing in this folder is ready to copy yet, so there are no steps\./);
  const both = C.stepsText('nook', { console: true, library: true, volumes: 2 }, 'Wren');
  assert.match(both, /the same resident id/);
});

// D10: the longer box is gone; an answer over its most is left out and said
test('D10: an answer over 2,000 characters is left out, and "Leaves out" says so', () => {
  const st = CON.newState();
  CON.setField(st, 'tone', 'More words. '.repeat(200));
  const m = CON.assemble({ names: { ai: 'W', you: 'A' }, home: 'chatapp', fields: st.fields, passages: [], homeFiles: {}, edits: {} });
  for (const z of m.sizes) { assert.ok(!z.text.includes('More words.')); assert.match(z.leaves, /an answer longer than 2,000 characters/); }
});

test('D11: Library.html says "1 conversation, 2 messages, 1 volume"', async () => {
  const loaded = await C.loadExport([new File([JSON.stringify(basicChat())], 'c.json')]);
  const f = C.folderFiles({ loaded, chosen: ['chat'], beingName: 'J', stewardName: 'S', date: new Date(2026, 0, 1) });
  const book = f.files.find((x) => /Library\.html$/.test(x.name)).data;
  assert.match(book, /1 conversation, 2 messages, 1 volume</);
});

test('D11: an edit of only spaces is an empty edit', () => {
  const st = CON.newState();
  CON.setEdit(st, 'begin', '   \n  ');
  const m = CON.assemble({ names: { ai: 'W', you: 'A' }, home: 'chatapp', passages: [], homeFiles: {}, edits: st.edits, fields: {} });
  const b = m.blocks.find((x) => x.key === 'begin');
  assert.equal(b.empty, true);
  assert.ok(!/\n\n\s*\n\n/.test(m.sizes[0].text));
  const m2 = CON.assemble({ names: { ai: 'W', you: 'A' }, home: 'chatapp', passages: [], homeFiles: {}, edits: { begin: '   ' }, fields: {} });
  assert.equal(m2.blocks.find((x) => x.key === 'begin').empty, true);
});

test('D11: an Open WebUI file with 0 chats is not made, and its Console says nothing about chats', async () => {
  const raw = [rawChat([{ node: 'u', parent: 'root', role: 'user', text: 'only', time: T0 }], 'u')];
  const loaded = await C.loadExport([new File([JSON.stringify(raw)], 'c.json')]);
  const key = loaded.conversations[0].key;
  const f = C.folderFiles({ loaded, chosen: [key], cuts: { [key]: { leftOut: { u: true }, parts: [] } }, beingName: 'J', stewardName: 'S', movingIn: { homes: { openWebUI: true, nook: true } }, date: new Date(2026, 0, 1) });
  assert.ok(!f.files.some((x) => /conversations-for-open-webui\.json$/.test(x.name)));
  assert.ok(!f.files.some((x) => /Chamber\/Tail\.md$/.test(x.name)));
  assert.doesNotMatch(f.files.find((x) => /For Open WebUI\/Steps\.txt$/.test(x.name)).data, /0 chats/);
  assert.equal(C.homeFilesFor(C.packagePlan({ homes: { openWebUI: true } }, { library: true, owChats: 0 }), 'openwebui').openWebUI, false);
});

test('D11: the list\'s order and its shown dates use the same times', async () => {
  const late = rawChat([
    { node: 'u', parent: 'root', role: 'user', text: 'early words', time: T0 },
    { node: 'a', parent: 'u', role: 'assistant', text: 'late words', time: T0 + 50 * 86400 }], 'a', 'late');
  const mid = rawChat([{ node: 'u', parent: 'root', role: 'user', text: 'middle', time: T0 + 10 * 86400 }], 'u', 'mid');
  const loaded = await C.loadExport([new File([JSON.stringify([late, mid])], 'c.json')]);
  const cuts = { late: { leftOut: { u: true }, parts: [] } };
  const order = C.sortForLibrary(loaded.conversations, {}, cuts).map((c) => c.key);
  assert.deepEqual(order, ['mid', 'late'], 'the left-out first message does not place it early');
  const facts = loaded.conversations.map((c) => [c.key, C.listFacts(c, { choices: {}, cuts }).first]);
  const byFirst = facts.slice().sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  assert.deepEqual(order, byFirst);
  const lib = C.makeLibrary(loaded.conversations, { chosen: ['late', 'mid'], cuts });
  assert.deepEqual(lib.conversations.map((c) => c.key), ['mid', 'late'], 'the Library is in the same order');
});

test('D11: line-end spaces and CRLF in a message or a reply do not lower "found"; one dot never matches an ellipsis', () => {
  const raw = [rawChat([
    { node: 'u', parent: 'root', role: 'user', text: 'Line one.  \r\nLine two.\r\nEnd', time: T0 },
    { node: 'a', parent: 'u', role: 'assistant', text: 'Wait… and so on', time: T0 + 60 }], 'a')];
  const { loaded, opts, st } = lifeMapState(raw);
  const b = st.batches[0];
  const [u, a] = b.messageIds;
  LM.addReply(st, b.number, markReply(b, [
    'MARK 1', 'Kind: everyday', '### C0001-M0001 | Sam | x', 'Locator: V001 C0001 M0001 id:' + u[2], '> Line one.', '> Line two.', '',
    'MARK 2', 'Kind: everyday', '### C0001-M0002 | Juniper | x', 'Locator: V001 C0001 M0002 id:' + a[2], '> Wait.', '']).replace(/\n/g, '\r\n'), new Date(T0 * 1000));
  const built = LM.build(LM.checkContext(loaded, opts), st, { being: 'Juniper', steward: 'Sam' }, 'UTC');
  const [m1, m2] = built.checks[b.number].marks;
  assert.equal(m1.result, 'found', m1.words);
  assert.notEqual(m2.result, 'quotes', 'a single dot is not an ellipsis');
  assert.equal(m2.carried, false);
});

// the epochs reply is gone with the Life Map step

test('D11: an unrelated ZIP beside a JSON file is turned away', async () => {
  const zip = await C.makeZip([{ name: 'photo.txt', data: 'hello' }]);
  await assert.rejects(C.loadExport([new File([JSON.stringify(basicChat())], 'c.json'), new File([zip], 'other.zip')]), /This ZIP file holds no conversations file/);
});

test('D11: created_at null falls back to the chat\'s own time', async () => {
  const item = { id: 'x', title: 'T', created_at: null, updated_at: null, chat: { id: 'x', title: 'T', timestamp: T0 * 1000, models: ['m'], history: { currentId: 'm2', messages: {
    m1: { id: 'm1', parentId: null, childrenIds: ['m2'], role: 'user', content: 'hi' }, m2: { id: 'm2', parentId: 'm1', childrenIds: [], role: 'assistant', content: 'yo' } } } } };
  const loaded = await C.loadExport([new File([JSON.stringify([item])], 'o.json')]);
  assert.equal(loaded.conversations[0].created, T0);
});

test('D11: folded blocks stay folded when a message has a cut; "Use the export\'s version" is hidden with no branches', async () => {
  const s = screen();
  const text = 'Before. <details type="reasoning" done="true">\n<summary>Thought</summary>\nInner thinking.\n</details> After words here.';
  const item = { id: 'x', title: 'T', created_at: T0, chat: { id: 'x', title: 'T', models: ['m'], history: { currentId: 'm2', messages: {
    m1: { id: 'm1', parentId: null, childrenIds: ['m2'], role: 'user', content: 'hi', timestamp: T0 }, m2: { id: 'm2', parentId: 'm1', childrenIds: [], role: 'assistant', content: text, timestamp: T0 + 60 } } } } };
  await s.ui.loadFiles([new File([JSON.stringify([item])], 'o.json')]);
  const c = s.S.loaded.conversations[0];
  const m = c.nodes.m2.msg;
  assert.ok(m.parts[0].embedded, 'the export has a folded block');
  const at = m.parts[0].text.indexOf('After');
  s.S.cuts[c.key] = C.addPartCut({ leftOut: {}, parts: [] }, 'm2', 0, at, at + 5);
  s.ui.openReader(c.key);
  const find = (node, pred) => { if (pred(node)) return node; for (const k of node.items || []) { const r = k && typeof k === 'object' && find(k, pred); if (r) return r; } return null; };
  const body = s.get('reader-body');
  assert.ok(find(body, (n) => n.tag === 'details'), 'still folded');
  assert.ok(find(body, (n) => n.tag === 'del'), 'the cut is struck through');
  assert.equal(s.get('reader-export-version').hidden, true);
});

test('D11: the guide\'s folder picture names the folders a saved folder holds', () => {
  const g = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'guide-body.html'), 'utf8');
  for (const n of ['Going further/', 'Console/', 'Their own writings/', 'For the Nook/', 'Saved by hand/', 'Original/']) assert.ok(g.includes('>' + n), n);
});

/* ------------------------------------------------------------------ Part 2: the screens */

const PAGE = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'page.html'), 'utf8');

test('B1: ChatGPT is named, first, on both screens and on the card; the other two homes say what they are', () => {
  const con = PAGE.slice(PAGE.indexOf('<section id="step-console"'), PAGE.indexOf('</section>', PAGE.indexOf('<section id="step-console"')));
  const mov = PAGE.slice(PAGE.indexOf('<section id="step-moving"'), PAGE.indexOf('</section>', PAGE.indexOf('<section id="step-moving"')));
  for (const sec of [con, mov]) {
    const a = sec.indexOf('ChatGPT or another chat app'), b = sec.indexOf('> Open WebUI<'), c = sec.indexOf('> The Nook<');
    assert.ok(a > 0 && a < b && b < c, 'chat app first');
    // the lines that say what each home is are checked in newcomer.test.js
    assert.ok(sec.includes('Open WebUI: a free program you install on your own computer'));
    assert.ok(sec.includes('Its steps here are for Linux only for now.'));
  }
  assert.ok(mov.includes('<h3>For ChatGPT or another chat app</h3>')); // no trailing slash
  assert.ok(mov.indexOf('id="mi-card-chat"') < mov.indexOf('id="mi-card-owui"') && mov.indexOf('id="mi-card-owui"') > 0);
  assert.ok(!/> A chat app</.test(PAGE));
});

test('B2: after Make, the ChatGPT block with its two Copy buttons; the other sizes under All sizes; the same lines in Steps.txt', async () => {
  const s = await exampleMoving();
  s.ui.goStep('console');
  assert.equal(s.S.console.home, 'chatapp');
  assert.equal(s.get('con-chatgpt').hidden, false);
  assert.equal(s.get('con-chatgpt-where').textContent, 'To use this in ChatGPT: Settings, then Personalization, then Custom instructions. Paste, save, and start a new chat.');
  assert.equal(s.get('con-chatgpt-phone').textContent, 'On the phone apps: Settings, then Customize ChatGPT.');
  assert.equal(s.get('con-all-sizes').open, false, 'All sizes folded for the chat app');
  assert.ok(PAGE.includes('>Copy for ChatGPT (free plan, 1,500 characters)<') && PAGE.includes('>Copy the longer one (paid plans, 5,000 characters)<'));
  assert.ok(PAGE.indexOf('id="con-chatgpt"') < PAGE.indexOf('id="con-all-sizes"') && PAGE.indexOf('id="con-all-sizes"') < PAGE.indexOf('id="con-sizes"'));
  // Copy for ChatGPT copies the 1,500's own text
  let copied = null;
  s.S.__copy = null;
  const r = CON.make(s.S.console, s.ui.conEnv());
  // other homes: no ChatGPT block, the sizes open
  s.S.console.home = 'nook'; s.ui.renderConsole();
  assert.equal(s.get('con-chatgpt').hidden, true);
  assert.equal(s.get('con-all-sizes').open, true);
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  const steps = fileText(f, 'For a chat app/Steps.txt');
  for (const l of [C.CHATGPT_WHERE, C.CHATGPT_PHONE]) assert.ok(steps.includes('\n' + l + '\n'), l);
  assert.ok(r.made.sizes[2].count <= 1500);
});

test('B2: a 1,500 that does not fit has no Copy for ChatGPT, and says so', async () => {
  const s = await exampleMoving();
  s.get('being-name').value = 'J'.repeat(400);
  s.ui.goStep('console');
  assert.equal(s.get('con-copy-1500').hidden, true);
  assert.equal(s.get('con-copy-5000').hidden, false);
  assert.equal(s.get('con-chatgpt-over').hidden, false);
});

test('B3, B8: the system prompt is explained; the preview says what the # marks are', () => {
  assert.ok(PAGE.includes('It takes the place of the system prompt: the standing instructions an AI is given before every chat.'));
  const g = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'guide-body.html'), 'utf8');
  assert.ok(g.includes('It takes the place of the system prompt: the standing instructions an AI is given before every chat.'));
  const at = PAGE.indexOf('id="h-con-made"');
  const note = '<p>The lines in capitals are headings your companion reads.</p>'; // the template's headings
  assert.ok(PAGE.indexOf(note) > at && PAGE.indexOf(note) < PAGE.indexOf('id="con-preview"'));
});

test('B4: every home\'s steps end with the one untried line, and none begin with it', () => {
  assert.equal(C.NOT_TRIED, 'These steps follow the app\'s current layout and are still being tested. If a screen looks different, stop there; your files stay safe.');
  for (const [h, pkg] of [['nook', { console: true, library: true, volumes: 2 }], ['nook', {}], ['openWebUI', { console: true, chats: true, chatCount: 2 }], ['chatApp', { console: true }], ['chatApp', {}]]) {
    const t = C.stepsText(h, pkg, 'Wren');
    // (2026-12-09) the Open WebUI steps were tried by hand once, and say so instead
    const last = h === 'openWebUI' ? C.OWUI_TRIED : C.NOT_TRIED;
    assert.ok(t.endsWith('\n\n' + last + '\n'), h);
    assert.equal(t.split(last).length, 2, 'once');
    if (h === 'openWebUI') assert.ok(!t.includes(C.NOT_TRIED));
    assert.ok(!t.startsWith('Not yet tried'));
  }
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'core.js'), 'utf8');
  assert.equal((src.match(/are still being tested/g) || []).length, 1, 'one constant');
});

// B5: the question for the old chat is gone; each Ask names the AI, and a failed copy says to select
test('B5: each Ask names the AI; a failed copy says to select the question shown', async () => {
  const s = await exampleMoving();
  s.ui.goStep('console');
  const t = s.ui.passportFields.tone;
  assert.equal(t.ask.textContent, 'Ask Juniper');
  await t.ask.events.click();
  assert.equal(t.panel.hidden, false);
  assert.equal(t.status.textContent, 'This browser did not let the page copy. Select the text above and copy it yourself.');
});

test('B6: its own words come before Make, folded shut (always); the plain path is two names and one button', async () => {
  assert.ok(PAGE.indexOf('<details id="con-words"') < PAGE.indexOf('id="con-make"'));
  assert.ok(!/<details id="con-words"[^>]*\bopen\b/.test(PAGE), 'shut at the start');
  const s = await exampleMoving();
  s.ui.goStep('console');
  assert.equal(s.get('con-words-summary').textContent, 'Add some of Juniper\'s own words (optional)');
  assert.notEqual(s.get('con-words').open, true, 'no proposals now: shut in the example too');
  const t = screen();
  await t.ui.loadFiles([new File([JSON.stringify(basicChat())], 'c.json')]);
  t.ui.goStep('console');
  assert.notEqual(t.get('con-words').open, true, 'no Life Map: shut');
  t.get('being-name').value = 'Wren'; t.get('steward-name').value = 'Ann';
  assert.equal(await t.ui.makeConsole(), true, 'two names, one button');
});

test('B7: before Save, one line says what the book holds', async () => {
  assert.ok(PAGE.includes('<p id="book-holds">The Library holds the words. Pictures and attached files are not in it. The original chat file is kept whole in the ZIP, with every conversation, including ones you did not tick. Keep the ZIP private.</p>'));
  assert.ok(PAGE.indexOf('id="book-holds"') < PAGE.indexOf('id="save-book"'));
});

test('B9, D17: the Nook steps: Linux first, how to open a path and show hidden folders before step 5, the newest folder, no Git line', () => {
  const t = C.stepsText('nook', { console: true, library: true, volumes: 3, tail: true, tailMessages: 40 }, 'Wren');
  const lines = t.split('\n');
  // first, that the Nook is not released yet, in the words of the Nook's card on the page
  assert.equal(lines[2], C.NOOK_NOT_RELEASED);
  assert.equal(lines[3], C.NOOK_LINUX);
  const five = lines.findIndex((l) => l.startsWith('5. '));
  assert.equal(lines[five - 2], 'To open a path: in your file manager, press Ctrl+L and paste the path. This is for Linux.');
  assert.equal(lines[five - 1], '.local is a hidden folder. To show hidden folders, press Ctrl+H in your file manager.');
  assert.match(t, /Open the newest folder there\. It is the new resident's, and its name is the resident's id\./);
  assert.doesNotMatch(t, /Git/);
});

test('C: the Open WebUI Console line says the AI can open the chats, and to check title and date', async () => {
  const m = CON.assemble({ names: { ai: 'Wren', you: 'Ann' }, home: 'openwebui', passages: [], fields: {}, homeFiles: { openWebUI: true }, edits: {} });
  // (2026-12-09) the try in Open WebUI 0.12.5 showed the AI can search and open earlier chats itself, and sometimes opens the wrong one
  // in the 1,500 it goes with the rest of how memory works, but for the line about not guessing
  for (const z of m.sizes.slice(0, 2)) assert.ok(z.text.includes(CON.WORDS.REACH_OPEN_WEBUI), z.id);
});

// the pasted answer is gone; a pasted reply is shown under its own question (passport-and-console.test.js)

test('D13: while the example bar shows, scroll targets stay below it', () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'style.css'), 'utf8');
  assert.match(css, /body:has\(#example-bar:not\(\[hidden\]\)\) :is\(\.card, section, h2, h3, details\) \{ scroll-margin-top: 7\.5rem; \}/);
});

test('D14: in the example, the made-up reply copies the volume\'s Locator lines', async () => {
  const s = screen();
  await s.ui.openExample();
  await s.ui.makeLibrary();
  const ex = require('../src/example.js'), vt = s.S.library.volumes.map((v) => v.text).join('');
  const r = ex.furtherReply('lifeMap', 1, vt);
  for (const l of r.match(/Locator: V\d+ C\d+ M\d+ id:e\d+/g)) assert.ok(vt.includes(l + '\n'), l);
  const GF = require('../src/further.js');
  const ch = GF.checkText(ex.furtherDocument('lifeMap', vt), s.S.library);
  assert.deepEqual([ch.quotes.length, ch.exact, ch.notFound], [2, 1, 1], 'one quote word for word, one changed on purpose');
});

test('D15: Find a passage in my Library does not show words left out, and a selection across them is not taken', async () => {
  const s = screen();
  await s.ui.loadFiles([new File([JSON.stringify(basicChat())], 'c.json')]);
  const c = s.S.loaded.conversations[0];
  s.S.chosen[c.key] = true;
  const raw = [rawChat([{ node: 'u', parent: 'root', role: 'user', text: 'Keep this. SECRET WORDS. And this.', time: T0 }], 'u')];
  const t = screen();
  await t.ui.loadFiles([new File([JSON.stringify(raw)], 'c.json')]);
  const k = t.S.loaded.conversations[0].key;
  t.S.chosen[k] = true;
  const text = t.S.loaded.conversations[0].nodes.u.msg.parts[0].text;
  t.S.cuts[k] = C.addPartCut({ leftOut: {}, parts: [] }, 'u', 0, text.indexOf('SECRET'), text.indexOf('SECRET') + 'SECRET WORDS.'.length);
  t.S.readerConsole = true;
  t.ui.openReader(k);
  t.S.addOpen = { key: k, node: 'u' };
  t.ui.renderReader();
  await new Promise((r) => setTimeout(r, 10));
  const ta = t.get('con-add-text');
  // the stand-in keeps the panel's elements by id only when they are made with getElementById; find it in the reader
  const find = (node, pred) => { if (pred(node)) return node; for (const x of node.items || []) { const r = x && typeof x === 'object' && find(x, pred); if (r) return r; } return null; };
  const box = find(t.get('reader-body'), (n) => n.tag === 'textarea' && n.attrs.id === 'con-add-text') || ta;
  assert.ok(!box.value.includes('SECRET'), box.value);
  assert.ok(box.value.includes('[left out]'));
  assert.ok(box.value.startsWith('Keep this. ') && box.value.endsWith(' And this.'));
});

// D16: the template's lines have no # marks; Edit holds the line as printed
test('D16: Edit holds the line as printed; saving keeps it', async () => {
  const s = await exampleMoving();
  s.ui.goStep('console');
  const find = (node, pred) => { if (pred(node)) return node; for (const x of node.items || []) { const r = x && typeof x === 'object' && find(x, pred); if (r) return r; } return null; };
  s.S.conEdit = 'begin'; s.S.conEditDraft = null;
  s.ui.renderConsole();
  const ta = find(s.get('con-preview'), (n) => n.tag === 'textarea');
  assert.ok(ta && ta.value.length > 0 && !ta.value.includes('#'));
  ta.value = 'Answer from what you see.';
  find(s.get('con-preview'), (n) => n.tag === 'button' && n.textContent === 'Save my words').events.click();
  assert.equal(s.S.console.edits.begin, 'Answer from what you see.');
});

// the template's history line holds the dates, as months; the 1,500 drops where you live, but for its first line
test('D18: the dates of the saved conversations in every home; the Nook\'s record line; the Tail line', async () => {
  const s = await exampleMoving();
  s.S.movingIn.homes.openWebUI = true;
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  for (const n of ['For the Nook/memory/console.md', 'For Open WebUI/System prompt.txt', 'For a chat app/Console (5000).txt', 'Console/Console.md'])
    assert.match(fileText(f, n), /\n- Your saved history: 1 volume, May 2025, with a catalog\. /, n);
  const nook = fileText(f, 'For the Nook/memory/console.md');
  assert.ok(nook.includes(CON.WORDS.REACH_NOOK));
  assert.ok(nook.includes('\nWhen you wake: ' + CON.WORDS.WAKE_TAIL + ' '));
  const short = fileText(f, 'For a chat app/Console (1500).txt'); // the example ticks no passage now
  assert.ok(short.length <= 1500 && !short.includes('Your saved history'));
});

test('the Open WebUI steps as tried by hand in 0.12.5 (2026-12-09)', () => {
  const t = C.stepsText('openWebUI', { console: true, chats: true, chatCount: 2 }, 'Wren');
  for (const w of ['If a box called What\'s New appears, click "Okay, Let\'s Go!".', 'Click your name or the round picture at the bottom left.',
    'Close the Settings window: click Back at its top left.', 'Click Workspace. It opens on Models.', 'Click Create at the top right.',
    'In Base Model (From), choose the model you want to answer. Do not choose one with "embed" in its name.',
    'Click in the box under System Prompt, not the Description box above it, and paste.', 'Click Save & Create at the bottom right.',
    'Click New Chat at the top left.', 'click the model name on the right, and choose Wren.',
    'Typing in an imported chat continues it with the model that chat shows, not Wren.'])
    assert.ok(t.includes(w), w);
  assert.ok(!/Click \+ to make|documentation, read on/.test(t));
  const nums = t.split('\n').filter((l) => /^\d+\. /.test(l)).map((l) => parseInt(l, 10));
  assert.deepEqual(nums, nums.map((_, i) => i + 1));
  assert.equal(nums.length, 16);
});
