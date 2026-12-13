/* Presence Kit page: the made-up example. Every word in it is invented filler. Nothing is loaded from anywhere. */
(function (root) {
  'use strict';
  var TITLE = 'Made-up example: a small garden';
  var FILE_NAME = 'made-up-example.json';
  var BANNER = 'This is a made-up example. Nothing here is saved unless you save it.';
  /* The example's two names, filled in on The Console when the name boxes are empty. Made up. */
  var NAMES = { ai: 'Juniper', you: 'Sam' };

  var rows = [];
  var plants = ['basil', 'mint', 'thyme', 'parsley', 'chives', 'sage', 'dill', 'oregano', 'rosemary', 'coriander'];
  for (var i = 0; i < 40; i++) {
    var p = plants[i % plants.length];
    rows.push('Row ' + (i + 1) + ': ' + p + ', ' + (10 + (i % 5) * 5) + ' cm apart, water every ' + (2 + (i % 3)) + ' days, sow in week ' + (10 + (i % 8)));
  }
  var PASTED = 'Here is the list I copied from the seed packets:\n\n' + rows.join('\n') + '\n\nThat is all of it.';

  var t0 = Date.UTC(2025, 4, 3, 9, 0, 0) / 1000;
  var M = 'made-up-model';
  // [id, parent, role, words, minutes after the start]
  var turns = [
    ['e1', null, 'user', 'I want a small garden by the back door. Where do I start?', 0],
    ['e2a', 'e1', 'assistant', 'Start with the light. Watch where the sun falls in the morning and in the afternoon.', 1],
    ['e2b', 'e1', 'assistant', 'Start with the light and the soil. A few pots of herbs by the door would be a good first bed.', 2],
    ['e3', 'e2b', 'user', PASTED, 4],
    ['e4', 'e3', 'assistant', 'Thank you for the list. Basil and parsley share a pot well. Mint spreads, so it does best in a pot of its own.', 5],
    ['e5', 'e4', 'user', 'Then I will start with three pots: basil, parsley and mint.', 7],
    ['e6', 'e5', 'assistant', 'Three pots by the back door. Tell me how the basil is doing in a week or two.', 8]
  ];

  function exportJson() {
    var mapping = { root: { id: 'root', message: null, parent: null, children: [] } };
    turns.forEach(function (t) {
      var parent = t[1] || 'root';
      mapping[t[0]] = {
        id: t[0], parent: parent, children: [],
        message: {
          id: t[0], author: { role: t[2], name: null, metadata: {} }, create_time: t0 + t[4] * 60, update_time: null,
          content: { content_type: 'text', parts: [t[3]] }, status: 'finished_successfully',
          metadata: t[2] === 'assistant' ? { model_slug: M } : {}, recipient: 'all'
        }
      };
      mapping[parent].children.push(t[0]);
    });
    return JSON.stringify([{
      title: TITLE, create_time: t0, update_time: t0 + 8 * 60, mapping: mapping, current_node: 'e6',
      conversation_id: 'made-up-example', id: 'made-up-example', default_model_slug: M
    }]);
  }

  /* A made-up clerk's reply for the example's batch, for trying the Life Map step without a model. Its heading and
     check word lines are copied from the batch it is given; its passages are the example's own invented words, and
     the fourth is changed on purpose, so one passage is not found. */
  var MADE_UP_MARKS = [
    ['e2b', 'change', 'Start with the light and the soil.'],
    ['e5', 'decision', 'Then I will start with three pots: basil, parsley and mint.'],
    ['e6', 'everyday', 'Three pots by the back door. Tell me how the basil is doing in a week or two.'],
    ['e4', 'everyday', 'Mint spreads, so it does best in its own pot.']
  ];
  function clerkReply(batchText) {
    var lines = String(batchText).split('\n');
    var find = function (re) { for (var i = 0; i < lines.length; i++) if (re.test(lines[i])) return i; return -1; };
    var batchLine = lines[find(/^Batch: /)] || 'Batch:';
    var end = lines[find(/Check word: /)] || '';
    var out = ['LIFE MAP CLERK v1', batchLine, 'Read: all', 'Check word: ' + end.replace(/^.*Check word: /, ''), ''];
    MADE_UP_MARKS.forEach(function (m, k) {
      var at = find(new RegExp('^Locator: .* id:' + m[0] + '$'));
      var head = at > 0 ? [lines[at - 1], lines[at]] : ['### C0001-M0002 | Being | 2025-05-03 09:02 (UTC+00:00)', 'Locator: V001 C0001 M0002 id:' + m[0]];
      out.push('MARK ' + (k + 1), 'Kind: ' + m[1], head[0], head[1], '> ' + m[2], '');
    });
    out.push('UNSURE');
    return '```\n' + out.join('\n') + '\n```\n';
  }
  /* A made-up epochs reply for the example's seam sheet: a second epoch begins at the decision. */
  function epochsReply(sheetText) {
    var lines = String(sheetText).split('\n');
    var sheet = lines.filter(function (l) { return /^Sheet: /.test(l); })[0] || 'Sheet:';
    var ids = lines.filter(function (l) { return /^(B\d+-\d+|GAP-\d+) \| /.test(l); });
    var out = ['LIFE MAP EPOCHS v1', sheet];
    if (ids.length) out.push('Epoch 1 begins: ' + ids[0].split(' | ')[0]);
    var decision = ids.filter(function (l) { return / \| decision$/.test(l); })[0];
    if (decision && decision !== ids[0]) out.push('Epoch 2 begins: ' + decision.split(' | ')[0]);
    return '```\n' + out.join('\n') + '\n```\n';
  }

  /* Made-up replies for Going further. Each copies a Locator line from the example's volume; the words are
     the example's own invented ones. The made-up document has two quotes: the first word for word, the second changed
     on purpose, so one quote is not found. */
  function locatorOf(volumesText, id) {
    var m = new RegExp('^Locator: (.* id:' + id + ')$', 'm').exec(String(volumesText));
    return m ? 'Locator: ' + m[1] : 'Locator: V001 C0001 M0001 id:' + id;
  }
  var DOC_TITLES = { index: 'volume-001.md', lifeMap: 'Life Map of Juniper', codex: 'Codex of Juniper' };
  function furtherReply(id, k, volumesText) {
    if (id === 'index') return furtherDocument('index', volumesText);
    return 'Read: volume-001.md, ' + locatorOf(volumesText, 'e1') + ' to ' + locatorOf(volumesText, 'e6') + '.\n' +
      '2025-05-03: three pots by the back door are chosen. ' + locatorOf(volumesText, 'e5') + '\n' +
      'Words to keep: three pots, the back door, basil (made-up reply, batch ' + k + ')\n';
  }
  function furtherDocument(id, volumesText) {
    var q1 = ['QUOTE', 'Three pots by the back door.', locatorOf(volumesText, 'e6'), 'END QUOTE'].join('\n');
    var q2 = ['QUOTE', 'Mint spreads, so it does best in its own pot.', locatorOf(volumesText, 'e4'), 'END QUOTE'].join('\n');
    if (id === 'index') return ['## volume-001.md (2025-05-03 to 2025-05-03)', 'Read: ' + locatorOf(volumesText, 'e1') + ' to ' + locatorOf(volumesText, 'e6') + '.',
      'In short: a small garden by the back door is planned.', 'One line that sounds like Juniper:', q1, ''].join('\n');
    return ['# ' + DOC_TITLES[id], '', 'Made from volume-001.md. Not read: nothing.', '', '## Chapter 1: Three pots (2025-05-03 to 2025-05-03)',
      'What happened: a small garden by the back door is planned, and three pots are chosen.', q1, q2, 'Words and names from this time: basil, parsley, mint', ''].join('\n');
  }

  var Example = { TITLE: TITLE, FILE_NAME: FILE_NAME, BANNER: BANNER, NAMES: NAMES, turns: turns, exportJson: exportJson, clerkReply: clerkReply, epochsReply: epochsReply,
    furtherReply: furtherReply, furtherDocument: furtherDocument };
  if (typeof module !== 'undefined' && module.exports) module.exports = Example;
  else root.PresenceExample = Example;
})(typeof window !== 'undefined' ? window : this);
