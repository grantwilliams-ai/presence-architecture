'use strict';
/* Gemini, from Google Takeout, on the made-up practice downloads (tools/make_practice_gemini.py). */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const H = require('./helpers.js');
const { screen } = require('./shapes.js');

const OLD = 'practice-made-up-gemini-takeout-older.zip', NEW = 'practice-made-up-gemini-takeout-newer.zip';
const files = (...names) => Promise.all(names.map((n) => H.practiceFile(n)));
const load = async (...names) => C.loadExport(await files(...names));
const words = (L, more) => C.makeLibrary(L.conversations, Object.assign({ beingName: 'Juniper', stewardName: 'Sam', chosen: L.conversations.map((c) => c.key), volumeSize: 30000, timeZone: 'UTC', includeHidden: false, choices: {}, cuts: {} }, more)).volumes.map((v) => v.text).join('\n');
const HEAD = '<div class="outer-cell mdl-cell"><div class="mdl-grid"><div class="header-cell"><p class="mdl-typography--title">Gemini Apps<br></p></div><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">';
const TAIL = '</div><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right"></div></div></div>';
const page = (...cells) => new File(['<html><body>' + cells.map((c) => HEAD + c + TAIL).join('') + '</body></html>'], 'MyActivity.html');

test('one download: sittings an hour apart, a Gem and a notebook on their own, nothing claimed about chats', async () => {
  const L = await load(NEW), g = L.gemini;
  assert.equal(L.format, 'gemini');
  assert.deepEqual([g.prompts, g.replies, g.noReply, g.activity, g.unread, g.twoReplies], [9, 5, 4, 2, 0, 0]);
  assert.deepEqual(g.gems, ['PRACTICE Juniper']);
  assert.deepEqual(L.conversations.map((c) => c.group && c.group.kind), ['gem', null, null, null, 'notebook']);
  assert.equal(Object.keys(L.conversations[0].nodes).length, 4, 'a pause of 56 minutes does not end a sitting');
  assert.ok(words(L).includes('Gem: PRACTICE Juniper'));
});

test('two downloads: one moment in two offsets is one record, and a missing reply comes from the file that has it', async () => {
  for (const order of [[OLD, NEW], [NEW, OLD]]) {
    const L = await load(...order), g = L.gemini, w = words(L);
    assert.deepEqual([g.files, g.prompts, g.replies, g.noReply, g.more], [2, 11, 9, 2, 2]);
    assert.equal(w.split('PRACTICE. Which herbs like shade?').length - 1, 1);
    assert.ok(w.includes('- **Mint**, always.') && w.includes('PRACTICE. Its reply.'));
    assert.equal(w.split('[' + C.NO_REPLY + ']').length - 1, 2);
    assert.equal(w.split('\n\nPRACTICE. Hello?\n').length - 1, 2, 'the same words sent twice stay two messages');
  }
  assert.equal(words(await load(OLD, NEW)), words(await load(NEW, OLD)), 'the order the files are given in changes nothing');
});

test('a reply keeps its table, code, list, quotation and heading', async () => {
  const w = words(await load(NEW));
  for (const t of ['| Herb | Sun |\n| --- | --- |\n| Mint | Little |', '```\nwater = 2 < 3\nprint(water)\n```', '1. First\n2. Second', '> PRACTICE quoted line.', '### PRACTICE heading']) assert.ok(w.includes(t), t);
  assert.equal(C.htmlToMarkdown('<ul><li>a<ul><li>b</li></ul></li><li><p>c</p><p>d</p></li></ul>'), '- a\n  - b\n- c\n  d');
  assert.equal(C.htmlToMarkdown('<p>x <code>&lt;b&gt;</code> &amp;lt; <img src="https://x.test/a.png" alt="tree"></p>'), 'x `<b>` &lt; [picture: tree]');
});

test('times: every offset Google may write, and never a guess', () => {
  const t = Date.UTC(2026, 2, 1, 15, 0, 0) / 1000;
  for (const s of ['Mar 1, 2026, 10:00:00\u202fAM EST', 'Mar 1, 2026, 11:00:00 AM EDT', '1 Mar 2026, 15:00:00 GMT', 'Mar 1, 2026, 8:30:00 PM GMT+5:30', '1 March 2026, 16:00:00 CET']) assert.equal(C.geminiTime(s), t, s);
  assert.equal(C.geminiTime('Mar 1, 2026, 12:00:00 AM UTC'), Date.UTC(2026, 2, 1) / 1000);
  for (const s of ['1 mars 2026, 15:00:00 XYZ', 'Mar 1, 2026', 'hello']) assert.equal(C.geminiTime(s), null, s);
});

