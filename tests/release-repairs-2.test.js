'use strict';
/* Tests added before the first public release, second set: faults found by trying the page. Each test failed before its fix. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const CON = require('../src/console.js');
const GF = require('../src/further.js');
const { screen, chatgpt, asFile, openingAnyway, T0, DAY } = require('./shapes.js');

const ROOT = path.join(__dirname, '..');
const text = (f, name) => { const x = f.files.find((y) => y.name === f.folder + '/' + name); return x && typeof x.data === 'string' ? x.data : null; };
const names = (f) => f.files.map((x) => x.name.slice(f.folder.length + 1));

/* Two conversations, "Garden" and "Private", in one ChatGPT export. */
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
async function saveAllHomes(s) {
  s.S.movingIn.homes = { nook: true, openWebUI: true, chatApp: true };
  s.ui.renderMoving();
  const f = await s.ui.saveMoving();
  assert.ok(f, 'saved');
  return f;
}

/* ------------------------------------------------------------------ 1. Going further and a changed selection */

test('a Going further document made from a conversation later left out stays out of every home folder, its check cleared', async () => {
  const s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true); s.ui.setChosen(keyOf(s, 'Private'), true);
  s.ui.goStep('further');
  const loc = locatorOf(s.S.library, 'Answer 0 PRIVATE');
  assert.ok(loc);
  GF.setMaker(s.S.further, 'codex', 'archivist');
  GF.setText(s.S.further, 'codex', 'Codex\n\nQUOTE\nAnswer 0 PRIVATE secret words\nLocator: ' + loc + '\nEND QUOTE\n', s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  assert.equal(s.S.further.docs.codex.check.exact, 1);
  // the steward changes their mind
  s.ui.setChosen(keyOf(s, 'Private'), false);
  const f = await saveAllHomes(s);
  for (const n of names(f)) {
    const t = text(f, n);
    if (n.startsWith('Going further/')) continue; // the private saved folder keeps the draft
    if (t !== null) assert.ok(!t.includes('PRIVATE'), n + ' holds the left-out words');
  }
  for (const h of ['For the Nook/Chamber/Codex.md', 'For Open WebUI/Going further/Codex.md', 'For a chat app/Going further/Codex.md']) assert.equal(text(f, h), null, h);
  const rec = JSON.parse(text(f, 'Going further/going-further.json'));
  assert.equal(rec.docs.codex.check, null, 'the old check result is cleared');
  assert.equal(rec.docs.codex.needsReview, true);
  assert.match(text(f, 'Going further/Codex.md'), /^Made by another AI, as archivist\. Quotes not checked/);
  // the screen says the document changed since its check, and it is not listed for the homes
  s.ui.goStep('further');
  assert.deepEqual(s.ui.hasNow().further, []);
  assert.equal(GF.checkOf(s.S.further.docs.codex), null, 'the screen shows no check result for it');
  // the steward looks again: a check on this Library never brings it back to the homes (pass 4); only
  // putting its text in again under this Library does
  GF.runCheck(s.S.further, 'codex', s.S.library);
  assert.equal(s.S.further.docs.codex.needsReview, true);
  assert.deepEqual(s.ui.hasNow().further, []);
  GF.setText(s.S.further, 'codex', 'Codex\n', s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  assert.deepEqual(s.ui.hasNow().further, ['Codex.md']);
});

test('a Going further document whose Library did not change goes to the homes as before', async () => {
  const s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('further');
  const loc = locatorOf(s.S.library, 'Answer 0 tomato');
  GF.setMaker(s.S.further, 'codex', 'archivist');
  GF.setText(s.S.further, 'codex', 'QUOTE\nAnswer 0 tomato seedlings\nLocator: ' + loc + '\nEND QUOTE\n', s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  // a change and a change back: the same Library
  s.ui.setChosen(keyOf(s, 'Private'), true); s.ui.setChosen(keyOf(s, 'Private'), false);
  const f = await saveAllHomes(s);
  assert.ok(text(f, 'For a chat app/Going further/Codex.md'));
  assert.match(text(f, 'For a chat app/Going further/Codex.md'), /1 quote: 1 word for word/);
  const rec = JSON.parse(text(f, 'Going further/going-further.json'));
  assert.equal(rec.docs.codex.check.exact, 1);
  assert.ok(!rec.docs.codex.needsReview);
});

/* ------------------------------------------------------------------ 2. Reopening with the files in another order */

test('reopening with two same-named export files given in the other order puts back the conversation that was chosen', async () => {
  const garden = chatgpt({ id: 'c1', title: 'Garden', start: T0, models: ['gpt-4o'], words: 'tomato seedlings' });
  const priv = chatgpt({ id: 'c1', title: 'PRIVATE', start: T0, models: ['gpt-4o'], words: 'PRIVATE secret words' });
  const fa = asFile([garden], 'conversations.json'), fb = asFile([priv], 'conversations.json');
  const s = screen();
  await s.ui.loadFiles([fa, fb]);
  await s.S.loaded.hashing;
  assert.equal(s.S.loaded.conversations.length, 2);
  s.ui.setChosen(s.S.loaded.conversations.find((c) => c.title === 'Garden').key, true);
  // the originals are left out of the folder, as when they are too large
  const f = await C.saveFolder(Object.assign(s.ui.libOptions(), { largeLimit: 1 }));
  assert.equal(f.originalIncluded, false);
  const t = screen();
  await t.ui.openSaved(new File([f.blob], f.zipName));
  assert.ok(t.S.pendingRestore, 'the folder waits for its export');
  await t.ui.loadFiles([asFile([priv], 'conversations.json'), asFile([garden], 'conversations.json')]);
  await t.S.loaded.hashing;
  for (let i = 0; i < 50 && !Object.keys(t.S.chosen).length; i++) await new Promise((r) => setTimeout(r, 10));
  const chosen = t.S.loaded.conversations.filter((c) => t.S.chosen[c.key]).map((c) => c.title);
  assert.deepEqual(chosen, ['Garden']);
  const lib = C.makeLibrary(t.S.loaded.conversations, t.ui.libOptions());
  assert.ok(!lib.volumes.some((v) => v.text.includes('PRIVATE')), 'the Library holds only the chosen conversation');
});

/* ------------------------------------------------------------------ 3. A second history starts clean */

const zipHas = (f, word) => f.files.some((x) => typeof x.data === 'string' && x.data.includes(word)) || f.folder.includes(word) || f.zipName.includes(word);

test('opening a second history leaves the first one\'s names, pasted text and ticks behind', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile([chatgpt({ id: 'a1', title: 'First', start: T0, models: ['gpt-4o'] })], 'a.json')]);
  s.get('being-name').value = 'Quillon'; s.get('steward-name').value = 'Ardith';
  s.get('ta-mem').value = 'Quillon remembers the lighthouse';
  // the names typed are work not yet in a saved folder, so the new file asks first: answered "Open"
  await openingAnyway(s, s.ui.loadFiles([asFile([chatgpt({ id: 'b1', title: 'Second', start: T0, models: ['gpt-4o'] })], 'b.json')]));
  await s.S.loaded.hashing;
  const f = await s.ui.saveFolder();
  assert.ok(f);
  assert.ok(!zipHas(f, 'Quillon'), 'the first companion\'s name or memory is in the second folder');
  assert.ok(!zipHas(f, 'Ardith'));
});

