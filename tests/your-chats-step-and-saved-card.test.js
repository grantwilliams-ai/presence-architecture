'use strict';
/* Tests: the first step is named for what it does, and the saved card says the Library is enough. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'src', 'page.html'), 'utf8');

test('the first step is "Your chats", in the list and on the one-line path', () => {
  assert.match(PAGE, /<span id="steps-now-text">Step 1 of 4: Your chats<\/span>/);
  assert.match(PAGE, /id="go-save"[^>]*>.*<\/span> Your chats<\/button>/);
  assert.doesNotMatch(PAGE, /<\/span> Save<\/button>/);
});

test('the saved card says the reader can stop there, before the button to The Console', () => {
  const stop = PAGE.indexOf('<p id="done-stop">You can stop here. The Library is yours to keep. The next steps are for talking with your companion again.</p>');
  assert.ok(stop > 0);
  assert.ok(stop < PAGE.indexOf('id="done-console"'));
});
