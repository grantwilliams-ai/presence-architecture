'use strict';
/* Tests added before the first public release, third set: faults found by trying the page. Each test failed before its fix. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const GF = require('../src/further.js');
const { screen, chatgpt, asFile, T0, DAY } = require('./shapes.js');

const ROOT = path.join(__dirname, '..');
const text = (f, name) => { const x = f.files.find((y) => y.name === f.folder + '/' + name); return x && typeof x.data === 'string' ? x.data : null; };
const names = (f) => f.files.map((x) => x.name.slice(f.folder.length + 1));
const wait = () => new Promise((r) => setTimeout(r, 0));

function twoChats() {
  return [chatgpt({ id: 'g1', title: 'Garden', start: T0, models: ['gpt-4o'], words: 'tomato seedlings' }),
    chatgpt({ id: 'p1', title: 'Private', start: T0 + DAY, models: ['gpt-4o'], words: 'PRIVATE secret words' })];
}
async function opened(convs, name) {
  const s = screen();
  await s.ui.loadFiles([asFile(convs || twoChats(), name || 'conversations.json')]);
  await s.S.loaded.hashing;
  return s;
}
const keyOf = (s, title) => s.S.loaded.conversations.find((c) => c.title === title).key;
function locatorOf(lib, word) {
  const m = GF.libraryMessages(lib).byLocator;
  return Object.keys(m).find((k) => m[k].body.includes(word));
}
const leaving = (s) => { let warned = false; s.window.listeners.beforeunload({ preventDefault() { warned = true; }, set returnValue(v) { warned = true; } }); return warned; };
const saveOn = (s) => !s.get('save-book').disabled && !s.get('save-folder-early').disabled;

/* ------------------------------------------------------------------ a saved folder waiting for its export */

/* A folder saved for "Wren" from conversations.json, with the export left out, as when it is too large. */
async function folderWithoutExport() {
  const s = await opened();
  s.get('being-name').value = 'Wren'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  const f = await C.saveFolder(Object.assign(s.ui.libOptions(), { largeLimit: 1 }));
  assert.equal(f.originalIncluded, false);
  return new File([f.blob], f.zipName);
}

test('a folder waiting for its export does not take a different file: nothing on screen changes and saving stays off', async () => {
  const zip = await folderWithoutExport();
  const t = screen();
  await t.ui.openSaved(zip);
  assert.ok(t.S.pendingRestore);
  assert.equal(saveOn(t), false);
  const waitingStatus = t.get('load-status').textContent;
  assert.match(waitingStatus, /Choose the export file: conversations\.json/);
  const other = asFile([chatgpt({ id: 'x9', title: 'Different', start: T0, models: ['gpt-4o'], words: 'OTHER words' })], 'different.json');
  await t.ui.loadFiles([other]);
  assert.equal(t.S.loaded, null, 'the different file is not opened');
  assert.ok(t.S.pendingRestore, 'the folder still waits');
  assert.equal(saveOn(t), false, 'saving stays off');
  assert.equal(t.get('being-name').value, 'Wren');
  assert.match(t.get('load-status').textContent, /not the same export file.*still waiting for its export: conversations\.json/);
  assert.equal(await t.ui.saveFolder(), null, 'nothing can be saved');
  // the right file opens the folder with its choices
  await t.ui.loadFiles([asFile(twoChats(), 'conversations.json')]);
  for (let i = 0; i < 50 && !Object.keys(t.S.chosen).length; i++) await wait();
  assert.equal(t.S.pendingRestore, null);
  assert.deepEqual(t.S.loaded.conversations.filter((c) => t.S.chosen[c.key]).map((c) => c.title), ['Garden']);
  assert.equal(saveOn(t), true);
});

/* A folder made from two export files, both kept inside it. */
async function folderWithTwoOriginals() {
  const s = screen();
  await s.ui.loadFiles([asFile([chatgpt({ id: 'a1', title: 'Garden', start: T0, models: ['gpt-4o'], words: 'tomato' })], 'conversations-000.json'),
    asFile([chatgpt({ id: 'b1', title: 'Second', start: T0 + DAY, models: ['gpt-4o'], words: 'second words' })], 'conversations-001.json')]);
  await s.S.loaded.hashing;
  s.get('being-name').value = 'Wren';
  s.ui.setChosen(keyOf(s, 'Second'), true);
  const f = await s.ui.saveFolder();
  assert.equal(f.originalIncluded, true);
  return f;
}

