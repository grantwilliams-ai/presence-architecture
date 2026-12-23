'use strict';
/* Pasted chats, edits left open, several files together and large folders: faults found in the finished Kit, each held here. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const H = require('./helpers.js');
const { screen } = require('./shapes.js');

const KIMI = fs.readFileSync(path.join(__dirname, '../practice/practice-made-up-kimi-page.txt'), 'utf8');
const file = (n) => H.practiceFile('practice-made-up-' + n + '.zip');
const said = (s) => s.get('report-short').items.map((p) => p.textContent).join(' ');
const all = (e) => [e].concat(...(e.items || []).filter((x) => typeof x !== 'string').map(all));
async function paste(s, text, title) {
  s.get('paste-chat').events.click();
  s.get('paste-text').value = text;
  s.get('paste-find').events.click();
  if (title) s.get('paste-title').value = title;
  assert.equal(await s.ui.addPasted(), true);
  await s.S.loaded.hashing;
}
const talk = (s) => s.S.loaded.conversations.find((c) => c.format === 'pasted');
const words = (s) => C.makeLibrary(s.S.loaded.conversations, { chosen: Object.keys(s.S.chosen), cuts: s.S.cuts }).volumes.map((v) => v.text).join('\n');

test('a pasted chat is unsaved work until its folder is saved, and again after an edit of any kind', async () => {
  const s = screen();
  await paste(s, KIMI);
  assert.equal(s.ui.unsavedLine(), 'Not in a saved folder: 1 pasted chat. Opening the new file replaces it.');
  const f = await s.ui.saveFolder('save-status');
  assert.equal(s.ui.unsavedLine(), '');
  await s.ui.correctPasted(talk(s).key);
  s.get('paste-app').value = 'Test';
  await s.ui.addPasted();
  assert.match(s.ui.unsavedLine(), /1 pasted chat/);
  // opened again from its folder, it is saved work
  const t = screen();
  await t.ui.openSaved(new File([f.blob], 'Saved.zip'));
  assert.equal(t.ui.unsavedLine(), '');
});

test('an edit left open never reaches another history; a new paste then starts empty', async () => {
  const s = screen();
  await paste(s, KIMI);
  await s.ui.saveFolder('save-status');
  await s.ui.correctPasted(talk(s).key);
  assert.deepEqual([s.get('paste-close').textContent, s.get('h-paste').textContent], ['Cancel', 'Edit a pasted chat']);
  s.get('paste-close').events.click();
  await s.ui.loadFiles([await file('claude-export')]);
  s.get('paste-chat').events.click();
  assert.deepEqual([s.get('paste-text').value, s.get('paste-add').textContent, s.get('paste-close').textContent], ['', 'Add this chat', 'Close']);
  // even with an edit still held, a history that is no longer open is not changed
  const t = screen();
  await paste(t, KIMI);
  await t.ui.correctPasted(talk(t).key);
  await t.ui.saveFolder('save-status');
  await t.ui.loadFiles([await file('claude-export')]);
  const given = t.S.loaded.given[0].blob;
  assert.equal(await t.ui.addPasted(), false);
  assert.equal(t.get('paste-status').textContent, 'That chat is no longer open. Nothing was changed.');
  assert.equal(t.S.loaded.given[0].blob, given);
});

test('what was left out of a pasted chat stays out when who spoke is put right, or the chat is not selected and that is said', async () => {
  const s = screen();
  await paste(s, KIMI);
  let c = talk(s);
  const id = Object.keys(c.nodes).find((k) => c.nodes[k].msg.text.includes('Two of them do'));
  s.S.cuts[c.key] = { leftOut: { [id]: true }, parts: [] };
  assert.ok(!words(s).includes('Two of them do'));
  await s.ui.correctPasted(c.key);
  s.get('paste-swap').events.click();
  await s.ui.addPasted();
  assert.ok(s.S.chosen[talk(s).key] && !words(s).includes('Two of them do'), 'still left out');
  // the first message split off moves the others: the same words are found at their new place
  await s.ui.correctPasted(talk(s).key);
  all(s.get('paste-messages').items[2 - 1]).filter((e) => e.tag === 'button' && /^Join/.test(e.textContent))[0].events.click();
  await s.ui.addPasted();
  c = talk(s);
  assert.equal(s.S.chosen[c.key], undefined, 'the message is part of another now: not selected');
  assert.equal(s.get('alert-text').textContent, 'Please read this chat again, and select it if you want it in the Library. Some words you left out may be back.');
  // a chat that was not selected is not selected by an edit
  await s.ui.correctPasted(c.key);
  s.get('paste-swap').events.click();
  await s.ui.addPasted();
  assert.deepEqual(Object.keys(s.S.chosen), []);
});

test('a folder too large for its export still holds the chats pasted by hand, and asks only for the export', async () => {
  const s = screen(), gem = await file('gemini-takeout-newer');
  await s.ui.loadFiles([gem]);
  await paste(s, KIMI, 'My talk');
  const st = { loaded: s.S.loaded, chosen: Object.keys(s.S.chosen), largeLimit: 10, date: new Date(2026, 11, 23) };
  const f = await C.saveFolder(st), names = f.files.map((x) => x.name);
  assert.ok(names.some((n) => n.endsWith('/Original/pasted-chat-001.json')) && !names.some((n) => n.includes('takeout')), names.join());
  const readMe = f.files.find((x) => x.name.endsWith('Read me.txt')).data;
  assert.ok(readMe.includes('Keep your export file.') && readMe.includes('Original/ holds the text you pasted, whole.'));
  const t = screen();
  await t.ui.openSaved(new File([f.blob], 'Saved.zip'));
  assert.equal(t.S.loaded, null);
  assert.ok(t.get('load-status').textContent.includes('takeout') && !t.get('load-status').textContent.includes('pasted-chat'));
  assert.equal(t.get('save-status').textContent, 'Saving is off until the chat file of this folder is chosen: ' + gem.name + '.');
  await t.ui.loadFiles([gem]);
  assert.ok(talk(t) && t.S.loaded.given.length === 2, 'both are back');
  assert.equal(t.get('save-book').disabled, false);
});

test('the words for what the folder holds fit what was given', async () => {
  const s = screen();
  await paste(s, KIMI);
  let l = s.ui.summaryLines();
  assert.ok(l.includes('The original: the text you pasted, whole, including anything left out of the Library.') && !l.join().includes('nothing pasted'), l.join(' | '));
  await new Promise((r) => setTimeout(r, 200)); // the lines are drawn a moment later
  assert.ok(s.get('save-backup').textContent.startsWith('This ZIP is your private backup. It keeps the text you pasted whole.'));
  s.get('being-name').value = 'Juniper';
  const f = await s.ui.saveBook();
  assert.ok(!s.get('done-find').textContent.includes('pasted-chat'), s.get('done-find').textContent);
  assert.ok(f.files.find((x) => x.name.endsWith('Read me.txt')).data.includes('word for word as in the text you pasted.'));
  const t = screen();
  await t.ui.loadFiles([await file('claude-export')]);
  await paste(t, KIMI);
  l = t.ui.summaryLines();
  assert.ok(l.includes('The originals: your files and the text you pasted, whole, including anything left out of the Library.'), l.join(' | '));
  assert.ok(said(t).startsWith('Put together: Claude and pasted conversations.'), said(t));
});

test('two files from one app are both named as read; a Claude ZIP with no chats beside a good one is said', async () => {
  const one = (id, n) => ({ uuid: id, name: 'T ' + id, created_at: '2026-03-01T10:00:00Z', updated_at: '2026-03-01T10:00:00Z', account: {}, chat_messages: Array.from({ length: n }, (x, i) => ({ uuid: id + i, sender: i % 2 ? 'assistant' : 'human', text: 'm' + i, content: [{ type: 'text', text: 'm' + i }], created_at: '2026-03-01T10:0' + i + ':00Z', attachments: [], files: [] })) });
  const zip = async (name, inside, data) => new File([await C.makeZip([{ name: inside, data: JSON.stringify(data) }])], name);
  const a = await zip('conversations-000.zip', 'conversations.json', [one('aaa', 2), one('bbb', 2)]);
  const b = await zip('conversations-001.zip', 'conversations.json', [one('aaa', 4), one('bbb', 2), one('ccc', 2)]);
  const s = screen();
  await s.ui.loadFiles([a, b, await zip('projects-000.zip', 'projects.json', [{ x: 1 }])]);
  assert.ok(said(s).startsWith('2 Claude chat files, put together. 3 conversations'), said(s));
  assert.ok(said(s).includes('1 conversation was in more than one file, and is listed once.') && said(s).includes('1 conversation goes on longer in one of the files. The longer one is listed.'), said(s));
  assert.ok(said(s).includes('No chats were added from projects-000.zip.'), said(s));
  assert.equal(s.get('report-more-words').textContent, 'More about these files');
});

test('Gemini: an entry that cannot be read is said at once; a download in JSON is explained', async () => {
  const s = screen(), page = H.practiceFile, gem = await page('practice-made-up-gemini-takeout-newer.zip');
  const entries = await C.readZipDirectory(gem), e = entries.find((x) => /MyActivity\.html$/.test(x.name));
  const html = Buffer.from(await C.zipEntryBytes(gem, e)).toString('utf8');
  const odd = html.replace(/(Mar|Apr) (\d+), 2026/, 'Smarch $2, 2026');
  assert.notEqual(odd, html);
  await s.ui.loadFiles([new File([odd], 'MyActivity.html')]);
  assert.ok(said(s).includes('This page could not read 1 entry. It is missing from the list.'), said(s));
  const json = new File([await C.makeZip([{ name: 'Takeout/My Activity/Gemini Apps/MyActivity.json', data: '[{"header":"Gemini Apps"}]' }])], 'takeout.zip');
  await assert.rejects(() => C.loadExport([json]), (x) => x.message === C.MSG_GEMINI_JSON);
});

test('with only the selected shown, a conversation no longer selected leaves the list', async () => {
  const s = screen();
  await s.ui.loadFiles([await file('claude-export')]);
  s.get('select-all').events.click();
  s.get('f-ticked').value = 'yes'; s.get('f-ticked').events.change();
  const n = s.S.order.length, box = all(s.get('conv-list')).find((e) => e.tag === 'input');
  box.checked = false; box.events.change();
  assert.equal(s.S.order.length, n - 1);
});

test('the names typed are used when the same text is looked at again; one line alone does not offer a Split it lacks', async () => {
  const s = screen(), text = 'Lee\nHello there\nRae\nHi, Lee';
  s.get('paste-chat').events.click();
  s.get('paste-text').value = text; s.get('paste-find').events.click();
  assert.equal(s.ui.paste().messages.length, 1);
  s.get('paste-back').events.click();
  s.get('paste-you').value = 'Lee'; s.get('paste-ai').value = 'Rae';
  s.get('paste-find').events.click();
  assert.deepEqual(s.ui.paste().messages.map((m) => m.who), ['you', 'ai']);
  assert.deepEqual([s.get('paste-left').hidden, s.get('paste-left-list').textContent], [false, 'Lee\nRae']);
  const t = screen();
  t.get('paste-chat').events.click();
  t.get('paste-text').value = 'Only this'; t.get('paste-find').events.click();
  assert.ok(t.get('paste-found').textContent.startsWith('Choose who said this.') && !t.get('paste-found').textContent.includes('Split'));
});
