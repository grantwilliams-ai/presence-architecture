'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.js');
const { C, fs, path, execFileSync, OUT, manifest } = H;

const FILES = Object.keys(manifest.files);
const loaded = {};
async function load(name) {
  if (!loaded[name]) loaded[name] = await C.loadExport([await H.practiceFile(name)]);
  return loaded[name];
}

/* ---------------------------------------------------------------- formats and counts */

for (const name of FILES) {
  test(`recognised with the counts the script wrote: ${name}`, async () => {
    const want = manifest.files[name];
    const L = await load(name);
    assert.equal(L.format, want.format);
    assert.equal(L.conversations.length, want.conversations);
    const roles = {};
    let branched = 0;
    const models = new Set();
    for (const c of L.conversations) {
      for (const n of Object.values(c.nodes)) if (n.msg) roles[n.msg.role] = (roles[n.msg.role] || 0) + 1;
      if (c.branchPoints > 0) branched++;
      for (const n of Object.values(c.nodes)) if (n.msg && n.msg.model) models.add(n.msg.model);
    }
    assert.deepEqual(roles, want.messages_by_role);
    assert.equal(branched, want.conversations_with_branches);
    assert.deepEqual([...models].sort(), want.models);
    const r = C.summarise(L);
    assert.equal(r.conversations, want.conversations);
    assert.equal(r.branched, want.conversations_with_branches);
  });
}

test('the GPT-4o practice export keeps every record id and every text byte for byte', async () => {
  for (const name of ['gpt-4o-practice-chatgpt-export.zip', 'gpt-4o-practice-openwebui-export.json']) {
    const L = await load(name);
    const raw = H.rawTexts(name);
    let n = 0;
    for (const c of L.conversations) {
      for (const node of Object.values(c.nodes)) {
        if (!node.msg) continue;
        assert.ok(raw.has(node.msg.id), 'message present in raw export');
        assert.equal(node.msg.text, raw.get(node.msg.id));
        n++;
      }
    }
    assert.equal(n, 1028);
  }
  const L = await load('gpt-4o-practice-chatgpt-export.zip');
  const titles = L.conversations.map((c) => c.title).join('\n');
  for (const rid of manifest.files['gpt-4o-practice-chatgpt-export.zip'].record_ids) assert.ok(titles.includes('[' + rid + ']'), rid);
});

test('the made-up ZIP: numbered files are read as one list, other files are listed with sizes', async () => {
  const L = await load('practice-made-up-chatgpt-export.zip');
  assert.deepEqual(L.readFiles, ['conversations-000.json', 'conversations-001.json']);
  assert.deepEqual(L.zipOthers.map((z) => z.name).sort(), ['README-practice.txt', 'file-practice-picture.png']);
  assert.ok(L.zipOthers.every((z) => z.size > 0));
  const r = C.summarise(L);
  assert.equal(r.nonText.picture, 1);
  assert.equal(r.emptyConversations, 1);
  assert.ok(r.toolMessages >= 2);
});

test('numbered conversations files given loose are read as one list', async () => {
  const p = path.join(H.PRACTICE, 'practice-made-up-chatgpt-export.zip');
  const files = ['conversations-001.json', 'conversations-000.json'].map((n) =>
    H.fileFromBytes(n, execFileSync('unzip', ['-p', p, n])));
  const L = await C.loadExport(files);
  assert.equal(L.conversations.length, 9);
  assert.deepEqual(L.readFiles, ['conversations-000.json', 'conversations-001.json']);
});

test('an Open WebUI export of one chat (an object, not a list) is read', async () => {
  const doc = H.rawDocs('practice-made-up-openwebui-export.json')[0][0];
  const L = await C.loadExport([H.fileFromBytes('one-chat.json', Buffer.from(JSON.stringify(doc)))]);
  assert.equal(L.format, 'openwebui');
  assert.equal(L.conversations.length, 1);
});

/* ---------------------------------------------------------------- branches */

