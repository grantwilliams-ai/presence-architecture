'use strict';
/* A pasted chat in Spanish, Brazilian Portuguese, Japanese, Simplified Chinese and Arabic: the first guess at who spoke. Made-up words. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const TALK = {
  es: { you: ['Tú dijiste:', 'Tú:', 'Usuario'], ai: ['ChatGPT dijo:', 'ChatGPT:', 'Asistente'], a: 'PRACTICE. ¿Cuánta agua lleva la menta?', b: 'PRACTICE. Poca, pero cada día.', rows: [['Editar', 'Copiar', 'Compartir'], ['Copiar', 'Buena respuesta', 'Mala respuesta']] },
  pt: { you: ['Você disse:', 'Você:', 'Usuário'], ai: ['O ChatGPT disse:', 'ChatGPT:', 'Assistente'], a: 'PRACTICE. Quanta água a hortelã quer?', b: 'PRACTICE. Pouca, todos os dias.', rows: [['Editar', 'Copiar'], ['Copiar', 'Boa resposta', 'Resposta ruim']] },
  ja: { you: ['あなたの発言：', 'あなた：', 'ユーザー'], ai: ['ChatGPT の発言：', 'ChatGPT：', 'アシスタント'], a: 'PRACTICE。ミントの水やりは？', b: 'PRACTICE。毎日、少しだけ。', rows: [['編集', 'コピー', '共有'], ['コピー', '良い回答', '悪い回答']] },
  zh: { you: ['你说：', '你：', '用户'], ai: ['ChatGPT 说：', 'ChatGPT：', '助手'], a: 'PRACTICE。薄荷要浇多少水？', b: 'PRACTICE。每天一点点。', rows: [['编辑', '复制'], ['复制', '重新生成', '点赞']] },
  ar: { you: ['لقد قلت:', 'أنت:', 'المستخدم'], ai: ['قال ChatGPT:', 'ChatGPT:', 'المساعد'], a: 'PRACTICE. كم من الماء يحتاج النعناع؟', b: 'PRACTICE. قليل كل يوم.', rows: [['تعديل', 'نسخ'], ['نسخ', 'إجابة جيدة', 'إعادة المحاولة']] }
};
for (const [code, t] of Object.entries(TALK)) {
  test(`${code}: names before each message, in the ways apps and people write them`, () => {
    t.you.forEach((you, i) => {
      const sep = i === 1 ? ' ' : '\n', g = C.guessSpeakers([you + sep + t.a, t.ai[i] + sep + t.b, you + sep + t.a, t.ai[i] + sep + t.b].join('\n\n'));
      assert.equal(g.how, 'names', you);
      assert.deepEqual(g.messages.map((m) => m.who + ' ' + m.lines.join('')), ['you ' + t.a, 'ai ' + t.b, 'you ' + t.a, 'ai ' + t.b], you);
    });
  });
  test(`${code}: rows of the app's buttons`, () => {
    const g = C.guessSpeakers([t.a, ...t.rows[0], t.b, ...t.rows[1], t.a, ...t.rows[0], t.b, ...t.rows[1]].join('\n'));
    assert.equal(g.how, 'buttons');
    assert.deepEqual(g.messages.map((m) => m.who), ['you', 'ai', 'you', 'ai']);
  });
}
test('a sentence that starts with one of those words stays a sentence', () => {
  const said = ['Dijiste que la menta crece rápido.', '你说薄荷长得快。', 'قلت إن النعناع ينمو بسرعة.', 'Você disse que sim.', 'Yo creo que sí.', '我觉得可以。'];
  said.forEach((l) => { const g = C.guessSpeakers(l + '\nPRACTICE.'); assert.equal(g.how, null, l); assert.equal(g.messages[0].lines.join('/'), l + '/PRACTICE.'); });
});