test('notes prepared before any history is open are kept for the first one', async () => {
  const s = screen();
  s.get('being-name').value = 'Quillon';
  s.get('ta-mem').value = 'Quillon remembers the lighthouse';
  await s.ui.loadFiles([asFile([chatgpt({ id: 'a1', title: 'First', start: T0, models: ['gpt-4o'] })], 'a.json')]);
  await s.S.loaded.hashing;
  const f = await s.ui.saveFolder();
  assert.ok(zipHas(f, 'Quillon remembers the lighthouse'));
  assert.match(f.zipName, /Quillon/);
});

test('a real file opened while the made-up example is open leaves the example\'s names behind', async () => {
  const s = screen();
  await s.ui.openExample();
  s.ui.goStep('console'); s.ui.goStep('further');
  assert.equal(s.get('being-name').value, 'Juniper');
  await s.ui.loadFiles([asFile([chatgpt({ id: 'r1', title: 'Mine', start: T0, models: ['gpt-4o'] })], 'mine.json')]);
  await s.S.loaded.hashing;
  assert.equal(s.S.example, null);
  const f = await s.ui.saveFolder();
  assert.ok(!zipHas(f, 'Juniper') && !zipHas(f, 'Sam,'), 'the example\'s names');
  assert.equal(s.get('being-name').value, '');
});