for (const name of ['practice-made-up-chatgpt-export.zip', 'practice-made-up-openwebui-export.json']) {
  test(`kept path follows the export's current message, and another branch changes it: ${name}`, async () => {
    const L = await load(name);
    for (const [title, e] of Object.entries(manifest.made_up_expectations)) {
      const conv = L.conversations.find((c) => c.title === title);
      assert.ok(conv, title);
      if (!e.kept) continue;
      assert.deepEqual(C.keptPath(conv, {}), e.kept, title);
      // choose the other version at the first place the two paths differ
      const i = e.kept.findIndex((id, k) => id !== e.other[k]);
      const versions = C.versionsOf(conv, e.kept[i]);
      assert.ok(versions.includes(e.other[i]), 'other version offered');
      const forks = C.chooseVersion(conv, {}, e.other[i]);
      assert.equal(C.leafOf(conv, { [conv.key]: forks }), e.other_leaf);
      assert.deepEqual(C.keptPath(conv, { [conv.key]: forks }), e.other);
      // a leaf given the old way (a string) gives the same path
      assert.deepEqual(C.keptPath(conv, { [conv.key]: e.other_leaf }), e.other);
    }
  });
}

test('Open WebUI: the tree is read, not the shorter flat list', async () => {
  const L = await load('practice-made-up-openwebui-export.json');
  const conv = L.conversations.find((c) => c.title.includes('Flat list shorter'));
  assert.equal(C.keptPath(conv, {}).length, 6);
  const raw = H.rawDocs('practice-made-up-openwebui-export.json')[0].find((c) => c.title.includes('Flat list shorter'));
  assert.equal(raw.chat.messages.length, 2);
});

test('hidden and tool messages are not speech; the switch brings them in', async () => {
  const L = await load('practice-made-up-chatgpt-export.zip');
  const conv = L.conversations.find((c) => c.title.includes('Hidden system message'));
  const plain = C.keptMessages(conv, {}, false);
  const all = C.keptMessages(conv, {}, true);
  assert.deepEqual(plain.map((m) => m.msg.role), ['user', 'assistant']);
  assert.deepEqual(all.map((m) => m.msg.kind), ['hidden', 'speech', 'thinking', 'tool', 'tool', 'speech']);
  // numbers do not shift with the switch
  assert.equal(plain[1].number, all[5].number);
});

/* ---------------------------------------------------------------- the Library */

