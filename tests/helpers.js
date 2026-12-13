'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const C = require('../src/core.js');

const ROOT = path.join(__dirname, '..');
const PRACTICE = path.join(ROOT, 'practice');
const OUT = path.join(ROOT, 'test-output');
fs.mkdirSync(OUT, { recursive: true });

const manifest = JSON.parse(fs.readFileSync(path.join(PRACTICE, 'manifest.json'), 'utf8'));

async function practiceFile(name) {
  return new File([await fs.openAsBlob(path.join(PRACTICE, name))], name);
}

function fileFromBytes(name, bytes) {
  return new File([bytes], name);
}

/* The raw JSON documents of a practice file, read with the system unzip, not with core.js. */
function rawDocs(name) {
  const p = path.join(PRACTICE, name);
  if (name.endsWith('.zip')) {
    const list = execFileSync('unzip', ['-Z1', p], { encoding: 'utf8' }).split('\n').filter((n) => /conversations(-\d+)?\.json$/.test(n)).sort();
    return list.map((n) => JSON.parse(execFileSync('unzip', ['-p', p, n], { encoding: 'utf8', maxBuffer: 1 << 30 })));
  }
  return [JSON.parse(fs.readFileSync(p, 'utf8'))];
}

/* message id -> exact text, taken straight from the raw export (for plain text messages). */
function rawTexts(name) {
  const out = new Map();
  for (const doc of rawDocs(name)) {
    for (const c of doc) {
      if (c.mapping) {
        for (const k of Object.keys(c.mapping)) {
          const m = c.mapping[k].message;
          if (m && m.content && m.content.content_type === 'text' && Array.isArray(m.content.parts) && m.content.parts.length === 1) {
            out.set(m.id, m.content.parts[0]);
          }
        }
      } else if (c.chat) {
        for (const m of Object.values(c.chat.history.messages)) out.set(m.id, m.content);
      }
    }
  }
  return out;
}

/* ---------------------------------------------------------------- an expected list made apart from core.js
 * Walks the raw export itself: from the export's current message up through parents, then reads each message's
 * words straight from the JSON. Returns, per conversation, the messages a Library should hold and the exact
 * passages each must show. */
// blocks Open WebUI writes into a reply; the line break after one belongs to the words that follow
const BLOCK = /<details type="(?:reasoning|tool_calls|code_interpreter)"[^>]*\bdone="[^>]*>[\s\S]*?<\/details>/g;

function rawConversations(name) {
  const out = [];
  for (const doc of rawDocs(name)) for (const c of (Array.isArray(doc) ? doc : [doc])) if (c && (c.mapping || c.chat)) out.push(c);
  return out;
}

function rawChatgptPassages(content) {
  if (!content) return [];
  if (Array.isArray(content.parts)) return content.parts.map((p) => typeof p === 'string' ? p : (p && typeof p.text === 'string' && !/_asset_pointer$/.test(p.content_type || '') ? p.text : null));
  if (content.content_type === 'thoughts') return content.thoughts.flatMap((t) => [t.summary, t.content].filter((x) => typeof x === 'string'));
  if (typeof content.text === 'string') return [content.text];
  return [];
}

function rawExpected(c, includeHidden, choiceLeaf) {
  const msgs = [];
  if (c.mapping) {
    let id = choiceLeaf || c.current_node;
    const chain = [];
    while (id && c.mapping[id]) { chain.unshift(c.mapping[id]); id = c.mapping[id].parent; }
    chain.forEach((n, i) => {
      const m = n.message;
      if (!m) return;
      const role = m.author.role, ct = m.content && m.content.content_type;
      const speech = (role === 'user' || role === 'assistant') && !(m.metadata || {}).is_visually_hidden_from_conversation &&
        (role === 'user' || !m.recipient || m.recipient === 'all') && ct !== 'thoughts' && ct !== 'reasoning_recap';
      if (!speech && !includeHidden) return;
      msgs.push({ id: m.id, passages: rawChatgptPassages(m.content), time: m.create_time });
    });
  } else {
    const h = c.chat.history.messages;
    let id = choiceLeaf || c.chat.history.currentId;
    const chain = [];
    while (id && h[id]) { chain.unshift(h[id]); id = h[id].parentId; }
    chain.forEach((m) => {
      const speech = m.role === 'user' || m.role === 'assistant';
      if (!speech && !includeHidden) return;
      let text = typeof m.content === 'string' ? m.content : '';
      let passages;
      if (text === '' && Array.isArray(m.output)) {
        passages = m.output.filter((o) => o.type === 'message').flatMap((o) => o.content.map((x) => x.text));
      } else if (!includeHidden && m.role === 'assistant' && BLOCK.test(text)) {
        BLOCK.lastIndex = 0;
        const pieces = text.split(BLOCK);
        // white space before a block is the blocks' layout; words, and anything after the last block, are kept
        passages = pieces.filter((x, i) => x !== '' && !(i < pieces.length - 1 && x.trim() === ''));
      } else passages = text === '' ? [] : [text];
      BLOCK.lastIndex = 0;
      msgs.push({ id: m.id, passages, time: m.timestamp });
    });
  }
  return msgs;
}

function sha256File(p) {
  return require('crypto').createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

module.exports = { rawConversations, rawExpected, C, fs, path, execFileSync, ROOT, PRACTICE, OUT, manifest, practiceFile, fileFromBytes, rawDocs, rawTexts, sha256File };
