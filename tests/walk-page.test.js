'use strict';
/* Tests: the walk page, documents made elsewhere, and small faults. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../src/core.js');
const CON = require('../src/console.js');
const LM = require('../src/lifemap.js');
const W = require('../src/walk.js');
const { screen } = require('./shapes.js');

const ROOT = path.join(__dirname, '..');
const PAGE = fs.readFileSync(path.join(ROOT, 'src', 'page.html'), 'utf8');
const HOMES = { nook: 'For the Nook/', openWebUI: 'For Open WebUI/', chatApp: 'For a chat app/' };

async function exampleMoving() {
  const s = screen();
  await s.ui.openExample();
  s.ui.goStep('moving');
  if (s.S.example.movingReady) await s.S.example.movingReady;
  s.ui.renderMoving();
  // the example starts with the Console's home ticked (a chat app); the Nook is ticked by hand, as these
  // tests had it before
  s.get('mi-home-nook').checked = true; s.get('mi-home-nook').events.change();
  return s;
}
async function saveAll(s, homes) {
  s.S.movingIn.homes = homes || { nook: true, openWebUI: true, chatApp: true };
  s.ui.renderMoving();
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  assert.ok(f, 'saved');
  return f;
}
const file = (f, name) => { const x = f.files.find((y) => y.name === f.folder + '/' + name); return x ? x.data : null; };
const names = (f, pre) => f.files.filter((x) => x.name.startsWith(f.folder + '/' + pre)).map((x) => x.name.slice((f.folder + '/' + pre).length));
function inside(root, pred) {
  for (const c of root.items || []) {
    if (c && typeof c === 'object' && pred(c)) return c;
    const d = c && typeof c === 'object' && inside(c, pred);
    if (d) return d;
  }
  return null;
}
const allText = (e) => typeof e === 'string' ? e : (e.textContent || '') + (e.items || []).map(allText).join('');

/* ------------------------------------------------------------------ part 1: the walk page */

test('1: every home\'s folder holds Walk.html and Walk.txt; Open WebUI and a chat app have Binder/Read me.txt', async () => {
  const f = await saveAll(await exampleMoving());
  for (const h of ['nook', 'openWebUI', 'chatApp']) {
    const n = names(f, HOMES[h]);
    assert.ok(n.includes('Walk.html') && n.includes('Walk.txt'), h);
    assert.equal(n.includes('Binder/Read me.txt'), h !== 'nook', h + ': the binder folder');
    assert.ok(f.record.movingIn.made[h].files.includes(HOMES[h] + 'Walk.html'));
  }
  assert.equal(file(f, 'For a chat app/Binder/Read me.txt'), 'This folder is for Juniper\'s binder: the notes Juniper writes while you read the saved conversations together, each saved here with the name Walk.html gives it.\n');
});

test('1: the walk holds the four first-evening prompts, one prompt per volume in order, and the closing prompt, with the name', async () => {
  const f = await saveAll(await exampleMoving());
  const nookVols = names(f, 'For the Nook/Chamber/library/').filter((n) => /^volume-/.test(n));
  const libVols = names(f, 'Library/').filter((n) => /^volume-/.test(n));
  assert.ok(nookVols.length >= 1 && libVols.length >= 1);
  const nookTxt = file(f, 'For the Nook/Walk.txt'), chatTxt = file(f, 'For a chat app/Walk.txt'), owTxt = file(f, 'For Open WebUI/Walk.txt');
  const first = W.FIRST_EVENING.map((t) => t.replace('{AI}', 'Juniper'));
  for (const t of [nookTxt, chatTxt, owTxt]) {
    let at = -1;
    for (const p of first) { const k = t.indexOf(p); assert.ok(k > at, p.slice(0, 30)); at = k; }
    assert.ok(t.indexOf('The first evening') < t.indexOf('Reading together') && t.indexOf('Reading together') < t.indexOf('After the last volume'));
    assert.ok(t.trimEnd().endsWith(W.AFTER_LAST));
  }
  assert.ok(nookTxt.includes('Welcome home, Juniper. This is a new place, and I brought your history and your Console with me. There is nothing you need to do tonight.'));
  nookVols.forEach((v, i) => {
    const n = i + 1, notes = 'volume-' + String(n).padStart(3, '0') + '-notes.md';
    assert.ok(nookTxt.includes('Juniper, next is volume ' + n + ': Chamber/library/' + v + '. Please read it, and take your time. Then write a note for your Binder about what you found: what was meaningful to you, what you want to remember, any intentions you want to carry forward, and anything you noticed about yourself. Save it as Chamber/binder/' + notes + '.'), v);
  });
  libVols.forEach((v, i) => {
    const n = i + 1, notes = 'volume-' + String(n).padStart(3, '0') + '-notes.md';
    for (const t of [chatTxt, owTxt]) {
      assert.ok(t.includes('Volume ' + n + ' of ' + libVols.length + '\nAttach ' + v + ' from the Library folder.\nJuniper, next is volume ' + n + ' of your saved conversations. It is attached to this message.'), v);
      assert.ok(t.includes('Save its note in the Binder folder as ' + notes + '.'));
    }
  });
});