test('notes prepared before the example was opened come back when a real file is opened from it', async () => {
  const s = screen();
  s.get('ta-mem').value = 'Prepared ahead';
  await s.ui.openExample();
  assert.equal(s.get('ta-mem').value, '');
  await s.ui.loadFiles([asFile([chatgpt({ id: 'r1', title: 'Mine', start: T0, models: ['gpt-4o'] })], 'mine.json')]);
  assert.equal(s.get('ta-mem').value, 'Prepared ahead');
});

test('pasted text not in a saved folder is asked about before a second history replaces it; saved text is not', async () => {
  const s = screen();
  const asked = [];
  let answer = false;
  s.window.confirm = (q) => { asked.push(q); return answer; };
  await s.ui.loadFiles([asFile([chatgpt({ id: 'a1', title: 'First', start: T0, models: ['gpt-4o'] })], 'a.json')]);
  s.get('ta-mem').value = 'Not saved yet';
  assert.equal(await s.ui.loadFiles([asFile([chatgpt({ id: 'b1', title: 'Second', start: T0, models: ['gpt-4o'] })], 'b.json')]), false);
  assert.equal(asked.length, 1);
  assert.equal(s.S.loadedName, 'a.json');
  assert.equal(s.get('ta-mem').value, 'Not saved yet');
  await s.S.loaded.hashing;
  assert.ok(await s.ui.saveFolder());
  answer = false;
  assert.equal(await s.ui.loadFiles([asFile([chatgpt({ id: 'b1', title: 'Second', start: T0, models: ['gpt-4o'] })], 'b.json')]), true);
  assert.equal(asked.length, 1, 'saved text is not asked about');
  assert.equal(s.get('ta-mem').value, '');
});

/* ------------------------------------------------------------------ 4. The Console you already have */

async function exampleMoving() {
  const s = screen();
  await s.ui.openExample();
  s.ui.goStep('moving');
  if (s.S.example.movingReady) await s.S.example.movingReady;
  s.ui.renderMoving();
  await s.S.loaded.hashing;
  return s;
}

test('a pasted Console is kept at once: a save straight after the paste holds it', async () => {
  const s = await exampleMoving();
  s.S.console.mode = 'own';
  s.get('con-own-text').value = 'My own Console, pasted.';
  s.get('con-own-text').events.input();
  const f = await saveAllHomes(s);
  assert.equal(text(f, 'Console/Console.md'), 'My own Console, pasted.');
  assert.equal(text(f, 'For Open WebUI/System prompt.txt'), 'My own Console, pasted.');
});

test('"I already have a Console" with its box empty sends no Console, not the one made earlier', async () => {
  const s = await exampleMoving();
  assert.ok(s.S.console.made, 'the example has a made Console');
  s.S.console.mode = 'own';
  const f = await saveAllHomes(s);
  for (const n of ['For Open WebUI/System prompt.txt', 'For the Nook/memory/console.md', 'For a chat app/Console (1500).txt', 'For a chat app/Console (5000).txt', 'Console/Console.md', 'Passport.md'])
    assert.equal(text(f, n), null, n);
  assert.equal(s.ui.hasNow().console, false);
  // going back to "Make a Console here" brings the made one back
  s.S.console.mode = 'make';
  const g = await saveAllHomes(s);
  assert.ok(text(g, 'For Open WebUI/System prompt.txt'));
});

/* ------------------------------------------------------------------ 5. Saved means saved */

const leaving = (s) => { let warned = false; s.window.listeners.beforeunload({ preventDefault() { warned = true; }, set returnValue(v) { warned = true; } }); return warned; };

test('an edit made while a save is running stays unsaved; the leave-page warning comes only for unsaved work', async () => {
  const s = await opened();
  assert.equal(leaving(s), false, 'a file open with nothing done: no warning');
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  assert.equal(leaving(s), true, 'a change of the conversations chosen is unsaved work');
  assert.match(s.ui.unsavedLine(), /the choice of conversations/);
  let f = await s.ui.saveFolder();
  assert.ok(f);
  assert.equal(leaving(s), false, 'all saved');
  assert.equal(s.ui.unsavedLine(), '');
  // an edit while the save runs
  const p = s.ui.saveFolder();
  for (let i = 0; i < 200 && !/^Copying the original/.test(s.get('save-status').textContent); i++) await new Promise((r) => setTimeout(r, 0));
  assert.match(s.get('save-status').textContent, /^Copying the original/);
  GF.setReply(s.S.further, 'codex', 0, 'A reply typed while the save runs');
  f = await p;
  assert.equal(text(f, 'Going further/going-further.json'), null, 'the edit is not in the ZIP');
  assert.equal(leaving(s), true, 'the edit made during the save is unsaved');
});

