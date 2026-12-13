'use strict';
/* Tests: epoch dates first; then the screens from the first file to the saved Library. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const LM = require('../src/lifemap.js');
const { asFile, T0, DAY } = require('./shapes.js');

/* ------------------------------------------------------------------ helpers (as in life-map-batches.test.js) */
function convOf(id, title, start, rows, current) {
  const mapping = { root: { id: 'root', message: null, parent: null, children: [] } };
  rows.forEach((r, i) => {
    const parent = r[1] || 'root';
    mapping[r[0]] = { id: r[0], parent, children: [], message: { id: r[0], author: { role: r[2] }, create_time: r[4] === null ? null : start + i * 60,
      content: { content_type: 'text', parts: [r[3]] }, metadata: {}, recipient: 'all' } };
    mapping[parent].children.push(r[0]);
  });
  return { id, conversation_id: id, title, create_time: start, update_time: start + rows.length * 60, mapping, current_node: current || rows[rows.length - 1][0] };
}
const seeded = (seed) => { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; };
const optsFor = (L, more) => Object.assign({ chosen: L.conversations.map((c) => c.key), choices: {}, cuts: {}, beingName: 'Wren', stewardName: 'Ann', volumeSize: 30000, timeZone: 'America/New_York' }, more || {});
function headOf(text, id) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.startsWith('Locator: ') && l.endsWith(' id:' + id));
  return [lines[i - 1], lines[i]];
}
function mark(n, kind, head, words) { return ['MARK ' + n, 'Kind: ' + kind, head[0], head[1], ...words.split('\n').map((l) => (l === '' ? '>' : '> ' + l))].join('\n'); }
function reply(batch, marks) {
  return ['LIFE MAP CLERK v1', LM.batchLine(batch), 'Read: all', 'Check word: ' + batch.checkWord, '', marks.join('\n\n'), ''].join('\n');
}

/* Four conversations (days 0, 2, 62, 64), each a steward message then a being reply. `untimed` names the
   messages with no time in the export; `marks` names the messages whose words the clerk copies. */
async function flow(untimed, marks, convUntimed) {
  const starts = [T0, T0 + 2 * DAY, T0 + 62 * DAY, T0 + 64 * DAY];
  const rows = starts.map((t, i) => {
    const r = [['u' + i, null, 'user', 'Steward words ' + i + '.'], ['a' + i, 'u' + i, 'assistant', 'Being words ' + i + '.']];
    r.forEach((x) => { if (untimed.includes(x[0]) || (convUntimed || []).includes(i)) x[4] = null; });
    return convOf('k' + i, 'Part ' + i, t, r);
  });
  const L = await C.loadExport([asFile(rows, 'conversations.json')]);
  const opts = optsFor(L);
  const lib = LM.clerkLibrary(L.conversations, opts);
  const st = LM.newState();
  st.batches = LM.makeBatches(lib, st, { rng: seeded(5) });
  const b = st.batches[0];
  const text = LM.batchText(lib, b);
  const words = (id) => (id[0] === 'u' ? 'Steward words ' : 'Being words ') + id.slice(1) + '.';
  LM.addReply(st, 1, reply(b, marks.map((id, i) => mark(i + 1, 'everyday', headOf(text, id), words(id)))), new Date(2026, 11, 9));
  const ctx = LM.checkContext(L, opts);
  // every real message time in the export
  const real = new Set();
  rows.forEach((c) => Object.values(c.mapping).forEach((n) => { if (n.message && n.message.create_time !== null) real.add(n.message.create_time); }));
  return { L, st, ctx, real, names: { being: 'Wren', steward: 'Ann' }, tz: 'America/New_York' };
}
function idOf(f, msgId) {
  const built = LM.build(f.ctx, f.st, f.names, f.tz);
  return built.entries.list.find((e) => e.type === 'mark' && e.mark.messageId === msgId).id;
}
/* Every printed date is a real message time; epochs follow one another and never share a stretch. */
function sound(f, built) {
  const eps = built.epochs;
  eps.forEach((e) => {
    [e.from, e.to].forEach((t) => { if (t !== null) assert.ok(f.real.has(t), 'a date that is a message time: ' + t); });
    if (e.from !== null) assert.ok(e.from <= e.to);
  });
  for (let i = 1; i < eps.length; i++) {
    const before = eps.slice(0, i).map((e) => e.to).filter((t) => t !== null);
    if (eps[i].from !== null && before.length) assert.ok(Math.max(...before) < eps[i].from, 'epoch ' + (i + 1) + ' starts after every earlier epoch ends');
  }
}