test('a saved folder missing one of its two originals waits for it by name and opens nothing partial', async () => {
  const f = await folderWithTwoOriginals();
  const kept = f.files.filter((x) => x.name !== f.folder + '/Original/conversations-001.json');
  const zip = new File([await C.makeZip(kept)], f.zipName);
  const t = screen();
  await t.ui.openSaved(zip);
  assert.equal(t.S.loaded, null, 'no partial history is opened');
  assert.ok(t.S.pendingRestore);
  assert.equal(saveOn(t), false);
  assert.match(t.get('load-status').textContent, /Choose the export file: conversations-001\.json/);
  assert.doesNotMatch(t.get('load-status').textContent, /conversations-000/);
  // the missing one, chosen on its own, joins the one the folder holds, and the saved choices come back
  await t.ui.loadFiles([asFile([chatgpt({ id: 'b1', title: 'Second', start: T0 + DAY, models: ['gpt-4o'], words: 'second words' })], 'conversations-001.json')]);
  for (let i = 0; i < 50 && !Object.keys(t.S.chosen).length; i++) await wait();
  assert.equal(t.S.loaded.conversations.length, 2);
  assert.deepEqual(t.S.loaded.conversations.filter((c) => t.S.chosen[c.key]).map((c) => c.title), ['Second']);
  assert.equal(saveOn(t), true);
});

test('a saved folder whose original was changed for another readable export opens nothing and leaves the open work as it was', async () => {
  const f = await folderWithTwoOriginals();
  const swapped = asFile([chatgpt({ id: 'z1', title: 'Swapped', start: T0, models: ['gpt-4o'], words: 'SWAPPED words' })], 'conversations-001.json');
  const files = f.files.map((x) => x.name === f.folder + '/Original/conversations-001.json' ? Object.assign({}, x, { data: swapped }) : x);
  const zip = new File([await C.makeZip(files)], f.zipName);
  const s = await opened();
  s.get('being-name').value = 'Mine';
  await s.ui.openSaved(zip);
  assert.equal(s.S.loadedName, 'conversations.json', 'the open history stays');
  assert.equal(s.get('being-name').value, 'Mine');
  assert.ok(!s.S.loaded.conversations.some((c) => c.title === 'Swapped'));
  assert.match(s.get('alert-text').textContent, /could not be opened: This saved folder could not be read/);
});

/* ------------------------------------------------------------------ a held-back document and a check that fails */

async function saveAllHomes(s) {
  s.S.movingIn.homes = { nook: true, openWebUI: true, chatApp: true };
  s.ui.renderMoving();
  const f = await s.ui.saveMoving();
  assert.ok(f, 'saved');
  return f;
}
const HOME_COPIES = ['For the Nook/Chamber/Codex.md', 'For Open WebUI/Going further/Codex.md', 'For a chat app/Going further/Codex.md'];

