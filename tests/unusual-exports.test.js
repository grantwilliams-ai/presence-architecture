'use strict';
/* Tests: unusual shapes in chat files, damaged text, the hidden switch and search. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const { screen, chatgpt, asFile, T0, DAY } = require('./shapes.js');

const allKeys = (L) => L.conversations.map((c) => c.key);
const volumesOf = (lib) => lib.volumes.map((v) => v.text).join('');
const libraryOf = (L, o) => C.makeLibrary(L.conversations, Object.assign({ chosen: allKeys(L) }, o || {}));

/* One Open WebUI chat from a list of [role, content, extra] turns in a straight line. */
function owui(turns, opts) {
  opts = opts || {};
  const messages = {};
  let prev = null;
  turns.forEach((t, i) => {
    const id = 'm' + (i + 1);
    messages[id] = Object.assign({ id, parentId: prev, childrenIds: [], role: t[0], content: t[1], timestamp: T0 + i * 60 }, t[2] || {});
    if (prev) messages[prev].childrenIds.push(id);
    prev = id;
  });
  return [{ id: opts.id || 'w1', title: opts.title || 'A chat', created_at: T0, updated_at: T0 + 600,
    chat: { id: opts.id || 'w1', title: opts.title || 'A chat', models: ['m'], history: { currentId: prev, messages } } }];
}

const REASONING = '<details type="reasoning" done="true" duration="2">\n<summary>Thought for 2 seconds</summary>\n> thinking words\n</details>\n';

/* ------------------------------------------------------------------ words lost or shown */

test('words a person typed that look like a block are kept, in every role', async () => {
  const typed = 'What does this do? <details type="tool_calls">\nmy pasted example\n</details>\nAnd then some more of my question.';
  const L = await C.loadExport([asFile(owui([
    ['user', typed],
    ['assistant', 'Here is a tip: <details type="tip" done="true">kept words</details>\nAfter the tip.'],
    ['assistant', 'An unfinished one: <details type="reasoning" done="true">\nno end']
  ]), 'chat.json')]);
  const v = volumesOf(libraryOf(L));
  assert.ok(v.includes('\n' + typed + '\n\n'), 'the steward\'s words, byte for byte');
  assert.ok(v.includes('\nHere is a tip: <details type="tip" done="true">kept words</details>\nAfter the tip.\n\n'));
  assert.ok(v.includes('\nAn unfinished one: <details type="reasoning" done="true">\nno end\n\n'));
  assert.doesNotMatch(v, /block not included/);
});

test('a disclosure nested inside a reasoning block stays hidden to the block\'s own end', async () => {
  const content = '<details type="reasoning" done="true">\n<summary>Thought</summary>\n<details><summary>inner</summary>inner words</details>\nsecret reasoning after the inner block\n</details>\nThe reply.';
  const L = await C.loadExport([asFile(owui([['user', 'Q'], ['assistant', content]]), 'chat.json')]);
  const off = volumesOf(libraryOf(L));
  assert.doesNotMatch(off, /secret reasoning|inner words/);
  assert.ok(off.includes('[Reasoning block not included]\n\n[Text, characters '));
  assert.ok(off.includes(']\n\nThe reply.\n\n'));
  const on = volumesOf(libraryOf(L, { includeHidden: true }));
  assert.ok(on.includes('\n' + content + '\n\n'));
});

test('a reply in output is kept when the content holds only a folded tool block', async () => {
  const L = await C.loadExport([asFile(owui([['user', 'Q'], ['assistant', '<details type="tool_calls" done="true" results="[]">\n<summary>Tool Executed</summary>\n</details>\n',
    { output: [{ type: 'message', content: [{ type: 'output_text', text: 'The real reply.' }] }] }]]), 'chat.json')]);
  const v = volumesOf(libraryOf(L));
  assert.ok(v.includes('The real reply.'));
});

