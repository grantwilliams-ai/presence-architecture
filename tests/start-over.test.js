'use strict';
/* What is open is named on every step, with Start over beside it; the page is dark until its switch is pressed. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('./helpers.js');
const { screen } = require('./shapes.js');

const KIMI = fs.readFileSync(path.join(__dirname, '../practice/practice-made-up-kimi-page.txt'), 'utf8');
const PAGE = fs.readFileSync(path.join(__dirname, '../src/page.html'), 'utf8');
const CSS = fs.readFileSync(path.join(__dirname, '../src/style.css'), 'utf8');
const file = (n) => H.practiceFile('practice-made-up-' + n + '.zip');
const bar = (s) => { s.ui.goStep('library'); return s.get('open-bar').hidden ? null : s.get('open-text').textContent; };
async function paste(s, text) {
  s.get('paste-chat').events.click();
  s.get('paste-text').value = text;
  s.get('paste-find').events.click();
  assert.equal(await s.ui.addPasted(), true);
}

test('the bar names what is open, and is away when nothing is open or the example is', async () => {
  const s = screen();
  assert.equal(bar(s), null);
  await s.ui.loadFiles([await file('claude-export')]);
  assert.equal(bar(s), 'Open now: practice-made-up-claude-export.zip');
  await paste(s, KIMI);
  assert.equal(bar(s), 'Open now: practice-made-up-claude-export.zip and 1 pasted chat');
  const t = screen();
  await t.ui.loadFiles([await file('gemini-takeout-older'), await file('gemini-takeout-newer')]);
  assert.equal(bar(t), 'Open now: 2 files');
  const p = screen();
  await paste(p, KIMI);
  assert.equal(bar(p), 'Open now: 1 pasted chat');
  await p.ui.openExample();
  assert.equal(bar(p), null);
  p.ui.closeExample();
  assert.equal(bar(p), 'Open now: 1 pasted chat');
});

test('Start over asks first, naming what is in no saved folder; Keep what I have changes nothing', async () => {
  const s = screen();
  await paste(s, KIMI);
  s.get('ta-ci').value = 'made up';
  const asked = s.ui.startOver();
  assert.equal(s.get('ask-replace-line').textContent, 'Not in a saved folder: 1 pasted chat and the pasted notes. Starting over clears them.');
  assert.equal(s.get('ask-open').textContent, 'Start over');
  s.get('ask-keep').events.click();
  assert.equal(await asked, false);
  assert.equal(s.S.loaded.given.length, 1);
});

test('the example takes the place of the opening card, and Close or a file of one\'s own brings the card back', async () => {
  const s = screen();
  await s.ui.openExample();
  assert.equal(s.get('intro').hidden, true);
  s.ui.closeExample();
  assert.equal(s.get('intro').hidden, false);
  await s.ui.openExample();
  await s.ui.loadFiles([await file('claude-export')]);
  assert.deepEqual([s.S.example, s.get('intro').hidden, s.get('example-bar').hidden], [null, false, true]);
});

test('the page is dark whatever the computer is set to', () => {
  assert.match(PAGE, /<html lang="en" data-theme="dark">/);
  assert.doesNotMatch(CSS, /prefers-color-scheme/);
});
