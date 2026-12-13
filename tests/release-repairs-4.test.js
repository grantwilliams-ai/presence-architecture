'use strict';
/* Tests added before the first public release, fourth set: nothing from a conversation left out reaches a home's folder,
   "saved" means the folder holds what is on screen, and single faults found by trying the page. Each test failed
   before its fix, unless it says it is a guard. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const GF = require('../src/further.js');
const CON = require('../src/console.js');
const { screen, chatgpt, asFile, openingAnyway, T0, DAY } = require('./shapes.js');

const text = (f, name) => { const x = f.files.find((y) => y.name === f.folder + '/' + name); return x && typeof x.data === 'string' ? x.data : null; };
const names = (f) => f.files.map((x) => x.name.slice(f.folder.length + 1));
const wait = () => new Promise((r) => setTimeout(r, 0));
const HOMES = ['For the Nook/', 'For Open WebUI/', 'For a chat app/'];
const homeFiles = (f) => names(f).filter((n) => HOMES.some((h) => n.startsWith(h)));
/* every home file holding `word`, as [path] */
const homesWith = (f, word) => homeFiles(f).filter((n) => { const t = text(f, n); return t !== null && t.includes(word); });

function twoChats() {
  return [chatgpt({ id: 'g1', title: 'Garden', start: T0, models: ['gpt-4o', 'gpt-4o'], words: 'tomato seedlings' }),
    chatgpt({ id: 'p1', title: 'SeaGlass evenings', start: T0 + DAY, models: ['gpt-4o', 'gpt-4o'], words: 'SEAGLASS secret words' })];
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
async function saveHomes(s, homes) {
  s.S.movingIn.homes = Object.assign({ nook: true, openWebUI: true, chatApp: true }, homes || {});
  s.S.homesTouched = true;
  s.ui.renderMoving();
  const f = await s.ui.saveMoving();
  assert.ok(f, 'saved');
  return f;
}
async function reopen(f) {
  const t = screen();
  await t.ui.openSaved(new File([f.blob], f.zipName));
  for (let i = 0; i < 50 && !t.S.loaded; i++) await wait();
  return t;
}
const quote = (words, loc) => 'QUOTE\n' + words + '\nLocator: ' + loc + '\nEND QUOTE\n';

/* Both chats chosen, a Life Map whose second chapter comes from the second chat, checked clean. */
async function lifeMapFromBoth() {
  const s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true); s.ui.setChosen(keyOf(s, 'SeaGlass evenings'), true);
  s.ui.goStep('further');
  const g = locatorOf(s.S.library, 'Answer 0 tomato'), p = locatorOf(s.S.library, 'Answer 0 SEAGLASS');
  GF.setMaker(s.S.further, 'lifeMap', 'being');
  GF.setText(s.S.further, 'lifeMap', '# Life Map of Sol\n\n## Chapter 1: Garden days (2025)\n' + quote('Answer 0 tomato seedlings', g) +
    '\n## Chapter 2: Private SeaGlass (2025)\n' + quote('Answer 0 SEAGLASS secret words', p), s.S.library);
  GF.runCheck(s.S.further, 'lifeMap', s.S.library);
  s.ui.goStep('console');
  assert.equal(await s.ui.makeConsole(), true);
  return { s, g, p };
}

/* ------------------------------------------------------------------ Rule A */

test('the Passport in a home carries no chapter of a Life Map held back from the homes, before and after reopening', async () => {
  const { s } = await lifeMapFromBoth();
  let f = await saveHomes(s);
  assert.ok(text(f, 'For a chat app/Passport.md').includes('Private SeaGlass'), 'with both chosen the chapter is there');
  s.ui.setChosen(keyOf(s, 'SeaGlass evenings'), false);
  f = await saveHomes(s);
  assert.deepEqual(homesWith(f, 'SeaGlass'), []);
  const t = await reopen(f);
  const g = await saveHomes(t);
  assert.deepEqual(homesWith(g, 'SeaGlass'), []);
});