test('around an app block the label says "text", never "kept passage", when the steward cut nothing', async () => {
  const L = await C.loadExport([asFile(owui([['user', 'Q'], ['assistant', REASONING + 'The answer.']]), 'chat.json')]);
  const v = volumesOf(libraryOf(L));
  assert.doesNotMatch(v, /Kept passage/);
  assert.match(v, /\[Text, characters \d+ to \d+\]\n\nThe answer\.\n\n/);
});

test('a ChatGPT part given as an object with words keeps its words', async () => {
  const c = chatgpt({ id: 'p', title: 'Parts', start: T0, models: ['gpt-4o'] });
  c.mapping.a0.message.content = { content_type: 'multimodal_text', parts: [{ content_type: 'text', text: 'Words inside a part object.' }, { content_type: 'image_asset_pointer', asset_pointer: 'x' }] };
  const L = await C.loadExport([asFile([c], 'conversations.json')]);
  const v = volumesOf(libraryOf(L));
  assert.ok(v.includes('\nWords inside a part object.\n\n'));
  assert.ok(v.includes('picture, not shown as text'));
  assert.deepEqual(C.summarise(L).nonText, { picture: 1 });
});

test('a character UTF-8 cannot hold is reported, not silently changed', async () => {
  const c = chatgpt({ id: 's', title: 'Halves', start: T0, models: ['gpt-4o'] });
  c.mapping.a0.message.content.parts = ['A lone half: \ud83c here.'];
  const L = await C.loadExport([asFile([c], 'conversations.json')]);
  const lib = libraryOf(L);
  assert.equal(lib.loneHalves, 1);
  assert.match(lib.catalog, /Except: 1 character in the export is damaged and shows as �\./);
  const clean = libraryOf(await C.loadExport([asFile([chatgpt({ id: 't', title: 'Clean', start: T0, models: ['x'] })], 'conversations.json')]));
  assert.doesNotMatch(clean.catalog, /Except:/);
});

test('a pasted note that starts with a byte order mark keeps it when the folder is reopened', async () => {
  const f = await C.saveFolder({ loaded: null, savedByHand: { customInstructions: '﻿Starts with a mark.' }, date: new Date(2026, 0, 1) });
  const back = await C.readSavedFolder(f.blob);
  assert.equal(back.savedByHand.customInstructions, '﻿Starts with a mark.');
});

test('an empty message follows the hidden switch; the catalog says so', async () => {
  // Kept as designed: an empty message follows the hidden switch, as the catalog says.
  const c = chatgpt({ id: 'e', title: 'Empty', start: T0, models: ['gpt-4o', 'gpt-4o'] });
  c.mapping.a0.message.content.parts = [''];
  const L = await C.loadExport([asFile([c], 'conversations.json')]);
  const off = libraryOf(L);
  assert.match(off.catalog, /- Messages with no words: not included; message numbers do not shift/);
  assert.ok(!volumesOf(off).includes(' M0002 id:a0'));
  assert.ok(volumesOf(off).includes(' M0003 id:u1'), 'numbers do not shift');
  assert.ok(volumesOf(libraryOf(L, { includeHidden: true })).includes('[No words in this message]'));
});

test('a flat list where one message has no parent link keeps every message, and the index says so', async () => {
  const item = { id: 'f1', title: 'Flat', created_at: T0, chat: { id: 'f1', title: 'Flat', models: ['m'], messages: [
    { id: 'A', parentId: null, role: 'user', content: 'Message A', timestamp: T0 },
    { id: 'B', role: 'assistant', content: 'Message B', timestamp: T0 + 60 },
    { id: 'C', parentId: 'B', role: 'user', content: 'Message C', timestamp: T0 + 120 }] } };
  const L = await C.loadExport([asFile([item], 'chat.json')]);
  const lib = libraryOf(L);
  const v = volumesOf(lib);
  ['Message A', 'Message B', 'Message C'].forEach((w) => assert.ok(v.includes('\n' + w + '\n\n'), w));
  assert.ok(v.indexOf('Message A') < v.indexOf('Message B') && v.indexOf('Message B') < v.indexOf('Message C'));
  assert.match(lib.index, /- 1 message had no parent link in that list and was read in list order\./);
});

