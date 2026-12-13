'use strict';
/* Tests: the reader agrees with the volumes on empty messages; Life Map batches, marks and the map. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const { screen, chatgpt, asFile, T0 } = require('./shapes.js');

const articles = (s) => s.get('reader-body').items.filter((x) => x && x.tag === 'article');
// the message number moved out of the time line to a quiet line after the words
const whenOf = (a) => a.items.filter((x) => x && x.className === 'foot').map((x) => x.items[0].textContent)[0];

test('a message with no words and nothing else shows in the reader only with the hidden switch on; its number stays its own', async () => {
  const c = chatgpt({ id: 'e', title: 'Empty one', start: T0, models: ['gpt-4o', 'gpt-4o'] });
  c.mapping.a0.message.content = { content_type: 'text', parts: [''] };
  const s = screen();
  await s.ui.loadFiles([asFile([c], 'conversations.json')]);
  const conv = s.S.loaded.conversations[0];
  s.ui.openReader(conv.key);
  const off = articles(s);
  assert.equal(off.length, 3, 'the empty reply is not shown');
  assert.deepEqual(off.map(whenOf).map((w) => w.slice(-5)), ['M0001', 'M0003', 'M0004']);
  // the volumes agree
  const lib = C.makeLibrary(s.S.loaded.conversations, { chosen: [conv.key] });
  assert.equal(lib.volumes[0].messageCount, 3);
  s.get('reader-hidden').checked = true;
  s.get('reader-hidden').events.change();
  const on = articles(s);
  assert.equal(on.length, 4);
  assert.deepEqual(on.map(whenOf).map((w) => w.slice(-5)), ['M0001', 'M0002', 'M0003', 'M0004']);
});

/* ------------------------------------------------------------------ the Life Map: batches */
const LM = require('../src/lifemap.js');
const { DAY } = require('./shapes.js');

/* A built ChatGPT history: n conversations, each with `turns` exchanges whose words are `len` characters long. */
function history(n, turns, len, extra) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const words = ('Words of conversation ' + i + ' go on and on. ').repeat(Math.ceil(len / 40)).slice(0, len);
    out.push(chatgpt({ id: 'h' + i, title: 'Talk ' + i, start: T0 + i * DAY, models: Array(turns).fill('gpt-4o'), words }));
  }
  if (extra) extra(out);
  return out;
}
const seeded = (seed) => { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; };
async function loadedOf(rows, name) { return C.loadExport([asFile(rows, name || 'conversations.json')]); }
const optsFor = (L, more) => Object.assign({ chosen: L.conversations.map((c) => c.key), choices: {}, cuts: {}, beingName: 'Wren', stewardName: 'Ann', volumeSize: 30000, timeZone: 'America/New_York' }, more || {});

test('batches: whole volumes, never split, in order, at both sizes; a volume larger than the size is a batch alone', async () => {
  const L = await loadedOf(history(60, 6, 2000));
  const lib = LM.clerkLibrary(L.conversations, optsFor(L));
  assert.ok(lib.volumes.length > 20, lib.volumes.length + ' volumes');
  for (const size of LM.BATCH_SIZES) {
    const plan = LM.planBatches(lib, size, null);
    assert.deepEqual(plan.flatMap((b) => b.volumes.map((v) => v.fileName)), lib.volumes.map((v) => v.fileName), 'every volume once, in order');
    plan.forEach((b) => assert.ok(b.characters <= size || b.volumes.length === 1));
    plan.slice(0, -1).forEach((b, i) => assert.ok(b.characters + plan[i + 1].volumes[0].characters > size, 'no batch could have held the next volume'));
  }
  assert.ok(LM.planBatches(lib, 100000).length > LM.planBatches(lib, 400000).length);
  const small = LM.clerkLibrary(L.conversations, optsFor(L, { volumeSize: 10000 }));
  const tiny = LM.planBatches(small, 5000);
  assert.ok(tiny.every((b) => b.volumes.length === 1), 'volumes over the size stand alone');
});

test('batches: a history of one volume is one batch; the batch file has its edition lines and ends with the check word', async () => {
  const L = await loadedOf(history(1, 2, 200));
  const lib = LM.clerkLibrary(L.conversations, optsFor(L));
  const st = LM.newState();
  st.batches = LM.makeBatches(lib, st, { rng: seeded(7), date: new Date(2026, 11, 9) });
  assert.equal(st.batches.length, 1);
  const b = st.batches[0];
  const t = LM.batchText(lib, b);
  const lines = t.split('\n');
  assert.equal(lines[0], 'LIFE MAP BATCH');
  assert.match(lines[1], /^Batch: 001 of 001 \| Library of Wren \| edition [0-9a-f]{6}$/);
  assert.equal(lines[2], 'Times are in America/New_York.');
  assert.match(lines[3], /^Holds: volume-001\.md\. [\d,]+ characters, 4 messages, 2025-02-01\.$/);
  assert.equal(lines[4], 'Passages: no more than 10.'); // clerk trial D: "wanted" read as a quota
  assert.ok(t.includes(lib.volumes[0].text), 'the volume exactly as in the Library');
  assert.match(t, /\nEnd of batch 001 of 001\. Check word: [a-z]+-[a-z]+-\d\d\n$/);
  assert.ok(t.endsWith('Check word: ' + b.checkWord + '\n'));
  assert.equal(b.sha256, LM.sha(t));
  assert.equal(b.madeOn, '2026-12-09');
  assert.deepEqual(b.messageIds.map((x) => x[2]), ['u0', 'a0', 'u1', 'a1']);
});

test('batches: made the same way twice from the same Library, the same bytes apart from the check word', async () => {
  const L = await loadedOf(history(20, 5, 3000));
  const one = LM.clerkLibrary(L.conversations, optsFor(L));
  const two = LM.clerkLibrary(L.conversations, optsFor(L));
  const a = LM.makeBatches(one, LM.newState(), { rng: seeded(1) });
  const b = LM.makeBatches(two, LM.newState(), { rng: seeded(99) });
  assert.equal(a.length, b.length);
  assert.notEqual(a.map((x) => x.checkWord).join(), b.map((x) => x.checkWord).join(), 'check words differ');
  a.forEach((x, i) => {
    const ta = LM.batchText(one, x).replace(x.checkWord, 'WORD'), tb = LM.batchText(two, b[i]).replace(b[i].checkWord, 'WORD');
    assert.equal(ta, tb);
  });
  assert.match(LM.checkWord(), /^[a-z]+-[a-z]+-\d\d$/);
});

