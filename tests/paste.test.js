'use strict';
/* A chat pasted by hand: the guess at who spoke, the corrections, and its place in the Library. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const H = require('./helpers.js');
const { screen } = require('./shapes.js');

const KIMI = fs.readFileSync(path.join(__dirname, '../practice/practice-made-up-kimi-page.txt'), 'utf8');
const letters = (s) => [...s.replace(/\s+/g, '')].sort().join('');
const shape = (g) => g.messages.map((m) => [m.who, m.lines.join('/')]);
const whole = (g, text) => assert.equal(letters(g.messages.map((m) => m.lines.join('')).join('') + g.left.join('')), letters(text), 'no line is lost');
const all = (e) => [e].concat(...(e.items || []).filter((x) => typeof x !== 'string').map(all));
const cards = (s) => s.get('paste-messages').items;
const press = (s, i, word, nth) => { const b = all(cards(s)[i]).filter((e) => e.tag === 'button' && e.textContent === word)[nth || 0]; assert.ok(b, word + ' on ' + i); b.events.click(); };
const now = (s) => s.ui.paste().messages.map((m) => m.who + ':' + m.lines.filter((l) => l.trim()).length).join(' ');
async function pasted(s, text, more) {
  s.get('paste-chat').events.click();
  s.get('paste-text').value = text;
  s.get('paste-find').events.click();
  Object.entries(more || {}).forEach(([k, v]) => { s.get('paste-' + k).value = v; });
}

test('the guess: a row of the app\'s buttons under each of your messages', () => {
  const g = C.guessSpeakers(KIMI);
  assert.equal(g.how, 'buttons');
  assert.deepEqual(g.messages.map((m) => m.who), ['you', 'ai', 'you', 'ai']);
  assert.equal(g.messages[2].lines.join(), 'PRACTICE. How much water?');
  assert.ok(g.messages[3].lines.includes('Copy'), 'one word alone on a line stays a word');
  assert.equal(g.left.length, 6);
  whole(g, KIMI);
  const both = 'q1\nEdit\nCopy\na1\na1b\nCopy\nRetry\nq2\nq2b\nEdit\nCopy\na2\nCopy\nRetry';
  assert.deepEqual(shape(C.guessSpeakers(both)), [['you', 'q1'], ['ai', 'a1/a1b'], ['you', 'q2/q2b'], ['ai', 'a2']]);
  assert.deepEqual(shape(C.guessSpeakers('q1\na1\na1b\nCopy\nRetry\nq2\na2\nCopy\nRetry')), [['you', 'q1'], ['ai', 'a1/a1b'], ['you', 'q2'], ['ai', 'a2']]);
});

test('the guess: a name before each message, in the ways apps and people write it', () => {
  const want = [['you', 'Hello there'], ['ai', 'Hi./You are kind: truly.'], ['you', 'Bye']];
  for (const t of ['You said:\nHello there\nChatGPT said:\nHi.\nYou are kind: truly.\nYou said:\nBye', 'User: Hello there\r\nAssistant: Hi.\r\nYou are kind: truly.\r\nUser: Bye',
    '**Me:** Hello there\n\n**Kimi:** Hi.\nYou are kind: truly.\n\n**Me:** Bye', '## User\nHello there\n## Assistant\nHi.\nYou are kind: truly.\n## User\nBye']) {
    const g = C.guessSpeakers(t);
    assert.equal(g.how, 'names', t);
    assert.deepEqual(shape(g), want, t);
    whole(g, t);
  }
  const own = 'Sam (at home): Hello\nJuniper: Hi\nSam (at home): Bye';
  assert.equal(C.guessSpeakers(own).how, null);
  assert.deepEqual(shape(C.guessSpeakers(own, { you: 'Sam (at home)', ai: 'Juniper' })), [['you', 'Hello'], ['ai', 'Hi'], ['you', 'Bye']]);
  assert.deepEqual(shape(C.guessSpeakers('Note: one\nOnly words')), [['you', 'Note: one/Only words']], 'nothing is made up');
});

test('split, join, swap, a speaker changed, and undo', async () => {
  const s = screen();
  await pasted(s, KIMI);
  assert.equal(now(s), 'you:1 ai:4 you:1 ai:3');
  assert.equal(s.get('paste-title').value, 'PRACTICE. Good morning. Which herbs like shade?');
  // the first line of the steward's second message was guessed as the end of the reply
  press(s, 1, 'Split'); press(s, 1, 'New message', 2);
  assert.equal(now(s), 'you:1 ai:3 you:2 ai:3', 'the piece cut off joins the message after it, by the same speaker');
  s.get('paste-swap').events.click();
  assert.equal(now(s), 'ai:1 you:3 ai:2 you:3');
  press(s, 1, 'Your AI');
  assert.equal(now(s), 'ai:1 ai:3 ai:2 you:3');
  press(s, 1, 'Join to the one above');
  assert.equal(now(s), 'ai:4 ai:2 you:3');
  for (let i = 0; i < 4; i++) s.get('paste-undo').events.click();
  assert.equal(now(s), 'you:1 ai:4 you:1 ai:3');
  assert.equal(s.get('paste-undo').hidden, true);
  // back to the text and on again, unchanged: what was put right stays
  press(s, 1, 'Split'); press(s, 1, 'New message', 2);
  s.get('paste-back').events.click(); s.get('paste-find').events.click();
  assert.equal(now(s), 'you:1 ai:3 you:2 ai:3');
});

test('added: it is a chat like any other, with its day and app, no made-up time, and the pasted text kept whole', async () => {
  const s = screen();
  await pasted(s, KIMI, { app: 'Kimi', day: '2026-03-01' });
  s.get('paste-day').value = '1 March';
  assert.equal(await s.ui.addPasted(), false);
  assert.ok(s.get('paste-status').textContent.includes('2026-03-01'));
  s.get('paste-day').value = '2026-03-01';
  assert.equal(await s.ui.addPasted(), true);
  assert.equal(s.ui.paste(), null);
  const c = s.S.loaded.conversations[0];
  assert.deepEqual([s.S.loaded.format, s.S.loaded.formatLabel, c.app, c.day, s.S.chosen[c.key]], ['pasted', 'Pasted chat', 'Kimi', '2026-03-01', true]);
  assert.ok(all(s.get('conv-list')).some((e) => (e.textContent || '').includes('2026-03-01 | 4 messages | pasted from Kimi')));
  assert.equal(JSON.parse(await s.S.loaded.given[0].blob.text()).pasted, KIMI);
  for (const tz of ['Pacific/Honolulu', 'UTC', 'Pacific/Auckland']) {
    const lib = C.makeLibrary([c], { beingName: 'Juniper', stewardName: 'Sam', chosen: [c.key], volumeSize: 30000, timeZone: tz, includeHidden: false, choices: {}, cuts: {} });
    const w = lib.volumes[0].text;
    assert.ok(w.includes('- Dates: 2026-03-01\n') && w.includes('Date given by the steward: 2026-03-01') && w.includes('| Juniper | time not recorded') && !w.includes('10:00'), w.slice(0, 700));
  }
  const con = s.ui.conEnv();
  assert.equal(con.ctx.loaded.conversations[0].app, 'Kimi');
});

test('added to an open history: ticks and cuts stay, a second paste joins, corrections replace, and one can be taken out', async () => {
  const s = screen();
  await s.ui.loadFiles([await H.practiceFile('practice-made-up-claude-export.zip')]);
  const n = s.S.loaded.conversations.length;
  s.get('being-name').value = 'Juniper';
  s.get('select-all').events.click();
  await pasted(s, KIMI, { title: 'First' }); await s.ui.addPasted();
  assert.equal(s.get('being-name').value, 'Juniper');
  assert.deepEqual([s.S.loaded.conversations.length, Object.keys(s.S.chosen).length, s.S.loaded.format], [n + 1, n + 1, 'mixed']);
  assert.equal(s.S.loaded.formatLabel, 'Claude and pasted conversations');
  await pasted(s, 'You: a\nKimi: b', { title: 'Second' }); await s.ui.addPasted();
  assert.deepEqual(s.S.loaded.given.map((g) => g.name).slice(1), ['pasted-chat-001.json', 'pasted-chat-002.json']);
  const first = () => s.S.loaded.conversations.find((c) => c.title.startsWith('First'));
  await s.ui.correctPasted(first().key);
  assert.equal(s.get('paste-add').textContent, 'Keep the changes');
  s.get('paste-swap').events.click(); s.get('paste-title').value = 'First, put right';
  assert.equal(await s.ui.addPasted(), true);
  assert.deepEqual([first().title, Object.values(first().nodes)[0].msg.role, s.S.chosen[first().key], s.S.loaded.given.length], ['First, put right', 'assistant', true, 3]);
  await s.ui.correctPasted(first().key);
  assert.equal(s.get('paste-remove').hidden, false);
  await s.get('paste-remove').events.click();
  assert.deepEqual([first(), s.S.loaded.conversations.length, Object.keys(s.S.chosen).length], [undefined, n + 1, n + 1]);
});

test('a text file opens in the same box; several at once are explained; a saved folder brings a pasted chat back', async () => {
  const s = screen(), t = screen();
  await s.ui.loadFiles([new File([KIMI], 'My talk.md')]);
  assert.deepEqual([s.S.loaded, s.get('paste-text').value, s.get('paste-title').value], [null, KIMI, 'My talk']);
  await s.ui.loadFiles([new File(['a'], 'a.txt'), new File(['b'], 'b.txt')]);
  assert.ok(s.get('alert-text').textContent.includes('one at a time'));
  s.get('paste-find').events.click();
  await s.ui.addPasted(); await s.S.loaded.hashing;
  const f = await s.ui.saveFolder('save-status-early');
  await t.ui.openSaved(new File([f.blob], 'Saved.zip'));
  assert.equal(t.S.loaded.conversations[0].title, 'My talk');
  assert.equal(Object.keys(t.S.chosen).length, 1);
  await t.ui.correctPasted(t.S.loaded.conversations[0].key);
  assert.equal(now(t), 'you:1 ai:4 you:1 ai:3');
});

test('a Gemini download added later: a ticked sitting that grew is not ticked any more, and that is said', async () => {
  const s = screen(), file = (n) => H.practiceFile('practice-made-up-gemini-takeout-' + n + '.zip');
  await s.ui.loadFiles([await file('newer')]);
  s.get('select-all').events.click();
  await s.ui.readAgain([s.S.loaded.given[0].blob, await file('older')]);
  assert.deepEqual([s.S.loaded.conversations.length, Object.keys(s.S.chosen).length], [6, 4]);
  assert.ok(s.get('alert-text').textContent.startsWith('1 selected conversation has changed'), s.get('alert-text').textContent);
});
