#!/usr/bin/env node
'use strict';
/* Every sentence the page can show in another language, read from the source.
 *
 *   node tools/words.js              how many there are, by file; stops on a tr( or trn( whose words are not plain literals
 *   node tools/words.js --json       [{file, kind: "t" | "n", en | one, many}], in the order they stand
 *   node tools/words.js --left       literals that look like words and are not inside tr( or trn( (to look through by eye)
 */
const fs = require('fs'), path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const FILES = ['words.js', 'core.js', 'walk.js', 'lifemap.js', 'handbook.js', 'further.js', 'console.js', 'example.js', 'ui.js'];

/* The source as pieces: comments, strings, regular expressions and the code between. Enough for this repository's plain style. */
function tokens(src) {
  const out = []; let i = 0, last = '';
  while (i < src.length) {
    const c = src[i], two = src.slice(i, i + 2);
    if (/\s/.test(c)) { i++; continue; }
    if (two === '//') { let e = src.indexOf('\n', i); if (e < 0) e = src.length; i = e; continue; }
    if (two === '/*') { const e = src.indexOf('*/', i); i = e + 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      let e = i + 1; while (src[e] !== c) { if (src[e] === '\\') e++; e++; }
      out.push({ s: 1, at: i, end: e + 1, raw: src.slice(i, e + 1) }); i = e + 1; last = 'x'; continue;
    }
    if (c === '/' && (last === '' || /[(,=:[!&|?{};+\-*%~^<>]/.test(last) || last === 'return' || last === 'typeof')) {
      let e = i + 1, cls = false; while (src[e] !== '/' || cls) { if (src[e] === '\\') e++; else if (src[e] === '[') cls = true; else if (src[e] === ']') cls = false; e++; }
      e++; while (/[a-z]/.test(src[e])) e++;
      out.push({ r: 1, at: i, end: e, raw: src.slice(i, e) }); i = e; last = 'x'; continue;
    }
    const w = /^[A-Za-z0-9_$]+/.exec(src.slice(i, i + 80));
    const raw = w ? w[0] : c; out.push({ at: i, end: i + raw.length, raw }); i += raw.length; last = raw;
  }
  return out;
}
const value = (k) => (k && k.s ? Function('return ' + k.raw)() : null);
const line = (src, at) => src.slice(0, at).split('\n').length;

function read(file) {
  const src = fs.readFileSync(path.join(SRC, file), 'utf8'), T = tokens(src), found = [], bad = [], used = new Set();
  T.forEach((k, i) => {
    if ((!/^p?trn?$/.test(k.raw)) || !T[i + 1] || T[i + 1].raw !== '(' || k.s) return;
    const before = T[i - 1] && T[i - 1].raw;
    if (before === 'function' || (before === '.' && !/^(W|P|paper)$/.test(T[i - 2].raw))) return;
    const at = `${file}:${line(src, k.at)}`;
    const paper = k.raw[0] === 'p' ? { paper: true } : {};
    if (!k.raw.endsWith('n')) {
      const a = T[i + 2];
      if (!a.s || !T[i + 3] || !/^[,)]$/.test(T[i + 3].raw)) { bad.push(`${at} tr( needs one plain literal first`); return; }
      let d = 0, j = i + 3, c = 0, note = null; for (; j < T.length; j++) { const r = T[j].s || T[j].r ? '' : T[j].raw; if (/^[([{]$/.test(r)) d++; if (/^[)\]}]$/.test(r)) d--; if (d < 0) break; if (d === 0 && r === ',' && ++c === 2 && T[j + 1].s) { note = value(T[j + 1]); used.add(T[j + 1].at); } }
      used.add(a.at); found.push(Object.assign({ file, kind: 't', key: note ? value(a) + ' ## ' + note : value(a), en: value(a) }, note ? { note } : {}, paper));
    } else {
      let d = 0, j = i + 2; for (; j < T.length; j++) { const r = T[j].s || T[j].r ? '' : T[j].raw; if (/^[([{]$/.test(r)) d++; if (/^[)\]}]$/.test(r)) d--; if (d < 0 || (d === 0 && r === ',')) break; }
      const a = T[j + 1], b = T[j + 3];
      if (!a || !a.s || T[j + 2].raw !== ',' || !b || !b.s || !/^[,)]$/.test(T[j + 4].raw)) { bad.push(`${at} trn( needs a count and two plain literals`); return; }
      used.add(a.at); used.add(b.at); found.push(Object.assign({ file, kind: 'n', key: value(a) + ' || ' + value(b), one: value(a), many: value(b) }, paper));
    }
  });
  const left = T.filter((k) => k.s && !used.has(k.at)).map((k) => ({ at: `${file}:${line(src, k.at)}`, text: value(k) }))
    .filter((x) => /[A-Za-z]{2,}/.test(x.text) && (/[A-Za-z] [A-Za-z]/.test(x.text) || /^[A-Z][a-z]+[.:?!]?$/.test(x.text) || /^ [a-z]+|[a-z]+ $/.test(x.text)));
  return { found, bad, left };
}

function all() { return FILES.filter((f) => fs.existsSync(path.join(SRC, f))).map((f) => Object.assign({ file: f }, read(f))); }
module.exports = { all, tokens, FILES };
if (require.main === module) {
  const files = all(), how = process.argv[2];
  if (how === '--json') console.log(JSON.stringify(files.flatMap((f) => f.found), null, 1));
  else if (how === '--left') files.forEach((f) => f.left.filter(() => !process.argv[3] || process.argv[3] === f.file).forEach((x) => console.log(x.at + '  ' + JSON.stringify(x.text))));
  else files.forEach((f) => console.log(f.file.padEnd(14), String(f.found.length).padStart(5), 'sentences', String(f.left.length).padStart(5), 'other literals to look at'));
  const bad = files.flatMap((f) => f.bad);
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
}