test('checking again a document held back from the homes never returns it; the steward putting its text in again does', async () => {
  const s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true); s.ui.setChosen(keyOf(s, 'Private'), true);
  s.ui.goStep('further');
  const priv = locatorOf(s.S.library, 'Answer 0 PRIVATE'), garden = locatorOf(s.S.library, 'Answer 0 tomato');
  GF.setMaker(s.S.further, 'codex', 'archivist');
  GF.setText(s.S.further, 'codex', 'Codex\n\nQUOTE\nAnswer 0 PRIVATE secret words\nLocator: ' + priv + '\nEND QUOTE\n', s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  s.ui.setChosen(keyOf(s, 'Private'), false);
  s.ui.goStep('further');
  assert.deepEqual(s.ui.hasNow().further, []);
  // "Check the quotes": the Locator now names no message in the Library
  const ch = GF.runCheck(s.S.further, 'codex', s.S.library);
  assert.equal(ch.noLocator, 1);
  assert.ok(GF.checkOf(s.S.further.docs.codex), 'the check result shows on the screen');
  assert.deepEqual(s.ui.hasNow().further, [], 'still held back');
  let f = await saveAllHomes(s);
  for (const h of HOME_COPIES) assert.equal(text(f, h), null, h);
  assert.ok(text(f, 'Going further/Codex.md').includes('PRIVATE'), 'the private folder keeps the draft');
  for (const n of names(f)) if (!n.startsWith('Going further/') && text(f, n) !== null) assert.ok(!text(f, n).includes('PRIVATE'), n);
  // the record keeps it held back when the folder is opened again
  const rec = JSON.parse(text(f, 'Going further/going-further.json'));
  const back = GF.restore({ file: 'Going further/going-further.json', sha256: C.sha256Bytes(C.utf8Bytes(text(f, 'Going further/going-further.json'))) },
    { 'Going further/going-further.json': text(f, 'Going further/going-further.json') }, s.S.library);
  assert.deepEqual(GF.readyForHomes(back, s.S.library), []);
  assert.ok(rec.docs.codex);
  // (pass 4) removing the failed quote leaves a clean check, and it still stays out
  GF.removeFailedIn(s.S.further, 'codex', s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  assert.deepEqual(s.ui.hasNow().further, []);
  // the steward puts a text in under this Library: it goes to the homes
  GF.setText(s.S.further, 'codex', 'QUOTE\nAnswer 0 tomato seedlings\nLocator: ' + garden + '\nEND QUOTE\n', s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  assert.deepEqual(s.ui.hasNow().further, ['Codex.md']);
  f = await saveAllHomes(s);
  for (const h of HOME_COPIES) assert.ok(text(f, h), h);
});

test('removing the failed quotes from a held-back document does not return it to the homes', async () => {
  const s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true); s.ui.setChosen(keyOf(s, 'Private'), true);
  s.ui.goStep('further');
  const priv = locatorOf(s.S.library, 'Answer 0 PRIVATE'), garden = locatorOf(s.S.library, 'Answer 0 tomato');
  GF.setMaker(s.S.further, 'codex', 'archivist');
  GF.setText(s.S.further, 'codex', 'QUOTE\nAnswer 0 PRIVATE secret words\nLocator: ' + priv + '\nEND QUOTE\n\nQUOTE\nAnswer 0 tomato seedlings\nLocator: ' + garden + '\nEND QUOTE\n', s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  s.ui.setChosen(keyOf(s, 'Private'), false);
  s.ui.goStep('further');
  GF.runCheck(s.S.further, 'codex', s.S.library);
  assert.deepEqual(s.ui.hasNow().further, []);
  // what is left checks clean, and still stays out (pass 4: a removal is not the steward putting it in again)
  assert.equal(GF.removeFailedIn(s.S.further, 'codex', s.S.library), 1);
  assert.equal(GF.checkOf(s.S.further.docs.codex).notFound + GF.checkOf(s.S.further.docs.codex).noLocator, 0);
  assert.deepEqual(s.ui.hasNow().further, []);
});

test('a document never held back still goes to the homes after a check that finds a fault, as before', async () => {
  const s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('further');
  const garden = locatorOf(s.S.library, 'Answer 0 tomato');
  GF.setMaker(s.S.further, 'codex', 'archivist');
  GF.setText(s.S.further, 'codex', 'QUOTE\nNot said\nLocator: ' + garden + '\nEND QUOTE\n', s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  assert.deepEqual(s.ui.hasNow().further, ['Codex.md']);
});

/* ------------------------------------------------------------------ "Include hidden messages" */

/* One conversation with a hidden message holding `word`. */
function withHidden(id, word) {
  const c = chatgpt({ id, title: 'Hidden ' + id, start: T0, models: ['gpt-4o'], words: 'seen words' });
  c.mapping.h0 = { id: 'h0', parent: 'a0', children: [], message: { id: 'h0', author: { role: 'system' }, create_time: T0 + 500, content: { content_type: 'text', parts: [word] }, metadata: { is_visually_hidden_from_conversation: true }, recipient: 'all' } };
  c.mapping.a0.children.push('h0');
  c.mapping.u9 = { id: 'u9', parent: 'h0', children: [], message: { id: 'u9', author: { role: 'user' }, create_time: T0 + 600, content: { content_type: 'text', parts: ['Last question'] }, metadata: {}, recipient: 'all' } };
  c.mapping.h0.children.push('u9');
  c.current_node = 'u9';
  return c;
}

test('"Include hidden messages" starts off for a newly opened history; a reopened folder brings back its own choice', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile([withHidden('a1', 'FIRST hidden')], 'a.json')]);
  await s.S.loaded.hashing;
  s.get('include-hidden').checked = true; s.get('include-hidden').events.change();
  const first = await s.ui.saveFolder();
  assert.ok(first);
  assert.ok(first.files.some((x) => typeof x.data === 'string' && x.name.includes('/Library/') && x.data.includes('FIRST hidden')));
  await s.ui.loadFiles([asFile([withHidden('b1', 'SECOND hidden')], 'b.json')]);
  await s.S.loaded.hashing;
  assert.equal(s.get('include-hidden').checked, false, 'a new history starts with it off');
  const f = await s.ui.saveFolder();
  assert.ok(!f.files.some((x) => typeof x.data === 'string' && x.data.includes('SECOND hidden')), 'no hidden words in the second Library');
  // the first folder, opened again, has it on
  await s.ui.openSaved(new File([first.blob], first.zipName));
  assert.equal(s.S.loadedName, 'a.json');
  assert.equal(s.get('include-hidden').checked, true);
});