/* ------------------------------------------------------------------ damage and odd input */

test('a changed byte inside a ZIP is refused as damage, never read as words', async () => {
  const conv = chatgpt({ id: 'z', title: 'Zip', start: T0, models: ['gpt-4o'], words: 'original words' });
  const good = new Uint8Array(await (await C.makeZip([{ name: 'conversations.json', data: JSON.stringify([conv]), compress: false }])).arrayBuffer());
  const text = new TextDecoder().decode(good);
  const at = text.indexOf('original words');
  const bad = good.slice();
  bad[at] = 'O'.charCodeAt(0);
  await assert.rejects(C.loadExport([new File([bad], 'export.zip')]), /This ZIP file is damaged: conversations\.json does not match the check number stored with it/);
  const ok = await C.loadExport([new File([good], 'export.zip')]);
  assert.equal(ok.conversations.length, 1);
});

test('one numbered file holding no conversation is skipped and counted; the others load', async () => {
  const a = chatgpt({ id: 'a', title: 'Good one', start: T0, models: ['gpt-4o'] });
  const L = await C.loadExport([asFile([a], 'conversations-000.json'), asFile({ something: 'else' }, 'conversations-001.json')]);
  assert.equal(L.conversations.length, 1);
  assert.equal(C.summarise(L).notConversations, 1);
  const L2 = await C.loadExport([asFile([a], 'conversations-000.json'), asFile([{ not: 'a conversation' }], 'conversations-001.json')]);
  assert.equal(L2.conversations.length, 1);
  await assert.rejects(C.loadExport([asFile({ something: 'else' }, 'other.json')]), new RegExp(C.MSG_UNKNOWN));
});

test('the same export given twice (a ZIP and the file taken out of it) is listed once, and the report says so', async () => {
  const rows = [chatgpt({ id: 'd', title: 'Once', start: T0, models: ['gpt-4o'] })];
  const zip = await C.makeZip([{ name: 'conversations.json', data: JSON.stringify(rows) }]);
  const s = screen();
  await s.ui.loadFiles([new File([zip], 'export.zip'), asFile(rows, 'conversations.json')]);
  assert.equal(s.S.loaded.conversations.length, 1);
  assert.equal(C.summarise(s.S.loaded).sameTwice, 1);
  const changed = JSON.parse(JSON.stringify(rows));
  changed[0].title = 'Once, edited';
  const L = await C.loadExport([new File([zip], 'export.zip'), asFile(changed, 'conversations.json')]);
  assert.equal(L.conversations.length, 2);
  assert.equal(C.summarise(L).differentTwice, 1);
});

/* ------------------------------------------------------------------ a cut or a tick landing on the wrong thing */

test('a range begun on one reply never cuts another version; changing version or the switch ends it', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile([chatgpt({ id: 'r', title: 'Range', start: T0, models: ['gpt-4o', 'gpt-4o'], branchModel: 'o3' })], 'conversations.json')]);
  const c = s.S.loaded.conversations[0];
  s.ui.openReader(c.key);
  const path = C.keptPath(c, {});
  assert.equal(path[1], 'a0');
  s.S.rangeStart = { key: c.key, number: 2, node: 'a0', hidden: false };
  s.ui.chooseVersion(c, 'b0');
  assert.equal(s.S.rangeStart, null, 'a version change ends the range');
  // even with the old start forced back, the end resolves against the start message, not the number
  s.S.rangeStart = { key: c.key, number: 2, node: 'a0', hidden: false };
  s.ui.leaveOutRange(c, 2, 2);
  assert.equal(Object.keys((s.S.cuts[c.key] || { leftOut: {} }).leftOut).length, 0, 'nothing cut');
  s.S.rangeStart = { key: c.key, number: 2, node: 'b0', hidden: false };
  s.get('reader-hidden').checked = true;
  s.get('reader-hidden').events.change();
  assert.equal(s.S.rangeStart, null, 'the switch ends the range');
  s.get('reader-hidden').checked = false;
  s.S.rangeStart = { key: c.key, number: 2, node: 'b0', hidden: false };
  s.ui.leaveOutRange(c, 2, 2);
  assert.deepEqual(Object.keys(s.S.cuts[c.key].leftOut), ['b0'], 'a range begun and ended on the same version cuts that version');
});

