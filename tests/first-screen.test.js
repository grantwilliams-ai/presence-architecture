'use strict';
/* Tests: the first screen, the example, nothing chosen at start, counts before saving, the guide, the word list. */
const test = require('node:test');
const assert = require('node:assert/strict');
// the walk page's first-evening prompts are kept word for word: "Just the catalog for now." is one of them
// the Console template is kept word for word: "not a generic assistant" is in it
const OWNERS_WORDS = /Just the catalog for now\.|you are not a generic assistant/g;
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const C = require('../src/core.js');
const Example = require('../src/example.js');
const H = require('./helpers.js');

const ROOT = path.join(__dirname, '..');
const BANNED = /\b(users?|owners?|bots?|assistants?|simply|just|easy)\b|—/i;

function screen() {
  const elements = new Map();
  class Element {
    constructor() { this.value = ''; this.events = {}; this.checked = false; this.textContent = ''; this.hidden = false; this.disabled = false; this.items = []; }
    addEventListener(name, fn) { this.events[name] = fn; }
    appendChild(c) { this.items.push(c); } setAttribute() {} scrollIntoView() {} click() {} remove() {} focus() {}
  }
  const document = {
    body: new Element(),
    getElementById(id) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createTextNode(s) { return s; }, createElement() { return new Element(); }, addEventListener() {}
  };
  const window = { PresenceWords: require('../src/words.js'), PresenceCore: C, PresenceExample: Example, PresenceLifeMap: require('../src/lifemap.js'), PresenceConsole: require('../src/console.js'), PresenceFurther: require('../src/further.js'), scrollTo() {}, addEventListener() {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/ui.js'), 'utf8'),
    { document, window, Blob, File, console, URL, clearTimeout, setTimeout: (fn, ms) => (ms > 1000 ? 0 : setTimeout(fn, ms)) });
  return { ui: window.PresencePage, get: (id) => document.getElementById(id) };
}

test('a real file with several conversations starts with nothing chosen; a file with one has it chosen', async () => {
  const s = screen();
  await s.ui.loadFiles([await H.practiceFile('practice-made-up-chatgpt-export.zip')]);
  assert.equal(Object.keys(s.ui.state.chosen).length, 0);
  assert.equal(s.ui.state.loaded.conversations.length, 9);
  const one = screen();
  await one.ui.loadFiles([new File([Example.exportJson()], 'one.json')]);
  assert.equal(Object.keys(one.ui.state.chosen).length, 1);
});

test('the counts before saving are the counts of the Library, with cuts', async () => {
  const s = screen();
  await s.ui.loadFiles([await H.practiceFile('gpt-4o-practice-chatgpt-export.zip')]);
  const L = s.ui.state.loaded;
  const multi = L.conversations.filter((c) => C.keptMessages(c, {}, false).length > 4).slice(0, 3);
  multi.forEach((c) => { s.ui.state.chosen[c.key] = true; });
  const [a, b] = multi;
  const pa = C.keptPath(a, {});
  const pb = C.keptPath(b, {});
  s.ui.state.cuts[a.key] = { leftOut: { [pa[1]]: true, [pa[2]]: true }, parts: [] };
  s.ui.state.cuts[b.key] = C.addPartCut(C.addPartCut({ leftOut: {}, parts: [] }, pb[0], 0, 0, 5), pb[3], 0, 2, 9);
  const lines = s.ui.summaryLines();
  const lib = C.makeLibrary(L.conversations, { chosen: multi.map((c) => c.key), cuts: s.ui.state.cuts });
  let msgs = 0;
  lib.volumes.forEach((v) => { msgs += v.messageCount; });
  assert.equal(lib.leftOut.messages, 2);
  assert.equal(lib.leftOut.passages, 2);
  assert.equal(lines[0], `The Library: 3 conversations, ${C.fmtNum(msgs)} messages, 2 messages and 2 passages left out.`);
  assert.equal(lines[1], 'The original: the whole chat file, all 286 conversations, including anything left out of the Library.');
  assert.ok(!lines.some((l) => l.startsWith('Saved by hand')), 'nothing pasted, nothing said');
});

test('countLibrary agrees with makeLibrary on every practice file', async () => {
  for (const name of Object.keys(H.manifest.files)) {
    const L = await C.loadExport([await H.practiceFile(name)]);
    const keys = L.conversations.map((c) => c.key);
    const cuts = {};
    L.conversations.slice(0, 5).forEach((c) => {
      const p = C.keptPath(c, {});
      if (p.length > 1) cuts[c.key] = { leftOut: { [p[1]]: true }, parts: [] };
    });
    for (const includeHidden of [false, true]) {
      const n = C.countLibrary(L.conversations, { chosen: keys, cuts, includeHidden });
      const lib = C.makeLibrary(L.conversations, { chosen: keys, cuts, includeHidden });
      let msgs = 0;
      lib.volumes.forEach((v) => { msgs += v.messageCount; });
      assert.deepEqual([n.conversations, n.messages, n.leftOutMessages, n.passages], [lib.conversations.length, msgs, lib.leftOut.messages, lib.leftOut.passages], name);
    }
  }
});

test('the example: made-up, one conversation, a reply with two versions, a long pasted block', async () => {
  const L = await C.loadExport([new File([Example.exportJson()], Example.FILE_NAME)]);
  assert.equal(L.conversations.length, 1);
  const conv = L.conversations[0];
  assert.match(conv.title, /^Made-up example/);
  assert.equal(C.versionsOf(conv, 'e2b').length, 2);
  assert.ok(conv.nodes.e3.msg.text.length > 1500);
  const words = [Example.TITLE, Example.BANNER].concat(Example.turns.map((t) => t[3])).join('\n');
  assert.doesNotMatch(words, BANNED);
});

test('WORDS.md is current and holds no banned word', () => {
  const now = fs.readFileSync(path.join(ROOT, 'WORDS.md'), 'utf8');
  // compared with what the tool would write, without rewriting the tracked file
  const fresh = execFileSync('python3', [path.join(ROOT, 'tools/list_words.py'), '--stdout'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.equal(fresh, now, 'run tools/list_words.py');
  const lines = now.split('\n').filter((l) => l.startsWith('- '));
  const bad = lines.filter((l) => BANNED.test(l.replace(OWNERS_WORDS, '')));
  assert.deepEqual(bad, []);
});

test('the built page and guide hold no banned word in what they show', () => {
  const guide = fs.readFileSync(path.join(ROOT, 'dist/Guide.html'), 'utf8');
  const visible = guide.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(visible, BANNED);
});

test('Guide.html: offline, no script, no outside address, every picture has a text alternative', () => {
  const g = fs.readFileSync(path.join(ROOT, 'dist/Guide.html'), 'utf8');
  assert.match(g, /connect-src 'none'/);
  assert.doesNotMatch(g, /<script|<link|<img|<iframe/i);
  assert.doesNotMatch(g, /(src|href)\s*=\s*["']?(https?:|\/\/)/i);
  // the doorway mark beside "Sovereign Steward" is hidden from screen readers and is not a picture
  const marks = (g.match(/<svg[^>]*aria-hidden="true"[\s\S]*?<\/svg>/g) || []);
  assert.equal(marks.length, 1);
  const svgs = g.match(/<svg[\s\S]*?<\/svg>/g).filter((x) => !marks.includes(x));
  assert.equal(svgs.length, 9); // with the Life Map's picture and the Console's
  for (const s of svgs) {
    const id = (s.match(/aria-labelledby="([^"]+)"/) || [])[1];
    assert.match(s, /role="img"/);
    assert.ok(id && new RegExp('<title id="' + id + '">[^<]{20,}</title>').test(s), 'text alternative');
  }
  assert.match(g, /Checked 2026-12-08/);
  // the same guide is inside the page, so the page works without the file
  const page = fs.readFileSync(path.join(ROOT, 'dist/presence-kit-page.html'), 'utf8');
  assert.ok(page.replace(/ data-w="\d+"/g, '').includes(fs.readFileSync(path.join(ROOT, 'src/guide-body.html'), 'utf8').trim()));
});

test('the first screen has the four controls in order, each with its words', () => {
  const p = fs.readFileSync(path.join(ROOT, 'src/page.html'), 'utf8');
  const order = ['>Choose my chat file<', '>Try an example<', '>How to get my chat file<', '>Open a ZIP this page saved<'].map((w) => p.indexOf(w));
  assert.ok(order.every((i) => i > 0));
  assert.deepEqual(order.slice().sort((a, b) => a - b), order);
  assert.ok(p.indexOf('<h2 id="h-other">Other things to save<') > order[3]); // the step row names it first
  assert.match(p, /This page works on your computer\. It sends nothing anywhere\./);
  assert.match(p, /This is only a note\. It copies nothing\./);
});
