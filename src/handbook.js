/* Presence Kit page: Steward's Handbook.html and Next volume.html for the saved folder. Pure functions over
 * PresenceCore and PresenceTexts. Each page is one offline file: inline style, no outside file, light and dark. */
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var W = isNode ? require('./words.js') : root.PresenceWords, tr = W.tr, trn = W.trn, P = W.paper;
  var C = isNode ? require('./core.js') : root.PresenceCore;
  var T = isNode ? require('./texts.js') : root.PresenceTexts;

  // everything below is built again when the AI's language changes (W.paper.use): the same object, new words
  function build() {

  var HANDBOOK_FILE = 'Steward\'s Handbook.html';
  var NEXT_FILE = 'Next volume.html';
  var HANDBOOK_TITLE = tr('Steward\'s Handbook');
  var READ_ME_HANDBOOK = tr('Steward\'s Handbook.html: what to do after the move, from the first conversation to reading the history together.');
  var READ_ME_NEXT = tr('Next volume.html, here and in each home\'s folder: the next volume to read together, with its prompt to copy.');

  /* ------------------------------------------------------------------ the words of Next volume.html */
  var NEXT_TITLE = tr('Next volume for {AI}', null, 'the title of a page: the next volume to read with the AI');
  var NEXT_OF = tr('Volume {N} of {COUNT}');
  var NEXT_FILE_LINE = tr('File: {FILE}. {DATES}.', null, '{FILE} is a file name or several; {DATES} is a date, or 2025-05-03 to 2025-06-01, or: no dates recorded');
  var GIVE = {
    nook: tr('{AI} has this volume in its Chamber already: the prompt names the file.', null, 'Chamber is a folder of the Nook and keeps its name'),
    openWebUI: tr('Attach {FILE} from the Library folder to your message.'),
    chatApp: tr('Attach {FILE} from the Library folder to your message, or paste it in.')
  };
  var COPY = tr('Copy', null, 'button: copy these words');
  var COPIED = tr('Copied.');
  var COPY_FAILED = tr('This browser did not let the page copy. The words are selected: copy them yourself.');
  var SENT_NEXT = tr('Sent, go to next volume', null, 'button: this prompt was sent, show the next volume');
  var BACK = tr('Back one volume', null, 'button');
  var ALL = tr('All volumes');
  var SENT_MARK = tr(', sent', null, 'added after Volume 3, in the list of volumes, once its prompt was sent');
  function allSent(n) { return trn(n, 'All {COUNT} volumes are sent.', 'All {COUNT} volumes are sent.', { COUNT: String(n) }); }
  var KEPT = tr('Your place is kept in this browser, on this computer.');
  var NOT_KEPT = tr('This browser does not let the page keep your place. The volume number is above.');

  function fill(t, v) { return t.replace(/\{(AI|N|COUNT|FILE|DATES)\}/g, function (m, k) { return v[k] !== undefined ? v[k] : m; }); }
  var e = function (s) { return C.esc(s); };

  var CSS = [
    C.SAVED_LOOK, // the landing page's look
    'main{max-width:44rem;margin:0 auto;padding:2rem 1.25rem 5rem}',
    'h1{font-size:2.1rem;line-height:1.2;margin:0 0 .5rem}h2{font-size:1.5rem;line-height:1.25;margin:2.5rem 0 .75rem;padding-top:1.25rem;border-top:1px solid var(--line)}h3{font-size:1.1rem;font-weight:650;margin:0 0 .5rem}',
    'li{margin:.4rem 0}.lede,.meta,.file{color:var(--muted)}.vol h2{margin-top:0;padding-top:0;border-top:none}',
    '.card,.prompt{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:1rem 1.25rem;margin:1rem 0}',
    '.prompt{border-inline-start:3px solid var(--accent);white-space:pre-wrap;overflow-wrap:anywhere}.lab{font-size:.95rem;color:var(--muted);margin-bottom:.4rem;font-weight:600}',
    '.words{font-family:"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif;font-size:1.2rem;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;margin:.5rem 0 .75rem}',
    '.row{display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;margin:.5rem 0}',
    'ol.all{padding-inline-start:1.25rem}ol.all button[aria-current=step]{font-weight:700;border-color:var(--accent);background:var(--soft)}.status{min-height:1.4em;margin:.25rem 0;color:var(--muted)}',
    '@media print{.row,#nv-all,.brand{display:none}}'
  ].join('\n');

  // the page's language on its <html>; and, on a prompt the AI reads in another language than the page's, that language
  var HTML_TAG = '<html lang="' + W.lang + '"' + (W.dir === 'ltr' ? '' : ' dir="' + W.dir + '"') + '>';
  var PAPER_LANG = P.lang === W.lang ? '' : ' lang="' + P.lang + '" dir="' + P.dir + '"';

  function head(title, csp) {
    return ['<!DOCTYPE html>', HTML_TAG, '<head>', '<meta charset="utf-8">', '<meta http-equiv="Content-Security-Policy" content="' + csp + '">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">', '<meta name="referrer" content="no-referrer">',
      '<title>' + e(title) + '</title>', '<style>' + CSS + '<\/style>', '</head>'].join('\n');
  }

  /* ------------------------------------------------------------------ the handbook */

  function handbookHtml(ai) {
    // the saved copy links nowhere: a link out is written as its words, then its address
    var body = (W.pack.handbookBody || T.handbookBody).replace(/<a href="(https?:[^"]*)">([^<]*)<\/a>/g, '$2 ($1)').replace(/\[NAME\]/g, function () { return e(ai); });
    return head(HANDBOOK_TITLE, "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'") +
      '\n<body>\n<main>\n' + C.SAVED_MARK + '\n' + body + '\n</main>\n</body>\n</html>\n';
  }

  /* ------------------------------------------------------------------ Next volume.html */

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
    '  var key = "presence-kit-next/" + b.getAttribute("data-folder") + "/" + b.getAttribute("data-home") + "/" + b.getAttribute("data-edition");',
    '  var store = null;',
    '  try { store = window.localStorage; store.getItem(key); store.setItem(key + "/try", "1"); store.removeItem(key + "/try"); } catch (e) { store = null; }',
    '  var st = { at: 0, sent: [] };',
    '  try {',
    '    var got = store && JSON.parse(store.getItem(key) || "null");',
    '    if (got && typeof got.at === "number") st = { at: Math.max(0, Math.min(n - 1, Math.floor(got.at))), sent: (Array.isArray(got.sent) ? got.sent : []).filter(function (x) { return typeof x === "number" && x >= 0 && x < n; }) };',
    '  } catch (e) { /* a place that cannot be read starts at the first volume */ }',
    '  function save() { if (store) { try { store.setItem(key, JSON.stringify(st)); } catch (e) { store = null; $("nv-kept").hidden = true; $("nv-not-kept").hidden = false; } } }',
    '  var items = Array.prototype.slice.call(document.querySelectorAll("#nv-list button"));',
    '  function show(focus) {',
    '    vols.forEach(function (v, i) { v.hidden = i !== st.at; });',
    '    items.forEach(function (it, i) {',
    '      it.textContent = it.getAttribute("data-label") + (st.sent.indexOf(i) >= 0 ? b.getAttribute("data-sent") : "");',
    '      if (i === st.at) it.setAttribute("aria-current", "step"); else it.removeAttribute("aria-current");',
    '    });',
    '    $("nv-back").disabled = st.at === 0;',
    '    $("nv-at").textContent = st.sent.length === n ? b.getAttribute("data-all-sent") : "";',
    '    if (focus) vols[st.at].querySelector("h2").focus();',
    '  }',
    '  $("nv-next").addEventListener("click", function () {',
    '    if (st.sent.indexOf(st.at) < 0) st.sent.push(st.at);',
    '    var last = st.at === n - 1;',
    '    if (!last) st.at++;',
    '    save(); show(!last);',
    '  });',
    '  $("nv-back").addEventListener("click", function () { if (st.at > 0) { st.at--; save(); show(true); } });',
    '  items.forEach(function (it, i) { it.addEventListener("click", function () { st.at = i; save(); show(true); }); });',
    '  $("nv-nav").hidden = false; $("nv-all").hidden = false;',
    '  $(store ? "nv-kept" : "nv-not-kept").hidden = false;',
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
  var NEXT_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + b64(C.sha256Bytes(C.utf8Bytes(SCRIPT))) + "'; img-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'";

  /* The handbook's part 4 prompt with the name, number and file name filled in. */
  function nextPrompt(ai, n, file) {
    return (P.pack.nextVolumePrompt || T.nextVolumePrompt).replace(/\[NAME\]|\[N\]|\[file name\]/g, function (m) { return m === '[NAME]' ? ai : m === '[N]' ? String(n) : file; });
  }

  /* a.md and b.md, in the words of the page (W) or of the prompt (P) */
  function namesOf(files, words) { return files.length ? files.reduce(function (a, b) { return words.tr('{A} and {B}', { A: a, B: b }); }) : ''; }

  /* w: {home: 'nook', 'openWebUI', 'chatApp' or 'top', ai, folderId, timeZone, volumes: [{number, files: [names], first, last}]} */
  function nextHtml(w) {
    var n = w.volumes.length, home = w.home === 'top' ? 'chatApp' : w.home, H = [];
    // the volumes' words decide the edition, with the same fingerprint as Walk.html
    var Wk = isNode ? require('./walk.js') : root.PresenceWalk;
    var edition = w.volumes.every(function (v) { return Array.isArray(v.texts); })
      ? Wk.edition(w.volumes.map(function (v) { return { number: v.number, files: v.files.map(function (n, j) { return { name: n, text: v.texts[j] }; }) }; }))
      : C.sha256Bytes(C.utf8Bytes(w.volumes.map(function (v) { return v.number + ':' + v.files.join(','); }).join('\n'))).slice(0, 12);
    var title = fill(NEXT_TITLE, { AI: w.ai });
    H.push(head(title, NEXT_CSP),
      '<body data-folder="' + e(w.folderId || '') + '" data-home="' + e(w.home) + '" data-edition="' + e(edition) + '" data-copied="' + e(COPIED) + '" data-failed="' + e(COPY_FAILED) +
        '" data-sent="' + e(SENT_MARK) + '" data-all-sent="' + e(allSent(n)) + '">',
      '<main>', C.SAVED_MARK, '<h1>' + e(title) + '</h1>');
    w.volumes.forEach(function (v, i) {
      var shown = v.files.map(function (f) { return w.home === 'nook' ? 'Chamber/library/' + f : f; });
      var id = 'nv-' + (i + 1);
      H.push('<section class="vol card" id="' + id + '" aria-labelledby="' + id + '-h">',
        '<h2 id="' + id + '-h" tabindex="-1">' + e(fill(NEXT_OF, { N: String(v.number), COUNT: String(n) })) + '</h2>',
        '<p class="file">' + e(fill(NEXT_FILE_LINE, { FILE: namesOf(shown, W), DATES: C.dateRangeShown(v.first, v.last, w.timeZone) })) + '</p>',
        '<p>' + e(fill(GIVE[home], { AI: w.ai, FILE: v.files[0] })) + '</p>',
        '<p class="words" id="' + id + '-p"' + PAPER_LANG + '>' + e(nextPrompt(w.ai, v.number, namesOf(shown, P))) + '</p>',
        '<div class="row"><button type="button" class="copy" data-for="' + id + '-p" data-say="' + id + '-said" aria-describedby="' + id + '-p">' + e(COPY) + '</button></div>',
        '<p class="status" id="' + id + '-said" role="status" aria-live="polite"></p>', '</section>');
    });
    H.push('<div class="row" id="nv-nav" hidden><button type="button" id="nv-back">' + e(BACK) + '</button><button type="button" class="primary" id="nv-next">' + e(SENT_NEXT) + '</button></div>',
      '<p class="status" id="nv-at" role="status" aria-live="polite"></p>',
      '<div id="nv-all" hidden><h3>' + e(ALL) + '</h3><ol class="all" id="nv-list">');
    w.volumes.forEach(function (v) { var l = fill(NEXT_OF, { N: String(v.number), COUNT: String(n) }); H.push('<li><button type="button" data-label="' + e(l) + '">' + e(l) + '</button></li>'); });
    H.push('</ol></div>', '<p class="meta" id="nv-kept" hidden>' + e(KEPT) + '</p>', '<p class="meta" id="nv-not-kept" hidden>' + e(NOT_KEPT) + '</p>',
      '</main>', '<script>' + SCRIPT + '<\/script>', '</body>', '</html>');
    return H.join('\n') + '\n';
  }

  /* A Library's volumes in the shape nextHtml takes; parts: the Nook's own files of each volume, when split. */
  function volumesOf(lib, parts) {
    return lib.volumes.map(function (v, i) {
      var fs = parts && parts[i] ? parts[i].files : [{ name: v.fileName, text: v.text }];
      return { number: v.number, files: fs.map(function (x) { return x.name; }), texts: fs.map(function (x) { return x.text; }), first: v.first, last: v.last };
    });
  }

  var Handbook = {
    HANDBOOK_FILE: HANDBOOK_FILE, NEXT_FILE: NEXT_FILE, READ_ME_HANDBOOK: READ_ME_HANDBOOK, READ_ME_NEXT: READ_ME_NEXT, SCRIPT: SCRIPT, NEXT_CSP: NEXT_CSP, GIVE: GIVE,
    SENT_NEXT: SENT_NEXT, BACK: BACK, handbookHtml: handbookHtml, nextPrompt: nextPrompt, nextHtml: nextHtml, volumesOf: volumesOf
  };
  return Handbook;
  }

  var api = W.paper.built(build);
  if (isNode) module.exports = api;
  else root.PresenceHandbook = api;
})(typeof window !== 'undefined' ? window : this);
