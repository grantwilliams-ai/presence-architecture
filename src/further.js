/* Presence Kit page: Going further. Three documents made from the history by an AI the person chooses: a
 * Volume Index, a Life Map and a Codex. The page hands out the prompts with the names filled in, lays out the
 * batches of volumes, keeps every reply, and checks every quote of the finished document against the Library: a quote
 * passes when its words are one unbroken stretch of the message its Locator names. The page never rewrites a quote.
 * Pure functions over PresenceCore. Uses no model and sends nothing. Also: symbols suggested from the history. */
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var W = isNode ? require('./words.js') : root.PresenceWords, tr = W.tr, trn = W.trn, P = W.paper, ptr = P.tr;
  var EN = W.make({});           // the English words, whatever the page's language: for what going-further.json stores
  var C = isNode ? require('./core.js') : root.PresenceCore;
  var T = isNode ? require('./texts.js') : root.PresenceTexts;

  // everything below is built again when the AI's language changes (W.paper.use): the same object, new words
  function build() {

  /* ------------------------------------------------------------------ settings: each is a one-place change */

  var BATCH_CHARS = 90000;   // about this many characters a batch; a volume is never split
  var DOCS = [
    { id: 'index', name: 'Volume Index', file: 'Volume Index.md', rounds: 1 },
    { id: 'lifeMap', name: 'Life Map', file: 'Life Map.md', rounds: 2 },
    { id: 'codex', name: 'Codex', file: 'Codex.md', rounds: 2 }
  ];
  var DOC = {};
  DOCS.forEach(function (d) { DOC[d.id] = d; });
  var MAKERS = ['being', 'archivist'];
  var FOLDER = 'Going further/';
  var RECORD_FILE = 'Going further/going-further.json';
  var EVERY_VOLUME = ptr('That is every volume.', null, 'the prompts name these words: they must be the same there');
  var GO = ptr('Go', null, 'the prompts name this word, said to the AI to begin: it must be the same there');
  var NEARBY_MIN = 8;        // a quote not found: the longest opening of at least this many characters found in its message
  var NEARBY_MORE = 80;      // shown with this many characters of the message after it
  var SYMBOLS_MAX = 12;

  /* ------------------------------------------------------------------ the words */

  var MAKER_WORDS = { being: tr('{AI} itself', null, 'choice: who writes it'), archivist: tr('another AI, as archivist', null, 'choice: who writes it') };
  var MADE_BY = { being: tr('Made by {AI} itself.'), archivist: tr('Made by another AI, as archivist.') };
  var CHECKED_ON = tr('Quotes checked against the Library by the Presence Architecture Kit on {DATE}: {SUMMARY}');
  var NOT_CHECKED = tr('Quotes not checked by the Presence Architecture Kit.');
  var NOOK_LOCATORS = tr('The volume numbers in the Locators are those of the Library in the saved folder. In Chamber/library/ the C and M numbers and the id are the same; the volume number may differ.');
  /* The parts of the check that count. Where English says the same for one and many, other languages may not. */
  function removedLine(n) { return trn(n, '{N} not found, taken out by the page.', '{N} not found, taken out by the page.'); }
  function sQuotes(n, list) { return trn(n, '{N} quote: {LIST}.', '{N} quotes: {LIST}.', { LIST: list }); }
  function sExact(n) { return trn(n, '{N} word for word', '{N} word for word'); }
  function sSpacing(n) { return trn(n, '{N} differ only in spacing', '{N} differ only in spacing'); }
  function sNotFound(n) { return trn(n, '{N} not found', '{N} not found'); }
  function sNoLocator(n) { return trn(n, '{N} with a Locator that names no message', '{N} with a Locator that names no message'); }
  var S_NONE = tr('No quotes.');
  function sUnread(n) { return trn(n, '{N} QUOTE blocks could not be read: each needs its words, then the Locator line, then END QUOTE.', '{N} QUOTE blocks could not be read: each needs its words, then the Locator line, then END QUOTE.'); }
  function sLocators(n) { return trn(n, 'Locators in the text: {N}, every one names a message in the Library.', 'Locators in the text: {N}, every one names a message in the Library.'); }
  function sLocatorsBad(cited, missing) { return trn(missing.length, 'Locators in the text: {CITED}. {N} name no message in the Library: {LIST}.', 'Locators in the text: {CITED}. {N} name no message in the Library: {LIST}.', { CITED: W.num(cited), LIST: W.commas(missing) }); }

  /* ------------------------------------------------------------------ helpers */

  function fill(t, v) { return t.replace(/\{(AI|N|DATE|SUMMARY|LIST|DOC)\}/g, function (m, k) { return v[k] !== undefined ? v[k] : m; }); }
  function sha(s) { return C.sha256Bytes(C.utf8Bytes(s)); }
  function dayOf(date) { date = date || new Date(); var p = function (n) { return (n < 10 ? '0' : '') + n; }; return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate()); }
  function nl(s) { return String(s === null || s === undefined ? '' : s).replace(/\r\n?/g, '\n'); }

  function newDoc() { return { maker: null, at: 0, replies: [], replyBasis: [], replyMaker: [], text: '', check: null, checkBasis: null, choice: null, removed: 0, checkedOn: null, basis: null, needsReview: false, madeBy: null, now: null }; }

  /* The Library a document's replies, text and check were made from: a fingerprint of its messages
     (each Locator and the words under it), so a changed name or a rebuilt but equal Library is the same one. */
  function edition(lib) {
    if (!lib) return null;
    if (lib.__edition) return lib.__edition;
    var m = libraryMessages(lib).byLocator;
    var e = sha(Object.keys(m).sort().map(function (k) { return k + '\n' + m[k].body; }).join('\u0000'));
    Object.defineProperty(lib, '__edition', { value: e, enumerable: false, configurable: true });
    return e;
  }
  /* The one rule for what Going further sends to the homes: every reply and document keeps the Library it
     was taken in under (its basis). One made from another Library stays in the private Going further/ only: a check or
     the removal of failed quotes never changes its basis. It comes back only when the steward puts its text in again
     under this Library (a fresh reply, or the document pasted, replaced or edited), or the Library it was made from
     comes back. A reply made from another Library does not count toward this Library's batches. A reply or document
     with no Library yet takes this one. */
  function review(d, lib) {
    var e = edition(lib);
    if (!e) return;
    d.now = e;
    if (!d.basis && hasDoc(d)) d.basis = e;
    d.replies.forEach(function (r, i) { if (typeof r === 'string' && r.trim() && !d.replyBasis[i]) d.replyBasis[i] = e; });
    d.needsReview = !!(d.basis && d.basis !== e && hasDoc(d));
  }
  /* The check on the screen: only one run against the Library open now. */
  function checkOf(d) { return d.check && (!d.now || !d.checkBasis || d.checkBasis === d.now) ? d.check : null; }
  function newState() { return { skipped: false, docs: { index: newDoc(), lifeMap: newDoc(), codex: newDoc() } }; }

  /* ------------------------------------------------------------------ the prompts and the batches */

  /* words: the words it is said in; the prompts', when none are given (EN: as going-further.json stores it). */
  function volumeList(lib, words) {
    var v = lib && lib.volumes || [], ptr = (words || P).tr;
    if (!v.length) return '';
    return v.length === 1 ? v[0].fileName : ptr('{FIRST} to {LAST}', { FIRST: v[0].fileName, LAST: v[v.length - 1].fileName }, 'two file names: volume-001.md to volume-012.md');
  }

  /* The prompt, with [NAME], [STEWARD] and the volume list filled in, in one pass. */
  function promptText(docId, maker, names, lib) {
    var t = (P.pack.prompts || T.prompts)[docId][maker === 'archivist' ? 'archivist' : 'being'];
    var list = volumeList(lib);
    return t.replace(/\[NAME\]|\[STEWARD\]|\[list\]/g, function (m) {
      return m === '[NAME]' ? names.ai : m === '[STEWARD]' ? names.you : list || m;
    });
  }

  /* Whole volumes run together up to about BATCH_CHARS, never splitting one; a larger volume is a batch alone. */
  function batches(lib) {
    var out = [], cur = null;
    (lib && lib.volumes || []).forEach(function (v) {
      if (cur && cur.characters + v.characters > BATCH_CHARS) cur = null;
      if (!cur) { cur = { volumes: [], characters: 0, first: null, last: null }; out.push(cur); }
      cur.volumes.push(v.fileName);
      cur.characters += v.characters;
      if (v.first !== null && v.first !== undefined) cur.first = cur.first === null ? v.first : Math.min(cur.first, v.first);
      if (v.last !== null && v.last !== undefined) cur.last = cur.last === null ? v.last : Math.max(cur.last, v.last);
    });
    return out;
  }

  /* The saved replies that count, in batch order; null where a batch has none, or only one made from another Library. */
  function counts(doc, i) { return typeof doc.replies[i] === 'string' && !!doc.replies[i].trim() && (!doc.now || !doc.replyBasis[i] || doc.replyBasis[i] === doc.now); }
  function replies(doc, n) { var out = []; for (var i = 0; i < n; i++) out.push(counts(doc, i) ? doc.replies[i] : null); return out; }
  /* A reply kept but made from another Library: shown, not counted. */
  function otherLibrary(doc, i) { return typeof doc.replies[i] === 'string' && !!doc.replies[i].trim() && !counts(doc, i); }
  function allReplied(doc, n) { return n > 0 && replies(doc, n).every(function (r) { return r !== null; }); }
  /* "That is every volume", then every round-one reply, in order. */
  function everyVolumeText(doc, n) { return [EVERY_VOLUME].concat(replies(doc, n).filter(Boolean).map(function (r) { return r.replace(/\s+$/, ''); })).join('\n\n') + '\n'; }
  /* The Volume Index: the saved cards, joined in order. */
  function joinedCards(doc, n) { return replies(doc, n).filter(Boolean).map(function (r) { return r.replace(/^\s+|\s+$/g, ''); }).join('\n\n') + '\n'; }

  /* ------------------------------------------------------------------ the quote check
   * The same rule as check_quotes.py: each message of the Library volumes, by its Locator; a quote passes when its
   * words, trimmed, are an unbroken stretch of that message as the volume prints it; else, with runs of spaces and
   * line breaks made one space, it differs only in spacing; else it is not found. */

  var MSG_SPLIT = /^### (C\d+-M\d+ \|.*)\nLocator: (.*)\n/m;

  /* Each message is read from the place the volume stored for it, so a line in a message that looks like a
     conversation heading ("## C12 ...") cannot end the message. A volume made without those places is read as before. */
  function libraryMessages(lib) {
    if (lib && lib.__messages) return lib.__messages;
    var out = {}, where = {};
    (lib && lib.volumes || []).forEach(function (v) {
      var placed = (v.placed || []).filter(function (p) { return !p.gap; });
      placed.forEach(function (p) { where[C.locatorLine(v.number, p.convNo, p.number, p.id).replace(/^Locator: /, '')] = p; });
      if (placed.length && placed.every(function (p) { return typeof p.textAt === 'number' && typeof p.textEnd === 'number'; })) {
        placed.forEach(function (p) {
          var loc = C.locatorLine(v.number, p.convNo, p.number, p.id).replace(/^Locator: /, '');
          var head = v.text.slice(p.blockAt, p.textAt).split('\n')[0].replace(/^### /, '').trim();
          out[loc] = { heading: head, body: v.text.slice(p.textAt, p.textEnd), file: v.fileName, placed: p };
        });
        return;
      }
      var parts = v.text.split(new RegExp(MSG_SPLIT.source, 'gm'));
      for (var i = 1; i < parts.length; i += 3) {
        var body = (parts[i + 2] || '').split(/^## C\d+ /m)[0];
        var loc = parts[i + 1].trim();
        out[loc] = { heading: parts[i].trim(), body: body, file: v.fileName, placed: where[loc] || null };
      }
    });
    var r = { byLocator: out, count: Object.keys(out).length };
    if (lib) Object.defineProperty(lib, '__messages', { value: r, enumerable: false, configurable: true });
    return r;
  }

  /* A block's words never run past a line that is QUOTE or END QUOTE: each block is read only to its own
     end, and a block that cannot be read is left where it is. */
  var QUOTE_RE = /^QUOTE\s*\n((?:(?!^(?:END )?QUOTE[ \t]*$)[\s\S])*?)\n\s*(?:Locator:\s*)?(V\d+ C\d+ M\d+ id:\S+)\s*\nEND QUOTE/gm;
  var LOCATOR_RE = /V\d+ C\d+ M\d+ id:\S+/g;
  /* One reader for every Locator, in a QUOTE block or in the text: as written, or, when that names no
     message, without the punctuation that may follow it in a sentence. Japanese, Chinese and Arabic put their marks, or the next
     word, right after it: an id holds none of those letters. */
  var TRAILING = /[.,;:!?)\]}"'\u201d\u2019\u00bb]$/;
  function readLocator(raw, msgs) {
    var l = raw.replace(/^Locator:\s*/, '').trim();
    if (!msgs[l]) l = l.replace(/[^\x20-\x7e].*$/, '');
    while (!msgs[l] && TRAILING.test(l) && l.length > 1) l = l.slice(0, -1);
    return l;
  }
  /* The words a quote may match: each stretch of the speaker's own words the Library keeps, one at a time,
     never the page's own labels at a cut or around a block, and never across a cut. A volume made without the places of
     its messages is read as printed. */
  function retained(msg) {
    var sg = msg.placed && msg.placed.sg;
    return sg && Array.isArray(sg.segs) ? sg.segs.filter(function (x) { return x.t === 'quote'; }).map(function (x) { return x.text; }) : [msg.body];
  }

  function squeeze(s) { return s.replace(/\s+/g, ' ').trim(); }

  /* The longest opening of the quote (at least NEARBY_MIN characters) found in the message, and what the message says
     from there. Cheap: a binary search on the length. */
  function nearby(body, q) {
    if (q.length < NEARBY_MIN || body.indexOf(q.slice(0, NEARBY_MIN)) < 0) return null;
    var lo = NEARBY_MIN, hi = q.length;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (body.indexOf(q.slice(0, mid)) >= 0) lo = mid; else hi = mid - 1; }
    var at = body.indexOf(q.slice(0, lo));
    var end = Math.min(body.length, at + lo + NEARBY_MORE);
    var c = body.charCodeAt(end - 1); if (c >= 0xD800 && c <= 0xDBFF) end--;
    return { same: lo, says: body.slice(at, end) };
  }

  /* Checks a document. Returns {quotes: [{n, start, end, text, locator, result, nearby}], exact, spacing, notFound,
     noLocator, unreadable, locators: {cited, missing}, messages}. result: 'exact', 'spacing', 'notFound', 'noLocator'. */
  /* whose: 'being' when the document's form says every quote is the AI's own words; then a quote
     from a message the Library knows is someone else's does not pass, and counts with the quotes not found. */
  function checkText(text, lib, whose) {
    text = nl(text);
    var msgs = libraryMessages(lib).byLocator, out = { quotes: [], exact: 0, spacing: 0, notFound: 0, noLocator: 0, unreadable: 0, locators: { cited: 0, missing: [] } };
    var m, n = 0;
    QUOTE_RE.lastIndex = 0;
    while ((m = QUOTE_RE.exec(text))) {
      var q = m[1], loc = readLocator(m[2], msgs), msg = msgs[loc];
      // a block with no words is a block that could not be read
      if (!q.trim()) continue;
      var r = { n: ++n, start: m.index, end: m.index + m[0].length, text: q, locator: loc, result: 'notFound', nearby: null };
      var kept = msg ? retained(msg) : [];
      if (!msg) r.result = 'noLocator';
      else if (kept.some(function (t) { return t.indexOf(q.trim()) >= 0; })) r.result = 'exact';
      else if (kept.some(function (t) { return squeeze(t).indexOf(squeeze(q)) >= 0; })) r.result = 'spacing';
      else r.nearby = nearby(msg.body, q.trim());
      if (whose && (r.result === 'exact' || r.result === 'spacing') && msg.placed && msg.placed.who && msg.placed.who !== whose) { r.result = 'notFound'; r.speaker = msg.placed.who; }
      out[r.result]++;
      out.quotes.push(r);
    }
    var opened = (text.match(/^QUOTE\s*$/gm) || []).length;
    out.unreadable = Math.max(0, opened - out.quotes.length);
    var seen = {};
    (text.match(LOCATOR_RE) || []).forEach(function (l) { seen[readLocator(l, msgs)] = true; });
    var cited = Object.keys(seen);
    out.locators = { cited: cited.length, missing: cited.filter(function (l) { return !msgs[l]; }) };
    return out;
  }

  /* The check in one short line, for the top of the saved file. */
  function summary(ch) {
    if (!ch.quotes.length) return S_NONE;
    var bits = [sExact(ch.exact)];
    if (ch.spacing) bits.push(sSpacing(ch.spacing));
    if (ch.notFound) bits.push(sNotFound(ch.notFound));
    if (ch.noLocator) bits.push(sNoLocator(ch.noLocator));
    return sQuotes(ch.quotes.length, W.list(bits));
  }

  /* The check as saved: the summary, and, as on the screen, the blocks that could not be read and the
     Locators that name no message. */
  function savedSummary(ch) {
    return W.gather([ch.quotes.length || !ch.unreadable ? summary(ch) : null, ch.unreadable ? sUnread(ch.unreadable) : null,
      ch.locators.missing.length ? sLocatorsBad(ch.locators.cited, ch.locators.missing) : null]);
  }

  /* The check for the screen: the summary, the locators, and each quote that failed. */
  function report(ch) {
    var lines = [summary(ch)];
    if (ch.unreadable) lines.push(sUnread(ch.unreadable));
    lines.push(ch.locators.missing.length ? sLocatorsBad(ch.locators.cited, ch.locators.missing) : sLocators(ch.locators.cited));
    return lines;
  }
  function failed(ch) { return ch.quotes.filter(function (q) { return q.result === 'notFound' || q.result === 'noLocator'; }); }

  /* Removes just the QUOTE blocks that failed, and the line break after each. The rest is left as it is. */
  function removeFailed(text, ch) {
    text = nl(text);
    var bad = failed(ch).slice().sort(function (a, b) { return b.start - a.start; });
    bad.forEach(function (q) { var e = q.end; if (text.charAt(e) === '\n') e++; text = text.slice(0, q.start) + text.slice(e); });
    return { text: text, removed: bad.length };
  }

  /* ------------------------------------------------------------------ the state: the person's changes */

  function setMaker(st, id, maker) { if (DOC[id] && MAKERS.indexOf(maker) >= 0) st.docs[id].maker = maker; }
  /* A reply taken in: made from this Library, by the maker chosen as it comes in. */
  function setReply(st, id, i, text, lib) {
    var d = st.docs[id]; review(d, lib);
    while (d.replies.length < i) d.replies.push(null);
    d.replies[i] = String(text || ''); d.replyBasis[i] = edition(lib); d.replyMaker[i] = d.maker;
    review(d, lib);
  }
  /* The document put in by the steward (pasted, replaced or edited): made from this Library, by the maker chosen now. */
  function setText(st, id, text, lib) {
    var d = st.docs[id]; review(d, lib);
    text = String(text || '');
    if (d.text !== text) { d.text = text; d.check = null; d.checkBasis = null; d.pendingCheck = false; d.choice = null; d.madeBy = d.text.trim() ? d.maker : null; }
    if (edition(lib) && hasDoc(d)) d.basis = edition(lib);
    review(d, lib);
  }
  /* The Volume Index from the cards: its writer is the one who wrote the cards, as each came in. */
  function joinCards(st, id, n, lib) {
    var d = st.docs[id]; review(d, lib);
    var by = {};
    replies(d, n).forEach(function (r, i) { if (r !== null) by[d.replyMaker[i] || d.maker || 'archivist'] = true; });
    setText(st, id, joinedCards(d, n), lib);
    var ms = Object.keys(by);
    if (d.text.trim() && ms.length) d.madeBy = ms.length === 1 ? ms[0] : 'archivist';
  }
  /* Every QUOTE block of the six forms is the AI's words, except in the Codex an archivist makes, whose form
     does not say whose words a quote is. */
  function whose(id, d) { return id === 'codex' && (d.madeBy || d.maker) === 'archivist' ? null : 'being'; }
  function checkDoc(st, id, lib) { var d = st.docs[id]; return checkText(d.text, lib, whose(id, d)); }
  function runCheck(st, id, lib, date) { var d = st.docs[id]; review(d, lib); d.check = checkDoc(st, id, lib); d.checkBasis = edition(lib); d.checkedOn = dayOf(date); d.choice = null; return d.check; }
  function keepAsItIs(st, id) { st.docs[id].choice = 'kept'; }
  function removeFailedIn(st, id, lib, date) {
    var d = st.docs[id];
    review(d, lib);
    if (!checkOf(d)) runCheck(st, id, lib, date);
    var r = removeFailed(d.text, d.check);
    d.text = r.text; d.removed += r.removed;
    d.check = checkDoc(st, id, lib); d.checkBasis = edition(lib); d.checkedOn = dayOf(date); d.choice = 'removed'; review(d, lib);
    return r.removed;
  }
  function hasDoc(d) { return !!(d && d.text && d.text.trim()); }
  function present(st) { return st ? DOCS.filter(function (x) { return hasDoc(st.docs[x.id]); }) : []; }
  /* The documents that go in the homes' folders: those not waiting for the steward to look again. */
  function readyForHomes(st, lib) { recheck(st, lib); return present(st).filter(function (x) { return !st.docs[x.id].needsReview; }); }
  function hasAnything(st) {
    return !!st && (st.skipped || DOCS.some(function (x) { var d = st.docs[x.id]; return d.maker || hasDoc(d) || d.replies.some(function (r) { return r && r.trim(); }); }));
  }

  /* ------------------------------------------------------------------ the saved files */

  function headLines(d, names, ch, nook) {
    var L = [W.gather([fill(MADE_BY[d.madeBy || d.maker] || MADE_BY.archivist, { AI: names.ai }), ch ? fill(CHECKED_ON, { DATE: d.checkedOn || dayOf(), SUMMARY: savedSummary(ch) }) : NOT_CHECKED,
      d.removed ? removedLine(d.removed) : null])];
    if (nook) L.push(NOOK_LOCATORS);
    return L.join('\n');
  }
  /* The file as saved: the one line on who made it and the check, a blank line, then the document as given. */
  function fileText(st, id, names, lib, nook) {
    var d = st.docs[id];
    // a document made from another Library (in the private folder only) shows a check only when one was run against this one
    var ch = lib && (d.needsReview ? !!checkOf(d) : !!(d.check || d.pendingCheck)) ? checkDoc(st, id, lib) : null;
    return headLines(d, names, ch, nook) + '\n\n' + nl(d.text).replace(/\s+$/, '') + '\n';
  }

  /* Everything, for reopening: every prompt choice, batch reply, document and check result. */
  function recordJson(st, lib) {
    recheck(st, lib);
    var docs = {};
    DOCS.forEach(function (x) {
      var d = st.docs[x.id], dc = checkOf(d);
      docs[x.id] = { name: x.name, maker: d.maker, at: d.at, replies: d.replies.map(function (r) { return typeof r === 'string' ? r : null; }), document: d.text || '',
        replyMadeFrom: d.replies.map(function (r, i) { return d.replyBasis[i] || null; }), replyMadeBy: d.replies.map(function (r, i) { return d.replyMaker[i] || null; }),
        checkedOn: d.checkedOn, choice: d.choice, removed: d.removed, madeFrom: d.basis || null, needsReview: !!d.needsReview, madeBy: d.madeBy || null,
        check: dc ? { summary: savedSummary(dc), exact: dc.exact, spacing: dc.spacing, notFound: dc.notFound, noLocator: dc.noLocator, unreadable: dc.unreadable,
          locatorsCited: dc.locators.cited, locatorsMissing: dc.locators.missing,
          failed: failed(dc).map(function (q) { return { n: q.n, locator: q.locator, result: q.result }; }) } : null };
    });
    return JSON.stringify({ format: 'presence-kit-going-further/1', skipped: !!st.skipped, batchCharacters: BATCH_CHARS, volumes: lib ? volumeList(lib, EN) : null, docs: docs }, null, 1) + '\n';
  }

  function restore(rec, files, lib) {
    var st = newState();
    if (!rec || typeof rec !== 'object' || typeof rec.file !== 'string') return st;
    var t = (files || {})[rec.file];
    if (typeof t !== 'string' || sha(t) !== rec.sha256) { Object.defineProperty(st, 'dropped', { value: true, enumerable: false, writable: true }); return st; }
    var j;
    try { j = JSON.parse(t); } catch (e) { return st; }
    st.skipped = !!j.skipped;
    DOCS.forEach(function (x) {
      var s = j.docs && j.docs[x.id], d = st.docs[x.id];
      if (!s) return;
      d.maker = MAKERS.indexOf(s.maker) >= 0 ? s.maker : null;
      d.at = typeof s.at === 'number' && s.at >= 0 ? Math.floor(s.at) : 0;
      d.replies = Array.isArray(s.replies) ? s.replies.map(function (r) { return typeof r === 'string' ? r : null; }) : [];
      d.text = typeof s.document === 'string' ? s.document : '';
      d.checkedOn = typeof s.checkedOn === 'string' ? s.checkedOn : null;
      d.choice = s.choice === 'kept' || s.choice === 'removed' ? s.choice : null;
      d.removed = typeof s.removed === 'number' ? s.removed : 0;
      d.basis = typeof s.madeFrom === 'string' ? s.madeFrom : null;
      // a document an earlier build held back after a check stays out until the steward puts it in again
      if (s.heldBack === true) d.basis = 'held back';
      // each reply's Library and maker; a record from before keeps the document's for each
      d.replyBasis = d.replies.map(function (r, i) { var b = Array.isArray(s.replyMadeFrom) ? s.replyMadeFrom[i] : undefined; return typeof b === 'string' ? b : typeof s.madeFrom === 'string' ? s.madeFrom : null; });
      d.replyMaker = d.replies.map(function (r, i) { var m = Array.isArray(s.replyMadeBy) ? s.replyMadeBy[i] : undefined; return MAKERS.indexOf(m) >= 0 ? m : d.maker; });
      d.madeBy = MAKERS.indexOf(s.madeBy) >= 0 ? s.madeBy : null;
      d.needsReview = s.needsReview === true;
      // the check result is made again from the document and this Library
      // (no Library is made only to reopen a folder: recheck makes it when the Library is there)
      d.check = null;
      d.pendingCheck = !!(s.check && d.text);
    });
    if (lib) recheck(st, lib);
    return st;
  }
  /* A document checked before saving is checked again against this Library, once the Library is there. */
  function recheck(st, lib) {
    if (!lib) return;
    DOCS.forEach(function (x) { var d = st.docs[x.id]; review(d, lib); if (d.pendingCheck && !d.needsReview) { d.pendingCheck = false; d.check = checkDoc(st, x.id, lib); d.checkBasis = d.now; } });
  }

  /* The files for the saved folder: {files, record, readMe, readMeLater, forHomes} or null. a: {library, names}. */
  function folderAddOn(st) {
    return function (a) {
      if (!hasAnything(st)) return null;
      var names = { ai: a.names.being, you: a.names.steward }, files = [], docs = [];
      // a document made from another Library stays in this private folder only, until it is checked again
      var ready = readyForHomes(st, a.library).map(function (x) { return x.id; });
      present(st).forEach(function (x) {
        files.push({ name: FOLDER + x.file, data: fileText(st, x.id, names, a.library, false) });
        if (ready.indexOf(x.id) >= 0) docs.push({ id: x.id, name: x.name, file: x.file, data: fileText(st, x.id, names, a.library, false), nookData: fileText(st, x.id, names, a.library, true) });
      });
      var json = recordJson(st, a.library);
      files.push({ name: RECORD_FILE, data: json });
      return { files: files, recordKey: 'goingFurther', record: { file: RECORD_FILE, sha256: sha(json) },
        readMe: present(st).length ? fill(READ_ME, { LIST: W.list(present(st).map(function (d) { return d.file; })) }) : null,
        readMeLater: [READ_ME_LATER], forHomes: docs.length ? { further: docs } : null };
    };
  }
  var READ_ME = tr('Going further/ holds {LIST}: documents made from the history by an AI, each with a line at the top on who made it and how its quotes were checked.');
  var READ_ME_LATER = tr('Going further/going-further.json: every prompt choice, reply and document of Going further, for reopening this folder in the page.');

  /* ------------------------------------------------------------------ the quotes that passed, for the Console */

  /* Each quote that passed the check, found again in the export: its message and range in a kept passage. */
  function passedQuotes(st, lib) {
    var out = [], msgs = libraryMessages(lib).byLocator;
    present(st).forEach(function (x) {
      var d = st.docs[x.id];
      var ch = checkDoc(st, x.id, lib);
      ch.quotes.forEach(function (q) {
        if (q.result !== 'exact' && q.result !== 'spacing') return;
        var p = msgs[q.locator] && msgs[q.locator].placed;
        if (!p || !p.sg) return;
        var words = q.text.trim();
        for (var i = 0; i < p.sg.segs.length; i++) {
          var s = p.sg.segs[i];
          if (s.t !== 'quote') continue;
          var at = s.text.indexOf(words);
          if (at >= 0) { out.push({ doc: x.id, docName: x.name, n: q.n, key: p.key, node: p.node, part: s.part, start: s.start + at, end: s.start + at + words.length, text: words, locator: q.locator }); return; }
        }
      });
    });
    return out;
  }

  /* The Life Map's chapter lines ("Chapter 1: title (dates)"), for the Passport's periods. The Passport
     goes to every home, so it takes them only from a Life Map that goes to the homes with this Library. */
  function chapters(st, lib) {
    var d = st && st.docs.lifeMap;
    if (!hasDoc(d) || !lib || !readyForHomes(st, lib).some(function (x) { return x.id === 'lifeMap'; })) return null;
    return (nl(d.text).match(/^## (?:Chapter |Cap[ií]tulo |第\s*[0-9０-９一二三四五六七八九十]+\s*章|الفصل ).*$/gm) || []).map(function (l) { return l.replace(/^##\s*/, '').trim(); });
  }

  /* ------------------------------------------------------------------ symbols suggested from the history
   * Emoji and other symbol characters in the AI's own kept words (never the steward's): pictographs with their joins
   * and skin tones, and every other non-ASCII symbol but currency signs and modifier marks. Ordinary punctuation and
   * markdown marks are not symbols here. Runs of three or more symbols (spaces between allowed) that come back more
   * than once are listed first, as strings. */

  var SYMBOL = /\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*|[\p{So}\p{Sm}]️?/gu;
  var RUN_GAP = /^[ \t]*$/;

  function symbolsIn(text) {
    var out = [], m;
    SYMBOL.lastIndex = 0;
    while ((m = SYMBOL.exec(text))) { if (!/^[\x00-\x7F]+$/.test(m[0])) out.push({ s: m[0], at: m.index, end: m.index + m[0].length }); }
    return out;
  }

  /* lib: the Library; conversations: the loaded ones (for who said each message). Returns {runs, symbols}, each item
     {text, count, example: {key, node, title, time, excerpt}}. */
  function suggestSymbols(lib, conversations) {
    var byKey = {}, titles = {};
    (conversations || []).forEach(function (c) { byKey[c.key] = c; titles[c.key] = c.title; });
    var sym = {}, runs = {};
    function note(map, s, p, msg, text, at) {
      var e = map[s] || (map[s] = { text: s, count: 0, messages: {}, example: null });
      e.count++;
      e.messages[p.key + '\u0000' + p.node] = true;
      if (!e.example) {
        var a = Math.max(0, at - 50), b = Math.min(text.length, at + s.length + 50);
        e.example = { key: p.key, node: p.node, title: titles[p.key] || '', time: msg.time, excerpt: (a > 0 ? '...' : '') + text.slice(a, b).replace(/\s+/g, ' ').trim() + (b < text.length ? '...' : '') };
      }
    }
    (lib && lib.volumes || []).forEach(function (v) {
      v.placed.forEach(function (p) {
        if (p.gap || !p.sg) return;
        var conv = byKey[p.key], msg = conv && conv.nodes[p.node] && conv.nodes[p.node].msg;
        if (!msg || msg.kind !== 'speech' || msg.role !== 'assistant') return;
        p.sg.segs.forEach(function (s) {
          if (s.t !== 'quote') return;
          var found = symbolsIn(s.text);
          found.forEach(function (f) { note(sym, f.s, p, msg, s.text, f.at); });
          // runs: three or more symbols with only spaces between
          for (var i = 0; i < found.length;) {
            var j = i;
            while (j + 1 < found.length && RUN_GAP.test(s.text.slice(found[j].end, found[j + 1].at))) j++;
            if (j - i + 1 >= 3) note(runs, s.text.slice(found[i].at, found[j].end), p, msg, s.text, found[i].at);
            i = j + 1;
          }
        });
      });
    });
    function sorted(map) { return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return b.count - a.count || (a.text < b.text ? -1 : 1); }); }
    var r = sorted(runs).filter(function (x) { return x.count >= 2; }).slice(0, SYMBOLS_MAX);
    var s = sorted(sym).slice(0, SYMBOLS_MAX - r.length); // up to twelve in all, the runs first
    [r, s].forEach(function (l) { l.forEach(function (x) { x.messages = Object.keys(x.messages).length; }); });
    return { runs: r, symbols: s };
  }

  /* Puts a ticked symbol in the field's words, or takes it out; the rest of the words are left as they are. */
  function addSymbol(text, s) { text = String(text || ''); return text.trim() ? text.replace(/\s+$/, '') + ' ' + s : s; }
  function removeSymbol(text, s) {
    text = String(text || '');
    var at = text.lastIndexOf(s);
    if (at < 0) return text;
    var a = at, b = at + s.length;
    if (a > 0 && text.charAt(a - 1) === ' ') a--; else if (text.charAt(b) === ' ') b++;
    return text.slice(0, a) + text.slice(b);
  }

  var Further = {
    recheck: recheck, NOOK_LOCATORS: NOOK_LOCATORS, BATCH_CHARS: BATCH_CHARS, DOCS: DOCS, DOC: DOC, MAKERS: MAKERS, MAKER_WORDS: MAKER_WORDS, EVERY_VOLUME: EVERY_VOLUME, GO: GO, FOLDER: FOLDER, RECORD_FILE: RECORD_FILE,
    SYMBOLS_MAX: SYMBOLS_MAX, newState: newState, newDoc: newDoc, promptText: promptText, volumeList: volumeList, batches: batches, readLocator: readLocator, replies: replies, allReplied: allReplied,
    everyVolumeText: everyVolumeText, joinedCards: joinedCards, libraryMessages: libraryMessages, checkText: checkText, summary: summary, savedSummary: savedSummary, report: report, failed: failed,
    removeFailed: removeFailed, setMaker: setMaker, setReply: setReply, setText: setText, joinCards: joinCards, otherLibrary: otherLibrary, runCheck: runCheck, keepAsItIs: keepAsItIs, removeFailedIn: removeFailedIn,
    hasDoc: hasDoc, present: present, readyForHomes: readyForHomes, edition: edition, checkOf: checkOf, hasAnything: hasAnything, headLines: headLines, fileText: fileText, recordJson: recordJson, restore: restore, folderAddOn: folderAddOn,
    passedQuotes: passedQuotes, chapters: chapters, suggestSymbols: suggestSymbols, symbolsIn: symbolsIn, addSymbol: addSymbol, removeSymbol: removeSymbol, fill: fill
  };
  return Further;
  }

  var api = W.paper.built(build);
  if (isNode) module.exports = api;
  else root.PresenceFurther = api;
})(typeof window !== 'undefined' ? window : this);
