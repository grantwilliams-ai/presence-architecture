'use strict';
/* Tests for numbered fixes and for leaving things out. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const C = require('../src/core.js');
const H = require('./helpers.js');

const asFile = (items, name) => new File([JSON.stringify(items)], name || 'conversations.json');
function owuiChat(messages, currentId, id) {
  const chat = { history: { messages } };
  if (currentId !== undefined) chat.history.currentId = currentId;
  return { id: id || 'tree', title: 'Practice tree', chat };
}
function turn(id, parentId, content, timestamp, role) {
  const t = { id, parentId, content, timestamp, role: role || 'assistant', childrenIds: [] };
  return t;
}
function link(messages) {
  for (const m of Object.values(messages)) if (m.parentId) messages[m.parentId].childrenIds.push(m.id);
  return messages;
}
function branchedChatTree() {
  return link({
    root: turn('root', null, 'Question', 1704110400, 'user'),
    a: turn('a', 'root', 'First reply', 1704110450),
    b: turn('b', 'root', 'Second reply', 1704110500),
    c: turn('c', 'a', 'Current ending', 1704196800, 'user'),
    d: turn('d', 'a', 'Unselected ending', 1706702400, 'user')
  });
}
function cgConv(id, msgs, current) {
  const mapping = { root: { id: 'root', message: null, parent: null, children: [] } };
  for (const [mid, parent, role, content, t] of msgs) {
    mapping[mid] = { id: mid, parent: parent || 'root', children: [], message: { id: mid, author: { role }, create_time: t, content, recipient: 'all', metadata: {} } };
    mapping[parent || 'root'].children.push(mid);
  }
  return { id, conversation_id: id, title: 'Practice ' + id, create_time: msgs[0] ? msgs[0][4] : null, mapping, current_node: current || msgs[msgs.length - 1][0] };
}
const text = (s) => ({ content_type: 'text', parts: [s] });
const allVolumes = (lib) => lib.volumes.map((v) => v.text).join('\n');

/* A small stand-in for the screen, to run the shipped handlers. It checks file and form
 * state only, not rendering. */