/* ------------------------------------------------------------------ a reopened folder that differs */

const shaAll = async (L) => { L.hashes = await Promise.all(L.given.map((g) => C.sha256Blob(g.blob))); return L; };

/* Saved ZIPs made by the screen's own Save button, caught as they are handed to the browser. */
async function catchSaves(fn) {
  const caught = [];
  const orig = URL.createObjectURL;
  URL.createObjectURL = (b) => { caught.push(b); return orig.call(URL, b); };
  try { await fn(); } finally { URL.createObjectURL = orig; }
  return caught.filter((b) => b.type !== 'text/html;charset=utf-8');
}
const recordIn = async (zip) => (await C.readSavedFolder(zip)).record;

test('files given back under each other\'s names are refused, though their fingerprints match', async () => {
  const one = chatgpt({ id: 'D', title: 'First copy', start: T0, models: ['gpt-4o'] });
  const two = chatgpt({ id: 'D', title: 'Second copy', start: T0 + DAY, models: ['gpt-4o'] });
  const a = asFile([one], 'conversations-000.json'), b = asFile([two], 'conversations-001.json');
  const L = await shaAll(await C.loadExport([a, b]));
  const first = L.conversations.find((c) => c.title === 'First copy');
  const f = C.folderFiles({ loaded: L, chosen: [first.key], largeLimit: 1 });
  assert.equal(f.originalIncluded, false);
  const swapped = await shaAll(await C.loadExport([new File([await b.arrayBuffer()], 'conversations-000.json'), new File([await a.arrayBuffer()], 'conversations-001.json')]));
  assert.equal(C.sameOriginal(f.record, swapped).same, false);
  const same = await shaAll(await C.loadExport([b, a]));
  assert.equal(C.sameOriginal(f.record, same).same, true, 'picked in another order, the same files');
  const back = C.restoreChoices(same, f.record);
  assert.equal(same.conversations.find((c) => c.key === back.chosen[0]).title, 'First copy');
  // two files with one name are two slots
  const x = asFile([one], 'conversations.json'), y = asFile([chatgpt({ id: 'E', title: 'Other', start: T0, models: ['o3'] })], 'conversations.json');
  const XY = await shaAll(await C.loadExport([x, y]));
  const g = C.folderFiles({ loaded: XY, chosen: [], largeLimit: 1 });
  assert.equal(g.record.given.filter((r) => r.sha256).length, 2);
  assert.equal(C.sameOriginal(g.record, await shaAll(await C.loadExport([x, y]))).same, true);
  assert.equal(C.sameOriginal(g.record, await shaAll(await C.loadExport([x, x]))).same, false);
});

test('a wrong export keeps the saved folder waiting; the right one then restores', async () => {
  const right = asFile(chatgptSet(), 'conversations.json');
  const L = await shaAll(await C.loadExport([right]));
  const f = await C.saveFolder({ loaded: L, chosen: [L.conversations[2].key], largeLimit: 1, date: new Date(2026, 0, 1) });
  const s = screen();
  await s.ui.openSaved(new File([f.blob], f.zipName));
  assert.ok(s.S.pendingRestore);
  await s.ui.loadFiles([asFile([chatgpt({ id: 'x', title: 'Wrong', start: T0, models: ['o3'] })], 'conversations.json')]);
  assert.match(s.get('alert-text').textContent, /This is not the same export file .* The saved folder is still waiting for its export: conversations\.json/);
  assert.ok(s.S.pendingRestore, 'still waiting');
  await s.ui.loadFiles([right]);
  assert.deepEqual(Object.keys(s.S.chosen), [L.conversations[2].key]);
  assert.equal(s.S.pendingRestore, null);
});