/* The expected messages come from the raw export, walked in this test (helpers.rawExpected), not from core.js. */
function checkLibrary(L, opts, name, leaves) {
  const lib = C.makeLibrary(L.conversations, opts);
  const raws = H.rawConversations(name);
  const rawById = new Map(raws.map((c) => [String(c.conversation_id || c.id), c]));
  const all = lib.volumes.map((v) => v.text).join('\n\u0000\n');
  let expected = 0;
  let pos = -1;
  let lastFirst = -Infinity;
  for (const info of lib.conversations) {
    const raw = rawById.get(info.id);
    assert.ok(raw, 'conversation found in the raw export');
    const msgs = H.rawExpected(raw, opts.includeHidden, leaves && leaves[info.key]);
    const times = msgs.map((m) => m.time).filter((t) => t !== null && t !== undefined && t > 0);
    const first = times.length ? Math.min(...times) : Infinity;
    if (first !== Infinity) { assert.ok(first >= lastFirst - 1, 'conversations in date order of the chosen path'); lastFirst = first; }
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      expected++;
      const needle = ' id:' + m.id + '\n';
      const at = all.indexOf(needle);
      assert.ok(at >= 0, 'message placed: ' + m.id);
      assert.equal(all.indexOf(needle, at + 1), -1, 'message placed once');
      assert.ok(at > pos, 'messages in order');
      pos = at;
      const next = i + 1 < msgs.length ? all.indexOf(' id:' + msgs[i + 1].id + '\n') : -1;
      const region = all.slice(at + needle.length, next > at ? next : undefined);
      const body = region.replace(/^Not shown as text: [^\n]*\n/, '');
      const texts = m.passages.filter((x) => x !== null && x !== '');
      if (m.passages.length === 1 && texts.length === 1 && !body.startsWith('\n[')) {
        assert.ok(body.startsWith('\n' + texts[0] + '\n\n'), 'whole message, byte for byte');
      } else if (!texts.length) {
        assert.match(body, /^\n\[/, 'a marker stands where there are no words');
      } else {
        let p = 0;
        for (const t of texts) {
          const k = body.indexOf(']\n' + t + '\n\n', p);
          assert.ok(k >= 0, 'passage byte for byte, in order: ' + JSON.stringify(t.slice(0, 40)));
          p = k + t.length;
        }
      }
    }
  }
  let placed = 0;
  for (const v of lib.volumes) {
    placed += v.messageCount;
    assert.equal(v.text.length, v.characters);
    if (v.messageCount > 1) assert.ok(v.characters <= opts.volumeSize, `${v.fileName} ${v.characters} <= ${opts.volumeSize}`);
    assert.equal((v.text.match(/^Locator: .* id:/gm) || []).length, v.messageCount);
  }
  assert.equal(placed, expected, 'every expected message is placed, and nothing else');
  const named = new Set(lib.catalog.match(/volume-\d+\.md/g));
  assert.deepEqual([...named].sort(), lib.volumes.map((v) => v.fileName).sort());
  const files = new Map(lib.volumes.map((v) => [v.fileName, v.text]));
  for (const c of lib.conversations) {
    assert.ok(lib.index.includes('## ' + c.convNo + ' ' + c.title + '\n'), c.title);
    for (const pl of c.places) {
      assert.ok(files.has(pl.file));
      assert.ok(lib.index.includes('- In: ' + pl.file + ', ' + c.convNo));
    }
  }
  // the chosen conversations are exactly the ones in the raw export that were chosen
  assert.equal(lib.conversations.length, opts.chosen.length);
  return lib;
}

for (const name of FILES) {
  for (const size of C.VOLUME_SIZES) {
    for (const includeHidden of [false, true]) {
      test(`Library holds every kept message once, word for word, uncut, in order: ${name} ${size} hidden=${includeHidden}`, async () => {
        const L = await load(name);
        checkLibrary(L, { chosen: L.conversations.map((c) => c.key), choices: {}, volumeSize: size, includeHidden, beingName: 'Being', stewardName: 'Steward' }, name);
      });
    }
  }
}

test('Library with a part chosen and other branches chosen', async () => {
  const L = await load('practice-made-up-chatgpt-export.zip');
  const regen = L.conversations.find((c) => c.title.includes('regenerated'));
  const e = manifest.made_up_expectations[regen.title];
  const chosen = L.conversations.filter((c, i) => i % 2 === 0 || c === regen).map((c) => c.key);
  const lib = checkLibrary(L, { chosen, choices: { [regen.key]: e.other_leaf }, volumeSize: 10000, includeHidden: false }, 'practice-made-up-chatgpt-export.zip', { [regen.key]: e.other_leaf });
  const text = lib.volumes.map((v) => v.text).join('');
  assert.ok(text.includes('Follow-up that only exists after the first answer.'));
  assert.ok(!text.includes('Practice follow-up after the second answer.'));
});

test('a long message gets a volume of its own and a long conversation says where it picks up', async () => {
  const L = await load('practice-made-up-chatgpt-export.zip');
  const lib = C.makeLibrary(L.conversations, { chosen: L.conversations.map((c) => c.key), volumeSize: 10000 });
  const big = lib.volumes.find((v) => v.characters > 10000);
  assert.equal(big.messageCount, 1);
  const L4 = await load('gpt-4o-practice-chatgpt-export.zip');
  const lib4 = C.makeLibrary(L4.conversations, { chosen: L4.conversations.map((c) => c.key), volumeSize: 10000 });
  const cont = lib4.volumes.filter((v) => /^- Picks up: /m.test(v.text));
  assert.ok(cont.length > 0, 'some conversation continues across volumes');
  for (const v of cont) assert.match(v.text, /continued from volume-\d{3}\.md/);
});

