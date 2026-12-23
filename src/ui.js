/* Presence Kit page: the screen. Uses PresenceCore. Makes no network request. */
(function () {
  'use strict';
  var C = window.PresenceCore;
  var $ = function (id) { return document.getElementById(id); };
  var PAGE = 300;

  var S = {
    loaded: null,       // result of Core.loadExport
    loadedName: '',     // the file name(s) of the open export, for messages
    hashes: {},         // file name -> sha256
    hashing: null,      // promise
    chosen: {},         // key -> true
    choices: {},        // key -> forks (the steward's choice at each fork)
    cuts: {},           // key -> {leftOut: {node: true}, parts: [{node, part, start, end}]}
    order: [],          // keys in list order
    shown: PAGE,
    search: '',
    searchIndex: null,  // key -> lower-case kept text
    pendingRestore: null,
    savedRecord: null,  // the record of the last save, or of the folder or file just opened (recordNow)
    savedNotes: null,   // the pasted text that went into the last saved folder, or came out of an opened one
    timeZone: null,     // a saved folder's time zone; null means this computer's
    library: null,
    bookUrl: null,
    stretch: null,      // {of, first} while a stretch of the list is being picked; {of, done} after it is ticked, for Undo
    rangeStart: null,   // {key, number} while choosing the end of "Leave out from here to..."
    cutOpen: null,      // {key, node} while the cut panel is open
    example: null,      // while the example is open: what was on screen before it
    filters: noFilters(), // the list's filters; never saved in the folder
    movingIn: C.cleanMovingIn(null), // what Moving in makes when the folder is saved
    movingCounts: null, // counts for the Moving in step, for the Library made now
    saved: null,        // the last folder saved with Save my book: {zipName, size, bookUrl}
    further: null,      // Going further's own state (src/further.js); kept when the Library changes
    oldLifeMap: null,   // a Life Map made the earlier way, from a reopened folder: {files, record}, kept as it was
    console: null,      // the Console's own state (src/console.js): answers, the pasted answer, passages by message id
    readerConsole: false, // the reader was opened from "Find a passage in my book"
    addOpen: null,      // {key, node} while the reader's "Add a passage to the Console" panel is open
    addRange: null,     // {key, node, part, start, end}: words selected in the message before Add a passage was pressed
    folderId: null      // the saved folder's own id, kept from save to save (kit-record.json)
  };
  var LM = window.PresenceLifeMap;
  var CON = window.PresenceConsole;
  var GF = window.PresenceFurther;
  S.further = GF.newState();
  S.console = CON.newState();

  function noFilters() { return { model: '', group: '', from: '', to: '', ticked: '' }; }
  function filtersSet() { var f = S.filters; return !!(f.model || f.group || f.from || f.to || f.ticked); }

  // what the list and its filters say of each conversation, from the messages its Library would hold; kept until
  // its versions, its cuts (changed() forgets it), the hidden switch or the time zone change
  var factsCache = new WeakMap(), factsVersion = 0, optionsVersion = -1, optionsFor = null;
  function zone() { return S.timeZone || undefined; }
  function hiddenOn() { return !!$('include-hidden').checked; }
  function factsOf(c) {
    var forks = S.choices[c.key], hit = factsCache.get(c), h = hiddenOn(), tz = zone();
    if (hit && hit.forks === forks && hit.hidden === h && hit.tz === tz) return hit.facts;
    var facts = C.listFacts(c, { choices: S.choices, cuts: S.cuts, includeHidden: h, timeZone: tz });
    factsCache.set(c, { forks: forks, hidden: h, tz: tz, facts: facts });
    factsVersion++;
    return facts;
  }
  function forgetFacts(key) { var c = S.loaded && S.loaded.conversations.filter(function (x) { return x.key === key; })[0]; if (c) factsCache.delete(c); }

  /* The dates the filter uses: a To before From filters nothing, and says so. */
  function activeFilters() {
    var f = S.filters;
    var reversed = !!(f.from && f.to && f.to < f.from);
    return { model: f.model, group: f.group, from: f.from, to: reversed ? '' : f.to, reversed: reversed };
  }

  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'cls') e.className = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) e.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function fmtBytes(n) {
    if (n < 1024) return C.fmtNum(n) + ' bytes';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function plural(n, one, many) { return C.fmtNum(n) + ' ' + (n === 1 ? one : many); }
  // with no name given, the page says "your AI"; at the start of a label or heading, "Your AI"
  var NO_NAME_START = 'Your AI';
  function atStart(name) { return name === 'your AI' ? NO_NAME_START : name; }
  function mNum(n) { return 'M' + String(n).padStart(4, '0'); }

  /* Focus a rebuild or a hidden part would lose. seen: on the page and shown. lostFocus: nothing seen has
     focus. focusFirst: focus the first of these (ids or elements) that is seen; true when one was. */
  function seen(e) { return !!e && (!document.contains || document.contains(e)) && (e.checkVisibility ? e.checkVisibility() : e.offsetParent !== undefined ? !!e.offsetParent : !e.hidden); }
  function lostFocus() { var a = document.activeElement; return !a || a === document.body || a === document.documentElement || !seen(a); }
  function focusFirst(list) {
    for (var i = 0; i < list.length; i++) {
      var e = typeof list[i] === 'string' ? $(list[i]) : list[i];
      if (seen(e) && e.focus && !e.disabled) { e.focus(); if (document.activeElement === e) return true; }
    }
    return false;
  }

  /* calm: the open file is fine and nothing was lost, so the line is not shown as a failure */
  function showAlert(msg, calm) { var a = $('alert'); $('alert-text').textContent = msg; a.hidden = !msg; a.className = 'alert' + (calm ? ' calm' : ''); if (msg && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' }); }
  /* A file that could not be read while another is open: what is true for the steward comes first. */
  function notReadLine(name, why) {
    return S.loaded ? S.loadedName + ' is still open. Nothing was lost. ' + name + ' could not be read as a chat file: ' + why + '.' : name + ' could not be read. ' + why + '.';
  }
  function plainError(e) {
    if (e && e.plain) return e.message;
    if (e && e.name === 'NotReadableError') return 'This file could not be opened';
    console.error(e);
    return 'Something went wrong while reading this file';
  }

  function names() {
    return { being: $('being-name').value.trim() || 'Being', steward: $('steward-name').value.trim() || 'Steward' };
  }
  /* The name boxes, as given; a saved folder's names come through C.givenNames (a name typed as "Being" stays). */
  function setNames(being, steward) {
    $('being-name').value = being || ''; $('steward-name').value = steward || '';
    $('con-being-name').value = $('being-name').value; $('con-steward-name').value = $('steward-name').value;
  }
  function fileList(files) { return Array.prototype.map.call(files, function (f) { return f.name; }).join(', '); }

  /* ------------------------------------------------------------ steps */

  function goStep(which) {
    var from = document.activeElement, fromScreen = !!(from && from.closest && from.closest('main'));
    stepCur = which;
    ['save', 'library', 'further', 'console', 'moving', 'other'].forEach(function (k) {
      $('step-' + k).hidden = k !== which;
      $('go-' + k).setAttribute('aria-current', k === which ? 'step' : 'false');
    });
    markSteps();
    $('no-export').hidden = !!S.loaded;
    $('library-body').hidden = !S.loaded;
    if (which === 'moving') renderMoving();
    if (which === 'further') renderFurther();
    if (which === 'console') renderConsole();
    window.scrollTo(0, 0);
    // a button inside the screen just hidden had focus: it goes to the new screen's first heading in sight
    if (fromScreen && lostFocus()) {
      var heads = Array.prototype.filter.call($('step-' + which).querySelectorAll('h2, h3'), function (h) { return seen(h) && !h.classList.contains('visually-hidden'); });
      if (heads[0]) { heads[0].setAttribute('tabindex', '-1'); heads[0].focus({ preventScroll: true }); }
      else focusFirst(Array.prototype.slice.call($('step-' + which).querySelectorAll('button, [href], input, select, textarea')));
    }
  }

  /* The step path: each numbered step is done (its work is here), current (on screen) or still to come.
     Done: a chat file is open; conversations are selected; a Going further document is made, or the step is skipped;
     a Console is made or given; a folder is saved in Moving in. */
  function stepDone(k) {
    if (k === 'save') return !!S.loaded;
    if (k === 'library') return !!S.loaded && S.loaded.conversations.some(function (c) { return S.chosen[c.key]; });
    if (k === 'further') return !!S.loaded && (!!S.further.skipped || GF.present(S.further).length > 0);
    if (k === 'console') return !!S.loaded && CON.consoleOn(S.console);
    if (k === 'moving') return !$('mi-done').hidden;
    return false;
  }
  function markSteps() {
    ['save', 'library', 'further', 'console', 'moving', 'other'].forEach(function (k) {
      var b = $('go-' + k), cur = b.getAttribute ? b.getAttribute('aria-current') === 'step' : false;
      var state = cur ? 'current' : stepDone(k) ? 'done' : 'todo', n = b.querySelector && b.querySelector('.n');
      b.setAttribute('data-state', state);
      // done: the tick shows; the number is kept for screen readers, so the step's name does not change
      if (n) n.className = state === 'done' ? 'n visually-hidden' : 'n';
    });
    stepsNow();
    syncOpenBar();
  }
  /* What is open, with the way back to an empty page. The example has a bar and a Close of its own. */
  function syncOpenBar() {
    var on = !S.example && !!(S.loaded || S.pendingRestore), files = S.loaded && on ? exportNames() : [], pasted = S.loaded && on ? S.loaded.given.length - files.length : 0, what = [];
    if (files.length) what.push(files.length > 1 ? plural(files.length, 'file', 'files') : files[0]);
    if (pasted) what.push(plural(pasted, 'pasted chat', 'pasted chats'));
    $('open-bar').hidden = !on;
    $('open-text').textContent = !on ? '' : what.length ? 'Open now: ' + listAnd(what) : 'A saved folder is waiting for its export.';
  }
  var leaving = false; // the person has said yes to starting over: the browser need not ask again
  /* Everything on the page is let go, and the page opens again as new. Nothing in a saved folder changes. */
  async function startOver() {
    var u = unsavedParts(), parts = u.parts.concat(u.notes ? ['the pasted notes'] : []);
    if (P && (P.messages || $('paste-text').value.trim())) parts.push('a chat not added yet');
    if (!(await askReplace('Start over', parts.length ? 'Not in a saved folder: ' + listAnd(parts) + '. Starting over clears ' + (parts.length === 1 ? 'it' : 'them') + '.' : ''))) return false;
    leaving = true;
    window.location.replace(String(window.location.href).split('#')[0]);
    return true;
  }
  /* On small screens the path is one line: "Step N of 4: name" (the name alone for Going further and Other
     things to save, which have no number), and All steps opens the full list. Choosing a step, or Escape, folds it.
     Going further is optional and unnumbered, after Moving in: the numbered path is Save, The Library,
     The Console, Moving in. */
  var STEPS_ORDER = ['save', 'library', 'console', 'moving'], stepCur = 'save';
  var STEP_OF = 'Step {N} of 4: {NAME}';
  function stepName(k) { var b = $('go-' + k), t = b && b.lastChild; return String(t && t.nodeType === 3 ? t.nodeValue : (b && b.textContent) || '').trim(); }
  function stepsNow() {
    var t = $('steps-now-text');
    if (!t) return;
    var cur = stepCur, i = STEPS_ORDER.indexOf(cur);
    t.textContent = i < 0 ? stepName(cur) : STEP_OF.replace('{N}', function () { return String(i + 1); }).replace('{NAME}', function () { return stepName(cur); });
  }
  function stepsOpen(open) {
    var nav = $('steps-now').parentNode;
    nav.classList.toggle('open', open);
    $('steps-now').setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /* Dark until the switch is pressed; the choice is kept where storage allows. */
  var THEME_KEY = 'presence-kit-theme';
  var THEME_LABEL = { dark: 'Light', light: 'Dark' };
  var THEME_NAME = { dark: 'Switch to the light look', light: 'Switch to the dark look' };
  function themeNow() {
    var r = document.documentElement, t = r && r.getAttribute && r.getAttribute('data-theme');
    return t === 'light' ? 'light' : 'dark';
  }
  function themeLabel() { var b = $('theme-switch'), t = themeNow(); b.textContent = THEME_LABEL[t]; b.setAttribute('aria-label', THEME_NAME[t]); }
  function setTheme(t) {
    if (document.documentElement && document.documentElement.setAttribute) document.documentElement.setAttribute('data-theme', t);
    try { window.localStorage.setItem(THEME_KEY, t); } catch (e) { /* storage refused: the choice lasts while the page is open */ }
    themeLabel();
  }
  function wireTheme() {
    themeLabel();
    $('theme-switch').addEventListener('click', function () { setTheme(themeNow() === 'light' ? 'dark' : 'light'); });
  }

  /* ------------------------------------------------------------ moving in */

  var HOME_IDS = { nook: 'mi-home-nook', openWebUI: 'mi-home-owui', chatApp: 'mi-home-chat' };
  var CON_HOME = { nook: 'nook', openWebUI: 'openwebui', chatApp: 'chatapp' };
  // the cards' and the done card's headings; the folders on disk keep their names
  var HOME_TITLES = { nook: 'For the Nook', openWebUI: 'For Open WebUI', chatApp: 'For ChatGPT or another chat app' };
  var HOME_NAMES = { nook: 'the Nook', openWebUI: 'Open WebUI', chatApp: 'ChatGPT or another chat app' };
  // Moving in with a Console written elsewhere; the walk page on the done card; the Tail when there are fewer
  // messages than asked for
  var OWN_CARD = 'the Console you already have, as you gave it';
  var OWN_SAYS = 'The Console you already have.';
  var OWN_SAYS_5000 = 'It is longer than 1,500 characters, so it is for the paid plans only.';
  var OWN_SAYS_OVER = 'It is longer than 5,000 characters, so it does not fit ChatGPT\'s box. It is saved anyway.';
  var WALK_DONE = '{FOLDER}Walk.html: prompts for the first evening with {AI}, then for reading the saved conversations together, one volume at a time.';
  var TAIL_FEWER = 'All {N} messages: there are fewer than {ASKED}.';
  // what is true after a save: the name asked for, and what a browser does when that name is taken
  // where the ZIP usually is, and which one to keep when there are two
  // the download has started; the person finds the ZIP and opens it before closing the page
  var SAVED_AS = 'Download started: {ZIP} ({SIZE}), usually in your Downloads folder. If a file of that name was already there, the browser adds a number to the new one\'s name. Keep the newest one: this one. Find the ZIP and open it before you close this page.';
  var SAVED_AS_INSIDE = 'Download started: {ZIP}, usually in your Downloads folder. If a file of that name was already there, the browser adds a number to the new one\'s name. Keep the newest one: this one. Find the ZIP and open it before you close this page. Inside it, in {FOLDER}/:';
  var SAVED_START = 'Download started: ';
  function savedAs(t, f, size) { return t.replace('{ZIP}', function () { return f.zipName; }).replace('{SIZE}', function () { return size || ''; }).replace('{FOLDER}', function () { return f.folder; }); }

  function syncMovingControls() {
    var mi = S.movingIn;
    Object.keys(HOME_IDS).forEach(function (h) { $(HOME_IDS[h]).checked = mi.homes[h]; });
    $('mi-tail').checked = mi.tail; $('mi-owui').checked = mi.openWebUIChats; $('mi-nook').checked = mi.nookLibrary;
    $('mi-tail-n').value = String(mi.tailMessages);
  }

  /* What exists now, for what each home's folder holds. */
  function hasNow() {
    // (the saved folder makes the Library from the chosen conversations, so "a Library" is: some are chosen)
    var lib = !!S.loaded && S.loaded.conversations.some(function (c) { return S.chosen[c.key]; });
    // a Console written elsewhere counts as a Console; the other documents go in every home
    var out = { library: lib, further: lib ? gfForHomes() : [], answer: false, console: CON.consoleOn(S.console),
      docs: CON.docNames(S.console) };
    // and the Nook's own volume count, which its Console names
    if (S.movingCounts) { out.owChats = S.movingCounts.openWebUI.chats; out.tailMessages = S.movingCounts.tail.messages; out.nookVolumes = S.movingCounts.nook.volumes; }
    return out;
  }

  /* The home chosen on The Console is Moving in's starting tick. Until a tick is changed here by hand, a
     new choice there moves it; after that, a choice there only adds its home, as before. A folder reopened with a home
     ticked keeps its own ticks. */
  var CON_TO_HOME = { nook: 'nook', openwebui: 'openWebUI', chatapp: 'chatApp' };
  function carryHome() {
    // only a home chosen on The Console, or the one a made Console is for, is carried; nothing is ticked before that
    if (S.homesTouched || !(S.homeChosen || S.console.made || S.example)) return;
    var h = CON_TO_HOME[S.console.home] || 'chatApp', hs = S.movingIn.homes;
    if (!S.homeCarried && (hs.nook || hs.openWebUI || hs.chatApp)) { S.homesTouched = true; return; }
    if (S.homeCarried === h && hs[h]) return;
    if (S.homeCarried) hs[S.homeCarried] = false;
    hs[h] = true; S.homeCarried = h;
    $('mi-done').hidden = true; markSteps();
  }

  function renderMoving() {
    if (S.loaded) carryHome();
    // the example: its Console made, so one button saves the folder; its home is the one chosen on The Console
    if (S.example && S.loaded && !S.example.movingFilled) {
      S.example.movingFilled = true;
      if (!S.console.made) {
        S.example.consoleFilled = true;
        S.example.movingReady = exampleConsole().then(function () {
          if (!S.example) return;
          S.console.made = true;
          if (!$('step-moving').hidden) renderMoving();
          updateSummary();
        });
      }
    }
    $('moving-none-line').textContent = ensureLibrary();
    // the example says which homes it ticked
    $('mi-example-line').hidden = !S.example;
    var made = !!S.library && !!S.loaded;
    $('moving-none').hidden = made;
    $('moving-body').hidden = !made;
    syncMovingControls();
    if (!made) return;
    var ai = $('being-name').value.trim();
    $('mi-homes-legend').textContent = 'Where will you talk with ' + (ai || 'your AI') + '?';
    var o = libOptions();
    if (!S.movingCounts) S.movingCounts = C.movingInCounts(S.library, S.loaded.conversations, o);
    var n = S.movingCounts, tz = S.library.timeZone, mi = S.movingIn, has = hasNow();
    var plan = C.packagePlan(mi, has);
    $('mi-noconsole').hidden = has.console;
    $('mi-card-nook').hidden = !mi.homes.nook; $('mi-card-owui').hidden = !mi.homes.openWebUI; $('mi-card-chat').hidden = !mi.homes.chatApp;
    var sizes = {}, own = CON.ownOn(S.console) ? S.console.own.text.length : null;
    if (own === null && has.console && (mi.homes.nook || mi.homes.openWebUI || mi.homes.chatApp)) {
      var env = conEnv();
      ['nook', 'openWebUI', 'chatApp'].forEach(function (h) {
        if (!mi.homes[h]) return;
        var r = CON.make(S.console, Object.assign({}, env, { home: CON_HOME[h], homeFiles: C.homeFilesFor(plan, CON_HOME[h]) }));
        if (!r.missing) sizes[h] = r.made.sizes;
      });
    }
    function conLine(h, text) { return sizes[h] ? text(sizes[h]) : 'No Console yet. The folder is made without it, and its steps say so.'; }
    // a Console written elsewhere: one file for each home, kept as given, saved whatever its length, except
    // in the Nook, whose box holds at most C.NOOK_CONSOLE_MAX characters of it
    if (own !== null) ['nook', 'openWebUI', 'chatApp'].forEach(function (h) { sizes[h] = 'own'; });
    function ownLine(file) { return file + ': ' + OWN_CARD + ', ' + plural(own, 'character', 'characters') + '.'; }
    function fits(z, file, words) { return z.count > z.limit ? C.tooLongLine(file, z.limit) : words; }
    function nookFits(text, file, words, line) { return C.nookConsoleOver(text) ? line(file, C.NOOK_CONSOLE_MAX) : words; }
    $('mi-nook-console').textContent = conLine('nook', function (z) { return z === 'own' ? nookFits(S.console.own.text, 'memory/console.md', ownLine('memory/console.md'), C.ownTooLongLine) : nookFits(z[0].text, 'memory/console.md', 'memory/console.md: the Console, ' + plural(z[0].count, 'character', 'characters') + '.', C.tooLongLine); });
    $('mi-owui-console').textContent = conLine('openWebUI', function (z) { return z === 'own' ? ownLine('System prompt.txt') : fits(z[0], 'System prompt.txt', 'System prompt.txt: the Console, ' + plural(z[0].count, 'character', 'characters') + '.'); });
    $('mi-chat-console').textContent = conLine('chatApp', function (z) {
      if (z === 'own') return ownLine(C.OWN_CHAT_FILE) + ' ' + C.ownFits(own);
      if (z[2].count > z[2].limit && z[1].count > z[1].limit) return C.tooLongLine('Console (1500).txt', 1500) + ' ' + C.tooLongLine('Console (5000).txt', 5000);
      if (z[2].count > z[2].limit) return 'Console (5000).txt (' + plural(z[1].count, 'character', 'characters') + '). ' + C.tooLongLine('Console (1500).txt', 1500);
      return 'Console (1500).txt (' + plural(z[2].count, 'character', 'characters') + ') and Console (5000).txt (' + plural(z[1].count, 'character', 'characters') + ').'; });
    $('mi-tail-count').textContent = 'Chamber/Tail.md: ' + plural(n.tail.messages, 'message', 'messages') + ', from ' +
      plural(n.tail.conversations, 'conversation', 'conversations') + ', ' + C.dateRange(n.tail.first, n.tail.last, tz) + '.';
    $('mi-owui-count').textContent = 'conversations-for-open-webui.json: ' + plural(n.openWebUI.chats, 'chat', 'chats') + ', ' +
      plural(n.openWebUI.messages, 'message', 'messages') + '.' + (n.openWebUI.notes ? ' Left-out messages are not in it.' : '');
    $('mi-nook-count').textContent = 'Chamber/library/: ' + plural(n.nook.volumes, 'volume', 'volumes') + ', ' + plural(n.nook.files, 'file', 'files') + ' in all.' +
      (n.nook.remade ? ' Made again at about 10,000 characters a volume; the Library\'s own volumes are about ' + C.fmtNum(S.library.volumeSize) + '.' : ' The same volumes as Library/.');
    // the Going further documents in each home's folder
    var fl = has.further || [];
    [['mi-nook-further', 'Chamber/'], ['mi-owui-further', 'Going further/'], ['mi-chat-further', 'Going further/']].forEach(function (x) {
      $(x[0]).hidden = !fl.length;
      $(x[0]).textContent = fl.length ? gfFill(GF_MI_NOOK, { LIST: listAnd(fl.map(function (f) { return x[1] + f; })) }) : '';
    });
    $('mi-nook-answer').hidden = !has.answer;
    $('mi-nook-answer-path').hidden = !has.answer;
    // each card in everyday words; the paths and sizes are folded under More about this folder
    var who = atStart(ai || 'your AI');
    $('mi-nook-label').textContent = who + '\'s saved conversations, as files the Nook can open';
    $('mi-owui-label').textContent = who + '\'s saved conversations, as chats to import';
    // the label and the box agree: when there are fewer messages than the box asks for, it says so
    $('mi-tail-label').textContent = n.tail.messages < mi.tailMessages ? TAIL_FEWER.replace('{N}', function () { return C.fmtNum(n.tail.messages); }).replace('{ASKED}', function () { return C.fmtNum(mi.tailMessages); })
      : 'The last ' + plural(n.tail.messages, 'message', 'messages');
    $('mi-nook-answer').textContent = who + '\'s answer to the question';
    function says(h, sz) {
      if (!sz) return 'No Console yet. The folder is made without it, and its steps say so.';
      // over a limit the page knows: said on the card, and saved anyway
      if (sz === 'own') return h !== 'chatApp' || own <= 1500 ? OWN_SAYS : own <= 5000 ? OWN_SAYS + ' ' + OWN_SAYS_5000 : OWN_SAYS + ' ' + OWN_SAYS_OVER;
      var over = h === 'chatApp' ? sz[1].count > sz[1].limit : sz[0].count > sz[0].limit;
      if (over) return 'The Console does not fit. Shorter answers, a shorter name or shorter edits are needed.';
      return h === 'chatApp' ? (sz[2].count > sz[2].limit ? 'The Console, for the paid plans only. It is too long for the free plan.' : 'The Console, in two sizes.')
        // a whole item, like the chat app's: what the Console is for in that home
        : h === 'openWebUI' ? 'The Console, for the system prompt.' : 'The Console, as a memory file.';
    }
    $('mi-nook-says').textContent = says('nook', sizes.nook);
    $('mi-owui-says').textContent = says('openWebUI', sizes.openWebUI);
    $('mi-chat-says').textContent = says('chatApp', sizes.chatApp);
  }

  function setMoving(k, v) {
    S.movingIn[k] = v;
    if (k === 'tailMessages') S.movingCounts = null;
    renderMoving();
    updateSummary();
  }

  /* A home ticked in Moving in. When the Console's "Where will the Console go?" is still Not chosen yet, it takes the
     first home ticked here. */
  function setHome(h, on) {
    S.movingIn.homes[h] = on; S.homesTouched = true;
    $('mi-done').hidden = true; markSteps();
    renderMoving();
    updateSummary();
  }

  /* After Save the folder: what was saved for each home, and each home's steps, the same words as its Steps.txt. */
  function renderMovingDone(f) {
    var homes = ['chatApp', 'openWebUI', 'nook'].filter(function (h) { return f.record.movingIn.made[h]; });
    $('mi-done-file').textContent = savedAs(SAVED_AS_INSIDE, f);
    var list = $('mi-done-list'), box = $('mi-done-homes');
    list.textContent = ''; box.textContent = '';
    homes.forEach(function (h) {
      var folder = C.HOME_FOLDERS[h], files = f.record.movingIn.made[h].files;
      var walk = files.indexOf(folder + 'Walk.html') >= 0;
      list.appendChild(el('li', null, [HOME_TITLES[h] + ': ' + plural(files.length, 'file', 'files') + ', in ' + folder,
        walk ? el('p', { cls: 'mi-walk', text: WALK_DONE.replace('{FOLDER}', function () { return folder; }).replace('{AI}', function () { return f.record.names.being; }) }) : null]));
      var steps = f.files.filter(function (x) { return x.name === f.folder + '/' + folder + 'Steps.txt'; })[0];
      var pre = el('pre', { cls: 'mi-steps', id: 'mi-steps-' + h, tabindex: '0', hidden: true, text: steps ? steps.data : '' });
      var btn = el('button', { type: 'button', cls: 'button', 'aria-expanded': 'false', 'aria-controls': 'mi-steps-' + h, 'data-home': h, text: 'Show the steps for ' + HOME_NAMES[h] });
      btn.addEventListener('click', function () {
        pre.hidden = !pre.hidden;
        btn.setAttribute('aria-expanded', pre.hidden ? 'false' : 'true');
        btn.textContent = (pre.hidden ? 'Show the steps for ' : 'Hide the steps for ') + HOME_NAMES[h];
      });
      box.appendChild(el('div', { cls: 'mi-home-done' }, [el('div', { cls: 'row' }, [btn]), pre]));
    });
    if (!homes.length) list.appendChild(el('li', { text: 'No home is selected, so no home folder was made.' }));
    $('mi-done').hidden = false; markSteps();
    $('mi-done').focus();
  }

  /* ------------------------------------------------------------ work not yet in a saved folder */

  /* "Saved" and "unsaved" are one comparison, made from the very records a save writes. recordNow()
     runs the save's own folderFiles() with what is on screen now and takes from the folder it would write: the
     kit-record.json, every file that opening the folder reads back (C.readBack: the pasted text, a Console written
     elsewhere, the other documents for the AI, Going further's going-further.json, a Life Map made the earlier way)
     and Console/console.json and passport.json. Each is flattened to its fields (a path and a value), and any field
     that differs from the last save, or from the folder or file just opened (S.savedRecord), is unsaved, removals
     included. Nothing is listed by hand, so a field a save writes cannot be missed.
     Left out, because they change with no change on screen:
     - the day of saving: kit-record.json's madeOn, its console part's saved.madeOn, the madeOn of console.json and of
       passport.json, and the month of the move in console.json's known facts. The comparison makes every folder as on
       one fixed day (SAME_DAY), so these are always equal.
     - given[].sha256 in kit-record.json: the export's fingerprint, made in the background after the file opens.
     - folderId in kit-record.json: the folder's own id, made once from that fingerprint and the AI's name, then kept
       from save to save. No control sets it.
     The pasted text is compared on its own (notes), as before: it is asked about by its own question.
     It is made when asked for, not on every key: before leaving, before work is replaced, and when the summary
     refreshes while a saved card is up. While the example is open, the person's own work, kept aside for its Close,
     is what counts: it is compared once, when the example opens, since it cannot change until then. */
  var SAME_DAY = new Date(2000, 0, 3, 12, 0, 0);
  var CONSOLE_JSON = CON.CONSOLE_JSON;
  function flatten(path, v, out) {
    if (v && typeof v === 'object') {
      var keys = Object.keys(v);
      if (!keys.length) out[path] = Array.isArray(v) ? '[]' : '{}';
      keys.forEach(function (k) { flatten(path + '.' + k, v[k], out); });
    } else out[path] = JSON.stringify(v === undefined ? null : v);
  }
  /* The records of a folder made by folderFiles(): {flat: {path: value}, rec: kit-record.json, gf: going-further.json,
     notes: [custom instructions, saved memories]} */
  function savedRecords(f) {
    var at = {}, flat = {}, pre = f.folder + '/';
    f.files.forEach(function (x) { if (x.name.indexOf(pre) === 0 && typeof x.data === 'string') at[x.name.slice(pre.length)] = x.data; });
    var rec = JSON.parse(at['kit-record.json']), back = C.readBack(rec, Object.keys(at));
    var cmp = JSON.parse(at['kit-record.json']);
    (cmp.given || []).forEach(function (g) { g.sha256 = null; });
    cmp.folderId = null;
    delete cmp.savedByHand; // the pasted text: compared as notes, below
    // a stage the folder holds nothing of opens as a new one: it is compared as the record a new one writes
    if (!cmp.console) cmp.console = Object.assign(CON.record(CON.newState()), { saved: null });
    if (typeof at[GF.RECORD_FILE] !== 'string') at[GF.RECORD_FILE] = GF.recordJson(GF.newState(), f.library);
    flatten('kit-record.json', cmp, flat);
    var gf = null;
    back.files.filter(function (n) { return n !== GF.RECORD_FILE; }).concat([GF.RECORD_FILE], back.oldLifeMap, [CONSOLE_JSON, CON.PASSPORT_JSON]).forEach(function (n) {
      if (typeof at[n] !== 'string') return;
      var j = null;
      if (/\.json$/.test(n)) { try { j = JSON.parse(at[n]); } catch (e) { j = null; } }
      if (j && typeof j === 'object') flatten(n, j, flat); else flat[n] = at[n];
      if (n === GF.RECORD_FILE) gf = j;
    });
    var notes = ['customInstructions', 'savedMemories'].map(function (k) { return typeof back.hand[k] === 'string' && typeof at[back.hand[k]] === 'string' ? at[back.hand[k]] : ''; });
    return { flat: flat, rec: rec, gf: gf, notes: notes };
  }
  function recordNow(o) {
    o = Object.assign({}, o || libOptions(), { date: SAME_DAY });
    if (!o.addOn) { o.has = hasNow(); o.addOn = libOptions().addOn; }
    return savedRecords(C.folderFiles(o));
  }
  /* Which part of the words a field belongs to, and whether it is set by a choice on screen (true) or follows from one
     (false). Only when no field set by a choice differs are the parts of the fields that follow named. The first that
     matches is the one; a field that matches none follows the choice of conversations. */
  var PARTS = [
    [/^Going further\/going-further\.json\.docs\.[^.]+\.(replies|replyMadeFrom|replyMadeBy)(\.|$)/, 'partReplies', true],
    [/^Going further\/going-further\.json\.docs\.[^.]+\.at$/, 'partFurther', true],
    [/^Going further\/going-further\.json\.docs\.[^.]+\.(check|name)(\.|$)/, 'partFurtherDocs', false],
    [/^Going further\/going-further\.json\.docs\./, 'partFurtherDocs', true],
    [/^Going further\/going-further\.json\.skipped$/, 'partFurther', true],
    [/^Going further\/|^kit-record\.json\.(goingFurther|lifeMap)(\.|$)|^Life Map\//, 'partFurther', false],
    [/^kit-record\.json\.console\.edits(\.|$)/, 'partEdits', true],
    [/^kit-record\.json\.console\.fields(\.|$)/, 'partFields', true],
    [/^kit-record\.json\.console\.(mode|own)(\.|$)|^Console\/Console\.md$/, 'partMode', true],
    [/^kit-record\.json\.console\.docs(\.|$)|^Their own writings\//, 'partDocs', true],
    [/^kit-record\.json\.console\.saved(\.|$)|^Console\/console\.json(\.|$)|^passport\.json(\.|$)/, 'partConsole', false],
    [/^kit-record\.json\.console(\.|$)/, 'partConsole', true],
    [/^kit-record\.json\.(leftOut|cuts)(\.|$)/, 'partCuts', true],
    [/^kit-record\.json\.branches(\.|$)/, 'partBranches', true],
    [/^kit-record\.json\.(names|namesGiven)(\.|$)/, 'partNames', true],
    [/^kit-record\.json\.includeHidden$/, 'partHidden', true],
    [/^kit-record\.json\.movingIn\.made(\.|$)/, 'partHomes', false],
    [/^kit-record\.json\.movingIn(\.|$)/, 'partHomes', true],
    [/^kit-record\.json\.checklist(\.|$)/, 'partTicks', true],
    [/^kit-record\.json\.(chosen|volumeSize|timeZone)(\.|$)/, 'partChosen', true]
  ];
  function partOf(k) {
    for (var i = 0; i < PARTS.length; i++) if (PARTS[i][0].test(k)) return [PARTS[i][1], PARTS[i][2]];
    return ['partChosen', false];
  }
  /* The items of a part that can be counted, each as one string, by its own key. */
  function itemsOf(r, part) {
    var out = {}, c = (r.rec && r.rec.console) || {}, docs = (r.gf && r.gf.docs) || {};
    if (part === 'partReplies') Object.keys(docs).forEach(function (id) { (docs[id].replies || []).forEach(function (x, i) { out[id + i] = JSON.stringify([x, (docs[id].replyMadeFrom || [])[i], (docs[id].replyMadeBy || [])[i]]); }); });
    else if (part === 'partFurtherDocs') Object.keys(docs).forEach(function (id) { var d = Object.assign({}, docs[id]); delete d.replies; delete d.replyMadeFrom; delete d.replyMadeBy; delete d.at; out[id] = JSON.stringify(d); });
    else if (part === 'partEdits') Object.keys(c.edits || {}).forEach(function (k) { out[k] = JSON.stringify(c.edits[k]); });
    else if (part === 'partFields') Object.keys(c.fields || {}).forEach(function (k) { out[k] = JSON.stringify(c.fields[k]); });
    else if (part === 'partDocs') (c.docs || []).forEach(function (d) { out[JSON.stringify(d)] = '1'; });
    else if (part === 'partCuts') ((r.rec && r.rec.leftOut) || []).concat((r.rec && r.rec.cuts) || []).forEach(function (x) { out[JSON.stringify(x)] = '1'; });
    else if (part === 'partBranches') Object.keys((r.rec && r.rec.branches) || {}).forEach(function (k) { out[k] = JSON.stringify(r.rec.branches[k]); });
    return out;
  }
  /* How many of the items in two maps differ: added, removed or changed; at least one, since the part differs. */
  function differ(a, b) {
    var keys = {}, m = 0; Object.keys(a).concat(Object.keys(b)).forEach(function (k) { keys[k] = true; });
    Object.keys(keys).forEach(function (k) { if (a[k] !== b[k]) m++; });
    return Math.max(1, m);
  }
  /* What differs between the records now and the ones saved: {parts (each named in the existing words), notes} */
  function unsavedOf(now, was) {
    var parts = [];
    if (!was) return { parts: parts, notes: false };
    var keys = {}, set = {}, follows = {};
    Object.keys(now.flat).concat(Object.keys(was.flat)).forEach(function (k) { keys[k] = true; });
    Object.keys(keys).forEach(function (k) {
      if (now.flat[k] === was.flat[k]) return;
      var p = partOf(k);
      (p[1] ? set : follows)[p[0]] = true;
    });
    var on = Object.keys(set).length ? set : follows;
    var n = function (part) { return differ(itemsOf(now, part), itemsOf(was, part)); };
    if (on.partReplies) parts.push(plural(n('partReplies'), 'reply in Going further', 'replies in Going further'));
    if (on.partFurtherDocs) parts.push(plural(n('partFurtherDocs'), 'Going further document', 'Going further documents'));
    // the batch shown, Skip and what follows from Going further's record have no words of their own here
    else if (on.partFurther) parts.push('Going further');
    if (on.partConsole) parts.push('the Console');
    if (on.partEdits) parts.push(plural(n('partEdits'), 'edit', 'edits') + ' to the Console');
    if (on.partFields) parts.push(plural(n('partFields'), 'answer', 'answers') + ' on the Passport');
    // where a Console written elsewhere came from is part of "the Console you already have"
    if (on.partMode) parts.push('the Console you already have');
    if (on.partDocs) parts.push(plural(n('partDocs'), 'other document', 'other documents'));
    if (on.partCuts) parts.push(plural(n('partCuts'), 'cut', 'cuts'));
    if (on.partBranches) parts.push(plural(n('partBranches'), 'branch choice', 'branch choices'));
    // the volume size, the time zone and what follows in the Library have no words of their own here: they change
    // what the Library holds, as the choice of conversations does
    if (on.partChosen) parts.push('the choice of conversations');
    if (on.partNames) parts.push('the names');
    if (on.partHidden) parts.push('the choice of hidden messages');
    if (on.partHomes) parts.push('the choice of homes');
    if (on.partTicks) parts.push('the checklist');
    return { parts: parts, notes: now.notes.join('\u0000') !== was.notes.join('\u0000') };
  }
  /* The record a folder holds: rec, with the pasted text that went into a saved folder (none for a file just opened). */
  function markSaved(rec) {
    rec = rec || recordNow();
    S.savedRecord = Object.assign({}, rec, { notes: S.savedNotes ? [S.savedNotes.ci || '', S.savedNotes.mem || ''] : ['', ''] });
  }
  /* A chat pasted or changed here exists nowhere else until a folder holding it is saved. */
  var freshPastes = new WeakSet();
  function pastesUnsaved(loaded) { return loaded ? loaded.given.filter(function (g) { return freshPastes.has(g.blob); }).length : 0; }
  function unsavedParts() {
    if (S.example) return S.example.unsaved;
    var u = unsavedOf(recordNow(), S.savedRecord), n = pastesUnsaved(S.loaded);
    if (n) u.parts.unshift(plural(n, 'pasted chat', 'pasted chats'));
    return u;
  }
  /* Is anything here not in a saved folder? For the leave-page warning. */
  function unsavedNow() { var u = unsavedParts(); return !!(u.parts.length || u.notes); }
  /* One line naming the work that would be lost, or '' when there is none, or it is all in a saved folder. */
  function unsavedLine() {
    // with no history open, opening one keeps the names, ticks and notes typed so far: nothing is replaced
    if (!S.loaded && !S.pendingRestore && !S.example) return '';
    var u = unsavedParts();
    if (!u.parts.length) return '';
    return 'Not in a saved folder: ' + listAnd(u.parts) + '. Opening the new file replaces ' + (u.parts.length === 1 ? 'it' : 'them') + '.';
  }
  /* The receipts of an earlier save: the saved cards, the steps shown, the step mark and the lines naming
     the ZIP. They go when what is here is no longer what was saved, and when another history opens. */
  function clearReceipts() {
    clearDone();
    $('mi-done').hidden = true; $('mi-done-file').textContent = ''; $('mi-done-list').textContent = ''; $('mi-done-homes').textContent = '';
    ['save-status', 'save-status-early', 'save-status-moving', 'save-status-further', 'save-status-console'].forEach(function (id) { if ($(id).textContent.indexOf(SAVED_START) === 0) $(id).textContent = ''; });
    markSteps();
  }
  // the comparison is made only while a receipt is up: with none, there is nothing to clear
  function receiptsUp() {
    return !$('done').hidden || !$('mi-done').hidden || ['save-status', 'save-status-early', 'save-status-moving', 'save-status-further', 'save-status-console'].some(function (id) { return $(id).textContent.indexOf(SAVED_START) === 0; });
  }
  function syncReceipts() {
    if (S.example || !S.savedRecord || !receiptsUp()) return;
    if (unsavedNow()) clearReceipts();
  }
  function listAnd(a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]; }
  /* Asks before work is replaced. Resolves true to go on. */
  function askReplace(openWords, words) {
    var line = words === undefined ? unsavedLine() : words;
    if (!line) return Promise.resolve(true);
    var d = $('ask-replace');
    $('ask-replace-line').textContent = line;
    $('ask-open').textContent = openWords || 'Open the new file';
    return new Promise(function (resolve) {
      // Escape closes the dialog too: that keeps what is open, and leaves no answer waiting
      function done(v) { $('ask-keep').removeEventListener('click', keep); $('ask-open').removeEventListener('click', go); d.removeEventListener('close', esc); if (d.open) d.close(); resolve(v); }
      function keep() { done(false); }
      function go() { done(true); }
      function esc() { done(false); }
      $('ask-keep').addEventListener('click', keep);
      $('ask-open').addEventListener('click', go);
      d.addEventListener('close', esc);
      if (d.showModal) d.showModal(); else d.open = true;
    });
  }

  /* ------------------------------------------------------------ loading */

  async function loadFiles(files, restoreRecord) {
    showAlert('');
    var status = $('load-status');
    files = Array.prototype.slice.call(files || []);
    if (!files.length) return false;
    // a chat saved as text is marked by hand, one at a time
    var texts = files.filter(function (f) { return TEXT_FILE.test(f.name); });
    if (texts.length) {
      if (files.length === 1) { await pasteFromFile(files[0]); return false; }
      showAlert('Text files are opened one at a time, with Paste a chat.', !!S.loaded);
      return false;
    }
    var before = status.textContent;
    // a saved folder waiting for its export opens only once every file it was made from is matched by
    // name, size and fingerprint; until then nothing on screen changes and saving stays off
    if (!restoreRecord && !S.loadingExample && !S.loaded && S.pendingRestore && fingerprinted(S.pendingRestore)) {
      var w = await matchWaiting(S.pendingRestore, files);
      if (w.files) return loadFiles(w.files, S.pendingRestore);
      if (w.saved) { status.textContent = before; openSaved(files[0]); return false; }
      var wl = (w.wrong ? 'This is not the same export file that this folder was made from. ' : '') + 'The saved folder is still waiting for its export: ' + givenList(w.missing.length ? w.missing : S.pendingRestore.given) + '.';
      status.textContent = wl;
      showAlert(wl);
      syncSaveOff();
      return false;
    }
    status.textContent = 'Reading ' + fileList(files);
    await tick();
    var loaded;
    try {
      loaded = await C.loadExport(files, async function (step, name) {
        status.textContent = step === 'zip' ? 'Reading the ZIP file' : 'Reading ' + name;
        await tick();
      });
    } catch (e) {
      if (e && e.savedFolder) { status.textContent = before; openSaved(files[0]); return false; }
      // the export that was open stays open
      status.textContent = before;
      showAlert(notReadLine(fileList(files), plainError(e)), !!S.loaded);
      return false;
    }
    // a file read well still asks before it replaces work that is not in a saved folder
    if (!restoreRecord && !S.loadingExample && !(await askReplace('Open the new file'))) {
      status.textContent = before;
      showAlert(S.loadedName ? S.loadedName + ' is still open. Nothing was changed.' : 'Nothing was changed.', true);
      return false;
    }
    // A change of history starts clean: the names, pasted text and ticks of the history that was open stay
    // with it (in its saved folder), and pasted text not in a saved folder is asked about first. Notes prepared before
    // any history was open are kept for the first one. The example's own names are left behind with it, and the
    // person's notes from before it come back.
    var fromExample = S.example && !S.loadingExample ? S.example : null;
    var own = fromExample ? fromExample.form : { ci: $('ta-ci').value, mem: $('ta-mem').value };
    var changeOfHistory = !restoreRecord && !S.loadingExample && !!(fromExample ? fromExample.state.loaded : S.loaded);
    if (changeOfHistory && (own.ci || own.mem) && !(S.savedNotes && own.ci === S.savedNotes.ci && own.mem === S.savedNotes.mem) &&
        typeof window.confirm === 'function' && !window.confirm('The paste boxes hold text that is not in ' + fileList(files) + '. Opening it replaces that text.')) {
      status.textContent = before;
      showAlert(S.loadedName ? S.loadedName + ' is still open. Nothing was changed.' : 'Nothing was changed.', true);
      return false;
    }
    if (fromExample) {
      S.example = null; showExampleBar(false);
      $('ta-ci').value = own.ci; $('ta-mem').value = own.mem; $('paste-note').textContent = own.pasteNote || '';
      document.querySelectorAll('.checklist input[type=checkbox]').forEach(function (b) { b.checked = !!own.checklist[b.getAttribute('data-key')]; });
      setNames(own.being, own.steward);
    }
    if (changeOfHistory) {
      setNames('', '');
      $('ta-ci').value = ''; $('ta-mem').value = ''; $('paste-note').textContent = '';
      document.querySelectorAll('.checklist input[type=checkbox]').forEach(function (b) { b.checked = false; });
      S.savedNotes = null;
    }
    // a newly opened history starts with hidden messages left out; a saved folder brings back its own choice
    if (!restoreRecord) $('include-hidden').checked = false;
    S.loaded = loaded;
    S.loadedName = fileList(files);
    S.hashes = {};
    S.chosen = {}; S.choices = {}; S.cuts = {}; S.searchIndex = null; S.library = null; S.shown = PAGE;
    S.timeZone = null; S.rangeStart = null; S.cutOpen = null; S.folderId = null;
    S.filters = noFilters(); syncFilterControls(true); clearBadDates();
    S.movingIn = C.cleanMovingIn(null); S.movingCounts = null; S.homeCarried = null; S.homesTouched = false; S.homeChosen = false; syncMovingControls();
    S.further = GF.newState(); S.oldLifeMap = null; gfReset();
    S.console = CON.newState(); conReset();
    markSaved();
    clearReceipts();
    showAlert('');
    // a new Library starts with nothing chosen; a file with one conversation has it chosen
    if (loaded.conversations.length === 1) S.chosen[loaded.conversations[0].key] = true;
    markSaved(); // a file just opened holds no unsaved work, its one conversation chosen included
    // the short result under "What was found" says what the file is; the status line stays for progress and notes
    var said = '';
    status.textContent = said;
    renderReport();
    var restore = restoreRecord || S.pendingRestore;
    var waiting = !restoreRecord && !!S.pendingRestore;
    S.pendingRestore = null;
    $('paste-note').textContent = !restore && !S.example && ($('ta-ci').value || $('ta-mem').value)
      ? 'The pasted text above will be saved into the folder for ' + S.loadedName + '.' : '';
    renderList();
    clearLibraryResult();
    syncSaveOff();
    // the fingerprints belong to this export, wherever the screen is when they finish
    loaded.hashing = hashGiven(loaded, said);
    S.hashing = loaded.hashing;
    if (!restore && !S.loadingExample) showFound();
    if (restore) {
      await loaded.hashing;
      if (S.loaded !== loaded) return true;
      var check = C.sameOriginal(restore, loaded);
      // the same files given in another order are read again in the folder's order, so each
      // conversation gets the number it had when the choices were saved
      var order = check.same ? C.recordedOrder(restore, loaded) : null;
      if (order && order.some(function (x, i) { return x !== i; })) return loadFiles(order.map(function (i) { return loaded.given[i].blob; }), restore);
      if (check.same) applyRestore(restore);
      else {
        var msg = check.checked ? 'This is not the same export file that this folder was made from. The saved choices were not applied.'
          : 'The saved folder holds no fingerprint of its export. The saved choices were not applied.';
        // a wrong pick keeps the folder waiting for its own export
        if (waiting && check.checked) {
          S.pendingRestore = restore;
          msg += ' The saved folder is still waiting for its export: ' + restore.given.map(function (g) { return g.name + ' (' + fmtBytes(g.size) + ')'; }).join(', ') + '.';
        }
        status.textContent = msg;
        showAlert(msg);
      }
      renderList();
    }
    return true;
  }

  function showFound() { var rep = $('report'); if (rep.scrollIntoView) rep.scrollIntoView({ block: 'start' }); }
  function givenList(list) { return list.map(function (g) { return g.name + ' (' + fmtBytes(g.size) + ')'; }).join(', '); }
  function fingerprinted(record) { return (record.given || []).length > 0 && record.given.every(function (g) { return !!g.sha256; }); }
  var knownSha = typeof WeakMap === 'function' ? new WeakMap() : null;
  async function fingerprintOf(blob) {
    if (knownSha && knownSha.has(blob)) return knownSha.get(blob);
    var status = $('load-status'), base = status.textContent, lastPct = -1;
    var sha = await C.sha256Blob(blob, async function (done, total) {
      var pct = Math.floor(done * 100 / total);
      if (pct !== lastPct) { lastPct = pct; status.textContent = 'Making a fingerprint of the file: ' + pct + '%'; }
      await tick();
    });
    status.textContent = base;
    if (knownSha) knownSha.set(blob, sha);
    return sha;
  }
  /* The files a waiting saved folder was made from, in its recorded order, from the files it holds itself
     (record.__held, each matched by fingerprint when the folder was opened) and those chosen now: {files} when every
     one is matched; otherwise {missing, wrong}, with matched choices kept for the next pick. {saved} when the one
     file chosen is itself a saved folder. */
  async function matchWaiting(record, files, fromFolder) {
    var rec = record.given, held = record.__held || [];
    var cands = [], foreign = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i], sha = await fingerprintOf(f), name = (f && f.name) || 'export';
      if (rec.some(function (g) { return g.name === name && g.size === f.size && g.sha256 === sha; })) cands.push({ blob: f, name: name, size: f.size, sha256: sha });
      else foreign++;
    }
    cands = cands.concat(held);
    var used = {}, out = [], missing = [];
    rec.forEach(function (g) {
      var at = -1;
      for (var j = 0; j < cands.length && at < 0; j++) if (!used[j] && cands[j].name === g.name && cands[j].size === g.size && cands[j].sha256 === g.sha256) at = j;
      if (at < 0) missing.push(g); else { used[at] = true; out.push(cands[at].blob); }
    });
    if (!missing.length && !foreign) return { files: out };
    if (foreign && files.length === 1 && !fromFolder) {
      try { await C.readSavedFolder(files[0]); return { saved: true }; } catch (e) { /* not a saved folder */ }
    }
    // the files matched so far wait with the folder
    Object.defineProperty(record, '__held', { value: cands.filter(function (c, j) { return used[j]; }), enumerable: false, configurable: true });
    return { missing: missing, wrong: foreign > 0 };
  }

  async function hashGiven(loaded, base) {
    var status = $('load-status');
    loaded.hashes = [];
    for (var i = 0; i < loaded.given.length; i++) {
      var g = loaded.given[i];
      var lastPct = -1;
      var sha = knownSha && knownSha.has(g.blob) ? knownSha.get(g.blob) : await C.sha256Blob(g.blob, async function (done, total) {
        var pct = Math.floor(done * 100 / total);
        if (pct !== lastPct && S.loaded === loaded) { lastPct = pct; status.textContent = (base ? base + ' ' : '') + 'Making a fingerprint of the file: ' + pct + '%'; }
        await tick();
      });
      loaded.hashes[i] = sha;
      if (S.loaded === loaded) S.hashes[g.name] = sha;
    }
    if (S.loaded === loaded && /Making a fingerprint/.test(status.textContent)) status.textContent = base;
  }

  /* The short result: what the file is, how many conversations, which dates, how many messages from each side.
     Everything else waits under "More about this file". */
  function shortLines(r) {
    var kind = { chatgpt: 'A ChatGPT chat file.', claude: 'A Claude chat file.', grok: 'A Grok chat file.', pasted: r.conversations > 1 ? 'Pasted chats.' : 'A pasted chat.', gemini: r.gemini && r.gemini.files > 1 ? C.fmtNum(r.gemini.files) + ' Gemini activity files, put together.' : 'A Gemini activity file.', openwebui: 'An Open WebUI chat file.' }[r.format] || 'A chat file with ' + r.formatLabel + '.';
    var span = r.first === null || r.first === undefined ? ', with no dates recorded.' : C.fmtDate(r.first, zone()) === C.fmtDate(r.last, zone()) ? ', on ' + C.fmtDate(r.first, zone()) + '.' : ', from ' + C.fmtDate(r.first, zone()) + ' to ' + C.fmtDate(r.last, zone()) + '.';
    // several files from one app, or from more than one: all of them were read
    var made = C.pastedFiles(S.loaded).filter(Boolean).length, n = r.given.length - made - r.noChatsIn.length;
    if (n + made > 1 && r.format !== 'gemini' && r.format !== 'pasted') kind = made || r.format === 'mixed' ? 'Put together: ' + r.formatLabel + '.' : C.fmtNum(n) + kind.replace(/^An? /, ' ').replace(/file\.$/, 'files, put together.');
    var out = [kind, plural(r.conversations, 'conversation', 'conversations') + span,
      'Messages from you: ' + C.fmtNum(r.stewardMessages) + '. Messages from your AI: ' + C.fmtNum(r.beingMessages) + '.'];
    if (r.gemini) {
      var g = r.gemini, one = g.files === 1;
      if (g.files > 1 && g.more) out.push('Putting the files together adds ' + plural(g.more, 'reply', 'replies') + '.');
      if (g.noReply) out.push(C.fmtNum(g.noReply) + ' of your messages ' + (g.noReply === 1 ? 'has' : 'have') + ' no reply in ' + (one ? 'this file. Another Google download may hold more.' : 'these files.'));
      if (g.unread) out.push('This page could not read ' + plural(g.unread, 'entry. It is', 'entries. They are') + ' missing from the list.');
      out.push('Google does not say where one chat ends and the next begins. This page starts a new conversation after a gap of an hour or more, or when the Gem or notebook changes.');
      if (g.gems.length) out.push((g.gems.length === 1 ? 'A Gem was used: ' : 'Gems were used: ') + g.gems.slice(0, 6).join(', ') + (g.gems.length > 6 ? ' and ' + C.fmtNum(g.gems.length - 6) + ' more' : '') + '. To see only ' + (g.gems.length === 1 ? 'its' : 'their') + ' chats, open More filters in The Library.');
    }
    if (r.gemini && r.zipOthers.some(function (z) { return !/gemini/i.test(z.name); })) out.push('The Google download also holds files that are not from Gemini. The saved folder keeps the download whole, so keep that folder private.');
    if (r.sameTwice) out.push(plural(r.sameTwice, 'conversation was', 'conversations were') + ' in more than one file, and ' + (r.sameTwice === 1 ? 'is' : 'are') + ' listed once.');
    if (r.grown) out.push(plural(r.grown, 'conversation goes', 'conversations go') + ' on longer in one of the files. The longer ' + (r.grown === 1 ? 'one is' : 'ones are') + ' listed.');
    r.noChatsIn.forEach(function (n) { out.push('No chats were added from ' + n + '. The Claude file with your chats has a name that starts with "conversations".'); });
    if (r.missingNumbered.length) out.push('Numbered files not given: ' + r.missingNumbered.join(', ') + '.');
    return out;
  }

  function renderReport() {
    var r = C.summarise(S.loaded);
    var short = $('report-short');
    short.textContent = '';
    shortLines(r).forEach(function (l) { short.appendChild(el('p', { text: l })); });
    $('report-more').open = false;
    $('report-more-words').textContent = r.given.length > 1 ? 'More about these files' : 'More about this file';
    $('add-file').hidden = $('paste-more').hidden = !!S.loadingExample || !!S.example;
    var dl = $('report-list');
    dl.textContent = '';
    function row(k, v) { dl.appendChild(el('dt', { text: k })); dl.appendChild(el('dd', { text: v })); }
    row('Kind', r.formatLabel);
    row('Given', r.given.map(function (g) { return g.name + ' (' + fmtBytes(g.size) + ')'; }).join(', '));
    row('Files read', r.readFiles.join(', '));
    if (r.missingNumbered.length) row('Numbered files not given', r.missingNumbered.join(', '));
    row('Conversations', C.fmtNum(r.conversations) + (r.emptyConversations ? ', ' + C.fmtNum(r.emptyConversations) + ' with no messages' : ''));
    if (r.sameTwice) row('Given twice', plural(r.sameTwice, 'conversation was in two of the files given, the same in both, and is listed once', 'conversations were in two of the files given, the same in both, and are listed once'));
    if (r.grown) row('Given twice, longer in one', plural(r.grown, 'conversation goes on longer in one of the files given, and the longer one is listed', 'conversations go on longer in one of the files given, and the longer ones are listed'));
    if (r.gemini && r.gemini.activity) row('Other things Google lists', plural(r.gemini.activity, 'entry, such as a canvas made', 'entries, such as a canvas made'));
    if (r.gemini && r.gemini.twoReplies) row('Messages with two different replies', C.fmtNum(r.gemini.twoReplies) + '. The longer is shown; the other is with the hidden messages.');
    if (r.differentTwice) row('Given twice, different', plural(r.differentTwice, 'conversation is in two of the files given, different in each, and both are listed', 'conversations are in two of the files given, different in each, and both are listed'));
    if (r.notConversations) row('Entries that were not conversations', plural(r.notConversations, 'entry was not a conversation and was skipped', 'entries were not conversations and were skipped'));
    row('Dates', C.dateRange(r.first, r.last, zone()));
    row('Messages from you', C.fmtNum(r.stewardMessages));
    row('Messages from your AI', C.fmtNum(r.beingMessages));
    if (r.noWords) row('Messages with no words', C.fmtNum(r.noWords));
    if (r.otherVersionMessages) row('Messages on other versions', C.fmtNum(r.otherVersionMessages));
    row('Conversations with more than one branch', C.fmtNum(r.branched));
    if (r.noTree) row('Chats with no branch record', plural(r.noTree, 'chat had no branch record and was read in the order of its message list', 'chats had no branch record and were read in the order of their message lists'));
    if (r.guessedEnding) row('Chats with no current ending marked', plural(r.guessedEnding, 'chat: the page chose the latest ending', 'chats: the page chose the latest ending'));
    var models = Object.keys(r.models).sort(function (a, b) { return r.models[b] - r.models[a]; });
    row('Model names', models.length ? models.map(function (m) { return m + ' (' + plural(r.models[m], 'conversation', 'conversations') + ')'; }).join(', ') : 'none recorded');
    var hidden = [];
    if (r.hiddenMessages) hidden.push(plural(r.hiddenMessages, 'hidden message', 'hidden messages'));
    if (r.toolMessages) hidden.push(plural(r.toolMessages, 'tool message', 'tool messages'));
    if (r.thinkingMessages) hidden.push(plural(r.thinkingMessages, 'thinking message', 'thinking messages'));
    Object.keys(r.nonText).sort().forEach(function (k) { hidden.push(C.fmtNum(r.nonText[k]) + ' ' + k + (r.nonText[k] === 1 ? '' : ' items')); });
    row('Present but not shown as text', hidden.length ? hidden.join(', ') : 'none found');
    if (r.noTime) row('Messages with no time', plural(r.noTime, 'message', 'messages') + ' with no time in the export. Each keeps its place in its conversation.');
    var box = $('report-others');
    box.textContent = '';
    if (r.zipOthers.length) {
      var total = 0;
      r.zipOthers.forEach(function (z) { total += z.size; });
      var ul = el('ul');
      r.zipOthers.slice(0, 2000).forEach(function (z) { ul.appendChild(el('li', { text: z.name + ' (' + fmtBytes(z.size) + ')' })); });
      if (r.zipOthers.length > 2000) ul.appendChild(el('li', { text: 'and ' + C.fmtNum(r.zipOthers.length - 2000) + ' more' }));
      box.appendChild(el('details', { cls: 'others' }, [
        el('summary', { text: 'Also in the ZIP: ' + plural(r.zipOthers.length, 'file', 'files') + ', ' + fmtBytes(total) }), ul]));
    }
    $('report').hidden = false;
  }

  /* ------------------------------------------------------------ saved folder */

  async function openSaved(file) {
    showAlert('');
    var status = $('load-status');
    var before = status.textContent;
    status.textContent = 'Opening ' + file.name;
    await tick();
    var saved;
    try { saved = await C.readSavedFolder(file); } catch (e) {
      status.textContent = before;
      showAlert(S.loaded ? S.loadedName + ' is still open. Nothing was lost. ' + file.name + ' could not be opened: ' + plainError(e) + '.' : file.name + ' could not be opened. ' + plainError(e) + '.', !!S.loaded);
      return;
    }
    // the originals the folder holds open only when every one it was made from is there, each with its
    // recorded fingerprint; one left out is waited for; one changed means the folder is damaged, and nothing changes
    var waitFor = null;
    if (saved.originals.length && fingerprinted(saved.record)) {
      var w = await matchWaiting(saved.record, saved.originals, true);
      if (w.wrong) {
        status.textContent = before;
        showAlert(S.loaded ? S.loadedName + ' is still open. Nothing was lost. ' + file.name + ' could not be opened: This saved folder could not be read.' : file.name + ' could not be opened. This saved folder could not be read.', !!S.loaded);
        return;
      }
      if (w.files) saved.originals = w.files; else waitFor = w.missing;
    }
    if (!(await askReplace('Open the folder'))) { status.textContent = before; return; }
    // the clerk's replies travel with the record until its export is read
    Object.defineProperty(saved.record, '__lifeMapFiles', { value: saved.lifeMapFiles || {}, enumerable: false });
    Object.defineProperty(saved.record, '__oldLifeMap', { value: saved.oldLifeMap || [], enumerable: false });
    Object.defineProperty(saved.record, '__handMissing', { value: saved.handMissing || 0, enumerable: false });
    var sbh = saved.savedByHand || {};
    var incoming = { ci: sbh.customInstructions || '', mem: sbh.savedMemories || '' };
    var typed = { ci: $('ta-ci').value, mem: $('ta-mem').value };
    if ((typed.ci && typed.ci !== incoming.ci) || (typed.mem && typed.mem !== incoming.mem)) {
      if (typeof window.confirm === 'function' &&
          !window.confirm('The paste boxes hold text that is not in ' + file.name + '. Opening it replaces that text.')) {
        status.textContent = before;
        return;
      }
    }
    // the screen changes only after every question is answered
    if (S.example) { S.example = null; showExampleBar(false); }
    clearReceipts();
    // everything the folder holds replaces what was on screen, empty included; but only once the folder's own
    // export has been read, so a folder whose export will not read never mixes with the one still open
    function applyNotes() {
      $('ta-ci').value = incoming.ci;
      $('ta-mem').value = incoming.mem;
      S.savedNotes = { ci: incoming.ci, mem: incoming.mem };
      $('paste-note').textContent = '';
      var ck = saved.record.checklist || {};
      document.querySelectorAll('.checklist input[type=checkbox]').forEach(function (b) { b.checked = !!ck[b.getAttribute('data-key')]; });
      var nm = C.givenNames(saved.record);
      setNames(nm.being, nm.steward);
    }
    if (!(saved.record.given || []).length || !saved.originals.length || waitFor) {
      applyNotes();
      S.loaded = null; S.loadedName = ''; S.pendingRestore = null; S.hashes = {}; S.hashing = null;
      S.chosen = {}; S.choices = {}; S.cuts = {}; S.searchIndex = null; S.rangeStart = null; S.cutOpen = null;
      // nothing of the chat file that was open stays: each stage starts empty, and the folder's own record comes
      // back only once its own chat file is read
      S.timeZone = null; S.filters = noFilters(); syncFilterControls(true); clearBadDates();
      S.movingIn = C.cleanMovingIn(null); S.movingCounts = null; S.homeCarried = null; S.homesTouched = false; S.homeChosen = false; syncMovingControls();
      S.further = GF.newState(); S.oldLifeMap = null; gfReset();
      S.console = CON.newState(); conReset();
      $('report').hidden = true; $('conv-list').textContent = '';
      if ((saved.record.given || []).length) {
        S.pendingRestore = saved.record;
        status.textContent = 'The export is not inside this folder. Choose the export file: ' + givenList(waitFor || saved.record.given) + '.';
      } else status.textContent = 'The saved folder is open. It holds no export.';
      syncSaveOff();
      clearLibraryResult();
      markSaved();
      renderSummary();
      return;
    }
    var ok = await loadFiles(saved.originals, saved.record);
    if (!ok) { status.textContent = before; return; }
    applyNotes();
    // the names come back from the record with the choices
    var back = C.givenNames(saved.record);
    if (S.loaded) {
      setNames(back.being, back.steward);
      clearLibraryResult();
      markSaved(); // what the folder holds, its notes, ticks and names now on screen
      goStep('library');
    }
  }

  var PASTED_NOT_BACK = 'The pasted text was not put back: its file is missing.';
  function applyRestore(record) {
    var back = C.restoreChoices(S.loaded, record);
    S.chosen = {};
    back.chosen.forEach(function (k) { S.chosen[k] = true; });
    S.choices = back.choices;
    S.cuts = back.cuts;
    S.timeZone = back.timeZone;
    S.folderId = back.folderId;
    S.searchIndex = null;
    setNames(back.beingName, back.stewardName);
    var r = document.querySelector('input[name=vsize][value="' + back.volumeSize + '"]');
    if (r) r.checked = true;
    $('include-hidden').checked = back.includeHidden;
    // a folder reopened keeps its own ticks, none ticked included: the Console's home is not carried in
    var hs = back.movingIn.homes;
    S.movingIn = back.movingIn; S.homeCarried = null; S.homesTouched = !(hs.nook || hs.openWebUI || hs.chatApp); S.homeChosen = false; syncMovingControls();
    // Going further comes back from its own record; a Life Map made the earlier way is kept as it was
    S.further = GF.restore(record.goingFurther, record.__lifeMapFiles || {}, S.library);
    var oldFiles = record.__oldLifeMap || [];
    S.oldLifeMap = record.lifeMap && oldFiles.length ? { files: oldFiles, record: record.lifeMap } : null;
    gfReset();
    S.console = CON.restore(record.console, record.__lifeMapFiles || {}); conReset();
    markSaved();
    var notes = [];
    var mi = back.missing;
    if (mi.conversations) notes.push(plural(mi.conversations, 'chosen conversation was', 'chosen conversations were') + ' not found in this export.');
    if (mi.branches) notes.push(plural(mi.branches, 'chosen version was', 'chosen versions were') + ' not found in this export.');
    if (mi.leftOut) notes.push(plural(mi.leftOut, 'left-out message was', 'left-out messages were') + ' not found in this export.');
    if (mi.cuts) notes.push(plural(mi.cuts, 'cut passage did', 'cut passages did') + ' not match this export and ' + (mi.cuts === 1 ? 'was' : 'were') + ' not applied.');
    // saved work that could not be put back is named too
    var cd = S.console.dropped || {};
    if (S.further.dropped) notes.push('Going further was not put back: its file is missing or changed.');
    if (S.oldLifeMap) notes.push('The Life Map step has changed: the Life Map saved earlier is kept as it was, in Life Map/.');
    if (cd.old) notes.push(OLD_NOT_BACK);
    if (cd.edits) notes.push(plural(cd.edits, 'edit to the Console was', 'edits to the Console were') + ' not put back.');
    if (cd.passages) notes.push(plural(cd.passages, 'passage for the Console was', 'passages for the Console were') + ' not put back.');
    if (cd.own) notes.push('The Console you already had was not put back: its file is missing or changed.');
    if (cd.docs) notes.push(plural(cd.docs, 'other document was', 'other documents were') + ' not put back: ' + (cd.docs === 1 ? 'its file is' : 'their files are') + ' missing or changed.');
    if (record.__handMissing) notes.push(PASTED_NOT_BACK);
    $('load-status').textContent = 'The saved folder is open.' + (notes.length ? ' ' + notes.join(' ') : '');
    // what could not be put back is said above every step too, where the person lands, until closed
    if (notes.length) showAlert(notes.join(' '));
    clearLibraryResult();
  }

  /* ------------------------------------------------------------ the list */

  function listOrder() {
    var convs = S.loaded.conversations.slice();
    var sort = $('sort').value;
    if (sort === 'title') convs.sort(function (a, b) { return a.title.localeCompare(b.title) || (a.key < b.key ? -1 : 1); });
    else {
      convs = C.sortForLibrary(convs, S.choices, S.cuts);
      if (sort === 'new') {
        var dated = function (c) { var t = C.pathTimes(c, S.choices).first; return t !== null && t !== undefined; };
        convs = convs.filter(dated).reverse().concat(convs.filter(function (c) { return !dated(c); }));
      }
    }
    var q = S.search.trim().toLowerCase();
    if (q) {
      if (!S.searchIndex) {
        S.searchIndex = {};
        S.loaded.conversations.forEach(function (c) { S.searchIndex[c.key] = C.searchText(c, S.cuts, S.choices, hiddenOn()); });
      }
      convs = convs.filter(function (c) { return S.searchIndex[c.key].indexOf(q) >= 0; });
    }
    var af = activeFilters();
    if (filtersSet()) convs = convs.filter(function (c) { return C.matchesFilters(c, factsOf(c), af) && (!S.filters.ticked || !!S.chosen[c.key] === (S.filters.ticked === 'yes')); });
    return convs;
  }

  function hasCuts(key) {
    var cc = S.cuts[key];
    return !!cc && (Object.keys(cc.leftOut || {}).some(function (k) { return cc.leftOut[k]; }) || (cc.parts || []).length > 0);
  }

  function renderList() {
    if (!S.loaded) return;
    var list = $('conv-list');
    list.textContent = '';
    if (S.stretch && S.stretch.of !== S.loaded) S.stretch = null; // another history was opened
    var convs = listOrder();
    S.order = convs.map(function (c) { return c.key; });
    var picking = S.stretch && !S.stretch.done ? S.stretch : null;
    // where it ends can be picked only while its start is in the list shown
    var pickable = !!picking && (!picking.first || S.order.indexOf(picking.first) >= 0);
    convs.slice(0, S.shown).forEach(function (c, i) {
      var facts = factsOf(c), count = facts.messages, t = facts;
      var models = Object.keys(facts.models);
      var id = 'cv-' + i;
      var box = el('input', { type: 'checkbox', id: id });
      box.checked = !!S.chosen[c.key];
      box.addEventListener('change', function () { setChosen(c.key, box.checked); });
      var meta = C.dateRange(t.first, t.last, zone()) + ' | ' + plural(count, 'message', 'messages') + (models.length ? ' | ' + models.join(', ') : '') +
        (c.format === 'pasted' ? ' | pasted' + (c.app ? ' from ' + c.app : '') : '') +
        (c.group && c.group.name ? ' | ' + KIND_WORD[c.group.kind] + ' "' + c.group.name + '"' : c.group && c.group.kind === 'project' ? ' | in a project' : c.group && c.group.kind === 'gpt' ? ' | in a custom GPT' : '');
      var starts = !!picking && picking.first === c.key;
      var read = el('button', { type: 'button', cls: 'button small read', text: 'Read', 'aria-label': 'Read ' + c.title, 'data-key': c.key, onclick: function () { openReader(c.key); } });
      if (c.format === 'pasted' && !S.example && !picking) read = el('span', { cls: 'row-acts' }, [el('button', { type: 'button', cls: 'button small', text: 'Edit', 'aria-label': 'Edit ' + c.title, onclick: function () { correctPasted(c.key); } }), read]);
      var word = picking && picking.first ? 'To here' : 'From here';
      list.appendChild(el('li', starts ? { cls: 'starts' } : null, [
        box,
        el('label', { for: id, cls: 'title' }, [c.title,
          // the tag says what it means when pointed at
          c.branchPoints ? el('span', { cls: 'tag', text: 'Has other versions', title: 'Some messages were edited or answered again. Read shows each version.' }) : null,
          hasCuts(c.key) ? el('span', { cls: 'tag', text: 'Some left out' }) : null,
          starts ? el('span', { cls: 'tag', text: 'Starts here' }) : null]),
        !pickable || starts ? read : el('span', { cls: 'row-acts' }, [
          el('button', { type: 'button', cls: 'button small', text: word, 'aria-label': word + ', ' + c.title, onclick: function () { pickStretch(c.key); } }), read]),
        el('div', { cls: 'meta', text: meta })
      ]));
    });
    $('show-more').hidden = convs.length <= S.shown;
    // the count only when there are more to show; never a negative number in the hidden button
    $('show-more').textContent = convs.length > S.shown ? 'Show ' + C.fmtNum(Math.min(PAGE, convs.length - S.shown)) + ' more' : 'Show more';
    var shownCount = convs.length, narrowed = S.search.trim() || filtersSet();
    $('select-all').textContent = narrowed ? 'Select all ' + C.fmtNum(shownCount) + ' shown' : 'Select all';
    $('select-none').textContent = narrowed ? 'Select none of the ' + C.fmtNum(shownCount) + ' shown' : 'Select none';
    renderFilters();
    renderStretch();
    updateCount();
  }

  /* A stretch of the list: the first one, then the last, and every conversation shown between them is ticked. */
  function shortTitle(key) {
    var c = S.loaded.conversations.filter(function (x) { return x.key === key; })[0], t = c ? c.title : '';
    return '"' + (t.length > 50 ? t.slice(0, 49) + '...' : t) + '"';
  }

  function renderStretch() {
    var bar = $('stretch-bar'), s = S.stretch;
    $('pick-stretch').hidden = (!!s && !s.done) || S.loaded.conversations.length < 2;
    bar.hidden = !s;
    bar.textContent = '';
    if (!s) return;
    var line = s.done ? (s.done.keys.length ? 'Selected ' + C.fmtNum(s.done.keys.length) + (s.done.more ? ' more' : '') + (s.done.keys.length === 1 ? ' conversation' : ' conversations') : 'All of these were selected already') + ', from ' + shortTitle(s.done.from) + ' to ' + shortTitle(s.done.to) + '.'
      : !s.first ? 'Press From here where you want to start.' + (S.search.trim() || filtersSet() ? ' Only conversations shown in this list are selected.' : '')
      : S.order.indexOf(s.first) < 0 ? 'The range starts at ' + shortTitle(s.first) + ', which is not in the list shown. Clear the search and filters to pick where it ends.'
      : 'The range starts at ' + shortTitle(s.first) + '. Press To here on the last conversation.';
    bar.appendChild(el('span', { text: line }));
    if (s.done && !s.done.keys.length) return;
    bar.appendChild(el('button', { type: 'button', cls: 'button small', id: 'stretch-stop', text: s.done ? 'Undo' : 'Cancel', onclick: s.done ? undoStretch : function () { setStretch(null, 'pick-stretch'); } }));
  }

  // the list is drawn again: it stays where it was scrolled to, and focus goes to what comes next
  function setStretch(value, focusOn) {
    var list = $('conv-list'), at = list.scrollTop;
    S.stretch = value;
    renderList();
    list.scrollTop = at;
    var to = focusOn && focusOn.key ? list.querySelector && list.querySelector('.starts .read') : focusOn && $(focusOn);
    if (to && to.focus) to.focus({ preventScroll: true });
  }

  function pickStretch(key) {
    var s = S.stretch;
    if (!s || s.done) return;
    if (!s.first) { setStretch({ of: S.loaded, first: key }, { key: key }); return; }
    var a = S.order.indexOf(s.first), b = S.order.indexOf(key);
    if (a < 0 || b < 0) return;
    // picked from the bottom up, it is the same stretch
    var span = S.order.slice(Math.min(a, b), Math.max(a, b) + 1), keys = span.filter(function (k) { return !S.chosen[k]; });
    keys.forEach(function (k) { S.chosen[k] = true; });
    clearLibraryResult();
    setStretch({ of: S.loaded, done: { keys: keys, more: keys.length < span.length, from: span[0], to: span[span.length - 1] } }, keys.length ? 'stretch-stop' : 'pick-stretch');
  }

  function undoStretch() {
    S.stretch.done.keys.forEach(function (k) { delete S.chosen[k]; });
    clearLibraryResult();
    setStretch(null, 'pick-stretch');
  }

  // any other change to the ticks ends what Undo could take back
  function endStretchUndo() { if (S.stretch && S.stretch.done) { S.stretch = null; renderStretch(); } }

  function updateCount() {
    var n = 0;
    for (var k in S.chosen) if (S.chosen[k]) n++;
    var total = S.loaded.conversations.length;
    var listed = Math.min(S.shown, S.order.length);
    $('chosen-count').textContent = C.fmtNum(S.order.length) + ' shown of ' + C.fmtNum(total) +
      (listed < S.order.length ? ' (' + C.fmtNum(listed) + ' on screen)' : '') + '. ' + C.fmtNum(n) + ' selected.';
  }

  /* ------------------------------------------------------------ filters */

  var KIND_WORD = { project: 'project', gpt: 'custom GPT', folder: 'folder', gem: 'Gem', notebook: 'Notebook' };

  function option(value, text) { var o = el('option', { value: value, text: text }); return o; }

  // the filter choices, rebuilt only when the conversations or their versions change
  function renderFilters() {
    var convs = S.loaded.conversations;
    convs.forEach(factsOf);
    if (optionsFor !== S.loaded || optionsVersion !== factsVersion) {
      optionsFor = S.loaded; optionsVersion = factsVersion;
      var models = C.modelCounts(convs, factsOf), groups = C.groupsOf(convs, factsOf);
      S.groups = groups;
      var fm = $('f-model'); fm.textContent = '';
      fm.appendChild(option('', 'Any model'));
      models.forEach(function (m) { fm.appendChild(option(m.name, m.name + ': ' + plural(m.count, 'conversation', 'conversations'))); });
      if (S.filters.model && !models.some(function (m) { return m.name === S.filters.model; })) fm.appendChild(option(S.filters.model, S.filters.model + ': 0 conversations'));
      $('f-model-field').hidden = !models.length;
      var fg = $('f-group'); fg.textContent = '';
      var folders = groups.length && groups.every(function (g) { return g.kind === 'folder'; });
      var gems = groups.length && groups.every(function (g) { return g.kind === 'gem' || g.kind === 'notebook'; });
      $('f-group-label').textContent = folders ? 'Folder' : gems ? 'Gem or notebook' : 'Custom GPT or project';
      fg.appendChild(option('', 'Any'));
      fg.appendChild(option(C.NO_GROUP, 'None'));
      groups.forEach(function (g) { fg.appendChild(option(g.id, C.groupLabel(g))); });
      $('f-group-field').hidden = !groups.length;
    }
    syncFilterControls();
    renderFiltersOn();
  }

  /* A date typed in a filter box: YYYY, YYYY-MM or YYYY-MM-DD. From means the start of it, To the end of it.
     Returns '' for an empty box and null for one that cannot be read. */
  function readDate(text, end) {
    var t = String(text || '').trim();
    if (!t) return '';
    var m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(t);
    if (!m) return null;
    var y = +m[1], mo = m[2] ? +m[2] : (end ? 12 : 1);
    if (mo < 1 || mo > 12) return null;
    var last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    var d = m[3] ? +m[3] : (end ? last : 1);
    if (d < 1 || d > last) return null;
    return m[1] + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  function clearBadDates() { $('f-from-bad').hidden = true; $('f-to-bad').hidden = true; $('f-from').removeAttribute && $('f-from').removeAttribute('aria-invalid'); $('f-to').removeAttribute && $('f-to').removeAttribute('aria-invalid'); }

  function dateBox(k, settle) {
    var box = $('f-' + k), v = readDate(box.value, k === 'to');
    var bad = v === null;
    if (bad && settle) $('f-' + k + '-bad').textContent = 'This date cannot be read, so it filters nothing.';
    if (settle || !bad) {
      $('f-' + k + '-bad').hidden = !bad;
      if (bad) box.setAttribute('aria-invalid', 'true'); else if (box.removeAttribute) box.removeAttribute('aria-invalid');
    }
    var use = bad ? '' : v;
    if (use !== S.filters[k] && (settle || !bad)) setFilter(k, use);
  }

  function syncFilterControls(dates) {
    $('f-model').value = S.filters.model; $('f-group').value = S.filters.group; $('f-ticked').value = S.filters.ticked;
    // the date boxes keep what was typed ("2025" stays "2025"); they are set only when the filters are reset
    if (dates) { $('f-from').value = S.filters.from; $('f-to').value = S.filters.to; }
  }

  function filtersLine() {
    var f = S.filters, parts = [];
    if (f.model) parts.push('model ' + f.model);
    if (f.group === C.NO_GROUP) parts.push($('f-group-label').textContent === 'Folder' ? 'no folder' : $('f-group-label').textContent === 'Gem or notebook' ? 'no Gem or notebook' : 'no custom GPT or project');
    else if (f.group) {
      var g = (S.groups || []).filter(function (x) { return x.id === f.group; })[0];
      parts.push(g && g.name ? KIND_WORD[g.kind] + ' "' + g.name + '"' : g ? KIND_WORD[g.kind] + ' that begins with "' + (g.hint.length > 60 ? g.hint.slice(0, 59) + '...' : g.hint) + '"' : 'a group not in this file');
    }
    if (f.ticked) parts.push(f.ticked === 'yes' ? 'selected' : 'not selected');
    var af = activeFilters();
    if (af.from) parts.push('from ' + af.from);
    if (af.to) parts.push('to ' + af.to);
    return parts.length ? 'Filters on: ' + parts.join(', ') + '.' : '';
  }

  function renderFiltersOn() {
    var line = filtersLine();
    // a To before From filters nothing, and the line beside it says so
    var rev = activeFilters().reversed;
    if (rev || $('f-to-bad').textContent === 'This date is before From, so it filters nothing.') {
      $('f-to-bad').textContent = rev ? 'This date is before From, so it filters nothing.' : 'This date cannot be read, so it filters nothing.';
      if (rev) $('f-to-bad').hidden = false; else if (readDate($('f-to').value, true) !== null) $('f-to-bad').hidden = true;
    }
    $('filters-on').hidden = !line;
    $('filters-on-text').textContent = line;
  }

  function setFilter(name, value) {
    S.filters[name] = value;
    S.shown = PAGE;
    renderList();
  }

  function clearFilters() {
    S.filters = noFilters();
    $('f-from').value = ''; $('f-to').value = ''; clearBadDates();
    S.shown = PAGE;
    renderList();
    var sum = document.querySelector && document.querySelector('#more-filters summary');
    if (sum && sum.focus) sum.focus();
  }

  function setChosen(key, on) {
    if (on) S.chosen[key] = true; else delete S.chosen[key];
    endStretchUndo();
    if (S.loaded && S.filters.ticked) {
      // the list shows only what is selected, or only what is not: the row goes, and focus goes to the one in its place
      var list = $('conv-list'), at = list.scrollTop, row = S.order.indexOf(key);
      renderList();
      list.scrollTop = at;
      if (lostFocus()) focusFirst(['cv-' + Math.min(row, S.order.length - 1), 'f-ticked']);
    } else updateCount();
    clearLibraryResult();
  }

  /* ------------------------------------------------------------ the example */

  /* atTop: opened from the address, the page stays at its top instead of going to What was found */
  /* While the example is open it takes the place of the first screen's opening card, so opening it is seen to do
     something, and no button there is left with nothing to do. Close the example brings the card back. */
  function showExampleBar(on) { $('example-bar').hidden = !on; $('intro').hidden = on; }

  async function openExample(atTop) {
    if (S.example) return;
    var keep = {};
    ['loaded', 'loadedName', 'hashes', 'hashing', 'chosen', 'choices', 'cuts', 'pendingRestore', 'timeZone', 'filters', 'movingIn', 'homeCarried', 'homesTouched', 'homeChosen', 'further', 'oldLifeMap', 'console', 'savedRecord', 'savedNotes', 'folderId'].forEach(function (k) { keep[k] = S[k]; });
    // the person's own work cannot change while the example is open: what of it is unsaved is said once
    var unsaved = unsavedOf(recordNow(), S.savedRecord);
    showAlert('');
    clearReceipts();
    S.example = {
      unsaved: unsaved,
      state: keep,
      form: {
        being: $('being-name').value, steward: $('steward-name').value, search: $('search').value, sort: $('sort').value,
        hidden: $('include-hidden').checked, size: (document.querySelector('input[name=vsize]:checked') || {}).value,
        status: $('load-status').textContent, report: !$('report').hidden,
        // the steward's own notes are kept aside: the example has its own, empty ones
        ci: $('ta-ci').value, mem: $('ta-mem').value, checklist: checklist(), pasteNote: $('paste-note').textContent
      }
    };
    setNames('', ''); $('search').value = ''; S.search = '';
    $('ta-ci').value = ''; $('ta-mem').value = ''; $('paste-note').textContent = '';
    document.querySelectorAll('.checklist input[type=checkbox]').forEach(function (b) { b.checked = false; });
    var ex = window.PresenceExample;
    $('example-text').textContent = ex.BANNER;
    showExampleBar(true);
    var f = new File([ex.exportJson()], ex.FILE_NAME, { type: 'application/json' });
    // a saved folder waiting for its export is set aside with the rest, and waits again after Close
    S.pendingRestore = null;
    S.loadingExample = true;
    try { await loadFiles([f]); } finally { S.loadingExample = false; }
    window.scrollTo(0, 0);
    if (atTop !== true && lostFocus()) focusFirst(['to-library']); // the button pressed is gone with its card
  }

  function closeExample() {
    if (!S.example) return;
    var ex = S.example;
    if ($('reader').open) $('reader').close();
    Object.keys(ex.state).forEach(function (k) { S[k] = ex.state[k]; });
    S.example = null; S.searchIndex = null; S.shown = PAGE; S.rangeStart = null; S.cutOpen = null;
    $('being-name').value = ex.form.being; $('steward-name').value = ex.form.steward;
    $('ta-ci').value = ex.form.ci; $('ta-mem').value = ex.form.mem; $('paste-note').textContent = ex.form.pasteNote;
    document.querySelectorAll('.checklist input[type=checkbox]').forEach(function (b) { b.checked = !!ex.form.checklist[b.getAttribute('data-key')]; });
    S.hashing = S.loaded ? S.loaded.hashing : null;
    $('search').value = ex.form.search; S.search = ex.form.search; $('sort').value = ex.form.sort;
    $('include-hidden').checked = ex.form.hidden;
    var r = document.querySelector('input[name=vsize][value="' + (ex.form.size || '30000') + '"]');
    if (r) r.checked = true;
    $('load-status').textContent = ex.form.status;
    showExampleBar(false);
    $('save-status').textContent = ''; $('save-status-early').textContent = '';
    clearReceipts();
    showAlert('');
    syncFilterControls(true); clearBadDates(); syncMovingControls(); gfReset(); conReset();
    if (S.loaded) { renderReport(); renderList(); } else { $('report').hidden = true; $('conv-list').textContent = ''; renderFiltersOn(); }
    clearLibraryResult();
    goStep('save');
    if (lostFocus()) focusFirst(['try-example']); // the bar and its button are gone
  }

  /* ------------------------------------------------------------ files added to the open history */

  /* The history read again with more files (or with one of them replaced or taken away). Ticks, choices and cuts stay with
     every conversation that reads the same as before; one that changed starts unticked, and that is said. */
  function sameWords(a, b) {
    var x = Object.keys(a.nodes), y = Object.keys(b.nodes);
    return x.length === y.length && x.every(function (k) {
      var m = a.nodes[k].msg, n = b.nodes[k] && b.nodes[k].msg;
      return !!b.nodes[k] && a.nodes[k].parent === b.nodes[k].parent && (m ? !!n && m.text === n.text && m.role === n.role : !n);
    });
  }
  /* What was left out of a pasted chat, found again in it after an edit: a message with the same words, at the same place or
     at the only place that has them. Returns {cuts, lost}: lost when something left out has no such message now. */
  function cutsMoved(was, now, cc) {
    var out = { leftOut: {}, parts: [] }, lost = false, any = false;
    function text(c, id) { return c.nodes[id] && c.nodes[id].msg ? c.nodes[id].msg.text : null; }
    function place(id) {
      var t = text(was, id);
      if (t === null) return null;
      if (text(now, id) === t && Object.keys(was.nodes).length === Object.keys(now.nodes).length) return id;
      function all(c) { return Object.keys(c.nodes).filter(function (k) { return text(c, k) === t; }); }
      var here = all(now);
      return here.length === 1 && all(was).length === 1 ? here[0] : null;
    }
    Object.keys((cc && cc.leftOut) || {}).forEach(function (id) { if (!cc.leftOut[id]) return; var to = place(id); any = true; if (to) out.leftOut[to] = true; else lost = true; });
    ((cc && cc.parts) || []).forEach(function (p) { var to = place(p.node); any = true; if (to) out.parts.push(Object.assign({}, p, { node: to })); else lost = true; });
    return { cuts: any ? out : null, lost: lost };
  }
  async function readAgain(files, tickId) {
    var status = $('load-status'), before = S.loaded, base = status.textContent, loaded;
    try {
      loaded = await C.loadExport(files, async function (step, name) { status.textContent = step === 'zip' ? 'Reading the ZIP file' : 'Reading ' + name; await tick(); });
    } catch (e) {
      status.textContent = base;
      showAlert(notReadLine('The file added', e && e.savedFolder ? 'This is a ZIP saved by this page' : plainError(e)), true);
      return false;
    }
    if (S.loaded !== before) return false;
    var old = {}, lost = [], again = false;
    before.conversations.forEach(function (c) { old[c.key] = c; });
    var same = {}, wasChosen = S.chosen, wasCuts = S.cuts;
    loaded.conversations.forEach(function (c) { if (old[c.key] && sameWords(old[c.key], c)) same[c.key] = true; });
    ['chosen', 'choices', 'cuts'].forEach(function (f) {
      var kept = {};
      Object.keys(S[f]).forEach(function (k) {
        if (same[k]) kept[k] = S[f][k];
        else if (f === 'chosen' && S.chosen[k] && !(tickId && old[k] && old[k].id === tickId)) lost.push(old[k] ? old[k].title : k);
      });
      S[f] = kept;
    });
    // the chat just pasted is selected; one that was edited keeps its choice and what was left out of it, message by message
    if (tickId) loaded.conversations.forEach(function (c) {
      if (c.id !== tickId || same[c.key]) return;
      var was = before.conversations.filter(function (x) { return x.id === tickId; })[0];
      if (!was) { S.chosen[c.key] = true; return; }
      var moved = cutsMoved(was, c, wasCuts[was.key]);
      if (moved.cuts) S.cuts[c.key] = moved.cuts;
      if (moved.lost) again = true; else if (wasChosen[was.key]) S.chosen[c.key] = true;
    });
    S.loaded = loaded; S.loadedName = fileList(files); S.hashes = {}; S.searchIndex = null; S.stretch = null; S.rangeStart = null; S.cutOpen = null; S.shown = PAGE;
    status.textContent = '';
    var names3 = lost.slice(0, 3).map(function (t) { return '"' + (t.length > 50 ? t.slice(0, 49) + '...' : t) + '"'; });
    if (lost.length > 3) names3.push(C.fmtNum(lost.length - 3) + ' more');
    showAlert(again ? 'Please read this chat again, and select it if you want it in the Library. Some words you left out may be back.'
      : lost.length ? plural(lost.length, 'selected conversation has', 'selected conversations have') + ' changed with the file added, and ' + (lost.length === 1 ? 'is' : 'are') + ' not selected now: ' + listAnd(names3) + '. Read ' + (lost.length === 1 ? 'it' : 'them') + ' again, and select what you want.' : '', true);
    renderReport(); renderList(); clearLibraryResult(); syncSaveOff();
    loaded.hashing = hashGiven(loaded, ''); S.hashing = loaded.hashing;
    if (!$('step-save').hidden) showFound();
    return true;
  }
  function givenBlobs() { return S.loaded.given.map(function (g) { return g.blob; }); }

  /* ------------------------------------------------------------ a chat pasted by hand */

  // P stays while the box is closed, so nothing pasted is lost by closing it; it is emptied once the chat is added
  var P = null;
  function newPaste() { return { id: 'pasted-' + Array.from({ length: 4 }, function () { return LM.randomInt(0x10000).toString(16).padStart(4, '0'); }).join(''), messages: null, left: [], how: null, undo: [], split: null, open: {}, file: null, of: null, read: null, names: null }; }
  function pasteNames() { return $('paste-you').value.trim() + '\n' + $('paste-ai').value.trim(); }
  function pasteEditing() { return !!P && P.file !== null; }

  function openPaste(text, title) {
    if (S.example) closeExample();
    if (!P || text !== undefined) {
      P = newPaste();
      $('paste-text').value = text || ''; $('paste-title').value = title || ''; $('paste-app').value = ''; $('paste-day').value = '';
      $('paste-you').value = $('steward-name').value; $('paste-ai').value = $('being-name').value;
    }
    pasteSay('');
    renderPaste();
    var d = $('paste-box');
    if (!d.open) { if (d.showModal) d.showModal(); else d.open = true; }
    $(P.messages ? 'paste-title' : 'paste-text').focus();
  }
  function pasteSay(t) { $('paste-status').textContent = t; $('paste-status').hidden = !t; }

  async function correctPasted(key) {
    var c = byKey(key), rec;
    try { rec = JSON.parse(await S.loaded.given[c.file].blob.text()); } catch (e) { return; }
    P = newPaste();
    P.id = rec.id; P.file = c.file; P.of = S.loaded; P.read = rec.pasted || '';
    $('paste-you').value = $('steward-name').value; $('paste-ai').value = $('being-name').value; P.names = pasteNames();
    P.messages = rec.messages.map(function (m) { return { who: m.who, lines: m.text.split('\n') }; });
    $('paste-text').value = P.read; $('paste-title').value = rec.title; $('paste-app').value = rec.app; $('paste-day').value = rec.day;
    openPaste();
  }

  function findSpeakers() {
    var text = $('paste-text').value;
    if (!text.trim()) { pasteSay('Paste the chat in the box first.'); $('paste-text').focus(); return; }
    // the same text and names as before: what was put right by hand stays
    if (!P.messages || P.read !== text || P.names !== pasteNames()) {
      if (P.messages && (P.undo.length || pasteEditing()) && typeof window.confirm === 'function' && !window.confirm('Find who spoke again? What you put right by hand is replaced.')) return;
      var g = C.guessSpeakers(text, { you: $('paste-you').value, ai: $('paste-ai').value });
      if (!g.messages.length) { pasteSay('This text holds only names and buttons.'); return; }
      P.messages = g.messages; P.left = g.left; P.how = g.how; P.read = text; P.names = pasteNames(); P.guessed = true; P.undo = []; P.split = null; P.open = {};
      if (!$('paste-title').value.trim()) {
        var first = g.messages[0].lines[0].trim();
        $('paste-title').value = first.length > 60 ? first.slice(0, 59).replace(/[\ud800-\udbff]$/, '') + '...' : first;
      }
    }
    pasteSay('');
    P.back = false;
    renderPaste();
    $('paste-title').focus();
  }

  function pasteChange(fn, focusAt) {
    P.undo.push(P.messages.map(function (m) { return { who: m.who, lines: m.lines }; }));
    fn(P.messages);
    P.split = null; P.open = {};
    renderPaste(focusAt);
  }
  function other(who) { return who === 'you' ? 'ai' : 'you'; }
  function joinInto(list, i) { list[i - 1] = { who: list[i - 1].who, lines: list[i - 1].lines.concat([''], list[i].lines) }; list.splice(i, 1); }
  function splitAt(i, line) {
    pasteChange(function (list) {
      var m = list[i], rest = { who: other(m.who), lines: C.trimLines(m.lines.slice(line)) };
      list.splice(i, 1, { who: m.who, lines: C.trimLines(m.lines.slice(0, line)) }, rest);
      // the message after it is by the same speaker: the piece just cut off belongs to it
      if (list[i + 2] && list[i + 2].who === rest.who) joinInto(list, i + 2);
    }, i + 1);
  }

  function renderPaste(focusAt) {
    var step2 = !!P.messages && !P.back, edit = pasteEditing();
    $('h-paste').textContent = edit ? 'Edit a pasted chat' : 'Paste a chat';
    $('paste-close').textContent = edit ? 'Cancel' : 'Close';
    $('paste-step-text').hidden = step2; $('paste-step-who').hidden = !step2;
    $('paste-find').hidden = step2; $('paste-add').hidden = !step2; $('paste-back').hidden = !step2;
    $('paste-remove').hidden = !step2 || P.file === null || !S.loaded || S.loaded.given.length < 2;
    $('paste-add').textContent = edit ? 'Keep the changes' : 'Add this chat';
    if (!step2) return;
    var nm = { you: $('steward-name').value.trim() || 'You', ai: $('being-name').value.trim() || 'Your AI' };
    var n = P.messages.length, buttons = P.left.length;
    $('paste-found').textContent = (P.how || n > 1 ? plural(n, 'message', 'messages') + '. ' + (edit && !P.guessed ? '' : 'This is a first guess. ') + 'Check who spoke, and where each message starts. If one holds words from both of you, press Split.'
      : P.messages[0].lines.filter(function (l) { return l.trim(); }).length > 1 ? 'Nothing in the text says who spoke. Press Split to mark where each message starts.'
      : 'Choose who said this. If it holds two messages, go back and start the second on a new line.');
    $('paste-left').hidden = !buttons;
    $('paste-left-words').textContent = plural(buttons, 'name or button of the app was', 'names and buttons of the app were') + ' left out';
    $('paste-left-list').textContent = P.left.map(function (l) { return l.trim(); }).join('\n');
    $('paste-undo').hidden = !P.undo.length;
    var box = $('paste-messages'), at = $('paste-body').scrollTop;
    box.textContent = '';
    P.messages.forEach(function (m, i) {
      var splitting = P.split === i, num = i + 1;
      var who = ['you', 'ai'].map(function (w) {
        return el('button', { type: 'button', cls: 'button small' + (m.who === w ? ' primary' : ''), text: nm[w], 'aria-pressed': m.who === w ? 'true' : 'false', 'aria-label': 'Message ' + num + ' is by ' + nm[w],
          onclick: function () { if (m.who !== w) pasteChange(function (l) { l[i] = { who: w, lines: m.lines }; }, i); } });
      });
      var words = [];
      m.lines.forEach(function (l, k) { if (l.trim()) words.push(k); });
      var acts = [];
      if (words.length > 1) acts.push(el('button', { type: 'button', cls: 'button small', text: splitting ? 'Cancel the split' : 'Split', 'aria-label': (splitting ? 'Cancel the split of' : 'Split') + ' message ' + num,
        onclick: function () { P.split = splitting ? null : i; renderPaste(i); } }));
      if (i > 0) acts.push(el('button', { type: 'button', cls: 'button small', text: 'Join to the one above', 'aria-label': 'Join message ' + num + ' to the one above', onclick: function () { pasteChange(function (l) { joinInto(l, i); }, i - 1); } }));
      var card = el('article', { cls: 'msg pm ' + (m.who === 'you' ? 'steward' : 'being'), 'aria-label': 'Message ' + num, tabindex: '-1' }, [el('div', { cls: 'actions' }, who.concat(acts))]);
      if (splitting) card.appendChild(el('p', { cls: 'nt', text: 'Press New message where the next message starts.' }));
      var all = splitting || P.open[i] || words.length <= 9;
      words.forEach(function (k, w) {
        if (!all && w === 4) card.appendChild(el('button', { type: 'button', cls: 'button small quiet', text: 'Show ' + C.fmtNum(words.length - 8) + ' more lines', onclick: function () { P.open[i] = true; renderPaste(i); } }));
        if (!all && w >= 4 && w < words.length - 4) return;
        card.appendChild(el('div', { cls: 'pl' }, [
          splitting && w > 0 ? el('button', { type: 'button', cls: 'button small', text: 'New message', 'aria-label': 'New message starts at: ' + m.lines[k].slice(0, 60), onclick: function () { splitAt(i, k); } }) : null,
          el('div', { cls: 'text', text: m.lines[k] })]));
      });
      box.appendChild(card);
      if (focusAt === i) P.focus = card;
    });
    $('paste-body').scrollTop = at;
    if (P.focus && P.focus.focus) { P.focus.focus({ preventScroll: true }); if (P.focus.scrollIntoView) P.focus.scrollIntoView({ block: 'nearest' }); }
    P.focus = null;
  }

  async function addPasted() {
    if (pasteEditing() && P.of !== S.loaded) { pasteSay('That chat is no longer open. Nothing was changed.'); return false; }
    var day = $('paste-day').value.trim();
    if (day && !C.goodDay(day)) { pasteSay('Write the date like 2026-03-01, or leave it empty.'); $('paste-day').focus(); return false; }
    var text = C.pastedChat({ id: P.id, title: $('paste-title').value.trim(), app: $('paste-app').value.trim(), day: day, pasted: P.read, messages: P.messages });
    var taken = {}, n = 1, name;
    if (S.loaded) S.loaded.given.forEach(function (g, i) { if (i !== P.file) taken[g.name] = true; });
    do { name = 'pasted-chat-' + String(n++).padStart(3, '0') + '.json'; } while (taken[name]);
    if (P.file !== null) name = S.loaded.given[P.file].name;
    var file = new File([text], name, { type: 'application/json' }), ok, blobs;
    freshPastes.add(file);
    if (S.loaded) {
      blobs = givenBlobs();
      if (P.file === null) blobs.push(file); else blobs[P.file] = file;
      ok = await readAgain(blobs, P.id);
    } else ok = await loadFiles([file]);
    if (!ok) { pasteSay('The chat was not added. ' + $('alert-text').textContent); return false; }
    P = null;
    $('paste-text').value = '';
    $('paste-box').close();
    if (lostFocus()) focusFirst(['select-all', 'to-library']); // the button pressed may have been drawn again
    return true;
  }
  async function removePasted() {
    if (P.of !== S.loaded) { pasteSay('That chat is no longer open. Nothing was changed.'); return; }
    if (typeof window.confirm === 'function' && !window.confirm('Take this pasted chat out? The text pasted for it goes with it.')) return;
    if (await readAgain(givenBlobs().filter(function (b, i) { return i !== P.file; }))) { P = null; $('paste-text').value = ''; $('paste-box').close(); }
  }
  /* Closing the box keeps a new paste for later. An edit ends there, and nothing of it is kept. */
  function closePaste() {
    if (pasteEditing() && P.undo.length && typeof window.confirm === 'function' && !window.confirm('Leave this chat as it was? What you changed is not kept.')) return false;
    if (pasteEditing()) { P = null; $('paste-text').value = ''; }
    $('paste-box').close();
    return true;
  }
  var TEXT_FILE = /\.(txt|md|markdown)$/i;
  async function pasteFromFile(f) { openPaste(await f.text(), f.name.replace(TEXT_FILE, '')); }

  function setAll(on) {
    S.order.forEach(function (k) { if (on) S.chosen[k] = true; else delete S.chosen[k]; });
    endStretchUndo();
    renderList();
    clearLibraryResult();
  }

  /* ------------------------------------------------------------ the reader */

  var readerKey = null;

  function openReader(key) {
    readerKey = key;
    S.rangeStart = null; S.cutOpen = null;
    var c = byKey(key);
    $('reader-title').textContent = c.title;
    $('reader-example').hidden = !S.example;
    $('reader-example').textContent = S.example ? window.PresenceExample.BANNER : '';
    $('reader-chosen').checked = !!S.chosen[key];
    renderReader();
    var d = $('reader');
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    $('reader-close').focus();
  }

  function byKey(key) {
    for (var i = 0; i < S.loaded.conversations.length; i++) if (S.loaded.conversations[i].key === key) return S.loaded.conversations[i];
    return null;
  }

  function cutsFor(key) {
    if (!S.cuts[key]) S.cuts[key] = { leftOut: {}, parts: [] };
    return S.cuts[key];
  }

  /* Open WebUI tool and reasoning blocks are shown folded; their words stay exactly as stored. */
  /* A text part: folded blocks (Open WebUI's details) folded, and the steward's cuts struck through (the reader only;
     the Library leaves them out). Both at once: a cut never unfolds a block. */
  function textWithFolds(text, embedded, cuts) {
    var frag = document.createDocumentFragment();
    var cs = (cuts || []).slice().sort(function (a, b) { return a.start - b.start; });
    function put(into, from, to) {
      var pos = from;
      cs.forEach(function (c) {
        var a = Math.max(c.start, pos), b = Math.min(c.end, to);
        if (b <= a) return;
        if (a > pos) into.appendChild(document.createTextNode(text.slice(pos, a)));
        into.appendChild(el('del', { cls: 'cut', title: 'Left out by you', text: text.slice(a, b) }));
        pos = b;
      });
      if (pos < to) into.appendChild(document.createTextNode(text.slice(pos, to)));
    }
    var last = 0;
    if (embedded) C.embeddedBlocks(text).forEach(function (b) {
      if (b.start > last) put(frag, last, b.start);
      var raw = el('div', { cls: 'raw' });
      put(raw, b.start, b.end);
      frag.appendChild(el('details', null, [el('summary', { text: C.blockLabel(b.type) }), raw]));
      last = b.end;
    });
    if (last < text.length) put(frag, last, text.length);
    return frag;
  }

  function renderMessageBody(m, partCuts) {
    var wrap = el('div');
    var n = m.parts.length;
    if (!C.hasWords(m) && !m.parts.some(function (p) { return p.type !== 'text'; })) {
      wrap.appendChild(el('div', { cls: 'nt', text: '[No words in this message]' }));
      return wrap;
    }
    m.parts.forEach(function (p, i) {
      var pre = n > 1 ? 'Part ' + (i + 1) + ' of ' + n + ', ' : '';
      if (p.type === 'media') { wrap.appendChild(el('div', { cls: 'nt', text: '[' + pre + p.kind + ', not shown as text]' })); return; }
      if (p.type === 'tool') { wrap.appendChild(el('div', { cls: 'nt', text: '[' + pre + 'tool item (' + p.kind + '), not shown as text]' })); return; }
      if (n > 1 || p.label) wrap.appendChild(el('div', { cls: 'nt', text: '[' + (pre + (p.label || 'text')).replace(/^./, function (x) { return x.toUpperCase(); }) + ']' }));
      var t = el('div', { cls: 'text', 'data-part': String(i) });
      var pc = partCuts.filter(function (c) { return c.part === i; });
      t.appendChild(textWithFolds(p.text, p.embedded, pc));
      wrap.appendChild(t);
    });
    return wrap;
  }

  var readerRangeNum = null;
  function renderReader() {
    // the button pressed is rebuilt: focus goes back to the same message (see the end)
    var had = document.activeElement, hadIn = !!had && $('reader').contains(had) && had !== $('reader-close');
    var hadArt = hadIn && had.closest ? had.closest('article.msg') : null;
    var hadNum = hadArt ? hadArt.getAttribute('data-num') : hadIn && $('reader-range').contains(had) ? readerRangeNum : null;
    var hadName = hadIn ? (had.getAttribute('aria-label') || had.textContent) : null;
    readerRangeNum = S.rangeStart ? String(S.rangeStart.number) : null;
    renderReaderBody();
    if (hadNum && lostFocus()) {
      var art = $('reader-body').querySelector('article.msg[data-num="' + hadNum + '"]');
      if (art) {
        var bs = Array.prototype.slice.call(art.querySelectorAll('button'));
        var same = bs.filter(function (b) { return (b.getAttribute('aria-label') || b.textContent) === hadName; });
        if (!focusFirst(same.concat(Array.prototype.slice.call(art.querySelectorAll('.actions > button')), bs))) { art.setAttribute('tabindex', '-1'); art.focus(); }
      }
    }
    if (hadIn && lostFocus()) focusFirst(['reader-close']);
  }
  function renderReaderBody() {
    var c = byKey(readerKey);
    var body = $('reader-body');
    body.textContent = '';
    var showHidden = $('reader-hidden').checked;
    var nm = names();
    var cc = cutsFor(c.key);
    var path = C.keptPath(c, S.choices);
    var forks = C.forksOf(c, S.choices);
    $('reader-export-version').disabled = !Object.keys(forks).length;
    // a conversation with no branches has no versions to go back to
    $('reader-export-version').hidden = !c.branchPoints;
    var bar = $('reader-range');
    bar.textContent = '';
    bar.hidden = !S.rangeStart;
    if (S.rangeStart) {
      bar.appendChild(el('span', { text: 'Leave out from ' + mNum(S.rangeStart.number) + ' to:' }));
      bar.appendChild(el('button', { type: 'button', cls: 'button small', text: 'Cancel', onclick: function () { S.rangeStart = null; renderReader(); } }));
    }
    if (!path.length) { body.appendChild(el('p', { text: 'No messages.' })); return; }
    var shown = 0;
    path.forEach(function (id, i) {
      var m = c.nodes[id].msg;
      var number = i + 1;
      if (!showHidden && m.kind !== 'speech') return;
      // a message with no words and nothing else in it follows the hidden switch, as in the volumes; its number stays its own
      if (!showHidden && !C.hasWords(m) && !m.parts.some(function (p) { return p.type !== 'text'; })) return;
      shown++;
      var left = !!cc.leftOut[id];
      var pcs = (cc.parts || []).filter(function (p) { return p.node === id; });
      var nt = C.nonTextLine(m.extras);
      // the time stays plain; the message number and the offset from UTC sit quietly after the words
      var dt = C.fmtDateTime(m.time, zone()), cutAt = dt.indexOf(' (');
      var when = cutAt > 0 ? dt.slice(0, cutAt) : dt, off = cutAt > 0 ? dt.slice(cutAt + 2, -1) : '';
      var art = el('article', { 'data-num': String(number), cls: 'msg' + (m.role === 'user' && m.kind === 'speech' ? ' steward' : '') + (m.kind !== 'speech' ? ' other' : '') + (left ? ' left' : '') }, [
        el('div', { cls: 'who' }, [C.speakerLabel(m, nm), el('span', { cls: 'when', text: when }),
          left ? el('span', { cls: 'tag', text: 'Left out by you' }) : null]),
        nt ? el('div', { cls: 'nt', text: 'Not shown as text: ' + nt }) : null
      ]);
      var content = renderMessageBody(m, pcs);
      if (m.note) content.appendChild(el('div', { cls: 'nt', text: '[' + m.note + ']' }));
      if (left) art.appendChild(el('details', { cls: 'left-words' }, [el('summary', { text: 'Show the words' }), content]));
      else art.appendChild(content);
      art.appendChild(el('div', { cls: 'foot' }, [el('span', { cls: 'num', text: mNum(number) }), off ? ' | ' + off : null]));
      // versions
      var versions = C.versionsOf(c, id);
      if (versions.length > 1) {
        var at = versions.indexOf(id);
        art.appendChild(el('div', { cls: 'versions' }, [
          el('span', { text: 'Version ' + (at + 1) + ' of ' + versions.length + (C.isExportVersion(c, id) ? ' (the export\'s version)' : '') }),
          el('button', { type: 'button', cls: 'button small', text: 'Previous version', 'aria-label': 'Previous version of ' + mNum(number), disabled: at === 0 ? true : null,
            onclick: function () { chooseVersion(c, versions[at - 1]); } }),
          el('button', { type: 'button', cls: 'button small', text: 'Next version', 'aria-label': 'Next version of ' + mNum(number), disabled: at === versions.length - 1 ? true : null,
            onclick: function () { chooseVersion(c, versions[at + 1]); } })]));
      }
      // leaving out; or, opened from "Find a passage in my book", adding a passage to the Console
      var acts = el('div', { cls: 'actions' });
      if (S.readerConsole) {
        // words selected in the message first are selected in the panel too
        if (!left && m.kind === 'speech' && C.hasWords(m)) acts.appendChild(el('button', { type: 'button', cls: 'button small', text: 'Add a passage to the Console', 'aria-label': 'Add a passage from ' + mNum(number) + ' to the Console',
          onmousedown: function () { var r = selectionIn(art); S.addRange = r ? Object.assign({ key: c.key, node: id }, r) : null; },
          onclick: function () { var r = selectionIn(art); if (r) S.addRange = Object.assign({ key: c.key, node: id }, r); else if (!S.addRange || S.addRange.key !== c.key || S.addRange.node !== id) S.addRange = null; S.addOpen = { key: c.key, node: id }; renderReader(); } }));
      } else if (S.rangeStart && S.rangeStart.key === c.key && number >= S.rangeStart.number) {
        acts.appendChild(el('button', { type: 'button', cls: 'button small', text: 'Leave out to here', 'aria-label': 'Leave out to here, ' + mNum(number), onclick: function () { leaveOutRange(c, S.rangeStart.number, number); } }));
      } else if (left) {
        acts.appendChild(el('button', { type: 'button', cls: 'button small', text: 'Put back', 'aria-label': 'Put back ' + mNum(number), onclick: function () { putBack(c.key, id); } }));
      } else if (!S.rangeStart) {
        var menuId = 'lo-' + number;
        var menu = el('div', { cls: 'menu', id: menuId, role: 'group', 'aria-label': 'Leave out ' + mNum(number), hidden: true });
        var toggle = el('button', { type: 'button', cls: 'button small quiet', text: 'Leave out of the Library...', 'aria-label': 'Leave out of the Library... ' + mNum(number),
          'aria-expanded': 'false', 'aria-controls': menuId });
        toggle.addEventListener('click', function () {
          var opening = menu.hidden;
          menu.hidden = !opening;
          toggle.setAttribute('aria-expanded', opening ? 'true' : 'false');
          if (opening && menu.firstChild) menu.firstChild.focus();
        });
        acts.appendChild(toggle);
        menu.appendChild(el('button', { type: 'button', cls: 'button small', text: 'Leave this message out of the Library', 'aria-label': 'Leave out ' + mNum(number), onclick: function () { leaveOut(c.key, [id]); } }));
        menu.appendChild(el('button', { type: 'button', cls: 'button small', text: 'Leave out from here to...', 'aria-label': 'Leave out from ' + mNum(number) + ' to...', onclick: function () { S.rangeStart = { key: c.key, number: number, node: id, hidden: $('reader-hidden').checked }; S.cutOpen = null; renderReader(); } }));
        if (C.hasWords(m)) menu.appendChild(el('button', { type: 'button', cls: 'button small', text: 'Leave out part of this message', 'aria-label': 'Leave out part of ' + mNum(number), onclick: function () { S.cutOpen = { key: c.key, node: id }; renderReader(); } }));
        acts.appendChild(menu);
      }
      art.appendChild(acts);
      if (!left && pcs.length) {
        var ul = el('ul', { cls: 'cuts' });
        pcs.forEach(function (p) {
          ul.appendChild(el('li', null, [
            el('span', { text: (m.parts.length > 1 ? 'Part ' + (p.part + 1) + ': ' : '') + 'part left out by you (' + C.fmtNum(p.end - p.start) + ' characters)' }),
            el('button', { type: 'button', cls: 'button small', text: 'Put back', 'aria-label': 'Put back the cut part (' + C.fmtNum(p.end - p.start) + ' characters)', onclick: function () { putBackPart(c.key, p); } })]));
        });
        art.appendChild(ul);
      }
      if (S.cutOpen && S.cutOpen.key === c.key && S.cutOpen.node === id) art.appendChild(cutPanel(c, id, m));
      if (S.readerConsole && S.addOpen && S.addOpen.key === c.key && S.addOpen.node === id) art.appendChild(addPanel(c, id, m));
      body.appendChild(art);
    });
    if (!shown) body.appendChild(el('p', { text: 'No messages to show. Hidden messages and tool traffic: ' + (showHidden ? 'shown' : 'not shown') + '.' }));
  }

  /* The words selected inside one part of a message on screen, as that part's own character range
     ({part, start, end}), or null. A cut's words are on screen struck through and count; a folded block's label does not. */
  function selectionIn(art) {
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    var r = sel.getRangeAt(0);
    var texts = art.querySelectorAll('.text[data-part]');
    for (var i = 0; i < texts.length; i++) {
      var t = texts[i];
      if (!t.contains(r.startContainer) || !t.contains(r.endContainer)) continue;
      var at = function (node, off) {
        var x = document.createRange(); x.setStart(t, 0); x.setEnd(node, off);
        var frag = x.cloneContents();
        Array.prototype.forEach.call(frag.querySelectorAll('summary'), function (sm) { sm.remove(); });
        return frag.textContent.length;
      };
      var a = at(r.startContainer, r.startOffset), b = at(r.endContainer, r.endOffset);
      return b > a ? { part: parseInt(t.getAttribute('data-part'), 10), start: a, end: b } : null;
    }
    return null;
  }

  /* A panel with a message's words in a read-only box, so a passage can be selected by keyboard or pointer. Shared by
     "Leave out part of this message" and "Add a passage to the Console". o: {ids: [part, text], group, boxLabel,
     selected(n), act, onAct(range, partNo, panel), onCancel} */
  function selectPanel(m, o) {
    var textParts = [];
    m.parts.forEach(function (p, i) { if (p.type === 'text' && p.text !== '') textParts.push(i); });
    var panel = el('div', { cls: 'cut-panel', role: 'group', 'aria-label': o.group });
    var partNo = o.initial && textParts.indexOf(o.initial.part) >= 0 ? o.initial.part : textParts[0];
    var sel = null;
    if (textParts.length > 1) {
      sel = el('select', { id: o.ids[0] });
      textParts.forEach(function (i) { sel.appendChild(el('option', { value: String(i), text: 'Part ' + (i + 1) + ' of ' + m.parts.length })); });
      sel.value = String(partNo);
      panel.appendChild(el('div', { cls: 'field' }, [el('label', { for: o.ids[0], text: 'Part' }), sel]));
    }
    // not the readonly attribute: Chromium gives a readonly box no caret, so Shift+arrows could not select
    // there. The box is marked read-only for screen readers and turns away every change instead.
    var ta = el('textarea', { id: o.ids[1], 'aria-readonly': 'true', rows: '8', spellcheck: 'false', autocomplete: 'off' });
    var shownNow = '';
    ta.addEventListener('beforeinput', function (e) { e.preventDefault(); });
    ta.addEventListener('input', function () { if (ta.value !== shownNow) { var at = ta.selectionStart; ta.value = shownNow; ta.setSelectionRange(Math.min(at, shownNow.length), Math.min(at, shownNow.length)); } });
    panel.appendChild(el('div', { cls: 'field' }, [el('label', { for: o.ids[1], text: o.boxLabel }), ta]));
    var count = el('p', { cls: 'nt', 'aria-live': 'polite' });
    var preview = el('div', { cls: 'cut-preview' });
    panel.appendChild(count);
    panel.appendChild(preview);
    var doIt = el('button', { type: 'button', cls: 'button primary small', text: o.act, disabled: true });
    var cancel = el('button', { type: 'button', cls: 'button small', text: 'Cancel', onclick: o.onCancel });
    panel.appendChild(el('div', { cls: 'row' }, [doIt, cancel]));
    var said = el('p', { cls: 'status', role: 'status', 'aria-live': 'polite' });
    panel.appendChild(said);
    panel.__said = said;
    var map = null, original = '', range = null;
    function setPart() {
      original = m.parts[partNo].text;
      // a text box shows every line break as one character; map its positions back to the export's own
      var shownText = '';
      map = [];
      // words left out are not shown: a short mark stands in their place, and a selection across it
      // is not taken
      var hides = (o.hide ? o.hide(partNo) : []).slice().sort(function (a, b) { return a.start - b.start; });
      for (var i = 0; i < original.length; i++) {
        var h = hides.filter(function (x) { return x.start <= i && i < x.end; })[0];
        if (h) {
          for (var k = 0; k < LEFT_OUT_MARK.length; k++) { map.push(h.start); shownText += LEFT_OUT_MARK[k]; }
          i = h.end - 1;
          continue;
        }
        map.push(i);
        if (original[i] === '\r') { shownText += '\n'; if (original[i + 1] === '\n') i++; }
        else shownText += original[i];
      }
      map.push(original.length);
      ta.value = shownNow = shownText;
      // the caret starts at the beginning, so Shift+arrows select from the first word
      if (ta.setSelectionRange) ta.setSelectionRange(0, 0);
      update();
    }
    function update() {
      range = null;
      var s = ta.selectionStart, e = ta.selectionEnd;
      if (typeof s === 'number' && e > s && map) {
        var os = map[s], oe = map[e];
        var piece = original.slice(os, oe);
        if (piece.replace(/\r\n?/g, '\n') === ta.value.slice(s, e)) range = { start: os, end: oe, text: piece };
      }
      doIt.disabled = !range;
      count.textContent = range ? o.selected(range.end - range.start) : 'Nothing selected';
      preview.textContent = range ? range.text : '';
    }
    ['select', 'keyup', 'mouseup', 'input'].forEach(function (t) { ta.addEventListener(t, update); });
    document.addEventListener('selectionchange', function onSel() {
      if (!document.body.contains(ta)) { document.removeEventListener('selectionchange', onSel); return; }
      if (document.activeElement === ta) update();
    });
    if (sel) sel.addEventListener('change', function () { partNo = parseInt(sel.value, 10); setPart(); });
    doIt.addEventListener('click', function () { if (range) o.onAct(range, partNo, panel); });
    setTimeout(function () {
      setPart();
      // a selection made in the message before the panel opened is selected here, when it can be shown whole
      var ini = o.initial;
      if (ini && ini.part === partNo && map) {
        var s0 = map.indexOf(ini.start), e0 = map.indexOf(ini.end);
        ta.focus();
        if (s0 >= 0 && e0 > s0) { ta.setSelectionRange(s0, e0); update(); }
        return;
      }
      ta.focus();
    }, 0);
    panel.__select = function (s, e) { ta.focus(); ta.setSelectionRange(s, e); update(); };
    return panel;
  }

  var LEFT_OUT_MARK = '[left out]';

  /* The cut panel. */
  function cutPanel(c, id, m) {
    return selectPanel(m, { ids: ['cut-part', 'cut-text'], group: 'Leave out part of this message', boxLabel: 'Select the passage to leave out',
      selected: function (n) { return 'To be left out: ' + C.fmtNum(n) + ' characters'; }, act: 'Leave out the selected passage',
      onCancel: function () { S.cutOpen = null; renderReader(); },
      onAct: function (range, partNo) {
        S.cuts[c.key] = C.addPartCut(cutsFor(c.key), id, partNo, range.start, range.end);
        S.cutOpen = null;
        changed();
      } });
  }

  /* Add a passage to the Console: the range is kept by message id, part and characters; its words are always
     printed from the chat file, never from the selection. */
  function addPanel(c, id, m) {
    var ini = S.addRange && S.addRange.key === c.key && S.addRange.node === id ? S.addRange : null;
    S.addRange = null;
    return selectPanel(m, { ids: ['con-add-part', 'con-add-text'], group: 'Add a passage to the Console', boxLabel: 'Select the words to add', initial: ini,
      selected: function (n) { return 'Selected: ' + C.fmtNum(n) + ' characters'; }, act: 'Add to the Console',
      hide: function (partNo) { return (cutsFor(c.key).parts || []).filter(function (p) { return p.node === id && p.part === partNo; }); },
      onCancel: function () { S.addOpen = null; renderReader(); },
      onAct: function (range, partNo, panel) {
        var why = conAddRange(c.key, id, partNo, range.start, range.end);
        if (why) { panel.__said.textContent = why; return; }
        S.addOpen = null;
        renderReader();
      } });
  }

  function changed() {
    S.searchIndex = null;
    forgetFacts(readerKey);
    renderReader();
    clearLibraryResult();
  }

  function leaveOut(key, nodes) {
    var cc = cutsFor(key);
    nodes.forEach(function (n) { cc.leftOut[n] = true; });
    changed();
  }
  /* The range is pinned to the message it started on and to the hidden switch as it was then. A change of version
     or of the switch while it is open ends it (see chooseVersion and the switch), so the end can never land on a
     message that was not on screen when the range began. */
  function leaveOutRange(c, from, to) {
    var start = S.rangeStart;
    var path = C.keptPath(c, S.choices);
    S.rangeStart = null;
    if (!start || start.key !== c.key || path[from - 1] !== start.node || $('reader-hidden').checked !== start.hidden) { renderReader(); return; }
    var showHidden = start.hidden;
    var nodes = path.filter(function (id, i) { return i + 1 >= from && i + 1 <= to && (showHidden || c.nodes[id].msg.kind === 'speech'); });
    leaveOut(c.key, nodes);
  }
  function putBack(key, node) { delete cutsFor(key).leftOut[node]; changed(); }
  function putBackPart(key, p) {
    var cc = cutsFor(key);
    cc.parts = cc.parts.filter(function (x) { return x !== p; });
    changed();
  }

  function chooseVersion(c, id) {
    var scroll = $('reader-body').scrollTop;
    var forks = C.chooseVersion(c, C.forksOf(c, S.choices), id);
    if (Object.keys(forks).length) S.choices[c.key] = forks; else delete S.choices[c.key];
    S.rangeStart = null; // a range begun on another version ends here
    renderReader();
    $('reader-body').scrollTop = scroll;
    clearLibraryResult();
  }

  function useExportVersion() {
    delete S.choices[readerKey];
    S.rangeStart = null;
    renderReader();
    clearLibraryResult();
  }

  /* ------------------------------------------------------------ the Library */

  /* What a save reads, but for what each home holds (made from these) and the stages' own files. */
  function baseOptions() {
    var v = document.querySelector('input[name=vsize]:checked');
    var chosen = S.loaded ? S.loaded.conversations.filter(function (c) { return S.chosen[c.key]; }).map(function (c) { return c.key; }) : [];
    return {
      loaded: S.loaded, chosen: chosen, choices: S.choices, cuts: S.cuts,
      beingName: $('being-name').value, stewardName: $('steward-name').value,
      volumeSize: v ? parseInt(v.value, 10) : 30000, includeHidden: $('include-hidden').checked,
      timeZone: S.timeZone || undefined,
      savedByHand: { customInstructions: $('ta-ci').value, savedMemories: $('ta-mem').value },
      checklist: checklist(), hashes: S.hashes, movingIn: S.movingIn, folderId: S.folderId, console: S.console, further: S.further
    };
  }
  function libOptions() {
    var o = baseOptions();
    o.has = hasNow();
    o.addOn = [GF.folderAddOn(o.further), oldLifeMapAddOn(), CON.folderAddOn(o.console, function (a) { return conEnv(a); })];
    return o;
  }

  function checklist() {
    var out = {};
    document.querySelectorAll('.checklist input[type=checkbox]').forEach(function (b) { out[b.getAttribute('data-key')] = b.checked; });
    return out;
  }

  function clearLibraryResult() {
    S.library = null; S.movingCounts = null;
    if (!$('step-moving').hidden) renderMoving();
    gfBatchesFor = null;
    if (!$('step-further').hidden) renderFurther();
    if (!$('step-console').hidden) renderConsole();
    $('library-result').textContent = '';
    $('library-status').textContent = '';
    $('open-book').hidden = true;
    if (S.bookUrl) { URL.revokeObjectURL(S.bookUrl); S.bookUrl = null; }
    updateSummary();
  }

  /* What the saved folder will hold, with true counts, shown before the click. */
  var summaryTimer = null;
  function updateSummary() {
    clearTimeout(summaryTimer);
    summaryTimer = setTimeout(renderSummary, 120);
  }
  /* The files given that came from an app, by name: a chat pasted here is not a file the person chose. */
  function exportNames() { var p = C.pastedFiles(S.loaded); return S.loaded.given.filter(function (g, i) { return !p[i]; }).map(function (g) { return g.name; }); }
  function summaryLines() {
    var o = libOptions();
    var lines = [];
    if (!S.loaded) lines.push('The Library: none. No chat file is open.');
    else if (!o.chosen.length) lines.push('The Library: none. No conversations are selected.');
    else {
      var n = C.countLibrary(S.loaded.conversations, o);
      var leftParts = [];
      if (n.leftOutMessages) leftParts.push(plural(n.leftOutMessages, 'message', 'messages'));
      if (n.passages) leftParts.push(plural(n.passages, 'passage', 'passages'));
      var left = leftParts.length ? ', ' + leftParts.join(' and ') + ' left out' : '';
      lines.push('The Library: ' + plural(n.conversations, 'conversation', 'conversations') + ', ' + plural(n.messages, 'message', 'messages') + left + '.');
    }
    if (S.loaded) {
      var total = C.exportBytes(S.loaded), kind = C.originalsKind(S.loaded), LEFT = ', including anything left out of the Library.';
      if (total <= C.LARGE_EXPORT_BYTES && kind !== 'one') {
        lines.push(kind === 'paste' ? 'The original: the text you pasted, whole' + LEFT : 'The originals: your files' + (kind === 'both' ? ' and the text you pasted' : '') + ', whole' + LEFT);
      } else if (total <= C.LARGE_EXPORT_BYTES) {
        lines.push('The original: the whole chat file, all ' + plural(S.loaded.conversations.length, 'conversation', 'conversations') + ', including anything left out of the Library.');
      } else {
        lines.push('The original: not inside, because of its size. Keep ' + exportNames().join(', ') + ' (' + fmtBytes(total) + ') separately.');
        if (kind === 'both') lines.push('Inside: the text you pasted, whole.');
      }
    }
    if (S.loaded && o.chosen.length) {
      var hm = S.movingIn.homes, mv = [];
      if (hm.nook) mv.push('For the Nook/');
      if (hm.openWebUI) mv.push('For Open WebUI/');
      if (hm.chatApp) mv.push('For a chat app/');
      if (mv.length) lines.push('Moving in: ' + (mv.length > 1 ? mv.slice(0, -1).join(', ') + ' and ' + mv[mv.length - 1] : mv[0]) + ', each with its steps.');
    }
    if (S.loaded) furtherSummaryLines().forEach(function (l) { lines.push(l); });
    if (S.loaded && CON.hasAnything(S.console)) conSummaryLines(o).forEach(function (l) { lines.push(l); });
    var hand = [];
    if (o.savedByHand.customInstructions) hand.push('custom instructions');
    if (o.savedByHand.savedMemories) hand.push('saved memories');
    if (hand.length) lines.push('Saved by hand: ' + hand.join(', ') + '.');
    return lines;
  }
  function renderSummary() {
    syncReceipts();
    markSteps();
    // what the book leaves out, before Save; an export too large for the folder is not said to be in it
    var big = false;
    if (S.loaded) big = C.exportBytes(S.loaded) > C.LARGE_EXPORT_BYTES;
    $('book-holds').textContent = big ? 'The Library holds the words. Pictures and attached files are not in it, and your chat file is too large to go in the folder.'
      : 'The Library holds the words. Pictures and attached files are not in it. ' + { one: 'The original chat file is kept whole in the ZIP, with every conversation, including ones you did not select.',
        files: 'Your original files are kept whole in the ZIP, with every conversation, including ones you did not select.', paste: 'The text you pasted is kept whole in the ZIP, including anything you leave out.',
        both: 'Your original files and the text you pasted are kept whole in the ZIP, including conversations you did not select.' }[C.originalsKind(S.loaded)] + ' Keep the ZIP private.';
    // by each save button: the ZIP is a private backup, when it holds the whole export
    var backup = S.loaded && !big ? C.backupLine(S.movingIn.homes, C.originalsKind(S.loaded)) : '';
    ['save-backup', 'save-backup-early', 'save-backup-moving', 'save-backup-further', 'save-backup-console'].forEach(function (id) { $(id).textContent = backup; $(id).hidden = !backup; });
    var lines = summaryLines();
    ['save-summary', 'save-summary-early', 'save-summary-moving', 'save-summary-further', 'save-summary-console'].forEach(function (id) {
      var ul = $(id);
      ul.textContent = '';
      lines.forEach(function (l) { ul.appendChild(el('li', { text: l })); });
    });
  }

  async function makeLibrary() {
    showAlert('');
    var o = libOptions();
    if (!o.chosen.length) { $('library-status').textContent = 'No conversations are selected.'; return; }
    $('library-status').textContent = 'Making the Library';
    await tick();
    var lib = C.makeLibrary(S.loaded.conversations, o);
    var book = C.makeBook(lib, S.loaded.conversations, o);
    S.library = lib; S.movingCounts = null;
    updateSummary();
    if (S.bookUrl) URL.revokeObjectURL(S.bookUrl);
    S.bookUrl = URL.createObjectURL(new Blob([book], { type: 'text/html;charset=utf-8' }));
    var msgs = 0;
    lib.volumes.forEach(function (v) { msgs += v.messageCount; });
    var lp = [];
    if (lib.leftOut.messages) lp.push(plural(lib.leftOut.messages, 'message', 'messages'));
    if (lib.leftOut.passages) lp.push(plural(lib.leftOut.passages, 'passage', 'passages'));
    var left = lp.length ? ' Left out by you: ' + lp.join(' and ') + '.' : '';
    $('library-status').textContent = 'The Library is made: ' + plural(lib.volumes.length, 'volume', 'volumes') + ', ' +
      plural(lib.conversations.length, 'conversation', 'conversations') + ', ' + plural(msgs, 'message', 'messages') + '.' + left +
      (lib.loneHalves ? ' ' + plural(lib.loneHalves, 'character', 'characters') + ' in the export ' + (lib.loneHalves === 1 ? 'is' : 'are') + ' damaged and ' + (lib.loneHalves === 1 ? 'shows' : 'show') + ' as \ufffd.' : '');
    var ul = el('ul', { cls: 'files', 'aria-label': 'Files in the Library' });
    lib.catalogParts.concat(lib.indexParts).forEach(function (x) { ul.appendChild(el('li', { text: x.name + (lib.catalogParts.length > 1 || lib.indexParts.length > 1 ? ' | ' + C.fmtNum(x.data.length) + ' characters' : '') })); });
    lib.volumes.forEach(function (v) {
      ul.appendChild(el('li', { text: v.fileName + ' | ' + C.dateRange(v.first, v.last, lib.timeZone) + ' | ' + C.fmtNum(v.characters) + ' characters' }));
    });
    var res = $('library-result');
    res.textContent = '';
    res.appendChild(ul);
    $('open-book').hidden = false;
  }

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = el('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
  }

  /* One folder for both steps. With no conversation chosen it still holds the ticks, the pasted text and the original. */
  async function saveFolder(statusId) {
    showAlert('');
    var status = $(statusId || 'save-status');
    if (waitingLine()) { status.textContent = waitingLine(); return null; }
    var o = libOptions();
    var anything = S.loaded || o.savedByHand.customInstructions || o.savedByHand.savedMemories ||
      Object.keys(o.checklist).some(function (k) { return o.checklist[k]; });
    if (!anything) { status.textContent = 'Nothing to save yet.'; return null; }
    var buttons = [$('save-book'), $('save-folder-early'), $('save-folder-moving'), $('save-folder-further'), $('save-folder-console')];
    buttons.forEach(function (b) { b.disabled = true; });
    try {
      // the folder is tied to the export it was asked for, and to that export's own fingerprints
      if (o.loaded && o.loaded.hashing) { status.textContent = 'Making a fingerprint of the export'; await o.loaded.hashing; }
      o.hashes = null;
      status.textContent = 'Making the folder';
      await tick();
      // "saved" is the record of what went in the folder, taken as its files are made (the folder's files
      // are made before the first wait of the save), not what is here when the ZIP is done
      var making = C.saveFolder(o, { onProgress: async function (name, done, total) {
        status.textContent = 'Copying the original: ' + Math.floor(done * 100 / total) + '%';
        await tick();
      } });
      var snap = recordNow(o);
      var f = await making;
      download(f.blob, f.zipName);
      if (o.loaded) o.loaded.given.forEach(function (g) { freshPastes.delete(g.blob); });
      S.folderId = f.record.folderId; // the next save of this folder keeps its id
      if (S.loaded === o.loaded && S.console === o.console) { S.savedNotes = { ci: o.savedByHand.customInstructions, mem: o.savedByHand.savedMemories }; markSaved(snap); }
      var notes = [];
      if (!f.library && S.loaded) notes.push('No Library was made: no conversations are selected.');
      if (!S.loaded) {
        var holds = ['a Read me'];
        if (o.savedByHand.customInstructions || o.savedByHand.savedMemories) holds.push('the pasted text');
        if (Object.keys(o.checklist).some(function (k) { return o.checklist[k]; })) holds.push('the checklist');
        notes.push('It holds ' + (holds.length > 1 ? holds.slice(0, -1).join(', ') + ' and ' + holds[holds.length - 1] : holds[0]) + '.');
        notes.push('No chat file is in it.');
      }
      if (S.loaded && !f.originalIncluded) notes.push('Keep your export file. It is not inside this folder because of its size.');
      status.textContent = savedAs(SAVED_AS, f, fmtBytes(f.blob.size)) + (notes.length ? ' ' + notes.join(' ') : '');
      return f;
    } catch (e) {
      status.textContent = '';
      showAlert(plainError(e));
      return null;
    } finally {
      buttons.forEach(function (b) { b.disabled = false; });
      syncSaveOff();
    }
  }

  /* While a saved folder waits for its own chat file, nothing can be saved: the line says what is needed. */
  function waitingLine() {
    var r = !S.loaded && S.pendingRestore;
    return r ? 'Saving is off until the chat file of this folder is chosen: ' + r.given.filter(function (g) { return !(r.__held || []).some(function (h) { return h.name === g.name && h.sha256 === g.sha256; }); }).map(function (g) { return g.name; }).join(', ') + '.' : '';
  }
  function syncSaveOff() {
    var off = !!waitingLine();
    ['save-book', 'save-folder-early', 'save-folder-moving', 'save-folder-further', 'save-folder-console'].forEach(function (id) { $(id).disabled = off; });
    ['save-status', 'save-status-early'].forEach(function (id) { if (off) $(id).textContent = waitingLine(); else if ($(id).textContent.indexOf('Saving is off until') === 0) $(id).textContent = ''; });
  }

  async function saveMoving() {
    $('mi-done').hidden = true; markSteps();
    var f = await saveFolder('save-status-moving');
    if (f && f.record && f.record.movingIn) renderMovingDone(f);
    return f;
  }

  /* ------------------------------------------------------------ Save my book, and the done screen */

  /* One move: makes the Library if it is not made, then saves the folder, then says where it went and how to open it. */
  async function saveBook() {
    showAlert('');
    var status = $('save-status');
    if (waitingLine()) { status.textContent = waitingLine(); return null; }
    if (!S.loaded) { status.textContent = 'No chat file is open.'; return null; }
    if (!libOptions().chosen.length) { status.textContent = 'No conversations are selected.'; return null; }
    if (!S.library) await makeLibrary();
    var lines = summaryLines();
    var f = await saveFolder('save-status');
    if (f) showDone(f, lines);
    return f;
  }

  /* Look at the book first: makes the Library if it is not made, then opens the book in a new tab. Saves nothing. */
  async function lookAtBook() {
    if (!S.loaded) return;
    if (!libOptions().chosen.length) { $('save-status').textContent = 'No conversations are selected.'; return; }
    if (!S.library || !S.bookUrl) await makeLibrary();
    if (S.bookUrl) window.open(S.bookUrl, '_blank', 'noopener');
  }

  function clearDone() {
    if (S.saved && S.saved.bookUrl) URL.revokeObjectURL(S.saved.bookUrl);
    S.saved = null;
    $('done').hidden = true;
  }

  function showDone(f, lines) {
    clearDone();
    var book = f.files.filter(function (x) { return /\/Library\.html$/.test(x.name); })[0];
    S.saved = { zipName: f.zipName, size: f.blob.size, bookUrl: book ? URL.createObjectURL(new Blob([book.data], { type: 'text/html;charset=utf-8' })) : null };
    $('done-file').textContent = savedAs(SAVED_AS, f, fmtBytes(f.blob.size));
    $('save-status').textContent = ''; // said once, on this card
    // two ZIPs may sit side by side in Downloads: the saved file is told apart from the chat file by name
    // the example has no chat file the person chose
    var chats = S.loaded && !S.example ? exportNames() : [];
    $('done-find').textContent = ['Find ' + f.zipName + '.', chats.length ? (chats.length === 1 ? 'It is not the chat file you chose, ' : 'It is not one of the chat files you chose: ') + chats.join(', ') + '.' : null, 'Most browsers put saved files in the Downloads folder. This page cannot see which folder yours used.'].filter(Boolean).join(' ');
    $('done-unzip').textContent = 'Unzip it. On Windows: right-click the ZIP file and choose Extract All. On a Mac: double-click the ZIP file. A folder named ' + f.folder + ' appears.';
    $('done-open').textContent = 'In that folder, open Library.html. It opens in your web browser. (On Windows it may be one folder further in, in a second folder named ' + f.folder + '.)';
    $('open-saved-book').hidden = !S.saved.bookUrl;
    $('done-console').textContent = 'Keep talking with ' + ($('being-name').value.trim() || 'your AI') + ': go to The Console';
    var ul = $('done-summary');
    ul.textContent = '';
    lines.forEach(function (l) { ul.appendChild(el('li', { text: l })); });
    $('done').hidden = false;
    var d = $('done');
    if (d.scrollIntoView) d.scrollIntoView({ block: 'start' });
    if (d.focus) d.focus();
  }

  /* ------------------------------------------------------------ Going further */

  /* Going further and Moving in make the Library themselves when a chat file is open and conversations are
     chosen. Returns the line saying why there is none, or ''. */
  function ensureLibrary() {
    if (!S.loaded) return 'No chat file is open.';
    var o = libOptions();
    if (!o.chosen.length) return 'No conversations are selected yet.';
    if (!S.library) { S.library = C.makeLibrary(S.loaded.conversations, o); S.movingCounts = null; }
    return '';
  }

  // the words of the step
  var GF_WHAT = {
    index: 'A short card for each volume: what is in it, and the words someone would search for.',
    lifeMap: 'The journey in chapters, with turning points and {AI}\'s own words.',
    codex: 'What {AI} values, how it decides, how it sounds, and the words and symbols that are its own.'
  };
  var GF_WHO = 'Who makes it';
  var GF_PROMPT_HEAD = 'The prompt';
  var GF_PROMPT_LINE = 'Copy it, and send it with the first batch of volumes.';
  var GF_PROMPT_LABEL = 'The prompt for the {DOC}';
  var GF_COPY_PROMPT = 'Copy the prompt';
  var GF_COPIED_PROMPT = 'Copied the prompt.';
  var GF_BATCH_HEAD = 'The batches';
  var GF_BATCH_LINE = 'Batch {K} of {N}: give {FILES}. {CHARS} characters.';
  var GF_REPLY_LABEL = 'The reply to batch {K}';
  var GF_BACK = 'Back';
  var GF_NEXT = 'Sent, next batch';
  var GF_KEPT = 'Replies kept: {K} of {N}.';
  var GF_LAST_TWO = 'Every batch has a reply. Send these two, one at a time, and wait for each answer:';
  var GF_COPY_EVERY = 'Copy "That is every volume" and every reply';
  var GF_COPY_GO = 'Copy "Go"';
  var GF_COPIED_EVERY = 'Copied "That is every volume" and {N} replies.';
  var GF_COPIED_GO = 'Copied "Go".';
  var GF_LAST_ONE = 'Every batch has a reply. The cards, joined in order, are the Volume Index.';
  var GF_JOIN = 'Join the cards';
  var GF_DOC_HEAD = 'The finished document';
  var GF_DOC_LABEL = 'The finished {DOC}: paste it here, or a corrected version';
  var GF_CHECK = 'Check the quotes';
  var GF_NOTHING = 'Nothing is pasted.';
  var GF_KEEP = 'Keep it as it is';
  var GF_REMOVE = 'Remove the quotes that failed';
  var GF_KEPT_AS = 'Kept as it is.';
  var GF_REMOVED = 'Removed {N}. The rest was checked again.';
  var GF_MADEUP = 'Paste a made-up reply';
  var GF_MADEUP_DOC = 'Paste a made-up document';
  var GF_FAIL_NOT = 'Quote {N}, {LOC}: not found. It begins: "{START}"';
  // a quote given as the AI's words that the steward said; "your words" when no name is given
  var GF_FAIL_WHO = 'Quote {N}, {LOC}: these are {STEWARD}\'s words, not {AI}\'s.';
  var GF_FAIL_WHO_YOU = 'Quote {N}, {LOC}: these are your words, not {AI}\'s.';
  var GF_FAIL_NEAR = 'The message there says: "{SAYS}"';
  var GF_FAIL_LOC = 'Quote {N}: its Locator names no message in the Library: {LOC}.';
  var GF_STALE = 'Changed since the last check.';
  // a document or reply made from the Library as it was before the conversations chosen changed
  var GF_HELD = 'Made from an earlier Library. It goes to the homes\' folders once you paste it again or change it.';
  var GF_REPLY_OLD = 'Made from an earlier Library: not counted.';
  var GF_SKIPPED = 'Going further: skipped.';
  var GF_SUM_DOCS = 'Going further: {LIST}, each with a line on who made it and its check.';
  var GF_SUM_NONE = 'Going further: replies kept, no finished document yet.';
  var GF_OLD_SUM = 'The Life Map made the earlier way, in Life Map/, kept as it was.';
  var GF_OLD_READ_ME = 'Life Map/ holds a Life Map made the earlier way, kept as it was.';
  var GF_MI_NOOK = 'From Going further: {LIST}.';

  function gfFill(t, v) { return t.replace(/\{(AI|STEWARD|DOC|K|N|FILES|CHARS|LOC|START|SAYS|LIST)\}/g, function (m, k) { return v[k] !== undefined ? v[k] : m; }); }
  function gfNames() { return { ai: $('being-name').value.trim() || 'your AI', you: $('steward-name').value.trim() || 'you' }; }
  /* The Going further documents the homes' folders get: not one made from another Library. */
  var gfMaking = false;
  function gfForHomes() {
    // (libOptions asks for this list; the Library made here asks libOptions again, which then skips this step)
    if (GF.present(S.further).length && !S.library && !gfMaking) { gfMaking = true; try { ensureLibrary(); } finally { gfMaking = false; } }
    return GF.readyForHomes(S.further, S.library).map(function (d) { return d.file; });
  }
  function gfReset() { gfBatchesFor = null; if (!$('step-further').hidden) renderFurther(); }
  var gfEls = {}, gfBatchesFor = null, gfBatchList = [];
  function gfBatches() {
    if (gfBatchesFor !== S.library) { gfBatchesFor = S.library; gfBatchList = S.library ? GF.batches(S.library) : []; }
    return gfBatchList;
  }

  /* an icon from the page's own set (inline SVG, hidden from screen readers) */
  var GF_ICONS = { index: 'i-cards', lifeMap: 'i-map', codex: 'i-codex' };
  function icon(id) {
    if (!id || !document.createElementNS) return null;
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), use = document.createElementNS(NS, 'use');
    svg.setAttribute('class', 'ico'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    use.setAttribute('href', '#' + id); svg.appendChild(use);
    return svg;
  }

  function gfBuild() {
    var box = $('gf-docs');
    GF.DOCS.forEach(function (d) {
      var id = d.id, p = 'gf-' + id + '-', e = { doc: d };
      e.what = el('p', { id: p + 'what' });
      e.radios = {};
      var fs = el('fieldset', { cls: 'choice stack' }, [el('legend', { text: GF_WHO })]);
      GF.MAKERS.forEach(function (m) {
        var r = el('input', { type: 'radio', name: p + 'maker', value: m, id: p + 'maker-' + m });
        r.addEventListener('change', function () { if (r.checked) { GF.setMaker(S.further, id, m); gfChanged(); } });
        e.radios[m] = { input: r, span: el('span') };
        fs.appendChild(el('label', null, [r, ' ', e.radios[m].span]));
      });
      e.prompt = el('textarea', { id: p + 'prompt', cls: 'view-text', rows: '8', spellcheck: 'false', readonly: true });
      e.promptLabel = el('label', { for: p + 'prompt', cls: 'visually-hidden' });
      e.promptStatus = el('p', { cls: 'status', role: 'status', 'aria-live': 'polite' });
      var copyPrompt = el('button', { type: 'button', cls: 'button primary', id: p + 'copy', text: GF_COPY_PROMPT });
      copyPrompt.addEventListener('click', async function () {
        var t = e.prompt.value, ok = await copyText(t);
        e.promptStatus.textContent = ok ? GF_COPIED_PROMPT : COPY_FAILED;
      });
      e.batchLine = el('p', { id: p + 'batch', cls: 'gf-batch' });
      e.replyLabel = el('label', { for: p + 'reply' });
      e.reply = el('textarea', { id: p + 'reply', rows: '6', spellcheck: 'false' });
      e.reply.addEventListener('input', function () {
        var doc = S.further.docs[id];
        GF.setReply(S.further, id, doc.at, e.reply.value, S.library);
        gfLight(id); updateSummary();
      });
      e.back = el('button', { type: 'button', cls: 'button', id: p + 'back', text: GF_BACK });
      e.next = el('button', { type: 'button', cls: 'button primary', id: p + 'next', text: GF_NEXT });
      e.madeup = el('button', { type: 'button', cls: 'button', id: p + 'madeup', text: GF_MADEUP });
      e.back.addEventListener('click', function () { var doc = S.further.docs[id]; if (doc.at > 0) doc.at--; gfChanged(); focusFirst([e.reply]); });
      e.next.addEventListener('click', function () { var doc = S.further.docs[id], n = gfBatches().length; if (doc.at < n - 1) doc.at++; gfChanged(); focusFirst([e.reply]); });
      e.madeup.addEventListener('click', function () {
        var doc = S.further.docs[id];
        e.reply.value = window.PresenceExample.furtherReply(id, doc.at + 1, gfVolumesText());
        GF.setReply(S.further, id, doc.at, e.reply.value, S.library);
        gfChanged();
      });
      e.kept = el('p', { cls: 'count', id: p + 'kept', 'aria-live': 'polite' });
      e.replyOld = el('p', { cls: 'note', id: p + 'reply-old', text: GF_REPLY_OLD, hidden: true });
      e.lastLine = el('p');
      e.every = el('button', { type: 'button', cls: 'button', id: p + 'every', text: GF_COPY_EVERY });
      e.go = el('button', { type: 'button', cls: 'button', id: p + 'go', text: GF_COPY_GO });
      e.join = el('button', { type: 'button', cls: 'button', id: p + 'join', text: GF_JOIN });
      e.lastStatus = el('p', { cls: 'status', role: 'status', 'aria-live': 'polite' });
      e.every.addEventListener('click', async function () {
        var n = gfBatches().length, ok = await copyText(GF.everyVolumeText(S.further.docs[id], n));
        e.lastStatus.textContent = ok ? gfFill(GF_COPIED_EVERY, { N: C.fmtNum(n) }) : COPY_FAILED;
      });
      e.go.addEventListener('click', async function () { e.lastStatus.textContent = (await copyText(GF.GO)) ? GF_COPIED_GO : COPY_FAILED; });
      e.join.addEventListener('click', function () { GF.joinCards(S.further, id, gfBatches().length, S.library); gfChanged(); updateSummary(); focusFirst([e.docBox]); });
      e.last = el('div', { cls: 'sub-card', id: p + 'last' }, [e.lastLine, el('div', { cls: 'row' }, d.rounds === 2 ? [e.every, e.go] : [e.join]), e.lastStatus]);
      e.docLabel = el('label', { for: p + 'doc' });
      e.docBox = el('textarea', { id: p + 'doc', rows: '10', spellcheck: 'false', 'aria-describedby': p + 'result' });
      e.docBox.addEventListener('input', function () { GF.setText(S.further, id, e.docBox.value, S.library); gfLight(id); updateSummary(); });
      e.check = el('button', { type: 'button', cls: 'button primary', id: p + 'check', text: GF_CHECK });
      e.madeupDoc = el('button', { type: 'button', cls: 'button', id: p + 'madeup-doc', text: GF_MADEUP_DOC });
      e.checkStatus = el('p', { cls: 'status', role: 'status', 'aria-live': 'polite' });
      e.check.addEventListener('click', function () {
        if (!S.further.docs[id].text.trim()) { e.checkStatus.textContent = GF_NOTHING; return; }
        e.checkStatus.textContent = '';
        GF.runCheck(S.further, id, S.library);
        gfChanged(); updateSummary();
      });
      e.madeupDoc.addEventListener('click', function () { GF.setText(S.further, id, window.PresenceExample.furtherDocument(id, gfVolumesText()), S.library); gfChanged(); updateSummary(); });
      e.result = el('div', { id: p + 'result', cls: 'lm-check', role: 'status', 'aria-live': 'polite' });
      e.keep = el('button', { type: 'button', cls: 'button', id: p + 'keep', text: GF_KEEP });
      e.remove = el('button', { type: 'button', cls: 'button', id: p + 'remove', text: GF_REMOVE });
      e.choiceStatus = el('p', { cls: 'status', role: 'status', 'aria-live': 'polite' });
      e.keep.addEventListener('click', function () { GF.keepAsItIs(S.further, id); e.choiceStatus.textContent = GF_KEPT_AS; updateSummary(); });
      e.remove.addEventListener('click', function () {
        var n = GF.removeFailedIn(S.further, id, S.library);
        gfChanged(); updateSummary();
        e.choiceStatus.textContent = gfFill(GF_REMOVED, { N: plural(n, 'quote', 'quotes') });
        focusFirst([e.check]);
      });
      e.choose = el('div', { cls: 'row', id: p + 'choose' }, [e.keep, e.remove]);
      e.work = el('div', { id: p + 'work' }, [
        el('h4', { text: GF_PROMPT_HEAD }), el('p', { text: GF_PROMPT_LINE }), e.promptLabel, e.prompt, el('div', { cls: 'row' }, [copyPrompt]), e.promptStatus,
        el('h4', { text: GF_BATCH_HEAD }), e.batchLine, e.replyLabel, e.reply, el('div', { cls: 'row' }, [e.back, e.next, e.madeup]), e.replyOld, e.kept, e.last,
        el('h4', { text: GF_DOC_HEAD }), e.docLabel, e.docBox, el('div', { cls: 'row' }, [e.check, e.madeupDoc]), e.checkStatus, e.result, e.choose, e.choiceStatus]);
      e.card = el('div', { cls: 'card gf-doc', id: p + 'card' }, [icon(GF_ICONS[id]), el('h3', { id: p + 'h', text: d.name }), e.what, fs, e.work]);
      box.appendChild(e.card);
      gfEls[id] = e;
    });
  }

  /* The text of the volumes, for the example's made-up replies (they copy its Locator lines). */
  function gfVolumesText() { return S.library ? S.library.volumes.map(function (v) { return v.text; }).join('') : ''; }

  function gfChanged() { renderFurther(); updateSummary(); } // the batch shown is saved too

  /* What changes as a box is typed in: the counts, the last part, the result's freshness. No box is rebuilt. */
  function gfLight(id) {
    var e = gfEls[id], doc = S.further.docs[id], n = gfBatches().length;
    var kept = GF.replies(doc, n).filter(Boolean).length;
    e.kept.textContent = gfFill(GF_KEPT, { K: C.fmtNum(kept), N: C.fmtNum(n) });
    e.replyOld.hidden = !GF.otherLibrary(doc, doc.at);
    e.last.hidden = !GF.allReplied(doc, n);
    gfResult(id);
  }

  function gfResult(id) {
    var e = gfEls[id], doc = S.further.docs[id], ch = GF.checkOf(doc);
    e.result.textContent = '';
    e.choose.hidden = true;
    if (doc.needsReview) e.result.appendChild(el('p', { cls: 'note', text: GF_HELD }));
    if (!ch) { if (doc.checkedOn && doc.text.trim()) e.result.appendChild(el('p', { cls: 'note', text: GF_STALE })); return; }
    GF.report(ch).forEach(function (l) { e.result.appendChild(el('p', { text: l })); });
    var bad = GF.failed(ch);
    if (bad.length) {
      var ul = el('ul', { cls: 'gf-failed' });
      bad.forEach(function (q) {
        var start = q.text.trim().replace(/\s+/g, ' ');
        if (start.length > 80) start = start.slice(0, 80) + '...';
        if (q.result === 'noLocator') ul.appendChild(el('li', { text: gfFill(GF_FAIL_LOC, { N: String(q.n), LOC: q.locator }) }));
        else if (q.speaker === 'steward') { var you = $('steward-name').value.trim(); ul.appendChild(el('li', { text: gfFill(you ? GF_FAIL_WHO : GF_FAIL_WHO_YOU, { N: String(q.n), LOC: q.locator, STEWARD: you, AI: gfNames().ai }) })); }
        else ul.appendChild(el('li', null, [gfFill(GF_FAIL_NOT, { N: String(q.n), LOC: q.locator, START: start }),
          q.nearby ? el('p', { cls: 'meta', text: gfFill(GF_FAIL_NEAR, { SAYS: q.nearby.says.replace(/\s+/g, ' ') }) }) : null]));
      });
      e.result.appendChild(ul);
      e.choose.hidden = false;
    }
  }

  function renderFurther() {
    // the example's names, as on The Console, so its prompts read as they would
    if (S.example && !$('being-name').value.trim() && !$('steward-name').value.trim()) { setNames(window.PresenceExample.NAMES.ai, window.PresenceExample.NAMES.you); clearLibraryResult(); }
    var why = ensureLibrary();
    $('gf-none').hidden = !why;
    $('gf-body').hidden = !!why;
    $('gf-none-line').textContent = why || '';
    if (why) return;
    if (!gfEls.index) gfBuild();
    GF.recheck(S.further, S.library);
    $('gf-old-line').hidden = !(S.oldLifeMap && S.oldLifeMap.files.length);
    $('gf-example-line').hidden = !S.example;
    var nm = gfNames(), n = gfBatches().length;
    GF.DOCS.forEach(function (d) {
      var e = gfEls[d.id], doc = S.further.docs[d.id];
      e.what.textContent = gfFill(GF_WHAT[d.id], { AI: nm.ai });
      GF.MAKERS.forEach(function (m) { e.radios[m].span.textContent = gfFill(GF.MAKER_WORDS[m], { AI: nm.ai }); e.radios[m].input.checked = doc.maker === m; });
      e.work.hidden = !doc.maker;
      if (!doc.maker) return;
      e.promptLabel.textContent = gfFill(GF_PROMPT_LABEL, { DOC: d.name });
      var pt = GF.promptText(d.id, doc.maker, nm, S.library);
      if (e.prompt.value !== pt) e.prompt.value = pt;
      if (doc.at > n - 1) doc.at = Math.max(0, n - 1);
      var b = gfBatches()[doc.at];
      e.batchLine.textContent = b ? gfFill(GF_BATCH_LINE, { K: C.fmtNum(doc.at + 1), N: C.fmtNum(n), FILES: listAnd(b.volumes), CHARS: C.fmtNum(b.characters) }) : '';
      e.replyLabel.textContent = gfFill(GF_REPLY_LABEL, { K: C.fmtNum(doc.at + 1) });
      var r = typeof doc.replies[doc.at] === 'string' ? doc.replies[doc.at] : '';
      if (e.reply.value !== r) e.reply.value = r;
      e.back.disabled = doc.at === 0;
      e.next.disabled = doc.at >= n - 1;
      e.madeup.hidden = !S.example;
      e.madeupDoc.hidden = !S.example;
      e.lastLine.textContent = d.rounds === 2 ? GF_LAST_TWO : GF_LAST_ONE;
      e.docLabel.textContent = gfFill(GF_DOC_LABEL, { DOC: d.name });
      if (e.docBox.value !== doc.text) e.docBox.value = doc.text;
      gfLight(d.id);
    });
  }

  function furtherSummaryLines() {
    var out = [], docs = GF.present(S.further);
    if (docs.length) out.push(gfFill(GF_SUM_DOCS, { LIST: listAnd(docs.map(function (d) { return d.file; })) }));
    else if (S.further.skipped) out.push(GF_SKIPPED);
    else if (GF.hasAnything(S.further)) out.push(GF_SUM_NONE);
    if (S.oldLifeMap && S.oldLifeMap.files.length) out.push(GF_OLD_SUM);
    return out;
  }

  /* A Life Map made the earlier way, from a reopened folder: its files go back in the folder as they were. */
  function oldLifeMapAddOn() {
    var old = S.oldLifeMap;
    return function () { return old && old.files.length ? { files: old.files, record: old.record, recordKey: 'lifeMap', readMe: GF_OLD_READ_ME } : null; };
  }

  /* ---- shared */

  function showText(title, line, text) {
    $('lm-view-title').textContent = title;
    $('lm-view-line').textContent = line;
    $('lm-view-text').value = text;
    var dlg = $('lm-view');
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    $('lm-view-close').focus();
  }

  async function copyText(t) {
    // the copy below puts focus in a box of its own and removes it: focus goes back where it was
    var had = document.activeElement;
    try { return await copyTextAt(t); } finally { if (had && had.focus && document.activeElement !== had && document.contains(had)) had.focus(); }
  }
  async function copyTextAt(t) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(t); return true; } } catch (e) { /* the fallback below */ }
    try {
      var ta = el('textarea', { readonly: true });
      ta.value = t;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand && document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (e2) { return false; }
  }

  function wireFurther() {
    $('gf-back-to-library').addEventListener('click', function () { goStep('library'); });
    $('gf-skip').addEventListener('click', function () { S.further.skipped = true; updateSummary(); goStep('console'); });
    $('lm-view-close').addEventListener('click', function () { $('lm-view').close(); });
    $('save-folder-further').addEventListener('click', function () { return saveFolder('save-status-further'); });
  }

  /* ------------------------------------------------------------ the Console */

  function conReset() { S.conOwnFor = null; $('con-own-status').textContent = ''; $('con-docs-status').textContent = ''; S.conWordsOpened = false; S.conSizesFor = null; S.conEdit = null; S.conEditDraft = null; $('con-edit-said').textContent = ''; $('con-make-status').textContent = ''; $('con-pass-status').textContent = ''; $('con-copy-status').textContent = '';
    Object.keys(ppEls).forEach(function (k) { var e = ppEls[k]; if (e.panel) { e.panel.hidden = true; e.ask.setAttribute('aria-expanded', 'false'); e.reply.value = ''; e.status.textContent = ''; } });
    if (!$('step-console').hidden) renderConsole(); }

  function conTz() { return S.timeZone || C.localZone(); }

  /* What the Console is made from now; with a, from a saved folder's own Library and export. */
  function conEnv(a) {
    var o = libOptions();
    var loaded = a ? a.loaded : S.loaded;
    // the Console names the volumes: the Library is made for it when there is none yet
    if (!a) ensureLibrary();
    return { ctx: LM.checkContext(loaded, a ? Object.assign({}, o, { chosen: a.chosen }) : o), names: { ai: $('being-name').value, you: $('steward-name').value },
      timeZone: a && a.library ? a.library.timeZone : conTz(), library: a ? a.library : S.library, chapters: GF.chapters(S.further, a ? a.library : S.library),
      homeFiles: previewHomeFiles(), date: a ? a.date : undefined };
  }
  /* The Console's home is only which home the preview shows: its files as if that home were ticked. */
  function previewHomeFiles() {
    var h = { nook: 'nook', openwebui: 'openWebUI', chatapp: 'chatApp' }[S.console.home] || 'chatApp';
    var mi = Object.assign({}, S.movingIn, { homes: Object.assign({}, S.movingIn.homes) });
    mi.homes[h] = true;
    // the Nook's own volume count, from the counts Moving in shows
    if (S.library && S.loaded && !S.movingCounts) S.movingCounts = C.movingInCounts(S.library, S.loaded.conversations, libOptions());
    return C.homeFilesFor(C.packagePlan(mi, hasNow()), S.console.home);
  }

  /* The quotes that passed the check in Going further, each found again in the book as a passage the
     Console can take: [{q, passage, text}]. [] when there is none. */
  function conQuotes() {
    if (!S.loaded || !GF.present(S.further).length || ensureLibrary()) return [];
    var ctx = LM.checkContext(S.loaded, libOptions()), out = [];
    GF.passedQuotes(S.further, S.library).forEach(function (q) {
      var r = CON.fromQuote(ctx, q);
      if (r.passage) out.push({ q: q, passage: r.passage, text: q.text });
    });
    return out;
  }

  /* The Console shown is the copy made for the home it is shown as: named by the file it is in that home's
     folder, so it is not taken for Console/Console.md, the copy with no file names in it. */
  var HOME_FILE = { openwebui: { full: 'For Open WebUI/System prompt.txt' }, nook: { full: 'For the Nook/memory/console.md' },
    chatapp: { mid: 'For a chat app/Console (5000).txt', short: 'For a chat app/Console (1500).txt' } };
  function shownFile(home, sz) { return (HOME_FILE[home] || {})[sz.id] || sz.file; }

  function conSummaryLines(o) {
    var st = S.console, out = [];
    if (CON.ownOn(st)) out.push('The Console: the one you already have, as Console.md, kept as you gave it (' + plural(st.own.text.length, 'character', 'characters') + ').');
    else if (st.mode === 'own') { /* the box is empty: no Console is saved, and the one made here waits */ }
    else if (!st.made) out.push('The Console: not made yet. Its answers are kept.');
    else if (!o.chosen.length) out.push('The Console: not saved, because no conversations are selected.');
    else {
      var r = CON.make(st, Object.assign(conEnv(), { home: 'chatapp', homeFiles: {} }));
      if (r.missing) out.push('The Console: not saved, because a name is missing.');
      else {
        // this is Console/, the copy with no file names in it; each home's folder has its own copy
        out.push('The Console: Console/Console.md with no file names in it (' + plural(r.made.sizes[0].count, 'character', 'characters') + '), Console (5000).txt, Console (1500).txt and where each line came from, with ' + plural(r.kept.length, 'passage', 'passages') + '.');
        out.push(PASSPORT_SUMMARY);
      }
    }
    if (st.docs.length) out.push('Their own writings: ' + plural(st.docs.length, 'other document', 'other documents') + ' for your AI.');
    return out;
  }
  var PASSPORT_SUMMARY = 'The Passport: Passport.md, with its answers in passport.json.';

  function conChanged() { renderConsole(); updateSummary(); }

  /* Where will you talk with the AI? Choosing a home on The Console also ticks it in Moving in; it never
     unticks one. */
  function chooseConHome(v) {
    S.console.home = v; S.homeChosen = true;
    var h = CON_TO_HOME[v];
    // the choice moves Moving in's starting tick, until a tick there is changed by hand
    if (!S.homesTouched) carryHome();
    else if (h && !S.movingIn.homes[h]) { S.movingIn.homes[h] = true; $('mi-done').hidden = true; markSteps(); }
    conChanged();
  }

  /* ---- the Passport form: one field per question, each typed, or asked of the AI and its reply pasted */

  var ppEls = {};
  var ASK_BUTTON = 'Ask {AI}';
  var ASK_REPLY_LABEL = 'Paste {AI}\'s reply here';
  var ASK_USE = 'Use this reply';
  // where the question goes, and where its reply comes back
  var ASK_COPIED = 'Copied the question for {AI}. Paste it into a chat with {AI}, then paste the reply in the box above.';
  var ASK_QUESTION = 'The question: {Q}';
  var FROM_REPLY = 'From {AI}\'s reply, pasted by you.';
  var FROM_YOU = 'Your words.';
  var FROM_CHAT = 'From the chat file: {MODEL}. Typing here puts your words in its place.';
  var FIELD_COUNT_OVER = '{N} of {MAX} characters. Longer than {MAX}: it is not in the Console or the Passport.';
  var MORE_SUMMARY = 'More';
  var OLD_NOT_BACK = 'Answers from the earlier Console questions were not put back: The Console now asks them as a Passport.';

  function ppBuild() {
    var groups = {};
    CON.GROUPS.forEach(function (g) {
      if (g.id === 'quick') { groups.quick = $('pp-quick'); return; }
      var box = el('div', { cls: 'pp-group', id: 'pp-group-' + g.id });
      var h = el('h4', { id: 'pp-head-' + g.id });
      box.appendChild(h);
      groups[g.id] = box;
      ppEls['head:' + g.id] = { head: h, group: g };
      $('pp-groups').appendChild(box);
    });
    CON.FIELDS.forEach(function (f) {
      var id = 'pp-' + f.key, e = { field: f };
      e.label = el('label', { for: id, id: id + '-label' });
      e.box = el('textarea', { id: id, rows: String(f.rows || 2), spellcheck: 'false', 'aria-describedby': id + '-said' });
      e.said = el('p', { cls: 'count', id: id + '-said', 'aria-live': 'polite' });
      e.box.addEventListener('input', function () {
        var cur = S.console.fields[f.key];
        // the AI's reply stays its reply until its words are changed
        CON.setField(S.console, f.key, e.box.value, cur && cur.from === 'reply' && cur.text === e.box.value ? 'reply' : 'you');
        clearTimeout(conTimer); conTimer = setTimeout(conChanged, 150);
      });
      var kids = [e.label, e.box, e.said];
      if (f.ask) {
        e.ask = el('button', { type: 'button', cls: 'button small', id: id + '-ask', 'aria-expanded': 'false', 'aria-controls': id + '-panel', 'aria-describedby': id + '-label' });
        e.panel = el('div', { cls: 'paste-panel pp-ask', id: id + '-panel' });
        e.panel.hidden = true;
        e.q = el('p', { cls: 'pp-question' });
        e.replyLabel = el('label', { for: id + '-reply' });
        e.reply = el('textarea', { id: id + '-reply', rows: '4', spellcheck: 'false' });
        e.use = el('button', { type: 'button', cls: 'button small primary', text: ASK_USE, 'aria-describedby': id + '-label' });
        e.status = el('p', { cls: 'status', role: 'status', 'aria-live': 'polite' });
        e.ask.addEventListener('click', async function () {
          var ai = $('being-name').value.trim() || 'your AI';
          e.panel.hidden = false;
          e.ask.setAttribute('aria-expanded', 'true');
          e.status.textContent = (await copyText(CON.askText(f.key))) ? ASK_COPIED.split('{AI}').join(ai) : COPY_FAILED;
          focusFirst([e.reply]);
        });
        e.use.addEventListener('click', function () {
          if (!e.reply.value.trim()) { e.status.textContent = 'Nothing is pasted.'; return; }
          CON.setField(S.console, f.key, e.reply.value, 'reply');
          e.box.value = e.reply.value;
          e.reply.value = ''; e.status.textContent = '';
          e.panel.hidden = true; e.ask.setAttribute('aria-expanded', 'false');
          conChanged();
          focusFirst([e.box]);
        });
        e.panel.appendChild(e.q); e.panel.appendChild(e.replyLabel); e.panel.appendChild(e.reply);
        e.panel.appendChild(el('div', { cls: 'row' }, [e.use])); e.panel.appendChild(e.status);
        kids.push(el('div', { cls: 'row' }, [e.ask]), e.panel);
      }
      if (f.key === 'symbols') kids.push(symbolsSuggest(e));
      e.wrap = el('div', { cls: 'field pp-field', id: id + '-field' }, kids);
      groups[f.group].appendChild(e.wrap);
      ppEls[f.key] = e;
    });
  }

  /* Symbols suggested from the history: the AI's own most used symbols, each with a count and one message;
     a tick puts it in the field, an untick takes it out. Nothing goes in unless it is ticked. */
  var SYM_BUTTON = 'Suggest from the history';
  var SYM_NONE = 'No symbols found in {AI}\'s messages.';
  var SYM_RUNS = 'Strings of symbols that come back:';
  var SYM_SINGLE = 'The symbols {AI} uses most:';
  var SYM_COUNT = '{N}, in {M}.';
  var SYM_EXAMPLE = 'For example, {DATE}, in "{TITLE}": {EXCERPT}';
  function symbolsSuggest(e) {
    var btn = el('button', { type: 'button', cls: 'button small', id: 'pp-symbols-suggest', 'aria-expanded': 'false', 'aria-controls': 'pp-symbols-found', text: SYM_BUTTON });
    var panel = el('div', { cls: 'paste-panel', id: 'pp-symbols-found' });
    panel.hidden = true;
    btn.addEventListener('click', function () {
      var open = panel.hidden;
      panel.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) renderSymbols(panel, e);
    });
    return el('div', null, [el('div', { cls: 'row' }, [btn]), panel]);
  }
  function renderSymbols(panel, e) {
    panel.textContent = '';
    var ai = $('being-name').value.trim() || 'your AI';
    if (ensureLibrary()) return;
    var sug = GF.suggestSymbols(S.library, S.loaded.conversations);
    if (!sug.runs.length && !sug.symbols.length) { panel.appendChild(el('p', { text: SYM_NONE.replace('{AI}', function () { return ai; }) })); return; }
    var k = 0;
    function group(head, items) {
      if (!items.length) return;
      panel.appendChild(el('p', { text: head.replace('{AI}', function () { return ai; }) }));
      var ul = el('ul', { cls: 'pp-symbols' });
      items.forEach(function (x) {
        var id = 'pp-sym-' + (k++);
        var cur = (S.console.fields.symbols || {}).text || '';
        var box = el('input', { type: 'checkbox', id: id, 'aria-describedby': id + '-said' });
        box.checked = cur.indexOf(x.text) >= 0;
        box.addEventListener('change', function () {
          var now = (S.console.fields.symbols || {}).text || '';
          CON.setField(S.console, 'symbols', box.checked ? GF.addSymbol(now, x.text) : GF.removeSymbol(now, x.text), 'you');
          e.box.value = (S.console.fields.symbols || {}).text || '';
          clearTimeout(conTimer); conTimer = setTimeout(conChanged, 150);
        });
        var ex = x.example, cut = /^(\.\.\.)?([\s\S]*?)(\.\.\.)?$/.exec(ex.excerpt);
        // the message's own words in an element of their own, the dots that say it is cut outside it
        var said = SYM_EXAMPLE.replace('{DATE}', function () { return C.fmtDate(ex.time, conTz()); }).replace('{TITLE}', function () { return ex.title; }).split('{EXCERPT}');
        ul.appendChild(el('li', null, [el('div', { cls: 'check' }, [box, el('label', { for: id, cls: 'pp-symbol', text: x.text })]),
          el('p', { cls: 'meta', id: id + '-said' }, [SYM_COUNT.replace('{N}', function () { return plural(x.count, 'time', 'times'); }).replace('{M}', function () { return plural(x.messages, 'message', 'messages'); }) + ' ' + said[0],
            cut[1] || '', el('span', { cls: 'pp-symbol-said', text: cut[2] }), cut[3] || '', said[1] || ''])]));
      });
      panel.appendChild(ul);
    }
    group(SYM_RUNS, sug.runs);
    group(SYM_SINGLE, sug.symbols);
  }

  function renderPassport(ai) {
    var st = S.console, known = null;
    $('pp-more-summary').textContent = MORE_SUMMARY;
    Object.keys(ppEls).forEach(function (k) {
      var e = ppEls[k];
      if (e.head) { var t = e.group.head.replace(/^\{AI\}/, function () { return atStart(ai); }).replace(/\{AI\}/g, function () { return ai; }); if (e.head.textContent !== t) e.head.textContent = t; return; }
      var f = e.field, a = st.fields[f.key], text = a ? a.text : '';
      var lab = CON.question(f.key, ai);
      if (e.label.textContent !== lab) e.label.textContent = lab;
      if (e.box.value !== text) e.box.value = text;
      var said = '';
      if (a && a.text.length > CON.FIELD_MAX) said = FIELD_COUNT_OVER.replace('{N}', function () { return C.fmtNum(a.text.length); }).replace(/\{MAX\}/g, function () { return C.fmtNum(CON.FIELD_MAX); });
      else if (a) said = a.from === 'reply' ? FROM_REPLY.replace('{AI}', function () { return ai; }) : FROM_YOU;
      else if (f.key === 'birthModel') {
        if (known === null) known = S.loaded && libOptions().chosen.length ? CON.knownFacts(conEnv(), conTz()) : {};
        if (known.birthModel) said = FROM_CHAT.replace('{MODEL}', function () { return known.birthModel; });
      }
      if (e.said.textContent !== said) e.said.textContent = said;
      if (e.ask) {
        var b = ASK_BUTTON.replace('{AI}', function () { return ai; });
        if (e.ask.textContent !== b) e.ask.textContent = b;
        e.q.textContent = ASK_QUESTION.replace('{Q}', function () { return CON.askText(f.key); });
        e.replyLabel.textContent = ASK_REPLY_LABEL.replace('{AI}', function () { return ai; });
      }
    });
  }

  /* Edit on a line that holds an answer: its question on the form, opened and focused. */
  function editAnswer(key) {
    var e = ppEls[key];
    if (!e) return;
    if (e.field.group !== 'quick') $('pp-more').open = true;
    if (e.wrap.scrollIntoView) e.wrap.scrollIntoView({ block: 'center' });
    focusFirst([e.box]);
  }

  function renderConsole() {
    var ok = !!S.loaded && libOptions().chosen.length > 0;
    $('con-none').hidden = ok;
    $('con-body').hidden = !ok;
    $('con-none-line').textContent = S.loaded ? 'No conversations are selected yet.' : 'No chat file is open.';
    if (!ok) return;
    if (S.example && !S.example.consoleFilled) { S.example.consoleFilled = true; exampleConsole().then(function () { conChanged(); }); }
    $('con-example-line').hidden = !S.example;
    var st = S.console;
    $('con-being-name').value = $('being-name').value; $('con-steward-name').value = $('steward-name').value;
    document.querySelectorAll('input[name=con-home]').forEach(function (r) { r.checked = r.value === st.home; });
    var marks = conQuotes();
    $('con-lifemap-line').textContent = marks.length ? 'Quotes from Going further can go in the Console.' : 'No quotes from Going further yet. A Console can be made without them.';
    var ai = $('being-name').value.trim() || 'your AI';
    $('con-home-legend').textContent = 'Where will you talk with ' + ai + '?';
    // its own words come before Make, folded shut
    $('con-words-summary').textContent = 'Add some of ' + ai + '\'s own words (optional)';
    renderPassport(ai);
    renderConWords(marks);
    renderConOwn(ai);
    renderDocs(ai);
    renderConMade();
  }

  /* Make a Console here, or I already have a Console: one large box, kept as given, with its length beside
     the 1,500 and 5,000 limits. */
  function renderConOwn() {
    var st = S.console, own = st.mode === 'own';
    document.querySelectorAll('input[name=con-mode]').forEach(function (r) { r.checked = r.value === st.mode; });
    $('con-own').hidden = !own;
    $('con-form').hidden = own;
    var ta = $('con-own-text'), sig = st.own ? st.own.sha256 : '';
    if (S.conOwnFor !== sig) { ta.value = st.own ? st.own.text : ''; S.conOwnFor = sig; }
    $('con-own-count').textContent = st.own ? plural(st.own.text.length, 'character', 'characters') + '. ' + C.ownFits(st.own.text.length) : '';
  }

  /* Other documents for the AI: each with its name, its size and Remove. */
  function renderDocs(ai) {
    $('con-docs-summary').textContent = 'Other documents for ' + ai;
    var ul = $('con-docs-list');
    ul.textContent = '';
    S.console.docs.forEach(function (d, i) {
      var id = 'con-doc-rm-' + i;
      ul.appendChild(el('li', null, [el('span', { text: d.name }), el('span', { cls: 'meta', text: fmtBytes(d.bytes) }),
        el('button', { type: 'button', cls: 'button small', id: id, text: 'Remove', 'aria-label': 'Remove ' + d.name, onclick: function () {
          CON.removeDoc(S.console, i);
          $('con-docs-status').textContent = DOC_REMOVED.replace('{FILE}', function () { return d.name; });
          conChanged();
          focusFirst(['con-doc-rm-' + i, 'con-doc-rm-' + (i - 1), 'con-docs-add']);
        } })]));
    });
  }
  var DOC_REMOVED = '{FILE} is taken out.';
  var DOCS_ADDED = 'Added: {FILES}.';
  var OWN_NOT_TEXT = '{FILE} could not be opened here: it is not a text file.';
  var OWN_OPENED = 'Opened {FILE}. It is kept as it is.';
  var OWN_GOES = 'Console.md is the Console for every home. Moving in puts it in each home\'s folder as it is.';

  /* A file read belongs to the history that asked for it: when another history (or the example) opens
     while it is read, its words are dropped, with every file read with it. */
  async function addDocFiles(list) {
    var added = [], why = [], st = S.console, got = [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      // a file far longer than the most a document may hold is turned away without reading it all
      got.push(f.size > CON.DOC_MAX * 4 ? null : new Uint8Array(await f.arrayBuffer()));
      if (S.console !== st) return;
    }
    list.forEach(function (f, j) {
      var r = got[j] === null ? CON.DOC_TOO_BIG.replace('{FILE}', function () { return f.name; }) : CON.addDoc(st, f.name, got[j]);
      if (r) why.push(r); else added.push(f.name);
    });
    $('con-docs-status').textContent = (added.length ? DOCS_ADDED.replace('{FILES}', function () { return listAnd(added); }) + (why.length ? ' ' : '') : '') + why.join(' ');
    conChanged();
  }

  async function openOwnFile(f) {
    var st = S.console, u8 = new Uint8Array(await f.arrayBuffer());
    if (S.console !== st) return;
    var t = CON.textOf(u8);
    if (t === null) { $('con-own-status').textContent = OWN_NOT_TEXT.replace('{FILE}', function () { return f.name; }); return; }
    CON.setOwn(S.console, t, 'file', f.name);
    S.conOwnFor = null;
    $('con-own-status').textContent = OWN_OPENED.replace('{FILE}', function () { return f.name; });
    conChanged();
  }

  /* The passages: the quotes that passed the check in Going further, and the ones found in the book. */
  function renderConWords(marks) {
    var st = S.console;
    $('con-count').textContent = 'Passages chosen: ' + C.fmtNum(st.passages.length) + ' of at most ' + CON.PASSAGES_MAX + '.';
    $('con-gf').hidden = !marks.length;
    var nm = { ai: $('being-name').value.trim() || 'your AI', you: $('steward-name').value.trim() || 'you' };
    function card(m, idp, i) {
      var p = m.passage, id = idp + i, msg = S.loaded.conversations.filter(function (c) { return c.key === p.key; })[0].nodes[p.node].msg;
      // every card's box is labelled "In the Console": its passage tells them apart
      var box = el('input', { type: 'checkbox', id: id, 'aria-describedby': id + '-words' });
      box.checked = CON.isIn(st, p);
      box.addEventListener('change', function () {
        var why = CON.setPassage(st, p, box.checked, m.text);
        $('con-pass-status').textContent = why || '';
        conChanged();
        focusFirst([id]); // the cards were rebuilt
      });
      return el('li', { cls: 'con-card' + (msg.role === 'user' ? ' yours' : '') }, [
        el('blockquote', { cls: 'passage', id: id + '-words', text: m.text }),
        el('p', { cls: 'meta', text: 'Said by ' + (msg.role === 'user' ? nm.you : nm.ai) + ', ' + C.fmtDate(msg.time, conTz()) + '. From the ' + m.q.docName + ', quote ' + m.q.n + '. ' + plural(m.text.length, 'character', 'characters') + '.' }),
        el('div', { cls: 'check' }, [box, el('label', { for: id, text: 'In the Console' })]),
        box.checked ? intoChoice(p, id + '-into', id + '-words') : null]);
    }
    var list = $('con-gf-list');
    list.textContent = '';
    marks.forEach(function (m, i) { list.appendChild(card(m, 'con-gf-', i)); });
    // passages from the book, and any chosen passage Going further no longer shows
    var shown = {};
    marks.forEach(function (m) { shown[CON.refOf(m.passage)] = true; });
    var ul = $('con-book-list');
    ul.textContent = '';
    var ctx = S.loaded ? LM.checkContext(S.loaded, libOptions()) : null;
    var nrm = 0;
    st.passages.forEach(function (p) {
      if (shown[CON.refOf(p)]) return;
      var rmId = 'con-rm-' + (nrm++);
      var r = CON.check(ctx, p);
      var who = r.msg ? (r.msg.role === 'user' ? nm.you : nm.ai) : '';
      ul.appendChild(el('li', { cls: 'con-card' + (r.msg && r.msg.role === 'user' ? ' yours' : '') }, [
        r.ok ? el('blockquote', { cls: 'passage', text: r.text }) : el('p', { cls: 'note', text: 'No longer in the Library: ' + r.why + '.' }),
        r.msg ? el('p', { cls: 'meta', text: 'Said by ' + who + ', ' + C.fmtDate(r.msg.time, conTz()) + ', in "' + r.conv.title + '". ' + (p.source === 'lifemap' ? 'From the Life Map.' : p.source === 'further' ? 'From Going further.' : 'From the Library.') }) : null,
        intoChoice(p, rmId + '-into', null),
        el('div', { cls: 'row' }, [el('button', { type: 'button', cls: 'button small', id: rmId, text: 'Remove', 'aria-label': 'Remove this passage from the Console', onclick: function () { CON.setPassage(st, p, false); conChanged(); focusFirst([rmId, 'con-rm-' + (nrm - 2), 'con-find']); } })])]));
    });
    renderFindList();
  }

  /* Where a chosen passage goes in the Console: Lines of yours, Words and phrases, or In your own words. */
  var INTO_LABEL = 'Goes in';
  function intoChoice(p, id, describedBy) {
    var cur = (S.console.passages.filter(function (x) { return CON.refOf(x) === CON.refOf(p); })[0] || {}).into || 'own';
    var sel = el('select', { id: id, 'aria-describedby': describedBy });
    CON.PASSAGE_INTO.forEach(function (w) { var o = el('option', { value: w, text: CON.INTO_WORDS[w] }); if (w === cur) o.setAttribute('selected', ''); sel.appendChild(o); });
    sel.value = cur;
    sel.addEventListener('change', function () { CON.setInto(S.console, p, sel.value); conChanged(); focusFirst([id]); });
    return el('div', { cls: 'field con-into' }, [el('label', { for: id, text: INTO_LABEL }), sel]);
  }

  function renderFindList() {
    var ul = $('con-find-list');
    ul.textContent = '';
    if ($('con-find-panel').hidden || !S.loaded) return;
    var q = $('con-find-search').value.trim().toLowerCase();
    var convs = C.sortForLibrary(S.loaded.conversations.filter(function (c) { return S.chosen[c.key]; }), S.choices, S.cuts);
    if (q) convs = convs.filter(function (c) { return C.searchText(c, S.cuts, S.choices, hiddenOn()).indexOf(q) >= 0; });
    convs.slice(0, PAGE).forEach(function (c) {
      var f = factsOf(c);
      ul.appendChild(el('li', null, [el('span', { cls: 'title', text: c.title }),
        el('button', { type: 'button', cls: 'button small read', text: 'Read', 'aria-label': 'Read ' + c.title, onclick: function () { S.readerConsole = true; S.addOpen = null; openReader(c.key); } }),
        el('div', { cls: 'meta', text: C.dateRange(f.first, f.last, zone()) + ' | ' + plural(f.messages, 'message', 'messages') })]));
    });
    if (!convs.length) ul.appendChild(el('li', { cls: 'meta', text: 'No conversation in the Library holds these words.' }));
    else if (convs.length > PAGE) ul.appendChild(el('li', { cls: 'meta', text: 'Showing ' + C.fmtNum(PAGE) + ' of ' + C.fmtNum(convs.length) + '.' }));
  }

  /* Adds a selected range from the reader. Returns null, or why it was turned away. */
  function conAddRange(key, node, part, start, end) {
    var ctx = LM.checkContext(S.loaded, libOptions());
    var r = CON.fromRange(ctx, key, node, part, start, end);
    if (r.error) return r.error;
    if (CON.isIn(S.console, r.passage)) return 'This passage is already in the Console.';
    var why = CON.setPassage(S.console, r.passage, true);
    if (why) return why;
    $('reader-added').textContent = 'Added to the Console: ' + plural(end - start, 'character', 'characters') + '. Passages chosen: ' + C.fmtNum(S.console.passages.length) + ' of at most ' + CON.PASSAGES_MAX + '.';
    updateSummary();
    return null;
  }

  var KIND_WORDS = CON.KIND;
  var COPY_FAILED = 'This browser did not let the page copy. Select the text above and copy it yourself.';
  function renderConMade() {
    var st = S.console, card = $('con-made');
    if (st.mode === 'own') { renderOwnMade(card); return; }
    if (!st.made) { card.hidden = true; return; }
    var r = CON.make(st, conEnv());
    if (r.missing) { card.hidden = true; $('con-make-status').textContent = CON.missingLine(r.missing); return; }
    card.hidden = false;
    $('con-dropped').hidden = !r.droppedLine;
    $('con-dropped').textContent = r.droppedLine;
    var pv = $('con-preview');
    pv.textContent = '';
    r.made.blocks.forEach(function (b) {
      var mark = el('div', { cls: 'con-mark' }, [el('span', { text: KIND_WORDS[b.kind] })]);
      var body;
      if (b.key && S.conEdit === b.key) body = conEditor(b);
      else {
        body = el('div', { cls: 'con-text', text: b.empty ? 'This part is left out.' : b.text });
        if (b.key) body.id = 'con-part-' + b.key;
        else if (b.field) body.id = 'con-answer-' + b.field;
        if (b.empty) body.className = 'con-text con-empty';
      }
      if (b.key && S.conEdit !== b.key) mark.appendChild(el('button', { type: 'button', cls: 'button small con-edit', text: 'Edit', 'data-key': b.key, 'aria-describedby': 'con-part-' + b.key,
        onclick: function () { S.conEdit = b.key; S.conEditDraft = null; $('con-edit-said').textContent = ''; renderConMade(); var t = $('con-edit-text'); if (t && t.focus) t.focus(); } }));
      // a line that holds an answer is changed through its question on the form
      if (b.field) mark.appendChild(el('button', { type: 'button', cls: 'button small con-edit-answer', text: 'Edit', 'data-field': b.field, 'aria-describedby': 'con-answer-' + b.field,
        onclick: function () { editAnswer(b.field); } }));
      pv.appendChild(el('div', { cls: 'con-block ' + b.kind + (b.head ? ' con-head' : '') + (b.first ? '' : ' joined') }, [mark, body]));
    });
    var ul = $('con-sizes');
    ul.textContent = '';
    // Open WebUI and the Nook take the full size only; the shorter sizes are for a chat app
    r.made.sizes.filter(function (sz) { return st.home === 'chatapp' || sz.id === 'full'; }).forEach(function (sz) {
      var st2 = el('p', { cls: 'status', role: 'status', 'aria-live': 'polite' }), name = shownFile(st.home, sz);
      ul.appendChild(el('li', null, [el('p', null, [el('strong', { text: name }), ': ' + CON.countLine(sz)]),
        (sz.id !== 'full' || sz.leaves !== 'Leaves out nothing.') ? el('p', { cls: 'meta', text: sz.leaves }) : null,
        // a size longer than its limit is not offered to copy
        sz.over ? null : el('div', { cls: 'row' }, [el('button', { type: 'button', cls: 'button small', text: 'Copy', 'aria-label': 'Copy ' + name, onclick: async function () {
          st2.textContent = (await copyText(sz.text)) ? 'Copied ' + name + '.' : COPY_FAILED;
          if (st2.textContent === COPY_FAILED) showText(name, plural(sz.count, 'character', 'characters') + '.', sz.text);
        } })]), st2]));
    });
    // for ChatGPT or another chat app: where it goes, and one button for each plan's size
    var chat = st.home === 'chatapp', z = r.made.sizes;
    $('con-chatgpt').hidden = !chat;
    $('con-chatgpt-where').textContent = C.CHATGPT_WHERE;
    $('con-chatgpt-phone').textContent = C.CHATGPT_PHONE;
    $('con-chatgpt-replaces').textContent = C.CHATGPT_REPLACES + ' ' + C.CHATGPT_NEW;
    $('con-copy-1500').hidden = z[2].over; $('con-copy-5000').hidden = z[1].over;
    $('con-chatgpt-over').hidden = !z[2].over;
    $('con-chatgpt-over').textContent = z[1].over ? 'The Console is longer than 5,000 characters. Shorter answers or shorter edits are needed.'
      : 'The Console is longer than 1,500 characters. Shorter answers or shorter edits are needed for the free plan.';
    if (S.conSizesFor !== st.home) { S.conSizesFor = st.home; $('con-all-sizes').open = !chat; }
    var goes = { chatapp: 'For a chat app\'s instructions box: Console (1500).txt for a box of up to 1,500 characters, Console (5000).txt for one of up to 5,000.',
      openwebui: 'For Open WebUI: Console.md, as the system prompt. Moving in puts it in For Open WebUI/System prompt.txt.', nook: 'For the Nook: Console.md, as one memory file. Moving in puts it in For the Nook/memory/console.md.' }[st.home] || '';
    $('con-goes').textContent = goes;
  }

  /* The Console written elsewhere, as the AI will read it: one block, marked, never changed. */
  function renderOwnMade(card) {
    var st = S.console;
    if (!CON.ownOn(st)) { card.hidden = true; return; }
    card.hidden = false;
    $('con-dropped').hidden = true;
    var pv = $('con-preview');
    pv.textContent = '';
    pv.appendChild(el('div', { cls: 'con-block elsewhere' }, [el('div', { cls: 'con-mark' }, [el('span', { text: KIND_WORDS.elsewhere })]), el('div', { cls: 'con-text', text: st.own.text })]));
    $('con-chatgpt').hidden = true;
    var ul = $('con-sizes'), n = st.own.text.length, said = el('p', { cls: 'status', role: 'status', 'aria-live': 'polite' });
    ul.textContent = '';
    ul.appendChild(el('li', null, [el('p', null, [el('strong', { text: 'Console.md' }), ': ' + plural(n, 'character', 'characters') + '. ' + C.ownFits(n)]),
      el('div', { cls: 'row' }, [el('button', { type: 'button', cls: 'button small', text: 'Copy', 'aria-label': 'Copy Console.md', onclick: async function () {
        said.textContent = (await copyText(st.own.text)) ? 'Copied Console.md.' : COPY_FAILED;
        if (said.textContent === COPY_FAILED) showText('Console.md', plural(n, 'character', 'characters') + '.', st.own.text);
      } })]), said]));
    if (S.conSizesFor !== 'own') { S.conSizesFor = 'own'; $('con-all-sizes').open = true; }
    $('con-goes').textContent = OWN_GOES;
  }

  /* The box for changing one part in the page's words: kept as typed, or the page's words put back. */
  /* A part's "##" heading is shown above the box and kept as it is; the box holds the words under it. A
     part that is only a heading (the title, "From you") has its heading's words in the box, without the marks. */
  function splitHead(text) {
    var m = /^(#{1,6} )([^\n]*)(?:\n([\s\S]*))?$/.exec(text || '');
    return m ? { marks: m[1], head: m[2], body: m[3] === undefined ? null : m[3] } : { marks: '', head: '', body: text || '' };
  }
  /* after Save my words, Put back or Cancel the box is gone: focus goes back to that part's Edit */
  function editBack(key) {
    if (!lostFocus()) return;
    focusFirst(Array.prototype.filter.call($('con-preview').querySelectorAll('button.con-edit'), function (x) { return x.getAttribute('data-key') === key; }).concat(['con-made']));
  }
  function conEditor(b) {
    var cur = splitHead(b.edited ? b.text : b.page), pg = splitHead(b.page);
    var headOnly = pg.marks && pg.body === null;
    var draftOf = function (t) { var x = splitHead(t); return headOnly ? (x.marks ? x.head : t) : (x.marks ? (x.body || '') : t); };
    var ta = el('textarea', { id: 'con-edit-text', rows: String(Math.min(12, Math.max(3, b.page.split('\n').length + 2))), spellcheck: 'false' });
    ta.value = S.conEditDraft === null || S.conEditDraft === undefined ? draftOf(b.edited ? b.text : b.page) : S.conEditDraft;
    ta.addEventListener('input', function () { S.conEditDraft = ta.value; });
    var said = el('p', { id: 'con-edit-status', cls: 'status', role: 'status', 'aria-live': 'polite' });
    function done(line) { S.conEdit = null; S.conEditDraft = null; conChanged(); $('con-edit-said').textContent = line; editBack(b.key); }
    // what is saved: the heading as it is, then the words; empty words leave the part out
    function whole(v) {
      if (!v.trim()) return '';
      if (headOnly) return pg.marks + v.replace(/\n+/g, ' ');
      return cur.marks ? cur.marks + cur.head + '\n' + v : v;
    }
    return el('div', { cls: 'con-editor' }, [
      !headOnly && cur.marks ? el('p', { cls: 'con-edit-head', text: cur.head }) : null,
      el('label', { for: 'con-edit-text', text: headOnly ? 'Your words for this heading' : 'Your words for this part' }), ta,
      el('div', { cls: 'row' }, [
        el('button', { type: 'button', cls: 'button primary small', text: 'Save my words', onclick: function () {
          var why = CON.setEdit(S.console, b.key, whole(ta.value));
          if (why) { said.textContent = why; return; }
          done(!ta.value.trim() ? 'This part is left out of the Console.' : 'Your words are kept for this part.');
        } }),
        el('button', { type: 'button', cls: 'button small', text: 'Put back the page\'s words', onclick: function () { CON.putBackEdit(S.console, b.key); done('The page\'s words are back for this part.'); } }),
        el('button', { type: 'button', cls: 'button small', text: 'Cancel', onclick: function () { S.conEdit = null; S.conEditDraft = null; renderConMade(); editBack(b.key); } })]),
      said]);
  }

  async function makeConsole() {
    var st = S.console, status = $('con-make-status');
    var nb = $('being-name').value.trim(), ns = $('steward-name').value.trim();
    var missing = !nb && !ns ? 'both' : !nb ? 'ai' : !ns ? 'you' : null;
    if (missing) { status.textContent = CON.missingLine(missing); return false; }
    st.made = true;
    status.textContent = 'The Console is made. It is below.';
    conChanged();
    var card = $('con-made');
    if (card.scrollIntoView) card.scrollIntoView({ block: 'start' });
    if (card.focus) card.focus();
    return true;
  }

  /* The example: its names, so one button makes a Console. Going further is the person's to walk. */
  async function exampleConsole() {
    var ex = window.PresenceExample;
    if (!$('being-name').value.trim() && !$('steward-name').value.trim()) { setNames(ex.NAMES.ai, ex.NAMES.you); clearLibraryResult(); }
  }

  var conTimer = null;
  function wireConsole() {
    ppBuild();
    $('con-back').addEventListener('click', function () { goStep(S.loaded ? 'library' : 'save'); });
    // the home here changes the preview and the counts; and ticks that home in Moving in
    document.querySelectorAll('input[name=con-home]').forEach(function (r) { r.addEventListener('change', function () {
      if (r.checked) chooseConHome(r.value);
    }); });
    $('con-make').addEventListener('click', makeConsole);
    // a Console written elsewhere, and the other documents for the AI
    document.querySelectorAll('input[name=con-mode]').forEach(function (r) { r.addEventListener('change', function () { if (r.checked) { S.console.mode = r.value; conChanged(); } }); });
    $('con-own-text').addEventListener('input', function () {
      // the words are kept at once, so a save straight after a paste holds them; only the screen waits
      var own = CON.setOwn(S.console, $('con-own-text').value, 'pasted');
      S.conOwnFor = own ? own.sha256 : '';
      clearTimeout(conTimer);
      conTimer = setTimeout(function () {
        $('con-own-status').textContent = '';
        conChanged();
      }, 150);
    });
    $('con-own-open').addEventListener('click', function () { var i = $('con-own-file'); i.value = ''; i.click(); });
    $('con-own-file').addEventListener('change', function (e) { var f = e.target.files && e.target.files[0]; if (f) openOwnFile(f).then(function () { focusFirst(['con-own-open']); }); });
    $('con-docs-add').addEventListener('click', function () { var i = $('con-docs-file'); i.value = ''; i.click(); });
    $('con-docs-file').addEventListener('change', function (e) { var l = Array.prototype.slice.call(e.target.files || []); if (l.length) addDocFiles(l).then(function () { focusFirst(['con-docs-add']); }); });
    [['con-copy-1500', 2], ['con-copy-5000', 1]].forEach(function (b) {
      $(b[0]).addEventListener('click', async function () {
        var r = CON.make(S.console, conEnv()), sz = r.made.sizes[b[1]];
        if (r.missing || sz.over) return;
        var ok = await copyText(sz.text);
        $('con-chatgpt-status').textContent = ok ? 'Copied ' + sz.file + '. ' + plural(sz.count, 'character', 'characters') + '.' : COPY_FAILED;
        if (!ok) showText(sz.file, plural(sz.count, 'character', 'characters') + '.', sz.text);
      });
    });
    $('con-find').addEventListener('click', function () {
      var p = $('con-find-panel'), open = p.hidden;
      p.hidden = !open;
      $('con-find').setAttribute('aria-expanded', open ? 'true' : 'false');
      renderFindList();
      if (open) $('con-find-search').focus();
    });
    var findTimer = null;
    $('con-find-search').addEventListener('input', function () { clearTimeout(findTimer); findTimer = setTimeout(renderFindList, 200); });
    $('save-folder-console').addEventListener('click', function () { return saveFolder('save-status-console'); });
    $('to-moving').addEventListener('click', function () { goStep('moving'); });
  }

  /* ------------------------------------------------------------ wiring */

  /* A status line set again to the words it already holds is said again by a screen reader. The counts and
     the saved-answer line are set on every change to the screen, so they take new words only. A line that answers a
     button (class status) is left as it is: pressing again says it again. */
  function quietRepeats() {
    try {
      var d = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
      Array.prototype.forEach.call(document.querySelectorAll('.count[aria-live]'), function (e) {
        Object.defineProperty(e, 'textContent', { configurable: true, get: function () { return d.get.call(this); },
          set: function (v) { var t = v === null || v === undefined ? '' : String(v); if (d.get.call(this) !== t || this.children.length) d.set.call(this, t); } });
      });
    } catch (e) { /* an older browser says it again */ }
  }

  function wire() {
    quietRepeats();
    wireTheme();
    $('go-save').addEventListener('click', function () { goStep('save'); });
    $('go-library').addEventListener('click', function () { goStep('library'); });
    $('to-library').addEventListener('click', function () { goStep('library'); });
    $('back-to-save').addEventListener('click', function () { goStep('save'); });
    $('go-moving').addEventListener('click', function () { goStep('moving'); });
    $('go-further').addEventListener('click', function () { goStep('further'); });
    $('to-further').addEventListener('click', function () { goStep('further'); });
    wireFurther();
    wireConsole();
    $('go-console').addEventListener('click', function () { goStep('console'); });
    $('to-console').addEventListener('click', function () { goStep('console'); });
    $('back-to-library').addEventListener('click', function () { goStep('library'); });
    $('alert-close').addEventListener('click', function () { showAlert(''); });
    $('mi-tail').addEventListener('change', function () { setMoving('tail', $('mi-tail').checked); });
    $('mi-owui').addEventListener('change', function () { setMoving('openWebUIChats', $('mi-owui').checked); });
    $('mi-nook').addEventListener('change', function () { setMoving('nookLibrary', $('mi-nook').checked); });
    Object.keys(HOME_IDS).forEach(function (h) { $(HOME_IDS[h]).addEventListener('change', function () { setHome(h, $(HOME_IDS[h]).checked); }); });
    $('mi-to-console').addEventListener('click', function () { goStep('console'); });
    $('mi-tail-n').addEventListener('change', function () { setMoving('tailMessages', C.tailCount($('mi-tail-n').value)); });
    $('save-folder-moving').addEventListener('click', saveMoving);

    $('try-example').addEventListener('click', openExample);
    $('example-close').addEventListener('click', closeExample);
    $('start-over').addEventListener('click', function () { return startOver(); });
    $('open-guide').addEventListener('click', function () { var d = $('guide-box'); if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); $('guide-close').focus(); });
    $('guide-close').addEventListener('click', function () { $('guide-box').close(); });
    [['ta-ci', 'ck-ci'], ['ta-mem', 'ck-mem']].forEach(function (pair) {
      $(pair[0]).addEventListener('input', function () { if ($(pair[0]).value.trim()) $(pair[1]).checked = true; updateSummary(); });
    });
    $('pick-export').addEventListener('change', function (e) { loadFiles(e.target.files); e.target.value = ''; });
    $('pick-saved').addEventListener('change', function (e) { if (e.target.files[0]) openSaved(e.target.files[0]); e.target.value = ''; });

    var drop = $('drop');
    ['dragenter', 'dragover'].forEach(function (t) {
      drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (t) {
      drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files.length) loadFiles(e.dataTransfer.files); });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    var searchTimer = null;
    $('search').addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { S.search = $('search').value; S.shown = PAGE; renderList(); }, 200);
    });
    $('sort').addEventListener('change', function () { S.shown = PAGE; renderList(); });
    $('f-model').addEventListener('change', function () { setFilter('model', $('f-model').value); });
    $('f-group').addEventListener('change', function () { setFilter('group', $('f-group').value); });
    $('f-ticked').addEventListener('change', function () { setFilter('ticked', $('f-ticked').value); });
    ['paste-chat', 'paste-more'].forEach(function (id) { $(id).addEventListener('click', function () { openPaste(); }); });
    $('paste-close').addEventListener('click', closePaste);
    $('paste-box').addEventListener('cancel', function (e) { e.preventDefault(); closePaste(); });
    $('paste-find').addEventListener('click', findSpeakers);
    $('paste-back').addEventListener('click', function () { P.back = true; pasteSay(''); renderPaste(); $('paste-text').focus(); });
    $('paste-add').addEventListener('click', function () { return addPasted(); });
    $('paste-remove').addEventListener('click', function () { return removePasted(); });
    $('paste-swap').addEventListener('click', function () { pasteChange(function (l) { l.forEach(function (m, i) { l[i] = { who: other(m.who), lines: m.lines }; }); }); });
    $('paste-undo').addEventListener('click', function () { P.messages = P.undo.pop(); P.split = null; P.open = {}; renderPaste(); $(P.undo.length ? 'paste-undo' : 'paste-swap').focus(); });
    $('paste-file').addEventListener('change', function () { var f = $('paste-file').files[0]; if (f) pasteFromFile(f); $('paste-file').value = ''; });
    // the files already given are read again together with the new ones
    $('add-file').addEventListener('click', function () { $('pick-more').click(); });
    $('pick-more').addEventListener('change', function () {
      var more = Array.prototype.slice.call($('pick-more').files || []);
      if (more.length === 1 && TEXT_FILE.test(more[0].name)) pasteFromFile(more[0]);
      else if (more.some(function (f) { return TEXT_FILE.test(f.name); })) showAlert('Text files are opened one at a time, with Paste a chat.', true);
      else if (more.length && S.loaded) readAgain(givenBlobs().concat(more));
      $('pick-more').value = '';
    });
    ['from', 'to'].forEach(function (k) {
      var box = $('f-' + k);
      box.addEventListener('input', function () { dateBox(k, false); });
      box.addEventListener('change', function () { dateBox(k, true); });
    });
    $('clear-filters').addEventListener('click', clearFilters);
    $('select-all').addEventListener('click', function () { setAll(true); });
    $('select-none').addEventListener('click', function () { setAll(false); });
    $('pick-stretch').addEventListener('click', function () { if (S.loaded) setStretch({ of: S.loaded, first: null }, 'stretch-stop'); });
    // focus goes to the first conversation just shown (Show more may now be hidden)
    $('show-more').addEventListener('click', function () { var was = S.shown; S.shown += PAGE; renderList(); focusFirst(['cv-' + was, 'show-more']); });

    $('reader-close').addEventListener('click', function () { $('reader').close(); });
    $('reader').addEventListener('close', function () {
      var fromConsole = S.readerConsole;
      S.rangeStart = null; S.cutOpen = null; S.readerConsole = false; S.addOpen = null; $('reader-added').textContent = '';
      renderList();
      if (fromConsole && !$('step-console').hidden) { renderConsole(); var f = $('con-find'); if (f.focus) f.focus(); }
      // the list was rebuilt: focus goes back to the Read button that opened the reader
      else {
        var key = readerKey;
        var back = function () { if (lostFocus()) focusFirst(Array.prototype.filter.call($('conv-list').querySelectorAll('button.read'), function (b) { return b.getAttribute('data-key') === key; }).concat(['search'])); };
        back(); setTimeout(back, 0);
      }
    });
    $('reader-hidden').addEventListener('change', function () { S.rangeStart = null; renderReader(); });
    $('reader-chosen').addEventListener('change', function () { setChosen(readerKey, $('reader-chosen').checked); });
    $('reader-export-version').addEventListener('click', useExportVersion);

    ['being-name', 'steward-name'].forEach(function (id) { $(id).addEventListener('change', clearLibraryResult); });
    // the Console's two name boxes are the same two names as on Save my book, kept in step
    [['being-name', 'con-being-name'], ['steward-name', 'con-steward-name']].forEach(function (pair) {
      $(pair[0]).addEventListener('input', function () { $(pair[1]).value = $(pair[0]).value; syncReceipts(); });
      $(pair[1]).addEventListener('input', function () { $(pair[0]).value = $(pair[1]).value; syncReceipts(); });
      $(pair[1]).addEventListener('change', clearLibraryResult);
    });
    // the switch changes what the Library holds, so the list, its counts, the filters and search follow it
    $('include-hidden').addEventListener('change', function () { S.searchIndex = null; clearLibraryResult(); renderList(); });
    document.querySelectorAll('input[name=vsize]').forEach(function (r) { r.addEventListener('change', clearLibraryResult); });
    $('make-library').addEventListener('click', makeLibrary);
    $('open-book').addEventListener('click', function () { if (S.bookUrl) window.open(S.bookUrl, '_blank', 'noopener'); });
    $('save-book').addEventListener('click', saveBook);
    $('open-saved-book').addEventListener('click', function () { if (S.saved && S.saved.bookUrl) window.open(S.saved.bookUrl, '_blank', 'noopener'); });
    $('done-other').addEventListener('click', function () { goStep('other'); });
    $('done-console').addEventListener('click', function () { goStep('console'); });
    $('look-book').addEventListener('click', lookAtBook);
    $('jump-save').addEventListener('click', function () { var c = $('book-card'); if (c.scrollIntoView) c.scrollIntoView({ block: 'start' }); $('save-book').focus(); });
    $('go-other').addEventListener('click', function () { goStep('other'); });
    // the one-line path on small screens
    $('steps-now').addEventListener('click', function () {
      var open = $('steps-now').getAttribute('aria-expanded') !== 'true';
      stepsOpen(open);
    });
    // a step chosen from the open list: the list folds, and focus goes back to the line, which now names that step
    $('steps-list').addEventListener('click', function (ev) {
      if (!(ev.target.closest && ev.target.closest('.step')) || $('steps-now').getAttribute('aria-expanded') !== 'true') return;
      stepsOpen(false);
      if (window.getComputedStyle($('steps-now')).display !== 'none' && lostFocus()) $('steps-now').focus();
    });
    $('steps-list').addEventListener('keydown', function (ev) {
      if (/^Esc(ape)?$/.test(ev.key) && $('steps-now').getAttribute('aria-expanded') === 'true') { stepsOpen(false); $('steps-now').focus(); }
    });
    $('save-folder-early').addEventListener('click', function () { return saveFolder('save-status-early'); });

    // a change to any box, choice or text field on the page refreshes the summary, and with it the saved
    // cards: a control whose state a save writes cannot be left out, the checklist's boxes included
    ['input', 'change'].forEach(function (t) { document.addEventListener(t, updateSummary); });
    window.addEventListener('beforeunload', function (e) {
      if (leaving) return;
      if (unsavedNow() || (P && (P.messages || $('paste-text').value.trim()))) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  wire();
  goStep('save');
  markSaved(); // nothing is saved yet, and nothing is here
  renderSummary();
  /* A page opened at an address ending "#example" starts the made-up example, just as Try an example does,
     so a website can link to it. The example is inside this page; nothing is fetched. */
  function startFromAddress() { var h = window.location && window.location.hash; if (h === '#example') return openExample(true); }
  startFromAddress();
  // for checks run by the builder; holds no data until a file is chosen
  window.PresencePage = { state: S, renderFurther: renderFurther, leaveOutRange: leaveOutRange, chooseVersion: chooseVersion, setFilter: setFilter, clearFilters: clearFilters, filtersLine: filtersLine, loadFiles: loadFiles, libOptions: libOptions, saveMoving: saveMoving, renderMoving: renderMoving, hasNow: hasNow, openSaved: openSaved, makeLibrary: makeLibrary, goStep: goStep,
    renderReader: renderReader, openReader: openReader, saveFolder: saveFolder, openExample: openExample, closeExample: closeExample,
    summaryLines: summaryLines, startFromAddress: startFromAddress, saveBook: saveBook, lookAtBook: lookAtBook, readDate: readDate, renderMoving: renderMoving, setMoving: setMoving,
    renderConsole: renderConsole, chooseConHome: chooseConHome, makeConsole: makeConsole, conAddRange: conAddRange, conEnv: function () { return conEnv(); }, conQuotes: function () { return conQuotes(); },
    // the Passport form's fields, for the checks
    startOver: startOver, readAgain: readAgain, openPaste: openPaste, addPasted: addPasted, correctPasted: correctPasted, paste: function () { return P; },
    passportFields: ppEls, setChosen: setChosen, unsavedLine: unsavedLine, unsavedNow: unsavedNow };
})();