/* ------------------------------------------------------------------ work not yet in a saved folder */

test('after a save, a change of the names, the hidden-messages choice or the homes ticked is unsaved work', async () => {
  for (const change of ['being', 'steward', 'hidden', 'home']) {
    const s = await opened();
    s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
    s.ui.setChosen(keyOf(s, 'Garden'), true);
    assert.ok(await s.ui.saveFolder());
    assert.equal(leaving(s), false, change + ': all saved');
    if (change === 'being') s.get('being-name').value = 'A different name';
    if (change === 'steward') s.get('steward-name').value = 'Someone else';
    if (change === 'hidden') { s.get('include-hidden').checked = true; s.get('include-hidden').events.change(); }
    if (change === 'home') { s.S.movingIn.homes.nook = true; s.ui.renderMoving(); }
    assert.equal(leaving(s), true, change + ': the leave-page warning');
    assert.match(s.ui.unsavedLine(), /^Not in a saved folder: /, change);
    // another file asks first
    const asked = [];
    const p = s.ui.loadFiles([asFile([chatgpt({ id: 'n1', title: 'New', start: T0, models: ['gpt-4o'] })], 'new.json')]);
    for (let i = 0; i < 200 && !s.get('ask-replace').open; i++) await wait();
    asked.push(!!s.get('ask-replace').open);
    if (s.get('ask-replace').open) s.get('ask-keep').events.click();
    assert.equal(await p, false, change + ': the new file waits for the answer');
    assert.deepEqual(asked, [true]);
    // saving again clears it
    assert.ok(await s.ui.saveFolder());
    assert.equal(leaving(s), false, change + ': saved again');
  }
});

test('a reopened saved folder holds no unsaved work, names, hidden-messages choice and homes included', async () => {
  const s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.get('include-hidden').checked = true;
  s.S.movingIn.homes.openWebUI = true;
  const f = await s.ui.saveFolder();
  const t = screen();
  await t.ui.openSaved(new File([f.blob], f.zipName));
  assert.equal(t.get('being-name').value, 'Sol');
  assert.equal(leaving(t), false);
  assert.equal(t.ui.unsavedLine(), '');
});

/* ------------------------------------------------------------------ the quote checker */

test('a QUOTE block with no words is a block that could not be read, never a quote word for word', async () => {
  const s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('further');
  const loc = locatorOf(s.S.library, 'Answer 0 tomato');
  for (const empty of ['QUOTE\n\nLocator: ' + loc + '\nEND QUOTE\n', 'QUOTE\n   \nLocator: ' + loc + '\nEND QUOTE\n', 'QUOTE\nLocator: ' + loc + '\nEND QUOTE\n']) {
    const ch = GF.checkText(empty, s.S.library);
    assert.equal(ch.exact, 0, JSON.stringify(empty));
    assert.equal(ch.quotes.length, 0);
    assert.equal(ch.unreadable, 1);
  }
});

test('the steward\'s own line does not pass as the companion\'s quote', async () => {
  const s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('further');
  const mine = locatorOf(s.S.library, 'Question 0 tomato'), theirs = locatorOf(s.S.library, 'Answer 0 tomato');
  const doc = 'QUOTE\nQuestion 0 tomato seedlings\nLocator: ' + mine + '\nEND QUOTE\n\nQUOTE\nAnswer 0 tomato seedlings\nLocator: ' + theirs + '\nEND QUOTE\n';
  for (const [id, maker] of [['index', 'being'], ['index', 'archivist'], ['lifeMap', 'being'], ['lifeMap', 'archivist'], ['codex', 'being']]) {
    GF.setMaker(s.S.further, id, maker);
    GF.setText(s.S.further, id, doc, s.S.library);
    const ch = GF.runCheck(s.S.further, id, s.S.library);
    assert.equal(ch.exact, 1, id + ' ' + maker);
    assert.equal(ch.notFound, 1, id + ' ' + maker);
    assert.equal(GF.failed(ch)[0].locator, mine);
  }
});

