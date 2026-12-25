/* Presence Kit page: which language it is shown in, settled before anything else runs.
 *
 * Every language's words stand in the page as a block of JSON (pack-es and so on); only the chosen one is read. The choice:
 * the address (?lang=es, which the website's pages use), else what was chosen here before, else the browser's own language,
 * else English. Changing it opens the page again. With no pack, or a language the page does not have, the page is English. */
(function (root) {
  'use strict';
  var doc = root.document, KEY = 'presence-kit-language';
  function kept(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } }
  function keep(k, v) { try { root.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  var blocks = Array.prototype.slice.call(doc.querySelectorAll('script.pack')), have = { en: true };
  blocks.forEach(function (b) { have[b.id.slice(5)] = true; });
  function pack(code) { var b = doc.getElementById('pack-' + code); return b ? JSON.parse(b.textContent) : null; }
  function choose() {
    var asked = /[?&]lang=([a-z]{2})\b/.exec(root.location.search || ''), before = kept(KEY);
    if (asked && have[asked[1]]) { keep(KEY, asked[1]); return asked[1]; }
    if (before && have[before]) return before;
    var own = (root.navigator.languages || [root.navigator.language || 'en']).map(function (l) { return String(l).slice(0, 2).toLowerCase(); }).filter(function (l) { return have[l]; });
    return own[0] || 'en';
  }
  var code = choose(), p = pack(code);
  if (p) {
    root.PRESENCE_PACK = p;
    doc.documentElement.lang = p.lang; doc.documentElement.dir = p.dir; doc.title = p.title;
    // the page's own fixed words, from its own file; the outermost elements are numbered by build.py
    Array.prototype.forEach.call(doc.querySelectorAll('[data-w]'), function (e) {
      var to = p.page[e.getAttribute('data-w')];
      if (!to) return;
      for (var a in to.attrs || {}) e.setAttribute(a, to.attrs[a]);
      if (to.html !== undefined) e.innerHTML = to.html;
    });
  }
  var note = doc.getElementById('about-translation'); // said only on a translated page
  if (note) note.hidden = code === 'en';
  var pick = doc.getElementById('language');
  if (blocks.length && pick) {
    [['en', 'English', 'en']].concat(blocks.map(function (b) { return [b.id.slice(5), b.getAttribute('data-name'), b.lang]; })).forEach(function (x) {
      var o = doc.createElement('option'); o.value = x[0]; o.textContent = x[1]; o.lang = x[2]; o.selected = x[0] === code; pick.appendChild(o);
    });
    pick.hidden = false;
    pick.addEventListener('change', function () {
      var to = pick.value;
      keep(KEY, to);
      // the browser asks first when there is unsaved work; a person who stays keeps the language they had
      setTimeout(function () { pick.value = code; keep(KEY, code); }, 1500);
      root.location.replace(root.location.pathname + '?lang=' + to);
    });
  }
  root.PresenceLanguages = { code: code, pack: pack, all: Object.keys(have) };
})(window);