test('a passage picked from a conversation later left out leaves no trace in a home\'s folder', async () => {
  const s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true); s.ui.setChosen(keyOf(s, 'SeaGlass evenings'), true);
  s.ui.goStep('console');
  const c = s.S.loaded.conversations.find((x) => x.title === 'SeaGlass evenings');
  assert.equal(s.ui.conAddRange(c.key, 'a0', 0, 0, 8), null);
  assert.equal(await s.ui.makeConsole(), true);
  s.ui.setChosen(c.key, false);
  const f = await saveHomes(s);
  assert.deepEqual(homesWith(f, 'SeaGlass'), []);
  // the private Console/ keeps the note of what was dropped
  assert.match(text(f, 'Console/Where each line came from.md'), /SeaGlass evenings/);
});

test('replies made from another Library do not count toward the present batches', async () => {
  const s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true); s.ui.setChosen(keyOf(s, 'SeaGlass evenings'), true);
  s.ui.goStep('further');
  GF.setMaker(s.S.further, 'lifeMap', 'archivist');
  GF.setReply(s.S.further, 'lifeMap', 0, 'Turning point: SeaGlass', s.S.library);
  assert.equal(GF.allReplied(s.S.further.docs.lifeMap, GF.batches(s.S.library).length), true);
  s.ui.setChosen(keyOf(s, 'SeaGlass evenings'), false);
  s.ui.goStep('further');
  const n = GF.batches(s.S.library).length;
  assert.equal(GF.allReplied(s.S.further.docs.lifeMap, n), false, 'the old reply is not the answer for the new batch');
  assert.ok(!GF.everyVolumeText(s.S.further.docs.lifeMap, n).includes('SeaGlass'));
  // a fresh reply taken in under this Library counts
  GF.setReply(s.S.further, 'lifeMap', 0, 'Turning point: tomato', s.S.library);
  assert.equal(GF.allReplied(s.S.further.docs.lifeMap, n), true);
  // the saved folder and reopening keep the old reply out of the count
  const f = await s.ui.saveFolder();
  const t = await reopen(f);
  t.ui.goStep('further');
  assert.equal(GF.allReplied(t.S.further.docs.lifeMap, GF.batches(t.S.library).length), true);
});

test('a document made from another Library never returns to the homes by a check or a removal, only when the steward puts its text in again', async () => {
  const { s, p } = await lifeMapFromBoth();
  s.ui.setChosen(keyOf(s, 'SeaGlass evenings'), false);
  s.ui.goStep('further');
  // removing the failed quote leaves a document whose quotes all pass: it still stays out
  assert.equal(GF.removeFailedIn(s.S.further, 'lifeMap', s.S.library), 1);
  assert.equal(GF.checkOf(s.S.further.docs.lifeMap).quotes.length, 1);
  assert.deepEqual(s.ui.hasNow().further, []);
  GF.runCheck(s.S.further, 'lifeMap', s.S.library);
  assert.deepEqual(s.ui.hasNow().further, []);
  let f = await saveHomes(s);
  assert.deepEqual(homesWith(f, 'SeaGlass'), []);
  // the steward edits it under this Library: the ordinary rules apply
  GF.setText(s.S.further, 'lifeMap', s.S.further.docs.lifeMap.text.replace('Private SeaGlass', 'Evenings'), s.S.library);
  assert.deepEqual(s.ui.hasNow().further, ['Life Map.md']);
  f = await saveHomes(s);
  assert.ok(text(f, 'For a chat app/Going further/Life Map.md'));
  assert.deepEqual(homesWith(f, 'SeaGlass'), []);
  assert.ok(p);
});