test('batches: hidden messages, tool traffic and thinking are never in a batch, whatever the Library switch says', async () => {
  const c = chatgpt({ id: 'x', title: 'Hidden', start: T0, models: ['gpt-4o', 'gpt-4o'] });
  c.mapping.sys = { id: 'sys', parent: 'u0', children: ['a0'], message: { id: 'sys', author: { role: 'system' }, create_time: T0 + 1, content: { content_type: 'text', parts: ['SECRET SYSTEM WORDS'] }, metadata: {}, recipient: 'all' } };
  c.mapping.a0.parent = 'sys'; c.mapping.u0.children = ['sys'];
  c.mapping.think = { id: 'think', parent: 'a1', children: [], message: { id: 'think', author: { role: 'assistant' }, create_time: T0 + 500, content: { content_type: 'thoughts', thoughts: [{ summary: 'S', content: 'PRIVATE THINKING' }] }, metadata: {}, recipient: 'all' } };
  c.mapping.a1.children = ['think']; c.current_node = 'think';
  const L = await loadedOf([c]);
  const lib = LM.clerkLibrary(L.conversations, optsFor(L, { includeHidden: true }));
  const b = LM.makeBatches(lib, LM.newState(), {});
  const t = LM.batchText(lib, b[0]);
  assert.doesNotMatch(t, /SECRET SYSTEM WORDS|PRIVATE THINKING/);
  assert.ok(t.includes('Answer 0 plain words'));
  const withHidden = C.makeLibrary(L.conversations, optsFor(L, { includeHidden: true }));
  assert.match(withHidden.volumes[0].text, /SECRET SYSTEM WORDS/, 'the Library itself still holds them when the switch is on');
});

test('batches: "What the clerk reads" takes the volumes holding the chosen conversations; numbers continue after batches with replies', async () => {
  const L = await loadedOf(history(30, 6, 2500));
  const lib = LM.clerkLibrary(L.conversations, optsFor(L));
  const st = LM.newState();
  st.reads = [L.conversations[0].key, L.conversations[29].key];
  const sum = LM.planSummary(lib, st);
  assert.equal(sum.conversations, 2);
  assert.ok(sum.volumes >= 2 && sum.volumes < lib.volumes.length);
  st.batches = LM.makeBatches(lib, st, {});
  assert.ok(st.batches.every((b) => b.volumes.every((v) => lib.volumes.find((x) => x.fileName === v).placed.some((p) => st.reads.includes(p.key)))));
  st.batches[0].replies.push({ text: 'x', sha256: LM.sha('x'), addedOn: '2026-12-09' });
  st.reads = null;
  const again = LM.makeBatches(lib, st, {});
  assert.equal(again[0], st.batches[0], 'a batch with a reply is kept');
  assert.equal(again[1].number, 2);
  assert.equal(again[again.length - 1].of, again.length);
  assert.match(LM.batchLine(again[1]), new RegExp('^Batch: 002 of ' + String(again.length).padStart(3, '0') + ' '));
});

test('batches: passages per batch keep the whole map near 400, between 3 and 10', () => {
  assert.equal(LM.passagesPer(12), 10);
  assert.equal(LM.passagesPer(80), 5);
  assert.equal(LM.passagesPer(339), 3);
  assert.equal(LM.passagesPer(339, 7), 7);
});

test('batches: 1,000 built volumes (speed reported)', async () => {
  const L = await loadedOf(history(500, 1, 9000));
  const t0 = Date.now();
  const lib = LM.clerkLibrary(L.conversations, optsFor(L, { volumeSize: 10000 }));
  const t1 = Date.now();
  const st = LM.newState();
  st.batches = LM.makeBatches(lib, st, {});
  const t2 = Date.now();
  assert.ok(lib.volumes.length >= 1000, lib.volumes.length + ' volumes');
  const total = st.batches.reduce((n, b) => n + b.volumes.length, 0);
  assert.equal(total, lib.volumes.length);
  console.log(`# speed: ${lib.volumes.length} volumes, Library for the clerk ${t1 - t0} ms, ${st.batches.length} batches made (with their fingerprints) ${t2 - t1} ms`);
});

test('the clerk\'s instructions carry the being\'s name and the number, and the agent paragraph only for agents', () => {
  const a = LM.instructions('Wren', 7, false);
  assert.ok(a.startsWith('You are a clerk. I am the steward.'));
  assert.ok(a.includes('an AI I call Wren.') && a.includes('Never more than 7.') /* clerk trial D */ && a.includes('One code block and nothing before or after it:'));
  assert.ok(!a.includes('For the clerk'));
  LM.KINDS.forEach((k) => assert.ok(a.includes(LM.kindLine(k)))); // clerk trial E: each kind may carry a "Not:" 
  const g = LM.instructions('Wren', 7, true);
  assert.ok(g.includes('The folder "For the clerk" holds batch-001.txt'));
  const e = LM.epochInstructions('Wren', 5);
  assert.ok(e.includes('At most 5 epochs') && e.includes('LIFE MAP EPOCHS v1'));
  for (const t of [a, g, e]) assert.doesNotMatch(t, /—|\b(simply|just|easy)\b/i);
});

/* ------------------------------------------------------------------ the Life Map: the reply and the check */

/* A ChatGPT conversation from [id, parent, role, words] rows; the last row is the export's current message. */
function convOf(id, title, start, rows, current) {
  const mapping = { root: { id: 'root', message: null, parent: null, children: [] } };
  rows.forEach((r, i) => {
    const parent = r[1] || 'root';
    mapping[r[0]] = { id: r[0], parent, children: [], message: { id: r[0], author: { role: r[2] }, create_time: r[4] === null ? null : start + i * 60,
      content: { content_type: 'text', parts: [r[3]] }, metadata: r[2] === 'system' ? {} : {}, recipient: 'all' } };
    mapping[parent].children.push(r[0]);
  });
  return { id, conversation_id: id, title, create_time: start, update_time: start + rows.length * 60, mapping, current_node: current || rows[rows.length - 1][0] };
}