/* ------------------------------------------------------------------ file names that open on every system */

const CON = require('../src/console.js');
const folded = (list) => list.map((n) => n.normalize('NFC').toLowerCase());

test('names that differ only in upper and lower case get paths of their own in the ZIP, and reopen to their records', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile([chatgpt({ id: 'u1', title: 'Upper', start: T0, models: ['gpt-4o'], words: 'upper words' })], 'Conversations.json'),
    asFile([chatgpt({ id: 'l1', title: 'Lower', start: T0 + DAY, models: ['gpt-4o'], words: 'lower words' })], 'conversations.json')]);
  await s.S.loaded.hashing;
  s.ui.setChosen(keyOf(s, 'Lower'), true);
  const f = await s.ui.saveFolder();
  const orig = names(f).filter((n) => n.startsWith('Original/'));
  assert.equal(orig.length, 2);
  assert.equal(new Set(folded(names(f))).size, names(f).length, 'every path is its own without regard to case');
  assert.deepEqual(f.record.given.map((g) => g.name), ['Conversations.json', 'conversations.json'], 'the names as given are kept in the record');
  const t = screen();
  await t.ui.openSaved(new File([f.blob], f.zipName));
  for (let i = 0; i < 50 && !Object.keys(t.S.chosen).length; i++) await wait();
  assert.equal(t.S.loaded.conversations.length, 2);
  assert.deepEqual(t.S.loaded.conversations.filter((c) => t.S.chosen[c.key]).map((c) => c.title), ['Lower']);
});

test('other documents whose names differ only in case are saved under names of their own', () => {
  const st = CON.newState();
  const u8 = (x) => new TextEncoder().encode(x);
  assert.equal(CON.addDoc(st, 'Letters.txt', u8('one')), null);
  assert.equal(CON.addDoc(st, 'letters.txt', u8('two')), null);
  assert.equal(CON.addDoc(st, 'ANSWER FROM THE OLD HOME.md', u8('three')), null);
  const n = CON.docNames(st);
  assert.equal(n[0], 'Letters.txt', 'the first keeps its name');
  assert.equal(new Set(folded(n.concat(['Answer from the old home.md']))).size, 4);
});

test('Windows device names with superscript digits get the safe ending the ordinary ones get', () => {
  for (const [given, out] of [['COM¹', 'COM¹_'], ['lpt².txt', 'lpt²_.txt'], ['COM³.tar.gz', 'COM³_.tar.gz'], ['LPT¹', 'LPT¹_'], ['CON', 'CON_'], ['COM1.txt', 'COM1_.txt']])
    assert.equal(C.safeName(given, 'Being'), out, JSON.stringify(given));
  assert.equal(C.safeName('COM¹x', 'Being'), 'COM¹x', 'a longer name is not a device name');
});

test('direction-control characters leave file names; a name with nothing visible left falls back as an empty one does', () => {
  assert.equal(C.safeName('Sol‮txt.exe', 'Being'), 'Soltxt.exe');
  assert.equal(C.safeName('⁧Noor⁩ ‏', 'Being'), 'Noor');
  for (const blank of ['​​', '​ ​', 'ㅤ', '⠀⠀', '‮', '⁠﻿'])
    assert.equal(C.safeName(blank, 'Being'), 'Being', JSON.stringify(blank));
  // joiners inside a name are kept: they make one picture of several
  assert.equal(C.safeName('Sol \u{1F469}‍\u{1F467}', 'Being'), 'Sol \u{1F469}‍\u{1F467}');
});

/* ------------------------------------------------------------------ saying only what is so */

/* Runs the script of a saved page (Next volume.html, Walk.html) against a small stand-in for the browser, with storage
   that can be read but refuses writes after `writes` of them. Returns the elements by id. */
