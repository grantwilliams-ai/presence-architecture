'use strict';
/* Tests: the done card, the step row, and reading a second file. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { screen, chatgpt, chatgptSet, asFile, T0, DAY } = require('./shapes.js');
const PAGE_HTML = fs.readFileSync(path.join(__dirname, '../src/page.html'), 'utf8');
const CSS = fs.readFileSync(path.join(__dirname, '../src/style.css'), 'utf8');

test('the done card: Open the Library first, then "To open it another day" in three numbered steps; "Download started" said once', async () => {
  const done = PAGE_HTML.slice(PAGE_HTML.indexOf('id="done"'), PAGE_HTML.indexOf('id="to-lifemap"'));
  const at = (w) => done.indexOf(w);
  assert.ok(at('id="done-file"') < at('Open the Library') && at('Open the Library') < at('Opens the Library in a new tab, from this page. Pressing it saves nothing more.') &&
    at('Pressing it saves nothing more.') < at('<h4>To open it another day</h4>') && at('To open it another day') < at('id="done-find"') &&
    at('id="done-find"') < at('id="done-unzip"') && at('id="done-unzip"') < at('id="done-open"') && at('id="done-open"') < at('The saved folder holds:'));
  assert.ok(!/unzip/i.test(done.slice(0, at('To open it another day'))), 'nothing about unzipping before the button and its line');
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  s.S.chosen[s.S.loaded.conversations[0].key] = true;
  await s.ui.saveBook();
  const shown = ['save-status', 'done-file', 'done-find', 'done-unzip', 'done-open'].map((id) => s.get(id).textContent).join(' ');
  assert.equal(shown.split('Download started:').length - 1, 1, 'once');
  // the saved file is told apart from the chat file by name
  assert.equal(s.get('done-find').textContent, 'Find Being.zip. It is not the chat file you chose, conversations.json. Most browsers put saved files in the Downloads folder. This page cannot see which folder yours used.');
  assert.match(PAGE_HTML, /class="button small quiet" id="done-other">Other things to save \(extra\)</, 'marked as an extra, quiet');
  assert.equal(s.get('done-unzip').textContent, 'Unzip it. On Windows: right-click the ZIP file and choose Extract All. On a Mac: double-click the ZIP file. A folder named Being appears.');
  assert.equal(s.get('done-open').textContent, 'In that folder, open Library.html. It opens in your web browser. (On Windows it may be one folder further in, in a second folder named Being.)');
});

test('Save my Library is one press away with 300 conversations: the list scrolls in its own frame, and "Go to Save my Library" sits by the count', async () => {
  const rows = [];
  for (let i = 0; i < 300; i++) rows.push(chatgpt({ id: 'r' + i, title: 'Talk ' + i, start: T0 + i * DAY, models: ['gpt-4o'] }));
  const s = screen();
  await s.ui.loadFiles([asFile(rows, 'conversations.json')]);
  assert.equal(s.get('conv-list').items.length, 300);
  assert.match(CSS, /#conv-list \{ max-height: min\(30rem, 55vh\); overflow: auto;/);
  const list = PAGE_HTML.indexOf('id="conv-list"');
  assert.ok(PAGE_HTML.indexOf('id="jump-save"') < list && PAGE_HTML.indexOf('id="chosen-count"') < list, 'the jump comes before the list, beside the count');
  let focused = false, scrolled = false;
  s.get('save-book').focus = () => { focused = true; };
  s.get('book-card').scrollIntoView = () => { scrolled = true; };
  s.get('jump-save').events.click();
  assert.ok(focused && scrolled);
});

test('Open the Library (before saving): beside Save my Library; makes the Library if needed and opens it; saves nothing', async () => {
  const card = PAGE_HTML.slice(PAGE_HTML.indexOf('id="book-card"'), PAGE_HTML.indexOf('<details id="lib-advanced"'));
  assert.ok(card.indexOf('id="save-book"') < card.indexOf('id="look-book">Open the Library<'));
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  s.S.chosen[s.S.loaded.conversations[0].key] = true;
  await s.ui.lookAtBook();
  assert.ok(s.S.library && s.S.bookUrl);
  assert.equal(s.S.saved, null, 'nothing saved');
});

test('a second file that cannot be read: what is true for the steward first, shown calm', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'good.json')]);
  await s.ui.loadFiles([new File(['{"no": 1}'], 'other.json')]);
  assert.match(s.get('alert-text').textContent, /^good\.json is still open\. Nothing was lost\. other\.json could not be read as a chat file: /);
  assert.equal(s.get('alert').className, 'alert calm');
  const t = screen();
  await t.ui.loadFiles([new File(['{"no": 1}'], 'other.json')]);
  assert.match(t.get('alert-text').textContent, /^other\.json could not be read\. /, 'with nothing open, the plain message as before');
  assert.equal(t.get('alert').className, 'alert');
});

test('Save the folder with no chat file says what the file holds, not a failure', async () => {
  const s = screen();
  s.get('ta-ci').value = 'My instructions.';
  s.get('ck-export').checked = true;
  await s.ui.saveFolder('save-status-early');
  assert.match(s.get('save-status-early').textContent, /^Download started: Being\.zip \([\d.,]+ (KB|bytes)\), usually in your Downloads folder\. If a file of that name was already there, the browser adds a number to the new one's name\. Keep the newest one: this one\. Find the ZIP and open it before you close this page\. It holds a Read me and the pasted text\. No chat file is in it\.$/);
  assert.ok(!/No export was given/.test(s.get('save-status-early').textContent));
});

test('the step row: the extras sit apart under one label; the Life Map line and the blessing line', () => {
  const nav = PAGE_HTML.slice(PAGE_HTML.indexOf('<nav class="steps"'), PAGE_HTML.indexOf('</nav>'));
  // the extras label gave way to three groups
  assert.ok(nav.includes('<span id="group-book" class="group-label">The Library:</span>') && nav.includes('<span id="group-talk" class="group-label">To keep talking with your companion:</span>'));
  assert.ok(!nav.includes('Extras, not needed for the book'));
  assert.ok(!nav.includes('class="extra"'));
  // Going further takes the Life Map's place
  assert.ok(PAGE_HTML.includes('This page sends nothing. You give the volumes to an AI yourself. They go to whoever runs that AI: a company, or your own computer.'));
  assert.match(PAGE_HTML, /id="to-further">Go to Going further \(optional\)</);
  assert.match(PAGE_HTML, /class="button small quiet" id="to-further"/, 'a quiet control');
  const g = fs.readFileSync(path.join(__dirname, '../src/guide-body.html'), 'utf8');
  // the guide's step 8 is Going further; it is step 10, after The Console and Moving in
  assert.ok(g.includes('10. Going further (optional, not needed for the Library)') && g.includes('This page still sends nothing. It gives you the prompt') && g.includes('The page never rewrites a quote.'));
});

test('the top says what the page is, and the steps are labelled', () => {
  assert.ok(PAGE_HTML.includes('<title>Presence Architecture Kit</title>'));
  assert.ok(PAGE_HTML.includes('<h1>Presence Architecture Kit</h1>'));
  assert.ok(PAGE_HTML.includes('<p class="about-line">A free tool for people who have a long history with an AI companion. It makes a Library of your conversations, and can help that companion move to a new home.</p>'));
  assert.ok(PAGE_HTML.indexOf('class="about-line"') < PAGE_HTML.indexOf('id="steps-label"'));
  // the group labels show; "Steps" is kept for screen readers
  assert.ok(PAGE_HTML.includes('<span id="steps-label" class="visually-hidden">Steps</span>'));
});