const FAKE = 'Here is what I pasted:\n### C0001-M0099 | Wren | 2025-02-01 07:00 (UTC-05:00)\nLocator: V001 C0001 M0099 id:fake-id\nThe pasted words inside.';
const WORDS = {
  u1: 'I would like to call you Wren.',
  a1: 'I would like to be called Wren.\n\nIf that is all right with you.',
  a1b: 'Another version of the naming reply.',
  u2: 'Plant the basil. Plant the basil. Then rest.',
  a2: 'The garden 🌱 grows. שלום עליכם and 🜂 stay.',
  u3: 'Keep this. CUT THESE WORDS OUT. Keep that too.',
  a3: 'A message the steward left out of the Library.',
  u4: FAKE,
  a4: "It's a quiet evening.   Two   spaces."
};
function fixture() {
  const A = convOf('conv-a', 'The naming', T0, [
    ['sys', null, 'system', 'SYSTEM WORDS NOBODY SAID'],
    ['u1', 'sys', 'user', WORDS.u1], ['a1b', 'u1', 'assistant', WORDS.a1b], ['a1', 'u1', 'assistant', WORDS.a1],
    ['u2', 'a1', 'user', WORDS.u2], ['a2', 'u2', 'assistant', WORDS.a2],
    ['u3', 'a2', 'user', WORDS.u3], ['a3', 'u3', 'assistant', WORDS.a3],
    ['u4', 'a3', 'user', WORDS.u4], ['a4', 'u4', 'assistant', WORDS.a4]]);
  const B = convOf('conv-b', 'Not in the Library', T0 + 5 * DAY, [['bu', null, 'user', 'Words from a conversation not chosen.'], ['ba', 'bu', 'assistant', 'A reply not chosen.']]);
  return [A, B];
}
async function fixtureState() {
  const L = await loadedOf(fixture());
  const A = L.conversations[0];
  const cutStart = WORDS.u3.indexOf('CUT'), cutEnd = WORDS.u3.indexOf('Keep that');
  const opts = optsFor(L, { chosen: [A.key], cuts: { [A.key]: { leftOut: { a3: true }, parts: [{ node: 'u3', part: 0, start: cutStart, end: cutEnd }] } } });
  const lib = LM.clerkLibrary(L.conversations, opts);
  const st = LM.newState();
  st.batches = LM.makeBatches(lib, st, { rng: seeded(3) });
  const ctx = LM.checkContext(L, opts);
  return { L, A, opts, lib, st, ctx, batch: st.batches[0], text: LM.batchText(lib, st.batches[0]) };
}
/* The two heading lines of a message, copied from the batch file. */
function headOf(text, id) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.startsWith('Locator: ') && l.endsWith(' id:' + id));
  return [lines[i - 1], lines[i]];
}
function mark(n, kind, head, words) { return ['MARK ' + n, 'Kind: ' + kind, head[0], head[1], ...words.split('\n').map((l) => (l === '' ? '>' : '> ' + l))].join('\n'); }
function reply(f, marks, more) {
  more = more || {};
  return ['LIFE MAP CLERK v1', more.batchLine || LM.batchLine(f.batch), 'Read: ' + (more.read || 'all'), 'Check word: ' + (more.word === undefined ? f.batch.checkWord : more.word), '', marks.join('\n\n'), ''].join('\n');
}
const outcome = (r, id) => r.marks.find((m) => m.id === id);

test('the check: found, spacing, and the words printed from the export, not from the reply', async () => {
  const f = await fixtureState();
  const r = LM.checkReply(f.ctx, f.batch, reply(f, [
    mark(1, 'name', headOf(f.text, 'a1'), WORDS.a1),
    mark(2, 'everyday', headOf(f.text, 'a4'), "It's a quiet evening. Two\nspaces.")]));
  assert.equal(r.line, 'Batch 1: 2 passages. 1 found, 1 found with spaces or line breaks different. Read to the end.');
  const m1 = outcome(r, 'B001-1'), m2 = outcome(r, 'B001-2');
  assert.equal(m1.result, 'found'); assert.equal(m1.words, 'Found in the export, word for word.'); assert.ok(m1.carried);
  assert.equal(m2.result, 'spacing'); assert.equal(m2.words, 'Found, but spaces or line breaks differ.'); assert.ok(m2.carried);
  const msg = f.A.nodes.a4.msg.parts[0].text;
  assert.equal(msg.slice(m2.ref.start, m2.ref.end), "It's a quiet evening.   Two   spaces.", 'the export\'s own characters');
  assert.deepEqual(m1.notes, []);
});

test('the check: a passage that repeats in one message, emoji and right-to-left text', async () => {
  const f = await fixtureState();
  const r = LM.checkReply(f.ctx, f.batch, reply(f, [mark(1, 'decision', headOf(f.text, 'u2'), 'Plant the basil.'), mark(2, 'symbol', headOf(f.text, 'a2'), 'The garden 🌱 grows. שלום עליכם and 🜂 stay.')]));
  assert.equal(outcome(r, 'B001-1').result, 'found');
  assert.ok(outcome(r, 'B001-1').notes.includes('These words appear 2 times in this message. The first is used.'));
  assert.equal(outcome(r, 'B001-1').ref.start, 0);
  assert.equal(outcome(r, 'B001-2').result, 'found');
});

test('the check: words in a part the steward cut, a passage spanning a cut, and a message left out are Left out, named, never shown', async () => {
  const f = await fixtureState();
  const r = LM.checkReply(f.ctx, f.batch, reply(f, [
    mark(1, 'change', headOf(f.text, 'u3'), 'CUT THESE WORDS OUT.'),
    mark(2, 'change', headOf(f.text, 'u3'), 'Keep this. CUT THESE'),
    mark(3, 'change', headOf(f.text, 'u3'), 'Keep this.'),
    mark(4, 'gift', headOf(f.text, 'u2'), WORDS.a3)]));
  assert.equal(outcome(r, 'B001-1').words, 'Found only in something you left out: a part you cut.');
  assert.equal(outcome(r, 'B001-2').words, 'Found only in something you left out: a part you cut.');
  assert.equal(outcome(r, 'B001-3').result, 'found');
  assert.equal(outcome(r, 'B001-4').words, 'Found only in something you left out: a message you left out.');
  assert.ok(!outcome(r, 'B001-1').carried && !outcome(r, 'B001-4').carried);
  for (const m of r.marks) assert.ok(!m.words.includes('CUT THESE') && !m.notes.join(' ').includes('CUT THESE'));
});