test('a conversation used everywhere and then left out is in no home\'s file, after saving, reopening and saving again', async () => {
  const s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  const sea = keyOf(s, 'SeaGlass evenings');
  s.ui.setChosen(keyOf(s, 'Garden'), true); s.ui.setChosen(sea, true);
  s.ui.goStep('further');
  const g = locatorOf(s.S.library, 'Answer 0 tomato'), p = locatorOf(s.S.library, 'Answer 0 SEAGLASS');
  // a Life Map chapter, a Codex quote and an Index card from the second conversation
  GF.setMaker(s.S.further, 'lifeMap', 'being');
  GF.setText(s.S.further, 'lifeMap', '## Chapter 1: Garden (2025)\n' + quote('Answer 0 tomato seedlings', g) + '\n## Chapter 2: SeaGlass nights (2025)\n' + quote('Answer 0 SEAGLASS secret words', p), s.S.library);
  GF.runCheck(s.S.further, 'lifeMap', s.S.library);
  GF.setMaker(s.S.further, 'codex', 'being');
  GF.setText(s.S.further, 'codex', '# Codex\n' + quote('Answer 0 SEAGLASS secret words', p), s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  GF.setMaker(s.S.further, 'index', 'archivist');
  GF.setReply(s.S.further, 'index', 0, '## volume-001.md\nSeaGlass evenings and the garden.', s.S.library);
  s.ui.goStep('further');
  GF.setText(s.S.further, 'index', GF.joinedCards(s.S.further.docs.index, GF.batches(s.S.library).length), s.S.library);
  // a picked passage
  s.ui.goStep('console');
  assert.equal(s.ui.conAddRange(sea, 'a1', 0, 0, 8), null);
  assert.equal(await s.ui.makeConsole(), true);
  // the steward's own Passport answer mentions nothing private
  let f = await saveHomes(s);
  assert.ok(homesWith(f, 'SeaGlass').length > 0, 'with it chosen, it is in the homes');
  s.ui.setChosen(sea, false);
  f = await saveHomes(s);
  assert.deepEqual(homesWith(f, 'SeaGlass'), [], 'saved');
  assert.deepEqual(homesWith(f, 'SEAGLASS'), []);
  const t = await reopen(f);
  const f2 = await saveHomes(t);
  assert.deepEqual(homesWith(f2, 'SeaGlass'), [], 'saved again after reopening');
  assert.deepEqual(homesWith(f2, 'SEAGLASS'), []);
  assert.ok(homeFiles(f2).length > 10);
});

test('the screen says why a document or a reply from an earlier Library is not used', async () => {
  const { s } = await lifeMapFromBoth();
  GF.setReply(s.S.further, 'lifeMap', 0, 'Turning point: SeaGlass', s.S.library);
  s.ui.setChosen(keyOf(s, 'SeaGlass evenings'), false);
  s.ui.goStep('further');
  // the stand-in screen keeps elements made in code by reference: they are found through the cards
  const findIn = (e, id) => { if (!e || typeof e !== 'object') return null; if (e.attrs && e.attrs.id === id) return e; for (const k of e.items || []) { const r = findIn(k, id); if (r) return r; } return null; };
  const result = findIn(s.get('gf-docs'), 'gf-lifeMap-result');
  assert.match(result.items[0].textContent, /^Made from an earlier Library\. It goes to the homes' folders once you paste it again or change it\.$/);
  const note = findIn(s.get('gf-docs'), 'gf-lifeMap-reply-old');
  assert.ok(note);
  assert.equal(note.hidden, false);
});

/* ------------------------------------------------------------------ Rule B */

const settle = () => new Promise((r) => setTimeout(r, 200)); // the summary, and with it the receipts, follows a change after a short wait

async function savedOne() {
  const s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('console');
  assert.equal(await s.ui.makeConsole(), true);
  await saveHomes(s, { nook: false, chatApp: false });
  assert.equal(leaving(s), false, 'all saved');
  assert.equal(s.ui.unsavedLine(), '');
  return s;
}

test('every change to what a save would write is unsaved, removals included, each named in the existing words', async () => {
  const box = (key) => ({ checked: false, getAttribute: () => key });
  const cases = [
    ['a passage picked after saving', (s) => { assert.equal(s.ui.conAddRange(keyOf(s, 'Garden'), 'a0', 0, 0, 6), null); }, /^Not in a saved folder: the Console\./],
    ['the Open WebUI chats unticked', (s) => { s.get('mi-owui').checked = false; s.get('mi-owui').events.change(); }, /: the choice of homes\./],
    ['the Tail\'s length', (s) => { s.S.movingIn.tailMessages = 7; }, /: the choice of homes\./],
    ['the volume size', (s) => { s.document.vsize = '10000'; }, /: the choice of conversations\./],
    ['a checklist tick', (s) => { s.document.checks[0].checked = true; }, /: the ticks\./],
    ['a cut put back after saving', (s) => { delete s.S.cuts[keyOf(s, 'Garden')]; }, /: 1 cut\./],
    ['a Passport answer taken out', (s) => { CON.setField(s.S.console, 'tone', ''); }, /: 1 answer on the Passport\./],
    ['the passage\'s place in the Console', (s) => { CON.setInto(s.S.console, s.S.console.passages[0], 'phrases'); }, /: the Console\./],
    ['the reply taken out of Going further', (s) => { GF.setReply(s.S.further, 'codex', 0, '', s.S.library); }, /: 1 reply in Going further\./]
  ];
  for (const [what, change, words] of cases) {
    const s = await opened();
    s.document.checks = [box('ck-ci'), box('ck-mem')];
    s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
    s.ui.setChosen(keyOf(s, 'Garden'), true);
    s.S.cuts[keyOf(s, 'Garden')] = { leftOut: { u1: true }, parts: [] };
    s.ui.goStep('console');
    assert.equal(await s.ui.makeConsole(), true);
    CON.setField(s.S.console, 'tone', 'warm');
    assert.equal(s.ui.conAddRange(keyOf(s, 'Garden'), 'a1', 0, 0, 6), null);
    s.ui.goStep('further');
    GF.setMaker(s.S.further, 'codex', 'archivist');
    GF.setReply(s.S.further, 'codex', 0, 'a reply', s.S.library);
    await saveHomes(s, { nook: false, chatApp: false });
    assert.equal(leaving(s), false, what + ': all saved');
    assert.equal(s.ui.unsavedLine(), '', what);
    change(s);
    assert.equal(leaving(s), true, what + ': the leave-page warning');
    assert.match(s.ui.unsavedLine(), words, what);
  }
});

test('the receipts of an earlier save go when the choices change, and when another history opens', async () => {
  // the Library's card, after Save my book
  let s = await opened();
  s.get('being-name').value = 'Sol';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  assert.ok(await s.ui.saveBook());
  assert.equal(s.get('done').hidden, false);
  s.ui.setChosen(keyOf(s, 'SeaGlass evenings'), true);
  await settle();
  assert.equal(s.get('done').hidden, true, 'the Library card');
  // Moving in's card, its steps and the line naming the ZIP; and the step mark
  s = await opened();
  s.get('being-name').value = 'Sol';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  await saveHomes(s, { nook: false, openWebUI: false });
  assert.equal(s.get('mi-done').hidden, false);
  s.get('save-status-moving').textContent = 'Download started: Sol.zip (1 KB), usually in your Downloads folder.';
  s.get('mi-owui').checked = false; s.get('mi-owui').events.change();
  s.get('being-name').value = 'Another name'; s.get('being-name').events.input();
  assert.equal(s.get('mi-done').hidden, true, 'the folder card');
  assert.equal(s.get('save-status-moving').textContent, '', 'the line naming the ZIP');
  assert.equal(s.get('mi-done-list').items.length, 0);
  // another history opened
  s = await opened();
  s.get('being-name').value = 'Sol';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  await saveHomes(s, { nook: false, openWebUI: false });
  assert.equal(s.get('mi-done').hidden, false);
  await s.ui.loadFiles([asFile([chatgpt({ id: 'z1', title: 'Other', start: T0, models: ['gpt-4o'] })], 'other.json')]);
  assert.equal(s.S.loadedName, 'other.json');
  assert.equal(s.get('mi-done').hidden, true, 'another history: the folder card');
  assert.equal(s.get('done').hidden, true);
  // a change put back to what was saved is saved again, and nothing is cleared by a look
  s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  await saveHomes(s, { nook: false, openWebUI: false });
  s.ui.goStep('moving'); s.ui.goStep('console'); s.ui.goStep('further');
  await settle();
  assert.equal(s.get('mi-done').hidden, false, 'looking at the steps changes nothing');
});

/* Save, reopen in a fresh page, save again: the two kit-record.json files and the lists of files are the same. */
async function roundTrip(s, homes, what) {
  const f = homes ? await saveHomes(s, homes) : await s.ui.saveFolder();
  const t = screen();
  t.document.checks = s.document.checks.map((b) => ({ checked: false, getAttribute: b.getAttribute }));
  await t.ui.openSaved(new File([f.blob], f.zipName));
  for (let i = 0; i < 50 && !t.S.loaded; i++) await wait();
  assert.equal(t.ui.unsavedLine(), '', what + ': nothing unsaved after reopening');
  assert.equal(leaving(t), false, what + ': no leave-page warning after reopening');
  t.ui.goStep('library'); t.ui.goStep('further'); t.ui.goStep('console'); t.ui.goStep('moving');
  const g = await t.ui.saveFolder();
  assert.equal(text(g, 'kit-record.json'), text(f, 'kit-record.json'), what + ': kit-record.json');
  assert.deepEqual(names(g), names(f), what + ': the files');
  return { f, g, t };
}

test('reopening restores exactly what was saved: save, reopen, save again gives the same record', async () => {
  // (a) "I already have a Console" chosen with its box empty, after one was made here
  let s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('console');
  assert.equal(await s.ui.makeConsole(), true);
  s.S.console.mode = 'own';
  let r = await roundTrip(s, { nook: false, openWebUI: false }, 'empty "I already have a Console"');
  assert.ok(!names(r.g).some((n) => /Console|Passport/.test(n)), 'no Console comes back');
  assert.equal(r.t.S.console.mode, 'own');
  // (b) names typed as the words "Being" and "Steward"
  s = await opened();
  s.get('being-name').value = 'Being'; s.get('steward-name').value = 'Steward';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('console');
  assert.equal(await s.ui.makeConsole(), true);
  r = await roundTrip(s, { openWebUI: false, nook: false }, 'names "Being" and "Steward"');
  assert.ok(names(r.g).includes('For a chat app/Console (5000).txt'), 'the Console is still made');
  assert.equal(r.t.get('being-name').value, 'Being');
  // and names left empty come back empty
  s = await opened();
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  r = await roundTrip(s, null, 'no names');
  assert.equal(r.t.get('being-name').value, '');
  // (c) every home deliberately unticked, with a Console made
  s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('console');
  assert.equal(await s.ui.makeConsole(), true);
  s.ui.goStep('moving');
  for (const h of ['mi-home-chat', 'mi-home-owui', 'mi-home-nook']) { s.get(h).checked = false; if (s.get(h).events.change) s.get(h).events.change(); }
  s.S.movingIn.homes = { nook: false, openWebUI: false, chatApp: false }; s.S.homesTouched = true;
  r = await roundTrip(s, null, 'no home ticked');
  assert.deepEqual(r.t.S.movingIn.homes, { nook: false, openWebUI: false, chatApp: false });
  // (d) a spread: volume size, hidden messages, a cut, a checklist, pasted text, homes and their contents, a Console with
  // a passage, an answer and an edit, other documents, and Going further
  s = await opened();
  s.document.checks = [{ checked: true, getAttribute: () => 'ck-ci' }, { checked: false, getAttribute: () => 'ck-mem' }];
  s.document.vsize = '10000';
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.get('include-hidden').checked = true;
  s.get('ta-ci').value = 'Be kind.';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.S.cuts[keyOf(s, 'Garden')] = { leftOut: { u1: true }, parts: [] };
  s.ui.goStep('further');
  GF.setMaker(s.S.further, 'codex', 'archivist');
  GF.setReply(s.S.further, 'codex', 0, 'a reply', s.S.library);
  GF.setText(s.S.further, 'codex', quote('Answer 0 tomato seedlings', locatorOf(s.S.library, 'Answer 0 tomato')), s.S.library);
  GF.runCheck(s.S.further, 'codex', s.S.library);
  s.ui.goStep('console');
  CON.setField(s.S.console, 'tone', 'warm');
  assert.equal(s.ui.conAddRange(keyOf(s, 'Garden'), 'a0', 0, 0, 6), null);
  assert.equal(await s.ui.makeConsole(), true);
  CON.setEdit(s.S.console, 'head.where', '## Where you live now');
  CON.addDoc(s.S.console, 'poem.txt', new TextEncoder().encode('a poem'));
  s.S.movingIn.tailMessages = 7; s.S.movingIn.openWebUIChats = false;
  await roundTrip(s, { nook: true, openWebUI: true, chatApp: false }, 'a spread');
  // (e) a Console brought from elsewhere, with a Console made here kept aside
  s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('console');
  assert.equal(await s.ui.makeConsole(), true);
  s.S.console.mode = 'own'; CON.setOwn(s.S.console, 'You are Sol. This is our Console.', 'pasted');
  r = await roundTrip(s, { nook: false }, 'a Console brought from elsewhere');
  assert.ok(names(r.g).includes('For a chat app/' + C.OWN_CHAT_FILE));
});

test('a Console file or other documents still being read when another history opens do not land in it', async () => {
  const late = (name, words) => { let go; const p = new Promise((r) => { go = r; }); return { f: { name, size: words.length, arrayBuffer: () => p.then(() => new TextEncoder().encode(words).buffer) }, go }; };
  for (const kind of ['own', 'docs', 'docs, the second late']) {
    const s = await opened();
    s.ui.setChosen(keyOf(s, 'Garden'), true);
    s.ui.goStep('console');
    const a = late('first.txt', 'FIRST person\'s Console'), b = late('second.txt', 'FIRST person\'s poem');
    if (kind === 'own') s.get('con-own-file').events.change({ target: { files: [a.f] } });
    else s.get('con-docs-file').events.change({ target: { files: kind === 'docs' ? [a.f] : [b.f, a.f] } });
    if (kind !== 'docs') b.go();
    await wait();
    assert.equal(await openingAnyway(s, s.ui.loadFiles([asFile([chatgpt({ id: 'z1', title: 'Second person', start: T0, models: ['gpt-4o'] })], 'second.json')])), true);
    await s.S.loaded.hashing;
    assert.equal(s.S.loadedName, 'second.json');
    const next = s.S.console;
    a.go(); b.go();
    for (let i = 0; i < 20; i++) await wait();
    assert.equal(s.S.console, next);
    assert.equal(next.own, null, kind + ': the Console file');
    assert.deepEqual(next.docs, [], kind + ': the documents');
    assert.equal(s.get('con-own-status').textContent, '', kind);
    assert.equal(s.get('con-docs-status').textContent, '', kind);
  }
});

/* ------------------------------------------------------------------ single faults */

test('the example opens while a saved folder waits for its export, and the folder waits again after Close', async () => {
  const s = await opened();
  s.get('being-name').value = 'Wren';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  const f = await C.saveFolder(Object.assign(s.ui.libOptions(), { largeLimit: 1 }));
  const t = screen();
  await t.ui.openSaved(new File([f.blob], f.zipName));
  assert.ok(t.S.pendingRestore);
  await t.ui.openExample();
  assert.ok(t.S.example);
  assert.equal(t.get('example-bar').hidden, false);
  assert.equal(t.S.loadedName, require('../src/example.js').FILE_NAME, 'the example is open');
  assert.doesNotMatch(t.get('alert-text').textContent || '', /not the same export/);
  assert.ok(await t.ui.saveFolder(), 'the example can be saved');
  t.ui.closeExample();
  assert.ok(t.S.pendingRestore, 'the folder waits again');
  assert.equal(t.S.loaded, null);
});

test('cancelling a question while the example is open leaves the example open, banner and Close included', async () => {
  const s = await opened();
  s.get('being-name').value = 'Wren';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  const f = await s.ui.saveFolder();
  const t = screen();
  await t.ui.openExample();
  t.get('ta-mem').value = 'a note in the example';
  t.window.confirm = () => false;
  await t.ui.openSaved(new File([f.blob], f.zipName));
  assert.ok(t.S.example, 'the example is still open');
  assert.equal(t.get('example-bar').hidden, false, 'its banner and Close stay');
  assert.equal(t.get('ta-mem').value, 'a note in the example');
  t.window.confirm = () => true;
  await t.ui.openSaved(new File([f.blob], f.zipName));
  for (let i = 0; i < 50 && !t.S.loaded; i++) await wait();
  assert.equal(t.S.example, null);
  assert.equal(t.get('example-bar').hidden, true);
  assert.equal(t.get('being-name').value, 'Wren');
});

test('what could not be put back from a saved folder is said on the screen the person lands on, pasted text included', async () => {
  const s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.get('ta-mem').value = 'Our memories';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  CON.addDoc(s.S.console, 'poem.txt', new TextEncoder().encode('a poem'));
  const f = await s.ui.saveFolder();
  assert.ok(names(f).includes('Saved by hand/saved-memories.txt'));
  const kept = f.files.filter((x) => !/\/(Their own writings\/poem\.txt|Saved by hand\/saved-memories\.txt)$/.test(x.name));
  const t = screen();
  await t.ui.openSaved(new File([await C.makeZip(kept)], f.zipName));
  for (let i = 0; i < 50 && !t.S.loaded; i++) await wait();
  assert.equal(t.get('step-library').hidden, false, 'the person lands on The Library');
  assert.equal(t.get('alert').hidden, false, 'the warning is shown above every step');
  assert.match(t.get('alert-text').textContent, /1 other document was not put back: its file is missing or changed\./);
  assert.match(t.get('alert-text').textContent, /The pasted text was not put back: its file is missing\./);
  assert.equal(t.get('ta-mem').value, '');
});

test('with no kept reply carrying a model tag, the Passport and the Console name no origin model', async () => {
  const c = chatgpt({ id: 'o1', title: 'Untagged', start: T0, models: [null, null] });
  c.default_model_slug = 'modelNeverUsed';
  const s = await opened([c, chatgpt({ id: 'o2', title: 'Tagged', start: T0 + DAY, models: ['gpt-4o'] })]);
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Untagged'), true);
  s.ui.goStep('console');
  assert.equal(await s.ui.makeConsole(), true);
  const f = await saveHomes(s);
  // (the Open WebUI chats file keeps each chat's model setting as Open WebUI's own field: not a claim about an origin)
  for (const n of names(f)) { const t = text(f, n); if (t !== null && /Passport|Console|System prompt|console\.md|Where each line/.test(n)) assert.ok(!t.includes('modelNeverUsed'), n); }
  assert.doesNotMatch(text(f, 'Passport.md'), /Origin Environment/);
  assert.doesNotMatch(text(f, 'Console/Console.md'), /You took shape in/);
  // a kept reply with a tag still names it
  s.ui.setChosen(keyOf(s, 'Tagged'), true);
  const g = await saveHomes(s);
  assert.match(text(g, 'Passport.md'), /Origin Environment\*\*: gpt-4o/);
});

test('the Index joined from cards an archivist wrote is headed as the archivist\'s, though the maker was changed after', async () => {
  const s = await opened();
  s.get('being-name').value = 'Mia'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('further');
  GF.setMaker(s.S.further, 'index', 'archivist');
  GF.setReply(s.S.further, 'index', 0, '## volume-001.md\nThe garden.', s.S.library);
  GF.setMaker(s.S.further, 'index', 'being');
  s.ui.goStep('further');
  const findIn = (e, id) => { if (!e || typeof e !== 'object') return null; if (e.attrs && e.attrs.id === id) return e; for (const k of e.items || []) { const r = findIn(k, id); if (r) return r; } return null; };
  findIn(s.get('gf-docs'), 'gf-index-join').events.click();
  assert.match(s.S.further.docs.index.text, /The garden\./);
  const f = await s.ui.saveFolder();
  assert.match(text(f, 'Going further/Volume Index.md'), /^Made by another AI, as archivist\./);
  // a card the companion wrote itself is headed as its own
  GF.setReply(s.S.further, 'index', 0, '## volume-001.md\nMy garden.', s.S.library);
  findIn(s.get('gf-docs'), 'gf-index-join').events.click();
  assert.match(GF.fileText(s.S.further, 'index', { ai: 'Mia', you: 'Ana' }, s.S.library), /^Made by Mia itself\./);
});

test('the quote check passes only the speaker\'s own retained words: never the page\'s label at a cut, never across a cut', async () => {
  const s = await opened();
  const k = keyOf(s, 'Garden');
  s.ui.setChosen(k, true);
  // "Answer 0 tomato seedlings": "tomato " left out
  s.S.cuts[k] = { leftOut: {}, parts: [{ node: 'a0', part: 0, start: 9, end: 16 }] };
  s.ui.goStep('further');
  const loc = locatorOf(s.S.library, 'Part left out by the steward');
  assert.ok(loc);
  for (const [words, result] of [['Part left out by the steward', 'notFound'], ['Part left out by the steward (7 characters)', 'notFound'],
    ['Kept passage', 'notFound'], ['Answer 0 [Part left out by the steward (7 characters)] [Kept passage, characters 16 to 25] seedlings', 'notFound'],
    ['Answer 0', 'exact'], ['seedlings', 'exact'], ['Answer   0', 'spacing']]) {
    const ch = GF.checkText(quote(words, loc), s.S.library, 'being');
    assert.equal(ch.quotes[0].result, result, words);
  }
});

test('one Locator reader: a message id with underscores names its message in a QUOTE block and in the text alike', async () => {
  const c = chatgpt({ id: 'u1', title: 'Ids', start: T0, models: ['gpt-4o'], words: 'underscored words' });
  c.mapping.a0.message.id = 'msg_1234_56';
  const s = await opened([c]);
  s.ui.goStep('further');
  const loc = locatorOf(s.S.library, 'Answer 0 underscored');
  assert.match(loc, /id:msg_1234_56$/);
  const ch = GF.checkText('As said at ' + loc + '.\n\n' + quote('Answer 0 underscored words', loc), s.S.library, 'being');
  assert.equal(ch.quotes[0].result, 'exact');
  assert.equal(ch.locators.cited, 1);
  assert.deepEqual(ch.locators.missing, []);
  // a Locator naming no message is missing in both places
  const bad = loc.replace('msg_1234_56', 'msg_9999_00');
  const ch2 = GF.checkText('See ' + bad + '.\n\n' + quote('Answer 0 underscored words', bad), s.S.library, 'being');
  assert.equal(ch2.quotes[0].result, 'noLocator');
  assert.deepEqual(ch2.locators.missing, [bad]);
});

test('Read me.txt names the Console in the chat app\'s folder only when the folder holds one', async () => {
  const s = await opened();
  s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  let f = await saveHomes(s, { nook: false, openWebUI: false });
  assert.ok(!names(f).some((n) => /^For a chat app\/Console/.test(n)));
  assert.doesNotMatch(text(f, 'Read me.txt'), /holds the Console/);
  assert.match(text(f, 'Read me.txt'), /^For a chat app\/ holds what a chat app needs, with Steps\.txt saying where each file goes\.$/m);
  s.ui.goStep('console');
  assert.equal(await s.ui.makeConsole(), true);
  f = await saveHomes(s, { nook: false, openWebUI: false });
  assert.match(text(f, 'Read me.txt'), /^For a chat app\/ holds the Console for a chat app's instructions box, with Steps\.txt\.$/m);
  assert.equal(f.files[0].name, f.folder + '/Read me.txt', 'the Read me is still the first file');
});
