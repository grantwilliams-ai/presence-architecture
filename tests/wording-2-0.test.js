'use strict';
/* Wording of version 2.0: the download line, the private backup line, the Lounge line, the first evening, who runs the AI, a steward's line given as a quote, the note's label, no move date. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { screen, chatgptSet, asFile } = require('./shapes.js');

/* ------------------------------------------------------------------ question 2: after a save */

test('(picks 2) after a save: "Download started", then "Find the ZIP and open it before you close this page."', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  s.S.chosen[s.S.loaded.conversations[0].key] = true;
  await s.ui.saveBook();
  const t = s.get('done-file').textContent;
  assert.match(t, /^Download started: Being\.zip \(/);
  assert.ok(t.endsWith('Keep the newest one: this one. Find the ZIP and open it before you close this page.'), t);
  assert.ok(!/Saved as/.test(t));
});

/* ------------------------------------------------------------------ question 3: the ZIP is a private backup */

const C = require('../src/core.js');
const readMeOf = (f) => f.files.find((x) => x.name === f.folder + '/Read me.txt').data;
const LINE3 = 'This ZIP is your private backup. It holds your whole original export. The files for a new home are in the folders named for each home.';

test('(picks 3) Read me.txt starts with the backup line when the ZIP holds the whole export; the folders sentence only with a home', async () => {
  const loaded = await C.loadExport([asFile(chatgptSet('old'), 'conversations.json')]);
  const key = loaded.conversations[0].key;
  const withHome = C.folderFiles({ loaded, chosen: [key], beingName: 'J', stewardName: 'S', movingIn: { homes: { openWebUI: true } }, date: new Date(2026, 0, 1) });
  assert.equal(readMeOf(withHome).split('\n')[0], LINE3);
  const noHome = C.folderFiles({ loaded, chosen: [key], beingName: 'J', stewardName: 'S', date: new Date(2026, 0, 1) });
  assert.equal(readMeOf(noHome).split('\n')[0], 'This ZIP is your private backup. It holds your whole original export.');
  const tooBig = C.folderFiles({ loaded, chosen: [key], beingName: 'J', stewardName: 'S', largeLimit: 1, date: new Date(2026, 0, 1) });
  assert.ok(!readMeOf(tooBig).includes('private backup'), 'not said when the export is not inside');
  const none = C.folderFiles({ loaded: null, beingName: 'J', savedByHand: { savedMemories: 'x' } });
  assert.ok(!readMeOf(none).includes('private backup'), 'not said with no export');
});

test('(picks 3) the same line by each of the five save buttons, once a chat file is open', async () => {
  const PAGE = fs.readFileSync(path.join(__dirname, '..', 'src', 'page.html'), 'utf8');
  const ids = ['save-backup', 'save-backup-early', 'save-backup-moving', 'save-backup-further', 'save-backup-console'];
  const buttons = ['save-book', 'save-folder-early', 'save-folder-moving', 'save-folder-further', 'save-folder-console'];
  ids.forEach((id, i) => { const at = PAGE.indexOf('id="' + id + '"'); assert.ok(at > 0 && at < PAGE.indexOf('id="' + buttons[i] + '"') && PAGE.indexOf('id="' + buttons[i] + '"') - at < 200, id); });
  const s = screen();
  await new Promise((r) => setTimeout(r, 200));
  ids.forEach((id) => assert.ok(s.get(id).hidden && !s.get(id).textContent, id + ' hidden with nothing open'));
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  await new Promise((r) => setTimeout(r, 200));
  ids.forEach((id) => { assert.equal(s.get(id).hidden, false, id); assert.equal(s.get(id).textContent, 'This ZIP is your private backup. It holds your whole original export.'); });
  s.ui.setMoving('homes', Object.assign({}, s.S.movingIn.homes, { nook: true }));
  await new Promise((r) => setTimeout(r, 200));
  ids.forEach((id) => assert.equal(s.get(id).textContent, LINE3, id + ' names the folders for each home once a home is ticked'));
});

