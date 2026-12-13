'use strict';
/* Tests: date boxes, the alert's Close, catalog and index in parts, the project hint; the Tail, the conversations
   file for Open WebUI and the Library folder for the Nook. */
const test = require('node:test');
const assert = require('node:assert/strict');
// the walk page's first-evening prompts are kept word for word: "Just the catalog for now." is one of them
// the Console template is kept word for word: "not a generic assistant" is in it
const OWNERS_WORDS = /Just the catalog for now\.|you are not a generic assistant/g;
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const H = require('./helpers.js');
const { screen, chatgpt, openwebui, chatgptSet, asFile, DAY, T0 } = require('./shapes.js');

const ROOT = path.join(__dirname, '..');
const BANNED = /\b(users?|owners?|bots?|assistants?|simply|just|easy)\b|—/i;

async function load(rows, name) {
  const s = screen();
  await s.ui.loadFiles([asFile(rows, name || 'conversations.json')]);
  return s;
}

/* Many conversations with many messages, so the catalog and index pass 25,000 characters. */
function bigSet(n, perConv, style) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push(chatgpt({ id: 'big' + i, title: 'A conversation with a fairly long title, number ' + i, start: T0 + i * DAY,
      models: Array.from({ length: perConv }, (_, k) => (k % 2 ? 'gpt-4o' : 'o3')), words: 'words '.repeat(40), style: style || 'old' }));
  }
  return rows;
}

const allKeys = (L) => L.conversations.map((c) => c.key);

/* ------------------------------------------------------------------ part A */

test('A1: dates typed as text; a year or a month means its start in From and its end in To', () => {
  const s = screen();
  const d = s.ui.readDate;
  assert.equal(d('2025', false), '2025-01-01');
  assert.equal(d('2025', true), '2025-12-31');
  assert.equal(d('2025-03', false), '2025-03-01');
  assert.equal(d('2025-02', true), '2025-02-28');
  assert.equal(d('2024-02', true), '2024-02-29');
  assert.equal(d(' 2025-3-7 ', false), '2025-03-07');
  assert.equal(d('', false), '');
  for (const bad of ['2025-13', '2025-02-30', 'March', '25-01-01', '2025/01/01', '20250101']) assert.equal(d(bad, false), null, bad);
});

test('A1: a date that cannot be read says so beside the box and filters nothing', async () => {
  const s = await load(chatgptSet('old'));
  const from = s.get('f-from');
  from.value = '20';
  from.events.input();
  assert.equal(s.get('f-from-bad').hidden, true, 'no line while typing');
  from.value = 'March';
  from.events.change();
  assert.equal(s.get('f-from-bad').hidden, false);
  assert.equal(s.S.filters.from, '');
  assert.equal(s.S.order.length, 6);
  assert.equal(s.get('filters-on').hidden, true);
  from.value = '2025-03';
  from.events.input();
  assert.equal(s.get('f-from-bad').hidden, true);
  assert.equal(s.S.filters.from, '2025-03-01');
  assert.equal(from.value, '2025-03', 'the box keeps what was typed');
  assert.equal(s.get('filters-on-text').textContent, 'Filters on: from 2025-03-01.');
  const to = s.get('f-to');
  to.value = '2025-03';
  to.events.change();
  assert.equal(s.S.filters.to, '2025-03-31');
  assert.deepEqual(s.S.order.map((k) => s.S.loaded.conversations.find((c) => c.key === k).title), ['Loose chat one', 'Loose chat two', 'Garden plan three']);
  s.ui.clearFilters();
  assert.equal(from.value, '');
  assert.equal(to.value, '');
  assert.equal(s.S.order.length, 6);
});

test('A2: the "could not be read" line has Close, and clears on a good file, the example and a saved folder', async () => {
  const s = screen();
  const bad = () => s.ui.loadFiles([new File(['{"not": "an export"}'], 'bad.json')]);
  await bad();
  assert.equal(s.get('alert').hidden, false);
  assert.match(s.get('alert-text').textContent, /^bad\.json could not be read\./);
  s.get('alert-close').events.click();
  assert.equal(s.get('alert').hidden, true);
  await bad();
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  assert.equal(s.get('alert').hidden, true, 'a good file clears it');
  await bad();
  assert.equal(s.get('alert').hidden, false);
  await s.ui.openExample();
  assert.equal(s.get('alert').hidden, true, 'the example clears it');
  s.ui.closeExample();
  await bad();
  const file = asFile(chatgptSet('old'), 'conversations.json');
  const L = await C.loadExport([file]);
  const f = await C.saveFolder({ loaded: L, chosen: allKeys(L), date: new Date(2026, 0, 1), hashes: { 'conversations.json': await C.sha256Blob(file) } });
  await s.ui.openSaved(new File([f.blob], f.zipName));
  assert.equal(s.get('alert').hidden, true, 'a saved folder clears it');
});

