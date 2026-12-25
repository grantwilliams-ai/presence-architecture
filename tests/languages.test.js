'use strict';
/* The page's languages: the dictionary, the AI's own language, and what must stay the same in every language. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..');

/* A made-up language: every sentence between marks, its {NAMES} and prompts kept. */
function madeUp() {
  const words = {};
  JSON.parse(execFileSync('node', [path.join(ROOT, 'tools/words.js'), '--json'], { encoding: 'utf8' })).forEach((x) => {
    words[x.key] = x.kind === 't' ? '«' + x.en + '»' : { one: '«1:' + x.one + '»', other: '«n:' + x.many + '»' };
  });
  return { lang: 'es', dir: 'ltr', code: 'es', group: '\u00a0', groupFrom: 5, point: ',', words };
}

test('the AI\'s language changes at once, for what the AI reads only, and back again', () => {
  const W = require('../src/words.js'), WALK = require('../src/walk.js'), CON = require('../src/console.js'), F = require('../src/further.js');
  const lib = { volumes: [{ number: 1, fileName: 'volume-001.md' }] };
  const say = () => [WALK.FIRST_EVENING[0], JSON.stringify(CON.TEMPLATE), F.promptText('lifeMap', 'archivist', { ai: 'Sol', you: 'Ana' }, lib)];
  const before = say(), title = WALK.TITLE, pack = madeUp();
  pack.prompts = JSON.parse(JSON.stringify(require('../src/texts.js').prompts).replace(/from volumes \[list\]/g, 'de los volúmenes [list]'));
  W.paper.use(pack);
  try {
    const now = say();
    assert.match(now[0], /^«Welcome home/); assert.match(now[1], /«/); assert.match(now[2], /de los volúmenes volume-001\.md/);
    assert.equal(WALK.TITLE, title, 'the person\'s own words stay in the page\'s language');
  } finally { W.paper.use({}); }
  assert.deepEqual(say(), before, 'English again, to the letter');
});

test('a Locator is read whatever mark or word follows it', () => {
  const F = require('../src/further.js');
  assert.equal(typeof F.readLocator, 'function');
  const at = 'V001 C0001 M0001 id:abc-1', msgs = { [at]: true };
  ['', '.', ',', '。', '、', '」', 'から', '،', '؛', '）', '."', '。」'].forEach((s) => assert.equal(F.readLocator(at + s, msgs), at, s));
  assert.notEqual(F.readLocator(at + '2', msgs), at, 'another id stays another id');
});

/* One folder, saved and opened in two languages (each in its own process: tests/in-a-language.js). */
const os = require('node:os'), fs = require('node:fs');
const { execFile } = require('node:child_process');
const page = (...a) => new Promise((ok, no) => execFile('node', [path.join(__dirname, 'in-a-language.js'), ...a], { maxBuffer: 1 << 28 }, (e, out, err) => (e ? no(new Error(err || e)) : ok(JSON.parse(out)))));

test('a folder saved in one language opens in another: the volumes are the same to the letter, nothing is lost, and the AI keeps its language', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-languages-')), at = (n) => path.join(dir, n);
  try {
    const [en, made] = await Promise.all([page('save', 'en', at('en.zip')), page('save', 'made', at('made.zip'))]);
    assert.deepEqual(Object.keys(made.files), Object.keys(en.files), 'the same files, by the same names');
    const same = Object.keys(en.files).filter((n) => /Library\/|library\/|Tail\.md$|conversations-for-open-webui/.test(n));
    assert.ok(same.length >= 6);
    same.forEach((n) => assert.equal(made.files[n], en.files[n], n + ': the same in every language'));
    assert.match(made.files['Console/Console.md'], /«/); assert.doesNotMatch(en.files['Console/Console.md'], /«/);
    assert.match(made.files['Library.html'], /<html lang="es"/); assert.match(made.files['Library.html'], /«/);
    const record = (x) => JSON.parse(x.files['kit-record.json']);
    assert.equal(record(en).aiLanguage, undefined, 'an English record is as it always was'); assert.equal(record(made).aiLanguage, 'es');
    const [enInMade, madeInEn] = await Promise.all([page('open', 'made', at('en.zip'), at('a.zip')), page('open', 'en', at('made.zip'), at('b.zip'))]);
    [[enInMade, en, 'en'], [madeInEn, made, 'es']].forEach(([now, was, ai]) => {
      assert.deepEqual(now.said, { alert: '', unsaved: '' }, 'opened, with nothing unsaved');
      assert.equal(now.aiLanguage, ai); assert.equal(now.paper, ai);
      assert.deepEqual(Object.keys(now.files).sort(), Object.keys(was.files).sort());
      same.concat('Console/Console.md').forEach((n) => assert.equal(now.files[n], was.files[n], n));
      const a = record(now), b = record(was); assert.deepEqual(a, b, 'the record comes back whole');
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