test('pasted text not in a saved folder brings the leave-page warning', async () => {
  const s = screen();
  assert.equal(leaving(s), false);
  s.get('ta-mem').value = 'Some memory';
  assert.equal(leaving(s), true);
});

/* ------------------------------------------------------------------ 7 to 10. The Passport and the Console say true things */

/* One conversation whose first reply has another version: REJECTED, made first, and KEPT, the one the export keeps. */
async function madeConsole(opts) {
  const conv = chatgpt({ id: 'm1', title: 'Models', start: T0, models: ['KEPT-model', 'KEPT-model'], branchModel: 'REJECTED-model' });
  const s = await opened([conv]);
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Models'), true);
  s.ui.goStep('console');
  if (opts && opts.home) s.ui.chooseConHome(opts.home);
  assert.equal(await s.ui.makeConsole(), true);
  return s;
}

test('the Passport and the Console name the model of a kept reply, never of a version left out', async () => {
  const s = await madeConsole();
  const f = await saveAllHomes(s);
  const pass = text(f, 'Passport.md'), con = text(f, 'Console/Console.md'), owui = text(f, 'For Open WebUI/System prompt.txt');
  for (const [n, t] of [['Passport.md', pass], ['Console.md', con], ['System prompt.txt', owui]]) {
    assert.ok(t, n);
    assert.ok(!t.includes('REJECTED-model'), n + ' names the model of a version left out');
  }
  assert.ok(pass.includes('KEPT-model'));
});

test('the Passport gives no move date nobody supplied; the date the folder was made stays', async () => {
  const s = await madeConsole();
  // a Life Map's chapters turn on the Passport's dates
  GF.setMaker(s.S.further, 'lifeMap', 'archivist');
  GF.setText(s.S.further, 'lifeMap', '# Life Map\n\n## Chapter 1: The start (2025)\n\nWords.\n', s.S.library);
  const f = await saveAllHomes(s);
  const pass = text(f, 'Passport.md');
  assert.match(pass, /Preservation Date/);
  assert.doesNotMatch(pass, /Most Recent Continuity Transfer/);
  assert.equal(JSON.parse(text(f, 'passport.json')).known.moveDate, undefined);
});

test('console.json says which home each saved copy of the Console is for', async () => {
  const s = await madeConsole({ home: 'openwebui' });
  const f = await saveAllHomes(s);
  const j = JSON.parse(text(f, 'Console/console.json'));
  assert.equal(j.goesTo, undefined, 'no single "goesTo" beside copies made for other homes');
  assert.match(text(f, 'Console/Console.md'), /a chat app/);
  assert.deepEqual(j.copies.map((c) => [c.home, c.folder || c.files.join(',')]), [
    ['chatapp', 'Console/Console.md,Console/Console (5000).txt,Console/Console (1500).txt'],
    ['nook', 'For the Nook/'], ['openwebui', 'For Open WebUI/'], ['chatapp', 'For a chat app/']]);
  assert.equal(j.shownOnScreenFor, 'openwebui');
});

test('two versions of one conversation, both kept, get their own Open WebUI chat and message ids', async () => {
  const a = chatgpt({ id: 'c1', title: 'One', start: T0, models: ['gpt-4o'], words: 'first' });
  const b = chatgpt({ id: 'c1', title: 'One', start: T0, models: ['gpt-4o'], words: 'second' });
  const s = screen();
  await s.ui.loadFiles([asFile([a], 'a.json'), asFile([b], 'b.json')]);
  await s.S.loaded.hashing;
  assert.equal(s.S.loaded.conversations.length, 2);
  s.S.loaded.conversations.forEach((c) => s.ui.setChosen(c.key, true));
  const lib = C.makeLibrary(s.S.loaded.conversations, s.ui.libOptions());
  const chats = JSON.parse(C.makeOpenWebUI(lib, s.S.loaded.conversations, s.ui.libOptions()).json);
  assert.equal(chats.length, 2);
  assert.notEqual(chats[0].id, chats[1].id);
  const ids = chats.flatMap((c) => Object.keys(c.chat.history.messages));
  assert.equal(new Set(ids).size, ids.length, 'message ids');
});

/* ------------------------------------------------------------------ 11 to 14. The quote checker, Next volume */