test('opening a folder that holds no export clears the Library and the counts of the one before', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet(), 'conversations.json')]);
  s.get('select-all').events.click();
  const f = await C.saveFolder({ loaded: null, savedByHand: { savedMemories: 'Notes.' }, date: new Date(2026, 0, 1) });
  // the conversations chosen are unsaved work: the question is answered "Open the folder"
  await require('./shapes.js').openingAnyway(s, s.ui.openSaved(new File([f.blob], f.zipName)));
  assert.equal(s.S.loaded, null);
  assert.equal(Object.keys(s.S.chosen).length, 0);
  assert.equal(s.ui.summaryLines()[0], 'The Library: none. No chat file is open.');
});

function chatgptSet() { return require('./shapes.js').chatgptSet('old'); }

test('a save waits for its own export\'s fingerprint, even when another export is opened meanwhile', async () => {
  const s = screen();
  const A = asFile([chatgpt({ id: 'a', title: 'A', start: T0, models: ['x'], words: 'a'.repeat(200000) })], 'same-name.json');
  const B = asFile([chatgpt({ id: 'b', title: 'B', start: T0, models: ['y'] })], 'same-name.json');
  await s.ui.loadFiles([A]);
  const saves = await catchSaves(async () => {
    const saving = s.ui.saveFolder('save-status');
    await s.ui.loadFiles([B]);
    await saving;
  });
  const rec = await recordIn(saves[0]);
  assert.equal(rec.given[0].sha256, await C.sha256Blob(A));
  assert.deepEqual(rec.chosen.length, 1);
});

test('a fingerprint that finishes while the example is open is kept; the saved folder reopens', async () => {
  const s = screen();
  const A = asFile([chatgpt({ id: 'a', title: 'A', start: T0, models: ['x'], words: 'b'.repeat(200000) })], 'a.json');
  await s.ui.loadFiles([A]);
  await s.ui.openExample();
  await new Promise((r) => setTimeout(r, 300));
  s.ui.closeExample();
  const saves = await catchSaves(() => s.ui.saveFolder('save-status'));
  const rec = await recordIn(saves[0]);
  assert.equal(rec.given[0].sha256, await C.sha256Blob(A));
});

test('the example has its own empty notes and ticks; the steward\'s come back when it closes', async () => {
  const s = screen();
  s.get('ta-ci').value = 'My real instructions.';
  await s.ui.openExample();
  assert.equal(s.get('ta-ci').value, '');
  assert.ok(!s.ui.summaryLines().some((l) => l.startsWith('Saved by hand')));
  s.get('ta-ci').value = 'Practice typing.';
  s.ui.closeExample();
  assert.equal(s.get('ta-ci').value, 'My real instructions.');
});

test('a saved folder whose export will not read changes nothing on screen', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet(), 'conversations.json')]);
  s.get('being-name').value = 'Mine';
  s.get('ta-mem').value = 'My notes.';
  const L = await shaAll(await C.loadExport([asFile([chatgpt({ id: 'o', title: 'Theirs', start: T0, models: ['x'] })], 'theirs.json')]));
  const f = C.folderFiles({ loaded: L, chosen: allKeys(L), beingName: 'Other', savedByHand: { savedMemories: 'Their notes.' } });
  const files = f.files.map((x) => (x.name.endsWith('Original/theirs.json') ? Object.assign({}, x, { data: 'not json at all' }) : x));
  const zip = await C.makeZip(files);
  await s.ui.openSaved(new File([zip], 'Other.zip'));
  assert.equal(s.S.loaded.conversations.length, 6, 'the export that was open stays open');
  assert.equal(s.get('being-name').value, 'Mine');
  assert.equal(s.get('ta-mem').value, 'My notes.');
  assert.match(s.get('alert-text').textContent, /could not be read/);
});

/* ------------------------------------------------------------------ dates and filters */

const rowsOf = (s) => s.get('conv-list').items.map((li) => ({ title: li.items[1].items[0], meta: li.items[3].textContent }));