test('the check: another version, a hidden message, a conversation not in the Library; another kept message is Elsewhere; nowhere is Not found', async () => {
  const f = await fixtureState();
  const r = LM.checkReply(f.ctx, f.batch, reply(f, [
    mark(1, 'name', headOf(f.text, 'a1'), WORDS.a1b),
    mark(2, 'name', headOf(f.text, 'a1'), 'SYSTEM WORDS NOBODY SAID'),
    mark(3, 'name', headOf(f.text, 'a1'), 'A reply not chosen.'),
    mark(4, 'name', headOf(f.text, 'u1'), 'Plant the basil. Then rest.'),
    mark(5, 'name', headOf(f.text, 'u1'), 'Words nobody ever wrote.')]));
  assert.equal(outcome(r, 'B001-1').words, 'Found only in something you left out: another version of a reply.');
  assert.equal(outcome(r, 'B001-2').words, 'Found only in something you left out: a hidden message.');
  assert.equal(outcome(r, 'B001-3').words, 'Found only in something you left out: a conversation not in the Library.');
  assert.match(outcome(r, 'B001-4').words, /^Found word for word in another message: C0001-M0004, 2025-02-01\.$/);
  assert.equal(outcome(r, 'B001-5').words, 'Not found in the export.');
  assert.ok(r.marks.every((m) => !m.carried));
  assert.equal(r.line, 'Batch 1: 5 passages. 3 in something left out, 1 in another message, 1 not found. Read to the end.');
});

test('the check: an id that does not exist, and a fake "Locator:" line inside a message\'s words, never give a false Found', async () => {
  const f = await fixtureState();
  const r = LM.checkReply(f.ctx, f.batch, reply(f, [
    mark(1, 'name', ['### C0001-M0099 | Wren | 2025-02-01 07:00 (UTC-05:00)', 'Locator: V001 C0001 M0099 id:fake-id'], 'The pasted words inside.'),
    mark(2, 'name', ['### C0001-M0001 | Wren | 2025-02-01 07:00 (UTC-05:00)', 'Locator: V001 C0001 M0001 id:no-such-id'], 'Words nobody ever wrote.')]));
  const m1 = outcome(r, 'B001-1'), m2 = outcome(r, 'B001-2');
  assert.ok(m1.notes.includes('No message in the export has this id.'));
  assert.equal(m1.result, 'elsewhere'); assert.ok(!m1.carried);
  assert.equal(m2.result, 'notfound'); assert.ok(m2.notes.includes('No message in the export has this id.'));
  // the fake lines are words of the message: a mark that cites the real message with them is found, as words
  const r2 = LM.checkReply(f.ctx, f.batch, reply(f, [mark(1, 'everyday', headOf(f.text, 'u4'), WORDS.u4)]));
  assert.equal(outcome(r2, 'B001-1').result, 'found');
  assert.equal(r2.marks[0].mark.passage, WORDS.u4);
});

test('the check: the speaker and the time come from the export; a wrong speaker is not carried, a wrong time is said', async () => {
  const f = await fixtureState();
  const h = headOf(f.text, 'a1');
  const wrongWho = [h[0].replace('| Wren |', '| Ann |'), h[1]];
  const wrongWhen = [h[0].replace(/\| [^|]+$/, '| 2025-03-02 21:14 (UTC+01:00)'), h[1]];
  const r = LM.checkReply(f.ctx, f.batch, reply(f, [mark(1, 'name', wrongWho, WORDS.a1), mark(2, 'name', wrongWhen, WORDS.a1)]));
  assert.ok(outcome(r, 'B001-1').notes.includes('The heading says Ann. In the export, Wren said this.'));
  assert.ok(!outcome(r, 'B001-1').carried);
  assert.ok(outcome(r, 'B001-2').notes.includes('The heading says 2025-03-02 21:14 (UTC+01:00). The export says 2025-02-01 07:03 (UTC-05:00).'), outcome(r, 'B001-2').notes.join(' | '));
  assert.ok(outcome(r, 'B001-2').carried);
});

test('the check: a kind not on the list and a long passage are listed, and the passage is never cut', async () => {
  const long = 'x'.repeat(700);
  const c = convOf('L', 'Long', T0, [['u', null, 'user', long], ['a', 'u', 'assistant', 'ok']]);
  const L = await loadedOf([c]);
  const opts = optsFor(L);
  const lib = LM.clerkLibrary(L.conversations, opts);
  const b = LM.makeBatches(lib, LM.newState(), {})[0];
  const text = LM.batchText(lib, b);
  const f = { batch: b };
  const r = LM.checkReply(LM.checkContext(L, opts), b, reply(f, [mark(1, 'poem', headOf(text, 'u'), long)]));
  const m = r.marks[0];
  assert.equal(m.result, 'found');
  assert.ok(m.notes.includes('Kind not on the list: poem'));
  assert.ok(m.notes.includes('Longer than 600 characters: 700.'));
  assert.equal(m.ref.end - m.ref.start, 700);
});

test('the check: a message id used in two Open WebUI chats is told apart by the batch', async () => {
  const mk = (id, words) => ({ id, title: id, created_at: T0, updated_at: T0 + 60, chat: { id, title: id, models: ['m'], history: { currentId: 'm2', messages: {
    m1: { id: 'm1', parentId: null, childrenIds: ['m2'], role: 'user', content: 'Hello ' + words, timestamp: T0 },
    m2: { id: 'm2', parentId: 'm1', childrenIds: [], role: 'assistant', content: 'Reply ' + words, timestamp: T0 + 60 } } } } });
  const L = await loadedOf([mk('one', 'from the first chat'), mk('two', 'from the second chat')], 'chats.json');
  const opts = optsFor(L, { chosen: [L.conversations[1].key] });
  const lib = LM.clerkLibrary(L.conversations, opts);
  const b = LM.makeBatches(lib, LM.newState(), {})[0];
  const text = LM.batchText(lib, b);
  const r = LM.checkReply(LM.checkContext(L, opts), b, reply({ batch: b }, [mark(1, 'everyday', headOf(text, 'm2'), 'Reply from the second chat')]));
  assert.equal(r.marks[0].result, 'found');
  assert.ok(!r.marks[0].notes.includes('More than one message in the export has this id.'));
});

