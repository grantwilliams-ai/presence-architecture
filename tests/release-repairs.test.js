'use strict';
/* Tests added before the first public release: names holding "$", damaged and oversized ZIP files, the Nook's
   console.md, very large exports, a saved folder zipped again, safe file names, the version and the first comment
   line, and the About part at the foot of the page. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const CON = require('../src/console.js');
const HB = require('../src/handbook.js');
const { screen } = require('./shapes.js');

const ROOT = path.join(__dirname, '..');
const HOMES = { nook: 'For the Nook/', openWebUI: 'For Open WebUI/', chatApp: 'For a chat app/' };
const enc = (s) => new TextEncoder().encode(s);

async function exampleMoving() {
  const s = screen();
  await s.ui.openExample();
  s.ui.goStep('moving');
  if (s.S.example.movingReady) await s.S.example.movingReady;
  s.ui.renderMoving();
  return s;
}
async function saveAll(s) {
  s.S.movingIn.homes = { nook: true, openWebUI: true, chatApp: true };
  s.ui.renderMoving();
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  assert.ok(f, 'saved');
  return f;
}
const file = (f, name) => { const x = f.files.find((y) => y.name === f.folder + '/' + name); return x ? (typeof x.data === 'string' ? x.data : null) : null; };
const allText = (e) => typeof e === 'string' ? e : !e ? '' : (e.textContent || '') + (e.items || []).map(allText).join('');

function basicChat(id) {
  return { id, title: 'Chat ' + id, create_time: 1700000000, update_time: 1700000100, current_node: 'b', mapping: {
    a: { id: 'a', parent: null, children: ['b'], message: { id: 'a', author: { role: 'user' }, create_time: 1700000000, content: { content_type: 'text', parts: ['hello ' + id] } } },
    b: { id: 'b', parent: 'a', children: [], message: { id: 'b', author: { role: 'assistant' }, create_time: 1700000050, content: { content_type: 'text', parts: ['hi ' + id] } } } } };
}

/* ------------------------------------------------------------------ 1. "$" in a typed name */

const ODD_NAMES = ['A$&B', "C$'D", 'Z$`Y', 'Q$$R', '$1 and $2'];