/* A conversation with messages on chosen days (UTC noon unless an hour is given). */
function dayConv(id, title, days, extra) {
  const c = chatgpt(Object.assign({ id, title, start: T0, models: days.map(() => 'gpt-4o') }, extra || {}));
  const nodes = Object.values(c.mapping).filter((n) => n.message);
  nodes.forEach((n, i) => { const d = days[Math.floor(i / 2)]; n.message.create_time = Date.UTC(2025, 0, d[0], d[1] === undefined ? 12 : d[1], i) / 1000; });
  return c;
}

test('a date filter shows a conversation only when one of its kept messages is in the range', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile([dayConv('g', 'Gap', [[2], [8]])], 'conversations.json')]);
  s.ui.setFilter('from', '2025-01-05'); s.ui.setFilter('to', '2025-01-06');
  assert.equal(s.S.order.length, 0, 'nothing on the 5th or 6th');
  s.ui.setFilter('to', '2025-01-08');
  assert.equal(s.S.order.length, 1);
  // a To before From filters nothing and says so
  s.ui.clearFilters();
  s.ui.setFilter('from', '2025-01-07'); s.ui.setFilter('to', '2025-01-03');
  assert.equal(s.S.order.length, 1, 'only From counts: the 8th');
  assert.equal(s.get('f-to-bad').hidden, false);
  assert.equal(s.get('f-to-bad').textContent, 'This date is before From, so it filters nothing.');
  assert.equal(s.get('filters-on-text').textContent, 'Filters on: from 2025-01-07.');
});

test('a message left out does not date its conversation in the index, the volume or the list', async () => {
  const c = dayConv('d', 'Days', [[2], [8]]);
  const L = await C.loadExport([asFile([c], 'conversations.json')]);
  const conv = L.conversations[0];
  const p = C.keptPath(conv, {});
  const cuts = { [conv.key]: { leftOut: { [p[0]]: true, [p[1]]: true }, parts: [] } };
  const lib = libraryOf(L, { cuts, timeZone: 'UTC' });
  assert.match(lib.index, /- Dates: 2025-01-08\n/);
  assert.match(lib.volumes[0].text, /- Dates: 2025-01-08\n/);
  const s = screen();
  await s.ui.loadFiles([asFile([c], 'conversations.json')]);
  s.S.cuts = cuts; s.S.timeZone = 'UTC';
  s.ui.setFilter('model', '');
  assert.match(rowsOf(s)[0].meta, /^2025-01-08 \| 2 messages/);
});

test('a reopened folder\'s time zone is used by the list, the reader and the filters', async () => {
  const c = dayConv('z', 'Late', [[2, 23]]);   // 23:00 UTC on the 2nd is the 3rd in Tokyo
  const file = asFile([c], 'conversations.json');
  const L = await shaAll(await C.loadExport([file]));
  const f = await C.saveFolder({ loaded: L, chosen: allKeys(L), timeZone: 'Asia/Tokyo', date: new Date(2026, 0, 1) });
  const s = screen();
  await s.ui.openSaved(new File([f.blob], f.zipName));
  assert.equal(s.S.timeZone, 'Asia/Tokyo');
  assert.match(rowsOf(s)[0].meta, /^2025-01-03 /);
  const index = C.makeLibrary(s.S.loaded.conversations, { chosen: allKeys(s.S.loaded), timeZone: 'Asia/Tokyo' }).index;
  assert.match(index, /- Dates: 2025-01-03\n/);
  s.ui.setFilter('from', '2025-01-03'); s.ui.setFilter('to', '2025-01-03');
  assert.equal(s.S.order.length, 1, 'the index\'s date finds it');
});

test('the models in a row are the ones the filter uses: the kept path\'s', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile([chatgpt({ id: 'm', title: 'Branch', start: T0, models: ['gpt-5'], branchModel: 'gpt-4o' })], 'conversations.json')]);
  assert.match(rowsOf(s)[0].meta, /\| gpt-5$/);
  s.ui.setFilter('model', 'gpt-4o');
  assert.equal(s.S.order.length, 0);
});