test('two replies that differ are both kept, and words that look like a page stay words', async () => {
  const p = 'Prompted\u00a0PRACTICE &lt;script&gt;x&lt;/script&gt;<br>Mar 1, 2026, 3:00:00 PM UTC<br>';
  const L = await C.loadExport([page(p + '<p>PRACTICE one.</p>'), page(p + '<p>PRACTICE one, longer.</p>')]);
  assert.equal(L.gemini.twoReplies, 1);
  const w = words(L), all = words(L, { includeHidden: true });
  assert.ok(w.includes('PRACTICE one, longer.') && !w.includes('PRACTICE one.') && all.includes('PRACTICE one.'));
  assert.ok(w.includes('PRACTICE <script>x</script>'));
});

test('a page whose dates cannot be read, and a Google download with no Gemini in it, are explained', async () => {
  await assert.rejects(C.loadExport([page('Prompted\u00a0PRACTICE<br>le premier mars<br><p>x</p>')]), (e) => e.message.includes(C.MSG_GEMINI_DATES));
  await assert.rejects(C.loadExport([new File(['<html><body>PRACTICE</body></html>'], 'x.html')]), /could not be read as a ChatGPT, Claude, Gemini, Grok or Open WebUI export/);
});

test('Claude: a chat that went on in a newer export is listed once, whole; two that differ are both kept', async () => {
  const chat = (n, edit) => new File([JSON.stringify([{ uuid: 'c1', name: 'PRACTICE', created_at: '2026-03-01T15:00:00Z', updated_at: '2026-03-01T15:00:00Z',
    chat_messages: Array.from({ length: n }, (_, i) => ({ uuid: 'm' + i, sender: i % 2 ? 'assistant' : 'human', text: 'PRACTICE ' + i + (edit && i === 1 ? edit : ''), content: [], created_at: '2026-03-01T15:0' + i + ':00Z', updated_at: '2026-03-01T15:0' + i + ':00Z' })) }])], 'conversations.json');
  for (const order of [[chat(2), chat(4)], [chat(4), chat(2)]]) {
    const L = await C.loadExport(order);
    assert.deepEqual([L.conversations.length, L.conversations[0].key, Object.keys(L.conversations[0].nodes).length, L.grown, L.differentTwice], [1, 'c1', 4, 1, 0]);
  }
  const both = await C.loadExport([chat(2), chat(4, ' other')]);
  assert.deepEqual([both.conversations.length, both.grown, both.differentTwice], [2, 0, 1]);
});