/* ------------------------------------------------------------------ the epoch-date fault */

test('epochs: a seam on a passage with no time; each epoch has only its own dates, never the whole range twice', async () => {
  const f = await flow(['u2'], ['a0', 'u1', 'u2', 'a3']);
  const seam = idOf(f, 'u2');
  LM.beginEpoch(f.st, seam);
  const built = LM.build(f.ctx, f.st, f.names, f.tz);
  assert.equal(built.epochs.length, 2);
  assert.deepEqual(built.epochs.map((e) => C.dateRange(e.from, e.to, f.tz)), ['2025-02-01 to 2025-02-03', '2025-04-04 to 2025-04-06']);
  assert.deepEqual(built.epochs.map((e) => e.marks.length), [2, 2]);
  sound(f, built);
});

test('epochs: a seam on a GAP line followed by a passage with no time', async () => {
  const f = await flow(['u2'], ['a0', 'u1', 'u2', 'a3']);
  let built = LM.build(f.ctx, f.st, f.names, f.tz);
  const gap = built.entries.list.find((e) => e.type === 'gap');
  assert.ok(gap, 'a long silence between day 2 and day 62');
  LM.beginEpoch(f.st, gap.id);
  built = LM.build(f.ctx, f.st, f.names, f.tz);
  assert.deepEqual(built.epochs.map((e) => C.dateRange(e.from, e.to, f.tz)), ['2025-02-01 to 2025-02-03', '2025-04-04 to 2025-04-06']);
  sound(f, built);
});

test('epochs: every passage in the map has no time; dates come only from the messages around them, no stretch claimed twice', async () => {
  const f = await flow(['u0', 'u1', 'u2', 'u3'], ['u0', 'u1', 'u2', 'u3']);
  LM.beginEpoch(f.st, idOf(f, 'u1'));
  LM.beginEpoch(f.st, idOf(f, 'u3'));
  const built = LM.build(f.ctx, f.st, f.names, f.tz);
  assert.equal(built.epochs.length, 3);
  assert.deepEqual(built.epochs.map((e) => e.marks.map((m) => m.messageId)), [['u0'], ['u1', 'u2'], ['u3']]);
  assert.deepEqual(built.epochs.map((e) => C.dateRange(e.from, e.to, f.tz)), ['2025-02-01', '2025-02-03 to 2025-04-04', '2025-04-06']);
  sound(f, built);
});

test('epochs: a seam in a conversation with no times at all prints no date rather than borrowing one', async () => {
  const f = await flow([], ['a0', 'a1', 'u3'], [3]);
  LM.beginEpoch(f.st, idOf(f, 'u3'));
  const built = LM.build(f.ctx, f.st, f.names, f.tz);
  assert.equal(built.epochs.length, 2);
  assert.equal(C.dateRange(built.epochs[1].from, built.epochs[1].to, f.tz), 'no dates recorded');
  sound(f, built);
});

/* ------------------------------------------------------------------ the plain path on screen */
const fs = require('fs');
const path = require('path');
const { screen, chatgptSet } = require('./shapes.js');
const PAGE_HTML = fs.readFileSync(path.join(__dirname, '../src/page.html'), 'utf8');
const sectionOf = (id) => { const a = PAGE_HTML.indexOf('<section id="' + id + '"'); return PAGE_HTML.slice(a, PAGE_HTML.indexOf('</section>', a)); };
const texts = (s, id) => s.get(id).items.map((x) => x.textContent);