test('unusual characters survive into the volume and the book', async () => {
  const L = await load('practice-made-up-chatgpt-export.zip');
  const lib = C.makeLibrary(L.conversations, { chosen: L.conversations.map((c) => c.key), volumeSize: 30000 });
  const text = lib.volumes.map((v) => v.text).join('');
  for (const s of ['🜂', 'שלום עולם', 'مرحبا', 'é', '‍', ' ', '\r\n', '👩🏽‍🔬']) assert.ok(text.includes(s), JSON.stringify(s));
  const book = C.makeBook(lib, L.conversations, {});
  assert.ok(book.includes('🜂') && book.includes('&lt;script&gt;not code&lt;/script&gt;'));
  assert.ok(!book.includes('<script>'));
});

test('the book holds every volume and makes no network request', async () => {
  const L = await load('gpt-4o-practice-chatgpt-export.zip');
  const lib = C.makeLibrary(L.conversations, { chosen: L.conversations.map((c) => c.key), volumeSize: 30000 });
  const book = C.makeBook(lib, L.conversations, {});
  assert.ok(book.includes("connect-src 'none'"));
  assert.doesNotMatch(book, /<(script|link|img|iframe)\b/i);
  assert.doesNotMatch(book, /(src|href)\s*=\s*["']?(https?:|\/\/)/i);
  for (const v of lib.volumes) assert.ok(book.includes('id="v' + v.number + '"'));
});

/* ---------------------------------------------------------------- the saved folder */

async function saveAndWrite(st, file) {
  const f = await C.saveFolder(st, {});
  const p = path.join(OUT, file);
  fs.writeFileSync(p, Buffer.from(await f.blob.arrayBuffer()));
  return { f, p };
}

test('the saved ZIP opens with Python zipfile and unzip -t, holds the original byte for byte, and opens again to the same Library', async () => {
  const name = 'practice-made-up-chatgpt-export.zip';
  const L = await load(name);
  const regen = L.conversations.find((c) => c.title.includes('regenerated'));
  const e = manifest.made_up_expectations[regen.title];
  const st = {
    loaded: L, chosen: L.conversations.filter((c) => !c.title.includes('edited')).map((c) => c.key),
    choices: { [regen.key]: e.other_leaf }, beingName: 'Sol 🜂', stewardName: 'Ann', volumeSize: 10000, includeHidden: true,
    savedByHand: { customInstructions: 'Pasted instructions, made up.', savedMemories: 'Pasted memories, made up. 🜂' },
    checklist: { export: true, customInstructions: true }, hashes: { [name]: H.sha256File(path.join(H.PRACTICE, name)) }
  };
  const { f, p } = await saveAndWrite(st, 'saved-made-up.zip');
  const py = execFileSync('python3', ['-c', `
import zipfile,sys,hashlib
z=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); assert bad is None, bad
names=z.namelist(); print(len(names))
print(hashlib.sha256(z.read('Sol 🜂/Original/${name}')).hexdigest())
print(z.read('Sol 🜂/Saved by hand/saved-memories.txt').decode())
`, p], { encoding: 'utf8' }).trim().split('\n');
  assert.equal(Number(py[0]), f.files.length);
  assert.equal(py[1], H.sha256File(path.join(H.PRACTICE, name)));
  assert.equal(py[2], 'Pasted memories, made up. 🜂');
  const t = execFileSync('unzip', ['-t', p], { encoding: 'utf8' });
  assert.match(t, /No errors detected/);
  const readme = execFileSync('unzip', ['-p', p, 'Sol 🜂/Read me.txt'], { encoding: 'utf8' });
  // the files for programs come last, under one line
  assert.match(readme, /Whose it is: Ann\nWho should have it later: \n\nFor this page and for programs\. You can leave these alone\.\n- kit-record\.json: the page's own notes, for opening this folder in the page again\.\n$/);
  assert.ok(readme.split("\n").length <= 18); // one line more: the private backup line at the top // two lines more: the handbook and Next volume.html // three lines more: a blank line, the heading line and kit-record.json, moved to the end

  // open it again in the page's own reader
  const saved = await C.readSavedFolder(new File([await fs.openAsBlob(p)], 'saved-made-up.zip'));
  assert.equal(saved.savedByHand.customInstructions, 'Pasted instructions, made up.');
  assert.equal(saved.originals.length, 1);
  const L2 = await C.loadExport(saved.originals);
  const back = C.restoreChoices(L2, saved.record);
  assert.deepEqual(back.chosen, C.sortForLibrary(L.conversations.filter((c) => st.chosen.includes(c.key))).map((c) => c.key));
  const regenConv = L2.conversations.find((c) => c.title.includes('regenerated'));
  assert.equal(C.leafOf(regenConv, back.choices), e.other_leaf);
  assert.equal(back.volumeSize, 10000);
  assert.equal(back.includeHidden, true);
  assert.equal(back.beingName, 'Sol 🜂');
  const lib1 = C.makeLibrary(L.conversations, st);
  const lib2 = C.makeLibrary(L2.conversations, Object.assign({ loaded: L2 }, back));
  assert.deepEqual(lib2.volumes.map((v) => v.text), lib1.volumes.map((v) => v.text));
  assert.equal(lib2.catalog, lib1.catalog);
  assert.equal(lib2.index, lib1.index);
  const book1 = C.makeBook(lib1, L.conversations, st);
  const book2 = C.makeBook(lib2, L2.conversations, back);
  assert.equal(book1, book2);
  // the volumes in the ZIP are the same as the ones made again
  for (const v of lib2.volumes) {
    assert.equal(execFileSync('unzip', ['-p', p, 'Sol 🜂/Library/' + v.fileName], { encoding: 'utf8' }), v.text);
  }
});

test('the 4o practice export saves and opens again the same way', async () => {
  const name = 'gpt-4o-practice-chatgpt-export.zip';
  const L = await load(name);
  const st = { loaded: L, chosen: L.conversations.slice(0, 200).map((c) => c.key), choices: {}, beingName: 'GPT-4o', stewardName: 'Practice steward', volumeSize: 30000 };
  const { p } = await saveAndWrite(st, 'saved-4o.zip');
  assert.match(execFileSync('unzip', ['-t', p], { encoding: 'utf8' }), /No errors detected/);
  const saved = await C.readSavedFolder(new File([await fs.openAsBlob(p)], 'saved-4o.zip'));
  const L2 = await C.loadExport(saved.originals);
  const back = C.restoreChoices(L2, saved.record);
  assert.equal(back.chosen.length, 200);
  const a = C.makeLibrary(L.conversations, st).volumes.map((v) => v.text);
  const b = C.makeLibrary(L2.conversations, back).volumes.map((v) => v.text);
  assert.deepEqual(a, b);
});

test('an export over the size limit is not copied, and the Read me says so', async () => {
  const L = await load('gpt-4o-practice-openwebui-export.json');
  const st = { loaded: L, chosen: L.conversations.slice(0, 5).map((c) => c.key), volumeSize: 30000, largeLimit: 1000 };
  const { f, p } = await saveAndWrite(st, 'saved-large.zip');
  assert.equal(f.originalIncluded, false);
  const names = execFileSync('unzip', ['-Z1', p], { encoding: 'utf8' });
  assert.doesNotMatch(names, /Original\//);
  const readme = execFileSync('unzip', ['-p', p, 'Being/Read me.txt'], { encoding: 'utf8' });
  assert.match(readme, /Keep your export file\. It is not inside this folder because of its size\./);
  const rec = JSON.parse(execFileSync('unzip', ['-p', p, 'Being/kit-record.json'], { encoding: 'utf8' }));
  assert.equal(rec.given[0].name, 'gpt-4o-practice-openwebui-export.json');
  assert.equal(rec.given[0].size, fs.statSync(path.join(H.PRACTICE, 'gpt-4o-practice-openwebui-export.json')).size);
  const saved = await C.readSavedFolder(new File([await fs.openAsBlob(p)], 'saved-large.zip'));
  assert.equal(saved.originals.length, 0);
});

test('the streaming SHA-256 matches node for a practice file', async () => {
  const name = 'gpt-4o-practice-openwebui-export.json';
  const sha = await C.sha256Blob(await H.practiceFile(name));
  assert.equal(sha, H.sha256File(path.join(H.PRACTICE, name)));
});

/* ---------------------------------------------------------------- bad input */

async function rejects(files, message) {
  await assert.rejects(C.loadExport(files), (e) => { assert.equal(e.plain, true, String(e.stack)); assert.equal(e.message, message); return true; });
}

test('a damaged JSON file gives the plain message', async () => {
  await rejects([H.fileFromBytes('conversations.json', Buffer.from('[{"title": "x", "mapping": {'))], C.MSG_UNKNOWN);
});
test('an empty file gives a plain message', async () => {
  await rejects([H.fileFromBytes('conversations.json', Buffer.alloc(0))], 'This file is empty');
});
test('JSON of another kind gives the plain message', async () => {
  await rejects([H.fileFromBytes('other.json', Buffer.from('{"hello": 1}'))], C.MSG_UNKNOWN);
  await rejects([H.fileFromBytes('picture.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))], C.MSG_UNKNOWN);
});
test('an export list with nothing in it says so', async () => {
  await rejects([H.fileFromBytes('conversations.json', Buffer.from('[]'))], C.MSG_EMPTY_EXPORT);
});
test('a ZIP with no conversations gives a plain message', async () => {
  const z = await C.makeZip([{ name: 'hello.txt', data: 'hello' }, { name: 'user.json', data: '{"a":1}' }]);
  await rejects([new File([z], 'export.zip')], 'This ZIP file holds no conversations file');
});
test('a damaged ZIP gives a plain message', async () => {
  const good = fs.readFileSync(path.join(H.PRACTICE, 'practice-made-up-chatgpt-export.zip'));
  await rejects([H.fileFromBytes('cut.zip', good.subarray(0, 2000))], 'This ZIP file could not be read');
});

test('a ZIP64 export (more than 65,535 entries) is read', async () => {
  const p = path.join(OUT, 'zip64.zip');
  if (!fs.existsSync(p)) {
    execFileSync('python3', ['-c', `
import zipfile,sys
with zipfile.ZipFile(sys.argv[1],'w') as z:
    z.writestr('conversations.json', zipfile.ZipFile(sys.argv[2]).read('conversations-000.json'))
    for i in range(66000): z.writestr('pictures/p%05d.txt' % i, b'x')
`, p, path.join(H.PRACTICE, 'practice-made-up-chatgpt-export.zip')]);
  }
  const L = await C.loadExport([new File([await fs.openAsBlob(p)], 'zip64.zip')]);
  assert.equal(L.conversations.length, 4);
  assert.equal(L.zipOthers.length, 66000);
});

/* ---------------------------------------------------------------- speed */

test('speed: the 4o practice export (report numbers)', async () => {
  const t0 = performance.now();
  const L = await C.loadExport([await H.practiceFile('gpt-4o-practice-chatgpt-export.zip')]);
  const t1 = performance.now();
  const lib = C.makeLibrary(L.conversations, { chosen: L.conversations.map((c) => c.key), volumeSize: 30000 });
  const book = C.makeBook(lib, L.conversations, {});
  const t2 = performance.now();
  const f = await C.saveFolder({ loaded: L, chosen: L.conversations.map((c) => c.key), volumeSize: 30000 });
  const t3 = performance.now();
  const line = `SPEED read=${(t1 - t0).toFixed(0)}ms library+book=${(t2 - t1).toFixed(0)}ms saveZip=${(t3 - t2).toFixed(0)}ms volumes=${lib.volumes.length} bookChars=${book.length} zipBytes=${f.blob.size}`;
  console.log(line);
  fs.writeFileSync(path.join(OUT, 'speed.txt'), line + '\n');
});
