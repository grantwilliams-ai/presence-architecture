'use strict';
/* Tests: the quote check reads each message by its place, not by headings; the step path is Save, The Library,
   The Console, Moving in, with Going further optional and unnumbered after them; "#example" starts the made-up
   example; the saved folder's Read me.txt says which file to open first. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const GF = require('../src/further.js');
const { screen, chatgpt, asFile, T0 } = require('./shapes.js');

const ROOT = path.join(__dirname, '..');
const PAGE = fs.readFileSync(path.join(ROOT, 'src', 'page.html'), 'utf8');

/* ------------------------------------------------------------------ 1. the quote check */

test('a line in a message that looks like a conversation heading does not end the message for the quote check', async () => {
  // an invented message whose own text holds a line "## C12 My chapter title", and a quote from after that line
  const words = 'before the line.\n\n## C12 My chapter title\n\nThe words after the heading line are still mine, every one.';
  const conv = chatgpt({ id: 'h1', title: 'Chapters', start: T0, models: ['gpt-4o'], words });
  const L = await C.loadExport([asFile([conv], 'conversations.json')]);
  const lib = C.makeLibrary(L.conversations, { chosen: L.conversations.map((c) => c.key), beingName: 'Wren', stewardName: 'Ana', timeZone: 'UTC', volumeSize: 30000 });
  assert.ok(lib.volumes[0].text.includes('\n## C12 My chapter title\n'), 'the volume prints the line as it is');
  const loc = 'V001 C0001 M0002 id:a0';
  const msg = GF.libraryMessages(lib).byLocator[loc];
  assert.ok(msg && msg.body.includes('The words after the heading line are still mine, every one.'), 'the message runs past the line');
  assert.equal(msg.heading, 'C0001-M0002 | Wren | 2025-02-01 12:01 (UTC+00:00)');
  const doc = ['QUOTE', 'The words after the heading line are still mine, every one.', 'Locator: ' + loc, 'END QUOTE', '',
    'QUOTE', '## C12 My chapter title\n\nThe words after', 'Locator: ' + loc, 'END QUOTE', '',
    'QUOTE', 'Words nobody wrote here at all.', 'Locator: ' + loc, 'END QUOTE', ''].join('\n');
  const ch = GF.checkText(doc, lib);
  assert.deepEqual([ch.quotes.length, ch.exact, ch.spacing, ch.notFound, ch.noLocator], [3, 2, 0, 1, 0]);
  assert.equal(ch.quotes[0].result, 'exact');
  // a quote from the steward's message, after the same line, passes too
  assert.equal(GF.checkText('QUOTE\nThe words after the heading line are still mine\nLocator: V001 C0001 M0001 id:u0\nEND QUOTE\n', lib).exact, 1);
});

test('each message is read from the place its volume stored, the same words as the volume prints', async () => {
  const conv = chatgpt({ id: 'h2', title: 'Plain', start: T0, models: ['gpt-4o', 'gpt-4o', 'gpt-4o'] });
  const L = await C.loadExport([asFile([conv], 'conversations.json')]);
  const lib = C.makeLibrary(L.conversations, { chosen: L.conversations.map((c) => c.key), beingName: 'Wren', stewardName: 'Ana', timeZone: 'UTC', volumeSize: 30000 });
  for (const v of lib.volumes) {
    for (const p of v.placed.filter((x) => !x.gap)) {
      assert.ok(v.text.slice(p.blockAt).startsWith('### ' + p.convNo + '-'), 'the block starts at its heading');
      assert.ok(v.text.slice(p.blockAt, p.textAt).endsWith(C.locatorLine(v.number, p.convNo, p.number, p.id) + '\n'), 'the words start after the Locator line');
      assert.ok(p.textEnd <= v.text.length && p.textEnd > p.textAt);
    }
  }
});

/* ------------------------------------------------------------------ 3. the step path */

test('the numbered path is Save, The Library, The Console, Moving in; Going further is optional, unnumbered, after Moving in', () => {
  const nav = PAGE.slice(PAGE.indexOf('<nav class="steps"'), PAGE.indexOf('</nav>'));
  const order = [...nav.matchAll(/<button type="button" class="step[^"]*" id="(go-[a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['go-save', 'go-library', 'go-console', 'go-moving', 'go-further', 'go-other']);
  const nums = [...nav.matchAll(/<span class="n">(\d)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(nums, ['1', '2', '3', '4']);
  const further = nav.slice(nav.indexOf('id="go-further"'), nav.indexOf('</button>', nav.indexOf('id="go-further"')));
  assert.ok(!further.includes('class="num"') && further.includes('Going further (optional)'));
  assert.ok(nav.indexOf('To keep talking with your companion:') < nav.indexOf('id="go-console"') && nav.indexOf('id="go-further"') < nav.indexOf('id="go-other"'));
  // the first screen's line without "Three steps:"
  assert.ok(PAGE.includes('<p class="steps-line">Choose your chat file, choose conversations, save your Library.</p>'));
  assert.ok(!/Three steps/.test(PAGE));
});

/* ------------------------------------------------------------------ 4. "#example" */

test('a page opened at "#example" starts the made-up example, as Try an example does', async () => {
  const a = screen({ hash: '#example' });
  await new Promise((r) => setTimeout(r, 50));
  for (let i = 0; i < 100 && !a.S.loaded; i++) await new Promise((r) => setTimeout(r, 20));
  const b = screen();
  assert.equal(b.S.example, null, 'with no "#example" nothing starts');
  assert.equal(b.S.loaded, null);
  await b.ui.openExample();
  assert.ok(a.S.example && a.S.loaded, 'the example started');
  assert.equal(a.get('example-bar').hidden, false);
  assert.equal(a.get('example-text').textContent, b.get('example-text').textContent);
  assert.equal(a.S.loadedName, b.S.loadedName);
  assert.deepEqual(a.S.loaded.conversations.map((c) => c.title), b.S.loaded.conversations.map((c) => c.title));
  for (const h of ['#Example', '#example-x', '#', '']) {
    const c = screen({ hash: h });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(c.S.example, null, JSON.stringify(h));
  }
  // nothing fetched: the built page keeps its policy, and the page's code holds no way to fetch
  const dist = fs.readFileSync(path.join(ROOT, 'dist', 'presence-kit-page.html'), 'utf8');
  assert.ok(dist.includes("connect-src 'none'"));
  const ui = fs.readFileSync(path.join(ROOT, 'src', 'ui.js'), 'utf8');
  assert.ok(!/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/.test(ui));
});

/* ------------------------------------------------------------------ 5. which file to open first */

test('the saved folder\'s Read me.txt says to open Library.html first, when there is a Library', () => {
  const base = { names: { being: 'Wren', steward: 'Ana' }, originalIncluded: true, exportGiven: true, madeOn: '2026-12-10' };
  const withLib = C.makeReadMe(Object.assign({ libraryMade: true, catalogParts: 1, indexParts: 1 }, base)).split('\n');
  // the private backup line comes first when the ZIP holds the whole export
  assert.equal(withLib[0], 'This ZIP is your private backup. It holds your whole original export.');
  assert.equal(withLib[3], 'Open Library.html first.');
  assert.equal(withLib[4], 'Library.html is the Library as one page. It opens in a web browser.');
  const without = C.makeReadMe(Object.assign({ libraryMade: false }, base));
  assert.ok(!without.includes('Library.html'), 'no Library, no line naming it');
});