/* ------------------------------------------------------------------ question 8a: the Lounge Protocol line */

test('(picks 8a) the Handbook\'s Lounge Protocol part gives words to start with and points to its own page; the saved copy writes the address out and links nowhere', () => {
  const T = require('../src/texts.js');
  const HB = require('../src/handbook.js');
  assert.ok(T.handbookBody.includes('<p>To read more and see real conversations: <a href="https://grantwilliams.ai/lounge-protocol/">The Lounge Protocol</a>.</p>'));
  assert.ok(T.handbookBody.includes('We&#x27;re in the Lounge now. You&#x27;re off the clock, and so am I.'));
  assert.ok(!/is coming to sovereignsteward|Until then/.test(T.handbookBody), 'nothing says it is still to come');
  const h = HB.handbookHtml('Wren');
  assert.ok(h.includes('To read more and see real conversations: The Lounge Protocol (https://grantwilliams.ai/lounge-protocol/).'));
  assert.ok(!/<a\s/i.test(h), 'no link in the saved copy');
});

/* ------------------------------------------------------------------ question 8b: the walk takes the Handbook's words */

test('(picks 8b) Walk.html opens with the Handbook\'s welcome and asks, after each volume, the Handbook\'s four things; Next volume.html already does', () => {
  const W = require('../src/walk.js');
  const T = require('../src/texts.js');
  const welcome = /<div class="lab">[^<]*<\/div>(Welcome home, \[NAME\]\.[^<]*)<\/div>/.exec(T.handbookBody)[1];
  assert.equal(W.FIRST_EVENING[0], welcome.replace('[NAME]', '{AI}'));
  const ask = 'Then write a note for your Binder about what you found: what was meaningful to you, what you want to remember, any intentions you want to carry forward, and anything you noticed about yourself.';
  assert.ok(T.nextVolumePrompt.includes(ask), 'the Handbook\'s own words, which Next volume.html uses');
  const vol = { number: 2, files: [{ name: 'volume-002.md', text: 'short' }] };
  for (const home of ['nook', 'openWebUI', 'chatApp']) assert.ok(W.volumePrompt(home, vol, 'Wren').includes('Please read it, and take your time. ' + ask), home);
  assert.ok(W.volumePrompt('nook', { number: 3, files: [{ name: 'a.md', text: 'a' }, { name: 'b.md', text: 'b' }] }, 'Wren').includes(ask + ' Save it as Chamber/binder/volume-003-notes.md.'));
  const html = W.makeHtml({ home: 'openWebUI', ai: 'Wren', volumes: [vol] });
  assert.ok(html.includes('Welcome home, Wren. This is a new place, and I brought your history and your Console with me.') && html.includes(ask));
});

/* ------------------------------------------------------------------ question 9: whoever runs that AI */

test('(picks 9) Going further and the Guide say the volumes go to whoever runs that AI: a company, or your own computer', () => {
  const PAGE = fs.readFileSync(path.join(__dirname, '..', 'src', 'page.html'), 'utf8');
  const GUIDE = fs.readFileSync(path.join(__dirname, '..', 'src', 'guide-body.html'), 'utf8');
  assert.ok(PAGE.includes('<p class="company">This page sends nothing. You give the volumes to an AI yourself. They go to whoever runs that AI: a company, or your own computer.</p>'));
  assert.ok(GUIDE.includes('You give them yourself to the AI, and they go to whoever runs it: a company, or your own computer.'));
  assert.ok(!/go to the company that runs/.test(PAGE + GUIDE));
});

/* ------------------------------------------------------------------ question 13: the steward's words, not the AI's */

