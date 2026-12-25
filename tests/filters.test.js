'use strict';
/* Tests: three filters for the conversation list, behind one closed "More filters" control. */
const test = require('node:test');
const assert = require('node:assert/strict');
// the walk page's first-evening prompts are kept word for word: "Just the catalog for now." is one of them
// the Console template is kept word for word: "not a generic assistant" is in it
const OWNERS_WORDS = /Just the catalog for now\.|you are not a generic assistant/g;
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const C = require('../src/core.js');
const H = require('./helpers.js');

const ROOT = path.join(__dirname, '..');
const DAY = 86400;
const T0 = Date.UTC(2025, 1, 1, 12, 0, 0) / 1000; // 2025-02-01 12:00 UTC

function screen() {
  const elements = new Map();
  class Element {
    constructor() { this.value = ''; this.events = {}; this.checked = false; this.items = []; this.textContent = ''; this.hidden = false; this.disabled = false; this.attrs = {}; }
    get textContent() { return this._text; }
    set textContent(v) { this._text = v; this.items = []; }
    addEventListener(name, fn) { this.events[name] = fn; }
    removeEventListener(name, fn) { if (this.events[name] === fn) delete this.events[name]; } close() { this.open = false; } // for the question before a new file
    appendChild(c) { this.items.push(c); } setAttribute(k, v) { this.attrs[k] = v; } scrollIntoView() {} click() {} remove() {} focus() {}
  }
  const document = {
    body: new Element(),
    getElementById(id) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createTextNode(s) { return s; }, createElement(tag) { const e = new Element(); e.tag = tag; return e; }, addEventListener() {}
  };
  const window = { PresenceWords: require('../src/words.js'), PresenceCore: C, PresenceLifeMap: require('../src/lifemap.js'), PresenceConsole: require('../src/console.js'), PresenceFurther: require('../src/further.js'), scrollTo() {}, addEventListener() {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/ui.js'), 'utf8'),
    { document, window, Blob, File, console, URL, clearTimeout, setTimeout: (fn, ms) => (ms > 1000 ? 0 : setTimeout(fn, ms)) });
  const get = (id) => document.getElementById(id);
  // the options of a select, as [value, text]
  const options = (id) => get(id).items.map((o) => [o.attrs.value, o.textContent]);
  return { ui: window.PresencePage, S: window.PresencePage.state, get, options };
}

/* A ChatGPT conversation: turns alternate user and assistant; models[i] is the model of the i-th reply.
   style 'old' gives children keys and gizmo_id; style 'new' gives no children keys and conversation_template_id. */
function chatgpt({ id, title, start, models, group, gizmoType, style = 'old', words = 'plain words', branchModel }) {
  const mapping = { root: { id: 'root', message: null, parent: null, children: [] } };
  let prev = 'root', t = start, n = 0;
  const add = (nid, role, text, model, parent) => {
    const meta = model ? { model_slug: model } : {};
    mapping[nid] = { id: nid, parent, children: [], message: { id: nid, author: { role }, create_time: t, content: { content_type: 'text', parts: [text] }, metadata: meta, recipient: 'all' } };
    mapping[parent].children.push(nid);
    t += 60;
  };
  models.forEach((m) => {
    add('u' + n, 'user', 'Question ' + n + ' ' + words, null, prev);
    if (branchModel && n === 0) add('b' + n, 'assistant', 'Other version ' + words, branchModel, 'u' + n);
    add('a' + n, 'assistant', 'Answer ' + n + ' ' + words, m, 'u' + n);
    prev = 'a' + n; n++;
  });
  if (style === 'new') Object.values(mapping).forEach((x) => { delete x.children; });
  const c = { id, conversation_id: id, title, create_time: start, update_time: t, mapping, current_node: prev };
  if (group && style === 'old') { c.gizmo_id = group; c.gizmo_type = gizmoType || (group.startsWith('g-p-') ? 'snorlax' : 'gpt'); }
  if (group && style === 'new') c.conversation_template_id = group;
  if (!group && style === 'old') c.gizmo_id = null;
  return c;
}

function openwebui({ id, title, start, model, folder }) {
  const messages = {
    m1: { id: 'm1', parentId: null, childrenIds: ['m2'], role: 'user', content: 'Hello ' + title, timestamp: start },
    m2: { id: 'm2', parentId: 'm1', childrenIds: [], role: 'assistant', content: 'Reply ' + title, timestamp: start + 60, model }
  };
  const item = { id, title, created_at: start, updated_at: start + 60, chat: { id, title, models: [model], history: { currentId: 'm2', messages } } };
  if (folder !== undefined) item.folder_id = folder;
  return item;
}

function chatgptSet(style) {
  return [
    chatgpt({ id: 'c1', title: 'Garden notes', start: T0, models: ['gpt-4o', 'gpt-4o'], group: 'g-p-garden', style }),
    chatgpt({ id: 'c2', title: 'Garden plan two', start: T0 + 10 * DAY, models: ['gpt-4o'], group: 'g-p-garden', style, words: 'tomato' }),
    chatgpt({ id: 'c3', title: 'Recipe helper', start: T0 + 20 * DAY, models: ['o3'], group: 'g-recipes123', style }),
    chatgpt({ id: 'c4', title: 'Loose chat one', start: T0 + 30 * DAY, models: ['gpt-4o', 'o3'], style, words: 'tomato' }),
    chatgpt({ id: 'c5', title: 'Loose chat two', start: T0 + 40 * DAY, models: ['gpt-5'], style, branchModel: 'gpt-4o' }),
    chatgpt({ id: 'c6', title: 'Garden plan three', start: T0 + 50 * DAY, models: ['gpt-5'], group: 'g-p-garden', style })
  ];
}

const asFile = (obj, name) => new File([JSON.stringify(obj)], name);
const shownTitles = (s) => s.S.order.map((k) => s.S.loaded.conversations.find((c) => c.key === k).title);

async function load(rows, name) {
  const s = screen();
  await s.ui.loadFiles([asFile(rows, name || 'conversations.json')]);
  return s;
}

for (const style of ['old', 'new']) {
  test(`ChatGPT ${style === 'old' ? 'gizmo_id' : 'conversation_template_id'} export: groups, kinds and labels`, async () => {
    const L = await C.loadExport([asFile(chatgptSet(style), 'conversations.json')]);
    const facts = (c) => C.listFacts(c, {});
    const groups = C.groupsOf(L.conversations, facts);
    assert.deepEqual(groups.map((g) => [g.id, g.kind, g.count]), [['g-p-garden', 'project', 3], ['g-recipes123', 'gpt', 1]]);
    const label = C.groupLabel(groups[0]);
    assert.equal(label, 'Project, 3 conversations, 2025-02-01 to 2025-03-23, begins with "Garden notes"');
    assert.equal(C.groupLabel(groups[1]), 'Custom GPT, 1 conversation, 2025-02-21, begins with "Recipe helper"');
    groups.forEach((g) => assert.ok(!C.groupLabel(g).includes(g.id)));
    const models = C.modelCounts(L.conversations, facts);
    assert.deepEqual(models.map((m) => [m.name, m.count]), [['gpt-4o', 3], ['gpt-5', 2], ['o3', 2]]);
  });

  test(`ChatGPT ${style}: each filter alone, with search, and together`, async () => {
    const s = await load(chatgptSet(style));
    assert.equal(s.S.order.length, 6);
    assert.equal(s.get('chosen-count').textContent, '6 shown of 6. 0 selected.');
    assert.equal(s.get('filters-on').hidden, true);
    // the choices are built for the person: no raw id in any label
    const groupOpts = s.options('f-group');
    assert.deepEqual(groupOpts.slice(0, 2), [['', 'Any'], [C.NO_GROUP, 'None']]);
    groupOpts.slice(2).forEach(([v, t]) => assert.ok(!t.includes(v)));
    assert.equal(s.get('f-group-field').hidden, false);
    assert.deepEqual(s.options('f-model')[0], ['', 'Any model']);
    assert.deepEqual(s.options('f-model')[1], ['gpt-4o', 'gpt-4o: 3 conversations']);

    s.ui.setFilter('model', 'gpt-4o');
    // c5's other version came from gpt-4o, but the kept path is gpt-5: no match
    assert.deepEqual(shownTitles(s), ['Garden notes', 'Garden plan two', 'Loose chat one']);
    assert.equal(s.get('chosen-count').textContent, '3 shown of 6. 0 selected.');
    assert.equal(s.get('filters-on').hidden, false);
    assert.equal(s.get('filters-on-text').textContent, 'Filters on: model gpt-4o.');
    assert.equal(s.get('select-all').textContent, 'Select all 3 shown');

    s.ui.setFilter('group', C.NO_GROUP);
    assert.deepEqual(shownTitles(s), ['Loose chat one']);
    assert.equal(s.get('filters-on-text').textContent, 'Filters on: model gpt-4o, no custom GPT or project.');
    s.ui.setFilter('model', '');
    assert.deepEqual(shownTitles(s), ['Loose chat one', 'Loose chat two']);
    s.ui.setFilter('group', 'g-p-garden');
    assert.deepEqual(shownTitles(s), ['Garden notes', 'Garden plan two', 'Garden plan three']);
    assert.equal(s.get('filters-on-text').textContent, 'Filters on: project that begins with "Garden notes".');

    s.ui.setFilter('from', '2025-02-05');
    assert.deepEqual(shownTitles(s), ['Garden plan two', 'Garden plan three']);
    s.ui.setFilter('to', '2025-03-01');
    assert.deepEqual(shownTitles(s), ['Garden plan two']);
    assert.equal(s.get('filters-on-text').textContent, 'Filters on: project that begins with "Garden notes", from 2025-02-05, to 2025-03-01.');

    // with search: shown only when it matches all of them
    s.ui.setFilter('group', '');
    s.ui.setFilter('to', '');
    s.S.search = 'tomato';
    s.ui.setFilter('from', '2025-02-05');
    assert.deepEqual(shownTitles(s), ['Garden plan two', 'Loose chat one']);
    assert.equal(s.get('chosen-count').textContent, '2 shown of 6. 0 selected.');
    s.S.search = '';

    // dates alone: either box may be empty; a range touching only the last day still matches
    s.ui.clearFilters();
    s.ui.setFilter('to', '2025-02-01');
    assert.deepEqual(shownTitles(s), ['Garden notes']);
    s.ui.clearFilters();
    s.ui.setFilter('from', '2025-03-23');
    assert.deepEqual(shownTitles(s), ['Garden plan three']);

    // Clear filters restores the whole list and hides the line
    s.ui.clearFilters();
    assert.equal(s.S.order.length, 6);
    assert.equal(s.get('filters-on').hidden, true);
    assert.equal(s.get('select-all').textContent, 'Select all');
    assert.equal(s.get('chosen-count').textContent, '6 shown of 6. 0 selected.');
  });
}

test('Select all and Select none act on what is shown; filtering never changes what is ticked', async () => {
  const s = await load(chatgptSet('old'));
  const key = (title) => s.S.loaded.conversations.find((c) => c.title === title).key;
  s.S.chosen[key('Recipe helper')] = true;
  s.ui.setFilter('group', 'g-p-garden');
  s.get('select-all').events.click();
  assert.deepEqual(Object.keys(s.S.chosen).sort(), [key('Garden notes'), key('Garden plan two'), key('Garden plan three'), key('Recipe helper')].sort());
  assert.equal(s.get('chosen-count').textContent, '3 shown of 6. 4 selected.');
  s.ui.setFilter('group', '');
  s.ui.setFilter('model', 'gpt-5');
  assert.equal(Object.keys(s.S.chosen).length, 4);
  s.get('select-none').events.click();
  assert.deepEqual(Object.keys(s.S.chosen).sort(), [key('Garden notes'), key('Garden plan two'), key('Recipe helper')].sort());
  s.ui.clearFilters();
  assert.equal(Object.keys(s.S.chosen).length, 3);
  assert.equal(s.get('chosen-count').textContent, '6 shown of 6. 3 selected.');
});

test('the model filter follows the kept path when another version is chosen', async () => {
  const s = await load(chatgptSet('new'));
  const c5 = s.S.loaded.conversations.find((c) => c.title === 'Loose chat two');
  s.ui.setFilter('model', 'gpt-4o');
  assert.ok(!s.S.order.includes(c5.key));
  s.S.choices[c5.key] = C.chooseVersion(c5, s.S.choices[c5.key], 'b0');
  s.ui.setFilter('model', 'gpt-4o');
  assert.ok(s.S.order.includes(c5.key));
  assert.deepEqual(s.options('f-model')[1], ['gpt-4o', 'gpt-4o: 4 conversations']);
});

test('no groups: the group filter is hidden; the model filter still works', async () => {
  const rows = chatgptSet('old').map((c) => { const x = Object.assign({}, c); delete x.gizmo_id; delete x.gizmo_type; return x; });
  const s = await load(rows);
  assert.equal(s.get('f-group-field').hidden, true);
  s.ui.setFilter('model', 'o3');
  assert.deepEqual(shownTitles(s), ['Recipe helper', 'Loose chat one']);
  for (const name of Object.keys(H.manifest.files)) {
    const p = screen();
    await p.ui.loadFiles([await H.practiceFile(name)]);
    assert.equal(p.get('f-group-field').hidden, true, name);
  }
});

test('Open WebUI: folders group the same way, named Folder; without folders the filter is hidden', async () => {
  const rows = [
    openwebui({ id: 'w1', title: 'Poems first', start: T0, model: 'llama3', folder: 'f-123' }),
    openwebui({ id: 'w2', title: 'Poems second', start: T0 + DAY, model: 'qwen', folder: 'f-123' }),
    openwebui({ id: 'w3', title: 'Unfiled', start: T0 + 2 * DAY, model: 'llama3', folder: null })
  ];
  const s = await load(rows, 'chat-export.json');
  assert.equal(s.S.loaded.format, 'openwebui');
  assert.equal(s.get('f-group-field').hidden, false);
  assert.equal(s.get('f-group-label').textContent, 'Folder');
  assert.deepEqual(s.options('f-group')[2], ['f-123', 'Folder, 2 conversations, 2025-02-01 to 2025-02-02, begins with "Poems first"']);
  s.ui.setFilter('group', C.NO_GROUP);
  assert.deepEqual(shownTitles(s), ['Unfiled']);
  assert.equal(s.get('filters-on-text').textContent, 'Filters on: no folder.');
  s.ui.setFilter('group', '');
  s.ui.setFilter('model', 'llama3');
  assert.deepEqual(shownTitles(s), ['Poems first', 'Unfiled']);
  const plain = await load(rows.map((r) => { const x = Object.assign({}, r); delete x.folder_id; return x; }), 'chat-export.json');
  assert.equal(plain.get('f-group-field').hidden, true);
});

test('filters are not saved: a new file or a reopened folder starts with none, and the record holds none', async () => {
  const s = await load(chatgptSet('old'));
  s.ui.setFilter('model', 'gpt-4o');
  s.get('select-all').events.click();
  const files = C.folderFiles(s.S.loaded, { chosen: Object.keys(s.S.chosen), choices: s.S.choices, cuts: s.S.cuts, folderName: 'Test', beingName: 'Being', stewardName: 'Steward', volumeSize: 30000, hashes: {} });
  const record = JSON.stringify(files.record);
  assert.doesNotMatch(record, /filter|gpt-4o"/i);
  // the conversations chosen are unsaved work: the question is answered "Open the new file"
  await require('./shapes.js').openingAnyway(s, s.ui.loadFiles([asFile(chatgptSet('old'), 'conversations.json')]));
  assert.deepEqual(JSON.parse(JSON.stringify(s.S.filters)), { model: '', group: '', from: '', to: '', ticked: '' });
  assert.equal(s.get('filters-on').hidden, true);
  assert.equal(s.S.order.length, 6);
});

test('fast on 11,440 conversations: a filter change or a search stays quick', async () => {
  const rows = [];
  const models = ['gpt-4o', 'gpt-5', 'o3', 'gpt-4o-mini'];
  for (let i = 0; i < 11440; i++) {
    rows.push(chatgpt({ id: 'k' + i, title: 'Conversation ' + i, start: T0 + i * 3600, models: [models[i % 4], models[(i + 1) % 4]],
      group: i % 3 === 0 ? 'g-p-' + (i % 71) : i % 3 === 1 ? 'g-x' + (i % 9) : null, style: i % 2 ? 'new' : 'old' }));
  }
  const s = await load(rows);
  assert.equal(s.S.loaded.conversations.length, 11440);
  const time = (fn) => { const t = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - t) / 1e6; };
  const first = time(() => s.ui.setFilter('model', 'o3'));
  const again = [time(() => s.ui.setFilter('model', 'gpt-5')), time(() => s.ui.setFilter('group', C.NO_GROUP)), time(() => s.ui.setFilter('from', '2025-06-01'))];
  s.S.search = 'conversation 3';
  const withSearch = time(() => s.ui.setFilter('to', '2026-01-01'));
  assert.ok(s.S.order.length > 0);
  // generous ceilings for a slow machine; the real numbers go in the report
  assert.ok(first < 3000 && Math.max(...again) < 800 && withSearch < 2500, JSON.stringify({ first, again, withSearch }));
  console.log('# speed, ms: first filter ' + first.toFixed(0) + ', later ' + again.map((x) => x.toFixed(0)).join('/') + ', with a new search ' + withSearch.toFixed(0));
});

test('new words are in WORDS.md; no raw id, banned word or em dash in them', () => {
  const words = fs.readFileSync(path.join(ROOT, 'WORDS.md'), 'utf8');
  ['More filters', 'Model', 'Custom GPT or project', 'From (YYYY-MM-DD)', 'To (YYYY-MM-DD)', 'Clear filters', 'Any model', 'Any', 'None', 'Filters on:', 'shown of', 'selected.', 'Project', 'Custom GPT', 'Folder']
    .forEach((w) => assert.ok(words.includes('\n- ' + w + '\n'), w));
  assert.doesNotMatch(words.replace(OWNERS_WORDS, ''), /\b(users?|owners?|bots?|assistants?|simply|just|easy)\b|—/i);
});
