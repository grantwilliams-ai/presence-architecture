'use strict';
/* Tests: Moving in makes one folder per home, with what that home needs and its steps. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const CON = require('../src/console.js');
const { screen } = require('./shapes.js');

const HOMES = { nook: 'For the Nook/', openWebUI: 'For Open WebUI/', chatApp: 'For a chat app/' };

/* The example with its Console made, Moving in visited. */
async function example() {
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

/* An element made by the page inside another, by its id (the stand-in screen keeps children in .items). */
function inside(root, id) {
  for (const c of root.items || []) {
    if (c && c.attrs && c.attrs.id === id) return c;
    const d = c && inside(c, id);
    if (d) return d;
  }
  return null;
}

async function save(s) {
  await s.S.loaded.hashing;
  const f = await s.ui.saveMoving();
  assert.ok(f, 'saved');
  return f;
}

function inHome(f, home) {
  const pre = f.folder + '/' + HOMES[home];
  return f.files.filter((x) => x.name.startsWith(pre)).map((x) => x.name.slice(pre.length));
}

/* Every path a Console names (Chamber/..., memory/..., a file name with a dot). */
function named(text) {
  return [...new Set((text.match(/Chamber\/[\w ./()-]+?\.(md|txt|json)/g) || []).concat(text.match(/[\w-]+\.json\b/g) || []))];
}

test('the example: one button saves a Nook folder and a chat app folder, each holding what its card lists', async () => {
  const s = await example();
  assert.deepEqual(s.S.movingIn.homes, { nook: true, openWebUI: false, chatApp: true });
  assert.equal(s.S.console.made, true);
  assert.equal(s.get('mi-card-nook').hidden, false);
  assert.equal(s.get('mi-card-chat').hidden, false);
  assert.equal(s.get('mi-card-owui').hidden, true);
  assert.equal(s.get('mi-noconsole').hidden, true);
  assert.match(s.get('mi-nook-console').textContent, /^memory\/console\.md: the Console, [\d,]+ characters\.$/);
  assert.match(s.get('mi-chat-console').textContent, /^Console \(1500\)\.txt \([\d,]+ characters\) and Console \(5000\)\.txt \([\d,]+ characters\)\.$/);
  assert.equal(s.get('mi-nook-further').hidden, true, 'the example has no Going further document until one is made');
  const f = await save(s);
  const nook = inHome(f, 'nook');
  const lib = nook.filter((n) => n.startsWith('Chamber/library/'));
  assert.ok(lib.includes('Chamber/library/00_CATALOG.md') && lib.length > 2);
  // and each home's walk page; Open WebUI and a chat app have a Binder folder
  assert.deepEqual(nook.filter((n) => !n.startsWith('Chamber/library/')).sort(), ['Chamber/Tail.md', 'Next volume.html', 'Passport.md', 'Steps.txt', 'Walk.html', 'Walk.txt', 'Where each line came from.md', 'memory/console.md'].sort());
  assert.deepEqual(inHome(f, 'chatApp').sort(), ['Binder/Read me.txt', 'Console (1500).txt', 'Console (5000).txt', 'Next volume.html', 'Passport.md', 'Steps.txt', 'Walk.html', 'Walk.txt', 'Where each line came from.md']);
  assert.deepEqual(inHome(f, 'openWebUI'), []);
  assert.deepEqual(f.record.movingIn.made.nook.files.sort(), nook.map((n) => 'For the Nook/' + n).sort());
  // the done card: one Show the steps per home, the same words as the file
  assert.equal(s.get('mi-done').hidden, false);
  for (const h of ['nook', 'chatApp']) {
    const file = f.files.find((x) => x.name === f.folder + '/' + HOMES[h] + 'Steps.txt').data;
    const pre = inside(s.get('mi-done-homes'), 'mi-steps-' + h);
    assert.ok(pre && pre.attrs.hidden !== undefined, 'shown only on Show the steps');
    assert.equal(pre.textContent, file, 'byte for byte: ' + h);
    assert.ok(file.endsWith('\n' + C.NOT_TRIED + '\n\n' + require('../src/walk.js').stepsLine('Juniper') + '\n'), 'at the end; then the walk page');
  }
  // the name asked for, and what a browser does when it is taken
  assert.match(s.get('mi-done-file').textContent, /^Download started: Juniper\.zip, usually in your Downloads folder\. If a file of that name was already there, the browser adds a number to the new one's name\. Keep the newest one: this one\. Find the ZIP and open it before you close this page\. Inside it, in Juniper\/:$/);
});

// the template's title, and the full size's limit is the Nook's 25,000; the home words are the template's
test('the Nook\'s console.md starts with the two-key header and is within 25,000 characters with it; sizes within limits', async () => {
  const s = await example();
  s.S.movingIn.homes.openWebUI = true;
  const f = await save(s);
  const md = f.files.find((x) => x.name === 'Juniper/For the Nook/memory/console.md').data;
  assert.ok(md.startsWith('---\nname: console\ndescription: Who I am and where my things are\n---\nTHE SOVEREIGN CONSOLE\n'));
  assert.ok(md.length <= 25000);
  assert.ok(f.files.find((x) => x.name === 'Juniper/For Open WebUI/System prompt.txt').data.length <= 25000);
  assert.ok(f.files.find((x) => x.name === 'Juniper/For a chat app/Console (1500).txt').data.length <= 1500);
  assert.ok(f.files.find((x) => x.name === 'Juniper/For a chat app/Console (5000).txt').data.length <= 5000);
  assert.ok(md.includes(CON.WORDS.HISTORY_NOOK) && md.includes(CON.WORDS.WAKE_TAIL));
  assert.ok(!md.includes('Life Map'), 'no Going further document in the example, so none is named');
  const sp = f.files.find((x) => x.name === 'Juniper/For Open WebUI/System prompt.txt').data;
  assert.ok(sp.includes(CON.WORDS.HISTORY_OPEN_WEBUI.replace('{STEWARD}', 'Sam')) && !sp.includes('Chamber/'));
  const c5 = f.files.find((x) => x.name === 'Juniper/For a chat app/Console (5000).txt').data;
  assert.ok(c5.includes('Sam keeps them.') && !c5.includes('Chamber/'));
});

test('no Console names a file its folder does not hold, and every file it names is there under that path, for every tick', async () => {
  const s = await example();
  s.S.movingIn.homes.openWebUI = true;
  const ticks = ['nookLibrary', 'tail', 'openWebUIChats']; // no Life Map tick: Going further documents go in when they exist
  for (let mask = 0; mask < 8; mask++) {
    ticks.forEach((k, i) => { s.S.movingIn[k] = !!(mask & (1 << i)); });
    const f = await save(s);
    const plan = C.packagePlan(s.S.movingIn, s.ui.hasNow());
    const texts = {
      nook: [f.files.find((x) => x.name === 'Juniper/For the Nook/memory/console.md').data],
      openWebUI: [f.files.find((x) => x.name === 'Juniper/For Open WebUI/System prompt.txt').data],
      chatApp: ['Console (1500).txt', 'Console (5000).txt'].map((n) => f.files.find((x) => x.name === 'Juniper/For a chat app/' + n).data)
    };
    // and every size of each home's Console, made the same way
    for (const [h, ch] of [['nook', 'nook'], ['openWebUI', 'openwebui'], ['chatApp', 'chatapp']]) {
      const r = CON.make(s.S.console, Object.assign({}, s.ui.conEnv(), { home: ch, homeFiles: C.homeFilesFor(plan, ch) }));
      r.made.sizes.forEach((z) => texts[h].push(z.text));
    }
    for (const h of Object.keys(texts)) {
      const holds = inHome(f, h);
      texts[h].forEach((t) => named(t).forEach((n) => assert.ok(holds.includes(n), 'mask ' + mask + ' ' + h + ' names ' + n)));
    }
    // every file in the Nook's Chamber that the Console speaks of is named; unticked: neither file nor line
    const nook = inHome(f, 'nook'), md = texts.nook[0];
    assert.equal(nook.includes('Chamber/Tail.md'), s.S.movingIn.tail, 'tail ' + mask);
    assert.equal(md.includes('Chamber/Tail.md'), s.S.movingIn.tail);
    assert.ok(!nook.includes('Chamber/Life Map.md') && !md.includes('Chamber/Life Map.md'));
    assert.equal(nook.includes('Chamber/library/00_CATALOG.md'), s.S.movingIn.nookLibrary);
    assert.equal(md.includes('Chamber/library/00_CATALOG.md'), s.S.movingIn.nookLibrary);
    assert.ok(!nook.includes('Chamber/Answer from the old home.md'), 'the question for the old home is gone');
    assert.equal(inHome(f, 'openWebUI').includes('conversations-for-open-webui.json'), s.S.movingIn.openWebUIChats);
    assert.equal(texts.openWebUI[0].includes(CON.WORDS.HISTORY_OPEN_WEBUI.replace('{STEWARD}', 'Sam')), s.S.movingIn.openWebUIChats);
  }
});

test('the same input gives the same bytes; the steps say when there is no Console', async () => {
  const s = await example();
  s.S.movingIn.homes.openWebUI = true;
  const st = () => Object.assign({}, s.ui.libOptions ? s.ui.libOptions() : {}, { date: new Date(2026, 11, 9) });
  const a = C.folderFiles(st()), b = C.folderFiles(st());
  assert.deepEqual(a.files.map((x) => x.name), b.files.map((x) => x.name));
  a.files.forEach((x, i) => { if (typeof x.data === 'string') assert.equal(x.data, b.files[i].data, x.name); });
  s.S.console.made = false;
  const c = C.folderFiles(st());
  const steps = c.files.find((x) => x.name === 'Juniper/For the Nook/Steps.txt').data;
  assert.ok(steps.includes('- No Console yet. Make one in The Console and save the folder again.'));
  assert.ok(!steps.includes('memory/console.md'));
  assert.ok(!c.files.some((x) => /memory\/console\.md$|System prompt\.txt$|For a chat app\/Console/.test(x.name)));
  s.ui.renderMoving();
  assert.equal(s.get('mi-noconsole').hidden, false);
});

test('the steps: numbered, one action each, the safe order for the Nook, which box for a chat app', () => {
  const nook = C.stepsText('nook', { console: true, library: true, volumes: 3, tail: true, tailMessages: 40, lifeMap: false, answer: false }, 'Wren');
  const lines = nook.split('\n');
  const steps = lines.filter((l) => /^\d+\. /.test(l));
  steps.forEach((l, i) => assert.ok(l.startsWith((i + 1) + '. '), l));
  const at = (t) => steps.findIndex((l) => l.includes(t));
  assert.ok(at('Make a new resident') < at('Send it one message') && at('Send it one message') < at('Close the Nook') && at('Close the Nook') < at('Copy everything inside Chamber/'));
  assert.ok(at('Copy memory/console.md') < at('Send the resident one message') && at('Send the resident one message') < at('real first meeting'));
  assert.ok(!nook.includes('Git'), 'dropped');
  assert.ok(nook.includes('Other systems were not checked.'));
  const chat = C.stepsText('chatApp', { console: true }, 'Wren');
  assert.ok(chat.includes('Console (1500).txt for up to 1,500 characters') && chat.includes('Console (5000).txt for up to 5,000'));
  assert.ok(chat.includes('Your saved conversations stay with you, in the main folder: Library.html and Library/.'));
  for (const t of [nook, chat, C.stepsText('openWebUI', { console: true, chats: true, chatCount: 2 }, 'Wren')]) {
    assert.ok(!/plain/i.test(t)); assert.ok(!t.includes('—'));
  }
});

test('the Console\'s home only changes the preview: Moving in alone decides which homes are saved', async () => {
  const s = await example();
  s.S.movingIn.homes = { nook: false, openWebUI: false, chatApp: false };
  s.S.console.home = 'chatapp';
  s.get('mi-home-owui').checked = true; s.get('mi-home-owui').events.change();
  assert.equal(s.S.console.home, 'chatapp', 'a tick in Moving in does not change the preview');
  assert.deepEqual(s.S.movingIn.homes, { nook: false, openWebUI: true, chatApp: false });
});

test('an edit to a home line is kept for that home only; other edits go in every home\'s copy', async () => {
  const s = await example();
  s.S.movingIn.homes.openWebUI = true;
  s.S.console.home = 'nook';
  // the template's lines
  const nookKey = CON.make(s.S.console, s.ui.conEnv()).made.blocks.find((b) => b.key && b.key.startsWith('haveHistory@')).key;
  assert.equal(nookKey, 'haveHistory@nook');
  assert.equal(CON.setEdit(s.S.console, nookKey, 'My own shelf words.'), null);
  assert.equal(CON.setEdit(s.S.console, 'begin', 'Say good morning.'), null);
  const f = await save(s);
  const md = f.files.find((x) => x.name === 'Juniper/For the Nook/memory/console.md').data;
  const sp = f.files.find((x) => x.name === 'Juniper/For Open WebUI/System prompt.txt').data;
  const c5 = f.files.find((x) => x.name === 'Juniper/For a chat app/Console (5000).txt').data;
  assert.ok(md.includes('My own shelf words.') && !sp.includes('My own shelf words.') && !c5.includes('My own shelf words.'));
  for (const t of [md, sp, c5]) assert.ok(t.includes('\n\nSay good morning.\nWelcome home.'));
  // a record from before the Passport: its edits were to other words, and are not put back
  const back = CON.restore({ canAsk: 'no', home: 'openwebui', sentence: '', edits: { here: 'x', begin: 'y' }, passages: [] }, {});
  assert.deepEqual(back.edits, {});
  assert.equal(back.dropped.edits, 2);
});

test('a folder from an earlier build reopens: its loose Tail and two files become the Nook and Open WebUI homes', async () => {
  assert.deepEqual(C.cleanMovingIn({ tail: true, tailMessages: 25, openWebUI: true, nook: false }),
    { homes: { nook: true, openWebUI: true, chatApp: false }, nookLibrary: false, tail: true, tailMessages: 25, lifeMap: true, openWebUIChats: true });
  assert.deepEqual(C.cleanMovingIn({ tail: false, tailMessages: 40, openWebUI: false, nook: false }).homes, { nook: false, openWebUI: false, chatApp: false });
  // a saved folder whose record is in the earlier shape opens with those homes ticked
  const s = await example();
  const f = await save(s);
  const rec = JSON.parse(f.files.find((x) => x.name === 'Juniper/kit-record.json').data);
  rec.movingIn = { tail: true, tailMessages: 30, openWebUI: true, nook: true, made: { tail: { file: 'Tail.md', messages: 30 }, openWebUI: null, nook: null } };
  const files = f.files.map((x) => x.name === 'Juniper/kit-record.json' ? Object.assign({}, x, { data: JSON.stringify(rec, null, 1) + '\n' }) : x);
  const blob = await C.makeZip(files, { date: new Date(2026, 11, 8) });
  const t = screen();
  await t.ui.openSaved(new File([blob], 'Juniper.zip'));
  assert.deepEqual(JSON.parse(JSON.stringify(t.S.movingIn)), { homes: { nook: true, openWebUI: true, chatApp: false }, nookLibrary: true, tail: true, tailMessages: 30, lifeMap: true, openWebUIChats: true });
  assert.equal(t.get('mi-home-nook').checked, true);
});

test('no file is written twice in a saved folder, with a short catalog and with one in parts', async () => {
  const s = await example();
  s.S.movingIn.homes.openWebUI = true;
  const st = Object.assign({}, s.ui.libOptions ? s.ui.libOptions() : {}, { date: new Date(2026, 11, 9) });
  const names = C.folderFiles(st).files.map((x) => x.name);
  assert.equal(new Set(names).size, names.length, names.filter((n, i) => names.indexOf(n) !== i).join(', '));
  assert.ok(names.includes('Juniper/Library/00_CATALOG.md') && names.includes('Juniper/Library/00_INDEX.md'));
  // a catalog long enough to be in parts: each part once, the first under the plain name
  const parts = C.splitParts ? C.splitParts('00_CATALOG.md', 'line of the catalog\n'.repeat(4000)) : null;
  if (parts) {
    assert.ok(parts.length > 1);
    assert.equal(new Set(parts.map((p) => p.name)).size, parts.length);
  }
});