async function oneChatLib() {
  const s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('further');
  return { s, lib: s.S.library, loc: locatorOf(s.S.library, 'Answer 0 tomato') };
}

test('a QUOTE block missing its Locator is read only to its own END QUOTE; removal leaves it, the heading and the good quote', async () => {
  const { s, lib, loc } = await oneChatLib();
  const doc = 'QUOTE\nWords with no Locator.\nEND QUOTE\n\n## A heading\n\nQUOTE\nAnswer 0 tomato seedlings\nLocator: ' + loc + '\nEND QUOTE\n';
  const ch = GF.checkText(doc, lib);
  assert.equal(ch.quotes.length, 1);
  assert.equal(ch.exact, 1);
  assert.equal(ch.unreadable, 1);
  GF.setMaker(s.S.further, 'codex', 'archivist');
  GF.setText(s.S.further, 'codex', doc, lib);
  GF.runCheck(s.S.further, 'codex', lib);
  assert.equal(GF.removeFailedIn(s.S.further, 'codex', lib), 0);
  assert.equal(s.S.further.docs.codex.text, doc, 'nothing removed');
  // a failed quote between two good ones: only it goes
  const bad = 'QUOTE\nNot said anywhere.\nLocator: ' + loc + '\nEND QUOTE\n';
  const good = 'QUOTE\nAnswer 0 tomato seedlings\nLocator: ' + loc + '\nEND QUOTE\n';
  const r = GF.removeFailed(good + '\n## H\n\n' + bad + 'QUOTE\nbroken\n\n' + good, GF.checkText(good + '\n## H\n\n' + bad + 'QUOTE\nbroken\n\n' + good, lib));
  assert.equal(r.removed, 1);
  assert.equal(r.text, good + '\n## H\n\n' + 'QUOTE\nbroken\n\n' + good);
});

test('the saved result carries unreadable blocks and missing references, as the screen does', async () => {
  const { s, lib, loc } = await oneChatLib();
  const doc = 'QUOTE\nAnswer 0 tomato seedlings\nLocator: ' + loc + '\nEND QUOTE\n\nQUOTE\nNo Locator here.\nEND QUOTE\n\nSee V009 C0009 M0009 id:nothing.\n';
  GF.setMaker(s.S.further, 'codex', 'archivist');
  GF.setText(s.S.further, 'codex', doc, lib);
  GF.runCheck(s.S.further, 'codex', lib);
  const screenLines = GF.report(s.S.further.docs.codex.check);
  const head = GF.fileText(s.S.further, 'codex', { ai: 'Sol', you: 'Ana' }, lib, false).split('\n')[0];
  assert.ok(screenLines.some((l) => /could not be read/.test(l)));
  assert.match(head, /1 QUOTE blocks could not be read/);
  assert.match(head, /name no message in the Library: V009 C0009 M0009 id:nothing/);
  const rec = JSON.parse(GF.recordJson(s.S.further, lib));
  assert.match(rec.docs.codex.check.summary, /could not be read/);
  // a document with only an unreadable block does not say "No quotes." alone
  GF.setText(s.S.further, 'codex', 'QUOTE\nNo Locator here.\nEND QUOTE\n', lib);
  GF.runCheck(s.S.further, 'codex', lib);
  assert.match(GF.fileText(s.S.further, 'codex', { ai: 'Sol', you: 'Ana' }, lib, false).split('\n')[0], /could not be read/);
});

test('switching the maker after the document is in keeps the document\'s own author', async () => {
  const { s, lib } = await oneChatLib();
  GF.setMaker(s.S.further, 'codex', 'archivist');
  GF.setText(s.S.further, 'codex', 'Written by an archivist.\n', lib);
  GF.setMaker(s.S.further, 'codex', 'being');
  assert.match(GF.fileText(s.S.further, 'codex', { ai: 'Sol', you: 'Ana' }, lib, false), /^Made by another AI, as archivist\./);
  // it comes back the same from the saved record
  const files = { 'Going further/going-further.json': GF.recordJson(s.S.further, lib) };
  const back = GF.restore({ file: 'Going further/going-further.json', sha256: C.sha256Bytes(C.utf8Bytes(files['Going further/going-further.json'])) }, files, lib);
  assert.match(GF.fileText(back, 'codex', { ai: 'Sol', you: 'Ana' }, lib, false), /^Made by another AI, as archivist\./);
  // a new document pasted after the switch is the new maker's
  GF.setText(s.S.further, 'codex', 'Written by Sol.\n', lib);
  assert.match(GF.fileText(s.S.further, 'codex', { ai: 'Sol', you: 'Ana' }, lib, false), /^Made by Sol itself\./);
});

