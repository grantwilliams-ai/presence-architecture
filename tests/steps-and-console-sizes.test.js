'use strict';
/* Tests: after a newcomer's walk of the example. The Show more count; the Console's sizes named by the file they
   are in that home's folder; Moving in starts from the Console's home; the steps say what is needed first, the
   Binder and where the volumes are; Ask says where the question goes; saves say where the ZIP is and which to keep;
   the versions tag says what it means; the Console's line on each card is a whole item. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const { screen, chatgptSet, asFile } = require('./shapes.js');

const ROOT = path.join(__dirname, '..');
const UI = fs.readFileSync(path.join(ROOT, 'src', 'ui.js'), 'utf8');
const PAGE = fs.readFileSync(path.join(ROOT, 'src', 'page.html'), 'utf8');

async function example() {
  const s = screen();
  await s.ui.openExample();
  return s;
}
async function toMoving(s) {
  s.ui.goStep('moving');
  if (s.S.example.movingReady) await s.S.example.movingReady;
  s.ui.renderMoving();
}
const strongText = (li) => li.items[0].items[0].textContent;
const countText = (li) => li.items[0].items[1];

test('the hidden Show more never holds a negative number', async () => {
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  s.ui.goStep('library');
  assert.equal(s.get('show-more').hidden, true);
  assert.equal(s.get('show-more').textContent, 'Show more');
  assert.ok(!/-\d/.test(s.get('show-more').textContent));
});

test('the Console step names each size by its file in that home\'s folder, and its count is that file\'s', async () => {
  const s = await example();
  s.ui.goStep('console');
  s.ui.chooseConHome('openwebui');
  if (!s.S.console.made) await s.ui.makeConsole();
  s.ui.renderConsole();
  const li = s.get('con-sizes').items;
  assert.deepEqual(li.map(strongText), ['For Open WebUI/System prompt.txt']);
  await toMoving(s);
  assert.deepEqual(s.S.movingIn.homes, { nook: false, openWebUI: true, chatApp: false });
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  const sp = f.files.find((x) => x.name === f.folder + '/For Open WebUI/System prompt.txt').data;
  assert.equal(countText(li[0]), ': ' + C.fmtNum(sp.length) + ' of 25,000 characters.', 'the step\'s number is the saved file\'s');
  // the folder list names the copy with no file names in it, with its own count
  const line = s.ui.summaryLines().find((l) => l.startsWith('The Console: '));
  const md = f.files.find((x) => x.name === f.folder + '/Console/Console.md').data;
  assert.equal(line.split(' (')[0], 'The Console: Console/Console.md with no file names in it');
  assert.ok(line.includes('(' + C.fmtNum(md.length) + ' characters)'), line + ' / ' + md.length);
  // a chat app: the two sizes that go in its folder are named so; the full size, kept only in Console/, keeps its name
  s.ui.goStep('console');
  s.ui.chooseConHome('chatapp');
  s.ui.renderConsole();
  assert.deepEqual(s.get('con-sizes').items.map(strongText), ['Console.md', 'For a chat app/Console (5000).txt', 'For a chat app/Console (1500).txt']);
});

test('Moving in starts from the Console\'s home; a new choice there moves it until a tick is changed by hand', async () => {
  // untouched: the Console's own default, a chat app
  const a = await example();
  await toMoving(a);
  assert.deepEqual(a.S.movingIn.homes, { nook: false, openWebUI: false, chatApp: true });
  assert.equal(a.get('mi-example-line').hidden, false);
  assert.ok(PAGE.includes('>In the example, the home chosen in The Console is selected, and its Console is made.</p>'));
  // chosen on The Console: that home alone; chosen again: the tick moves
  const b = await example();
  b.ui.goStep('console');
  b.ui.chooseConHome('openwebui');
  await toMoving(b);
  assert.deepEqual(b.S.movingIn.homes, { nook: false, openWebUI: true, chatApp: false });
  b.ui.chooseConHome('nook');
  assert.deepEqual(b.S.movingIn.homes, { nook: true, openWebUI: false, chatApp: false });
  // a tick by hand: from then on a choice on The Console only adds its home, and never unticks one
  b.get('mi-home-chat').checked = true; b.get('mi-home-chat').events.change();
  b.ui.chooseConHome('openwebui');
  assert.deepEqual(b.S.movingIn.homes, { nook: true, openWebUI: true, chatApp: true });
  // closing the example puts back the person's own state
  b.ui.closeExample();
  assert.deepEqual(b.S.movingIn.homes, { nook: false, openWebUI: false, chatApp: false });
});

test('the Open WebUI and chat app steps say what is needed first, name the Binder, and say where the volumes are', async () => {
  const s = await example();
  await toMoving(s);
  s.S.movingIn.homes = { nook: false, openWebUI: true, chatApp: true };
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  const ow = f.files.find((x) => x.name === 'Juniper/For Open WebUI/Steps.txt').data.split('\n');
  assert.deepEqual(ow.slice(0, 6), ['Open WebUI: the steps for Juniper', '',
    'Before you start: Open WebUI must be installed and running, with at least one model to chat with. To learn how, with pictures: https://sovereignsteward.ai/open-webui/',
    'Unzip Juniper.zip first. These steps use the folder For Open WebUI/ inside it.', '', 'What is in this folder:']);
  assert.ok(ow.includes('- Binder/: for the notes Juniper writes as you read the saved conversations together, with Walk.html.'));
  assert.ok(ow.includes('Your saved conversations stay with you, in the main folder, Juniper/: Library.html and Library/. The volumes to attach later are the files in Library/.'));
  // the steps tried by hand are as they were
  const steps = ow.filter((l) => /^\d+\. /.test(l));
  assert.equal(steps[0], '1. Go to Open WebUI in your browser. If a box called What\'s New appears, click "Okay, Let\'s Go!".');
  assert.ok(steps.some((l) => l.endsWith('Click in the box under System Prompt, not the Description box above it, and paste.')));
  const ch = f.files.find((x) => x.name === 'Juniper/For a chat app/Steps.txt').data.split('\n');
  assert.deepEqual(ch.slice(0, 4), ['ChatGPT or another chat app: the steps for Juniper', '', 'Unzip Juniper.zip first. These steps use the folder For a chat app/ inside it.', '']);
  assert.ok(ch.includes('- Binder/: for the notes Juniper writes as you read the saved conversations together, with Walk.html.'));
  assert.ok(ch.includes('Your saved conversations stay with you, in the main folder, Juniper/: Library.html and Library/. The chat app does not get them. The volumes to attach later are the files in Library/.'));
  // and Show the steps shows the same words
  for (const [h, t] of [['openWebUI', ow], ['chatApp', ch]]) assert.ok(JSON.stringify(s.get('mi-done-homes')).includes(JSON.stringify(t.join('\n')).slice(1, 80)), h);
});

test('Ask says where the question goes; the versions tag says what it means; each card\'s Console line is whole', async () => {
  assert.ok(UI.includes("var ASK_COPIED = tr('Copied the question for {AI}. Paste it into a chat with {AI}, then paste the reply in the box above.');"));
  const s = screen();
  await s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]);
  s.ui.goStep('library');
  const tags = [];
  const walk = (e) => { (e.items || []).forEach((c) => { if (c && c.className === 'tag') tags.push(c); if (c && c.items) walk(c); }); };
  walk(s.get('conv-list'));
  const v = tags.find((t) => t.textContent === 'Has other versions');
  assert.ok(v, 'a conversation with other versions');
  assert.equal(v.attrs.title, 'Some messages were edited or answered again. Read shows each version.');
  const e = await example();
  await toMoving(e);
  e.S.movingIn.homes = { nook: true, openWebUI: true, chatApp: true };
  e.ui.renderMoving();
  assert.equal(e.get('mi-owui-says').textContent, 'The Console, for the system prompt.');
  assert.equal(e.get('mi-nook-says').textContent, 'The Console, as a memory file.');
  assert.equal(e.get('mi-chat-says').textContent, 'The Console, in two sizes.');
});
