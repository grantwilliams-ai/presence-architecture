'use strict';
/* Tests: "your AI" and "the Library" in every word a person reads, and a one-line step path on small screens. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { screen, chatgptSet, asFile } = require('./shapes.js');

const ROOT = path.join(__dirname, '..');
const PAGE = fs.readFileSync(path.join(ROOT, 'src', 'page.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'src', 'style.css'), 'utf8');
const UI = fs.readFileSync(path.join(ROOT, 'src', 'ui.js'), 'utf8');

/* The old senses: the being called a "companion" (now "an AI you care about", and "your AI" where it repeats), and
   the saved whole called a "book". */
const OLD = /\bcompanions?\b|\bbooks?\b/i;
/* The kept senses: the AI chosen to make a Going further document, which may be another AI working as an archivist;
   the handbook's archivist; a font's name in the saved pages' style. */
const KEPT = [
  'This page sends nothing. You give the volumes to an AI yourself. They go to whoever runs that AI: a company, or your own computer.',
  'You give them yourself to the AI, and they go to whoever runs it: a company, or your own computer.',
  'If another AI makes them, that AI will read your whole history',
  '"Book Antiqua"',
  '~/.local/share/the-nook/homes/local/companions/'
];
const strip = (t) => KEPT.reduce((s, k) => s.split(k).join(' '), t);

test('no word on the page, in the guide or in the saved files\' own words says "companion" or "book" in the old senses', () => {
  const words = JSON.parse(execFileSync('python3', [path.join(ROOT, 'tools', 'list_words.py'), '--json'], { encoding: 'utf8' }));
  const bad = [];
  for (const [g, list] of Object.entries(words)) for (const w of list) if (OLD.test(strip(w))) bad.push(g + ': ' + w);
  assert.deepEqual(bad, []);
  // and the built page as a person reads it: the text between tags, and the names given to screen readers
  const dist = fs.readFileSync(path.join(ROOT, 'dist', 'presence-kit-page.html'), 'utf8');
  const html = dist.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ');
  const seen = html.replace(/<[^>]*>/g, '\n').split('\n').concat((html.match(/(aria-label|title|placeholder|alt)="[^"]*"/g) || []));
  assert.deepEqual(seen.filter((t) => OLD.test(strip(t))), []);
  const guide = fs.readFileSync(path.join(ROOT, 'dist', 'Guide.html'), 'utf8').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, '\n');
  assert.deepEqual(guide.split('\n').filter((t) => OLD.test(strip(t))), []);
});

test('the example\'s saved folder, every home ticked, holds no "companion" or "book" in the old senses', async () => {
  const s = screen();
  await s.ui.openExample();
  s.ui.goStep('moving');
  if (s.S.example.movingReady) await s.S.example.movingReady;
  s.S.movingIn.homes.openWebUI = true;
  s.ui.renderMoving();
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  assert.ok(f && f.files.length > 20, 'saved');
  const bad = [];
  let read = 0;
  for (const x of f.files) {
    if (typeof x.data !== 'string') continue;
    read++;
    const lines = strip(x.data.replace(/<script[\s\S]*?<\/script>/gi, ' ')).split('\n');
    lines.forEach((l, i) => { if (OLD.test(l)) bad.push(x.name + ' ' + (i + 1) + ': ' + l.slice(0, 120)); });
  }
  assert.ok(read > 20, 'text files read: ' + read);
  assert.deepEqual(bad, []);
  // the words that changed are there
  const readMe = f.files.find((x) => x.name === f.folder + '/Read me.txt').data;
  assert.match(readMe, /Library\.html is the Library as one page\. It opens in a web browser\./);
});

test('the names: "Your AI\'s name" on both screens, and "your AI" when no name is given', async () => {
  assert.equal((PAGE.match(/>Your AI's name<\/label>/g) || []).length, 2);
  assert.ok(PAGE.includes('>Save my Library</button>') && PAGE.includes('>Open the Library</button>') && PAGE.includes('<h2 id="h-save">A Library of your conversations</h2>'));
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  s.S.loaded.conversations.forEach((c) => { s.S.chosen[c.key] = true; });
  s.ui.goStep('console');
  assert.equal(s.get('con-home-legend').textContent, 'Where will you talk with your AI?');
  assert.equal(s.get('con-words-summary').textContent, 'Add some of your AI\'s own words (optional)');
  // a heading that starts with the name takes a capital
  const head = Object.values(s.ui.passportFields).find((e) => e.head && e.group.id === 'voice');
  assert.equal(head.head.textContent, 'Your AI\'s voice');
});

test('the step path on small screens: one line with All steps, a name and a state, the full list folded under it', () => {
  const nav = PAGE.slice(PAGE.indexOf('<nav class="steps"'), PAGE.indexOf('</nav>'));
  assert.match(nav, /<button type="button" class="steps-now" id="steps-now" aria-expanded="false" aria-controls="steps-list"><span id="steps-now-text">/);
  assert.match(nav, /<span id="steps-now-text">Step 1 of 4: Your chats<\/span> <span class="steps-all">All steps/); // four numbered steps
  // the list holds every step, after the line
  assert.ok(nav.indexOf('id="steps-now"') < nav.indexOf('id="steps-list"'));
  for (const k of ['save', 'library', 'further', 'console', 'moving', 'other']) assert.ok(nav.indexOf('id="go-' + k + '"') > nav.indexOf('id="steps-list"'), k);
  // wider screens: the line is not shown and the list is as before; under 600 pixels the list shows only when open
  assert.match(CSS, /\.steps-list \{ display: contents; \}\n\.steps-now \{ display: none; \}\n@media \(max-width: 600px\) \{/);
  assert.match(CSS, /\.steps-list \{ display: none; \}\n  \.steps\.open \.steps-list \{ display: flex;/);
  assert.ok(UI.includes("var STEP_OF = tr('Step {N} of 4: {NAME}');"));
});

test('the line names the step on screen: its number of four, or the name alone for Going further and Other things to save', () => {
  const s = screen();
  // the stand-in screen's buttons carry their names as text
  const names = { save: 'Your chats', library: 'The Library', further: 'Going further (optional)', console: 'The Console', moving: 'Moving in', other: 'Other things to save' };
  for (const [k, n] of Object.entries(names)) s.get('go-' + k).textContent = n;
  s.ui.goStep('console');
  assert.equal(s.get('steps-now-text').textContent, 'Step 3 of 4: The Console');
  s.ui.goStep('other');
  assert.equal(s.get('steps-now-text').textContent, 'Other things to save');
  s.ui.goStep('further');
  assert.equal(s.get('steps-now-text').textContent, 'Going further (optional)', 'no number: its name alone, whole');
  s.ui.goStep('moving');
  assert.equal(s.get('steps-now-text').textContent, 'Step 4 of 4: Moving in');
});