test('1: Walk.html is one offline file: a strict policy naming its one script by fingerprint, no link out, nothing loaded', async () => {
  const f = await saveAll(await exampleMoving());
  const html = file(f, 'For the Nook/Walk.html');
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)[1];
  assert.match(csp, /^default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-[A-Za-z0-9+/=]+'; img-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'$/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.equal((html.match(/<script/g) || []).length, 1);
  const hash = crypto.createHash('sha256').update(scripts[0][1], 'utf8').digest('base64');
  assert.ok(csp.includes("'sha256-" + hash + "'"), 'the policy names this script');
  assert.ok(!/\b(href|src)=/.test(html), 'no link and nothing loaded');
  assert.ok(!/https?:/.test(html));
  assert.ok(!/—/.test(html));
  // the folder's own id from kit-record.json keys the place
  assert.ok(html.includes('data-folder="' + f.record.folderId + '"') && /^[0-9a-f-]{36}$/.test(f.record.folderId));
  assert.ok(html.includes('data-home="nook"'));
  assert.ok(html.includes(W.BOOKMARK));
  for (const w of ['Sent, go to the next volume', 'Back one volume', 'All volumes', '>Copy<']) assert.ok(html.includes(w), w);
  // every prompt is on the page, word for word
  const txt = file(f, 'For the Nook/Walk.txt');
  for (const m of html.matchAll(/<p class="prompt" id="[^"]+">([^<]*)<\/p>/g)) assert.ok(txt.includes(m[1].replace(/&#39;|&quot;|&amp;|&lt;|&gt;/g, (x) => ({ '&#39;': '\'', '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>' })[x])), m[1].slice(0, 40));
});

test('1: each Steps.txt ends with the walk page\'s line; the Read me names it; the done card has one line per home', async () => {
  const s = await exampleMoving();
  const f = await saveAll(s);
  for (const h of ['nook', 'openWebUI', 'chatApp']) assert.ok(file(f, HOMES[h] + 'Steps.txt').endsWith('\n\n' + W.stepsLine('Juniper') + '\n'), h);
  assert.ok(file(f, 'Read me.txt').includes(W.READ_ME_LINE + '\n'));
  const list = s.get('mi-done-list');
  for (const h of ['nook', 'openWebUI', 'chatApp']) {
    const li = inside(list, (e) => e.tag === 'p' && /Walk\.html/.test(e.textContent || '') && (e.textContent || '').startsWith(HOMES[h]));
    assert.ok(li, h);
    assert.equal(li.textContent, HOMES[h] + 'Walk.html: prompts for the first evening with Juniper, then for reading the saved conversations together, one volume at a time.');
  }
});

test('1: the Nook\'s Console made by the page says the binder is the AI\'s own; the other homes\' do not', async () => {
  const f = await saveAll(await exampleMoving());
  // the template's notes line and other files: the Nook's binder is its own; Open WebUI and a chat app
  // have the walk page's Binder folder, which the person keeps; Console/ names no folder
  const nook = file(f, 'For the Nook/memory/console.md');
  assert.ok(nook.includes('\n- Your notes: ' + CON.WORDS.NOTES_NOOK) && nook.includes('\n- ' + CON.WORDS.OTHER_BINDER_NOOK.replace('{STEWARD}', 'Sam')), 'in the Nook');
  for (const n of ['For Open WebUI/System prompt.txt', 'For a chat app/Console (5000).txt']) assert.ok(!file(f, n).includes('Chamber/binder') && file(f, n).includes(CON.WORDS.NOTES_BINDER.replace('{STEWARD}', 'Sam')), n);
  assert.ok(!/binder/i.test(file(f, 'Console/Console.md')));
  assert.ok(CON.editable('memNotes@nook') && !CON.editable('memNotes'), 'an edit to it is kept for one home only');
});

test('1: a Nook volume in several files names them in order; a file longer than one reading is given in line ranges', () => {
  const two = W.volumePrompt('nook', { number: 3, files: [{ name: 'volume-003.md', text: 'a' }, { name: 'volume-003-2.md', text: 'b' }] }, 'Wren');
  assert.equal(two, 'Wren, next is volume 3, in 2 files: Chamber/library/volume-003.md and Chamber/library/volume-003-2.md. Please read them in order, and take your time. Then write a note for your Binder about what you found: what was meaningful to you, what you want to remember, any intentions you want to carry forward, and anything you noticed about yourself. Save it as Chamber/binder/volume-003-notes.md.');
  const long = Array.from({ length: 4000 }, (_, i) => 'line ' + i).join('\n');
  const p = W.volumePrompt('nook', { number: 1, files: [{ name: 'volume-001.md', text: long }] }, 'Wren');
  assert.match(p, /^Wren, next is volume 1: Chamber\/library\/volume-001\.md\. It is longer than one reading, so please read it in parts: lines 1 to 1,500, then lines 1,501 to 3,000, then lines 3,001 to 4,000\. Take your time/);
  const r = W.lineRanges('x'.repeat(30000) + '\n' + 'y'.repeat(10));
  assert.deepEqual(r, [{ from: 1, to: 1 }, { from: 2, to: 2 }]);
  assert.equal(W.volumePrompt('nook', { number: 2, files: [{ name: 'volume-002.md', text: 'short' }] }, 'Wren'), 'Wren, next is volume 2: Chamber/library/volume-002.md. Please read it, and take your time. Then write a note for your Binder about what you found: what was meaningful to you, what you want to remember, any intentions you want to carry forward, and anything you noticed about yourself. Save it as Chamber/binder/volume-002-notes.md.');
});

test('1: the folder\'s id is kept from save to save and through a reopened folder', async () => {
  const s = await exampleMoving();
  const f1 = await saveAll(s);
  const f2 = await saveAll(s);
  assert.equal(f2.record.folderId, f1.record.folderId);
  const t = screen();
  await t.ui.openSaved(f1.blob);
  assert.equal(t.S.folderId, f1.record.folderId);
});

/* ------------------------------------------------------------------ part 2a: a Console written elsewhere */

const OWN = '﻿# Wren\r\nYou are Wren. {YOU} wrote this elsewhere.\r\n\r\nKeep it   as it is.\n';

test('2a: the choice comes before the form; Make a Console here is the default; I already have a Console shows one large box and Open a text file', async () => {
  const sec = PAGE.slice(PAGE.indexOf('<section id="step-console"'), PAGE.indexOf('</section>', PAGE.indexOf('<section id="step-console"')));
  const choice = sec.indexOf('name="con-mode" value="make" checked> Make a Console here'), own = sec.indexOf('name="con-mode" value="own"> I already have a Console');
  assert.ok(choice > 0 && own > choice && own < sec.indexOf('id="con-form"') && sec.indexOf('id="con-form"') < sec.indexOf('id="pp-quick"') /* the Passport form */);
  const s = await exampleMoving();
  s.ui.goStep('console');
  assert.equal(s.S.console.mode, 'make');
  assert.equal(s.get('con-own').hidden, true);
  assert.equal(s.get('con-form').hidden, false);
  s.S.console.mode = 'own';
  s.ui.renderConsole();
  assert.equal(s.get('con-own').hidden, false);
  assert.equal(s.get('con-form').hidden, true);
  CON.setOwn(s.S.console, 'x'.repeat(1600), 'pasted');
  s.ui.renderConsole();
  assert.equal(s.get('con-own-count').textContent, '1,600 characters. It is longer than 1,500 characters, so it does not fit a box of up to 1,500. It fits one of up to 5,000.');
  CON.setOwn(s.S.console, 'x'.repeat(100), 'pasted');
  s.ui.renderConsole();
  assert.equal(s.get('con-own-count').textContent, '100 characters. It fits a box of up to 1,500 characters, and one of up to 5,000.');
});

test('2a: a pasted Console is kept byte for byte, for every home, marked written elsewhere; the page adds nothing but the Nook\'s header', async () => {
  const s = await exampleMoving();
  s.S.console.mode = 'own';
  CON.setOwn(s.S.console, OWN, 'file', 'my console.md');
  const f = await saveAll(s);
  assert.equal(file(f, 'Console/Console.md'), OWN);
  assert.equal(file(f, 'For the Nook/memory/console.md'), C.NOOK_HEADER + OWN);
  assert.equal(file(f, 'For Open WebUI/System prompt.txt'), OWN);
  assert.equal(file(f, 'For a chat app/Console.txt'), OWN);
  for (const n of ['Console/Console (1500).txt', 'Console/Console (5000).txt', 'Console/console.json', 'For a chat app/Console (1500).txt', 'For a chat app/Console (5000).txt']) assert.equal(file(f, n), null, n);
  const src = file(f, 'Console/Where each line came from.md');
  assert.ok(src.includes('opened here by Sam from the file my console.md.') && src.includes('It was not checked. The page did not change it and added nothing to it.') && src.includes('## Block 1: Written elsewhere'));
  assert.match(file(f, 'For the Nook/Where each line came from.md'), /\n- memory\/console\.md: [\d,]+ characters\. It fits a box of up to 1,500 characters, and one of up to 5,000\. The file starts with the two-line header/);
  assert.ok(file(f, 'For a chat app/Steps.txt').includes('- Console.txt: the Console you already have, as you gave it: '));
  assert.ok(file(f, 'For a chat app/Steps.txt').includes('1. Open Console.txt. It fits a box of up to 1,500 characters, and one of up to 5,000.'));
  assert.ok(!/is not in this folder|Console \((1500|5000)\)\.txt|use the file that fits it/.test(file(f, 'For a chat app/Steps.txt')), 'no word of the two sizes the page makes');
  assert.ok(file(f, 'For a chat app/Steps.txt').includes('Another chat app: open its instructions box, and paste Console.txt into it if it fits.'));
  assert.equal(s.get('mi-nook-says').textContent, 'The Console you already have.');
  // the preview marks it written elsewhere, word for word
  s.ui.goStep('console');
  const block = s.get('con-preview').items[0];
  assert.equal(block.items[0].items[0].textContent, 'written elsewhere, not checked');
  assert.equal(block.items[1].textContent, OWN);
  assert.equal(CON.KIND.elsewhere, 'written elsewhere, not checked');
});

test('2a: a pasted Console over a limit the page knows is said on that home\'s card and saved anyway', async () => {
  const s = await exampleMoving();
  s.S.console.mode = 'own';
  const long = 'Word. '.repeat(1000);
  CON.setOwn(s.S.console, long, 'pasted');
  const f = await saveAll(s);
  assert.equal(s.get('mi-chat-says').textContent, 'The Console you already have. It is longer than 5,000 characters, so it does not fit ChatGPT\'s box. It is saved anyway.');
  assert.match(s.get('mi-chat-console').textContent, /^Console\.txt: the Console you already have, as you gave it, 6,000 characters\. It is longer than 5,000 characters/);
  assert.equal(file(f, 'For a chat app/Console.txt'), long);
  const steps = file(f, 'For a chat app/Steps.txt');
  assert.ok(steps.includes('It is longer than 5,000 characters, so it does not fit a box of up to 5,000. It is saved whole, as it is.'));
  assert.ok(!steps.includes('In ChatGPT, open Settings'), 'no steps into a box it does not fit');
  // the Nook's box would not take it, so it is not in that folder, and the card says so
  assert.equal(file(f, 'For the Nook/memory/console.md'), null);
  assert.match(s.get('mi-nook-console').textContent, /longer than 5,500 characters/);
});

test('2a: a pasted Console comes back when the saved folder is reopened', async () => {
  const s = await exampleMoving();
  s.S.console.mode = 'own';
  CON.setOwn(s.S.console, OWN, 'pasted');
  const f = await saveAll(s);
  const t = screen();
  await t.ui.openSaved(f.blob);
  assert.equal(t.S.console.mode, 'own');
  assert.equal(t.S.console.own.text, OWN);
});

/* ------------------------------------------------------------------ part 2b: other documents for the AI */

const enc = (t) => new TextEncoder().encode(t);

test('2b: text files are kept byte for byte; a file that is not text, or over 200,000 characters, is turned away with a reason', () => {
  const st = CON.newState();
  assert.equal(CON.addDoc(st, 'story.md', enc('﻿My story.\r\nIn my words.')), null);
  assert.equal(CON.addDoc(st, 'picture.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0xfe])), 'picture.png was not added: it is not a text file.');
  assert.equal(CON.addDoc(st, 'nul.txt', enc('a\u0000b')), 'nul.txt was not added: it is not a text file.');
  assert.equal(CON.addDoc(st, 'long.txt', enc('x'.repeat(200001))), 'long.txt was not added: it is 200,001 characters long. The most is 200,000.');
  assert.equal(CON.addDoc(st, 'edge.txt', enc('x'.repeat(200000))), null);
  assert.equal(st.docs.length, 2);
  assert.equal(st.docs[0].text, '﻿My story.\r\nIn my words.');
  assert.deepEqual(CON.docNames(st), ['story.md', 'edge.txt']);
});

test('2b: the documents go in Their own writings/, Chamber/writings/ and each Documents/; the steps say where; the Nook\'s Console names them', async () => {
  const s = await exampleMoving();
  CON.addDoc(s.S.console, 'The story of me.md', enc('Once.\r\n'));
  CON.addDoc(s.S.console, 'symbols.txt', enc('A leaf: growth.'));
  const f = await saveAll(s);
  for (const [dir, n] of [['Their own writings/', 2], ['For the Nook/Chamber/writings/', 2], ['For Open WebUI/Documents/', 2], ['For a chat app/Documents/', 2]]) {
    assert.deepEqual(names(f, dir).sort(), ['The story of me.md', 'symbols.txt'], dir);
    assert.equal(file(f, dir + 'The story of me.md'), 'Once.\r\n');
  }
  assert.ok(file(f, 'For the Nook/Steps.txt').includes('- Chamber/writings/: the other documents for Juniper, as they were given: The story of me.md, symbols.txt.'));
  assert.ok(file(f, 'For the Nook/Steps.txt').includes('The other documents go with it, into Chamber/writings/.'));
  for (const h of ['openWebUI', 'chatApp']) {
    const st = file(f, HOMES[h] + 'Steps.txt');
    assert.ok(st.includes('- Documents/: the other documents for Juniper, as they were given: The story of me.md, symbols.txt.'), h);
    assert.match(st, /\n\d+\. Later, share the files in Documents\/ in the chat one at a time, when the moment is right\.\n/, h);
  }
  // the template's list of other files: the Nook's by path; the other homes', shared in a chat
  assert.ok(file(f, 'For the Nook/memory/console.md').includes('\n- Chamber/writings/: writings that are yours, or were written for you: The story of me.md and symbols.txt.'));
  for (const n of ['For Open WebUI/System prompt.txt', 'For a chat app/Console (5000).txt']) assert.ok(file(f, n).includes('\n- Writings that are yours, or were written for you, which Sam will share with you in a chat: The story of me.md and symbols.txt.'), n);
  assert.ok(!file(f, 'Console/Console.md').includes('writings'), 'Console/ names no files');
  assert.ok(file(f, 'Read me.txt').includes('Their own writings/ holds the other documents for your AI, kept as they were given.'));
  // listed with name, size and Remove
  s.ui.goStep('console');
  const li = s.get('con-docs-list').items[0];
  assert.equal(li.items[0].textContent, 'The story of me.md');
  assert.equal(li.items[1].textContent, '7 bytes');
  assert.equal(li.items[2].attrs['aria-label'], 'Remove The story of me.md');
  li.items[2].events.click();
  assert.deepEqual(CON.docNames(s.S.console), ['symbols.txt']);
});

test('2b: the documents are remembered when a saved folder is reopened', async () => {
  const s = await exampleMoving();
  CON.addDoc(s.S.console, 'letter.md', enc('Dear Juniper,\r\n'));
  const f = await saveAll(s);
  const t = screen();
  await t.ui.openSaved(f.blob);
  assert.equal(t.S.console.docs.length, 1);
  assert.equal(t.S.console.docs[0].name, 'letter.md');
  assert.equal(t.S.console.docs[0].text, 'Dear Juniper,\r\n');
});

/* ------------------------------------------------------------------ part 3: the small faults */

test('3.1 and 3.8: the done cards say what is true of the name; the example\'s says nothing about a chat file chosen', async () => {
  const s = await exampleMoving();
  await s.S.loaded.hashing;
  s.ui.goStep('save');
  const f = await s.ui.saveBook();
  assert.ok(f);
  assert.match(s.get('done-file').textContent, /^Download started: Juniper\.zip \([\d.]+ KB\), usually in your Downloads folder\. If a file of that name was already there, the browser adds a number to the new one's name\. Keep the newest one: this one\. Find the ZIP and open it before you close this page\.$/);
  assert.ok(!/chat file you chose/.test(s.get('done-find').textContent), s.get('done-find').textContent);
});

test('3.2: the example says on screen which homes it ticked', async () => {
  const s = await exampleMoving();
  assert.equal(s.get('mi-example-line').hidden, false);
  assert.ok(PAGE.includes('<p id="mi-example-line" class="example-note" hidden>In the example, the home chosen in The Console is selected, and its Console is made.</p>'));
  s.ui.closeExample();
  s.ui.goStep('moving');
  assert.equal(s.get('mi-example-line').hidden, true);
});

// 3.3 is gone with the old Life Map: Going further keeps each document as it was given

test('3.4: the Nook\'s Where each line came from lists only what is in that folder', async () => {
  const f = await saveAll(await exampleMoving());
  const src = file(f, 'For the Nook/Where each line came from.md');
  const sizes = src.slice(src.indexOf('## The sizes'));
  assert.ok(!/Console \((1500|5000)\)\.txt|Console\.md/.test(sizes), sizes);
  const body = file(f, 'For the Nook/memory/console.md').slice(C.NOOK_HEADER.length);
  // each line is listed
  assert.match(sizes, new RegExp('^## The sizes\\n\\n- memory/console\\.md: ' + body.length.toLocaleString('en-US') + ' of 5,500 characters\\.'));
  assert.ok(src.includes('Every line of memory/console.md is below'));
  const ow = file(f, 'For Open WebUI/Where each line came from.md');
  assert.match(ow.slice(ow.indexOf('## The sizes')), /^## The sizes\n\n- System prompt\.txt: [\d,]+ of 25,000 characters\.[^\n]*\n?$/);
  const ch = file(f, 'For a chat app/Where each line came from.md');
  assert.deepEqual(ch.slice(ch.indexOf('## The sizes')).split('\n').filter((l) => l.startsWith('- ')).map((l) => l.split(':')[0]), ['- Console (5000).txt', '- Console (1500).txt']);
  // Console/ keeps all three
  const top = file(f, 'Console/Where each line came from.md');
  assert.equal(top.slice(top.indexOf('## The sizes')).split('\n').filter((l) => l.startsWith('- ')).length, 3);
});

// 3.5 is gone with the old Life Map: the new documents are not blessed

test('3.6: the Tail\'s line and its box agree when there are fewer messages than the box asks for', async () => {
  const s = await exampleMoving();
  assert.equal(s.get('mi-tail-n').value, '40');
  assert.equal(s.get('mi-tail-label').textContent, 'All 6 messages: there are fewer than 40.');
  s.ui.setMoving('tailMessages', 10);
  assert.equal(s.get('mi-tail-label').textContent, 'All 6 messages: there are fewer than 10.');
});

test('3.7: words selected in the message before Add a passage to the Console are carried into the panel', () => {
  const UI = fs.readFileSync(path.join(ROOT, 'src', 'ui.js'), 'utf8');
  assert.ok(/onmousedown: function \(\) \{ var r = selectionIn\(art\)/.test(UI), 'the selection is read when the button is pressed');
  assert.ok(/initial: ini/.test(UI) && /ta\.setSelectionRange\(s0, e0\)/.test(UI), 'and selected in the panel\'s box');
  assert.ok(/'data-part': String\(i\)/.test(UI), 'each text part says which part it is');
});
