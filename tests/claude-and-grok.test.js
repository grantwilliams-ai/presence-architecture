'use strict';
/* Claude and Grok exports, on the made-up practice files (tools/make_practice_claude_grok.py). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const CON = require('../src/console.js');
const H = require('./helpers.js');
const { screen } = require('./shapes.js');

const CLAUDE = 'practice-made-up-claude-export.zip', GROK = 'practice-made-up-grok-export.zip';
const load = async (...names) => C.loadExport(await Promise.all(names.map((n) => H.practiceFile(n))));
const conv = (L, word) => L.conversations.find((c) => c.title.includes(word));
const kept = (c, hidden, choices) => C.libraryItems(c, { choices: choices || {}, cuts: {}, includeHidden: !!hidden }).map((x) => x.msg);
const library = (L, more) => C.makeLibrary(L.conversations, Object.assign({ beingName: 'Juniper', stewardName: 'Sam', chosen: L.conversations.map((c) => c.key), volumeSize: 30000, timeZone: 'UTC', includeHidden: false, choices: {}, cuts: {} }, more));
const words = (lib) => lib.volumes.map((v) => v.text).join('\n');

test('a Claude ZIP is read as it is, and its other files are listed', async () => {
  const L = await load(CLAUDE);
  assert.equal(L.format, 'claude');
  assert.equal(L.formatLabel, 'Claude export');
  assert.equal(L.conversations.length, 3);
  assert.deepEqual(L.readFiles, ['conversations.json']);
  assert.equal(L.zipOthers.length, 2);
  const r = C.summarise(L);
  assert.deepEqual([r.stewardMessages, r.beingMessages, r.noWords, r.emptyConversations, r.noTime], [6, 6, 2, 1, 0]);
  assert.deepEqual(r.models, {}, 'Claude\'s export names no model');
  assert.ok(L.conversations.some((c) => c.title === '(no title)'));
});

test('Claude: the latest ending is kept, every version can be reached, and thinking never hides one', async () => {
  const c = conv(await load(CLAUDE), 'Garden');
  assert.equal(c.guessedEnding, true);
  const said = (m) => m.map((x) => x.text);
  assert.deepEqual(said(kept(c)), ['PRACTICE. Which herbs like shade?', 'PRACTICE. Mint and parsley do. This is the reply made again.', 'PRACTICE. The edited question: how much water?', 'PRACTICE. A little, in the morning.']);
  const again = kept(c)[1].id, v = C.versionsOf(c, again);
  assert.equal(v.length, 2);
  assert.equal(c.nodes[v[0]].msg.text, 'PRACTICE. Mint does. This is the first reply.', 'the other version is the reply itself, not its thinking');
  const forks = C.chooseVersion(c, {}, v[0]);
  assert.deepEqual(said(kept(c, false, { [c.key]: { forks } })), ['PRACTICE. Which herbs like shade?', 'PRACTICE. Mint does. This is the first reply.']);
  assert.deepEqual(C.chooseVersion(c, forks, again), {}, 'and back');
});

test('Claude: a paste with no name is the person\'s words; tools, thinking and named files follow the hidden switch', async () => {
  const L = await load(CLAUDE), c = conv(L, 'Files');
  const plain = words(library(L)), all = words(library(L, { includeHidden: true }));
  assert.ok(plain.includes('PRACTICE pasted letter, line one.\nLine two, with a symbol 🜂.\nLine three.'));
  assert.ok(plain.includes('[Pasted text]'));
  assert.ok(plain.includes('PRACTICE. Words before the tool.') && plain.includes('PRACTICE. Words after the tool.'));
  assert.ok(plain.includes('PRACTICE. Words only in the voice note.'));
  for (const w of ['PRACTICE thought before the tool.', 'PRACTICE poem\nin two lines', 'PRACTICE result: saved.', 'PRACTICE words inside note.md', 'PRACTICE note from the app', '[Thought summary]\nPRACTICE short summary.']) {
    assert.ok(!plain.includes(w), w);
    assert.ok(all.includes(w), w);
  }
  assert.ok(!all.includes('not supported on your current device'), 'the app\'s filler is never taken for words');
  assert.ok(all.includes('Juniper (to create_file)') && all.includes('Tool (create_file)') && all.includes('Juniper (thinking)'));
  assert.ok(all.includes('System (hidden)'), 'the app\'s own note is not the person\'s');
  assert.deepEqual(kept(c).find((m) => m.text === 'PRACTICE. A newer question.').extras, { 'attached file': 1 });
  // note.md is in both of Claude's lists and is counted once
  assert.deepEqual(kept(c).find((m) => m.text.includes('a note and a picture')).extras, { 'attached file': 1, picture: 1 });
});

test('a Grok ZIP is read as it is: both spellings of the sender, times, models, the named ending and the project\'s name', async () => {
  const L = await load(GROK);
  assert.equal(L.format, 'grok');
  assert.equal(L.formatLabel, 'Grok export');
  const c = conv(L, 'Stars');
  assert.equal(c.guessedEnding, false);
  assert.deepEqual(kept(c).map((m) => m.text), ['PRACTICE. Which star is that?', 'PRACTICE. The reply made again.'], 'the ending the export names');
  assert.equal(new Date(c.first * 1000).toISOString(), '2026-03-01T15:00:00.000Z');
  const v = C.versionsOf(c, kept(c)[1].id);
  const other = kept(c, false, { [c.key]: { forks: C.chooseVersion(c, {}, v.find((x) => x !== kept(c)[1].id)) } });
  assert.deepEqual(other.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.deepEqual([other[2].extras, other[3].extras], [{ 'attached file': 1 }, { picture: 1 }]);
  assert.deepEqual(c.models, ['grok-4', 'grok-4-auto']);
  const p = conv(L, 'project');
  assert.equal(kept(p).length, 2, 'a first message whose parent is not in the file is where the conversation starts');
  const g = C.groupsOf(L.conversations, (x) => C.listFacts(x, { timeZone: 'UTC' }));
  assert.equal(C.groupLabel(g[0]), 'Project "PRACTICE project", 1 conversation, 2026-03-01');
  const first = { [c.key]: { forks: C.chooseVersion(c, {}, v.find((x) => x !== kept(c)[1].id)) } };
  const all = words(library(L, { includeHidden: true, choices: first }));
  assert.ok(all.includes('Juniper (thinking)') && all.includes('PRACTICE Grok thought.') && all.includes('PRACTICE helper thought.'));
});

test('Claude, Grok and ChatGPT files given together are one Library', async () => {
  const L = await load(CLAUDE, GROK, 'practice-made-up-chatgpt-export.zip');
  assert.equal(L.format, 'mixed');
  assert.equal(L.formatLabel, 'ChatGPT, Claude and Grok conversations');
  const lib = library(L);
  assert.ok(words(lib).includes('PRACTICE. A little, in the morning.') && words(lib).includes('PRACTICE. The reply made again.'));
  // the same export given twice is listed once
  assert.equal((await load(CLAUDE, CLAUDE)).conversations.length, 3);
});

test('the file taken out of the ZIP is read too, whatever its name', async () => {
  for (const [zip, want] of [[CLAUDE, 'claude'], [GROK, 'grok']]) {
    const entries = await C.readZipDirectory(await H.practiceFile(zip));
    const e = entries.find((x) => /conversations\.json$|prod-grok-backend\.json$/.test(x.name));
    const bytes = await C.zipEntryBytes(await H.practiceFile(zip), e);
    assert.equal((await C.loadExport([new File([bytes], 'renamed.json')])).format, want);
  }
});

test('the screen names the app, and the Console says where the AI came from', async () => {
  for (const [name, line, home] of [[CLAUDE, 'A Claude chat file.', 'Claude'], [GROK, 'A Grok chat file.', 'Grok']]) {
    const s = screen();
    await s.ui.loadFiles([await H.practiceFile(name)]);
    assert.equal(s.get('report-short').items[0].textContent, line);
    assert.equal(CON.knownFacts({ ctx: { loaded: s.S.loaded, chosen: {}, opts: {} } }, 'UTC').oldHome, home);
  }
});

test('the made chats for Open WebUI are read back with the same messages', async () => {
  for (const name of [CLAUDE, GROK]) {
    const L = await load(name), ow = C.makeOpenWebUI(library(L), L.conversations, { choices: {}, cuts: {} });
    const back = await C.loadExport([new File([ow.json], 'chats.json')]);
    assert.equal(back.conversations.reduce((n, c) => n + kept(c).length, 0), ow.counts.messages);
  }
});

test('Claude\'s list of links, and its ZIPs without chats, are explained; beside the chats they do not stop anything', async () => {
  const links = () => new File([JSON.stringify({ instructions: 'PRACTICE', total_files: 1, data_files: [{ category: 'conversations', export_url: 'PRACTICE link', filename: 'conversations-000.zip' }] })], 'manifest-practice.json');
  const part = async (n) => new File([await C.makeZip([{ name: 'projects/one.json', data: '{"name":"PRACTICE"}' }])], n);
  await assert.rejects(C.loadExport([links()]), (e) => e.message === C.MSG_CLAUDE_LINKS);
  await assert.rejects(C.loadExport([await part('projects-000.zip')]), (e) => e.message === C.MSG_CLAUDE_PART);
  await assert.rejects(C.loadExport([await part('something.zip')]), /holds no conversations file/);
  const L = await C.loadExport([links(), await part('projects-000.zip'), new File([await H.practiceFile(CLAUDE)], 'conversations-000.zip')]);
  assert.equal(L.format, 'claude');
  assert.equal(L.conversations.length, 3);
});