function screen() {
  const elements = new Map();
  class Element {
    constructor() { this.value = ''; this.events = {}; this.checked = false; this.textContent = ''; this.hidden = false; this.disabled = false; }
    addEventListener(name, fn) { this.events[name] = fn; }
    appendChild() {} setAttribute() {} scrollIntoView() {} click() {} remove() {} focus() {}
  }
  const document = {
    body: new Element(),
    getElementById(id) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createTextNode(s) { return s; }, createElement() { return new Element(); }, addEventListener() {}
  };
  const core = Object.create(C);
  let downloaded;
  core.saveFolder = async (opts) => { downloaded = await C.saveFolder(opts); return downloaded; };
  const window = { PresenceWords: require('../src/words.js'), PresenceCore: core, PresenceLifeMap: require('../src/lifemap.js'), PresenceConsole: require('../src/console.js'), PresenceFurther: require('../src/further.js'), scrollTo() {}, addEventListener() {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/ui.js'), 'utf8'),
    { document, window, Blob, File, console, URL, clearTimeout, setTimeout: (fn, ms) => (ms > 1000 ? 0 : setTimeout(fn, ms)) });
  return { ui: window.PresencePage, get: (id) => document.getElementById(id), download: () => downloaded };
}

/* ---------------------------------------------------------------- 1 */

test('1: an Open WebUI reply held only in output is read, once, and tool items are not speech', async () => {
  const only = turn('o', null, '', 1704110400);
  only.output = [{ type: 'function_call', name: 'search' }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The whole ' }, { type: 'output_text', text: 'reply.' }] }];
  const both = turn('b', 'o', 'Same words.', 1704110500);
  both.output = [{ type: 'message', content: [{ type: 'output_text', text: 'Same words.' }] }];
  const L = await C.loadExport([asFile([owuiChat(link({ o: only, b: both }), 'b')])]);
  const conv = L.conversations[0];
  assert.deepEqual(conv.nodes.o.msg.parts, [{ type: 'tool', kind: 'function_call' }, { type: 'text', text: 'The whole ' }, { type: 'text', text: 'reply.' }]);
  const lib = C.makeLibrary(L.conversations, { chosen: [conv.key], includeHidden: false });
  const v = allVolumes(lib);
  assert.ok(v.includes(']\nThe whole \n\n') && v.includes(']\nreply.\n\n'), 'each output text, exact');
  assert.ok(v.includes('[Part 1 of 3, tool item not included]'));
  assert.equal(v.split('Same words.').length - 1, 1, 'not doubled');
  assert.equal(C.summarise(L).nonText['tool item'], 1);
});

/* ---------------------------------------------------------------- 2 */

test('2: opening a saved folder replaces both paste boxes and the ticks, empty included', async () => {
  const raw = owuiChat(branchedChatTree(), 'c');
  const original = asFile([raw]);
  const loaded = await C.loadExport([original]);
  const hashes = { [original.name]: await C.sha256Blob(original) };
  const withMemory = await C.saveFolder({ loaded, chosen: [loaded.conversations[0].key], hashes, savedByHand: { savedMemories: 'Memory from another folder.', customInstructions: 'Old instructions.' }, checklist: { export: true } });
  const without = await C.saveFolder({ loaded, chosen: [loaded.conversations[0].key], hashes });
  const a = screen();
  await a.ui.openSaved(withMemory.blob);
  assert.equal(a.get('ta-mem').value, 'Memory from another folder.');
  await a.ui.openSaved(without.blob);
  assert.equal(a.get('ta-mem').value, '');
  assert.equal(a.get('ta-ci').value, '');
  await a.get('save-folder-early').events.click(); // The Library's own Save the folder became Save my Library; the same save stays in Other things to save
  const back = await C.readSavedFolder(a.download().blob);
  assert.equal(back.savedByHand.savedMemories, '');
  assert.equal(back.savedByHand.customInstructions, '');
});

test('2: a new export keeps the paste boxes on screen and says they go into its folder', async () => {
  const a = screen();
  a.get('ta-mem').value = 'Typed before the export.';
  await a.ui.loadFiles([asFile([owuiChat(branchedChatTree(), 'c')], 'second.json')]);
  assert.equal(a.get('ta-mem').value, 'Typed before the export.');
  assert.equal(a.get('paste-note').textContent, 'The pasted text above will be saved into the folder for second.json.');
});

/* ---------------------------------------------------------------- 3 */

test('3: a different original with the same name and size is refused, and the choices are not applied', async () => {
  const raw = owuiChat(branchedChatTree(), 'c');
  const original = asFile([raw]);
  const loaded = await C.loadExport([original]);
  const key = loaded.conversations[0].key;
  const hashes = { [original.name]: await C.sha256Blob(original) };
  const noOriginal = await C.saveFolder({ loaded, chosen: [key], hashes, largeLimit: 1, beingName: 'Sol', choices: { [key]: C.chooseVersion(loaded.conversations[0], {}, 'b') } });
  const replacement = new File([(await original.text()).replace('Question', 'Surprise')], original.name);
  assert.equal(replacement.size, original.size);
  const b = screen();
  await b.ui.openSaved(noOriginal.blob);
  await b.ui.loadFiles([replacement]);
  assert.match(b.get('alert-text').textContent, /^This is not the same export file that this folder was made from\./);
  assert.equal(Object.keys(b.ui.state.choices).length, 0, 'saved choices not applied');
  // the right file is accepted
  const c = screen();
  await c.ui.openSaved(noOriginal.blob);
  await c.ui.loadFiles([original]);
  assert.equal(c.get('alert-text').textContent, '');
  assert.equal(c.get('load-status').textContent, 'The saved folder is open.');
  assert.equal(C.leafOf(c.ui.state.loaded.conversations[0], c.ui.state.choices), 'b');
});

test('3: chosen conversations and branches that are missing are reported', async () => {
  const L = await C.loadExport([asFile([owuiChat(branchedChatTree(), 'c')])]);
  const back = C.restoreChoices(L, { chosen: ['tree', 'gone'], branches: { tree: { forks: { root: 'nope' } }, gone: { forks: {} } } });
  assert.equal(back.missing.conversations, 1);
  assert.equal(back.missing.branches, 2);
});

/* ---------------------------------------------------------------- 4 */

test('4: switching away and back returns to the same ending; each fork remembers its own; the export\'s version restores', async () => {
  const [conv] = (await C.loadExport([asFile([owuiChat(branchedChatTree(), 'c')])])).conversations;
  const key = conv.key;
  assert.deepEqual(C.keptPath(conv, {}), ['root', 'a', 'c']);
  let forks = C.chooseVersion(conv, {}, 'b');
  assert.deepEqual(C.keptPath(conv, { [key]: forks }), ['root', 'b']);
  forks = C.chooseVersion(conv, forks, 'a');
  assert.deepEqual(C.keptPath(conv, { [key]: forks }), ['root', 'a', 'c']);
  assert.ok(C.isExportVersion(conv, 'a') && C.isExportVersion(conv, 'c'));
  // choose d under a, go to b, come back: d is remembered
  forks = C.chooseVersion(conv, forks, 'd');
  forks = C.chooseVersion(conv, forks, 'b');
  forks = C.chooseVersion(conv, forks, 'a');
  assert.deepEqual(C.keptPath(conv, { [key]: forks }), ['root', 'a', 'd']);
  // Use the export's version: no forks
  assert.deepEqual(C.keptPath(conv, {}), ['root', 'a', 'c']);
  assert.match(fs.readFileSync(path.join(__dirname, '../src/page.html'), 'utf8'), />Use the export's version</);
});

/* ---------------------------------------------------------------- 5 */

test('5: dates in the index, catalog and book come from the chosen path', async () => {
  const [conv] = (await C.loadExport([asFile([owuiChat(branchedChatTree(), 'c')])])).conversations;
  const tz = 'UTC';
  const lib = C.makeLibrary([conv], { chosen: [conv.key], choices: { [conv.key]: C.chooseVersion(conv, {}, 'd') }, timeZone: tz });
  assert.equal(lib.conversations[0].last, 1706702400);
  assert.equal(lib.volumes[0].last, 1706702400);
  assert.match(lib.index, /- Dates: 2024-01-01 to 2024-01-31/);
  const book = C.makeBook(lib, [conv], {});
  assert.match(book, /2024-01-01 to 2024-01-31/);
});

test('5: the time zone is recorded, named once, and gives the same files on any computer', async () => {
  const [conv] = (await C.loadExport([asFile([owuiChat(branchedChatTree(), 'c')])])).conversations;
  const opts = { chosen: [conv.key], timeZone: 'America/New_York' };
  const prior = process.env.TZ;
  try {
    process.env.TZ = 'UTC';
    const a = C.makeLibrary([conv], opts);
    process.env.TZ = 'Asia/Tokyo';
    const b = C.makeLibrary([conv], opts);
    assert.equal(allVolumes(a), allVolumes(b));
    assert.equal(a.catalog, b.catalog);
    assert.match(a.catalog, /Times are shown in the time zone America\/New_York/);
    assert.match(allVolumes(a), /2024-01-01 07:00 \(UTC-05:00\)/);
    // a folder made in New York reopens in Tokyo with New York's times
    process.env.TZ = 'America/New_York';
    const original = asFile([owuiChat(branchedChatTree(), 'c')]);
    const loaded = await C.loadExport([original]);
    const f = await C.saveFolder({ loaded, chosen: [loaded.conversations[0].key] });
    assert.equal(f.record.timeZone, 'America/New_York');
    assert.match(C.makeBook(f.library, loaded.conversations, {}), /Times are shown as they were in America\/New_York\./); // the book's line is plain; the catalog keeps the offsets
    process.env.TZ = 'Asia/Tokyo';
    const back = C.restoreChoices(loaded, f.record);
    assert.equal(back.timeZone, 'America/New_York');
    assert.equal(allVolumes(C.makeLibrary(loaded.conversations, back)), allVolumes(f.library));
  } finally {
    if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior;
  }
});

/* ---------------------------------------------------------------- 6 */

test('6: ChatGPT parts stay apart, exact and in order, with a marker where the picture sat', async () => {
  const twoParts = { id: 'x', current_node: 'n', mapping: { n: { message: { id: 'm', author: { role: 'assistant' }, recipient: 'all',
    content: { content_type: 'multimodal_text', parts: ['left', { content_type: 'image_asset_pointer' }, 'right'] } } } } };
  const [conv] = C.parseChatGPT([twoParts]);
  const v = allVolumes(C.makeLibrary([conv], { chosen: [conv.key] }));
  assert.ok(v.includes('id:m\n\n[Part 1 of 3, text]\nleft\n\n[Part 2 of 3, picture, not shown as text]\n\n[Part 3 of 3, text]\nright\n\n'));
  assert.ok(!v.includes('left\n\nright'));
});

test('6: an empty message keeps its place, number and locator, with a plain line', async () => {
  const conv0 = cgConv('e', [['u', null, 'user', text('Hello.'), 1704110400], ['a', 'u', 'assistant', text(''), 1704110460], ['u2', 'a', 'user', text('Still here.'), 1704110520]]);
  const [conv] = C.parseChatGPT([conv0]);
  const v = allVolumes(C.makeLibrary([conv], { chosen: [conv.key], includeHidden: true }));
  assert.match(v, /### C0001-M0002 \| Being \| [^\n]+\nLocator: V001 C0001 M0002 id:a\n\n\[No words in this message\]\n\n/);
  assert.match(v, /Locator: V001 C0001 M0003 id:u2\n/);
  // with the hidden switch off, the empty message is not in the volume and the next number does not shift
  const off = allVolumes(C.makeLibrary([conv], { chosen: [conv.key] }));
  assert.ok(!off.includes('No words in this message'));
  assert.ok(!off.includes('M0002 id:a'));
  assert.match(off, /Locator: V001 C0001 M0003 id:u2\n/);
});

/* ---------------------------------------------------------------- 7 */

test('7: records with no mapping are skipped and counted; a mixed list loads every conversation', async () => {
  const twoParts = cgConv('x', [['m', null, 'assistant', text('A real one.'), 1704110400]]);
  const L = await C.loadExport([asFile([{ title: 'A project record' }, twoParts, { title: 'Another' }])]);
  assert.equal(L.conversations.length, 1);
  assert.equal(C.summarise(L).notConversations, 2);
  const mixed = await C.loadExport([asFile([twoParts, owuiChat(branchedChatTree(), 'c')])]);
  assert.equal(mixed.conversations.length, 2);
  assert.equal(mixed.format, 'mixed');
  assert.equal(mixed.formatLabel, 'ChatGPT and Open WebUI conversations');
});

test('7: a gap in numbered files is reported', async () => {
  const a = cgConv('a', [['m', null, 'user', text('One.'), 1704110400]]);
  const b = cgConv('b', [['m', null, 'user', text('Two.'), 1704110500]]);
  const L = await C.loadExport([asFile([a], 'conversations-000.json'), asFile([b], 'conversations-002.json')]);
  assert.deepEqual(L.missingNumbered, ['conversations-001.json']);
  const z = await C.makeZip([{ name: 'conversations-000.json', data: JSON.stringify([a]) }, { name: 'conversations-002.json', data: JSON.stringify([b]) }]);
  const Z = await C.loadExport([new File([z], 'export.zip')]);
  assert.deepEqual(C.summarise(Z).missingNumbered, ['conversations-001.json']);
});

/* ---------------------------------------------------------------- 8 */

test('8: the switch governs Open WebUI reasoning and tool blocks, with a marker where each sat', async () => {
  const L = await C.loadExport([await H.practiceFile('practice-made-up-openwebui-export.json')]);
  const conv = L.conversations.find((c) => c.title.includes('Hidden system'));
  const raw = H.rawConversations('practice-made-up-openwebui-export.json').find((c) => c.title.includes('Hidden system'));
  const full = Object.values(raw.chat.history.messages).find((m) => m.content.includes('<details')).content;
  const off = C.makeLibrary([conv], { chosen: [conv.key], includeHidden: false });
  assert.ok(!allVolumes(off).includes('<details'));
  assert.ok(allVolumes(off).includes('[Reasoning block not included]\n\n[Tool calls block not included]\n\n[Text, characters '));
  assert.ok(allVolumes(off).includes(']\n\nThe practice sum is 45.\n\n'), 'the line break after the block is kept with the words');
  assert.match(off.catalog, /including Open WebUI reasoning and tool calls blocks: not included/);
  const on = C.makeLibrary([conv], { chosen: [conv.key], includeHidden: true });
  assert.ok(allVolumes(on).includes('\n' + full + '\n\n'), 'with the switch on, the whole content word for word');
  assert.match(on.catalog, /tool calls blocks: included/);
});

/* ---------------------------------------------------------------- 9 */

test('9: a flat list with no history is read and said; alternatives keep their own place', async () => {
  const flat = { id: 'flat', chat: { messages: [{ id: 'a', parentId: null, role: 'assistant', content: 'First version' }, { id: 'b', parentId: null, role: 'assistant', content: 'Different version' }] } };
  const [conv] = C.parseOpenWebUI(flat);
  assert.equal(conv.noTree, true);
  assert.equal(conv.branchPoints, 1, 'two answers to the same place are versions, not turns');
  assert.equal(C.keptPath(conv, {}).length, 1);
  const noLinks = { id: 'nl', chat: { messages: [{ id: 'a', role: 'user', content: 'One' }, { id: 'b', role: 'assistant', content: 'Two' }] } };
  const [line] = C.parseOpenWebUI(noLinks);
  assert.deepEqual(C.keptPath(line, {}), ['a', 'b']);
  const L = await C.loadExport([asFile([flat, noLinks])]);
  assert.equal(C.summarise(L).noTree, 2);
  const lib = C.makeLibrary(L.conversations, { chosen: L.conversations.map((c) => c.key) });
  assert.match(lib.index, /Read from Open WebUI's flat message list\. This chat had no branch record\./);
});

test('9: a tree with no current id says the page chose the latest ending', async () => {
  const L = await C.loadExport([asFile([owuiChat(branchedChatTree())])]);
  const conv = L.conversations[0];
  assert.equal(conv.guessedEnding, true);
  assert.deepEqual(C.keptPath(conv, {}), ['root', 'a', 'd']);
  assert.equal(C.summarise(L).guessedEnding, 1);
  assert.match(C.makeLibrary([conv], { chosen: [conv.key] }).index, /The export marks no current ending\. The page used the latest one\./);
  const ok = (await C.loadExport([asFile([owuiChat(branchedChatTree(), 'c')])])).conversations[0];
  assert.equal(ok.guessedEnding, false);
});

/* ---------------------------------------------------------------- 10 */

test('10: Save stands alone: with no export, and with an export and nothing chosen', async () => {
  const p = path.join(H.OUT, 'save-alone.zip');
  const f = await C.saveFolder({ loaded: null, savedByHand: { savedMemories: 'Only a memory.' }, checklist: { savedMemories: true } });
  fs.writeFileSync(p, Buffer.from(await f.blob.arrayBuffer()));
  assert.match(execFileSync('unzip', ['-t', p], { encoding: 'utf8' }), /No errors detected/);
  const names = execFileSync('unzip', ['-Z1', p], { encoding: 'utf8' }).trim().split('\n').sort();
  assert.deepEqual(names, ['Being/Read me.txt', 'Being/Saved by hand/saved-memories.txt', "Being/Steward's Handbook.html", 'Being/kit-record.json']); // the handbook is always there
  assert.match(execFileSync('unzip', ['-p', p, 'Being/Read me.txt'], { encoding: 'utf8' }), /No Library was made in it\.[\s\S]*No export was given\./);
  const L = await C.loadExport([await H.practiceFile('practice-made-up-chatgpt-export.zip')]);
  const g = await C.saveFolder({ loaded: L, chosen: [] });
  assert.equal(g.library, null);
  assert.ok(g.files.some((x) => x.name === 'Being/Original/practice-made-up-chatgpt-export.zip'));
  assert.ok(!g.files.some((x) => /Library/.test(x.name)));
  // the shipped handler: Save the folder in the Save step, nothing chosen
  const s = screen();
  s.get('ta-ci').value = 'Pasted instructions.';
  await s.get('save-folder-early').events.click();
  const back = await C.readSavedFolder(s.download().blob);
  assert.equal(back.savedByHand.customInstructions, 'Pasted instructions.');
  assert.match(s.get('save-status-early').textContent, /^Download started: Being\.zip/);
});

/* ---------------------------------------------------------------- 11 */

test('11: a file that fails leaves the earlier export open and says so by name', async () => {
  const a = screen();
  await a.ui.loadFiles([asFile([owuiChat(branchedChatTree(), 'c')], 'first.json')]);
  await a.ui.loadFiles([new File(['{}'], 'different-chat.json')]);
  // what is true for the steward comes first
  assert.equal(a.get('alert-text').textContent, 'first.json is still open. Nothing was lost. different-chat.json could not be read as a chat file: ' + C.MSG_UNKNOWN + '.');
  assert.equal(a.ui.state.loadedName, 'first.json');
  await a.get('save-folder-early').events.click(); // The Library's own Save the folder became Save my Library; the same save stays in Other things to save
  assert.equal(a.download().record.given[0].name, 'first.json');
});

/* ---------------------------------------------------------------- leaving things out */

const TRICKY = 'Alpha 🜂 repeat שלום עולם\r\nrepeat line two\nmiddle مرحبا 👩🏽‍🔬\nrepeat end';

async function trickyLoaded() {
  const conv = cgConv('cut', [
    ['m1', null, 'user', text('Opening line.'), 1704110400],
    ['m2', 'm1', 'assistant', text(TRICKY), 1704110460],
    ['m3', 'm2', 'user', text('Third.'), 1704110520],
    ['m4', 'm3', 'assistant', text('Fourth.'), 1704110580],
    ['m5', 'm4', 'user', text('Fifth.'), 1704110640],
    ['m6', 'm5', 'assistant', text('Sixth and last.'), 1704110700]]);
  const file = asFile([conv], 'cut-practice.json');
  return { file, L: await C.loadExport([file]) };
}

test('leaving out: kept passages are byte for byte, the cut text is nowhere, the marker sits where it was', async () => {
  const { L } = await trickyLoaded();
  const conv = L.conversations[0];
  // cut the second "repeat" through the Arabic word: a phrase that repeats, a line break, right-to-left text
  const start = TRICKY.indexOf('repeat line');
  const end = TRICKY.indexOf('مرحبا') + 'مرحبا'.length;
  const cuts = { [conv.key]: C.addPartCut({ leftOut: {}, parts: [] }, 'm2', 0, start, end) };
  const lib = C.makeLibrary([conv], { chosen: [conv.key], cuts, timeZone: 'UTC' });
  const v = allVolumes(lib);
  const kept1 = TRICKY.slice(0, start), kept2 = TRICKY.slice(end);
  assert.ok(v.includes('[Kept passage, characters 0 to ' + start + ']\n' + kept1 + '\n\n[Part left out by the steward (' + (end - start) + ' characters)]\n\n[Kept passage, characters ' + end + ' to ' + TRICKY.length + ']\n' + kept2 + '\n\n'));
  for (const gone of ['repeat line two', 'مرحبا']) {
    assert.ok(!v.includes(gone), 'not in the volumes: ' + gone);
    assert.ok(!C.makeBook(lib, [conv], {}).includes(gone), 'not in the book');
    assert.ok(!lib.index.includes(gone) && !lib.catalog.includes(gone));
    assert.ok(!C.searchText(conv, cuts).includes(gone), 'not searchable');
  }
  assert.ok(C.searchText(conv, cuts).includes('🜂'));
  assert.match(lib.catalog, /Left out by the steward: 0 messages and 1 passage\. The original export holds everything\./);
  // put back restores exactly
  const none = C.makeLibrary([conv], { chosen: [conv.key], cuts: { [conv.key]: { leftOut: {}, parts: [] } }, timeZone: 'UTC' });
  const plain = C.makeLibrary([conv], { chosen: [conv.key], timeZone: 'UTC' });
  assert.equal(allVolumes(none), allVolumes(plain));
  assert.ok(allVolumes(plain).includes('\n' + TRICKY + '\n\n'));
});

test('leaving out: messages and a stretch are one line each, and numbers and locators do not shift', async () => {
  const { L } = await trickyLoaded();
  const conv = L.conversations[0];
  const cuts = { [conv.key]: { leftOut: { m2: true, m3: true, m4: true }, parts: [] } };
  const lib = C.makeLibrary([conv], { chosen: [conv.key], cuts, timeZone: 'UTC' });
  const v = allVolumes(lib);
  assert.ok(v.includes('[3 messages left out by the steward: M0002 to M0004]\n\n### C0001-M0005'));
  assert.match(v, /Locator: V001 C0001 M0005 id:m5\n/);
  assert.match(v, /Locator: V001 C0001 M0006 id:m6\n/);
  assert.ok(!v.includes('Fourth.') && !v.includes('🜂'));
  assert.equal(lib.volumes[0].messageCount, 3);
  assert.match(lib.catalog, /Left out by the steward: 3 messages and 0 passages/);
  assert.match(C.makeBook(lib, [conv], {}), /Left out by the steward: 3 messages and 0 passages/);
  const one = C.makeLibrary([conv], { chosen: [conv.key], cuts: { [conv.key]: { leftOut: { m6: true }, parts: [] } } });
  assert.ok(allVolumes(one).endsWith('[1 message left out by the steward: M0006]\n\n'));
});

test('leaving out: overlapping cuts become one; cuts and left-out messages reopen the same, checked against the original', async () => {
  const { file, L } = await trickyLoaded();
  const conv = L.conversations[0];
  let cc = C.addPartCut({ leftOut: { m4: true }, parts: [] }, 'm2', 0, 2, 10);
  cc = C.addPartCut(cc, 'm2', 0, 8, 14);
  assert.deepEqual(cc.parts, [{ node: 'm2', part: 0, start: 2, end: 14 }]);
  cc = C.addPartCut(cc, 'm2', 0, 30, 35);
  const st = { loaded: L, chosen: [conv.key], cuts: { [conv.key]: cc }, hashes: { [file.name]: await C.sha256Blob(file) }, beingName: 'Sol' };
  const f = await C.saveFolder(st);
  assert.equal(f.record.cuts.length, 2);
  assert.equal(f.record.cuts[0].sha256, C.sha256Bytes(C.utf8Bytes(TRICKY.slice(2, 14))));
  assert.equal(f.record.cuts[0].units, 'UTF-16 code units');
  assert.deepEqual(f.record.leftOut, [{ conversation: conv.key, conversationId: 'cut', node: 'm4', message: 'm4' }]);
  const readme = new TextDecoder().decode(f.files.find((x) => x.name === 'Sol/Read me.txt').data instanceof Uint8Array ? f.files.find((x) => x.name === 'Sol/Read me.txt').data : new TextEncoder().encode(f.files.find((x) => x.name === 'Sol/Read me.txt').data));
  assert.match(readme, /It holds everything, including anything left out\./);
  const saved = await C.readSavedFolder(f.blob);
  const L2 = await C.loadExport(saved.originals);
  assert.ok(C.sameOriginal(saved.record, { [file.name]: await C.sha256Blob(saved.originals[0]) }).same);
  const back = C.restoreChoices(L2, saved.record);
  assert.deepEqual(back.missing, { conversations: 0, branches: 0, leftOut: 0, cuts: 0 });
  assert.equal(allVolumes(C.makeLibrary(L2.conversations, back)), allVolumes(f.library));
  // the same record against changed words: the cuts do not match and are not applied
  const changed = await C.loadExport([new File([(await file.text()).replace('Alpha', 'Alpho')], file.name)]);
  const back2 = C.restoreChoices(changed, saved.record);
  assert.equal(back2.missing.cuts, 1);
  assert.equal(C.sameOriginal(saved.record, { [file.name]: C.sha256Bytes(C.utf8Bytes((await file.text()).replace('Alpha', 'Alpho'))) }).same, false);
});

test('leaving out: the screen offers the three actions and Put back, and no way to type into a message', async () => {
  const ui = fs.readFileSync(path.join(__dirname, '../src/ui.js'), 'utf8');
  for (const label of ["'Leave this message out of the Library'", "'Leave out from here to...'", "'Leave out part of this message'", "'Put back'", "'Leave out the selected passage'"]) assert.ok(ui.includes(label), label);
  // the cut panel and "Add a passage to the Console" share one selection panel; its box is read-only
  // read-only by turning every change away, not by the attribute: Chromium gives a readonly box no caret
  assert.match(ui, /el\('textarea', \{ id: o\.ids\[1\], 'aria-readonly': 'true'/);
  assert.match(ui, /ta\.addEventListener\('beforeinput', function \(e\) \{ e\.preventDefault\(\); \}\);/);
  assert.match(ui, /ids: \['cut-part', 'cut-text'\]/);
  assert.ok(!/contenteditable/i.test(ui));
});
