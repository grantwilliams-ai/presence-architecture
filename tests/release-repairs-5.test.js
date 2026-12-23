// Tests that "saved" is what the next save would write: every field of the saved records, changed through the page's own controls after a save, is unsaved work and clears the saved cards.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const CON = require('../src/console.js');
const GF = require('../src/further.js');
const { screen, chatgpt, asFile, T0, DAY } = require('./shapes.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const settle = (kind) => wait(kind === 'answer' ? 300 : 140); // the summary follows a change after 120 ms; a Passport answer waits 150 ms first
const leaving = (s) => { let warned = false; s.window.listeners.beforeunload({ preventDefault() { warned = true; }, set returnValue(v) { warned = true; } }); return warned; };
const keyOf = (s, title) => s.S.loaded.conversations.find((c) => c.title === title).key;
const mNum = (n) => 'M' + String(n).padStart(4, '0');

/* ------------------------------------------------------------------ the saved records, read from a saved folder
   What this test counts as saved: kit-record.json, and the files of the folder that opening it reads back or that
   carry the Console's and the Passport's records. Read here from the folder itself, apart from the page's own code. */
function records(f) {
  const at = {};
  f.files.forEach((x) => { if (typeof x.data === 'string') at[x.name.slice(f.folder.length + 1)] = x.data; });
  const out = {};
  const walk = (p, v) => {
    if (v && typeof v === 'object') { const ks = Object.keys(v); if (!ks.length) out[p] = JSON.stringify(v); ks.forEach((k) => walk(p + '.' + k, v[k])); } else out[p] = JSON.stringify(v);
  };
  const rec = JSON.parse(at['kit-record.json']);
  walk('kit-record.json', rec);
  const more = ['Console/console.json', 'passport.json', 'Going further/going-further.json'];
  Object.values(rec.savedByHand || {}).forEach((n) => more.push(n));
  const con = rec.console || {};
  if (con.own) more.push(con.own.file);
  (con.docs || []).forEach((d) => more.push(d.file));
  Object.keys(at).filter((n) => n.startsWith('Life Map/')).forEach((n) => more.push(n));
  // a file kept whole (pasted text, a Console written elsewhere, another document) is one field, "file:" and its path
  more.forEach((n) => { if (typeof at[n] !== 'string') return; if (n.endsWith('.json')) walk(n, JSON.parse(at[n])); else out['file:' + n] = JSON.stringify(at[n]); });
  return out;
}
/* A field's pattern: list places as [], a conversation's key as <conversation>, a Going further document as <document>;
   a whole file is its own pattern */
const DOC_IDS = GF.DOCS.map((d) => d.id);
function patternOf(p, keys) {
  if (p.startsWith('file:')) return p;
  return p.split('.').map((x, i, all) => (/^\d+$/.test(x) ? '[]' : keys.includes(x) ? '<conversation>' : all[i - 1] === 'docs' && DOC_IDS.includes(x) ? '<document>' : x)).join('.');
}
/* The fields a step changed: a field whose value changed, or one added or taken out within a part of a record that
   was there before and after (a part: the first level of a record, such as kit-record.json's console). A field that
   only appears or goes with its whole part, or its whole record, is not counted: it needs a step of its own. */
const RECORDS = ['kit-record.json', 'Console/console.json', 'passport.json', 'Going further/going-further.json'];
function changedPatterns(a, b, keys) {
  const out = new Set();
  const has = (m, p) => p in m || Object.keys(m).some((k) => k.startsWith(p + '.'));
  const part = (k) => { const r = RECORDS.find((x) => k.startsWith(x + '.')); return r ? r + '.' + k.slice(r.length + 1).split('.')[0] : k; };
  new Set(Object.keys(a).concat(Object.keys(b))).forEach((k) => {
    if (a[k] === b[k]) return;
    if (k.startsWith('file:') || (k in a && k in b) || (has(a, part(k)) && has(b, part(k)))) out.add(patternOf(k, keys));
  });
  return out;
}
const differs = (a, b) => Object.keys(a).length !== Object.keys(b).length || Object.keys(a).some((k) => a[k] !== b[k]);

/* Fields no control on the page changes after a save in this walk, each with the reason. */
const NO_CONTROL = [
  [/^kit-record\.json\.(tool|version|recordFormat)$/, 'the tool\'s own name, version and record format'],
  [/^kit-record\.json\.madeOn$|\.madeOn$|^Console\/console\.json\.known\.moveDate$/, 'the day of saving: it changes with the day, not with a control'],
  [/^kit-record\.json\.(given|format|readFiles|originalIncluded)(\.|$)/, 'the chat file that is open: opening another one asks first, then starts again from it'],
  [/^kit-record\.json\.folderId$/, 'the folder\'s own id: made once, then kept from save to save'],
  [/^kit-record\.json\.timeZone$|\.timeZone$/, 'the time zone: taken from this computer, or from a folder that is opened; no control sets it'],
  [/^kit-record\.json\.lifeMap(\.|$)|^Life Map\//, 'a Life Map made the earlier way: it comes only from a folder that is opened, and is kept as it was'],
  [/\.format$|\.units$|\.batchCharacters$/, 'the format of a record: fixed by the tool'],
  [/^Going further\/going-further\.json\.docs\.<document>\.name$/, 'the name of a Going further document: fixed by the tool'],
  [/^kit-record\.json\.goingFurther\.file$/, 'the name of Going further\'s record: fixed by the tool'],
  [/^Console\/console\.json\.sizes\.\[\]\.(file|limit)$/, 'the Console\'s sizes and their limits: fixed by the tool'],
  [/\.known\.oldHome$/, 'the old home: the app the chat file came from'],
  [/^Console\/console\.json\.copies\.\[\]\.files(\.|$)/, 'the files of the Console in Console/: fixed by the tool'],
  [/^kit-record\.json\.movingIn\.lifeMap$/, 'an option of Moving in kept for older folders: no control sets it'],
  [/^kit-record\.json\.console\.seen(\.|$)/, 'passages proposed by the page in older versions: kept as they were; the page no longer proposes any'],
  [/^kit-record\.json\.library\.(catalog|index)(\.|$)/, 'the names of the catalog\'s and the index\'s files: they follow the Library and change only when one grows past 25,000 characters or 1,500 lines, which takes a history far larger than this one']
];

/* A history with three conversations: one long enough for two batches of Going further, with two versions of its
   first reply, and one left unchosen, older than the others and with another model. */
function history() {
  const long = Array.from({ length: 30 }, () => 'gpt-4o');
  return [chatgpt({ id: 'g1', title: 'Garden', start: T0, models: long, words: 'tomato seedlings ' + 'leaf '.repeat(450), branchModel: 'gpt-4o' }),
    chatgpt({ id: 'p1', title: 'SeaGlass evenings', start: T0 + DAY, models: ['gpt-4o', 'gpt-4o', 'gpt-4o'], words: 'sea glass words' }),
    chatgpt({ id: 't1', title: 'Third', start: T0 - 30 * DAY, models: ['o3'], words: 'third words' })];
}

async function saved(s) {
  const f = await s.ui.saveMoving();
  assert.ok(f, 'saved');
  return f;
}
function cardsUp(s) { return s.get('mi-done').hidden === false && s.get('save-status-moving').textContent.startsWith('Download started: '); }
function cardsGone(s) { return s.get('mi-done').hidden === true && s.get('save-status-moving').textContent === ''; }

const type = (s, e, v) => { e.value = v; s.fire(e, 'input'); s.fire(e, 'change'); };
const tick = (s, e, on) => { e.checked = on; s.fire(e, 'change'); };
const radio = (s, name, value) => { const group = s.document.radios[name]; group.forEach((r) => { r.checked = r.value === value; }); s.fire(group.find((r) => r.value === value), 'change'); };
const click = (s, e) => { assert.ok(e && e.events.click, 'a button to press'); return e.events.click({ target: e }); };
const byLabel = (s, label) => s.findAll((e) => e.attrs['aria-label'] === label).pop();
const byText = (s, text) => s.findAll((e) => e.tag === 'button' && e.textContent === text).pop();
async function pickFiles(s, id, files) { s.fire(s.get(id), 'change', { target: { files } }); for (let i = 0; i < 20; i++) await wait(5); }

/* The steps, each through the page's own controls. Where the stand-in screen has no element for a control (a
   selection of words in the reader), the page's own function for it is used, and the step says so. */
const STEPS = [
  // the Library
  ['type another name for the AI', (s) => type(s, s.get('being-name'), 'Sol Two')],
  ['empty the steward\'s name box', (s) => type(s, s.get('steward-name'), '')],
  ['type the steward\'s name again', (s) => type(s, s.get('steward-name'), 'Ana')],
  ['empty the AI\'s name box', (s) => type(s, s.get('being-name'), '')],
  ['type the AI\'s name again', (s) => type(s, s.get('being-name'), 'Sol')],
  ['choose another volume size', (s) => radio(s, 'vsize', '20000')],
  ['turn on the hidden messages', (s) => tick(s, s.get('include-hidden'), true)],
  ['tick the third conversation', (s) => chooseThird(s, true)],
  ['untick the third conversation', (s) => chooseThird(s, false)],
  ['leave a message out', (s) => inReader(s, 'SeaGlass evenings', () => click(s, byLabel(s, 'Leave out ' + mNum(3))))],
  ['leave messages out from one to another', (s) => inReader(s, 'SeaGlass evenings', () => { click(s, byLabel(s, 'Leave out from ' + mNum(5) + ' to...')); click(s, byLabel(s, 'Leave out to here, ' + mNum(6))); })],
  ['leave part of a message out', (s) => inReader(s, 'SeaGlass evenings', async () => {
    click(s, byLabel(s, 'Leave out part of ' + mNum(2)));
    await wait(5);
    const ta = s.find('cut-text'); ta.selectionStart = 0; ta.selectionEnd = 6; s.fire(ta, 'select');
    click(s, byText(s, 'Leave out the selected passage'));
  })],
  ['put a left-out message back', (s) => inReader(s, 'SeaGlass evenings', () => click(s, byLabel(s, 'Put back ' + mNum(3))))],
  // other things to save
  ['tick "export" on the checklist', (s) => tick(s, s.get('ck-export'), true)],
  ['tick "custom instructions" on the checklist', (s) => tick(s, s.get('ck-ci'), true)],
  ['tick "saved memories" on the checklist', (s) => tick(s, s.get('ck-mem'), true)],
  ['tick "custom GPT" on the checklist', (s) => tick(s, s.get('ck-gpt'), true)],
  ['tick "attachments" on the checklist', (s) => tick(s, s.get('ck-att'), true)],
  ['untick "export" on the checklist', (s) => tick(s, s.get('ck-export'), false)],
  ['paste custom instructions', (s) => type(s, s.get('ta-ci'), 'Be brief.'), 'notes'],
  ['paste saved memories', (s) => type(s, s.get('ta-mem'), 'Likes tomatoes.'), 'notes'],
  // the Console
  ['type a Passport answer', (s) => { s.ui.goStep('console'); type(s, s.ui.passportFields.tone.box, 'warm'); }, 'answer'],
  ['choose the Nook as the Console\'s home', (s) => radio(s, 'con-home', 'nook')],
  ['Make a Console here', (s) => click(s, s.get('con-make'))],
  ['choose Open WebUI as the Console\'s home', (s) => radio(s, 'con-home', 'openwebui')],
  ['use the AI\'s reply as a Passport answer', (s) => { const e = Object.values(s.ui.passportFields).find((x) => x.use); e.reply.value = 'In its own words.'; click(s, e.use); }],
  ['take a Passport answer out', (s) => type(s, s.ui.passportFields.tone.box, ''), 'answer'],
  ['type answers longer than the shortest Console', (s) => ['essence', 'protect', 'refuse'].forEach((k) => type(s, s.ui.passportFields[k].box, 'A long answer. '.repeat(40))), 'answer'],
  ['add a passage (the reader\'s selection: its own function)', (s) => { assert.equal(s.ui.conAddRange(keyOf(s, 'SeaGlass evenings'), 'a1', 0, 0, 6), null); }],
  ['move a passage to another part', (s) => { s.ui.renderConsole(); const sel = s.find('con-rm-0-into'); sel.value = 'phrases'; s.fire(sel, 'change'); }],
  ['leave the passage\'s message out', (s) => inReader(s, 'SeaGlass evenings', () => click(s, byLabel(s, 'Leave out ' + mNum(4))))],
  ['put the passage\'s message back', (s) => inReader(s, 'SeaGlass evenings', () => click(s, byLabel(s, 'Put back ' + mNum(4))))],
  ['take a passage out', (s) => { s.ui.goStep('console'); click(s, s.find('con-rm-0')); }],
  ['edit a part of the Console', (s) => { click(s, s.findAll((e) => e.className === 'button small con-edit').pop()); type(s, s.find('con-edit-text'), 'My own words here.'); click(s, byText(s, 'Save my words')); }],
  ['put back the page\'s words', (s) => { click(s, s.findAll((e) => e.className === 'button small con-edit').pop()); click(s, byText(s, 'Put back the page\'s words')); }],
  ['add another document', (s) => pickFiles(s, 'con-docs-file', [new File(['A letter to Sol.'], 'letter.txt')])],
  ['add a second document', (s) => pickFiles(s, 'con-docs-file', [new File(['A second letter, longer.'], 'letter two.txt')])],
  ['remove a document', (s) => click(s, s.find('con-doc-rm-0'))],
  ['name the AI again, with a Console made', (s) => type(s, s.get('being-name'), 'Sol Three')],
  ['name the steward again, with a Console made', (s) => type(s, s.get('steward-name'), 'Ana Two')],
  ['tick the third conversation, with a Console made', (s) => chooseThird(s, true)],
  ['untick the third conversation again', (s) => chooseThird(s, false)],
  ['untick the newest conversation, with a Console made', (s) => tick(s, s.find('cv-' + s.S.order.indexOf(keyOf(s, 'SeaGlass evenings'))), false)],
  ['tick it again', (s) => tick(s, s.find('cv-' + s.S.order.indexOf(keyOf(s, 'SeaGlass evenings'))), true)],
  // Moving in, with a Console made
  ['untick the Open WebUI home', (s) => tick(s, s.get('mi-home-owui'), false)],
  ['tick the Open WebUI home again', (s) => tick(s, s.get('mi-home-owui'), true)],
  ['untick the Tail', (s) => tick(s, s.get('mi-tail'), false)],
  ['tick the Tail again', (s) => tick(s, s.get('mi-tail'), true)],
  ['change the Tail\'s length', (s) => { s.get('mi-tail-n').value = '25'; s.fire(s.get('mi-tail-n'), 'change'); }],
  ['untick the Nook\'s Library', (s) => tick(s, s.get('mi-nook'), false)],
  ['untick the Open WebUI chats', (s) => tick(s, s.get('mi-owui'), false)],
  ['untick the chat app home', (s) => tick(s, s.get('mi-home-chat'), false)],
  ['untick the Nook home', (s) => tick(s, s.get('mi-home-nook'), false)],
  ['tick every home again', (s) => { ['mi-home-chat', 'mi-home-nook', 'mi-nook', 'mi-owui'].forEach((id) => tick(s, s.get(id), true)); }],
  // Going further
  ['choose who makes the Codex', (s) => { s.ui.goStep('further'); tick(s, s.find('gf-codex-maker-archivist'), true); }],
  ['paste a reply in Going further', (s) => type(s, s.find('gf-codex-reply'), 'Reply one. Locator: none')],
  ['go to the next batch', (s) => click(s, s.find('gf-codex-next'))],
  ['go back a batch', (s) => click(s, s.find('gf-codex-back'))],
  ['choose another maker for the Codex', (s) => tick(s, s.find('gf-codex-maker-being'), true)],
  ['choose who makes the Life Map', (s) => tick(s, s.find('gf-lifeMap-maker-being'), true)],
  ['paste a Life Map', (s) => type(s, s.find('gf-lifeMap-doc'), lifeMapText(s))],
  ['check the Life Map\'s quotes', (s) => click(s, s.find('gf-lifeMap-check'))],
  ['keep the Life Map as it is', (s) => click(s, s.find('gf-lifeMap-keep'))],
  ['take out the quotes not found', (s) => click(s, s.find('gf-lifeMap-remove'))],
  ['tick a passage from Going further', (s) => { s.ui.goStep('console'); tick(s, quoteBox(s, false), true); }],
  ['untick it', (s) => tick(s, quoteBox(s, true), false)],
  ['choose who makes the Index', (s) => { s.ui.goStep('further'); tick(s, s.find('gf-index-maker-being'), true); }],
  ['paste the Index\'s replies and join the cards', (s) => {
    const n = GF.batches(s.S.library).length;
    for (let i = 0; i < n; i++) { type(s, s.find('gf-index-reply'), 'CARD ' + i + '\nTitle: card ' + i + '\nEND CARD'); if (i < n - 1) click(s, s.find('gf-index-next')); }
    click(s, s.find('gf-index-join'));
  }],
  ['tick the third conversation, with Going further done', (s) => chooseThird(s, true)],
  ['untick the third conversation, with Going further done', (s) => chooseThird(s, false)],
  ['choose the other version of the first reply', (s) => inReader(s, 'Garden', () => click(s, ['Previous', 'Next'].map((w) => byLabel(s, w + ' version of ' + mNum(2))).find((b) => b && !('disabled' in b.attrs))))],
  ['use the export\'s version again', (s) => inReader(s, 'Garden', () => click(s, s.get('reader-export-version')))],
  ['skip Going further', (s) => click(s, s.get('gf-skip'))],
  // a Console written elsewhere
  ['choose "I already have a Console"', (s) => { s.ui.goStep('console'); radio(s, 'con-mode', 'own'); }],
  ['paste a Console', (s) => type(s, s.get('con-own-text'), 'My Console words.')],
  ['open the same words from a file', (s) => pickFiles(s, 'con-own-file', [new File(['My Console words.'], 'mine.md')])],
  ['open other words from another file', (s) => pickFiles(s, 'con-own-file', [new File(['My Console, longer words.'], 'mine two.md')])],
  ['choose "Make a Console here" again', (s) => radio(s, 'con-mode', 'make')]
];

const chooseThird = (s, on) => { const i = s.S.order.indexOf(keyOf(s, 'Third')); tick(s, s.find('cv-' + i), on); };
async function inReader(s, title, act) { s.ui.openReader(keyOf(s, title)); await act(); s.get('reader').close(); }

/* A passage from Going further's checked quotes, on The Console: its box, ticked or not */
const quoteBox = (s, on) => s.findAll((e) => e.tag === 'input' && e.attrs.type === 'checkbox' && /-words$/.test(e.attrs['aria-describedby'] || '') && e.checked === on).pop();

function lifeMapText(s) {
  const m = GF.libraryMessages(s.S.library).byLocator;
  const loc = Object.keys(m).find((k) => m[k].body.includes('Answer 1 sea glass'));
  return '# Life Map of Sol\n\n## Chapter 1: Evenings (2025)\nQUOTE\nAnswer 1 sea glass words\nLocator: ' + loc + '\nEND QUOTE\n' +
    'QUOTE\nwords never said\nLocator: ' + loc + '\nEND QUOTE\n';
}

test('every field a save writes, changed through the page after a save, is unsaved work and clears the saved cards', async () => {
  const s = screen({ controls: true });
  await s.ui.loadFiles([asFile(history(), 'conversations.json')]);
  await s.S.loaded.hashing;
  const keys = s.S.loaded.conversations.map((c) => c.key);
  type(s, s.get('being-name'), 'Sol'); type(s, s.get('steward-name'), 'Ana');
  radio(s, 'vsize', '10000');
  ['Garden', 'SeaGlass evenings'].forEach((t) => s.ui.setChosen(keyOf(s, t), true));
  s.ui.goStep('moving');
  ['mi-home-chat', 'mi-home-owui', 'mi-home-nook', 'mi-tail', 'mi-nook', 'mi-owui'].forEach((id) => tick(s, s.get(id), true));
  let f = await saved(s);
  assert.ok(GF.batches(s.S.library).length >= 2, 'two batches or more');
  const seen = new Set(), covered = new Map();
  Object.keys(records(f)).forEach((k) => seen.add(patternOf(k, keys)));
  const notChanged = [];
  for (const [what, step, kind] of STEPS) {
    assert.ok(cardsUp(s), what + ': the saved cards are up before the step');
    assert.equal(leaving(s), false, what + ': nothing unsaved before the step');
    try { await step(s); } catch (e) { e.message = what + ': ' + e.message; throw e; }
    await settle(kind);
    assert.equal(leaving(s), true, what + ': the leave-page warning');
    if (kind !== 'notes') assert.match(s.ui.unsavedLine(), /^Not in a saved folder: .+\. Opening the new file replaces (it|them)\.$/, what + ': the line naming what is unsaved');
    assert.ok(cardsGone(s), what + ': the saved cards are cleared');
    const g = await saved(s);
    const ch = changedPatterns(records(f), records(g), keys);
    if (!differs(records(f), records(g))) notChanged.push(what);
    ch.forEach((p) => { if (!covered.has(p)) covered.set(p, what); });
    Object.keys(records(g)).forEach((k) => seen.add(patternOf(k, keys)));
    f = g;
  }
  assert.deepEqual(notChanged, [], 'every step changes what a save writes');
  const left = [...seen].filter((p) => !covered.has(p) && !NO_CONTROL.some(([re]) => re.test(p))).sort();
  assert.deepEqual(left, [], 'every saved field is changed by a step, or is listed with the reason no control changes it');
});

/* The three seen by a reader, each as a person meets it. */
test('the Console\'s source note, the batch shown and a checklist tick are each unsaved, and each clears the saved card', async () => {
  const s = screen({ controls: true });
  await s.ui.loadFiles([asFile(history(), 'conversations.json')]);
  await s.S.loaded.hashing;
  type(s, s.get('being-name'), 'Sol'); type(s, s.get('steward-name'), 'Ana');
  radio(s, 'vsize', '10000');
  s.ui.setChosen(keyOf(s, 'Garden'), true);
  s.ui.goStep('console'); radio(s, 'con-mode', 'own'); type(s, s.get('con-own-text'), 'My Console words.');
  s.ui.goStep('further'); tick(s, s.find('gf-codex-maker-archivist'), true);
  s.ui.goStep('moving'); tick(s, s.get('mi-home-chat'), true);
  await saved(s);
  await pickFiles(s, 'con-own-file', [new File(['My Console words.'], 'mine.md')]);
  await settle();
  assert.equal(s.ui.unsavedLine(), 'Not in a saved folder: the Console you already have. Opening the new file replaces it.');
  assert.ok(cardsGone(s), 'the Console opened from a file');
  await saved(s);
  click(s, s.find('gf-codex-next'));
  await settle();
  assert.equal(s.ui.unsavedLine(), 'Not in a saved folder: Going further. Opening the new file replaces it.');
  assert.ok(cardsGone(s), 'the next batch');
  await saved(s);
  tick(s, s.get('ck-gpt'), true);
  await settle();
  assert.equal(s.ui.unsavedLine(), 'Not in a saved folder: the checklist. Opening the new file replaces it.');
  assert.ok(cardsGone(s), 'a checklist tick');
});