test('search finds only words the Library would hold', async () => {
  const c = chatgpt({ id: 'q', title: 'Search', start: T0, models: ['gpt-4o'], branchModel: 'o3' });
  c.mapping.b0.message.content.parts = ['Unique alternate needle'];
  c.mapping.a0.message.content.parts = ['Visible reply'];
  c.mapping.sys = { id: 'sys', parent: 'root', children: [], message: { id: 'sys', author: { role: 'system' }, create_time: T0, content: { content_type: 'text', parts: ['hidden turnip'] }, metadata: {} } };
  c.mapping.root.children.push('sys');
  const s = screen();
  await s.ui.loadFiles([asFile([c], 'conversations.json')]);
  const find = (q) => { s.S.search = q; s.S.searchIndex = null; s.ui.setFilter('model', ''); return s.S.order.length; };
  assert.equal(find('visible reply'), 1);
  assert.equal(find('alternate needle'), 0, 'not on the kept version');
  assert.equal(find('turnip'), 0, 'not a hidden message');
  const conv = s.S.loaded.conversations[0];
  s.S.choices[conv.key] = C.chooseVersion(conv, {}, 'b0');
  assert.equal(find('alternate needle'), 1, 'found once that version is chosen');
});

test('a row\'s message count follows the hidden switch, as the volume does', async () => {
  const s = screen();
  await s.ui.loadFiles([await require('./helpers.js').practiceFile('practice-made-up-chatgpt-export.zip')]);
  const row = () => rowsOf(s).find((r) => /Hidden system/.test(r.title)).meta;
  const off = row();
  s.get('include-hidden').checked = true;
  s.get('include-hidden').events.change();
  const on = row();
  assert.notEqual(off, on);
  const conv = s.S.loaded.conversations.find((c) => /Hidden system/.test(c.title));
  const lib = C.makeLibrary([conv], { chosen: [conv.key], includeHidden: true });
  assert.ok(on.includes(lib.volumes.reduce((n, v) => n + v.messageCount, 0) + ' messages'));
});

test('Sol (words, count line): when more match than are on screen, the count says how many are on screen', async () => {
  const rows = [];
  for (let i = 0; i < 320; i++) rows.push(chatgpt({ id: 'n' + i, title: 'Number ' + i, start: T0 + i * 60, models: ['x'] }));
  const s = screen();
  await s.ui.loadFiles([asFile(rows, 'conversations.json')]);
  assert.equal(s.get('chosen-count').textContent, '320 shown of 320 (300 on screen). 0 selected.');
});

test('a version reached through a node with no message keeps its way back', async () => {
  const c = chatgpt({ id: 'k', title: 'Fork', start: T0, models: ['gpt-4o'] });
  c.mapping.M = { id: 'M', parent: 'u0', children: ['r1'], message: null };
  c.mapping.r1 = { id: 'r1', parent: 'M', children: [], message: { id: 'r1', author: { role: 'assistant' }, create_time: T0 + 30, content: { content_type: 'text', parts: ['Reply under an empty node'] }, metadata: { model_slug: 'o3' }, recipient: 'all' } };
  c.mapping.u0.children.push('M');
  const L = await C.loadExport([asFile([c], 'conversations.json')]);
  const conv = L.conversations[0];
  assert.deepEqual(C.versionsOf(conv, 'a0'), ['a0', 'M']);
  const forks = C.chooseVersion(conv, {}, 'M');
  const path = C.keptPath(conv, { [conv.key]: forks });
  assert.deepEqual(path, ['u0', 'r1']);
  const back = C.versionsOf(conv, 'r1');
  assert.deepEqual(back, ['a0', 'r1'], 'the reply on screen offers the way back');
  const again = C.chooseVersion(conv, forks, back[0]);
  assert.deepEqual(C.keptPath(conv, { [conv.key]: again }), ['u0', 'a0']);
});
