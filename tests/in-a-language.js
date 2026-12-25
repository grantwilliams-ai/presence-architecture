'use strict';
/* Helper of languages.test.js: the page in one language, by itself in a process, because a page has one screen language from start to end.
 *   node tests/in-a-language.js save en|made OUT.zip     a made-up chat, every home, a Console, saved
 *   node tests/in-a-language.js open en|made IN.zip OUT.zip   the same folder opened, looked at, saved again
 * A real language (es, once it is in the built page) gets a Console with no made-up answers, to be read. Prints JSON: what the screen says about it, the record and the files. "made": a made-up language, every sentence starts with a mark. */
const fs = require('fs'), path = require('path');
const [, , what, lang, one, two] = process.argv;
function madeUp() {
  const words = {}, line = (s) => { const m = /^(#+ |- |\* |\d+\. )?([\s\S]*)$/.exec(s); return (m[1] || '') + '«' + m[2]; }; // one letter longer, so the Console's sizes keep the same lines
  require('../tools/words.js').all().forEach((f) => f.found.forEach((x) => { words[x.key || x.one + ' || ' + x.many] = x.kind === 't' ? line(x.en) : { one: line(x.one), other: line(x.many) }; }));
  return { lang: 'es', dir: 'ltr', code: 'es', group: '\u00a0', groupFrom: 5, point: ',', words };
}
// a real language: its dictionary, from the built page
function real(code) { const m = new RegExp('<script[^>]*id="pack-' + code + '"[^>]*>([\\s\\S]*?)</script>').exec(fs.readFileSync(path.join(__dirname, '../dist/presence-kit-page.html'), 'utf8')); return JSON.parse(m[1]); }
const PACK = lang === 'en' || lang === 'made' ? madeUp() : real(lang), CODE = lang === 'made' ? 'es' : lang;
if (lang !== 'en') globalThis.PRESENCE_PACK = PACK;
const DAY = Date.UTC(2026, 11, 25, 17, 0, 0), RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(DAY); } static now() { return DAY; } };
const { screen, chatgptSet, asFile } = require('./shapes.js');
const CON = require('../src/console.js'), W = require('../src/words.js');
(async () => {
  const s = screen({ controls: true });
  s.window.PresenceLanguages = { code: CODE, all: lang === 'en' ? ['en', 'es'] : ['en', CODE], pack: () => PACK };
  if (what === 'save') {
    await s.ui.loadFiles([asFile(chatgptSet('new'), 'conversations.json')]); await s.S.loaded.hashing;
    s.S.loaded.conversations.slice(0, 3).forEach((c) => s.ui.setChosen(c.key, true));
    s.get('being-name').value = 'Sol'; s.get('steward-name').value = 'Ana';
    if (lang === 'en' || lang === 'made') CON.FIELDS.slice(0, 5).forEach((f, i) => CON.setField(s.S.console, f.key, 'PRACTICE answer ' + i, i % 2 ? 'reply' : 'you'));
    s.ui.setAiLanguage(CODE);
    s.ui.goStep('library'); s.ui.goStep('console'); s.ui.chooseConHome('chatapp'); await s.ui.makeConsole();
    s.S.movingIn.homes = { nook: true, openWebUI: true, chatApp: true }; s.S.homesTouched = true;
  } else {
    await s.ui.openSaved(new File([fs.readFileSync(one)], path.basename(one)));
    if (s.S.loaded) await s.S.loaded.hashing;
  }
  const said = { alert: s.get('alert').textContent, unsaved: s.ui.unsavedLine() };
  const f = await s.ui.saveMoving();
  fs.writeFileSync(what === 'save' ? one : two, Buffer.from(await f.blob.arrayBuffer()));
  const files = {}; f.files.forEach((x) => { if (typeof x.data === 'string') files[x.name.slice(f.folder.length + 1)] = x.data; });
  process.stdout.write(JSON.stringify({ said, folder: f.folder, aiLanguage: s.S.aiLanguage, paper: W.paper.lang, files }));
})().catch((e) => { console.error(e); process.exit(1); });