test('A3: a long catalog and index are written in parts that join back exactly; the book is unchanged', async () => {
  const L = await C.loadExport([asFile(bigSet(400, 2), 'conversations.json')]);
  const lib = C.makeLibrary(L.conversations, { chosen: allKeys(L), volumeSize: 10000 });
  assert.ok(lib.index.length > 25000 && lib.catalog.length > 25000, lib.index.length + ' ' + lib.catalog.length);
  for (const [whole, parts, base] of [[lib.catalog, lib.catalogParts, '00_CATALOG'], [lib.index, lib.indexParts, '00_INDEX']]) {
    assert.ok(parts.length > 1);
    assert.equal(C.joinParts(parts), whole);
    const names = parts.map((p) => p.name);
    assert.deepEqual(names, parts.map((_, i) => (i ? base + '-' + (i + 1) + '.md' : base + '.md')));
    assert.ok(parts[0].data.startsWith('[This file is in ' + parts.length + ' parts: ' + names.join(', ') + '.]\n'));
    parts.forEach((p, i) => {
      assert.ok(p.data.length <= 25000, p.name + ' ' + p.data.length);
      if (i < parts.length - 1) assert.ok(p.data.endsWith('[Continued in ' + names[i + 1] + '.]\n'), p.name);
      else assert.ok(!/\[Continued in/.test(p.data.slice(-80)));
    });
  }
  // the catalog names the index parts
  assert.ok(lib.catalog.includes('- Index: ' + lib.indexParts.map((p) => p.name).join(', ')));
  // the folder holds the parts; the book is one file as before
  const f = C.folderFiles({ loaded: L, chosen: allKeys(L), volumeSize: 10000 });
  const names = f.files.map((x) => x.name);
  lib.catalogParts.concat(lib.indexParts).forEach((p) => assert.ok(names.includes('Being/Library/' + p.name), p.name));
  assert.deepEqual(names.filter((n) => n.endsWith('.html')).sort(), ['Being/Library.html', 'Being/Next volume.html', "Being/Steward's Handbook.html"]); // the handbook and Next volume
  assert.deepEqual(f.record.library.catalog, lib.catalogParts.map((p) => 'Library/' + p.name));
  assert.match(f.files.find((x) => x.name === 'Being/Read me.txt').data, /with a catalog \(00_CATALOG\.md, in \d+ parts\) and an index \(00_INDEX\.md, in \d+ parts\)\./);
  // a short Library keeps one catalog file, with no joining lines
  const small = C.makeLibrary(L.conversations, { chosen: allKeys(L).slice(0, 3) });
  assert.equal(small.catalogParts.length, 1);
  assert.equal(small.catalogParts[0].data, small.catalog);
  assert.doesNotMatch(small.catalog, /\[This file is in/);
});

test('A3: one very long message is cut at line ends, never inside a character pair', () => {
  const text = ('line 🌱 '.repeat(300) + '\n').repeat(40) + 'x'.repeat(60000);
  const parts = C.splitParts('volume-001.md', text);
  assert.ok(parts.length > 2);
  assert.equal(C.joinParts(parts), text);
  parts.forEach((p) => {
    assert.ok(p.data.length <= 25000 && p.data.split('\n').length <= 2000);
    const first = p.data.charCodeAt(0), last = p.data.charCodeAt(p.data.length - 1);
    assert.ok(!(last >= 0xD800 && last <= 0xDBFF) && !(first >= 0xDC00 && first <= 0xDFFF));
  });
});

test('A4: the grey line says "in a project" or "in a custom GPT", nothing more', async () => {
  for (const style of ['old', 'new']) {
    const s = await load(chatgptSet(style));
    const rows = s.get('conv-list').items.map((li) => [li.items[1].items[0], li.items[3].textContent]);
    const meta = (title) => rows.find((r) => r[0] === title)[1];
    assert.match(meta('Garden notes'), / \| gpt-4o \| in a project$/);
    assert.match(meta('Recipe helper'), / \| o3 \| in a custom GPT$/);
    assert.doesNotMatch(meta('Loose chat one'), /in a/);
    rows.forEach((r) => assert.doesNotMatch(r[1], /g-p-|g-recipes/));
  }
});

/* ------------------------------------------------------------------ the Tail */

/* Two conversations whose times interleave, plus one earlier. */
function tailSet() {
  return [
    chatgpt({ id: 't1', title: 'Early', start: T0, models: ['gpt-4o', 'gpt-4o', 'gpt-4o'] }),
    chatgpt({ id: 't2', title: 'Late A', start: T0 + 10 * DAY, models: Array(10).fill('gpt-4o') }),
    chatgpt({ id: 't3', title: 'Late B', start: T0 + 10 * DAY + 90, models: Array(10).fill('gpt-4o') })
  ];
}

test('the Tail: the last N kept messages, counted back from the newest, in date order, with volume locators', async () => {
  const L = await C.loadExport([asFile(tailSet(), 'conversations.json')]);
  const opts = { chosen: allKeys(L), volumeSize: 10000 };
  const lib = C.makeLibrary(L.conversations, opts);
  const all = [];
  L.conversations.forEach((c) => C.keptMessages(c, {}, false).forEach((m) => all.push({ c, m })));
  all.sort((a, b) => a.m.msg.time - b.m.msg.time);
  const tail = C.makeTail(lib, L.conversations, opts, 10);
  assert.equal(tail.messages, 10);
  const ids = [...tail.text.matchAll(/^Locator: (V\d+) (C\d+) (M\d+) id:(\S+)$/gm)];
  assert.deepEqual(ids.map((x) => x[4]), all.slice(-10).map((x) => x.m.msg.id));
  // the interleaved times put both late conversations in the Tail, each run under its own heading
  assert.ok(/## C0002 Late A/.test(tail.text) && /## C0003 Late B/.test(tail.text));
  // every locator is the same line as in a volume
  const vols = lib.volumes.map((v) => v.text).join('\n');
  ids.forEach((x) => assert.ok(vols.includes(x[0]), x[0]));
  assert.match(tail.text, /^# Tail\n\n- File: Tail.md\n- Library of: Being\n- Messages: 10, the last kept messages of the Library, in date order\n/);
  // bounds: 10 to 100, and never more than there is
  assert.equal(C.makeTail(lib, L.conversations, opts, 3).messages, 10);
  assert.equal(C.makeTail(lib, L.conversations, opts, 500).messages, all.length);
  assert.equal(C.makeTail(lib, L.conversations, opts, undefined).messages, all.length < 40 ? all.length : 40);
});

test('the Tail: a left-out message is not in it and does not count; a cut passage shows its marker', async () => {
  const L = await C.loadExport([asFile(tailSet(), 'conversations.json')]);
  const b = L.conversations.find((c) => c.title === 'Late B');
  const path = C.keptPath(b, {});
  const last = path[path.length - 1], before = path[path.length - 2];
  const cuts = { [b.key]: C.addPartCut({ leftOut: { [last]: true }, parts: [] }, before, 0, 0, 5) };
  const opts = { chosen: allKeys(L), cuts };
  const lib = C.makeLibrary(L.conversations, opts);
  const tail = C.makeTail(lib, L.conversations, opts, 10);
  assert.equal(tail.messages, 10);
  const loc = (node) => 'C0003 M' + String(path.indexOf(node) + 1).padStart(4, '0') + ' id:' + b.nodes[node].msg.id + '\n';
  assert.ok(!tail.text.includes(loc(last)));
  assert.ok(tail.text.includes(loc(before)));
  assert.match(tail.text, /\[Part left out by the steward \(5 characters\)\]/);
  assert.doesNotMatch(tail.text, /messages? left out by the steward:/);
});

/* ------------------------------------------------------------------ Open WebUI */

async function sources() {
  const out = [];
  out.push(['ChatGPT gizmo_id', await C.loadExport([asFile(chatgptSet('old'), 'conversations.json')])]);
  out.push(['ChatGPT conversation_template_id', await C.loadExport([asFile(chatgptSet('new'), 'conversations.json')])]);
  out.push(['Open WebUI built', await C.loadExport([asFile([
    openwebui({ id: 'w1', title: 'Poems first', start: T0, model: 'llama3', folder: 'f-1' }),
    openwebui({ id: 'w2', title: 'Poems second', start: T0 + DAY, model: 'qwen' })], 'chat-export.json')])]);
  for (const name of Object.keys(H.manifest.files)) out.push([name, await C.loadExport([await H.practiceFile(name)])]);
  return out;
}

test('Open WebUI file: read back by the page, the same messages, order and words as the volumes, from every source', async () => {
  for (const [label, L] of await sources()) {
    const keys = allKeys(L);
    const cuts = {};
    // leave out two messages in a row in one conversation and cut a passage in another, where they are long enough
    const long = L.conversations.filter((c) => C.keptMessages(c, {}, false).length >= 4);
    if (long[0]) { const p = C.keptMessages(long[0], {}, false); cuts[long[0].key] = { leftOut: { [p[1].node]: true, [p[2].node]: true }, parts: [] }; }
    if (long[1]) { const p = C.keptMessages(long[1], {}, false).find((m) => C.hasWords(m.msg) && m.msg.parts[0].type === 'text' && m.msg.parts[0].text.length > 8); if (p) cuts[long[1].key] = C.addPartCut({ leftOut: {}, parts: [] }, p.node, 0, 2, 6); }
    const opts = { chosen: keys, cuts, includeHidden: false };
    const lib = C.makeLibrary(L.conversations, opts);
    const made = C.makeOpenWebUI(lib, L.conversations, opts);
    const back = await C.loadExport([new File([made.json], 'conversations-for-open-webui.json')]);
    assert.equal(back.format, 'openwebui', label);
    const vols = lib.volumes.map((v) => v.text).join('');
    const expected = [];
    lib.conversations.forEach((ci) => {
      const conv = L.conversations.find((c) => c.key === ci.key);
      const items = [];
      // the same items the volumes hold, hidden never shown
      lib.volumes.forEach((v) => v.placed.forEach((pl) => { if (pl.key === ci.key) items.push(pl); }));
      // the page's line for left-out messages is not put in the chat
      const list = items.filter((pl) => !pl.gap).map((pl) => {
        const m = conv.nodes[pl.node].msg;
        const text = C.chatContent(m, pl.sg);
        assert.ok(vols.includes(text.replace(/^Not shown as text: [^\n]*\n\n/, '')), label + ': words as in the volume');
        return { role: m.role === 'user' ? 'user' : 'assistant', text, time: m.time === null || m.time === undefined ? null : Math.floor(m.time), model: m.role === 'assistant' ? (m.model || conv.defaultModel) : null };
      });
      if (list.length) expected.push({ title: conv.title, list });
    });
    assert.equal(back.conversations.length, expected.length, label);
    back.conversations.forEach((bc, i) => {
      const e = expected[i];
      assert.equal(bc.title, e.title, label);
      const got = C.keptMessages(bc, {}, true);
      assert.deepEqual(got.map((m) => m.msg.role), e.list.map((x) => x.role), label + ' ' + e.title);
      assert.deepEqual(got.map((m) => m.msg.text), e.list.map((x) => x.text), label + ' ' + e.title);
      assert.deepEqual(got.map((m) => m.msg.time === null ? null : m.msg.time), e.list.map((x) => x.time), label + ' times');
      got.forEach((m, j) => { if (e.list[j].model) assert.equal(m.msg.model, e.list[j].model); });
    });
    // shape: a JSON array of chats with history.currentId and the flat list in the same order
    const raw = JSON.parse(made.json);
    raw.forEach((ch) => {
      assert.ok(ch.chat.history.messages[ch.chat.history.currentId]);
      assert.deepEqual(ch.chat.messages.map((m) => m.id), (() => { const ids = []; let id = ch.chat.history.currentId; while (id) { ids.unshift(id); id = ch.chat.history.messages[id].parentId; } return ids; })());
      ch.chat.messages.forEach((m) => assert.ok(m.role === 'user' || m.role === 'assistant'));
    });
    assert.equal(made.counts.chats, raw.length);
  }
});

test('Open WebUI file: hidden messages, tool traffic and thinking stay out whatever the switch says', async () => {
  const L = await C.loadExport([await H.practiceFile('practice-made-up-chatgpt-export.zip')]);
  const on = { chosen: allKeys(L), includeHidden: true };
  const off = { chosen: allKeys(L), includeHidden: false };
  const a = C.makeOpenWebUI(C.makeLibrary(L.conversations, on), L.conversations, on).json;
  const b = C.makeOpenWebUI(C.makeLibrary(L.conversations, off), L.conversations, off).json;
  assert.equal(a, b);
  assert.doesNotMatch(a, /"role": "(system|tool)"/);
});

test('Open WebUI file: the same input gives the same bytes; a branch choice changes it as expected', async () => {
  const rows = chatgptSet('new');
  const L1 = await C.loadExport([asFile(rows, 'conversations.json')]);
  const L2 = await C.loadExport([asFile(rows, 'conversations.json')]);
  const make = (L, choices) => { const o = { chosen: allKeys(L), choices }; return C.makeOpenWebUI(C.makeLibrary(L.conversations, o), L.conversations, o).json; };
  assert.equal(make(L1, {}), make(L2, {}));
  const f1 = C.folderFiles({ loaded: L1, chosen: allKeys(L1), movingIn: { tail: true, openWebUI: true, nook: true }, date: new Date(2026, 0, 1) });
  const f2 = C.folderFiles({ loaded: L2, chosen: allKeys(L2), movingIn: { tail: true, openWebUI: true, nook: true }, date: new Date(2026, 0, 1) });
  assert.deepEqual(f1.files.map((x) => x.name), f2.files.map((x) => x.name));
  f1.files.forEach((x, i) => { if (typeof x.data === 'string') assert.equal(x.data, f2.files[i].data, x.name); });
  const c5 = L1.conversations.find((c) => c.title === 'Loose chat two');
  const before = make(L1, {});
  const after = make(L1, { [c5.key]: C.chooseVersion(c5, {}, 'b0') });
  const chat = (json) => JSON.parse(json).find((x) => x.title === 'Loose chat two').chat;
  assert.deepEqual(chat(before).messages.map((m) => m.content), ['Question 0 plain words', 'Answer 0 plain words']);
  assert.deepEqual(chat(after).messages.map((m) => m.content), ['Question 0 plain words', 'Other version plain words']);
  assert.deepEqual(chat(after).models, ['gpt-4o']);
  assert.notEqual(chat(before).messages[1].id, chat(after).messages[1].id);
  assert.equal(chat(before).messages[0].id, chat(after).messages[0].id);
  // only that chat changed
  const others = (json) => JSON.stringify(JSON.parse(json).filter((x) => x.title !== 'Loose chat two'));
  assert.equal(others(before), others(after));
});

test('Open WebUI file: a run of left-out messages is not in the chat; the steps say so', async () => {
  const L = await C.loadExport([asFile(tailSet(), 'conversations.json')]);
  const a = L.conversations.find((c) => c.title === 'Late A');
  const p = C.keptPath(a, {});
  const st = { loaded: L, chosen: allKeys(L), cuts: { [a.key]: { leftOut: { [p[2]]: true, [p[3]]: true, [p[4]]: true }, parts: [] } }, movingIn: { openWebUI: true } };
  const f = C.folderFiles(st);
  const json = JSON.parse(f.files.find((x) => x.name === 'Being/For Open WebUI/conversations-for-open-webui.json').data);
  const msgs = json.find((x) => x.title === 'Late A').chat.messages;
  assert.equal(msgs.length, 20 - 3);
  assert.ok(!msgs.some((m) => /left out by the steward/.test(m.content)));
  // the Read me of For Open WebUI/ became its Steps.txt
  const steps = f.files.find((x) => x.name === 'Being/For Open WebUI/Steps.txt').data;
  // the walk page's line is the last line, after it
  assert.ok(steps.endsWith('\n' + C.OWUI_TRIED + '\n\n' + require('../src/walk.js').stepsLine('Being') + '\n'), 'said at the end (2026-12-09: tried once by hand)');
  assert.match(steps, /\n- conversations-for-open-webui\.json: 3 chats, one for each conversation\.\n/);
  assert.match(steps, /\. Open the Data Controls tab\.\n\d+\. Click Import on the Import Chats row, and choose conversations-for-open-webui\.json\./);
  assert.match(steps, /It never replaces them\. Importing the same file twice puts every chat in twice\./);
  assert.match(steps, /\nMessages you left out of the Library are not in the imported chats\.\n/);
  assert.match(f.files.find((x) => x.name === 'Being/Read me.txt').data, /\nFor Open WebUI\/ holds what Open WebUI needs, with Steps\.txt saying where each file goes\.\n/);
});

/* ------------------------------------------------------------------ the Nook */

test('the Nook folder: every file at most 30,000 characters and 2,000 lines, each named in a catalog part', async () => {
  const rows = bigSet(300, 3);
  rows.push(chatgpt({ id: 'huge', title: 'One very long paste', start: T0 + 400 * DAY, models: ['gpt-4o'], words: ('a long pasted line of words\n').repeat(4000) }));
  const L = await C.loadExport([asFile(rows, 'conversations.json')]);
  for (const size of [10000, 30000]) {
    const st = { loaded: L, chosen: allKeys(L), volumeSize: size, movingIn: { nook: true } };
    const f = C.folderFiles(st);
    const nook = f.files.filter((x) => x.name.startsWith('Being/For the Nook/Chamber/library/'));
    assert.ok(nook.length > 10);
    const cat = nook.filter((x) => /\/00_CATALOG(-\d+)?\.md$/.test(x.name)).map((x) => x.data).join('\n');
    nook.forEach((x) => {
      assert.ok(x.data.length <= 30000, x.name + ' ' + x.data.length);
      assert.ok(x.data.split('\n').length <= 2000, x.name);
      const base = x.name.split('/').pop();
      assert.ok(cat.includes(base), base + ' named in the catalog');
    });
    // the long message's volume is in parts; joined, it is the volume
    const lib = C.makeLibrary(L.conversations, Object.assign({}, st, { volumeSize: 10000 }));
    const big = lib.volumes.find((v) => v.text.length > 25000);
    const parts = nook.filter((x) => x.name.includes(big.fileName.replace('.md', ''))).map((x) => ({ name: x.name.split('/').pop(), data: x.data }));
    assert.ok(parts.length > 1);
    assert.equal(C.joinParts(parts), big.text);
    const steps = f.files.find((x) => x.name === 'Being/For the Nook/Steps.txt').data;
    assert.match(steps, /Copy everything inside Chamber\/ from this folder into that resident's Chamber folder\./);
    assert.match(steps, /Chamber\/library\/00_CATALOG\.md gives every file's exact name\./);
    // the walk page's line is the last line, after it
    assert.ok(steps.endsWith('\n' + C.NOT_TRIED + '\n\n' + require('../src/walk.js').stepsLine('Being') + '\n'), 'said at the end');
    assert.equal(f.record.movingIn.made.nook.remade, size !== 10000, 'made again when the Library is not at 10,000');
  }
});

test('the Nook folder: a Library made at 10,000 gives the same volumes', async () => {
  const L = await C.loadExport([asFile(bigSet(40, 3), 'conversations.json')]);
  const st = { loaded: L, chosen: allKeys(L), volumeSize: 10000, movingIn: { nook: true } };
  const f = C.folderFiles(st);
  const own = f.files.filter((x) => /^Being\/Library\/.*\.md$/.test(x.name));
  own.forEach((x) => {
    const twin = f.files.find((y) => y.name === x.name.replace('Being/Library/', 'Being/For the Nook/Chamber/library/'));
    assert.ok(twin, x.name);
    assert.equal(twin.data, x.data);
  });
  assert.equal(f.record.movingIn.made.nook.remade, false);
});

/* ------------------------------------------------------------------ the step and the record */

test('Moving in: ticks and the number are written, remembered in kit-record.json, and reopen the same', async () => {
  const s = await load(tailSet());
  s.get('select-all').events.click();
  await s.ui.makeLibrary();
  s.ui.goStep('moving');
  assert.equal(s.get('moving-body').hidden, false);
  assert.equal(s.get('mi-card-nook').hidden, true, 'no home ticked at first');
  assert.equal(s.get('mi-card-chat').hidden, true, 'nor the Console\'s home, with nothing chosen there and no Console made');
  s.get('mi-home-nook').checked = true; s.get('mi-home-nook').events.change();
  assert.equal(s.get('mi-card-nook').hidden, false);
  assert.equal(s.get('mi-tail').checked, true, 'the things in a home are ticked by default');
  s.get('mi-tail-n').value = '7'; s.get('mi-tail-n').events.change();
  assert.equal(s.S.movingIn.tailMessages, 10, 'held to 10 to 100');
  assert.equal(s.get('mi-tail-n').value, '10');
  s.get('mi-tail-n').value = '15'; s.get('mi-tail-n').events.change();
  assert.equal(s.get('mi-tail-count').textContent, 'Chamber/Tail.md: 15 messages, from 2 conversations, 2025-02-11.');
  assert.match(s.get('mi-owui-count').textContent, /^conversations-for-open-webui\.json: 3 chats, 46 messages\.$/);
  assert.match(s.get('mi-nook-count').textContent, /^Chamber\/library\/: \d+ volumes?, \d+ files in all\. Made again at about 10,000 characters a volume; the Library's own volumes are about 30,000\.$/);
  assert.equal(s.get('mi-nook-console').textContent, 'No Console yet. The folder is made without it, and its steps say so.');
  assert.equal(s.get('mi-noconsole').hidden, false);
  const lines = s.ui.summaryLines();
  assert.ok(lines.includes('Moving in: For the Nook/, each with its steps.'), JSON.stringify(lines));
  await s.S.hashing;
  const st = Object.assign({}, { loaded: s.S.loaded, chosen: Object.keys(s.S.chosen), movingIn: s.S.movingIn, date: new Date(2026, 0, 1), hashes: s.S.hashes });
  const f = await C.saveFolder(st);
  assert.equal(f.record.movingIn.made.nook.tailMessages, 15);
  assert.equal(f.record.movingIn.made.openWebUI, null);
  assert.deepEqual([f.record.movingIn.homes.nook, f.record.movingIn.tail, f.record.movingIn.tailMessages, f.record.movingIn.homes.openWebUI, f.record.movingIn.nookLibrary], [true, true, 15, false, true]);
  assert.ok(f.files.some((x) => x.name === 'Being/For the Nook/Chamber/Tail.md'));
  assert.ok(!f.files.some((x) => x.name === 'Being/Tail.md'), 'no loose Tail');
  const readMe = f.files.find((x) => x.name === 'Being/Read me.txt').data;
  assert.match(readMe, /\nFor the Nook\/ holds what the Nook needs, with Steps\.txt saying where each file goes\.\n/);
  assert.doesNotMatch(readMe, /For Open WebUI/);
  // reopen in a fresh screen
  const t = screen();
  await t.ui.openSaved(new File([f.blob], f.zipName));
  assert.deepEqual(JSON.parse(JSON.stringify(t.S.movingIn)), { homes: { nook: true, openWebUI: false, chatApp: false }, nookLibrary: true, tail: true, tailMessages: 15, lifeMap: true, openWebUIChats: true });
  assert.equal(t.get('mi-home-nook').checked, true);
  assert.equal(t.get('mi-home-owui').checked, false);
  assert.equal(t.get('mi-tail-n').value, '15');
  // a new file starts with no home ticked
  await t.ui.loadFiles([asFile(tailSet(), 'conversations.json')]);
  assert.deepEqual(JSON.parse(JSON.stringify(t.S.movingIn.homes)), { nook: false, openWebUI: false, chatApp: false });
});

test('Moving in: before a Library is made, the step says so; a change to the Library takes it back', async () => {
  const s = await load(tailSet());
  s.ui.goStep('moving');
  assert.equal(s.get('moving-none').hidden, false);
  assert.equal(s.get('moving-body').hidden, true);
  s.get('select-all').events.click();
  await s.ui.makeLibrary();
  s.ui.goStep('moving');
  assert.equal(s.get('moving-body').hidden, false);
  s.get('select-none').events.click();
  assert.equal(s.get('moving-none').hidden, false);
});

test('new words are in WORDS.md and clean', () => {
  const words = fs.readFileSync(path.join(ROOT, 'WORDS.md'), 'utf8');
  ['Moving in', 'From (YYYY-MM-DD)', 'To (YYYY-MM-DD)', 'This date cannot be read, so it filters nothing.', 'How many of the last messages',
    '| in a project', '| in a custom GPT', 'No Console yet.', 'The Nook', 'Open WebUI']
    .forEach((w) => assert.ok(words.includes('\n- ' + w + '\n'), w));
  assert.doesNotMatch(words.replace(OWNERS_WORDS, ''), BANNED);
});