test('the screen: what was found, a Gem alone, what is not ticked, and one more file added', async () => {
  const s = screen(), said = () => s.get('report-short').items.map((p) => p.textContent).join(' ');
  await s.ui.loadFiles(await files(NEW));
  assert.ok(said().includes('Messages from you: 9. Messages from your AI: 5.') && said().includes('4 of your messages have no reply in this file.'), said());
  assert.ok(said().includes('Google does not say where one chat ends'));
  s.get('f-group').value = 'gem:PRACTICE Juniper'; s.get('f-group').events.change();
  assert.equal(s.S.order.length, 1);
  s.get('select-all').events.click();
  s.get('clear-filters').events.click();
  s.get('f-ticked').value = 'no'; s.get('f-ticked').events.change();
  assert.equal(s.S.order.length, 4);
  s.get('f-ticked').value = 'yes'; s.get('f-ticked').events.change();
  assert.equal(s.S.order.length, 1);
  // the button gives the files already open again, with the new one
  const t = screen(), told = () => t.get('report-short').items.map((p) => p.textContent).join(' ');
  await t.ui.loadFiles(await files(NEW));
  t.get('pick-more').files = await files(OLD);
  t.get('pick-more').events.change();
  for (let i = 0; i < 100 && t.S.loaded.given.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(told().includes('2 Gemini activity files, put together.') && told().includes('Messages from you: 11. Messages from your AI: 9.') && told().includes('Putting the files together adds 2 replies.'), told());
});

test('a saved folder made from two downloads opens again with its ticks, its Gem and both files whole', async () => {
  const s = screen(), t = screen();
  await s.ui.loadFiles(await files(OLD, NEW));
  s.get('f-group').value = 'gem:PRACTICE Juniper'; s.get('f-group').events.change();
  s.get('select-all').events.click();
  const f = await s.ui.saveFolder('save-status-early');
  assert.ok(f && f.blob, s.get('save-status-early').textContent);
  await t.ui.openSaved(new File([f.blob], 'Saved.zip'));
  assert.deepEqual(Object.keys(t.S.chosen), Object.keys(s.S.chosen));
  assert.equal(Object.keys(t.S.chosen).length, 1);
  assert.equal(t.S.loaded.gemini.replies, 9);
  for (let i = 0; i < 2; i++) assert.deepEqual(Buffer.from(await t.S.loaded.given[i].blob.arrayBuffer()), Buffer.from(await s.S.loaded.given[i].blob.arrayBuffer()));
});

/* Google writes the page in the language of the person's account. The same made-up records in each: a prompt with a reply
   and a file, a prompt made with a Gem, one made with a notebook, and a record that is no prompt. */
const LINK = '<b>x</b><br>\u2003<a href="https://gemini.google.com/app/0123456789abcdef">x</a><br>';
const BY_LANGUAGE = {
  es: ['Aplicaciones de Gemini', 'Hiciste la petición', 'Adjuntaste 1 archivo.', ['En este chat se ha usado ', '.', 'Gestiona tus Gems'], ['En esta conversación se ha usado ', '.', 'Gestiona tus cuadernos'], 'Se ha utilizado Aplicaciones de Gemini', ['3 sept 2026, 21:05:09 EST', '3 ene 2026, 9:05:09 EST']],
  pt: ['Gemini Apps', 'Prompted', 'Attached 1 file.', ['', ' was used in this chat.', 'Manage your Gems.'], ['', ' was used in this chat.', 'Manage your Notebooks.'], 'Used Gemini Apps', ['3 de set. de 2026, 21:05:09 EST', '3 de jan. de 2026, 9:05:09 EST']],
  ja: ['Gemini アプリ', '送信したメッセージ:', '添付ファイル 1 件', ['', ' がこのチャットで使用されました。', 'Gem を管理する。'], ['', ' がこのチャットで使用されました。', 'ノートブックを管理してください。'], '使用: Gemini アプリ', ['2026/09/03 21:05:09 EST', '2026/01/03 9:05:09 EST']],
  zh: ['Gemini Apps', 'Prompted', 'Attached 1 file.', ['', ' was used in this chat.', 'Manage your Gems.'], ['', ' was used in this chat.', 'Manage your Notebooks.'], 'Used Gemini Apps', ['2026年9月3日 21:05:09 EST', '2026年1月3日 9:05:09 EST']],
  ar: ['تطبيقات Gemini', 'الطلب:', 'ملف واحد مرفق', ['تم استخدام ', ' في هذه المحادثة.', 'إدارة Gems'], ['تم استخدام &quot;', '&quot; في هذه المحادثة.', 'إدارة دفاتر الملاحظات'], 'مستعمَلة تطبيقات Gemini', ['03\u200f/09\u200f/2026، 9:05:09 م EST', '03\u200f/01\u200f/2026، 9:05:09 ص EST']],
  other: ['Gemini Apps', 'Un mot de Google', 'Attached 1 file.', ['', ' was used in this chat.', 'Manage your Gems.'], ['', ' was used in this chat.', 'Manage your Notebooks.'], 'Used Gemini Apps', ['Sep 3, 2026, 9:05:09\u202fPM EST', 'Jan 3, 2026, 9:05:09\u202fAM EST']]
};
test('a Gemini page in each language Google writes it in is read as the English one is', async () => {
  for (const [code, [heading, asked, attached, gem, notebook, used, [late, early]]] of Object.entries(BY_LANGUAGE)) {
    const cell = (body, right) => HEAD.replace('Gemini Apps', heading) + body + TAIL.replace('text-right">', 'text-right">' + (right || ''));
    const made = (w, kind) => w[0] + 'PRACTICE Name' + w[1] + '\u00a0<a href="https://gemini.google.com/' + kind + '/x">' + w[2] + '</a>';
    const html = '<html><body>' + [
      cell(asked + '\u00a0PRACTICE one<br>' + attached + '<br>-\u00a0<a href="plan-0123456789abcdef.pdf">plan.pdf</a><br>' + late + '<br><p>PRACTICE reply</p>', LINK),
      cell(asked + '\u00a0PRACTICE two<br>' + made(gem, 'gems') + '<br>' + early + '<br><p>PRACTICE second</p>', LINK),
      cell(asked + '\u00a0PRACTICE three<br>' + made(notebook, 'notebooks') + '<br>' + early + '<br>', LINK),
      cell(used + '<br>' + late + '<br>')].join('') + '</body></html>';
    const L = await C.loadExport([new File([html], 'x.html')]), g = L.gemini;
    assert.deepEqual([g.prompts, g.replies, g.activity, g.unread], [3, 2, 1, 0], code);
    assert.deepEqual(L.conversations.map((c) => c.group && c.group.kind + ' ' + c.group.name).sort(), ['gem PRACTICE Name', 'notebook PRACTICE Name', null].sort(), code);
    assert.deepEqual(L.conversations.map((c) => c.created).sort(), [1767449109, 1767449109, 1788487509], code);
    const w = words(L);
    assert.ok(w.includes('attached file') && !w.includes(attached), code);
    if (code !== 'pt' && code !== 'zh') assert.ok(!w.includes(asked), code + ': Google\'s own words are not the person\'s');
  }
});