function runPageScript(html, writes) {
  const vm = require('vm');
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const els = {};
  const mk = (attrs) => ({ hidden: true, disabled: false, textContent: '', attrs: attrs || {}, events: {},
    getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(n, fn) { this.events[n] = fn; }, querySelector() { return mk(); }, focus() {} });
  const bodyAttrs = {};
  /<body([^>]*)>/.exec(html)[1].replace(/([\w-]+)="([^"]*)"/g, (m, k, v) => { bodyAttrs[k] = v; });
  const count = (re) => (html.match(re) || []).length;
  const vols = Array.from({ length: count(/<section class="vol[ "]/g) }, () => mk());
  const listId = html.includes('id="nv-list"') ? '#nv-list button' : '#walk-all-list button';
  const items = Array.from({ length: vols.length }, (x, i) => mk({ 'data-label': 'Volume ' + (i + 1) }));
  const document = { body: mk(bodyAttrs), getElementById(id) { return els[id] || (els[id] = mk()); },
    querySelectorAll(q) { return q === 'section.vol' ? vols : q === listId ? items : []; } };
  let left = writes, data = {};
  const localStorage = { getItem(k) { return k in data ? data[k] : null; }, setItem(k, v) { if (left-- <= 0) throw new Error('QuotaExceededError'); data[k] = String(v); }, removeItem(k) { delete data[k]; } };
  vm.runInNewContext(script, { document, window: { localStorage }, navigator: {} });
  return new Proxy(els, { get: (o, id) => document.getElementById(id) });
}

test('Next volume.html and Walk.html say the place is kept only when the browser keeps it', async () => {
  const HB = require('../src/handbook.js');
  const W = require('../src/walk.js');
  const s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true); s.ui.setChosen(keyOf(s, 'Private'), true);
  const lib = C.makeLibrary(s.S.loaded.conversations, Object.assign(s.ui.libOptions(), { volumeSize: 300 }));
  assert.ok(lib.volumes.length > 1);
  const next = HB.nextHtml({ home: 'chatApp', ai: 'Sol', folderId: 'f', timeZone: lib.timeZone, volumes: HB.volumesOf(lib) });
  const walk = W.files({ home: 'chatApp', ai: 'Sol', folderId: 'f', volumes: lib.volumes.map((v) => ({ number: v.number, files: [{ name: v.fileName, text: v.text }] })) }).find((x) => /Walk\.html$/.test(x.name)).data;
  for (const [page, kept, notKept, next_] of [[next, 'nv-kept', 'nv-not-kept', 'nv-next'], [walk, 'walk-kept', 'walk-not-kept', 'walk-next']]) {
    // storage that reads but never writes
    let els = runPageScript(page, 0);
    assert.equal(els[kept].hidden, true, kept + ' shown though nothing can be written');
    assert.equal(els[notKept].hidden, false);
    // storage that takes the first writes, then refuses: the line changes when a write fails
    els = runPageScript(page, 2);
    assert.equal(els[kept].hidden, false);
    for (let i = 0; i < 3; i++) els[next_].events.click();
    assert.equal(els[kept].hidden, true, kept + ' after a refused write');
    assert.equal(els[notKept].hidden, false);
    // storage that works
    els = runPageScript(page, 100);
    els[next_].events.click();
    assert.equal(els[kept].hidden, false);
    assert.equal(els[notKept].hidden, true);
  }
});

test('the Guide\'s Moving in drawing says what each home\'s folder holds and when, as the saved folders do', async () => {
  const guide = fs.readFileSync(path.join(ROOT, 'src', 'guide-body.html'), 'utf8');
  const g12 = guide.slice(guide.indexOf('<section aria-labelledby="g12">'), guide.indexOf('</section>', guide.indexOf('<section aria-labelledby="g12">')));
  assert.doesNotMatch(g12, /Every home's folder also holds/);
  assert.match(g12, /With a Library, each home's folder also holds Walk\.html, Walk\.txt and Next volume\.html; with a Console, Passport\.md and Where each line came from\.md\./);
  const homes = ['For the Nook/', 'For Open WebUI/', 'For a chat app/'];
  const build = async (console_) => {
    const s = await opened([chatgpt({ id: 'g1', title: 'Garden', start: T0, models: ['gpt-4o', 'gpt-4o'] })]);
    s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
    if (console_) { s.ui.goStep('console'); assert.equal(await s.ui.makeConsole(), true); }
    return saveAllHomes(s);
  };
  for (const withConsole of [false, true]) {
    const n = names(await build(withConsole));
    for (const h of homes) {
      for (const x of ['Walk.html', 'Walk.txt', 'Next volume.html']) assert.ok(n.includes(h + x), h + x);
      for (const x of ['Passport.md', 'Where each line came from.md']) assert.equal(n.includes(h + x), withConsole, h + x);
      assert.ok(!n.includes(h + "Steward's Handbook.html"));
    }
    assert.ok(n.includes("Steward's Handbook.html"), 'the Handbook sits at the top of the folder');
  }
});