test('Next volume.html knows a changed Library by its words, as Walk.html does, not by file names', async () => {
  const HB = require('../src/handbook.js');
  const W = require('../src/walk.js');
  const libOf = async (word) => {
    const s = await opened([chatgpt({ id: 'x1', title: 'X', start: T0, models: ['gpt-4o'], words: word })]);
    s.ui.setChosen(keyOf(s, 'X'), true);
    return C.makeLibrary(s.S.loaded.conversations, s.ui.libOptions());
  };
  const a = await libOf('apples'), b = await libOf('pears');
  assert.equal(a.volumes[0].fileName, b.volumes[0].fileName);
  const ed = (lib) => /data-edition="([0-9a-f]+)"/.exec(HB.nextHtml({ home: 'chatApp', ai: 'Sol', folderId: 'f', timeZone: lib.timeZone, volumes: HB.volumesOf(lib) }))[1];
  assert.notEqual(ed(a), ed(b));
  const walkEd = (lib) => W.edition(lib.volumes.map((v) => ({ number: v.number, files: [{ name: v.fileName, text: v.text }] })));
  assert.equal(ed(a), walkEd(a), 'the same fingerprint as Walk.html');
});

/* ------------------------------------------------------------------ 15. Spelling help */

test('browser spelling help is off for the Passport answers and the Console edits, as for the other private boxes', async () => {
  const s = await exampleMoving();
  s.ui.goStep('console');
  const boxes = Object.values(s.ui.passportFields).filter((e) => e.box);
  assert.ok(boxes.length > 10);
  for (const e of boxes) assert.equal(e.box.attrs.spellcheck, 'false');
  const src = fs.readFileSync(path.join(ROOT, 'src', 'ui.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'src', 'page.html'), 'utf8');
  assert.doesNotMatch(src, /spellcheck[:=]\s*['"]true/);
});

/* ------------------------------------------------------------------ 16. The MIT notice, and the record's format number */

test('the tool and the Guide carry the full MIT notice right after their first comment line, which stays as decided', () => {
  const LINE2 = '<!-- Presence Architecture Kit 2.0.0. Copyright (c) 2026 Grant Williams. Code: MIT License. Handbook, Guide, prompts and the Console and Passport wording: CC BY 4.0. Files you make with it are yours. Official copies: https://sovereignsteward.ai/kit/ and https://github.com/grantwilliams-ai/presence-architecture -->';
  for (const f of ['src/page.html', 'src/guide.html']) {
    const L = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    assert.equal(L[1], LINE2, f);
    assert.equal(L[2], '<!--', f);
    const end = L.indexOf('-->', 2);
    const notice = L.slice(3, end).join('\n');
    assert.match(notice, /^MIT License\n\nCopyright \(c\) 2026 Grant Williams\n\nPermission is hereby granted, free of charge/);
    assert.match(notice, /The above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software\./);
    assert.match(notice, /OTHER DEALINGS IN THE\nSOFTWARE\.$/);
  }
});

test('kit-record.json has recordFormat 1; an older record without it opens; a higher one is refused and changes nothing', async () => {
  const s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  const f = await s.ui.saveFolder();
  const rec = JSON.parse(text(f, 'kit-record.json'));
  assert.equal(rec.recordFormat, 1);
  assert.equal(rec.version, '2.0.0');
  const zipWith = async (r) => {
    const files = f.files.map((x) => x.name === f.folder + '/kit-record.json' ? { name: x.name, data: JSON.stringify(r) } : x);
    return new File([await C.makeZip(files)], f.zipName);
  };
  const older = Object.assign({}, rec); delete older.recordFormat;
  assert.ok((await C.readSavedFolder(await zipWith(older))).record);
  const newer = Object.assign({}, rec, { recordFormat: 2 });
  await assert.rejects(C.readSavedFolder(await zipWith(newer)), /made by a newer version of this page/);
  // on the screen: what was open stays open
  const t = await opened();
  t.ui.setChosen(keyOf(t, 'Garden'), true);
  await t.ui.openSaved(await zipWith(newer));
  assert.equal(t.S.loadedName, 'conversations.json');
  assert.ok(t.S.chosen[keyOf(t, 'Garden')]);
});