test('the first screen holds the heading lines, the four controls and nothing to fill in', () => {
  const first = sectionOf('step-save');
  const report = first.indexOf('id="report"');
  const before = first.slice(0, report);
  assert.ok(!/<textarea|type="checkbox"|type="text"|type="radio"/.test(before), 'nothing to fill in');
  assert.deepEqual([...before.matchAll(/<(?:button|label)[^>]*>([^<]+)</g)].map((m) => m[1]), ['Choose my chat file', 'Try an example', 'How to get my chat file', 'Open a ZIP this page saved']);
  assert.ok(before.includes('>Choose your chat file, choose conversations, save your Library.<') && !before.includes('Three steps')); // "Three steps:" dropped
  assert.ok(before.includes('The ZIP file you downloaded from ChatGPT, as it is. Or an Open WebUI chat export.'));
  assert.ok(before.includes('This page works on your computer. It sends nothing anywhere.'));
  assert.ok(!first.includes('Other things to save') && !first.includes('Save the folder'), 'the other things and Save the folder moved');
});

test('after a file is read: the short result and the next control; everything else under a closed More about this file', async () => {
  const s = screen();
  const rows = chatgptSet('old');
  rows[1].mapping.u0.message.create_time = null;
  await s.ui.loadFiles([asFile(rows, 'conversations.json')]);
  assert.deepEqual(texts(s, 'report-short'), ['A ChatGPT chat file.', '6 conversations, from 2025-02-01 to 2025-03-23.', 'Messages from you: 8. Messages from your companion: 8.']);
  assert.equal(s.get('report-more').open, false);
  const dl = texts(s, 'report-list');
  assert.ok(dl.includes('Conversations with more than one branch') && dl.includes('Model names'), 'the full report is kept, inside');
  assert.ok(dl.includes('1 message with no time in the export. Each keeps its place in its conversation.'), 'a count that is no problem says what the page does');
  assert.equal(s.get('load-status').textContent.replace(/Making a fingerprint of the file: \d+%/, ''), '', 'the status line does not repeat the result');
  assert.ok(PAGE_HTML.indexOf('id="to-library"') < PAGE_HTML.indexOf('id="report-more"'), 'the next control comes before More about this file');
});