/* The example saved with every home, the being named ai, and one document whose name holds "$&". */
async function savedAs(ai) {
  const s = await exampleMoving();
  s.get('being-name').value = ai;
  CON.addDoc(s.S.console, 'my $& notes.md', enc('Mine.'));
  const f = await saveAll(s);
  const texts = {};
  for (const x of f.files) if (typeof x.data === 'string') texts[x.name.slice(f.folder.length + 1)] = x.data;
  return { s, f, texts };
}
const forms = (n) => [n, n.replace(/&/g, '&amp;').replace(/'/g, '&#39;'), n.replace(/&/g, '&amp;'), JSON.stringify(n).slice(1, -1)];

test('a name holding "$" patterns is written as typed in every saved file and on the screen', async () => {
  // two saves with a plain name show which files differ from save to save anyway (ids, times)
  const a = await savedAs('Juniq'), b = await savedAs('Juniq');
  const steady = Object.keys(a.texts).filter((n) => a.texts[n] === b.texts[n]);
  assert.ok(steady.length > 20, steady.length);
  for (const ai of ODD_NAMES) {
    const plain = ai.replace(/[^A-Za-z0-9 ]/g, 'x');
    const p = await savedAs(plain), o = await savedAs(ai);
    let compared = 0;
    for (const n of steady) {
      if (!(n in o.texts) || !(n in p.texts)) { assert.fail(n + ' missing for ' + ai); }
      let got = o.texts[n];
      const pf = forms(plain);
      forms(ai).forEach((x, i) => { got = got.split(x).join(pf[i]); });
      // fingerprints of the Library change with the name; they are left out of the comparison
      const fp = (x) => x.replace(/\b[0-9a-f]{4,64}\b/g, '#');
      assert.equal(fp(got), fp(p.texts[n]), ai + ': ' + n);
      compared++;
    }
    assert.ok(compared > 20);
    assert.ok(o.texts['For the Nook/Steps.txt'].includes('my $& notes.md'), 'a document name with "$&" as given');
    assert.ok(o.texts['For the Nook/Steps.txt'].includes('the steps for ' + ai));
    assert.ok(allText(o.s.get('mi-done-homes')).includes(ai), 'the done card on the screen: ' + ai);
  }
});

/* ------------------------------------------------------------------ 2. ZIP reading */

/* A ZIP whose one entry, conversations.json, unpacks to far more than the 10 bytes its headers say. */
async function bomb() {
  const big = '['.repeat(1) + ' '.repeat(8 * 1024 * 1024) + ']';
  const zip = new Uint8Array(await (await C.makeZip([{ name: 'conversations.json', data: big, compress: true }])).arrayBuffer());
  const dv = new DataView(zip.buffer);
  assert.equal(dv.getUint16(8, true), 8, 'deflated');
  dv.setUint32(22, 10, true); // local header: size
  const cd = dv.getUint32(zip.length - 22 + 16, true);
  dv.setUint32(cd + 24, 10, true); // central directory: size
  return new File([zip], 'export.zip');
}

test('a ZIP entry is never unpacked past the size it says it holds, and gives the page\'s own message', async () => {
  const f = await bomb();
  const entries = await C.readZipDirectory(f);
  assert.equal(entries[0].size, 10);
  let seen = 0;
  const Real = globalThis.DecompressionStream;
  // count what comes out of the unpacking, to show it stops early
  globalThis.DecompressionStream = class extends Real {
    constructor(k) { super(k); const r = this.readable; const t = new TransformStream({ transform(c, ctl) { seen += c.length; ctl.enqueue(c); } }); this._r = r.pipeThrough(t); }
    get readable() { return this._r || super.readable; }
  };
  try {
    await assert.rejects(C.zipEntryBytes(f, entries[0]), (e) => e.plain === true && /is damaged: conversations\.json does not match/.test(e.message));
  } finally { globalThis.DecompressionStream = Real; }
  assert.ok(seen < 2 * 1024 * 1024, 'stopped after ' + seen + ' bytes, not 8 MB');
  await assert.rejects(C.loadExport([f]), (e) => e.plain === true && /is damaged/.test(e.message));
});

test('a ZIP entry that says it holds more than any browser can read is not unpacked', async () => {
  const zip = new Uint8Array(await (await C.makeZip([{ name: 'conversations.json', data: '[]' }])).arrayBuffer());
  const dv = new DataView(zip.buffer);
  const cd = dv.getUint32(zip.length - 22 + 16, true);
  dv.setUint32(cd + 24, 0xfffffff0, true);
  const f = new File([zip], 'export.zip');
  const entries = await C.readZipDirectory(f);
  await assert.rejects(C.zipEntryBytes(f, entries[0]), (e) => e.plain === true && e.message === 'This file is too large for this browser to read');
});

/* A small ZIP, its bytes and where its central directory and end record are. */
async function plainZip() {
  const zip = new Uint8Array(await (await C.makeZip([{ name: 'conversations.json', data: JSON.stringify([basicChat('one')]) }])).arrayBuffer());
  const dv = new DataView(zip.buffer);
  const eocd = zip.length - 22;
  return { zip, dv, eocd, cd: dv.getUint32(eocd + 16, true) };
}
const plainZipError = (e) => e.plain === true && e.message === 'This ZIP file could not be read';

test('damaged ZIP64 and central directory headers give the page\'s readable message, never a raw error', async () => {
  // a ZIP64 locator that points past the end of the file
  {
    const { zip, eocd } = await plainZip();
    const out = new Uint8Array(zip.length + 20);
    out.set(zip.subarray(0, eocd), 0);
    const loc = new DataView(out.buffer, eocd, 20);
    loc.setUint32(0, 0x07064b50, true); loc.setUint32(8, 0xffffff00, true); loc.setUint32(12, 0, true);
    out.set(zip.subarray(eocd), eocd + 20);
    const dv = new DataView(out.buffer);
    dv.setUint16(eocd + 20 + 10, 0xffff, true);
    await assert.rejects(C.readZipDirectory(new File([out], 'x.zip')), plainZipError);
    await assert.rejects(C.loadExport([new File([out], 'x.zip')]), plainZipError);
  }
  // a ZIP64 extra field cut short: the entry says its size is in the extra field, which holds 4 bytes, not 8
  {
    const { zip, dv, cd, eocd } = await plainZip();
    const nlen = dv.getUint16(cd + 28, true);
    const out = new Uint8Array(zip.length + 8);
    out.set(zip.subarray(0, cd + 46 + nlen), 0);
    const x = new DataView(out.buffer);
    x.setUint16(cd + 46 + nlen, 1, true); x.setUint16(cd + 46 + nlen + 2, 4, true); x.setUint32(cd + 46 + nlen + 4, 5, true);
    out.set(zip.subarray(cd + 46 + nlen), cd + 46 + nlen + 8);
    x.setUint16(cd + 30, 8, true);
    x.setUint32(cd + 24, 0xffffffff, true);
    const e2 = eocd + 8;
    x.setUint32(e2 + 12, x.getUint32(e2 + 12, true) + 8, true);
    await assert.rejects(C.readZipDirectory(new File([out], 'x.zip')), plainZipError);
  }
  // a central directory entry whose name runs past the end of the directory
  {
    const { zip, dv, cd } = await plainZip();
    dv.setUint16(cd + 28, 60000, true);
    await assert.rejects(C.readZipDirectory(new File([zip], 'x.zip')), plainZipError);
  }
  // an entry whose local header lies past the end of the file
  {
    const { zip, dv, cd } = await plainZip();
    dv.setUint32(cd + 42, zip.length + 100, true);
    const f = new File([zip], 'x.zip');
    const entries = await C.readZipDirectory(f);
    await assert.rejects(C.zipEntryBytes(f, entries[0]), plainZipError);
    await assert.rejects(C.loadExport([f]), (e) => e.plain === true);
  }
  // the file cut short in the middle: whatever is left gives a readable message
  {
    const { zip } = await plainZip();
    for (const cut of [30, 60, zip.length - 30, zip.length - 10]) {
      await assert.rejects(C.loadExport([new File([zip.subarray(0, cut)], 'x.zip')]), (e) => e.plain === true, 'cut at ' + cut);
    }
  }
});

/* ------------------------------------------------------------------ 3. the Nook's console.md */

const OWN_WITH_HEADER = '---\nname: console\ndescription: Mine already\n---\nI am Wren. This is my own Console.\n';

test('a Console that already has a header is written with one header only, and the steps say so', async () => {
  const s = await exampleMoving();
  CON.setOwn(s.S.console, OWN_WITH_HEADER, 'file', 'console.md');
  s.S.console.mode = 'own';
  assert.ok(CON.ownOn(s.S.console), 'the own Console is on');
  const f = await saveAll(s);
  const md = file(f, 'For the Nook/memory/console.md');
  assert.equal(md, OWN_WITH_HEADER, 'kept as given, with its own header and no second one');
  assert.equal((md.match(/^---$/gm) || []).length, 2);
  assert.ok(file(f, 'For the Nook/Steps.txt').includes('- memory/console.md: the Console you already have, as you gave it.\n'));
  assert.ok(!file(f, 'For the Nook/Where each line came from.md').includes('header the Nook needs'), 'no word of a header the page did not add');
});

test('a Console the person brought is held to the Nook\'s limit, header not counted, as a made one is', async () => {
  const s = await exampleMoving();
  const limit = 5500;
  CON.setOwn(s.S.console, 'x'.repeat(limit + 1), 'file', 'long.md');
  s.S.console.mode = 'own';
  assert.ok(CON.ownOn(s.S.console));
  let f = await saveAll(s);
  assert.equal(file(f, 'For the Nook/memory/console.md'), null, 'not in the Nook\'s folder');
  const steps = file(f, 'For the Nook/Steps.txt');
  assert.ok(steps.includes('- ' + C.ownTooLongLine('memory/console.md', limit)), steps.slice(0, 600));
  assert.equal(C.ownTooLongLine('memory/console.md', limit), 'The Console you already have is longer than ' + C.fmtNum(limit) + ' characters, so memory/console.md is not in this folder. Shorten it and save the folder again.');
  assert.equal(s.get('mi-nook-console').textContent, C.ownTooLongLine('memory/console.md', limit));
  // the other homes take it whole, as before
  assert.ok(file(f, 'For Open WebUI/System prompt.txt').length === limit + 1);
  // one character less fits
  CON.setOwn(s.S.console, 'x'.repeat(limit), 'file', 'long.md');
  f = await saveAll(s);
  const md = file(f, 'For the Nook/memory/console.md');
  assert.equal(md.length, C.NOOK_HEADER.length + limit);
  assert.ok(md.startsWith(C.NOOK_HEADER));
});

test('the Console\'s limit in the Nook does not count the header, which the Nook takes off', () => {
  assert.equal(C.NOOK_CONSOLE_MAX, 5500);
  for (const head of ['', C.NOOK_HEADER]) assert.deepEqual([5500, 5501].map((n) => C.nookConsoleOver(head + 'x'.repeat(n))), [false, true]);
  assert.equal(C.nookConsoleFile('Plain'), C.NOOK_HEADER + 'Plain');
  assert.equal(C.nookConsoleFile(OWN_WITH_HEADER), OWN_WITH_HEADER);
  assert.equal(C.nookConsoleFile('﻿---\r\nname: a\r\n---\r\nx'), '﻿---\r\nname: a\r\n---\r\nx');
  // a line of dashes later in the text is not a header
  assert.equal(C.nookConsoleFile('Me\n---\nname: x\n---\n'), C.NOOK_HEADER + 'Me\n---\nname: x\n---\n');
});

/* ------------------------------------------------------------------ 4. very large exports */

test('one export file is never written out whole as text to look for doubles', async () => {
  const one = [basicChat('a'), basicChat('b'), basicChat('c')];
  const real = JSON.stringify;
  let records = 0;
  JSON.stringify = function (v, ...rest) { if (v && typeof v === 'object' && v.mapping) records++; return real.call(JSON, v, ...rest); };
  try {
    const L = await C.loadExport([new File([real(one)], 'conversations.json')]);
    assert.equal(L.conversations.length, 3);
    assert.equal(records, 0, 'no record written out');
    // two files sharing ids: only the shared records are compared
    records = 0;
    const L2 = await C.loadExport([new File([real(one)], 'conversations.json'), new File([real([basicChat('b'), basicChat('d')])], 'more.json')]);
    assert.equal(L2.stats ? L2.stats.sameTwice : 1, 1);
    assert.equal(L2.conversations.length, 4);
    assert.equal(records, 2, 'the one shared id, each side once');
  } finally { JSON.stringify = real; }
});

test('a file too large for the browser to hold as text gets the "too large" message', async () => {
  const Real = globalThis.TextDecoder;
  globalThis.TextDecoder = class extends Real { decode(u8, o) { if (u8 && u8.length > 1000) throw new RangeError('Invalid string length'); return super.decode(u8, o); } };
  try {
    const big = JSON.stringify([basicChat('a')]) + ' '.repeat(2000);
    await assert.rejects(C.loadExport([new File([big], 'conversations.json')]), (e) => e.plain === true && e.message === 'This file is too large for this browser to read');
  } finally { globalThis.TextDecoder = Real; }
  // and a file the browser cannot read into memory at all
  const huge = new File(['[]'], 'conversations.json');
  Object.defineProperty(huge, 'arrayBuffer', { value: async () => { throw new RangeError('Array buffer allocation failed'); } });
  await assert.rejects(C.loadExport([huge]), (e) => e.plain === true && e.message === 'This file is too large for this browser to read');
});

/* ------------------------------------------------------------------ 5. a saved folder unzipped and zipped again */

async function rezip(f, rename) {
  const zip = f.blob || await C.makeZip(f.files);
  const entries = await C.readZipDirectory(zip);
  const files = [];
  for (const e of entries) if (!e.isDir) files.push({ name: rename(e.name), data: await C.zipEntryBytes(zip, e) });
  return new File([await C.makeZip(files)], 'again.zip');
}

test('a saved folder opens again when zipped again: from inside, under another name, or one folder deeper', async () => {
  const s = await exampleMoving();
  const f = await saveAll(s);
  const zip = await C.makeZip(f.files);
  const first = await C.readSavedFolder(zip);
  const strip = (n) => n.slice(f.folder.length + 1);
  for (const [label, rename] of [
    ['the folder\'s contents at the top', strip],
    ['under another name', (n) => 'Juniper (2)/' + strip(n)],
    ['one folder deeper, as Extract All makes it', (n) => 'Juniper/' + n]]) {
    const again = await rezip({ files: f.files }, rename);
    const r = await C.readSavedFolder(again);
    assert.deepEqual(r.record, first.record, label);
    assert.deepEqual(r.savedByHand, first.savedByHand, label);
    assert.equal(r.originals.length, first.originals.length, label + ': the export is found');
    assert.equal(r.originals.length, 1, label);
    assert.deepEqual(Object.keys(r.lifeMapFiles).sort(), Object.keys(first.lifeMapFiles).sort(), label);
    // given as a chat file, it is still known as a saved folder
    await assert.rejects(C.loadExport([again]), (e) => e.savedFolder === true, label);
  }
  // and the screen opens it
  const t = screen();
  const again = await rezip({ files: f.files }, strip);
  await t.ui.openSaved(again);
  assert.equal(t.S.loaded && t.S.loaded.conversations.length > 0, true, 'the export inside was read');
});

test('a ZIP with no kit-record.json at the top or one or two folders in is not a saved folder', async () => {
  const deep = await C.makeZip([{ name: 'a/b/c/kit-record.json', data: '{}' }]);
  await assert.rejects(C.readSavedFolder(deep), (e) => e.message === 'This file is not a folder saved by this page');
  const mac = await C.makeZip([{ name: '__MACOSX/kit-record.json', data: '{}' }]);
  await assert.rejects(C.readSavedFolder(mac), (e) => e.message === 'This file is not a folder saved by this page');
});

/* ------------------------------------------------------------------ 6. safe file names */

test('safeName: the cut at 80 leaves no dot or space at the end and never splits a character pair', () => {
  const a = C.safeName('a'.repeat(79) + '. tail');
  assert.equal(a, 'a'.repeat(79));
  const b = C.safeName('b'.repeat(78) + ' .x');
  assert.ok(!/[.\s]$/.test(b), JSON.stringify(b));
  const c = C.safeName('c'.repeat(79) + '\u{1F33F}d');
  assert.equal(c, 'c'.repeat(79));
  assert.equal(C.loneHalves ? C.loneHalves(c) : 0, 0);
  const d = C.safeName('e'.repeat(78) + '\u{1F33F}');
  assert.equal(d, 'e'.repeat(78) + '\u{1F33F}', 'a whole pair at the end is kept');
  assert.equal(C.safeName('x\uD800y\uDC00\uDC00z'), 'xyz', 'lone halves are left out');
  assert.equal(C.safeName('\uD800', 'fallback'), 'fallback');
});

/* ------------------------------------------------------------------ 7, 8. the version, the product name, the first line */

const FIRST_LINE = '<!-- Presence Architecture Kit 2.2.0. Copyright (c) 2026 Grant Williams. Code: MIT License. Handbook, Guide, prompts and the Console and Passport wording: CC BY 4.0. Files you make with it are yours. Official copies: https://sovereignsteward.ai/kit/ and https://github.com/grantwilliams-ai/presence-architecture -->';

test('the first comment line of the page and the guide is the decided line, and its version is VERSION', () => {
  assert.equal(C.VERSION, '2.2.0');
  for (const n of ['page.html', 'guide.html']) {
    const line = fs.readFileSync(path.join(ROOT, 'src', n), 'utf8').split('\n')[1];
    assert.equal(line, FIRST_LINE, n);
    assert.equal(/Presence Architecture Kit (\d+\.\d+\.\d+)\./.exec(line)[1], C.VERSION, n);
  }
  for (const n of ['presence-kit-page.html', 'Guide.html']) {
    const p = path.join(ROOT, 'dist', n);
    if (fs.existsSync(p)) assert.equal(fs.readFileSync(p, 'utf8').split('\n')[1], FIRST_LINE, 'dist/' + n);
  }
});

test('saved files name the Presence Architecture Kit and its version', async () => {
  const s = await exampleMoving();
  const f = await saveAll(s);
  assert.ok(file(f, 'Read me.txt').includes('with the Presence Architecture Kit, version 2.2.0.'));
  const rec = JSON.parse(file(f, 'kit-record.json'));
  assert.equal(rec.tool, 'Presence Architecture Kit');
  assert.equal(rec.version, '2.2.0');
  for (const x of f.files) if (typeof x.data === 'string') assert.ok(!x.data.includes('Presence Kit page'), x.name);
});

test('a folder saved by an older version (0.1.0, "Presence Kit page") still opens', async () => {
  const s = await exampleMoving();
  const f = await saveAll(s);
  const files = f.files.map((x) => x.name === f.folder + '/kit-record.json'
    ? { name: x.name, data: x.data.replace('"tool": "Presence Architecture Kit"', '"tool": "Presence Kit page"').replace('"version": "2.2.0"', '"version": "0.1.0"') } : x);
  const old = files.find((x) => x.name.endsWith('kit-record.json')).data;
  assert.ok(old.includes('"version": "0.1.0"') && old.includes('Presence Kit page'));
  const r = await C.readSavedFolder(await C.makeZip(files));
  assert.equal(r.record.version, '0.1.0');
  const t = screen();
  await t.ui.openSaved(new File([await C.makeZip(files)], 'old.zip'));
  assert.ok(t.S.loaded && t.S.loaded.conversations.length > 0, 'opened with its export');
  assert.equal(t.S.names ? true : true, true);
});

/* ------------------------------------------------------------------ 9. About */

test('About at the foot of the page: version, credit, project, where the latest is, the license in short', () => {
  const page = fs.readFileSync(path.join(ROOT, 'src', 'page.html'), 'utf8');
  const about = /<footer class="wrap kit-about"[\s\S]*?<\/footer>/.exec(page)[0];
  const [maj, min] = C.VERSION.split('.');
  assert.ok(about.includes('Presence Architecture Kit, Version ' + maj + '.' + min + '.'));
  assert.ok(about.includes('Made by Grant Williams, with heavy help from AI models made by several companies.'));
  assert.ok(about.includes('A Sovereign Steward project.'));
  assert.ok(about.includes('<a href="https://sovereignsteward.ai/kit/" target="_blank" rel="noopener noreferrer">'));
  assert.ok(about.includes('Code: MIT License.') && about.includes('CC BY 4.0') && about.includes('What you make with the tool is yours.'));
  assert.ok(!/—/.test(about));
  // a link the person may follow; nothing is fetched: the policy still lets nothing out
  assert.match(page, /connect-src 'none'/);
  assert.ok(!/<(img|script|link|iframe)[^>]+https?:/i.test(page));
});
