'use strict';
/* Select a range: the first conversation, then the last, and all shown between them are ticked, with an Undo. */
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.js');
const { screen } = require('./shapes.js');

const PRACTICE = ['practice-made-up-gemini-takeout-older.zip', 'practice-made-up-gemini-takeout-newer.zip'];
async function open() {
  const s = screen();
  await s.ui.loadFiles(await Promise.all(PRACTICE.map((n) => H.practiceFile(n))));
  const all = (e) => [e].concat(...(e.items || []).filter((x) => typeof x !== 'string').map(all));
  s.row = (i) => all(s.get('conv-list').items[i]);
  s.press = (i, word) => { const b = s.row(i).find((e) => e.tag === 'button' && e.textContent === word); assert.ok(b, word + ' on row ' + i); b.events.click(); };
  s.words = () => s.get('conv-list').items.map((li, i) => s.row(i).filter((e) => e.tag === 'button').map((e) => e.textContent).join('+'));
  s.bar = () => (s.get('stretch-bar').hidden ? null : s.get('stretch-bar').items[0].textContent);
  s.stop = () => s.get('stretch-bar').items[1].events.click();
  s.ticked = () => s.S.order.map((k) => (s.S.chosen[k] ? 1 : 0)).join('');
  s.start = () => s.get('pick-stretch').events.click();
  return s;
}

test('a stretch is ticked from the first to the last, keeps what was ticked, and Undo takes back only its own', async () => {
  const s = await open();
  assert.deepEqual([s.words()[0], s.bar(), s.ticked()], ['Read', null, '000000']);
  const box = s.row(2).find((e) => e.attrs.type === 'checkbox'); box.checked = true; box.events.change();
  s.start();
  assert.equal(s.get('pick-stretch').hidden, true);
  assert.deepEqual(s.words(), Array(6).fill('From here+Read'));
  s.press(1, 'From here');
  assert.deepEqual(s.words(), ['To here+Read', 'Read', 'To here+Read', 'To here+Read', 'To here+Read', 'To here+Read']);
  assert.ok(s.bar().includes('PRACTICE. Convert 3 cups'));
  s.press(4, 'To here');
  assert.equal(s.ticked(), '011110');
  assert.ok(s.bar().startsWith('Selected 3 more conversations, from "PRACTICE. Convert 3 cups'), s.bar());
  assert.equal(s.words()[0], 'Read');
  s.stop();
  assert.deepEqual([s.ticked(), s.bar(), s.get('pick-stretch').hidden], ['001000', null, false]);
});

test('from the bottom up is the same stretch; Cancel ticks nothing; a later tick ends the Undo', async () => {
  const s = await open();
  s.start(); s.press(4, 'From here'); s.press(2, 'To here');
  assert.equal(s.ticked(), '001110');
  const box = s.row(3).find((e) => e.attrs.type === 'checkbox'); box.checked = false; box.events.change();
  assert.deepEqual([s.ticked(), s.bar()], ['001010', null]);
  s.start(); s.press(0, 'From here'); s.stop();
  assert.deepEqual([s.ticked(), s.bar()], ['001010', null]);
  s.start(); s.press(2, 'From here'); s.press(3, 'To here'); s.start(); s.press(2, 'From here'); s.press(3, 'To here');
  assert.ok(s.bar().startsWith('All of these were selected already'));
});

test('only what is shown is ticked, and the start may be found by a search', async () => {
  const s = await open();
  s.get('f-group').value = 'gem:PRACTICE Juniper'; s.get('f-group').events.change();
  s.start(); s.press(0, 'From here');
  s.get('f-group').value = 'notebook:PRACTICE garden notes'; s.get('f-group').events.change();
  assert.ok(s.bar().includes('not in the list shown'), s.bar());
  assert.deepEqual(s.words(), ['Read'], 'no end can be picked while the start is out of sight');
  s.get('clear-filters').events.click();
  s.press(3, 'To here');
  assert.equal(s.ticked(), '111100');
  // the conversation in between that a filter hides is not ticked
  s.get('select-none').events.click();
  assert.equal(s.bar(), null);
  const first = s.S.order[0];
  s.get('f-from').value = '2026-03-02'; s.get('f-from').events.change();
  s.start(); s.press(0, 'From here'); s.press(s.S.order.length - 1, 'To here');
  assert.equal(s.S.chosen[first], undefined);
  assert.equal(Object.keys(s.S.chosen).length, 4);
});

test('another history opened ends the stretch', async () => {
  const s = await open();
  s.start(); s.press(0, 'From here');
  await s.ui.loadFiles([await H.practiceFile('practice-made-up-claude-export.zip')]);
  assert.deepEqual([s.bar(), s.words()[0]], [null, 'Read']);
});
