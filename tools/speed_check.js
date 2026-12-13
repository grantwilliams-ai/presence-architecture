'use strict';
/* Speed check: the 4o practice export, and the same conversations repeated N times as one larger export
 * held in memory (nothing written). Usage: node tools/speed_check.js [N] */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const C = require('../src/core.js');
const N = parseInt(process.argv[2] || '40', 10);
(async () => {
  const zip = path.join(__dirname, '..', 'practice', 'gpt-4o-practice-chatgpt-export.zip');
  const raw = JSON.parse(execFileSync('unzip', ['-p', zip, 'conversations.json'], { encoding: 'utf8', maxBuffer: 1 << 30 }));
  const big = [];
  for (let i = 0; i < N; i++) for (const c of raw) big.push(Object.assign({}, c, { id: c.id + '-' + i, conversation_id: c.conversation_id + '-' + i }));
  const z = await C.makeZip([{ name: 'conversations.json', data: JSON.stringify(big), compress: true }]);
  const file = new File([z], 'big.zip');
  const t0 = performance.now();
  const L = await C.loadExport([file]);
  const t1 = performance.now();
  const lib = C.makeLibrary(L.conversations, { chosen: L.conversations.map((c) => c.key), volumeSize: 30000 });
  const t2 = performance.now();
  const book = C.makeBook(lib, L.conversations, {});
  const t3 = performance.now();
  const sha = await C.sha256Blob(file);
  const t4 = performance.now();
  let msgs = 0; lib.volumes.forEach((v) => { msgs += v.messageCount; });
  console.log(`x${N}: ${L.conversations.length} conversations, ${msgs} messages, JSON ${(JSON.stringify(big).length / 1048576).toFixed(0)} MB, ZIP ${(z.size / 1048576).toFixed(1)} MB`);
  console.log(`read ${(t1 - t0).toFixed(0)} ms, volumes ${(t2 - t1).toFixed(0)} ms (${lib.volumes.length}), book ${(t3 - t2).toFixed(0)} ms (${(book.length / 1048576).toFixed(0)} MB), sha256 of the ZIP ${(t4 - t3).toFixed(0)} ms (${(z.size / 1048576 / ((t4 - t3) / 1000)).toFixed(0)} MB/s)`);
})();