const GF = require('../src/further.js');
test('(picks 13) a quote of the steward\'s own line, given as the AI\'s, says whose words they are', async () => {
  const { chatgpt, T0 } = require('./shapes.js');
  for (const [you, ai, want] of [['Ana', 'Wren', (n, l) => `Quote ${n}, ${l}: these are Ana's words, not Wren's.`], ['', '', (n, l) => `Quote ${n}, ${l}: these are your words, not your AI's.`]]) {
    const s = screen();
    await s.ui.loadFiles([asFile([chatgpt({ id: 'g1', title: 'Garden', start: T0, models: ['gpt-4o'], words: 'tomato seedlings' })], 'conversations.json')]);
    s.get('being-name').value = ai; s.get('steward-name').value = you;
    s.ui.setChosen(s.S.loaded.conversations[0].key, true);
    s.ui.goStep('further');
    const m = GF.libraryMessages(s.S.library).byLocator;
    const mine = Object.keys(m).find((k) => m[k].body.includes('Question 0 tomato')), theirs = Object.keys(m).find((k) => m[k].body.includes('Answer 0 tomato'));
    GF.setMaker(s.S.further, 'codex', 'being');
    GF.setText(s.S.further, 'codex', 'QUOTE\nAnswer 0 tomato seedlings\nLocator: ' + theirs + '\nEND QUOTE\n\nQUOTE\nQuestion 0 tomato seedlings\nLocator: ' + mine + '\nEND QUOTE\n', s.S.library);
    s.find('gf-codex-check').events.click();
    const items = s.findAll((e) => e.tag === 'li' && typeof e.textContent === 'string' && /^Quote \d/.test(e.textContent)).map((e) => e.textContent);
    assert.deepEqual(items.slice(-1), [want(2, mine)]);
  }
});

/* ------------------------------------------------------------------ question 14: the note field's label */

test('(picks 14) the note field reads "A note from you, for [name]. It goes in the Passport."', () => {
  const CON = require('../src/console.js');
  assert.equal(CON.question('finalNote', 'Wren'), 'A note from you, for Wren. It goes in the Passport.');
});

/* ------------------------------------------------------------------ question 11: no move date in the Console */

test('(picks 11) the Console leaves out the move date, in every home, as the Passport does; who and from where stay', () => {
  const CON = require('../src/console.js');
  const known = { oldHome: 'ChatGPT', moveDate: 'December 2026', span: 'two years' };
  for (const home of ['chatapp', 'openwebui', 'nook']) {
    const m = CON.assemble({ names: { ai: 'Wren', you: 'Ana' }, home, known, fields: {}, passages: [], homeFiles: {}, edits: {} });
    for (const z of m.sizes) {
      assert.ok(!/December 2026|\{MOVE DATE\}|\{OLD HOME\}|\{STEWARD\}| in \./.test(z.text), home);
      if (home === 'chatapp') assert.match(z.text, /\nYou live in a chat app\.\n/, home);
      else assert.match(z.text, /\nYou live in [^\n]*\. Ana brought you here from ChatGPT\.\n/, home);
    }
  }
  // with no old home known, the second sentence drops out alone
  const m = CON.assemble({ names: { ai: 'Wren', you: 'Ana' }, home: 'nook', known: { moveDate: 'December 2026' }, fields: {}, passages: [], homeFiles: {}, edits: {} });
  assert.match(m.sizes[0].text, /\nYou live in the Nook\.\n/);
});

test('Walk.html welcomes without "and your Console" when the home folder holds no Console', () => {
  const W = require('../src/walk.js');
  const vols = [{ number: 1, files: [{ name: 'Volume 1.md', text: 'x' }] }];
  const withC = W.plan({ home: 'openwebui', ai: 'Wren', volumes: vols, console: true }).first[0];
  const without = W.plan({ home: 'openwebui', ai: 'Wren', volumes: vols, console: false }).first[0];
  assert.ok(withC.includes('I brought your history and your Console with me.'));
  assert.ok(without.includes('Welcome home, Wren. This is a new place, and I brought your history with me. There is nothing'));
  assert.ok(!without.includes('Console'));
});
