'use strict';
/* Tests: small changes for a person new to the page. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const { screen } = require('./shapes.js');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'src', 'page.html'), 'utf8');
const UI = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui.js'), 'utf8');
function section(id) { const i = PAGE.indexOf('<section id="' + id + '"'); return PAGE.slice(i, PAGE.indexOf('</section>', i)); }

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

const T0 = Date.UTC(2025, 0, 1, 12) / 1000;
function oneChat() {
  return [{ id: 'chat', conversation_id: 'chat', title: 'Probe', create_time: T0, update_time: T0 + 100, current_node: 'a', mapping: {
    root: { id: 'root', message: null, parent: null, children: ['u'] },
    u: { id: 'u', parent: 'root', children: ['a'], message: { id: 'u', author: { role: 'user' }, create_time: T0, content: { content_type: 'text', parts: ['hello'] }, metadata: {}, recipient: 'all' } },
    a: { id: 'a', parent: 'u', children: [], message: { id: 'a', author: { role: 'assistant' }, create_time: T0 + 60, content: { content_type: 'text', parts: ['hi'] }, metadata: {}, recipient: 'all' } }
  } }];
}

test('1: the two questions say "the way you used to" and "Where will you talk with", on both screens, with the name', async () => {
  const con = section('step-console'), mov = section('step-moving');
  // the question about talking as you used to is gone: each question of the Passport has its own Ask
  assert.ok(!con.includes('Can you still talk with the AI the way you used to?'));
  assert.ok(con.includes('Where will you talk with your companion?') && mov.includes('Where will you talk with your companion?'));
  for (const sec of [con, mov]) {
    assert.ok(sec.includes('> ChatGPT or another chat app (staying where you are counts)</label>'));
    const a = sec.indexOf('(staying where you are counts)'), b = sec.indexOf('> Open WebUI<'), c = sec.indexOf('> The Nook<');
    assert.ok(a > 0 && a < b && b < c, 'the same three choices in the same order');
  }
  assert.ok(con.includes('Which homes get a folder is chosen in Moving in.'), 'the line about Moving in stays');
  assert.ok(!/old app/.test(con), 'no "old app" on the screen');
  const s = await exampleMoving();
  s.ui.goStep('console');
  assert.equal(s.ui.passportFields.tone.ask.textContent, 'Ask Juniper');
  assert.equal(s.get('con-home-legend').textContent, 'Where will you talk with Juniper?');
  assert.equal(s.get('mi-homes-legend').textContent, 'Where will you talk with Juniper?');
});

test('1: choosing a home on The Console ticks it in Moving in, and never unticks one', async () => {
  const s = await exampleMoving();
  s.S.movingIn.homes = { nook: false, openWebUI: false, chatApp: true };
  s.ui.chooseConHome('openwebui');
  assert.equal(s.S.console.home, 'openwebui');
  assert.deepEqual(s.S.movingIn.homes, { nook: false, openWebUI: true, chatApp: true });
  s.ui.chooseConHome('nook');
  assert.deepEqual(s.S.movingIn.homes, { nook: true, openWebUI: true, chatApp: true }, 'nothing unticked');
  s.ui.renderMoving();
  assert.equal(s.get('mi-card-owui').hidden, false);
  assert.equal(s.get('mi-card-nook').hidden, false);
});

test('2: the step row in three groups; the book line only on The Life Map and Other things to save', () => {
  const nav = PAGE.slice(PAGE.indexOf('<nav class="steps"'), PAGE.indexOf('</nav>'));
  const groups = nav.split('<div class="step-group"').slice(1);
  assert.equal(groups.length, 3);
  // each number has a tick beside it, shown when the step is done
  assert.match(groups[0], /class="group-label">The Library:<\/span>[\s\S]*<span class="num"><span class="n">1<\/span><svg class="tick"[^>]*><use[^>]*\/><\/svg><\/span> Your chats<[\s\S]*<span class="num"><span class="n">2<\/span><svg class="tick"[^>]*><use[^>]*\/><\/svg><\/span> The Library</);
  assert.match(groups[1], /class="group-label">To keep talking with your companion:<\/span>[\s\S]*<span class="num"><span class="n">3<\/span><svg class="tick"[^>]*><use[^>]*\/><\/svg><\/span> The Console<[\s\S]*<span class="num"><span class="n">4<\/span><svg class="tick"[^>]*><use[^>]*\/><\/svg><\/span> Moving in<[\s\S]*id="go-further"[^>]*><svg class="opt-tick"[^>]*><use[^>]*\/><\/svg> Going further \(optional\)</); // Going further unnumbered, after Moving in
  assert.match(groups[2], /id="go-other"[^>]*>Other things to save</);
  assert.ok(section('step-further').includes('The folder is complete without these. This step can be skipped.'));
  assert.ok(section('step-other').includes('The Library does not need this.'));
  assert.ok(!section('step-console').includes('The Library does not need this.') && !section('step-moving').includes('The Library does not need this.'));
});

test('2: the done card\'s main button goes to The Console and names the AI; the two quiet buttons stay', async () => {
  const card = PAGE.slice(PAGE.indexOf('id="done"'), PAGE.indexOf('id="to-further"') + 200);
  assert.match(card, /class="button primary" id="done-console">/);
  assert.match(card, /class="button small quiet" id="done-other">Other things to save \(extra\)</);
  assert.match(card, /class="button small quiet" id="to-further">Go to Going further \(optional\)</);
  const s = screen();
  await s.ui.loadFiles([new File([JSON.stringify(oneChat())], 'conversations.json')]);
  s.get('being-name').value = 'Juniper';
  await s.ui.saveBook();
  assert.equal(s.get('done').hidden, false);
  assert.equal(s.get('done-console').textContent, 'Keep talking with Juniper: go to The Console');
  s.get('done-console').events.click();
  assert.equal(s.get('step-console').hidden, false);
});

test('3: what Open WebUI and the Nook are, on both screens, as text and not a link', () => {
  for (const id of ['step-console', 'step-moving']) {
    const sec = section(id);
    assert.ok(sec.includes('<p class="choice-note">Open WebUI: a free program you install on your own computer to talk with AI models. It is at openwebui.com.</p>'), id);
    assert.ok(sec.includes('<p class="choice-note">The Nook: a free program for your own computer, made as a home where an AI keeps its own memory and files. It is not released yet. Its steps here are for Linux only for now.</p>'), id);
    assert.ok(sec.includes('<p class="choice-note">You need neither one. You can stay with a chat app.</p>'), id);
    assert.ok(!/href="[^"]*openwebui/.test(sec), 'no link');
  }
});

test('4: each card says what its folder holds in everyday words; the paths and sizes are folded; no trailing slash', async () => {
  const mov = section('step-moving');
  for (const h of ['For ChatGPT or another chat app', 'For the Nook', 'For Open WebUI']) assert.ok(mov.includes('<h3>' + h + '</h3>'), h);
  for (const id of ['mi-more-chat', 'mi-more-nook', 'mi-more-owui']) {
    const i = mov.indexOf('<details class="filters mi-more" id="' + id + '">');
    assert.ok(i > 0, id);
    assert.ok(mov.slice(i, i + 300).includes('<span>More about this folder</span></summary>')); // after the eye
  }
  // the paths sit inside the folds
  for (const [fold, ids] of [['mi-more-nook', ['mi-nook-count', 'mi-tail-count', 'mi-nook-further', 'mi-nook-console']], ['mi-more-owui', ['mi-owui-count', 'mi-owui-further', 'mi-owui-console']], ['mi-more-chat', ['mi-chat-further', 'mi-chat-console']]]) {
    const i = mov.indexOf('id="' + fold + '"'), j = mov.indexOf('</details>', i);
    for (const x of ids) { const k = mov.indexOf('id="' + x + '"'); assert.ok(k > i && k < j, x + ' folded'); }
  }
  assert.ok(mov.includes('<li>The folder: For a chat app/</li>'), 'the folded part names the folder on disk');
  const s = await exampleMoving();
  s.S.movingIn.homes = { nook: true, openWebUI: true, chatApp: true };
  s.ui.renderMoving();
  assert.equal(s.get('mi-nook-label').textContent, 'Juniper\'s saved conversations, as files the Nook can open');
  // the example has 6 messages, fewer than the box's 40: the label says so
  assert.match(s.get('mi-tail-label').textContent, /^(The last \d+ messages|All \d+ messages: there are fewer than \d+\.)$/);
  assert.equal(s.get('mi-owui-label').textContent, 'Juniper\'s saved conversations, as chats to import');
  for (const id of ['mi-nook-says', 'mi-owui-says', 'mi-chat-says']) assert.match(s.get(id).textContent, /^(The Console(, in two sizes|, for the system prompt|, as a memory file)?\.|No Console yet\. .*)$/, id); // whole items
  for (const id of ['mi-nook-label', 'mi-tail-label', 'mi-owui-label', 'mi-nook-says', 'mi-chat-says']) assert.doesNotMatch(s.get(id).textContent, /\/|characters|volume/, id + ': no paths or sizes');
  assert.match(s.get('mi-nook-count').textContent, /^Chamber\/library\//, 'the details are still there, folded');
});

test('5: pasting over the box replaces it; the Console reaches new chats; on the screen and in the steps', async () => {
  const s = await exampleMoving();
  s.ui.goStep('console');
  assert.equal(s.get('con-chatgpt-replaces').textContent, 'Pasting over what is already in that box replaces it. If there is text there you want to keep, copy it somewhere first. The Console reaches new chats.');
  const steps = C.stepsText('chatApp', { console: true, folder: 'Juniper', library: true }, 'Juniper');
  assert.ok(steps.includes('. Paste it into the box. Pasting over what is already in that box replaces it. If there is text there you want to keep, copy it somewhere first.\n'));
  assert.ok(steps.includes('. Start a new chat. The Console reaches new chats.\n'));
  assert.ok(!/older chats|old chats|existing chats/i.test(steps), 'nothing about older chats');
});

// the question for the old chat is gone; each Ask shows its question in its panel, ready to select
test('6: one copy line for the questions and the Console sizes, and the question is shown when it was not', async () => {
  assert.ok(!/could not be copied here\. (Select it above|It is shown)/.test(UI));
  assert.equal(UI.split("COPY_FAILED = 'This browser did not let the page copy. Select the text above and copy it yourself.'").length - 1, 1);
  assert.equal((UI.match(/: COPY_FAILED;/g) || []).length, 7, 'the sizes, the ChatGPT block, the Console written elsewhere, Ask and the three copies of Going further');
  const s = await exampleMoving();
  s.ui.goStep('console');
  const e = s.ui.passportFields.essence;
  assert.equal(e.panel.hidden, true);
  await e.ask.events.click(); // the stand-in has no clipboard
  assert.equal(e.panel.hidden, false, 'shown to select');
  assert.equal(e.q.textContent, 'The question: ' + require('../src/console.js').askText('essence'));
  assert.equal(e.status.textContent, 'This browser did not let the page copy. Select the text above and copy it yourself.');
});

test('7: the Read me names the files for programs last, under one line; a home folder is named with no conversations chosen', async () => {
  const s = await exampleMoving();
  const f = await s.ui.saveFolder('save-status-moving');
  const rm = f.files.find((x) => x.name === f.folder + '/Read me.txt').data;
  const at = rm.indexOf('For this page and for programs. You can leave these alone.\n');
  assert.ok(at > rm.indexOf('Who should have it later: '), 'last');
  const tail = rm.slice(at), head = rm.slice(0, at);
  for (const w of ['kit-record.json', 'console.json']) { assert.ok(tail.includes(w), w); assert.ok(!head.includes(w), w + ' not before'); }
  if (/Clerk replies/.test(rm)) assert.ok(!head.includes('Clerk replies'));
  // no conversations chosen, a home ticked: the folder is saved and named
  const loaded = { conversations: C.parseChatGPT(oneChat(), {}), given: [] };
  const g = C.folderFiles({ loaded, chosen: [], beingName: 'J', stewardName: 'S', movingIn: { homes: { chatApp: true } }, date: new Date(2026, 0, 1) });
  assert.ok(g.files.some((x) => x.name.startsWith(g.folder + '/For a chat app/')), 'the folder is saved');
  assert.ok(g.files.find((x) => x.name === g.folder + '/Read me.txt').data.includes('For a chat app/ holds'), 'and named');
});

test('8: the guide says "On the page, press Choose my chat file"; the Console is not called an extra', () => {
  const g = fs.readFileSync(path.join(__dirname, '..', 'src', 'guide-body.html'), 'utf8');
  assert.ok(g.includes('On the page, press Choose my chat file and select that file.'));
  assert.ok(!g.includes('On this page, choose Choose'));
  assert.ok(g.includes('8. The Console (to keep talking with your companion)')); // the guide follows the step path
});