test('Save my Library: one button makes the Library and saves the folder; the done screen names the file and opens the saved book', async () => {
  const s = screen();
  const downloads = [];
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  let r = await s.ui.saveBook();
  assert.equal(r, null);
  assert.equal(s.get('save-status').textContent, 'No conversations are chosen.');
  s.S.chosen[s.S.loaded.conversations[0].key] = true;
  assert.equal(s.S.library, null);
  r = await s.ui.saveBook();
  assert.ok(r && r.library, 'the Library was made and the folder saved');
  assert.equal(r.zipName, 'Being.zip');
  assert.ok(s.S.library, 'made in the same move');
  assert.equal(s.get('done').hidden, false);
  // the name asked for, and what a browser does when it is taken
  assert.match(s.get('done-file').textContent, /^Download started: Being\.zip \([\d.]+ KB\), usually in your Downloads folder\. If a file of that name was already there, the browser adds a number to the new one's name\. Keep the newest one: this one\. Find the ZIP and open it before you close this page\.$/);
  assert.ok(s.S.saved.bookUrl, 'Open the Library has the saved book');
  const html = await (await fetch(s.S.saved.bookUrl)).text();
  assert.equal(html, r.files.find((x) => x.name === 'Being/Library.html').data, 'the same book as in the saved folder');
  assert.ok(texts(s, 'done-summary').some((t) => /^The original: the whole chat file, all 6 conversations/.test(t)));
  const done = PAGE_HTML.slice(PAGE_HTML.indexOf('id="done"'), PAGE_HTML.indexOf('id="to-lifemap"'));
  // the done card's words changed; see done-card-and-steps.test.js for their order
  for (const line of ['Open the Library', 'To open it another day', 'Closing this page loses nothing that was saved. Open a ZIP this page saved brings these choices back.', 'Other things to save']) assert.ok(done.includes(line), line);
  // a new file clears the done screen
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  assert.equal(s.get('done').hidden, true);
  assert.equal(s.S.saved, null);
  void downloads;
});

test('Advanced on Save my Library holds the volume size, the hidden switch, Make the Library and Open the book; the name boxes are empty, with plain labels', () => {
  const card = PAGE_HTML.slice(PAGE_HTML.indexOf('id="book-card"'), PAGE_HTML.indexOf('id="done"'));
  const adv = card.slice(card.indexOf('<details id="lib-advanced"'));
  for (const id of ['name="vsize"', 'id="include-hidden"', 'id="make-library"', 'id="open-book"']) assert.ok(adv.includes(id), id);
  assert.ok(card.indexOf('id="save-book"') < card.indexOf('<details id="lib-advanced"'));
  assert.match(card, /<label for="being-name">Your companion's name<\/label><input type="text" id="being-name" value=""/);
  assert.match(card, /<label for="steward-name">Your name<\/label><input type="text" id="steward-name" value=""/);
  assert.ok(card.includes('<p>These two names label the messages in your Library.</p>'));
  assert.ok(card.includes('<p>Left empty, the Library says "Being" and "Steward".</p>'));
  assert.ok(!/The being|The steward|the steward|the being/.test(card), 'plain words on Save my Library');
  assert.ok(PAGE_HTML.indexOf('id="conv-list"') < PAGE_HTML.indexOf('id="being-name"'), 'the names come after the list');
  assert.ok(!/placeholder=/.test(card));
});

test('the step row marks the extras; each extra says once that the book does not need it', () => {
  const nav = PAGE_HTML.slice(PAGE_HTML.indexOf('<nav class="steps"'), PAGE_HTML.indexOf('</nav>'));
  // the extras sit apart under one label instead of a tag on each
  // three groups: the book; to keep talking with your AI; other things to save. The line "The book does
  // not need this." stays only on The Life Map and Other things to save
  const groups = nav.split('<div class="step-group"').slice(1).map((g) => [...g.matchAll(/<button[^>]*id="([^"]+)"/g)].map((m) => m[1]));
  assert.deepEqual(groups, [['go-save', 'go-library'], ['go-console', 'go-moving', 'go-further' /* after Moving in, unnumbered */], ['go-other']]);
  assert.equal(sectionOf('step-other').split('The Library does not need this.').length - 1, 1);
  assert.equal(sectionOf('step-further').split('The folder is complete without these.').length - 1, 1, '');
  for (const id of ['step-console', 'step-moving']) assert.equal(sectionOf(id).split('The Library does not need this.').length - 1, 0, id);
});

test('the reader: the fact line, "of the book" words, and the number and offset after the words', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  assert.ok(PAGE_HTML.includes('<p id="reader-fact" class="fact-line">Your chat file is not changed. Anything left out can be put back with the Put back button.</p>'));
  s.ui.openReader(s.S.loaded.conversations[0].key);
  const arts = s.get('reader-body').items.filter((x) => x && x.tag === 'article');
  const who = arts[0].items[0].items;
  const when = who.find((x) => x && x.className === 'when').textContent;
  assert.match(when, /^\d{4}-\d\d-\d\d \d\d:\d\d$/, 'the time is plain, no offset');
  const foot = arts[0].items.find((x) => x && x.className === 'foot');
  assert.equal(foot.items[0].textContent, 'M0001');
  assert.match(foot.items[1], /^ \| UTC[+-]\d\d:\d\d$/);
  const toggle = arts[0].items.find((x) => x && x.className === 'actions').items[0];
  assert.equal(toggle.textContent, 'Leave out of the Library...');
  const menu = arts[0].items.find((x) => x && x.className === 'actions').items[1];
  assert.deepEqual(menu.items.map((b) => b.textContent), ['Leave this message out of the Library', 'Leave out from here to...', 'Leave out part of this message']);
});

test('the book: each volume in the contents names its conversations, long lists folded; every link lands on an id; a list by title in date order', async () => {
  const rows = [];
  for (let i = 0; i < 9; i++) rows.push(convOf('t' + i, 'Title number ' + i + ' & <more>', T0 + i * DAY, [['u', null, 'user', 'Words ' + i], ['a', 'u', 'assistant', 'Reply ' + i]]));
  const L = await C.loadExport([asFile(rows, 'conversations.json')]);
  const opts = { chosen: L.conversations.map((c) => c.key), timeZone: 'America/New_York' };
  const lib = C.makeLibrary(L.conversations, opts);
  const book = C.makeBook(lib, L.conversations, opts);
  assert.equal(lib.volumes.length, 1);
  const nav = book.slice(book.indexOf('<nav'), book.indexOf('</nav>'));
  const vol1 = nav.slice(nav.indexOf('Volume 1'), nav.indexOf('</li></ol>') > 0 ? nav.indexOf('Conversations by title') : undefined);
  for (let i = 0; i < 9; i++) assert.ok(vol1.includes('Title number ' + i + ' &amp; &lt;more&gt;'), 'title ' + i + ' under Volume 1');
  assert.ok(/<details><summary>4 more in this volume<\/summary>/.test(vol1), 'folded after the first five');
  const ids = new Set([...book.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  const hrefs = [...nav.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 9 + 9 + 1);
  hrefs.forEach((h) => assert.ok(ids.has(h), 'link lands: ' + h));
  // the title links land on the heading of that conversation
  const h = hrefs.find((x) => x.startsWith('C0003'));
  assert.match(book, new RegExp('<h3 id="' + h + '">C0003 Title number 2 &amp; &lt;more&gt;</h3>'));
  assert.ok(book.includes('<h2 id="conversations">Conversations by title, in date order</h2>'));
  assert.ok(book.includes('Times are shown as they were in America/New_York.'));
  assert.ok(lib.catalog.includes('Times are shown in the time zone America/New_York, with each time\'s offset from UTC.'), 'the catalog keeps the exact wording');
});

test('the book: a conversation across two volumes is named under both', async () => {
  const long = 'x'.repeat(6000);
  const rows = [convOf('big', 'The long one', T0, [['u1', null, 'user', long], ['a1', 'u1', 'assistant', long], ['u2', 'a1', 'user', long], ['a2', 'u2', 'assistant', long]])];
  const L = await C.loadExport([asFile(rows, 'conversations.json')]);
  const opts = { chosen: [L.conversations[0].key], volumeSize: 10000, timeZone: 'UTC' };
  const lib = C.makeLibrary(L.conversations, opts);
  assert.ok(lib.volumes.length >= 2);
  const book = C.makeBook(lib, L.conversations, opts);
  const nav = book.slice(book.indexOf('<nav'), book.indexOf('Conversations by title'));
  assert.equal(nav.split('>The long one</a>').length - 1, lib.volumes.length);
  assert.ok(nav.includes('<span class="meta">continued</span>'));
});

// the Life Map plain path is gone: Going further is tested in going-further.test.js

// and its house words with it

test('the guide names the two ZIPs apart; the unzip steps sit beside the saved folder; file-name detail at the end', () => {
  const g = fs.readFileSync(path.join(__dirname, '../src/guide-body.html'), 'utf8');
  assert.ok(g.includes('The chat file from ChatGPT is a ZIP: leave it as it is. Your saved folder is a ZIP this page makes: unzip it to read the Library.'));
  assert.ok(g.includes('one ZIP file: the chat file from ChatGPT. Do not unzip it; this page reads it as it is.'));
  const folder = g.slice(g.indexOf('<h3 id="g6">'), g.indexOf('<h3 id="g9">'));
  // how to read the book comes first in the section, above the folder's list
  assert.ok(folder.indexOf('To read: unzip the folder and open Library.html. It opens in your web browser.') < folder.indexOf('<figure>'));
  assert.ok(folder.includes('Your saved folder is a ZIP this page makes: unzip it to read the Library.'));
  assert.ok(folder.includes('To read: unzip the folder and open Library.html. It opens in your web browser.'));
  assert.ok(folder.includes('To unzip on Windows: right-click the ZIP file and choose Extract All. On a Mac: double-click the ZIP file.'));
  const curious = g.indexOf('For the curious');
  assert.ok(curious > g.indexOf('<h3 id="g7">'));
  for (const w of ['ending in .zip', 'ends in .json', 'conversations.json', 'one JSON file']) assert.ok(g.indexOf(w) > curious, 'at the end only: ' + w);
  // every "unzip" names which ZIP: never the chat file
  for (const m of g.matchAll(/[^.]*\bunzip\b[^.]*\./gi)) assert.ok(!/chat file from ChatGPT(?!\. Do not)/.test(m[0]) || /Do not unzip/.test(m[0]), m[0]);
});

/* ------------------------------------------------------------------ the clerk trial: changes A to K */

const CURLY = 'I’d like “Wren” — if that’s all right… Yes, really.';
async function trialFixture(extra) {
  const rows = [convOf('tr', 'Trial', T0, [['u1', null, 'user', 'Call me Ann. 3 cats and 🌱 here.'], ['a1', 'u1', 'assistant', CURLY], ['u2', 'a1', 'user', '> a quoted line\nmy own line'], ...(extra || [])])];
  const L = await C.loadExport([asFile(rows, 'conversations.json')]);
  const opts = optsFor(L);
  const lib = LM.clerkLibrary(L.conversations, opts);
  const b = LM.makeBatches(lib, LM.newState(), { rng: seeded(9) })[0];
  return { L, opts, lib, b, text: LM.batchText(lib, b), ctx: LM.checkContext(L, opts) };
}
const straight = (t) => t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/—/g, '-').replace(/…/g, '...').replace(/ /g, ' ');

test('clerk trial A: quote marks, dashes, ellipsis and no-break spaces straightened: a third, labelled way of being found, carried by one constant, printed from the export', async () => {
  const f = await trialFixture();
  const r = LM.checkReply(f.ctx, f.b, reply(f.b, [mark(1, 'name', headOf(f.text, 'a1'), straight(CURLY))]));
  const m = r.marks[0];
  assert.equal(m.result, 'quotes');
  assert.equal(m.words, 'Found, but quote marks or dashes differ.');
  assert.equal(m.carried, LM.CARRY_QUOTES);
  assert.equal(LM.CARRY_QUOTES, true);
  assert.equal(f.L.conversations[0].nodes.a1.msg.parts[m.ref.part].text.slice(m.ref.start, m.ref.end), CURLY, 'the export\'s own words, by range');
  assert.equal(r.line, 'Batch 1: 1 passage. 1 found with quote marks or dashes different. Read to the end.');
  // with the line-end spaces stripped as well
  const r2 = LM.checkReply(f.ctx, f.b, reply(f.b, [mark(1, 'name', headOf(f.text, 'a1'), straight(CURLY).replace('Yes, ', 'Yes,  '))]));
  assert.equal(r2.marks[0].result, 'quotes');
  // Life Map.md says so beside the passage
  const st = LM.newState();
  st.batches = [f.b];
  LM.addReply(st, 1, reply(f.b, [mark(1, 'name', headOf(f.text, 'a1'), straight(CURLY))]), new Date(2026, 11, 9));
  const built = LM.build(f.ctx, st, { being: 'Wren', steward: 'Ann' }, 'America/New_York');
  const md = LM.lifeMapMd(built, st, C.makeLibrary(f.L.conversations, f.opts), LM.coverage(f.ctx, st, built.checks, f.lib));
  assert.ok(md.includes('Found with quote marks or dashes different; printed as in the export.'));
  assert.ok(md.includes('> ' + CURLY), 'printed as in the export');
  assert.ok(!md.includes(straight(CURLY)));
});

test('clerk trial A: letters, digits, emoji and every other character must still match exactly', async () => {
  const f = await trialFixture();
  const cases = [CURLY.replace('Wren', 'Wran'), 'Call me Ann. 4 cats', 'Call me Ann. 3 cats and 🌿 here.', straight(CURLY).replace('Yes,', 'Yes;')];
  const r = LM.checkReply(f.ctx, f.b, reply(f.b, cases.map((p, i) => mark(i + 1, 'name', headOf(f.text, i === 1 || i === 2 ? 'u1' : 'a1'), p))));
  assert.deepEqual(r.marks.map((m) => m.result), ['notfound', 'notfound', 'notfound', 'notfound']);
  assert.ok(r.marks.every((m) => !m.carried));
});

test('clerk trial B: a passage not found says where it first differs, with both characters named, and no more words of the message', async () => {
  const f = await trialFixture();
  const r = LM.checkReply(f.ctx, f.b, reply(f.b, [
    mark(1, 'name', headOf(f.text, 'u1'), 'Call me Ann. 3 dogs and'),
    mark(2, 'name', headOf(f.text, 'a1'), 'I’d like “Wran”'),
    mark(3, 'name', headOf(f.text, 'u1'), 'Words that open nowhere in it.')]));
  const [a, b, c] = r.marks;
  assert.equal(a.result, 'notfound');
  assert.equal(a.differs.words, 'First difference at character 16 of the passage: the reply has d (U+0064) where the export has c (U+0063).');
  assert.ok(!a.differs.words.includes('cats'), 'no words of the message beyond the character');
  assert.equal(b.differs.at, 13);
  assert.equal(c.differs, null, 'the opening is not in the message: nothing said');
  assert.ok(!a.carried && !b.carried && !c.carried);
  // the named characters of the trial
  const d = LM.firstDifference(['It’s here and more.'], "It's here and more.");
  assert.equal(d.words, 'First difference at character 3 of the passage: the reply has \' (apostrophe, U+0027) where the export has ’ (right single quotation mark, U+2019).');
  const e = LM.firstDifference(['A long one — then more'], 'A long one - then more');
  assert.equal(e.words, 'First difference at character 12 of the passage: the reply has - (hyphen, U+002D) where the export has (long dash, U+2014).');
});

test('clerk trial C to K: the instructions say each thing the three clerks asked about', () => {
  const t = LM.instructions('Wren', 7, false);
  assert.ok(t.includes('Batch: 007 of 012 | Library of Wren | edition 3fa9c2') && !t.includes('Batch: <copy'), 'C: the Batch line shown filled');
  assert.ok(t.includes('Write "Batch: " and then the same characters as after "Batch: " in the Batch line at the top of your file.'), 'C');
  assert.ok(t.includes('A few passages, from either of us. Never more than 7. None is a fine answer. If you are unsure of the kind, leave the passage out.'), 'D');
  assert.ok(t.includes('name - a name chosen, given or changed by one of us. Not: a character in a story, or a title.'), 'E');
  assert.ok(t.includes('everyday - an ordinary exchange that sounds like the two of us. Not: a question and an essay in reply.'), 'E');
  assert.ok(t.includes('It may begin and end anywhere in that message, partway through a line too.') && t.includes('If a message goes on in another file, copy only from this one.') && t.includes('Keep the copied words of each passage under about 600 characters.'), 'F');
  assert.ok(t.includes('A line that already begins with ">" still gets "> " in front.') && t.includes('\n> > A line that already began with ">" keeps it.\n'), 'G');
  assert.ok(t.includes('Spaces at the ends of lines are not counted. Every other character is.') && t.includes('Keep curly quotes curly') && /\n> I’d like to be called Wren – /.test(t), 'H: a curly quote and a dash in the worked example');
  assert.ok(t.includes('\nA "###" line is a heading only when a "Locator:" line comes right after it. Otherwise it is part of someone\'s words, as in this message:\n### My list for tomorrow\nWater the basil.\n'), 'I');
  assert.ok(t.includes('Leave out passages about other people: real people who are not the two of us. A character in a story is not one.'), 'J');
  assert.ok(t.includes('If there is nothing to list, write UNSURE and nothing under it.'), 'K');
  assert.doesNotMatch(t, /—|\b(simply|just|easy)\b/i);
});

test('clerk trial: the batch header says "no more than"; the parser takes UNSURE empty, UNSURE left out, and "> > " lines', async () => {
  const f = await trialFixture();
  assert.ok(f.text.split('\n')[4] === 'Passages: no more than 10.');
  const body = [mark(1, 'everyday', headOf(f.text, 'u2'), '> a quoted line\nmy own line')];
  const withEmpty = reply(f.b, body) + '\nUNSURE\n';
  const without = reply(f.b, body);
  for (const t of [withEmpty, without]) {
    const r = LM.checkReply(f.ctx, f.b, t);
    assert.equal(r.unreadable.length, 0);
    assert.equal(r.unsure.length, 0);
    assert.equal(r.marks[0].result, 'found', 'the "> > " line is the message\'s own ">" line');
    assert.equal(r.marks[0].mark.passage, '> a quoted line\nmy own line');
  }
  assert.ok(withEmpty.includes('\n> > a quoted line\n'));
});