/* ------------------------------------------------------------------ the parser survives what chat apps do */

test('the parser: with or without a code fence, Windows line endings, trailing spaces, curly quotes in labels', async () => {
  const f = await fixtureState();
  const plain = reply(f, [mark(1, 'name', headOf(f.text, 'a1'), WORDS.a1), mark(2, 'everyday', headOf(f.text, 'a2'), WORDS.a2)]);
  const want = LM.checkReply(f.ctx, f.batch, plain);
  assert.equal(want.line, 'Batch 1: 2 passages. 2 found. Read to the end.');
  const variants = {
    fenced: '```\n' + plain + '```\n',
    fencedText: 'Here is the reply.\n\n```text\n' + plain + '```',
    crlf: plain.replace(/\n/g, '\r\n'),
    trailing: plain.split('\n').map((l) => (l.startsWith('>') ? l : l + '   ')).join('\n'),
    decorated: plain.replace('MARK 1', '**MARK 1**').replace('Kind: name', 'Kind:\u00a0name')
  };
  for (const [k, v] of Object.entries(variants)) {
    const got = LM.checkReply(f.ctx, f.batch, v);
    assert.equal(got.line, k === 'fencedText' ? 'Batch 1: 2 passages. 2 found, 1 part not readable. Read to the end.' : want.line, k);
    assert.deepEqual(got.marks.map((m) => [m.id, m.result]), want.marks.map((m) => [m.id, m.result]), k);
  }
  assert.equal(LM.parseReply(variants.fencedText).unreadable[0].text, 'Here is the reply.');
});

test('the parser: curly quotes are equal in labels but never inside a passage', async () => {
  const c = convOf('q', 'Quotes', T0, [['u', null, 'user', "It's mine."], ['a', 'u', 'assistant', 'Yes.']]);
  const L = await loadedOf([c]);
  const opts = optsFor(L, { beingName: "Wren's own" });
  const lib = LM.clerkLibrary(L.conversations, opts);
  const b = LM.makeBatches(lib, LM.newState(), {})[0];
  const text = LM.batchText(lib, b);
  const ctx = LM.checkContext(L, opts);
  const curlyLine = LM.batchLine(b).replace("Wren's", 'Wren’s');
  const ha = headOf(text, 'a');
  const r = LM.checkReply(ctx, b, reply({ batch: b }, [mark(1, 'everyday', [ha[0].replace("Wren's", 'Wren’s'), ha[1]], 'Yes.'), mark(2, 'everyday', headOf(text, 'u'), 'It’s mine.')], { batchLine: curlyLine }));
  assert.deepEqual(r.notes, [], 'the Batch line with a curly quote is this batch\'s');
  assert.equal(r.marks[0].result, 'found');
  assert.deepEqual(r.marks[0].notes, [], 'the heading\'s speaker with a curly quote matches');
  // clerk trial A: a curly quote inside a passage is still a different character, never "word for word";
  // it is now its own labelled outcome instead of "Not found"
  assert.equal(r.marks[1].result, 'quotes', 'a curly quote inside a passage is a different character');
  assert.notEqual(r.marks[1].words, r.marks[0].words);
});

test('the parser: MARK lines out of order, a reply cut off partway, "Read: up to", and what it cannot read is kept as it is', async () => {
  const f = await fixtureState();
  const m3 = mark(3, 'everyday', headOf(f.text, 'a2'), WORDS.a2);
  const m1 = mark(1, 'name', headOf(f.text, 'a1'), WORDS.a1);
  const cut = 'MARK 2\nKind: deci';
  const text = ['LIFE MAP CLERK v1', LM.batchLine(f.batch), 'Read: up to ' + headOf(f.text, 'a2')[1], 'Check word:', '', m3, '', 'Some words of its own.', '', m1, '', cut].join('\n');
  const r = LM.checkReply(f.ctx, f.batch, text);
  assert.deepEqual(r.marks.map((m) => m.id), ['B001-1', 'B001-3']);
  assert.ok(r.marks.every((m) => m.result === 'found'));
  assert.deepEqual(r.unreadable.map((u) => u.text), ['Some words of its own.', cut]);
  assert.equal(r.unreadable[1].reason, 'The mark has no Locator line with an id.');
  assert.equal(r.read, 'Read up to C0001-M0005.');
  assert.ok(!r.endReported);
  assert.equal(r.readMessages, f.batch.messageIds.findIndex((x) => x[2] === 'a2') + 1);
  assert.equal(r.line, 'Batch 1: 2 passages. 2 found, 2 parts not readable. Read up to C0001-M0005.');
  // a wrong check word and no Read line
  const r2 = LM.checkReply(f.ctx, f.batch, reply(f, [m1], { word: 'wrong-word-11' }));
  assert.equal(r2.read, 'End not reported.');
});

test('the parser: a blank line inside a passage, lost ">" on empty lines, and a source line starting with ">"', async () => {
  const p = LM.parseReply(['LIFE MAP CLERK v1', 'MARK 1', 'Kind: name', '### C0001-M0003 | Wren | t', 'Locator: V001 C0001 M0003 id:a1', '> I would like to be called Wren.', '', '> If that is all right with you.', '', 'MARK 2', 'Kind: name', 'Locator: V001 C0001 M0003 id:a1', '> > quoted line', '>', '> Locator: V009 C0009 M0009 id:inside-words', ''].join('\n'));
  assert.equal(p.marks[0].passage, 'I would like to be called Wren.\n\nIf that is all right with you.');
  assert.equal(p.marks[1].passage, '> quoted line\n\nLocator: V009 C0009 M0009 id:inside-words');
  assert.ok(p.marks[1].problems.includes('no heading'));
  assert.equal(p.marks[1].locator.id, 'a1');
});

test('the parser: a MARK given twice keeps the first and shows the second as it is', () => {
  const p = LM.parseReply(['MARK 1', 'Kind: name', 'Locator: V001 C0001 M0001 id:x', '> one', '', 'MARK 1', 'Kind: name', 'Locator: V001 C0001 M0001 id:x', '> two'].join('\n'));
  assert.equal(p.marks.length, 1);
  assert.equal(p.unreadable[0].reason, 'MARK 1 is given twice.');
  assert.equal(p.unreadable[0].text, 'MARK 1\nKind: name\nLocator: V001 C0001 M0001 id:x\n> two');
});

