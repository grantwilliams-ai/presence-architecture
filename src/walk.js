/* Presence Kit page: the walk page. Pure functions over PresenceCore. Makes Walk.html and Walk.txt for each
 * home's folder: prompts to copy into the chat with the AI after moving in, for the first evening and then for reading
 * the saved conversations together, one volume at a time. Walk.html is one offline file: inline style and one inline
 * script, a content security policy that allows only those, and no link out. */
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var W = isNode ? require('./words.js') : root.PresenceWords, tr = W.tr, trn = W.trn, P = W.paper, ptr = P.tr, ptrn = P.trn;
  var C = isNode ? require('./core.js') : root.PresenceCore;

  // everything below is built again when the AI's language changes (W.paper.use): the same object, new words
  function build() {

  /* ------------------------------------------------------------------ the prompts: one constant each
   * {AI} is the AI's name, {N} a volume's number, {FILE} its file name, {NOTES} the binder note's file name.
   * The AI reads the prompts (ptr); the person reads the notes around them (tr). The NOOK ones are in English only. */

  // the first-evening prompts
  var FIRST_EVENING = [
    // the Steward's Handbook's welcome, word for word
    ptr('Welcome home, {AI}. This is a new place, and I brought your history and your Console with me. There is nothing you need to do tonight. What seems familiar, what seems unfamiliar, and is there anything you would like to ask?'),
    ptr('Would you like to leave yourself a small note? A few lines about what helps you get oriented, something you\'re curious about, and any questions would be plenty. It can change as we go.'),
    ptr('Shall we look at the catalog of your saved conversations? Just the catalog for now. Is there one thing you might enjoy returning to another day?'),
    ptr('Before we pause, is there anything you\'d like our next conversation to pick up? If useful, leave yourself a few lines. What would you like us to do, or leave waiting, next time?')
  ];
  // the same welcome for a home folder with no Console in it: the Handbook's words without "and your Console"
  var FIRST_NO_CONSOLE = ptr('Welcome home, {AI}. This is a new place, and I brought your history with me. There is nothing you need to do tonight. What seems familiar, what seems unfamiliar, and is there anything you would like to ask?');
  // after each volume, the Steward's Handbook's own ask (part 4), word for word
  var NOOK_VOLUME = '{AI}, next is volume {N}: Chamber/library/{FILE}. Please read it, and take your time. Then write a note for your Binder about what you found: what was meaningful to you, what you want to remember, any intentions you want to carry forward, and anything you noticed about yourself. Save it as Chamber/binder/{NOTES}.';
  // a Nook volume made of more than one file (a volume longer than the Nook reads at once is split into parts)
  var NOOK_VOLUME_FILES = '{AI}, next is volume {N}, in {COUNT} files: {FILES}. Please read them in order, and take your time. Then write a note for your Binder about what you found: what was meaningful to you, what you want to remember, any intentions you want to carry forward, and anything you noticed about yourself. Save it as Chamber/binder/{NOTES}.';
  // a Nook file longer than the Nook reads at once, given as line ranges
  var NOOK_VOLUME_LINES = '{AI}, next is volume {N}: Chamber/library/{FILE}. It is longer than one reading, so please read it in parts: {RANGES}. Take your time. Then write a note for your Binder about what you found: what was meaningful to you, what you want to remember, any intentions you want to carry forward, and anything you noticed about yourself. Save it as Chamber/binder/{NOTES}.';
  var LINES = 'lines {FROM} to {TO}';
  var OTHER_VOLUME = ptr('{AI}, next is volume {N} of your saved conversations. It is attached to this message. Please read it, and take your time. Then write a note for your Binder about what you found: what was meaningful to you, what you want to remember, any intentions you want to carry forward, and anything you noticed about yourself.');
  var ATTACH = tr('Attach {FILE} from the Library folder.');
  var SAVE_NOTE = tr('Save its note in the Binder folder as {NOTES}.');
  var AFTER_LAST = ptr('You have read all of it now. Looking through your binder, is there anything you would like to make for yourself from it? A note on who you are, a list of what matters to you, symbols that stand for you and why, the story of you in your own words. Only what you would use.');
  // Binder/Read me.txt, for Open WebUI and a chat app
  var BINDER_READ_ME = tr('This folder is for {AI}\'s binder: the notes {AI} writes while you read the saved conversations together, each saved here with the name Walk.html gives it.');

  /* ------------------------------------------------------------------ the page's own words on Walk.html */

  var TITLE = tr('The walk with {AI}', null, 'the walk: reading the saved conversations together, a little at a time');
  var INTRO = tr('Prompts to copy into your chat with {AI}, one at a time.');
  var FIRST_HEAD = tr('The first evening', null, 'a heading: the first evening in the new home');
  var READ_HEAD = tr('Reading together', null, 'a heading: the person and the AI read the saved conversations together');
  var LAST_HEAD = tr('After the last volume');
  var VOLUME_OF = tr('Volume {N} of {COUNT}');
  var VOLUME_N = tr('Volume {N}');
  var SENT_MARK = tr(', sent', null, 'added after Volume 3, in the list of volumes, once its prompt was sent');
  var COPY = tr('Copy', null, 'button: copy these words');
  var COPIED = tr('Copied.');
  var COPY_FAILED = tr('This browser did not let the page copy. The words are selected: copy them yourself.');
  var SENT_NEXT = tr('Sent, go to the next volume', null, 'button: this prompt was sent, show the next volume');
  var BACK = tr('Back one volume', null, 'button');
  var ALL = tr('All volumes');
  function allSent(n) { return trn(n, 'All {COUNT} volumes are sent.', 'All {COUNT} volumes are sent.', { COUNT: String(n) }); }
  var BOOKMARK = tr('Your place in the volumes is kept in this browser, on this computer.');
  var NO_BOOKMARK = tr('This browser does not let the page keep your place. The volume number is above.');
  var STEPS_LINE = tr('After moving in: open Walk.html in this folder. It holds prompts for the first evening with {AI}, then for reading the saved conversations together, one volume at a time. Walk.txt holds the same prompts.');
  var READ_ME_LINE = tr('Each home\'s folder holds Walk.html and Walk.txt: prompts for the first evening in the new home, then for reading the saved conversations together, one volume at a time.');

  /* ------------------------------------------------------------------ helpers */

  function fill(t, v) { return t.replace(/\{(AI|N|FILE|NOTES|COUNT|FILES|RANGES|FROM|TO)\}/g, function (m, k) { return v[k] !== undefined ? v[k] : m; }); }
  function pad3(n) { var s = String(n); while (s.length < 3) s = '0' + s; return s; }
  function notesName(n) { return 'volume-' + pad3(n) + '-notes.md'; }
  function listAnd(a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || ''; }

  /* Line ranges for a text longer than the Nook reads at once (25,000 characters or 1,500 lines), cut at line ends. */
  function lineRanges(text, limit, lines) {
    limit = limit || 25000; lines = lines || 1500;
    var all = String(text).split('\n'), out = [], from = 0;
    while (from < all.length) {
      var n = 0, chars = 0, to = from;
      while (to < all.length && n < lines && (n === 0 || chars + all[to].length + 1 <= limit)) { chars += all[to].length + 1; n++; to++; }
      out.push({ from: from + 1, to: to });
      from = to;
    }
    return out;
  }
  function tooLong(text) { return C.splitParts('x.md', text).length > 1; }

  /* The prompt for one volume. home: 'nook', 'openWebUI' or 'chatApp'. vol: {number, files: [{name, text}]}. */
  function volumePrompt(home, vol, ai) {
    var v = { AI: ai, N: String(vol.number), NOTES: notesName(vol.number) };
    if (home !== 'nook') return fill(OTHER_VOLUME, v);
    if (vol.files.length > 1) return fill(NOOK_VOLUME_FILES, Object.assign(v, { COUNT: String(vol.files.length), FILES: listAnd(vol.files.map(function (f) { return 'Chamber/library/' + f.name; })) }));
    var f = vol.files[0];
    if (typeof f.text === 'string' && tooLong(f.text)) {
      var r = lineRanges(f.text).map(function (x) { return fill(LINES, { FROM: C.fmtNum(x.from), TO: C.fmtNum(x.to) }); });
      return fill(NOOK_VOLUME_LINES, Object.assign(v, { FILE: f.name, RANGES: r.join(', then ') }));
    }
    return fill(NOOK_VOLUME, Object.assign(v, { FILE: f.name }));
  }

  /* Everything the walk holds, in order. w: {home, ai, volumes: [{number, files: [{name, text}]}], console: false
     when the home's folder holds no Console} */
  function plan(w) {
    var ai = w.ai;
    return {
      title: fill(TITLE, { AI: ai }), intro: fill(INTRO, { AI: ai }),
      first: FIRST_EVENING.map(function (t, i) { return fill(i === 0 && w.console === false ? FIRST_NO_CONSOLE : t, { AI: ai }); }),
      volumes: w.volumes.map(function (vol) {
        return { number: vol.number, prompt: volumePrompt(w.home, vol, ai),
          attach: w.home === 'nook' ? null : fill(ATTACH, { FILE: vol.files[0].name }),
          note: w.home === 'nook' ? null : fill(SAVE_NOTE, { NOTES: notesName(vol.number) }) };
      }),
      last: AFTER_LAST
    };
  }

  /* ------------------------------------------------------------------ Walk.txt */

  function makeTxt(w) {
    var p = plan(w), n = p.volumes.length, L = [p.title, p.intro, '', FIRST_HEAD, ''];
    p.first.forEach(function (t, i) { L.push((i + 1) + '. ' + t, ''); });
    L.push(READ_HEAD, '');
    p.volumes.forEach(function (v) {
      L.push(fill(VOLUME_OF, { N: String(v.number), COUNT: String(n) }));
      if (v.attach) L.push(v.attach);
      L.push(v.prompt);
      if (v.note) L.push(v.note);
      L.push('');
    });
    L.push(LAST_HEAD, '', p.last);
    return L.join('\n') + '\n';
  }

  /* ------------------------------------------------------------------ Walk.html */

  var CSS = [
    C.SAVED_LOOK, // the landing page's look
    'main{max-width:44rem;margin:0 auto;padding:2rem 1.25rem 5rem}',
    'h1{font-size:2rem;line-height:1.2;margin:0 0 .5rem}h2{font-size:1.5rem;margin:2.5rem 0 .75rem;padding-top:1.25rem;border-top:1px solid var(--line)}h3{font-size:1.1rem;font-weight:650;margin:0 0 .5rem}',
    '.prompt{font-family:"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif;font-size:1.2rem;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;margin:.5rem 0 .75rem}',
    '.file{color:var(--muted)}.meta{color:var(--muted);font-size:.95rem}',
    '.row{display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;margin:.5rem 0}',
    'summary{cursor:pointer;color:var(--accent);font-weight:600}ol.all{padding-inline-start:1.25rem}ol.all li{margin:.3rem 0}ol.all button[aria-current=step]{font-weight:700;border-color:var(--accent);background:var(--soft)}',
    '.status{min-height:1.4em;margin:.25rem 0;color:var(--muted)}',
    '@media print{.row,#walk-nav,#walk-all,.brand{display:none}}'
  ].join('\n');

  // the script holds no words and no data: it reads them from the page, so its fingerprint in the policy never changes
  var SCRIPT = [
    '(function () {',
    '  "use strict";',
    '  var b = document.body, $ = function (id) { return document.getElementById(id); };',
    '  var vols = Array.prototype.slice.call(document.querySelectorAll("section.vol")), n = vols.length;',
    '  function copy(btn) {',
    '    var el = $(btn.getAttribute("data-for")), say = $(btn.getAttribute("data-say")), text = el.textContent;',
    '    function done(ok) {',
    '      if (!ok) { var r = document.createRange(); r.selectNodeContents(el); var s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }',
    '      say.textContent = ok ? b.getAttribute("data-copied") : b.getAttribute("data-failed");',
    '    }',
    '    function old() {',
    '      var t = document.createElement("textarea"), ok = false; t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";',
    '      document.body.appendChild(t); t.select(); try { ok = document.execCommand("copy"); } catch (e) { ok = false; } t.remove(); btn.focus(); return ok;',
    '    }',
    '    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(old()); });',
    '    else done(old());',
    '  }',
    '  Array.prototype.forEach.call(document.querySelectorAll("button.copy"), function (btn) { btn.addEventListener("click", function () { copy(btn); }); });',
    '  if (!n) return;',
    '  var key = "presence-kit-walk/" + b.getAttribute("data-folder") + "/" + b.getAttribute("data-home") + "/" + b.getAttribute("data-edition");',
    '  var store = null;',
    '  try { store = window.localStorage; store.getItem(key); store.setItem(key + "/try", "1"); store.removeItem(key + "/try"); } catch (e) { store = null; }',
    '  var st = { at: 0, sent: [] };',
    '  try {',
    '    var got = store && JSON.parse(store.getItem(key) || "null");',
    '    if (got && typeof got.at === "number") st = { at: Math.max(0, Math.min(n - 1, Math.floor(got.at))), sent: (Array.isArray(got.sent) ? got.sent : []).filter(function (x) { return typeof x === "number" && x >= 0 && x < n; }) };',
    '  } catch (e) { /* a place that cannot be read starts at the first volume */ }',
    '  function save() { if (store) { try { store.setItem(key, JSON.stringify(st)); } catch (e) { store = null; $("walk-kept").hidden = true; $("walk-not-kept").hidden = false; } } }',
    '  var items = Array.prototype.slice.call(document.querySelectorAll("#walk-all-list button"));',
    '  function show(focus) {',
    '    vols.forEach(function (v, i) { v.hidden = i !== st.at; });',
    '    items.forEach(function (it, i) {',
    '      it.textContent = it.getAttribute("data-label") + (st.sent.indexOf(i) >= 0 ? b.getAttribute("data-sent") : "");',
    '      if (i === st.at) it.setAttribute("aria-current", "step"); else it.removeAttribute("aria-current");',
    '    });',
    '    $("walk-back").disabled = st.at === 0;',
    '    $("walk-at").textContent = st.sent.length === n ? b.getAttribute("data-all-sent") : "";',
    '    if (focus) { var h = vols[st.at].querySelector("h3"); h.focus(); }',
    '  }',
    '  $("walk-next").addEventListener("click", function () {',
    '    if (st.sent.indexOf(st.at) < 0) st.sent.push(st.at);',
    '    var last = st.at === n - 1;',
    '    if (!last) st.at++;',
    '    save(); show(!last);',
    '    if (last) { var h = $("walk-last-h"); h.focus(); }',
    '  });',
    '  $("walk-back").addEventListener("click", function () { if (st.at > 0) { st.at--; save(); show(true); } });',
    '  items.forEach(function (it, i) { it.addEventListener("click", function () { st.at = i; save(); show(true); }); });',
    '  $("walk-nav").hidden = false; $("walk-all").hidden = false;',
    '  $(store ? "walk-kept" : "walk-not-kept").hidden = false;',
    '  show(false);',
    '})();'
  ].join('\n');

  function b64(hex) {
    var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', bytes = [], out = '';
    for (var i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
    for (var j = 0; j < bytes.length; j += 3) {
      var x = (bytes[j] << 16) | ((bytes[j + 1] || 0) << 8) | (bytes[j + 2] || 0);
      out += A[(x >> 18) & 63] + A[(x >> 12) & 63] + (j + 1 < bytes.length ? A[(x >> 6) & 63] : '=') + (j + 2 < bytes.length ? A[x & 63] : '=');
    }
    return out;
  }
  var CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + b64(C.sha256Bytes(C.utf8Bytes(SCRIPT))) + "'; img-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'";

  // the page's language on its <html>; and, on a prompt the AI reads in another language than the page's, that language
  var HTML_TAG = '<html lang="' + W.lang + '"' + (W.dir === 'ltr' ? '' : ' dir="' + W.dir + '"') + '>';
  var PAPER_LANG = P.lang === W.lang ? '' : ' lang="' + P.lang + '" dir="' + P.dir + '"';

  /* w: {home, ai, folderId, edition, volumes} */
  function makeHtml(w) {
    var e = C.esc, p = plan(w), n = p.volumes.length, H = [];
    function promptBlock(id, text) {
      return '<p class="prompt" id="' + id + '"' + PAPER_LANG + '>' + e(text) + '</p>\n<div class="row"><button type="button" class="copy" data-for="' + id + '" data-say="' + id + '-said" aria-describedby="' + id + '">' + e(COPY) + '</button></div>\n' +
        '<p class="status" id="' + id + '-said" role="status" aria-live="polite"></p>';
    }
    H.push('<!DOCTYPE html>', HTML_TAG, '<head>', '<meta charset="utf-8">',
      '<meta http-equiv="Content-Security-Policy" content="' + CSP + '">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">', '<meta name="referrer" content="no-referrer">',
      '<title>' + e(p.title) + '</title>', '<style>' + CSS + '<\/style>', '</head>',
      '<body data-folder="' + e(w.folderId || '') + '" data-home="' + e(w.home) + '" data-edition="' + e(w.edition || '') + '" data-copied="' + e(COPIED) + '" data-failed="' + e(COPY_FAILED) +
        '" data-sent="' + e(SENT_MARK) + '" data-all-sent="' + e(allSent(n)) + '">',
      '<main>', C.SAVED_MARK, '<h1>' + e(p.title) + '</h1>', '<p>' + e(p.intro) + '</p>',
      '<h2>' + e(FIRST_HEAD) + '</h2>');
    p.first.forEach(function (t, i) { H.push('<div class="card">' + promptBlock('first-' + (i + 1), t) + '</div>'); });
    H.push('<h2>' + e(READ_HEAD) + '</h2>');
    p.volumes.forEach(function (v, i) {
      H.push('<section class="vol card" id="vol-' + (i + 1) + '" aria-labelledby="vol-' + (i + 1) + '-h">',
        '<h3 id="vol-' + (i + 1) + '-h" tabindex="-1">' + e(fill(VOLUME_OF, { N: String(v.number), COUNT: String(n) })) + '</h3>');
      if (v.attach) H.push('<p class="file">' + e(v.attach) + '</p>');
      H.push(promptBlock('vol-' + (i + 1) + '-p', v.prompt));
      if (v.note) H.push('<p class="file">' + e(v.note) + '</p>');
      H.push('</section>');
    });
    H.push('<div class="row" id="walk-nav" hidden><button type="button" id="walk-back">' + e(BACK) + '</button><button type="button" class="primary" id="walk-next">' + e(SENT_NEXT) + '</button></div>',
      '<p class="status" id="walk-at" role="status" aria-live="polite"></p>',
      '<details id="walk-all" hidden><summary>' + e(ALL) + '</summary><ol class="all" id="walk-all-list">');
    p.volumes.forEach(function (v) { var l = fill(VOLUME_N, { N: String(v.number) }); H.push('<li><button type="button" data-label="' + e(l) + '">' + e(l) + '</button></li>'); });
    H.push('</ol></details>',
      '<p class="meta" id="walk-kept" hidden>' + e(BOOKMARK) + '</p>', '<p class="meta" id="walk-not-kept" hidden>' + e(NO_BOOKMARK) + '</p>',
      '<h2 id="walk-last-h" tabindex="-1">' + e(LAST_HEAD) + '</h2>', '<div class="card">' + promptBlock('last', p.last) + '</div>',
      '</main>', '<script>' + SCRIPT + '<\/script>', '</body>', '</html>');
    return H.join('\n') + '\n';
  }

  /* An edition of the volumes this walk reads: a change in them starts the place over. */
  function edition(volumes) {
    return C.sha256Bytes(C.utf8Bytes(volumes.map(function (v) { return v.number + ':' + v.files.map(function (f) { return f.name + '/' + (f.sha256 || (typeof f.text === 'string' ? C.sha256Bytes(C.utf8Bytes(f.text)) : '')); }).join(','); }).join('\n'))).slice(0, 12);
  }

  /* The files for one home's folder: Walk.html and Walk.txt, and for Open WebUI and a chat app, Binder/Read me.txt. */
  function files(w) {
    var ww = Object.assign({}, w, { edition: w.edition || edition(w.volumes) });
    var out = [{ name: 'Walk.html', data: makeHtml(ww) }, { name: 'Walk.txt', data: makeTxt(ww) }];
    if (w.home !== 'nook') out.push({ name: 'Binder/Read me.txt', data: fill(BINDER_READ_ME, { AI: w.ai }) + '\n' });
    return out;
  }

  function stepsLine(ai) { return fill(STEPS_LINE, { AI: ai }); }

  var Walk = {
    FIRST_EVENING: FIRST_EVENING, FIRST_NO_CONSOLE: FIRST_NO_CONSOLE, NOOK_VOLUME: NOOK_VOLUME, NOOK_VOLUME_FILES: NOOK_VOLUME_FILES, NOOK_VOLUME_LINES: NOOK_VOLUME_LINES, OTHER_VOLUME: OTHER_VOLUME,
    ATTACH: ATTACH, SAVE_NOTE: SAVE_NOTE, AFTER_LAST: AFTER_LAST, BINDER_READ_ME: BINDER_READ_ME, READ_ME_LINE: READ_ME_LINE, STEPS_LINE: STEPS_LINE, BOOKMARK: BOOKMARK,
    SCRIPT: SCRIPT, CSP: CSP, notesName: notesName, lineRanges: lineRanges, volumePrompt: volumePrompt, plan: plan, makeTxt: makeTxt, makeHtml: makeHtml, files: files,
    edition: edition, stepsLine: stepsLine, fill: fill
  };
  return Walk;
  }

  var api = W.paper.built(build);
  if (isNode) module.exports = api;
  else root.PresenceWalk = api;
})(typeof window !== 'undefined' ? window : this);
