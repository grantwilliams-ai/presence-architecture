/* Presence Kit page: the page's words in the language the page was made in.
 *
 * The English words stand in the source, inside tr('...') and trn(...). A page made for another language carries a pack
 * (build.py puts it in, from languages/<code>.json); a sentence the pack does not have shows in English. With no pack,
 * which is the English page, every word is exactly what the source says.
 *
 *   tr('Saved in {FILE}.', { FILE: name })                a sentence; {CAPITALS} are filled in, in one pass
 *   tr('Read', null, 'button')                            the same English word with another meaning gets a note
 *   trn(count, '{N} chat', '{N} chats', { ... })          a sentence that counts; {N} is the number, written out
 *   list(['a', 'b', 'c'])                                 a, b and c
 *   gather([a, b, null])   commas([a, b])                  whole sentences one after another; things in a row
 *   num(12286)   dec(1.5, 1)   monthYear(2026, 12)        12,286   1.5   December 2026
 *
 * tr and trn are for what the person reads. What the AI reads (the Console, the Passport, prompts and questions to copy into a
 * chat) is given to ptr and ptrn, the same functions of W.paper: the person may read Spanish while the AI is welcomed in English.
 *
 * The first words given to tr and the two given to trn are always plain literals: tools/words.js finds them by reading the
 * source. Never join a sentence from pieces: other languages put them in another order. Marks the page reads back (QUOTE,
 * END QUOTE, Locator:), file and folder names, and what kit-record.json stores are the same in every language: they
 * are never given to tr. */
(function (root) {
  'use strict';
  var own = Object.prototype.hasOwnProperty;

  function make(first) {
  var PACK, WORDS, LANG, rules, months, me, builds = [];

  function fill(text, vals) {
    return vals ? text.replace(/\{([A-Z][A-Z0-9_ ]*)\}/g, function (m, k) { return own.call(vals, k) && vals[k] !== undefined && vals[k] !== null ? String(vals[k]) : m; }) : text;
  }
  function tr(en, vals, note) {
    var k = note ? en + ' ## ' + note : en, to = own.call(WORDS, k) ? WORDS[k] : own.call(WORDS, en) ? WORDS[en] : en;
    return fill(typeof to === 'string' ? to : en, vals); }

  /* Which of a language's counting forms a number takes: one, two, few, many, other (Unicode's rules, in the browser). */
  function form(count) {
    if (!rules) { try { rules = new Intl.PluralRules(LANG); } catch (e) { rules = { select: function (c) { return c === 1 ? 'one' : 'other'; } }; } }
    return rules.select(count);
  }
  function trn(count, one, many, vals) {
    var k = one + ' || ' + many, to = own.call(WORDS, k) ? WORDS[k] : null, v = Object.assign({ N: num(count) }, vals || {});
    return fill(to && typeof to === 'object' ? to[form(count)] || to.other : count === 1 ? one : many, v);
  }

  /* group: what stands between thousands; from: the shortest number that gets it (Spanish writes 2024, then 12 286). */
  function num(x) {
    var s = String(x), g = PACK.group === undefined ? ',' : PACK.group;
    return s.replace(/\D/g, '').length < (PACK.groupFrom || 4) ? s : s.replace(/\B(?=(\d{3})+(?!\d))/g, g);
  }
  function dec(x, digits) { var s = Number(x).toFixed(digits); return PACK.point ? s.replace('.', PACK.point) : s; }
  function list(items) {
    if (items.length < 2) return items[0] || '';
    var head = items[0];
    for (var i = 1; i < items.length - 1; i++) head = tr('{A}, {B}', { A: head, B: items[i] });
    return tr('{A} and {B}', { A: head, B: items[items.length - 1] });
  }
  function gather(sentences) { return sentences.filter(Boolean).join(PACK.gap === undefined ? ' ' : PACK.gap); }
  function commas(items) { return items.join(PACK.comma || ', '); }
  function monthYear(y, m) {
    if (!months) months = new Intl.DateTimeFormat(LANG + '-u-ca-gregory-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return months.format(new Date(Date.UTC(+y, +m - 1, 15)));
  }

  /* Puts another dictionary in; every function above answers from it at once. Words worked out while the page loaded (the Console's
     template, for one) would stay as they were, so a file that holds such words builds itself through built(), and is built again here. */
  function use(pack) {
    PACK = pack || {}; WORDS = PACK.words || {}; LANG = PACK.lang || 'en'; rules = null; months = null;
    me.lang = LANG; me.dir = PACK.dir || 'ltr'; me.other = LANG !== 'en'; me.code = PACK.code || 'en'; me.pack = PACK;
    builds.forEach(function (b) { Object.assign(b.api, b.build()); });
    return me;
  }
  me = { tr: tr, trn: trn, num: num, dec: dec, list: list, gather: gather, commas: commas, monthYear: monthYear, fill: fill, use: use,
    built: function (build) { var b = { build: build, api: build() }; builds.push(b); return b.api; } };
  return use(first);
  }

  /* W: the words of the screen and of what the person reads. W.paper: the words of what the AI reads (the Console, the Passport,
     the prompts), which may be in another language: W.paper.use(pack) changes it. PRESENCE_PACK is put there before this script. */
  var api = make(root.PRESENCE_PACK || {});
  api.paper = make(root.PRESENCE_PAPER_PACK || root.PRESENCE_PACK || {});
  api.make = make;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PresenceWords = api;
})(typeof window !== 'undefined' ? window : globalThis);