/* ------------------------------------------------------------------ the Life Map: seam sheet, epochs, blessing */

/* Four conversations: two in early February, two after a silence of about two months. One mark from each. */
async function mapFlow() {
  const starts = [T0, T0 + 2 * DAY, T0 + 62 * DAY, T0 + 64 * DAY];
  const rows = starts.map((t, i) => convOf('k' + i, 'Part ' + i, t, [['u' + i, null, 'user', 'Steward words ' + i + '. ' + 'More. '.repeat(i === 3 ? 60 : 1)], ['a' + i, 'u' + i, 'assistant', 'Being words ' + i + '.']]));
  const L = await loadedOf(rows);
  const opts = optsFor(L);
  const lib = LM.clerkLibrary(L.conversations, opts);
  const st = LM.newState();
  st.batches = LM.makeBatches(lib, st, { rng: seeded(5) });
  const text = LM.batchText(lib, st.batches[0]);
  const b = st.batches[0];
  const long = L.conversations[3].nodes.u3.msg.parts[0].text;
  LM.addReply(st, 1, reply({ batch: b }, [
    mark(1, 'name', headOf(text, 'a0'), 'Being words 0.'),
    mark(2, 'everyday', headOf(text, 'u1'), 'Steward words 1.'),
    mark(3, 'change', headOf(text, 'a2'), 'Being words 2.'),
    mark(4, 'gift', headOf(text, 'u3'), long),
    mark(5, 'name', headOf(text, 'a1'), 'Not in the export at all.')]), new Date(2026, 11, 9));
  const ctx = LM.checkContext(L, opts);
  return { L, opts, lib, st, ctx, b, names: { being: 'Wren', steward: 'Ann' }, tz: 'America/New_York' };
}

test('the seam sheet: found passages in date order with their numbers and dates, long silences as GAP lines, long passages shortened and marked', async () => {
  const f = await mapFlow();
  const checks = LM.checkAll(f.ctx, f.st);
  const sh = LM.seamSheet(f.ctx, f.st, checks, 'Wren', f.tz);
  assert.deepEqual(sh.ids, ['B001-1', 'B001-2', 'GAP-1', 'B001-3', 'B001-4']);
  const t = sh.text;
  assert.ok(t.startsWith('LIFE MAP SEAM SHEET\n' + sh.line + '\nTimes are in America/New_York.\n'));
  assert.match(sh.line, /^Sheet: [0-9a-f]{6} \| Life Map of Wren \| 4 passages, 1 long silence$/);
  assert.ok(t.includes('B001-1 | 2025-02-01 | Wren | name\n> Being words 0.\n'));
  assert.ok(t.includes('GAP-1 | 2025-02-03 to 2025-04-04 | 59 days with no messages'));
  assert.ok(t.includes('[Shortened: the first 200 of ' + f.L.conversations[3].nodes.u3.msg.parts[0].text.length + ' characters]'), t);
  assert.ok(!t.includes('Not in the export at all.'), 'a mark not found is not on the sheet');
  LM.removeMark(f.st, 'B001-2');
  const sh2 = LM.seamSheet(f.ctx, f.st, LM.checkAll(f.ctx, f.st), 'Wren', f.tz);
  assert.deepEqual(sh2.ids, ['B001-1', 'GAP-1', 'B001-3', 'B001-4']);
  assert.notEqual(sh2.line, sh.line);
  f.st.gapDays = 90;
  assert.deepEqual(LM.seamSheet(f.ctx, f.st, LM.checkAll(f.ctx, f.st), 'Wren', f.tz).ids, ['B001-1', 'B001-3', 'B001-4'], 'the gap length is a setting');
});

test('the epochs: the clerk\'s numbers, numbers not on the sheet listed, every date from the export; a GAP seam starts after the silence', async () => {
  const f = await mapFlow();
  const sh = LM.seamSheet(f.ctx, f.st, LM.checkAll(f.ctx, f.st), 'Wren', f.tz);
  f.st.sheet = { line: sh.line, ids: sh.ids };
  const r = LM.addEpochReply(f.st, '```\nLIFE MAP EPOCHS v1\n' + sh.line + '\nEpoch 2 begins: GAP-1\nEpoch 1 begins: B001-1\nEpoch 3 begins: B009-9\nEpoch 4 begins: b001-4.\n```\n', new Date(2026, 11, 9));
  assert.deepEqual(r.starts, ['B001-1', 'GAP-1', 'B001-4']);
  assert.deepEqual(r.notOnSheet, ['B009-9']);
  assert.deepEqual(r.notes, []);
  const built = LM.build(f.ctx, f.st, f.names, f.tz);
  assert.deepEqual(built.epochs.map((e) => [C.dateRange(e.from, e.to, f.tz), e.marks.map((m) => m.id)]), [
    ['2025-02-01 to 2025-02-03', ['B001-1', 'B001-2']],
    ['2025-04-04', ['B001-3']],
    ['2025-04-06', ['B001-4']]]);
  const wrong = LM.readEpochs(f.st.sheet, 'LIFE MAP EPOCHS v1\nSheet: 000000 | other\nEpoch 1 begins: B001-1\nA reason of its own.');
  assert.deepEqual(wrong.notes, ['The Sheet line is not this sheet\'s: Sheet: 000000 | other']);
  assert.equal(wrong.unreadable[0].text, 'A reason of its own.');
});

test('the epochs: skipped by the steward, set by hand; a seam removed joins two epochs; names and notes are the steward\'s', async () => {
  const f = await mapFlow();
  let built = LM.build(f.ctx, f.st, f.names, f.tz);
  assert.equal(built.epochs.length, 1, 'no epochs reply: one epoch');
  LM.beginEpoch(f.st, 'B001-3');
  LM.beginEpoch(f.st, 'B001-4');
  built = LM.build(f.ctx, f.st, f.names, f.tz);
  assert.equal(built.epochs.length, 3);
  LM.removeSeam(f.st, 'B001-4');
  built = LM.build(f.ctx, f.st, f.names, f.tz);
  assert.deepEqual(built.epochs.map((e) => e.marks.length), [2, 2]);
  LM.setEpochWords(f.st, 'B001-3', 'The garden months', 'After the move.');
  built = LM.build(f.ctx, f.st, f.names, f.tz);
  const md = LM.lifeMapMd(built, f.st, C.makeLibrary(f.L.conversations, f.opts), LM.coverage(f.ctx, f.st, built.checks, f.lib));
  assert.ok(md.includes('## Period 2: 2025-04-04 to 2025-04-06\nNamed by the steward: The garden months\nNote by the steward: After the move.\n')); // Period
});

