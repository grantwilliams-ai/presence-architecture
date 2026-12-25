'use strict';
/* Small raw export shapes and a stand-in screen, shared by the tests. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const C = require('../src/core.js');
const ROOT = path.join(__dirname, '..');
const DAY = 86400;
const T0 = Date.UTC(2025, 1, 1, 12, 0, 0) / 1000;

/* opts.hash: the address's ending, as window.location.hash */
function screen(opts) {
  const elements = new Map();
  const made = []; // every element the page makes, for find()
  class Element {
    constructor() { this.value = ''; this.events = {}; this.checked = false; this.items = []; this.textContent = ''; this.hidden = false; this.disabled = false; this.attrs = {}; }
    get textContent() { return this._text; }
    set textContent(v) { this._text = v; this.items = []; }
    addEventListener(name, fn) { this.events[name] = fn; }
    removeEventListener(name, fn) { if (this.events[name] === fn) delete this.events[name]; }
    appendChild(c) { this.items.push(c); } setAttribute(k, v) { this.attrs[k] = v; } removeAttribute(k) { delete this.attrs[k]; } showModal() { this.open = true; } close() { this.open = false; if (this.events.close) this.events.close(); } querySelector() { return null; } querySelectorAll() { return []; } get classList() { return { add() {}, remove() {}, toggle() {}, contains() { return false; } }; } scrollIntoView() {} click() {} remove() {} focus() {}
  }
  const document = {
    body: new Element(),
    getElementById(id) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
    // a volume size chosen and checklist boxes, when a test sets them; none otherwise
    vsize: null, checks: [],
    querySelector(q) {
      if (this.radios) { const r = /^input\[name=([\w-]+)\](?:\[value="([^"]+)"\]|(:checked))$/.exec(q); if (r) return (this.radios[r[1]] || []).find((x) => (r[3] ? x.checked : x.value === r[2])) || null; }
      if (q === 'input[name=vsize]:checked') return this.vsize ? { value: this.vsize, checked: true } : null;
      const m = /^input\[name=vsize\]\[value="(\d+)"\]$/.exec(q), d = this;
      return m ? { set checked(v) { if (v) d.vsize = m[1]; } } : null;
    },
    querySelectorAll(q) {
      const r = this.radios && /^input\[name=([\w-]+)\]$/.exec(q);
      if (r) return this.radios[r[1]] || [];
      return q === '.checklist input[type=checkbox]' ? this.checks : [];
    },
    createTextNode(s) { return s; }, createElement(tag) { const e = new Element(); e.tag = tag; made.push(e); return e; }, createDocumentFragment() { return new Element(); },
    // the page's own listeners on the whole page, for a test that passes an event up to them
    listeners: {}, addEventListener(n, fn) { (this.listeners[n] = this.listeners[n] || []).push(fn); }, removeEventListener() {}
  };
  // opts.controls: the page's radio groups and the checklist's five boxes stand in as elements, with the
  // listeners the page gives them
  if (opts && opts.controls) {
    const box = (attrs, checked) => { const e = new Element(); Object.assign(e.attrs, attrs); e.value = attrs.value || ''; e.checked = !!checked; e.getAttribute = (k) => (k in e.attrs ? e.attrs[k] : null); return e; };
    document.radios = {};
    [['vsize', ['10000', '20000', '30000'], '30000'], ['con-mode', ['make', 'own'], 'make'], ['con-home', ['chatapp', 'openwebui', 'nook'], 'chatapp']].forEach(([name, values, on]) => {
      document.radios[name] = values.map((v) => box({ name, value: v }, v === on));
    });
    document.checks = [['ck-export', 'export'], ['ck-ci', 'customInstructions'], ['ck-mem', 'savedMemories'], ['ck-gpt', 'customGpt'], ['ck-att', 'attachments']].map(([id, k]) => {
      const e = box({ id, 'data-key': k }); elements.set(id, e); return e;
    });
  }
  const window = { PresenceWords: require('../src/words.js'), PresenceCore: C, PresenceExample: require('../src/example.js'), PresenceLifeMap: require('../src/lifemap.js'), PresenceConsole: require('../src/console.js'), PresenceFurther: require('../src/further.js'), scrollTo() {}, listeners: {}, addEventListener(n, fn) { this.listeners[n] = fn; }, open() {}, location: { hash: (opts && opts.hash) || '' } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/ui.js'), 'utf8'),
    { document, window, Blob, File, console, URL, clearTimeout, setTimeout: (fn, ms) => (ms > 1000 ? 0 : setTimeout(fn, ms)) });
  const get = (id) => document.getElementById(id);
  // the options of a select, as [value, text]
  const options = (id) => get(id).items.map((o) => [o.attrs.value, o.textContent]);
  // the newest element the page made with this id, or the page's own; fire(): an event on it, then up
  // to the page's listeners, as a browser passes it
  const find = (id) => { for (let i = made.length - 1; i >= 0; i--) if (made[i].attrs.id === id) return made[i]; return get(id); };
  const fire = (e, type, ev) => { const x = ev || { target: e }; if (e.events && e.events[type]) e.events[type](x); (document.listeners[type] || []).forEach((fn) => fn(x)); };
  const findAll = (pred) => made.filter(pred);
  return { ui: window.PresencePage, S: window.PresencePage.state, get, options, window, document, find, findAll, fire };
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

/* A change in the conversations chosen is unsaved work, so opening another file asks first: this
   answers "Open" when the question comes, and resolves with what the opening resolves with. */
async function openingAnyway(s, opening) {
  let done = false, out;
  const p = Promise.resolve(opening).then((v) => { done = true; out = v; });
  for (let i = 0; i < 500 && !done; i++) {
    if (s.get('ask-replace').open) { s.get('ask-open').events.click(); }
    await new Promise((r) => setTimeout(r, 0));
  }
  await p;
  return out;
}
module.exports = { screen, chatgpt, openwebui, chatgptSet, asFile, openingAnyway, DAY, T0 };