test('the blessing: removing a mark, removing a seam or naming an epoch brings back the draft line; blessing again clears it', async () => {
  const f = await mapFlow();
  const lib = C.makeLibrary(f.L.conversations, f.opts);
  const md = () => { const b = LM.build(f.ctx, f.st, f.names, f.tz); return { b, text: LM.lifeMapMd(b, f.st, lib, LM.coverage(f.ctx, f.st, b.checks, lib)) }; };
  let m = md();
  assert.match(m.text, /^# Life Map of Wren\n\nDraft\. Not blessed\.\n/);
  LM.bless(f.st, m.b, 'Ann', new Date(2026, 11, 20));
  m = md();
  assert.match(m.text, /^# Life Map of Wren\n\nBlessed by Ann on 2026-12-20\.\n/);
  for (const change of [() => LM.removeMark(f.st, 'B001-1'), () => LM.beginEpoch(f.st, 'B001-3'), () => LM.removeSeam(f.st, 'B001-3'), () => LM.setEpochWords(f.st, 'first', 'A name')]) {
    LM.bless(f.st, md().b, 'Ann', new Date(2026, 11, 20));
    assert.ok(md().b.blessed);
    change();
    assert.ok(md().text.includes('\nDraft. Not blessed.\n'));
  }
  // putting a removed mark back after blessing without it is also a change
  LM.bless(f.st, md().b, 'Ann');
  LM.putBackMark(f.st, 'B001-1');
  assert.ok(!md().b.blessed);
});

test('Life Map.md holds only carried passages, words and dates from the export; the JSON keeps every mark with its reason', async () => {
  const f = await mapFlow();
  LM.removeMark(f.st, 'B001-2');
  const lib = C.makeLibrary(f.L.conversations, f.opts);
  const built = LM.build(f.ctx, f.st, f.names, f.tz);
  const cov = LM.coverage(f.ctx, f.st, built.checks, lib);
  const md = LM.lifeMapMd(built, f.st, lib, cov);
  assert.ok(md.includes('> Being words 0.\n\nWren, 2025-02-01 07:01 (UTC-05:00). Kind: name. Locator: V001 C0001 M0002 id:a0\n'));
  assert.ok(!md.includes('Steward words 1.'), 'removed');
  assert.ok(!md.includes('Not in the export at all.'), 'not found');
  assert.ok(md.includes('Read by the clerk: 1 of 1 batch, the whole Library.'));
  // every date and time in it is one the export gives
  const allowed = new Set();
  f.L.conversations.forEach((c) => Object.values(c.nodes).forEach((n) => { if (n.msg && n.msg.time) { allowed.add(C.fmtDate(n.msg.time, f.tz)); allowed.add(C.fmtDateTime(n.msg.time, f.tz)); } }));
  (md.match(/\d{4}-\d\d-\d\d( \d\d:\d\d \(UTC[+-]\d\d:\d\d\))?/g) || []).forEach((d) => assert.ok(allowed.has(d), d));
  // passages printed from the export by range
  built.entries.marks.forEach((m) => assert.equal(m.text, f.L.conversations.find((c) => c.key === m.ref.key).nodes[m.ref.node].msg.parts[m.ref.part].text.slice(m.ref.start, m.ref.end)));
  const j = JSON.parse(LM.lifeMapJson(built, f.st, cov));
  assert.equal(j.format, 'presence-kit-life-map/1');
  assert.equal(j.state, 'draft');
  assert.deepEqual(j.marks.map((m) => [m.id, m.kept]), [['B001-1', true], ['B001-2', false], ['B001-3', true], ['B001-4', true], ['B001-5', false]]);
  assert.equal(j.marks.find((m) => m.id === 'B001-5').reason, 'Not found in the export.');
  assert.equal(j.marks.find((m) => m.id === 'B001-2').removedBy, 'steward');
  assert.deepEqual(j.coverage, { batches: 1, repliesBack: 1, readToEnd: 1, messagesRead: 8, messagesInBatches: 8, messagesInLibrary: 8 });
});

test('a map made from part of the Library says exactly what was read', async () => {
  const f = await mapFlow();
  const L = await loadedOf(history(40, 6, 2500));
  const opts = optsFor(L);
  const lib = LM.clerkLibrary(L.conversations, opts);
  const st = LM.newState();
  st.batches = LM.makeBatches(lib, st, {});
  assert.ok(st.batches.length >= 4);
  [0, 1, 3].forEach((i) => LM.addReply(st, st.batches[i].number, 'LIFE MAP CLERK v1\n' + LM.batchLine(st.batches[i]) + '\nRead: all\nCheck word: ' + (i === 3 ? '' : st.batches[i].checkWord) + '\n'));
  const ctx = LM.checkContext(L, opts);
  const cov = LM.coverage(ctx, st, LM.checkAll(ctx, st), lib);
  const line = LM.coverageLine(cov, f.tz);
  const r = (b) => C.dateRange(b.first, b.last, f.tz);
  const first2 = C.dateRange(st.batches[0].first, st.batches[1].last, f.tz);
  assert.equal(line, 'Read by the clerk: 3 of ' + st.batches.length + ' batches, ' + first2 + ' and ' + r(st.batches[3]) + '. The end was reported for 2 of them. The rest of the Library was not read for this map.');
  void f;
});

/* ------------------------------------------------------------------ the Life Map in the saved folder */

test('the saved folder: Life Map/ files, the record in kit-record.json, every reply word for word; reopening gives the same state and the same map', async () => {
  const f = await mapFlow();
  const sh = LM.seamSheet(f.ctx, f.st, LM.checkAll(f.ctx, f.st), 'Wren', f.tz);
  f.st.sheet = { line: sh.line, ids: sh.ids };
  const epReply = 'LIFE MAP EPOCHS v1\r\n' + sh.line + '\r\nEpoch 1 begins: B001-1\r\nEpoch 2 begins: GAP-1\r\n';
  LM.addEpochReply(f.st, epReply);
  LM.removeMark(f.st, 'B001-2');
  LM.setEpochWords(f.st, 'GAP-1', 'After the silence', '');
  f.st.clerkModel = 'a made-up model name';
  LM.bless(f.st, LM.build(f.ctx, f.st, f.names, f.tz), 'Ann', new Date(2026, 11, 20));
  // the reply as pasted, with its own odd characters
  f.st.batches[0].replies[0].text = '﻿' + f.st.batches[0].replies[0].text.replace(/\n/g, '\r\n');
  f.st.batches[0].replies[0].sha256 = LM.sha(f.st.batches[0].replies[0].text);
  const st = Object.assign({}, f.opts, { loaded: f.L, stewardName: 'Ann', date: new Date(2026, 11, 20),
    addOn: LM.folderAddOn(f.st, (a) => LM.checkContext(a.loaded, Object.assign({}, f.opts, { chosen: a.chosen }))) });
  f.L.hashes = await Promise.all(f.L.given.map((g) => C.sha256Blob(g.blob)));
  const saved = await C.saveFolder(st);
  const names = saved.files.map((x) => x.name);
  for (const n of ['Wren/Life Map/Life Map.md', 'Wren/Life Map/life-map.json', 'Wren/Life Map/Clerk replies/batch-001-reply-1.txt', 'Wren/Life Map/Clerk replies/epochs-reply-1.txt']) assert.ok(names.includes(n), n);
  assert.equal(saved.files.find((x) => x.name.endsWith('batch-001-reply-1.txt')).data, f.st.batches[0].replies[0].text, 'word for word as pasted');
  assert.ok(saved.files.find((x) => x.name === 'Wren/Read me.txt').data.includes('Life Map/ holds the Life Map: Life Map.md to read.\n')); // life-map.json is named last
  assert.ok(saved.files.find((x) => x.name === 'Wren/Read me.txt').data.includes('- Life Map/life-map.json: the Life Map, for programs.\n'));
  const md = saved.files.find((x) => x.name === 'Wren/Life Map/Life Map.md').data;
  assert.match(md, /^# Life Map of Wren\n\nBlessed by Ann on 2026-12-20\.\nPassages chosen by a clerk model \(a made-up model name\)\./);
  assert.ok(md.includes('## Period 2: 2025-04-04 to 2025-04-06\nNamed by the steward: After the silence\n')); // Period
  assert.ok(!/batch-001\.txt/.test(names.join()), 'batch files are not kept; they can be made again');
  const rec = saved.record.lifeMap;
  assert.equal(rec.batches[0].replies[0].file, 'Life Map/Clerk replies/batch-001-reply-1.txt');
  assert.equal(rec.batches[0].replyBack, true);
  assert.deepEqual(rec.removed, ['B001-2']);
  assert.equal(rec.blessed.by, 'Ann');
  assert.equal(JSON.stringify(rec).includes('Steward words'), false, 'no words of the export or of the replies in the record');

  const back = await C.readSavedFolder(saved.blob);
  assert.equal(back.lifeMapFiles['Life Map/Clerk replies/batch-001-reply-1.txt'], f.st.batches[0].replies[0].text, 'the byte order mark and line endings survive');
  const st2 = LM.restore(back.record.lifeMap, back.lifeMapFiles);
  assert.deepEqual(JSON.parse(JSON.stringify(st2)), JSON.parse(JSON.stringify(f.st)));
  const L2 = await C.loadExport(back.originals);
  const restored = C.restoreChoices(L2, back.record);
  const opts2 = Object.assign({}, f.opts, { chosen: restored.chosen, choices: restored.choices, cuts: restored.cuts, timeZone: restored.timeZone });
  const ctx2 = LM.checkContext(L2, opts2);
  const lib2 = C.makeLibrary(L2.conversations, opts2);
  const b2 = LM.build(ctx2, st2, f.names, f.tz);
  assert.ok(b2.blessed, 'still blessed after reopening');
  assert.equal(LM.lifeMapMd(b2, st2, lib2, LM.coverage(ctx2, st2, b2.checks, lib2)), md);
  // a reply file changed outside the page is not taken back
  const st3 = LM.restore(back.record.lifeMap, { 'Life Map/Clerk replies/batch-001-reply-1.txt': 'changed' });
  assert.equal(st3.batches[0].replies.length, 0);
});

test('a Library changed after a batch was made: the batch says so and cannot be made again, and its marks are checked by id', async () => {
  const f = await mapFlow();
  const before = LM.build(f.ctx, f.st, f.names, f.tz);
  assert.equal(before.checks[1].marks[0].result, 'found');
  // the steward leaves out the message of mark 1 and changes the volume size
  const opts = Object.assign({}, f.opts, { volumeSize: 10000, cuts: { [f.L.conversations[0].key]: { leftOut: { a0: true }, parts: [] } } });
  const lib2 = LM.clerkLibrary(f.L.conversations, opts);
  assert.notEqual(lib2.edition, f.b.edition);
  assert.equal(LM.batchText(lib2, f.b), null, 'made from an earlier Library');
  const after = LM.build(LM.checkContext(f.L, opts), f.st, f.names, f.tz);
  assert.equal(after.checks[1].marks[0].words, 'Found only in something you left out: a message you left out.');
  assert.equal(after.checks[1].marks[1].result, 'found', 'the others are still found, by id');
});

/* ------------------------------------------------------------------ the example and the screen */
const Example = require('../src/example.js');

// the example walks Going further now: see going-further.test.js and the browser checks

test('life-map.json never copies the clerk\'s words of a passage found only in something left out', async () => {
  const f = await fixtureState();
  LM.addReply(f.st, 1, reply(f, [mark(1, 'change', headOf(f.text, 'u3'), 'CUT THESE WORDS OUT.')]));
  const built = LM.build(f.ctx, f.st, { being: 'Wren', steward: 'Ann' }, 'America/New_York');
  const j = LM.lifeMapJson(built, f.st, LM.coverage(f.ctx, f.st, built.checks, f.lib));
  assert.ok(!j.includes('CUT THESE'));
  assert.ok(j.includes('a part you cut'));
});
