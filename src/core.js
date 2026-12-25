/* Presence Kit page: core logic. Pure functions, no screen code.
 * Runs in the browser (inlined by build.py) and in node (for the tests).
 * Makes no network request. Reads files only through Blob slices.
 */
(function (root) {
  'use strict';
  var W = typeof module !== 'undefined' && module.exports ? require('./words.js') : root.PresenceWords, tr = W.tr, trn = W.trn;

  var VERSION = '2.2.0';
  var LARGE_EXPORT_BYTES = 300 * 1024 * 1024;
  // the format of kit-record.json, apart from the tool's version: a later tool can tell records apart
  var RECORD_FORMAT = 1;
  var MSG_NEWER_RECORD = tr('This saved folder was made by a newer version of this page');
  var VOLUME_SIZES = [10000, 20000, 30000];

  function ReadError(message) {
    var e = new Error(message);
    e.name = 'ReadError';
    e.plain = true;
    return e;
  }
  var MSG_UNKNOWN = tr('This file could not be read as a ChatGPT, Claude, Gemini, Grok or Open WebUI export');
  var MSG_CLAUDE_LINKS = tr('This is Claude\'s list of download links, not your chats. Open this file in your web browser, find the entry named "conversations", and click its link. Then choose the ZIP it downloads here');
  var MSG_CLAUDE_PART = tr('This is one of the ZIP files Claude sends, but not the one with your chats. Choose the one whose name starts with "conversations"');
  var MSG_GEMINI_DATES = tr('This is a Gemini activity file, but its dates could not be read. This page reads the ones Google writes in English, Spanish, Portuguese, Japanese, Chinese and Arabic');
  var MSG_GEMINI_JSON = tr('This Gemini download is in the JSON format, which this page does not read. In Google Takeout, choose HTML as the format of My Activity');
  var MSG_GEMINI_NONE = tr('This Google download holds no Gemini chats. In Google Takeout, choose My Activity, and in it Gemini Apps');
  // said beside a prompt, outside both voices; as the volumes print it (noteShown gives it in the page's language)
  var NO_REPLY = 'No reply found in the files given';
  // the title of a conversation that has none, as the volumes print it (titleShown gives it in the page's language)
  var NO_TITLE = '(no title)';
  var MSG_EMPTY_EXPORT = tr('This export holds no conversations');
  var MSG_DAMAGED_TEXT = tr('This file is damaged: some of its letters could not be read');
  var MSG_TOO_LARGE = tr('This file is too large for this browser to read');
  var MSG_ZIP = tr('This ZIP file could not be read');
  var MSG_NOT_OURS = tr('This file is not a folder saved by this page');
  // no one file inside a ZIP is unpacked past this, whatever it says it holds (more than any browser holds as text)
  var MAX_ENTRY_BYTES = 1024 * 1024 * 1024;

  /* ------------------------------------------------------------------ bytes */

  var CRC_TABLE = (function () {
    var t = new Int32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })();

  function crc32(u8, crc) {
    var c = (crc === undefined ? 0 : crc) ^ -1;
    for (var i = 0, n = u8.length; i < n; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  }

  /* Incremental SHA-256, so files of any size can be hashed in slices. */
  var K256 = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

  function Sha256() {
    this.h = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    this.buf = new Uint8Array(64);
    this.bufLen = 0;
    this.total = 0;
    this.w = new Int32Array(64);
  }
  Sha256.prototype._block = function (b, off) {
    var w = this.w, h = this.h, i, t1, t2;
    for (i = 0; i < 16; i++) {
      var j = off + i * 4;
      w[i] = (b[j] << 24) | (b[j + 1] << 16) | (b[j + 2] << 8) | b[j + 3];
    }
    for (i = 16; i < 64; i++) {
      var x = w[i - 15], y = w[i - 2];
      var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    var a = h[0], bb = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (i = 0; i < 64; i++) {
      var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      var ch = (e & f) ^ (~e & g);
      t1 = (hh + S1 + ch + K256[i] + w[i]) | 0;
      var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      var maj = (a & bb) ^ (a & c) ^ (bb & c);
      t2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + bb) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  };
  Sha256.prototype.update = function (u8) {
    var i = 0, n = u8.length;
    this.total += n;
    if (this.bufLen) {
      while (i < n && this.bufLen < 64) this.buf[this.bufLen++] = u8[i++];
      if (this.bufLen === 64) { this._block(this.buf, 0); this.bufLen = 0; }
    }
    while (i + 64 <= n) { this._block(u8, i); i += 64; }
    while (i < n) this.buf[this.bufLen++] = u8[i++];
    return this;
  };
  Sha256.prototype.hex = function () {
    var bits = this.total * 8;
    var pad = new Uint8Array(((this.bufLen < 56 ? 56 : 120) - this.bufLen) + 8);
    pad[0] = 0x80;
    var hi = Math.floor(bits / 4294967296), lo = bits >>> 0;
    var L = pad.length;
    pad[L - 8] = hi >>> 24; pad[L - 7] = hi >>> 16; pad[L - 6] = hi >>> 8; pad[L - 5] = hi;
    pad[L - 4] = lo >>> 24; pad[L - 3] = lo >>> 16; pad[L - 2] = lo >>> 8; pad[L - 1] = lo;
    var saveTotal = this.total;
    this.update(pad);
    this.total = saveTotal;
    var out = '';
    for (var i = 0; i < 8; i++) out += ('00000000' + (this.h[i] >>> 0).toString(16)).slice(-8);
    return out;
  };

  function sha256Bytes(u8) { return new Sha256().update(u8).hex(); }

  var SLICE = 8 * 1024 * 1024;

  async function blobBytes(blob, start, end) {
    return new Uint8Array(await blob.slice(start, end).arrayBuffer());
  }

  /* Reads a Blob slice by slice. onSlice(u8) for each; onProgress(done, total). */
  async function walkBlob(blob, onSlice, onProgress) {
    for (var pos = 0; pos < blob.size; pos += SLICE) {
      var u8 = await blobBytes(blob, pos, Math.min(blob.size, pos + SLICE));
      onSlice(u8);
      if (onProgress) await onProgress(Math.min(blob.size, pos + SLICE), blob.size);
    }
  }

  async function sha256Blob(blob, onProgress) {
    var h = new Sha256();
    await walkBlob(blob, function (u8) { h.update(u8); }, onProgress);
    return h.hex();
  }

  async function crcBlob(blob, onProgress) {
    var c = 0;
    await walkBlob(blob, function (u8) { c = crc32(u8, c); }, onProgress);
    return c;
  }

  function concatChunks(chunks, total) {
    if (total === undefined) { total = 0; for (var i = 0; i < chunks.length; i++) total += chunks[i].length; }
    var out = new Uint8Array(total), p = 0;
    for (var j = 0; j < chunks.length; j++) { out.set(chunks[j], p); p += chunks[j].length; }
    return out;
  }

  /* limit: stop as soon as more than this many bytes come out, and throw onOver() (a ZIP entry that unpacks to
     more than it says it holds is damaged, and is never unpacked to the end) */
  async function readStream(stream, limit, onOver) {
    var reader = stream.getReader(), chunks = [], total = 0;
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      var c = r.value instanceof Uint8Array ? r.value : new Uint8Array(r.value);
      chunks.push(c); total += c.length;
      if (limit !== undefined && total > limit) {
        try { reader.cancel().catch(function () { /* already stopped */ }); } catch (e) { /* already stopped */ }
        throw onOver();
      }
    }
    return concatChunks(chunks, total);
  }

  function utf8(u8) { return new TextDecoder('utf-8').decode(u8); }
  function utf8Bytes(s) { return new TextEncoder().encode(s); }
  // a file the steward pasted keeps its own first character, a byte order mark included
  function utf8Keep(u8) { return new TextDecoder('utf-8', { ignoreBOM: true }).decode(u8); }
  // half of a character pair with no other half: UTF-8 cannot hold it, so a written file shows U+FFFD instead
  function loneHalves(t) {
    var n = 0;
    for (var i = 0; i < t.length; i++) {
      var c = t.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) { var d = t.charCodeAt(i + 1); if (d >= 0xDC00 && d <= 0xDFFF) i++; else n++; }
      else if (c >= 0xDC00 && c <= 0xDFFF) n++;
    }
    return n;
  }

  /* ------------------------------------------------------------------ zip reading */

  function u16(dv, o) { return dv.getUint16(o, true); }
  function u32(dv, o) { return dv.getUint32(o, true); }
  function u64(dv, o) { return dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 4294967296; }

  async function looksLikeZip(blob) {
    if (blob.size < 22) return false;
    var b = await blobBytes(blob, 0, 4);
    return b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5) && (b[3] === 4 || b[3] === 6);
  }

  /* Lists the entries of a ZIP from its central directory. Reads only the tail of the file. A directory that is cut
     short or points past the end of the file gives the page's own message, never a raw error. */
  async function readZipDirectory(blob) {
    try {
      return await readZipDirectoryAt(blob);
    } catch (e) {
      if (e && e.plain) throw e;
      throw ReadError(MSG_ZIP);
    }
  }

  async function readZipDirectoryAt(blob) {
    var size = blob.size;
    var tailLen = Math.min(size, 65535 + 22 + 20);
    var tail = await blobBytes(blob, size - tailLen, size);
    var dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    var eocd = -1;
    for (var i = tail.length - 22; i >= 0; i--) {
      if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { eocd = i; break; }
    }
    if (eocd < 0) throw ReadError(MSG_ZIP);
    var count = u16(dv, eocd + 10), cdSize = u32(dv, eocd + 12), cdOffset = u32(dv, eocd + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      var loc = eocd - 20;
      if (loc >= 0 && u32(dv, loc) === 0x07064b50) {
        var z64off = u64(dv, loc + 8);
        if (z64off + 56 > size) throw ReadError(MSG_ZIP);
        var z = await blobBytes(blob, z64off, z64off + 56);
        var zdv = new DataView(z.buffer, z.byteOffset, z.byteLength);
        if (u32(zdv, 0) !== 0x06064b50) throw ReadError(MSG_ZIP);
        count = u64(zdv, 32); cdSize = u64(zdv, 40); cdOffset = u64(zdv, 48);
      }
    }
    if (cdOffset + cdSize > size) throw ReadError(MSG_ZIP);
    var cd = await blobBytes(blob, cdOffset, cdOffset + cdSize);
    var cdv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
    var entries = [], p = 0;
    var dec = new TextDecoder('utf-8');
    while (p + 46 <= cd.length && u32(cdv, p) === 0x02014b50) {
      var flags = u16(cdv, p + 8), method = u16(cdv, p + 10), crc = u32(cdv, p + 16);
      var csize = u32(cdv, p + 20), usize = u32(cdv, p + 24);
      var nlen = u16(cdv, p + 28), elen = u16(cdv, p + 30), clen = u16(cdv, p + 32);
      var off = u32(cdv, p + 42);
      if (p + 46 + nlen + elen + clen > cd.length) throw ReadError(MSG_ZIP);
      var name = dec.decode(cd.subarray(p + 46, p + 46 + nlen));
      var ep = p + 46 + nlen, eend = ep + elen;
      while (ep + 4 <= eend) {
        var id = u16(cdv, ep), len = u16(cdv, ep + 2), q = ep + 4, qend = Math.min(q + len, eend);
        if (id === 1) {
          var need = (usize === 0xffffffff) + (csize === 0xffffffff) + (off === 0xffffffff);
          if (q + need * 8 > qend) throw ReadError(MSG_ZIP);
          if (usize === 0xffffffff) { usize = u64(cdv, q); q += 8; }
          if (csize === 0xffffffff) { csize = u64(cdv, q); q += 8; }
          if (off === 0xffffffff) { off = u64(cdv, q); q += 8; }
        }
        ep += 4 + len;
      }
      entries.push({ name: name, flags: flags, method: method, crc: crc, compressedSize: csize, size: usize,
        offset: off, isDir: /\/$/.test(name) });
      p += 46 + nlen + elen + clen;
    }
    return entries;
  }

  async function zipEntryBlob(blob, entry) {
    if (entry.offset + 30 > blob.size) throw ReadError(MSG_ZIP);
    var h = await blobBytes(blob, entry.offset, entry.offset + 30);
    var dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
    if (u32(dv, 0) !== 0x04034b50) throw ReadError(MSG_ZIP);
    var start = entry.offset + 30 + u16(dv, 26) + u16(dv, 28);
    if (start + entry.compressedSize > blob.size) throw ReadError(MSG_ZIP);
    return blob.slice(start, start + entry.compressedSize);
  }

  /* The bytes of one entry. Only that entry is read; the rest of the ZIP is never loaded. */
  async function zipEntryBytes(blob, entry) {
    if (entry.flags & 1) throw ReadError(tr('This ZIP file is locked with a password'));
    var damaged = function () { return ReadError(tr('This ZIP file is damaged: {FILE} does not match the check number stored with it', { FILE: entry.name })); };
    if (entry.size > MAX_ENTRY_BYTES) throw ReadError(MSG_TOO_LARGE);
    var raw = await zipEntryBlob(blob, entry);
    var out;
    if (entry.method === 0) out = new Uint8Array(await raw.arrayBuffer());
    else if (entry.method === 8) {
      try {
        // never unpacked past the size the entry says it holds
        out = await readStream(raw.stream().pipeThrough(new DecompressionStream('deflate-raw')), entry.size, damaged);
      } catch (e) {
        if (e && e.plain) throw e;
        throw ReadError(MSG_ZIP);
      }
    } else throw ReadError(tr('This ZIP file uses a kind of packing this page cannot read'));
    // damage inside a ZIP is never read as words: the size and check number stored with each file must match
    if (out.length !== entry.size || crc32(out) !== (entry.crc >>> 0)) throw damaged();
    return out;
  }

  /* ------------------------------------------------------------------ zip writing */

  function dosDateTime(d) {
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time: time, date: date };
  }

  async function deflateRaw(u8) {
    return readStream(new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate-raw')));
  }

  /* files: [{name, data: string | Uint8Array | Blob, compress: bool}] -> Blob.
   * Blobs (the original export) are stored as they are and never read whole into memory. */
  async function makeZip(files, opts) {
    opts = opts || {};
    var when = dosDateTime(opts.date || new Date());
    var parts = [], central = [], offset = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var nameBytes = utf8Bytes(f.name);
      var data = f.data, crc, usize, csize, method = 0, body;
      if (typeof data === 'string') data = utf8Bytes(data);
      if (data instanceof Uint8Array) {
        crc = crc32(data); usize = data.length;
        body = data;
        if (f.compress && usize > 64) {
          var z = await deflateRaw(data);
          if (z.length < usize) { body = z; method = 8; }
        }
        csize = body.length;
      } else {
        crc = await crcBlob(data, opts.onProgress ? function (d, t) { return opts.onProgress(f.name, d, t); } : null);
        usize = csize = data.size; body = data;
      }
      if (offset + csize + 30 + nameBytes.length > 0xfffffffe || usize > 0xfffffffe) {
        throw ReadError(tr('The folder is too large to save as one ZIP file'));
      }
      var lh = new Uint8Array(30 + nameBytes.length), l = new DataView(lh.buffer);
      l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true);
      l.setUint16(8, method, true); l.setUint16(10, when.time, true); l.setUint16(12, when.date, true);
      l.setUint32(14, crc, true); l.setUint32(18, csize, true); l.setUint32(22, usize, true);
      l.setUint16(26, nameBytes.length, true); l.setUint16(28, 0, true); lh.set(nameBytes, 30);
      var ch = new Uint8Array(46 + nameBytes.length), c = new DataView(ch.buffer);
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 0x031e, true); c.setUint16(6, 20, true);
      c.setUint16(8, 0x0800, true); c.setUint16(10, method, true); c.setUint16(12, when.time, true);
      c.setUint16(14, when.date, true); c.setUint32(16, crc, true); c.setUint32(20, csize, true);
      c.setUint32(24, usize, true); c.setUint16(28, nameBytes.length, true);
      c.setUint32(38, (0o100644 << 16) >>> 0, true); c.setUint32(42, offset, true); ch.set(nameBytes, 46);
      parts.push(lh, body); central.push(ch);
      offset += lh.length + csize;
    }
    if (files.length > 65534) throw ReadError(tr('The folder has too many files to save as one ZIP file'));
    var cdSize = 0;
    for (var k = 0; k < central.length; k++) cdSize += central[k].length;
    var end = new Uint8Array(22), e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [end]), { type: 'application/zip' });
  }

  /* ------------------------------------------------------------------ formats */

  var ROOT_FORK = '\u0000root';

  /* What one record is: a ChatGPT conversation, an Open WebUI chat, a Claude conversation, a Grok one, or none. */
  function recordShape(r) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
    if (r.format === PASTED && Array.isArray(r.messages)) return 'pasted';
    if (r.mapping && typeof r.mapping === 'object') return 'chatgpt';
    if (r.chat && typeof r.chat === 'object' && (r.chat.history || r.chat.messages)) return 'openwebui';
    if (r.history && typeof r.history === 'object' && r.history.messages) return 'openwebui';
    if (Array.isArray(r.chat_messages)) return 'claude';
    if (r.conversation && typeof r.conversation === 'object' && Array.isArray(r.responses)) return 'grok';
    return null;
  }

  /* The list of records in one file: the file itself, or the list inside it (Grok's file holds one beside its projects). */
  function recordsIn(data) {
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object' && !recordShape(data) && Array.isArray(data.conversations)) return data.conversations;
    return [data];
  }

  /* Since late 2026 Claude sends a small list of links first, and one ZIP for each kind of data. */
  function isClaudeLinks(d) { return !!d && typeof d === 'object' && Array.isArray(d.data_files) && d.data_files.some(function (x) { return x && x.export_url; }); }
  function isClaudePart(name) { return /^(light_metadata|projects|reflections|frames)-\d+.*\.zip$/i.test(name); }

  function recordId(r) { return String(r.conversation_id || r.id || r.uuid || (r.conversation && r.conversation.id) || ''); }

  function detectFormat(data) {
    var list = recordsIn(data);
    var kinds = {};
    for (var i = 0; i < list.length; i++) { var s = recordShape(list[i]); if (s) kinds[s] = true; }
    var k = Object.keys(kinds);
    return k.length === 1 ? k[0] : k.length > 1 ? 'mixed' : null;
  }

  function num(x) {
    if (x === null || x === undefined || x === '') return null;
    var n = typeof x === 'number' ? x : Number(x);
    if (!isFinite(n)) {
      var d = Date.parse(x);
      return isFinite(d) ? d / 1000 : null;
    }
    if (n > 1e17) return n / 1e9; // nanoseconds
    if (n > 1e14) return n / 1e6; // microseconds
    if (n > 1e11) return n / 1000; // milliseconds
    return n > 0 ? n : null; // zero or less is never a real time
  }

  var MEDIA_KIND = {
    image_asset_pointer: 'picture', audio_asset_pointer: 'audio', real_time_user_audio_video_asset_pointer: 'audio or video',
    video_container_asset_pointer: 'video', sora_video_asset_pointer: 'video'
  };

  function addCount(obj, k, n) { obj[k] = (obj[k] || 0) + (n === undefined ? 1 : n); }

  // before the name of the file, in the label of an attached file's words
  var ATTACHED = 'attached file ';
  function textPart(text, label, embedded) {
    var p = { type: 'text', text: text };
    if (label) p.label = label;
    if (embedded) p.embedded = true;
    return p;
  }

  /* The parts of a ChatGPT message, each kept exactly and in order. Nothing is joined. */
  function chatgptParts(content, counts) {
    var parts = [];
    if (!content || typeof content !== 'object') return parts;
    var ct = content.content_type;
    if (Array.isArray(content.parts)) {
      for (var i = 0; i < content.parts.length; i++) {
        var p = content.parts[i];
        if (typeof p === 'string') parts.push(textPart(p));
        else if (p && typeof p === 'object') {
          if (p.content_type === 'audio_transcription' && typeof p.text === 'string') {
            parts.push(textPart(p.text, 'transcription of audio'));
          } else if (typeof p.text === 'string' && !MEDIA_KIND[p.content_type]) {
            // any other part that holds words keeps them, labelled with its kind
            parts.push(textPart(p.text, p.content_type && p.content_type !== 'text' ? String(p.content_type) : null));
          } else {
            var kind = p.content_type ? (MEDIA_KIND[p.content_type] || p.content_type) : 'other part';
            parts.push({ type: 'media', kind: kind });
            addCount(counts, kind);
          }
        }
      }
      return parts;
    }
    if (ct === 'thoughts' && Array.isArray(content.thoughts)) {
      content.thoughts.forEach(function (t) {
        if (t && typeof t.summary === 'string') parts.push(textPart(t.summary, 'thought summary'));
        if (t && typeof t.content === 'string') parts.push(textPart(t.content, 'thought'));
      });
      return parts;
    }
    if (ct === 'reasoning_recap' && typeof content.content === 'string') return [textPart(content.content)];
    if (ct === 'tether_browsing_display' && typeof content.result === 'string') return [textPart(content.result)];
    if (ct === 'user_editable_context') {
      if (typeof content.user_profile === 'string') parts.push(textPart(content.user_profile, 'profile'));
      if (typeof content.user_instructions === 'string') parts.push(textPart(content.user_instructions, 'instructions'));
      return parts;
    }
    if (ct === 'model_editable_context' && typeof content.model_set_context === 'string') return [textPart(content.model_set_context)];
    if (typeof content.text === 'string') return [textPart(content.text)];
    if (ct && ct !== 'text') { parts.push({ type: 'media', kind: ct }); addCount(counts, ct); }
    return parts;
  }

  function chatgptKind(m, ct) {
    var role = m.author && m.author.role;
    var meta = m.metadata || {};
    if (role === 'system') return 'hidden';
    if (meta.is_visually_hidden_from_conversation) return 'hidden';
    if (ct === 'user_editable_context' || ct === 'model_editable_context') return 'hidden';
    if (role === 'tool') return 'tool';
    if (role === 'assistant' && m.recipient && m.recipient !== 'all') return 'tool';
    if (ct === 'thoughts' || ct === 'reasoning_recap') return 'thinking';
    if (role === 'user' || role === 'assistant') return 'speech';
    return 'hidden';
  }

  function joinedText(parts) {
    return parts.filter(function (p) { return p.type === 'text'; }).map(function (p) { return p.text; }).join('\n\n');
  }

  function hasWords(m) {
    for (var i = 0; i < m.parts.length; i++) if (m.parts[i].type === 'text' && m.parts[i].text !== '') return true;
    return false;
  }

  function finishConversation(conv) {
    var ids = Object.keys(conv.nodes);
    conv.branchPoints = 0;
    var models = {};
    conv.roots = [];
    for (var i = 0; i < ids.length; i++) {
      var n = conv.nodes[ids[i]];
      if (n.children.length > 1) conv.branchPoints++;
      if (!n.parent) conv.roots.push(ids[i]);
      if (n.msg && n.msg.model) models[n.msg.model] = true;
    }
    if (conv.roots.filter(function (r) { return conv.nodes[r].msg || conv.nodes[r].children.length; }).length > 1) conv.branchPoints++;
    if (conv.defaultModel) models[conv.defaultModel] = true;
    conv.models = Object.keys(models).sort();
    conv.guessedEnding = false;
    if (!conv.current || !conv.nodes[conv.current]) {
      if (ids.length && !conv.noTree) conv.guessedEnding = fallbackLeaf(conv) !== null;
      conv.current = fallbackLeaf(conv);
    }
    conv.defaultLeaf = conv.current;
    conv.defaultSet = {};
    var walk = conv.current, seen = {};
    while (walk && conv.nodes[walk] && !seen[walk]) { seen[walk] = true; conv.defaultSet[walk] = true; walk = conv.nodes[walk].parent; }
    var t = timesOf(conv, pathTo(conv, conv.current));
    conv.first = t.first;
    conv.last = t.last;
    return conv;
  }

  function timesOf(conv, path) {
    var first = null, last = null;
    for (var j = 0; j < path.length; j++) {
      var tt = conv.nodes[path[j]].msg.time;
      if (tt !== null) { if (first === null || tt < first) first = tt; if (last === null || tt > last) last = tt; }
    }
    if (first === null) { first = conv.created !== null ? conv.created : conv.updated; last = conv.updated !== null ? conv.updated : conv.created; }
    return { first: first === undefined ? null : first, last: last === undefined ? null : last };
  }

  function fallbackLeaf(conv) {
    // the newest message with no children, when the export names no current message
    var best = null, bestT = -Infinity;
    for (var id in conv.nodes) {
      var n = conv.nodes[id];
      if (n.children.length === 0 && n.msg) {
        var t = n.msg.time === null ? -1 : n.msg.time;
        if (t >= bestT) { best = id; bestT = t; }
      }
    }
    return best;
  }

  function uniqueKey(seen, id) {
    var k = String(id), n = 2;
    while (seen[k]) k = String(id) + '#' + (n++);
    seen[k] = true;
    return k;
  }

  function linkChildren(conv, ids, childLists) {
    for (var a = 0; a < ids.length; a++) {
      var kids = childLists[a] || [];
      for (var b = 0; b < kids.length; b++) {
        if (conv.nodes[kids[b]] && conv.nodes[kids[b]].parent === ids[a] && conv.nodes[ids[a]].children.indexOf(kids[b]) < 0) conv.nodes[ids[a]].children.push(kids[b]);
      }
    }
    for (var q = 0; q < ids.length; q++) {
      var nd = conv.nodes[ids[q]];
      if (nd.parent && !conv.nodes[nd.parent]) nd.parent = null;
      if (nd.parent && conv.nodes[nd.parent].children.indexOf(ids[q]) < 0) conv.nodes[nd.parent].children.push(ids[q]);
    }
  }

  /* The custom GPT or project a ChatGPT conversation sat in. Older exports give gizmo_id (and gizmo_type); exports
     from mid-2026 give conversation_template_id. Ids starting g-p- are projects; older exports also mark projects
     with gizmo_type "snorlax". The export holds no group names, only ids. */
  function chatgptGroup(c) {
    var id = typeof c.gizmo_id === 'string' && c.gizmo_id ? c.gizmo_id
      : typeof c.conversation_template_id === 'string' && c.conversation_template_id ? c.conversation_template_id : null;
    if (!id) return null;
    var project = id.indexOf('g-p-') === 0 || c.gizmo_type === 'snorlax';
    return { id: id, kind: project ? 'project' : 'gpt' };
  }

  function openwebuiGroup(folderId) {
    return typeof folderId === 'string' && folderId ? { id: folderId, kind: 'folder' } : null;
  }

  function parseChatGPTOne(c, i, seen) {
    var id = c.conversation_id || c.id || ('conversation-' + (i + 1));
    var conv = {
      key: uniqueKey(seen, id), id: String(id), format: 'chatgpt',
      title: typeof c.title === 'string' && c.title !== '' ? c.title : NO_TITLE,
      created: num(c.create_time), updated: num(c.update_time),
      defaultModel: c.default_model_slug || null, nodes: {}, current: c.current_node || null,
      nonText: {}, group: chatgptGroup(c)
    };
    var mids = Object.keys(c.mapping);
    for (var j = 0; j < mids.length; j++) {
      var raw = c.mapping[mids[j]] || {};
      var node = { id: mids[j], parent: raw.parent || null, children: [], msg: null };
      var m = raw.message;
      if (m && typeof m === 'object') {
        var counts = {};
        var ct = m.content && m.content.content_type || null;
        var parts = chatgptParts(m.content, counts);
        var meta = m.metadata || {};
        var extras = {};
        if (Array.isArray(meta.attachments) && meta.attachments.length) { addCount(extras, 'attached file', meta.attachments.length); addCount(counts, 'attached file', meta.attachments.length); }
        node.msg = {
          id: m.id || mids[j], role: (m.author && m.author.role) || 'unknown', name: (m.author && m.author.name) || null,
          time: num(m.create_time), parts: parts, text: joinedText(parts), extras: extras, kind: chatgptKind(m, ct),
          contentType: ct, nonText: counts, model: meta.model_slug || null, recipient: m.recipient || null
        };
        for (var k in counts) addCount(conv.nonText, k, counts[k]);
      }
      conv.nodes[mids[j]] = node;
    }
    linkChildren(conv, mids, mids.map(function (k) { var r = c.mapping[k] || {}; return Array.isArray(r.children) ? r.children : []; }));
    return finishConversation(conv);
  }

  function parseChatGPT(list, seen, stats) {
    seen = seen || {};
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (recordShape(list[i]) === 'chatgpt') out.push(parseChatGPTOne(list[i], i, seen));
      else if (stats) stats.notConversations++;
    }
    return out;
  }

  /* An Open WebUI message's words: its content, or (when the content is empty) the text items of its output. */
  function owuiParts(m, counts) {
    var parts = [];
    var c = m.content;
    // only the app's own replies can hold its folded blocks; a person's words are never searched for them
    var app = m.role === 'assistant';
    var tp = function (t) { return textPart(t, null, app && embeddedBlocks(t).length > 0); };
    if (typeof c === 'string') { if (c !== '') parts.push(tp(c)); }
    else if (Array.isArray(c)) {
      c.forEach(function (p) {
        if (typeof p === 'string') parts.push(tp(p));
        else if (p && p.type === 'text' && typeof p.text === 'string') parts.push(tp(p.text));
        else if (p && p.type === 'image_url') { parts.push({ type: 'media', kind: 'picture' }); addCount(counts, 'picture'); }
        else { parts.push({ type: 'media', kind: 'other part' }); addCount(counts, 'other part'); }
      });
    }
    if (Array.isArray(m.output)) {
      var outParts = [];
      m.output.forEach(function (item) {
        if (!item || typeof item !== 'object') return;
        if (item.type === 'message' || (!item.type && item.content !== undefined)) {
          var cc = item.content;
          if (typeof cc === 'string') outParts.push(tp(cc));
          else if (Array.isArray(cc)) {
            cc.forEach(function (x) {
              if (typeof x === 'string') outParts.push(tp(x));
              else if (x && typeof x.text === 'string') outParts.push(tp(x.text));
              else if (x) { var kk = String(x.type || 'other part'); outParts.push({ type: 'media', kind: kk }); addCount(counts, kk); }
            });
          }
        } else {
          outParts.push({ type: 'tool', kind: String(item.type || 'item') });
          addCount(counts, 'tool item');
        }
      });
      // content that holds only the app's folded blocks does not count as words: the reply in output is kept too
      var contentHasWords = parts.some(function (p) { return p.type === 'text' && p.text !== '' && !(p.embedded && onlyBlocks(p.text)); });
      // when the content already holds the words, the output's words are not added a second time
      parts = contentHasWords ? parts.concat(outParts.filter(function (p) { return p.type !== 'text'; })) : parts.concat(outParts);
    }
    return parts;
  }

  function parseOpenWebUIOne(item, i, seen) {
    var chat = item.chat && typeof item.chat === 'object' ? item.chat : item;
    var id = item.id || chat.id || ('chat-' + (i + 1));
    var conv = {
      key: uniqueKey(seen, id), id: String(id), format: 'openwebui',
      title: (typeof item.title === 'string' && item.title) || (typeof chat.title === 'string' && chat.title) || NO_TITLE,
      created: num(item.created_at !== undefined && item.created_at !== null ? item.created_at : chat.timestamp), // null too
      updated: num(item.updated_at), defaultModel: Array.isArray(chat.models) && chat.models[0] || null,
      nodes: {}, current: null, nonText: {}, noTree: false,
      group: openwebuiGroup(item.folder_id !== undefined ? item.folder_id : chat.folder_id)
    };
    var msgs = chat.history && chat.history.messages && typeof chat.history.messages === 'object' ? chat.history.messages : null;
    if (!msgs || !Object.keys(msgs).length) {
      // no branch record: read the flat list. Parent links are used where the list has them; otherwise its order.
      msgs = {};
      conv.noTree = true;
      var flat = Array.isArray(chat.messages) ? chat.messages : [];
      var hasLinks = flat.some(function (f) { return f && Object.prototype.hasOwnProperty.call(f, 'parentId'); });
      var prev = null, known = {};
      conv.orderLinked = 0;
      flat.forEach(function (x, f) { if (x) known[x.id || ('m' + f)] = true; });
      for (var f = 0; f < flat.length; f++) {
        var fm = Object.assign({}, flat[f]);
        fm.id = fm.id || ('m' + f);
        if (!hasLinks) fm.parentId = prev;
        else if (f > 0 && (fm.parentId === undefined || (fm.parentId !== null && !known[fm.parentId]))) {
          // a message after the first with no parent link, or a link to a message not in the list, would start a
          // second thread and drop out of the kept path: it is read in list order and the index says so.
          // An explicit null stays a start of its own: two of those are two versions of the same place.
          fm.parentId = prev;
          conv.orderLinked++;
        }
        fm.childrenIds = [];
        msgs[fm.id] = fm; prev = fm.id;
      }
      conv.current = prev;
    } else {
      conv.current = chat.history.currentId === undefined ? null : chat.history.currentId;
    }
    var ids = Object.keys(msgs);
    for (var j = 0; j < ids.length; j++) {
      var m = msgs[ids[j]] || {};
      var counts = {}, extras = {};
      var parts = owuiParts(m, counts);
      if (Array.isArray(m.files)) {
        m.files.forEach(function (fl) { var k = fl && fl.type === 'image' ? 'picture' : 'attached file'; addCount(extras, k); addCount(counts, k); });
      }
      var role = m.role || 'unknown';
      conv.nodes[ids[j]] = {
        id: ids[j], parent: m.parentId || null, children: [],
        msg: {
          id: m.id || ids[j], role: role, name: null, time: num(m.timestamp), parts: parts, text: joinedText(parts), extras: extras,
          kind: role === 'user' || role === 'assistant' ? 'speech' : 'hidden', contentType: null, nonText: counts,
          model: role === 'assistant' ? (m.model || m.modelName || null) : null, recipient: null
        }
      };
      for (var k in counts) addCount(conv.nonText, k, counts[k]);
    }
    linkChildren(conv, ids, ids.map(function (k) { return Array.isArray(msgs[k].childrenIds) ? msgs[k].childrenIds : []; }));
    return finishConversation(conv);
  }

  function parseOpenWebUI(data, seen, stats) {
    seen = seen || {};
    var list = Array.isArray(data) ? data : [data];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (recordShape(list[i]) === 'openwebui') out.push(parseOpenWebUIOne(list[i], i, seen));
      else if (stats) stats.notConversations++;
    }
    return out;
  }

  /* ---- Claude and Grok. One message there can hold thinking, tool use and files beside its words. The words stay one
     message under the export's own id; the rest goes into nodes of its own just above it, each naming the message it
     is part of (partOf), so the switch for hidden messages works as it does for ChatGPT. */

  function plainMessage(id, role, kind, time, parts, more) {
    return Object.assign({ id: id, role: role, name: null, time: time, parts: parts, text: joinedText(parts), extras: {}, kind: kind, contentType: null, nonText: {}, model: null, recipient: null }, more || {});
  }

  /* Puts one message into the conversation, with what goes above it. */
  function addWithAbove(conv, id, parent, above, msg) {
    var up = parent;
    above.forEach(function (m, i) {
      var nid = id + '~' + (i + 1);
      m.id = nid; m.partOf = id;
      conv.nodes[nid] = { id: nid, parent: up, children: [], msg: m };
      up = nid;
    });
    conv.nodes[id] = { id: id, parent: up, children: [], msg: msg };
    for (var k in msg.nonText) addCount(conv.nonText, k, msg.nonText[k]);
  }

  /* Links the messages, and takes the ending the export names; with none named, the only ending there is. With more
     than one, finishConversation takes the latest and the report says so. */
  function endConversation(conv, leaf) {
    var ids = Object.keys(conv.nodes);
    linkChildren(conv, ids, []);
    if (leaf && conv.nodes[leaf]) conv.current = leaf;
    else {
      var ends = ids.filter(function (k) { return !conv.nodes[k].children.length; });
      if (ends.length === 1) conv.current = ends[0];
    }
    return finishConversation(conv);
  }

  function blank(s) { return typeof s !== 'string' || /^\s*$/.test(s); }
  function isPicture(name) { return /\.(png|jpe?g|gif|webp|heic|bmp)$/i.test(String(name || '')); }

  /* What Claude gave a tool: each named piece of it, its words exactly. */
  function toolInputParts(input) {
    if (!input || typeof input !== 'object') return typeof input === 'string' && input !== '' ? [textPart(input)] : [];
    return Object.keys(input).map(function (k) { return textPart(typeof input[k] === 'string' ? input[k] : JSON.stringify(input[k]), k); });
  }

  function toolResultParts(content) {
    if (typeof content === 'string') return content === '' ? [] : [textPart(content)];
    return (Array.isArray(content) ? content : []).filter(Boolean).map(function (x) {
      return typeof x === 'string' ? textPart(x) : typeof x.text === 'string' ? textPart(x.text, x.type && x.type !== 'text' ? String(x.type) : null)
        : { type: 'media', kind: x.type === 'image' ? 'picture' : String(x.type || 'other part') };
    });
  }

  function parseClaudeOne(c, i, seen) {
    var id = c.uuid || ('conversation-' + (i + 1));
    var conv = { key: uniqueKey(seen, id), id: String(id), format: 'claude', title: blank(c.name) ? NO_TITLE : c.name,
      created: num(c.created_at), updated: num(c.updated_at), defaultModel: null, nodes: {}, current: null, nonText: {}, group: null };
    var prev = null;
    c.chat_messages.forEach(function (m, j) {
      if (!m || typeof m !== 'object') return;
      var mid = String(m.uuid || ('m' + j));
      if (conv.nodes[mid]) mid += '#' + j;
      var user = m.sender === 'human', time = num(m.created_at), role = user ? 'user' : m.sender === 'assistant' ? 'assistant' : String(m.sender || 'unknown');
      var parts = [], above = [], counts = {}, extras = {};
      function file(name) { var k = isPicture(name) ? 'picture' : 'attached file'; addCount(extras, k); addCount(counts, k); }
      var names = {};
      (Array.isArray(m.attachments) ? m.attachments : []).forEach(function (a) {
        if (!a) return;
        // a long text pasted into the box arrives as an attachment with no name: it is the person's own message
        if (blank(a.file_name)) { if (!blank(a.extracted_content)) parts.push(textPart(a.extracted_content, 'pasted text')); return; }
        names[a.file_name] = true;
        file(a.file_name);
        if (!blank(a.extracted_content)) above.push(plainMessage(null, role, 'hidden', time, [textPart(a.extracted_content, ATTACHED + a.file_name)]));
      });
      (Array.isArray(m.files) ? m.files : []).forEach(function (f) { if (f && !names[f.file_name]) file(f.file_name); });
      var blocks = Array.isArray(m.content) ? m.content : [];
      blocks.forEach(function (b) {
        if (!b || typeof b !== 'object') return;
        if (b.type === 'thinking') {
          // newer exports often hold only the short summaries of a thought
          var th = !blank(b.thinking) ? [textPart(b.thinking)] : (Array.isArray(b.summaries) ? b.summaries : []).filter(function (x) { return x && !blank(x.summary); }).map(function (x) { return textPart(x.summary, 'thought summary'); });
          if (th.length) above.push(plainMessage(null, role, 'thinking', time, th));
        }
        // what the app itself adds to a person's message (the date, its tools): never the person's words
        else if (b.type === 'injected_prompt_block') { if (!blank(b.prompt)) above.push(plainMessage(null, 'system', 'hidden', time, [textPart(b.prompt)])); }
        else if (b.type === 'document') { if (!(Array.isArray(m.files) ? m.files : []).some(function (x) { return x && x.file_uuid === b.file_uuid; })) file(b.title); }
        else if (b.type === 'tool_use') above.push(plainMessage(null, role, 'tool', time, toolInputParts(b.input), { recipient: b.name || null }));
        else if (b.type === 'tool_result') above.push(plainMessage(null, 'tool', 'tool', time, toolResultParts(b.content), { name: b.name || null }));
        else if (typeof b.text === 'string') { if (!blank(b.text)) parts.push(textPart(b.text, b.type && b.type !== 'text' ? String(b.type).replace(/_/g, ' ') : null)); }
        else if (b.type === 'image') { parts.push({ type: 'media', kind: 'picture' }); addCount(counts, 'picture'); }
        else if (b.type !== 'token_budget') { var kind = String(b.type || 'other part').replace(/_/g, ' '); parts.push({ type: 'media', kind: kind }); addCount(counts, kind); }
      });
      // the short text beside the blocks holds filler where the app could not show a block: read only with no blocks
      if (!blocks.length && !blank(m.text)) parts.push(textPart(m.text));
      // an older export with no parent links is read in its own order
      var parent = m.parent_message_uuid === undefined ? prev : m.parent_message_uuid;
      addWithAbove(conv, mid, parent || null, above, plainMessage(mid, role, role === 'user' || role === 'assistant' ? 'speech' : 'hidden', time, parts, { extras: extras, nonText: counts }));
      prev = mid;
    });
    return endConversation(conv, null);
  }

  /* Grok writes a time as {"$date": {"$numberLong": "..."}}, in milliseconds. */
  function grokTime(t) {
    if (t && typeof t === 'object') t = t.$date;
    if (t && typeof t === 'object') t = t.$numberLong;
    return num(t);
  }

  function parseGrokOne(c, i, seen, projects) {
    var head = c.conversation, id = head.id || ('conversation-' + (i + 1));
    var conv = { key: uniqueKey(seen, id), id: String(id), format: 'grok', title: blank(head.title) ? NO_TITLE : head.title,
      created: grokTime(head.create_time), updated: grokTime(head.modify_time), defaultModel: null, nodes: {}, current: null, nonText: {},
      group: typeof head.workspace_id === 'string' && head.workspace_id ? { id: head.workspace_id, kind: 'project', name: projects && projects[head.workspace_id] || null } : null };
    var prev = null, linked = c.responses.some(function (x) { var m = x && (x.response || x); return m && m.parent_response_id !== undefined; });
    c.responses.forEach(function (x, j) {
      var m = x && (x.response || x);
      if (!m || typeof m !== 'object') return;
      var mid = String(m._id || ('m' + j));
      if (conv.nodes[mid]) mid += '#' + j;
      var sender = String(m.sender || 'unknown').toLowerCase(), role = sender === 'human' ? 'user' : sender, time = grokTime(m.create_time);
      var above = [], counts = {}, extras = {};
      function thought(s) { if (!blank(s)) above.push(plainMessage(null, role, 'thinking', time, [textPart(s)])); }
      thought(m.thinking_trace);
      (Array.isArray(m.agent_thinking_traces) ? m.agent_thinking_traces : []).forEach(function (a) { if (a && a.thinking_trace !== m.thinking_trace) thought(a.thinking_trace); });
      if (Array.isArray(m.steps) && m.steps.length) addCount(conv.nonText, 'search or tool step', m.steps.length);
      if (Array.isArray(m.file_attachments) && m.file_attachments.length) { addCount(extras, 'attached file', m.file_attachments.length); addCount(counts, 'attached file', m.file_attachments.length); }
      (Array.isArray(m.card_attachments_json) ? m.card_attachments_json : []).forEach(function (s) { if (/"render_generated_image"/.test(String(s))) { addCount(extras, 'picture'); addCount(counts, 'picture'); } });
      var parent = linked ? m.parent_response_id : prev;
      addWithAbove(conv, mid, parent || null, above, plainMessage(mid, role, role === 'user' || role === 'assistant' ? 'speech' : 'hidden', time,
        blank(m.message) ? [] : [textPart(m.message)], { extras: extras, nonText: counts, model: role === 'assistant' && m.model ? m.model : null }));
      prev = mid;
    });
    return endConversation(conv, head.leaf_response_id);
  }

  /* ---- Gemini. Google Takeout gives one web page listing every prompt, newest first, each with its time and usually the
     reply. Older downloads do not say which chat a prompt was in, so nothing here claims to know: each prompt is read as a record
     of its own, the records of every file given are put together, and only then are they laid out in sittings, records
     less than an hour apart. The name of a Gem or notebook is on every record made with it, so those get sittings of
     their own. Nothing in the page is ever drawn as a web page: its words are read out and its pictures never loaded. */

  var GEMINI_QUIET = 3600; // seconds of quiet that end a sitting
  var GEMINI_CELL = '<div class="outer-cell';
  var ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: '\u00a0', emsp: '\u2003', ensp: '\u2002' };
  function unescapeHtml(s) {
    return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, function (all, d, x, n) {
      var c = d ? parseInt(d, 10) : x ? parseInt(x, 16) : null;
      if (c !== null) return c > 0 && c <= 0x10FFFF ? String.fromCodePoint(c) : all;
      return Object.prototype.hasOwnProperty.call(ENTITY, n) ? ENTITY[n] : all;
    });
  }

  /* A reply's HTML as Markdown text: every word, with its headings, lists, tables, quotations and code kept as such. */
  function htmlToMarkdown(h) {
    var top = { tag: '', kids: [] }, open = [top], re = /<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+|<)/gi, m;
    while ((m = re.exec(h))) {
      var here = open[open.length - 1];
      if (m[4] !== undefined) { here.kids.push(unescapeHtml(m[4])); continue; }
      var tag = m[2].toLowerCase();
      if (m[1]) {
        for (var i = open.length - 1; i > 0; i--) if (open[i].tag === tag) { open.length = i; break; }
        continue;
      }
      var node = { tag: tag, kids: [], attrs: m[3] };
      here.kids.push(node);
      if (tag !== 'br' && tag !== 'hr' && tag !== 'img' && !/\/\s*$/.test(m[3])) open.push(node);
    }
    function attr(n, k) { var a = new RegExp('\\b' + k + '="([^"]*)"', 'i').exec(n.attrs || ''); return a ? unescapeHtml(a[1]) : ''; }
    function raw(n) { return typeof n === 'string' ? n : n.tag === 'br' ? '\n' : n.kids.map(raw).join(''); }
    var BLOCK = /^(p|div|h[1-6]|ul|ol|hr|pre|blockquote|table)$/;
    function mark(s, w) { var x = /^(\s*)([\s\S]*?)(\s*)$/.exec(s); return x[2] ? x[1] + w + x[2] + w + x[3] : s; }
    function inline(n) {
      if (typeof n === 'string') return n;
      if (n.tag === 'br') return '\n';
      if (n.tag === 'img') return '[picture' + (attr(n, 'alt') ? ': ' + attr(n, 'alt') : '') + ']';
      if (n.tag === 'code') { var c = raw(n), t = c.indexOf('`') >= 0 ? '``' : '`'; return c ? t + c + t : ''; }
      var s = n.kids.map(inline).join('');
      if (n.tag === 'strong' || n.tag === 'b') return mark(s, '**');
      if (n.tag === 'em' || n.tag === 'i') return mark(s, '*');
      if (n.tag === 'a') { var href = attr(n, 'href'); return href && href !== s ? '[' + s + '](' + href + ')' : s; }
      return s;
    }
    function indent(s, by) { return s.split('\n').map(function (l, i) { return i && l ? by + l : l; }).join('\n'); }
    function row(r) { return '| ' + r.kids.filter(function (c) { return c.tag === 'td' || c.tag === 'th'; }).map(function (c) { return blocks(c).join(' ').replace(/\n/g, ' ').replace(/\|/g, '\\|').trim(); }).join(' | ') + ' |'; }
    function rowsOf(n) { var out = []; n.kids.forEach(function (k) { if (k.tag === 'tr') out.push(k); else if (k.kids) out = out.concat(rowsOf(k)); }); return out; }
    function block(n) {
      if (/^h[1-6]$/.test(n.tag)) return '#'.repeat(+n.tag.charAt(1)) + ' ' + n.kids.map(inline).join('').trim();
      if (n.tag === 'hr') return '---';
      if (n.tag === 'pre') { var code = raw(n).replace(/\n$/, ''), fence = '```'; while (code.indexOf(fence) >= 0) fence += '`'; return fence + '\n' + code + '\n' + fence; }
      if (n.tag === 'blockquote') return blocks(n).join('\n\n').split('\n').map(function (l) { return l ? '> ' + l : '>'; }).join('\n');
      if (n.tag === 'table') { var rs = rowsOf(n); return rs.map(function (r, i) { return row(r) + (i ? '' : '\n|' + r.kids.filter(function (c) { return c.tag === 'td' || c.tag === 'th'; }).map(function () { return ' --- |'; }).join('')); }).join('\n'); }
      if (n.tag === 'ul' || n.tag === 'ol') {
        var at = parseInt(attr(n, 'start'), 10) || 1;
        return n.kids.filter(function (k) { return typeof k !== 'string' || k.trim(); }).map(function (k) {
          var lead = n.tag === 'ol' ? (at++) + '. ' : '- ';
          return lead + indent((typeof k === 'string' ? [k.trim()] : k.tag === 'li' ? blocks(k) : [block(k)]).join('\n'), ' '.repeat(lead.length));
        }).join('\n');
      }
      return blocks(n).join('\n\n');
    }
    /* What one element holds, as blocks: runs of words between block elements are blocks too. */
    function blocks(n) {
      var out = [], run = '';
      function end() { var t = run.replace(/^\s+|\s+$/g, ''); if (t) out.push(t); run = ''; }
      n.kids.forEach(function (k) {
        if (typeof k !== 'string' && BLOCK.test(k.tag)) { end(); var b = block(k); if (b) out.push(b); } else run += inline(k);
      });
      end();
      return out;
    }
    return blocks(top).join('\n\n');
  }

  var ZONES = { UTC: 0, GMT: 0, WET: 0, WEST: 1, BST: 1, CET: 1, CEST: 2, EET: 2, EEST: 3, SAST: 2, MSK: 3, IST: 5.5, SGT: 8, HKT: 8, PHT: 8, AWST: 8, JST: 9, KST: 9, ACST: 9.5,
    ACDT: 10.5, AEST: 10, AEDT: 11, NZST: 12, NZDT: 13, BRT: -3, ART: -3, AST: -4, ADT: -3, NST: -3.5, NDT: -2.5, EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7, AKST: -9, AKDT: -8, HST: -10 };
  // the months as Google shortens them, in English, Spanish and Portuguese
  var MONTH_OF = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
    ene: 0, abr: 3, ago: 7, sept: 8, dic: 11, fev: 1, mai: 4, set: 8, out: 9, dez: 11 };
  /* One date and time as Google writes it, in any of the page's languages: [year, month, day, hour, minute, second, the
     word for morning or afternoon, zone]. The zone is a short name in every language. */
  var GEMINI_DATES = [
    // Jan 3, 2026, 9:05:09 PM EST
    [/^([A-Z][a-z]{2})[a-z]* (\d{1,2}), (20\d\d), (\d{1,2}):(\d\d):(\d\d)(?: ([AP]M))? (\S+)$/, [3, 1, 2, 4, 5, 6, 7, 8]],
    // 3 Jan 2026, 21:05:09 GMT; 3 ene 2026, 21:05:09 CET; 3 de jan. de 2026, 21:05:09 BRT
    [/^(\d{1,2}) (?:de )?([A-Za-z]{3,})\.? (?:de )?(20\d\d), (\d{1,2}):(\d\d):(\d\d)(?: ([AP]M|[ap]\. ?m\.))? (\S+)$/, [3, 2, 1, 4, 5, 6, 7, 8]],
    // 2026/01/03 21:05:09 JST; 2026年1月3日 21:05:09 EST
    [/^(20\d\d)(?:\/|年)(\d{1,2})(?:\/|月)(\d{1,2})日? (\d{1,2}):(\d\d):(\d\d)( )?(\S+)$/, [1, 2, 3, 4, 5, 6, 7, 8]],
    // 03/01/2026، 9:05:09 م EST: the day first, and the Arabic comma says so
    [/^(\d{1,2})\/(\d{1,2})\/(20\d\d)، (\d{1,2}):(\d\d):(\d\d)(?: ([صم]))? (\S+)$/, [3, 2, 1, 4, 5, 6, 7, 8]]
  ];
  /* CST is China's time to a person in Asia and Central time to one in America. */
  function chinaTime() { try { return /^Asia\//.test(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch (e) { return false; } }
  /* Google writes every time in the offset of the day of the download: "Mar 1, 2026, 10:00:00 AM EST" and "Mar 1, 2026,
     11:00:00 AM EDT" are one moment. Returns seconds, or null for a time that cannot be read for certain. */
  function geminiTime(s) {
    var line = s.replace(/[\u200e\u200f\u061c]/g, '').replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x660); }).replace(/[\s\u202f\u00a0]+/g, ' ').trim(), g = null;
    GEMINI_DATES.some(function (d) { var m = d[0].exec(line); g = m && d[1].map(function (i) { return m[i]; }); return g; });
    if (!g) return null;
    var mo = /^\d+$/.test(g[1]) ? g[1] - 1 : own.call(MONTH_OF, g[1].toLowerCase()) ? MONTH_OF[g[1].toLowerCase()] : MONTH_OF[g[1].slice(0, 3).toLowerCase()];
    var z = /^(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d\d))?$/.exec(g[7]);
    var off = z ? (z[1] === '-' ? -1 : 1) * (+z[2] + (+z[3] || 0) / 60) : g[7] === 'CST' && chinaTime() ? 8 : ZONES[g[7]];
    if (mo === undefined || mo < 0 || mo > 11 || +g[2] < 1 || +g[2] > 31 || off === undefined) return null;
    var half = (g[6] || '').trim(), h = half ? (+g[3] % 12) + (/^p|^م/i.test(half) ? 12 : 0) : +g[3];
    return Date.UTC(+g[0], mo, +g[2], h, +g[4], +g[5]) / 1000 - off * 3600;
  }

  /* Google's own words on the page, in the languages it was seen in (in Portuguese and Chinese it writes these in English).
     Where the words are others, the shape still tells: a record that links to a chat is a prompt, and its first no-break
     space ends Google's words. */
  var GEMINI_HEADING = /Gemini Apps|Aplicaciones de Gemini|Gemini アプリ|تطبيقات Gemini/;
  var GEMINI_ASKED = /^(?:Prompted|Hiciste la petición|送信したメッセージ:|الطلب:)(?=[\s\u00a0<]|&nbsp;|$)/;
  var GEMINI_FILES = /^(?:Attached \d+ files?|Adjuntaste \d+ archivos?|添付ファイル \d+ 件|ملف واحد مرفق|ملفان مرفقان|\d+ ملف\S* مرفق\S*)\.?$/;
  var GEMINI_USED = [/^([\s\S]*?) was used in this chat\./, /^En est[ea] (?:chat|conversación) se ha usado ([\s\S]*)\.$/, /^([\s\S]*?) がこのチャットで使用されました。/, /^تم استخدام "?([\s\S]*?)"? في هذه المحادثة\./];
  var GEMINI_CHAT = /href="https:\/\/gemini\.google\.com\/app\//;
  function isGeminiPage(text) { return text.indexOf(GEMINI_CELL) >= 0 && new RegExp('>\\s*(?:' + GEMINI_HEADING.source + ')\\s*<').test(text); }
  // the Gem or notebook a line of Google's names, or null: the address in it says that it is one, and which
  function geminiLabel(l) {
    var link = /<a\b[^>]*href="https:\/\/gemini\.google\.com\/(gems|notebooks)\//.exec(l);
    if (!link) return null;
    var said = unescapeHtml(l.slice(0, link.index)).replace(/[\s\u00a0]+$/, ''), name = said;
    GEMINI_USED.some(function (re) { var m = re.exec(said); if (m) name = m[1]; return m; });
    return { kind: link[1] === 'gems' ? 'gem' : 'notebook', name: name };
  }

  /* One downloaded page as records: {time, prompt, reply, label, files, activity}. */
  function parseGeminiPage(text) {
    var out = { records: [], unread: 0, others: 0 };
    text.split(GEMINI_CELL).slice(1).forEach(function (cell) {
      var kind = /mdl-typography--title">([\s\S]*?)<\/p>/.exec(cell);
      if (!kind || !GEMINI_HEADING.test(kind[1])) { out.others++; return; }
      var from = cell.indexOf('mdl-typography--body-1">'), to = cell.indexOf('<div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right"');
      if (from < 0) { out.unread++; return; }
      var body = cell.slice(from + 24, to > from ? to : undefined).replace(/<\/div>\s*$/, '');
      // Google's own lines end at <br>; the first that is a time ends the prompt, and what follows it is the reply
      var at = 0, time = null, lines = [], next;
      while (time === null && (next = body.indexOf('<br>', at)) >= 0) {
        var line = body.slice(at, next);
        at = next + 4;
        if (line.length < 60 && line.indexOf('<') < 0) time = geminiTime(unescapeHtml(line));
        if (time === null) lines.push(line);
      }
      if (time === null || !lines.length) { out.unread++; return; }
      var first = unescapeHtml(lines[0]), r = { time: time, prompt: null, reply: htmlToMarkdown(body.slice(at)), label: null, files: [], activity: null };
      var asked = GEMINI_ASKED.exec(lines[0]) || (to > from && GEMINI_CHAT.test(cell.slice(to)) && /^[^<&\u00a0]{1,60}(?=\u00a0|&nbsp;)/.exec(lines[0]));
      if (asked) r.prompt = first.slice(asked[0].length).replace(/^[\s\u00a0]/, ''); else r.activity = first;
      var more = [];
      lines.slice(1).forEach(function (l) {
        var used = geminiLabel(l);
        if (used) { r.label = used; return; }
        if (GEMINI_FILES.test(l.trim())) return;
        var link = /^[-\s\u00a0]*(?:&nbsp;)?<a href="(?!https?:)[^"]*">([\s\S]*?)<\/a>\s*$/.exec(l);
        if (link) { r.files.push(unescapeHtml(link[1])); return; }
        more.push(htmlToMarkdown(l));
      });
      // a prompt that was only a file: Google puts the file where the words would be
      var only = r.prompt !== null && /^<a href="(?!https?:)[^"]*">([\s\S]*?)<\/a>\s*$/.exec(lines[0].slice(asked[0].length).replace(/^(?:\s|\u00a0|&nbsp;)*/, ''));
      if (only) { r.files.push(unescapeHtml(only[1])); r.prompt = ''; }
      if (more.length) { if (r.prompt !== null) r.prompt += (r.prompt ? '\n' : '') + more.join('\n'); else r.activity += '\n' + more.join('\n'); }
      out.records.push(r);
    });
    return out;
  }

  /* The records of every file as one list, oldest first. Two records are one when the moment and the prompt are the same;
     a reply one file lacks is taken from the file that has it. Two replies that differ are both kept. */
  function joinGemini(pages) {
    var by = {}, list = [], best = 0;
    pages.forEach(function (p) {
      var here = {}, replies = 0;
      p.records.forEach(function (r) {
        var k = r.time + '\u0000' + (r.prompt === null ? 'a' + r.activity : 'p' + r.prompt.replace(/\s+/g, ' ').trim());
        here[k] = (here[k] || 0) + 1;
        k += '\u0000' + here[k]; // the same words twice in one second are two records
        if (r.reply) replies++;
        var had = by[k];
        if (!had) { had = by[k] = { key: k, time: r.time, prompt: r.prompt, activity: r.activity, label: r.label, files: r.files, replies: [] }; list.push(had); }
        if (!had.label) had.label = r.label;
        if (!had.files.length) had.files = r.files;
        if (r.reply && !had.replies.some(function (x) { return x.replace(/\s+/g, '') === r.reply.replace(/\s+/g, ''); })) had.replies.push(r.reply);
      });
      best = Math.max(best, replies);
    });
    list.forEach(function (r) { r.replies.sort(function (a, b) { return b.length - a.length || (a < b ? -1 : 1); }); });
    list.sort(function (a, b) { return a.time - b.time || (a.key < b.key ? -1 : 1); });
    return { list: list, best: best };
  }

  function labelId(l) { return l ? l.kind + ':' + l.name : ''; }

  function geminiSittings(list, seen) {
    var out = [], cur = null, last = null, ids = {};
    list.forEach(function (r) {
      if (!cur || r.time - last.time >= GEMINI_QUIET || labelId(r.label) !== labelId(last.label)) { cur = []; out.push(cur); }
      cur.push(r); last = r;
    });
    // other things Google lists (a canvas made, feedback given) with no prompt near them are counted, not listed as a chat
    return out.filter(function (rs) { return rs.some(function (r) { return r.prompt !== null; }); }).map(function (rs) {
      var id = 'gemini-' + new Date(rs[0].time * 1000).toISOString().slice(0, 19) + 'Z', label = rs[0].label;
      var words = rs.map(function (r) { return r.prompt; }).filter(function (p) { return !blank(p); })[0] || rs.map(function (r) { return r.files[0] || r.activity; }).filter(Boolean)[0] || NO_TITLE;
      words = words.replace(/\s+/g, ' ').trim();
      var key = uniqueKey(seen, id);
      var conv = { key: key, id: key, format: 'gemini', title: words.length > 80 ? loneTrim(words.slice(0, 79)) + '...' : words, created: rs[0].time, updated: rs[rs.length - 1].time, defaultModel: null,
        nodes: {}, current: null, nonText: {}, group: label ? { id: labelId(label), kind: label.kind, name: label.name } : null };
      var prev = null;
      function put(id, role, kind, text, time, more) {
        conv.nodes[id] = { id: id, parent: prev, children: [], msg: plainMessage(id, role, kind, time, blank(text) ? [] : [textPart(text)], more) };
        for (var k in conv.nodes[id].msg.nonText) addCount(conv.nonText, k, conv.nodes[id].msg.nonText[k]);
        prev = id;
      }
      rs.forEach(function (r) {
        var rid = uniqueKey(ids, 'g' + r.time);
        if (r.prompt === null) { put(rid, 'tool', 'tool', r.activity, r.time, { name: 'Gemini' }); return; }
        var files = {};
        r.files.forEach(function (n) { addCount(files, isPicture(n) ? 'picture' : 'attached file'); });
        put(rid, 'user', 'speech', r.prompt, r.time, { extras: files, nonText: files, note: r.replies.length ? null : NO_REPLY });
        // Google gives one time for a prompt and its reply
        if (r.replies.length) put(rid + '-reply', 'assistant', 'speech', r.replies[0], r.time);
        r.replies.slice(1).forEach(function (t, i) { put(rid + '-other-' + (i + 1), 'assistant', 'hidden', t, r.time); });
      });
      return endConversation(conv, prev);
    });
  }
  // a pair of halves that make one sign is never cut in two
  function loneTrim(s) { return /[\ud800-\udbff]$/.test(s) ? s.slice(0, -1) : s; }

  function readGemini(pages, seen) {
    var joined = joinGemini(pages), asked = joined.list.filter(function (r) { return r.prompt !== null; });
    var labels = {};
    asked.forEach(function (r) { if (r.label && r.label.kind === 'gem') labels[r.label.name] = (labels[r.label.name] || 0) + 1; });
    var replied = asked.filter(function (r) { return r.replies.length; }).length;
    return { conversations: geminiSittings(joined.list, seen),
      facts: { files: pages.length, prompts: asked.length, replies: replied, noReply: asked.length - replied, more: replied - joined.best, gems: Object.keys(labels).sort(function (a, b) { return labels[b] - labels[a]; }),
        activity: joined.list.length - asked.length, unread: pages.reduce(function (n, p) { return n + p.unread; }, 0), twoReplies: asked.filter(function (r) { return r.replies.length > 1; }).length } };
  }

  /* A chat given in two files, where one goes on longer than the other: the longer holds all of the shorter, so only it is
     kept. Two that differ in any other way are both kept. */
  function keepLonger(convs, stats) {
    var by = {}, drop = {};
    convs.forEach(function (c) { if (c.format === 'claude' || c.format === 'grok') (by[c.format + c.id] = by[c.format + c.id] || []).push(c); });
    function holds(a, b) { return Object.keys(b.nodes).every(function (k) { var x = a.nodes[k]; return x && x.msg.text === b.nodes[k].msg.text && x.msg.kind === b.nodes[k].msg.kind; }); }
    Object.keys(by).forEach(function (k) {
      var list = by[k];
      if (list.length < 2) return;
      list.forEach(function (b, i) { if (list.some(function (a, j) { return i !== j && !drop[a.key] && holds(a, b); })) { drop[b.key] = true; stats.differentTwice--; stats.grown++; } });
      var kept = list.filter(function (c) { return !drop[c.key]; });
      list.filter(function (c) { return drop[c.key]; }).forEach(function (c) { c.dropped = true; });
      kept.forEach(function (c, i) { c.newKey = c.id + (i ? '#' + (i + 1) : ''); });
    });
    var out = convs.filter(function (c) { return !c.dropped; });
    out.forEach(function (c) { if (c.newKey) { c.key = c.newKey; delete c.newKey; } });
    return out;
  }

  /* ---- A chat pasted by hand, from an app that gives no export. The page keeps it as a small file of its own: the text
     exactly as it was pasted, and the messages the steward marked in it. Times are never made up; a day may be given. */

  var PASTED = 'presence-architecture-kit-pasted-chat';
  function goodDay(d) { return typeof d === 'string' && /^20\d\d-\d\d-\d\d$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d; }

  function parsePastedOne(c, idx, seen) {
    var id = String(c.id || 'pasted-' + (idx + 1)), key = uniqueKey(seen, id);
    // a day with no hour: the moment stands for the same day in nearly every time zone, and only the day is ever shown
    var day = goodDay(c.day) ? c.day : null, at = day ? Date.parse(day + 'T10:00:00Z') / 1000 : null;
    var conv = { key: key, id: id, format: 'pasted', title: blank(c.title) ? NO_TITLE : c.title, created: at, updated: at, day: day, app: blank(c.app) ? null : String(c.app), defaultModel: null, nodes: {}, current: null, nonText: {}, group: null };
    var prev = null;
    c.messages.forEach(function (m, i) {
      if (!m || typeof m.text !== 'string') return;
      var mid = 'p' + (i + 1);
      conv.nodes[mid] = { id: mid, parent: prev, children: [], msg: plainMessage(mid, m.who === 'you' ? 'user' : 'assistant', 'speech', null, blank(m.text) ? [] : [textPart(m.text)]) };
      prev = mid;
    });
    return endConversation(conv, prev);
  }

  /* A first guess at who spoke, from what copied chats hold: a name before each message, or the row of buttons the app
     shows under one. It is only a guess, and the steward puts it right on the screen. Every line of the text is in a
     message, or in `left` when it is a name or a button of the app. names: {you, ai}, as they stand in the text. */
  // English, Spanish, Portuguese, Japanese, Chinese and Arabic together: a chat may be in any of them, whatever the screen's language.
  // Lines ending in "said" are the ones an app writes for a screen reader ({AI} is any of the names below); the rest are names people type.
  var YOU_WORDS = ['you', 'user', 'human', 'me', 'tú', 'usted', 'usuario', 'usuaria', 'yo', 'humano', 'você', 'usuário', 'usuária', 'eu', 'あなた', 'ユーザー', '私', '自分',
    '你', '您', '用户', '我', 'أنت', 'المستخدم', 'أنا'];
  var YOU_SAID = ['tú dijiste', 'dijiste', 'has dicho', 'você disse', 'あなたの発言', 'あなたのプロンプト', '你说', '您说', '你说了', '我说', 'أنت قلت', 'لقد قلت', 'قلت'];
  var AI_SAID = ['{AI} dijo', '{AI} ha dicho', 'o {AI} disse', 'a {AI} disse', '{AI} disse', '{AI}\\s*の(?:発言|回答)', '{AI}\\s*说', '{AI}\\s*说了', 'قال {AI}', 'قالت {AI}'];
  var AI_WORDS = ['assistant', 'ai', 'chatgpt', 'claude', 'gemini', 'grok', 'kimi', 'copilot', 'deepseek', 'mistral', 'le chat', 'meta ai', 'perplexity', 'qwen',
    'ia', 'asistente', 'assistente', 'アシスタント', '助手', 'ai助手', 'المساعد', 'مساعد', 'الذكاء الاصطناعي'];
  var UNDER_WORDS = ['retry', 'regenerate', 'like', 'dislike', 'good response', 'bad response', 'read aloud',
    'reintentar', 'regenerar', 'volver a generar', 'me gusta', 'no me gusta', 'buena respuesta', 'mala respuesta', 'leer en voz alta',
    'tentar novamente', 'gerar novamente', 'gostei', 'não gostei', 'boa resposta', 'resposta ruim', 'ler em voz alta',
    '再試行', 'やり直す', '再生成', '良い回答', '悪い回答', '良い応答', '悪い応答', 'いいね', 'よくない', '読み上げる', '音声で読み上げる',
    '重试', '重新生成', '点赞', '点踩', '赞', '踩', '喜欢', '不喜欢', '好回答', '差回答', '朗读',
    'إعادة المحاولة', 'إعادة التوليد', 'إعادة الإنشاء', 'أعجبني', 'لم يعجبني', 'إجابة جيدة', 'إجابة سيئة', 'رد جيد', 'رد سيئ', 'القراءة بصوت عالٍ', 'قراءة بصوت عالٍ'];
  var BUTTON_WORDS = UNDER_WORDS.concat(['edit', 'copy', 'share', 'copy link', 'editar', 'copiar', 'compartir', 'copiar enlace', 'compartilhar', 'copiar link',
    '編集', 'コピー', '共有', 'リンクをコピー', '编辑', '复制', '分享', '复制链接', 'تعديل', 'تحرير', 'نسخ', 'مشاركة', 'نسخ الرابط']);
  var BUTTON_LINE = new RegExp('^(' + BUTTON_WORDS.join('|') + ')$', 'i');
  var UNDER_REPLY = new RegExp('^(' + UNDER_WORDS.join('|') + ')$', 'i');

  function guessSpeakers(text, names) {
    names = names || {};
    var lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    function wordsFor(list, own) { return (blank(own) ? [] : [own.trim()]).concat(list).map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|'); }
    function labelOf(who, words) {
      var re = new RegExp('^[#>\\s]*[*_]*(?:' + words + ')(?![\\p{L}\\p{N}])(\\s+said)?\\s*[*_]*\\s*([:\uff1a]?)\\s*[*_]*\\s*(.*)$', 'iu');
      var said = new RegExp('^[#>\\s]*[*_]*(' + (who === 'you' ? YOU_SAID.join('|') : AI_SAID.map(function (x) { return x.replace('{AI}', function () { return '(?:' + words + ')'; }); }).join('|')) +
        ')\\s*[*_]*\\s*([:\uff1a]?)\\s*[*_]*\\s*(.*)$', 'iu');
      return function (l) {
        var m = said.exec(l);
        // the whole line is the app's, or the words come after a colon; "dijiste que..." is a sentence of the chat
        if (!m || (!m[2] && m[3].trim())) m = re.exec(l);
        if (!m || (!m[2] && m[3].trim())) return null;
        return { who: who, style: m[1] ? 'said' : m[2] ? 'colon' : 'bare', rest: m[3] };
      };
    }
    var you = labelOf('you', wordsFor(YOU_WORDS, names.you)), ai = labelOf('ai', wordsFor(AI_WORDS, names.ai));
    var hits = lines.map(function (l) { return l.length < 1e5 ? you(l) || ai(l) : null; }), best = null;
    ['said', 'colon', 'bare'].forEach(function (style) {
      var n = { you: 0, ai: 0 };
      hits.forEach(function (h) { if (h && h.style === style) n[h.who]++; });
      if (n.you && n.ai && (!best || n.you + n.ai > best.n)) best = { style: style, n: n.you + n.ai };
    });
    // rows of two or more of the app's buttons, with nothing but blank lines among them
    var button = lines.map(function () { return false; }), rows = [];
    for (var i = 0; i < lines.length; i++) {
      if (!BUTTON_LINE.test(lines[i].trim())) continue;
      var end = i, at = [i];
      for (var j = i + 1; j < lines.length && (blank(lines[j]) || BUTTON_LINE.test(lines[j].trim())); j++) if (!blank(lines[j])) { at.push(j); end = j; }
      if (at.length > 1) { at.forEach(function (k) { button[k] = true; }); rows.push({ from: i, to: end, reply: at.some(function (k) { return UNDER_REPLY.test(lines[k].trim()); }) }); }
      i = end;
    }
    var out = [], left = [], cur = null;
    function start(who) { cur = { who: who, lines: [] }; out.push(cur); }
    if (best) {
      lines.forEach(function (l, n) {
        var h = hits[n];
        if (button[n]) { left.push(l); return; }
        if (h && h.style === best.style) {
          start(h.who);
          left.push(h.rest ? l.slice(0, l.length - h.rest.length) : l);
          if (h.rest) cur.lines.push(h.rest);
          return;
        }
        if (!cur) { if (blank(l)) return; var firstHit = hits.filter(function (x) { return x && x.style === best.style; })[0]; start(firstHit.who === 'you' ? 'ai' : 'you'); }
        cur.lines.push(l);
      });
    } else if (rows.length) {
      var from = 0, before = null;
      rows.forEach(function (r) {
        var seg = lines.slice(from, r.from), who = r.reply ? 'ai' : 'you', words = [];
        seg.forEach(function (l, n) { if (!blank(l)) words.push(n); });
        if (words.length) {
          var other = who === 'you' ? 'ai' : 'you';
          // the row under one speaker's message, after a row under the other's: all between is that speaker's
          if (before === null ? who === 'you' : before === other) { start(who); cur.lines = seg; } else if (who === 'you') {
            // only the end of the steward's message is marked: its last line is surely theirs
            var cut = words[words.length - 1];
            if (words.length > 1) { start('ai'); cur.lines = seg.slice(0, cut); }
            start('you'); cur.lines = seg.slice(cut);
          } else {
            start('you'); cur.lines = seg.slice(0, words[0] + 1);
            if (words.length > 1) { start('ai'); cur.lines = seg.slice(words[0] + 1); }
          }
        }
        for (var k = r.from; k <= r.to; k++) if (button[k]) left.push(lines[k]);
        from = r.to + 1; before = who;
      });
      if (!blank(lines.slice(from).join(''))) { start(before === 'you' ? 'ai' : 'you'); cur.lines = lines.slice(from); }
    } else { start('you'); cur.lines = lines; }
    out = out.map(function (m) { return { who: m.who, lines: trimLines(m.lines) }; }).filter(function (m) { return m.lines.length; });
    return { messages: out, left: left, how: best ? 'names' : rows.length ? 'buttons' : null };
  }
  function trimLines(l) {
    var a = 0, b = l.length;
    while (a < b && blank(l[a])) a++;
    while (b > a && blank(l[b - 1])) b--;
    return l.slice(a, b);
  }

  /* o: {id, title, app, day, pasted, messages: [{who, lines}]} */
  function pastedChat(o) {
    return JSON.stringify({ format: PASTED, version: 1, id: o.id, title: o.title || '', app: o.app || '', day: goodDay(o.day) ? o.day : '',
      messages: o.messages.map(function (m) { return { who: m.who, text: m.lines.join('\n') }; }), pasted: o.pasted }, null, 1);
  }

  /* Every record by its own shape, so one odd record never stops the rest. */
  function parseRecords(list, seen, stats) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var s = recordShape(list[i]);
      if (s === 'chatgpt') { out.push(parseChatGPTOne(list[i], i, seen)); stats.kinds.chatgpt = true; }
      else if (s === 'openwebui') { out.push(parseOpenWebUIOne(list[i], i, seen)); stats.kinds.openwebui = true; }
      else if (s === 'claude') { out.push(parseClaudeOne(list[i], i, seen)); stats.kinds.claude = true; }
      else if (s === 'grok') { out.push(parseGrokOne(list[i], i, seen, stats.projects)); stats.kinds.grok = true; }
      else if (s === 'pasted') { out.push(parsePastedOne(list[i], i, seen)); stats.kinds.pasted = true; }
      else stats.notConversations++;
    }
    return out;
  }

  /* ------------------------------------------------------------------ tree */

  /* Node ids with a message, from the first message to leafId, following parent links. */
  function pathTo(conv, leafId) {
    var out = [], seen = {}, id = leafId;
    while (id && conv.nodes[id] && !seen[id]) {
      seen[id] = true;
      if (conv.nodes[id].msg) out.push(id);
      id = conv.nodes[id].parent;
    }
    return out.reverse();
  }

  function kidsOf(conv, id) {
    if (id === ROOT_FORK) return conv.roots.filter(function (r) { return conv.nodes[r].msg || conv.nodes[r].children.length; });
    return conv.nodes[id] ? conv.nodes[id].children : [];
  }

  /* Which child the path takes at a fork: the steward's choice there, else the export's own, else the last. */
  function childChoice(conv, id, forks) {
    var kids = kidsOf(conv, id);
    if (!kids.length) return null;
    if (forks && forks[id] && kids.indexOf(forks[id]) >= 0) return forks[id];
    for (var i = 0; i < kids.length; i++) if (conv.defaultSet[kids[i]]) return kids[i];
    return kids[kids.length - 1];
  }

  function forksFromLeaf(conv, leaf) {
    var path = [], seen = {}, id = leaf;
    while (id && conv.nodes[id] && !seen[id]) { seen[id] = true; path.unshift(id); id = conv.nodes[id].parent; }
    var forks = {};
    for (var i = 0; i < path.length; i++) forks[i ? path[i - 1] : ROOT_FORK] = path[i];
    // a chosen leaf ends the path there
    forks.__end = leaf;
    return pruneForks(conv, forks);
  }

  function pruneForks(conv, forks) {
    var out = {};
    for (var k in forks) {
      if (k === '__end') continue;
      if (kidsOf(conv, k).length > 1 && forks[k] !== childChoice(conv, k, null)) out[k] = forks[k];
    }
    if (forks.__end && conv.nodes[forks.__end] && conv.nodes[forks.__end].children.length && forks.__end !== conv.defaultLeaf) out.__end = forks.__end;
    return out;
  }

  function forksOf(conv, choices) {
    var c = choices && choices[conv.key];
    if (!c) return {};
    if (typeof c === 'string') return conv.nodes[c] ? forksFromLeaf(conv, c) : {};
    if (c.forks) return c.forks;
    return c;
  }

  /* All node ids on the kept path, from the top down. */
  function keptNodes(conv, choices) {
    var forks = forksOf(conv, choices);
    var out = [], seen = {};
    var id = childChoice(conv, ROOT_FORK, forks);
    while (id && !seen[id]) {
      seen[id] = true;
      out.push(id);
      if (id === forks.__end) break;
      if (id === conv.defaultLeaf && !forks[id]) break;
      id = childChoice(conv, id, forks);
    }
    return out;
  }

  function keptPath(conv, choices) {
    return keptNodes(conv, choices).filter(function (id) { return conv.nodes[id].msg; });
  }

  function leafOf(conv, choices) {
    var n = keptNodes(conv, choices);
    return n.length ? n[n.length - 1] : null;
  }

  /* The versions of a message: the other children of the fork above it. When the message sits under nodes that
     hold no message (an export can have those), the fork is the first one above them, and the entry for the branch
     the message is on is the message itself, so the versions stay reachable from the message on screen. */
  function ownerOf(conv, x) { var m = conv.nodes[x].msg; return m && m.partOf || x; }
  function versionsOf(conv, id) {
    var cur = id, seen = {};
    while (conv.nodes[cur] && !seen[cur]) {
      seen[cur] = true;
      var n = conv.nodes[cur];
      var sibs = n.parent && conv.nodes[n.parent] ? conv.nodes[n.parent].children : kidsOf(conv, ROOT_FORK);
      if (sibs.length > 1) return sibs.map(function (x) { return x === cur ? id : ownerOf(conv, x); });
      if (!n.parent || !conv.nodes[n.parent] || (conv.nodes[n.parent].msg && conv.nodes[n.parent].msg.partOf !== id)) break;
      cur = n.parent;
    }
    return [id];
  }

  function isExportVersion(conv, id) { return !!conv.defaultSet[id]; }

  /* Choose another version of message id. Returns the new forks; each fork keeps its own remembered ending. */
  function chooseVersion(conv, forks, id) {
    var out = Object.assign({}, forks || {});
    delete out.__end;
    var n = conv.nodes[id];
    if (!n) return out;
    // the choice is kept at the same fork versionsOf finds: above any nodes that hold no message
    var cur = id, seen = {};
    while (true) {
      seen[cur] = true;
      var cn = conv.nodes[cur];
      var fork = cn.parent && conv.nodes[cn.parent] ? cn.parent : ROOT_FORK;
      if (kidsOf(conv, fork).length > 1 || fork === ROOT_FORK || (conv.nodes[fork].msg && conv.nodes[fork].msg.partOf !== id) || seen[fork]) { out[fork] = cur; break; }
      cur = fork;
    }
    // forks that are now equal to what the path would take anyway are dropped
    var pruned = {};
    for (var k in out) if (kidsOf(conv, k).length > 1 && out[k] !== childChoice(conv, k, null)) pruned[k] = out[k];
    return pruned;
  }

  /* Messages on the kept path, numbered by their place on the path. Hidden and tool messages only with the switch. */
  function keptMessages(conv, choices, includeHidden) {
    var path = keptPath(conv, choices), out = [];
    for (var i = 0; i < path.length; i++) {
      var m = conv.nodes[path[i]].msg;
      if (!includeHidden && m.kind !== 'speech') continue;
      out.push({ node: path[i], number: i + 1, msg: m });
    }
    return out;
  }

  function pathTimes(conv, choices) { return timesOf(conv, keptPath(conv, choices)); }

  /* ------------------------------------------------------------------ filters for the list */

  /* What the filters need of one conversation, on its kept path: the models of its messages (the export's
     default model when no message names one), and its first and last dates as YYYY-MM-DD. */
  /* What the list and its filters say about one conversation, from the messages its Library would hold (the
     chosen versions, nothing left out, hidden messages only with the switch on), so the row, the filters and the
     volumes agree. Dates are days in the time zone given. The export's default model counts only when no message
     on that path names one. opts: {choices, cuts, includeHidden, timeZone} */
  function listFacts(conv, opts, tz) {
    if (!opts || opts.choices === undefined && opts.cuts === undefined && opts.includeHidden === undefined) opts = { choices: opts };
    tz = tz || opts.timeZone;
    var items = libraryItems(conv, { choices: opts.choices || {}, cuts: opts.cuts, includeHidden: !!opts.includeHidden });
    var models = {}, days = {}, first = null, last = null, n = 0;
    var has = function (x) { return x !== null && x !== undefined && isFinite(x); };
    items.forEach(function (it) {
      if (it.gap) return;
      n++;
      if (it.msg.model) models[it.msg.model] = true;
      if (has(it.msg.time)) { first = minT(first, it.msg.time); last = maxT(last, it.msg.time); days[fmtDate(it.msg.time, tz)] = true; }
    });
    if (!Object.keys(models).length && conv.defaultModel) models[conv.defaultModel] = true;
    if (first === null && conv.day && n) { first = last = conv.created; days[conv.day] = true; }
    var dayList = Object.keys(days).sort();
    return { models: models, messages: n, first: first, last: last, days: dayList,
      firstDay: dayList.length ? dayList[0] : null, lastDay: dayList.length ? dayList[dayList.length - 1] : null };
  }

  /* Models with their count of conversations, most used first. */
  function modelCounts(convs, factsOf) {
    var n = {};
    convs.forEach(function (c) { for (var m in factsOf(c).models) n[m] = (n[m] || 0) + 1; });
    return Object.keys(n).map(function (m) { return { name: m, count: n[m] }; })
      .sort(function (a, b) { return b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
  }

  /* Groups (custom GPTs, projects, Open WebUI folders), largest first, with what can be known of each. */
  function groupsOf(convs, factsOf) {
    var by = {}, list = [];
    convs.forEach(function (c) {
      if (!c.group) return;
      var g = by[c.group.id];
      if (!g) { g = by[c.group.id] = { id: c.group.id, kind: c.group.kind, count: 0, first: null, last: null, firstDay: null, lastDay: null, hint: null, hintTime: null, name: c.group.name || null }; list.push(g); }
      if (g.kind !== c.group.kind && c.group.kind === 'project') g.kind = 'project';
      g.count++;
      var f = factsOf(c);
      if (f.firstDay && (!g.firstDay || f.firstDay < g.firstDay)) g.firstDay = f.firstDay;
      if (f.lastDay && (!g.lastDay || f.lastDay > g.lastDay)) g.lastDay = f.lastDay;
      var when = f.first !== null && f.first !== undefined ? f.first : c.created;
      var known = when !== null && when !== undefined && isFinite(when);
      if (g.hint === null || (known && (g.hintTime === null || when < g.hintTime))) { g.hint = c.title; g.hintTime = known ? when : g.hintTime; }
    });
    return list.sort(function (a, b) { return b.count - a.count || (a.firstDay || '9') .localeCompare(b.firstDay || '9') || (a.id < b.id ? -1 : 1); });
  }

  // only the Nook's steps still use this
  function plural(n, one, many) { return fmtNum(n) + ' ' + (n === 1 ? one : many); }

  // GROUP_KIND stands in the volumes; GROUP_SHOWN is the same on the screen
  var GROUP_SHOWN = { project: tr('Project', null, 'a project in ChatGPT or Grok'), gpt: tr('Custom GPT'), folder: tr('Folder'), gem: tr('Gem', null, 'a Gem made in Gemini'), notebook: tr('Notebook') };
  var GROUP_KIND = { project: 'Project', gpt: 'Custom GPT', folder: 'Folder', gem: 'Gem', notebook: 'Notebook' };

  /* A group's label. Never its id. Grok's export names its projects; the others hold no name, so the label says what
     can be known. */
  function groupLabel(g) {
    var dates = !g.firstDay ? tr('no dates recorded') : g.lastDay && g.lastDay !== g.firstDay ? tr('{FROM} to {TO}', { FROM: g.firstDay, TO: g.lastDay }, 'two dates') : g.firstDay;
    var title = titleShown(g.hint), hint = title.length > 60 ? title.slice(0, 59) + '...' : title;
    var chats = trn(g.count, '{N} conversation', '{N} conversations');
    if (g.name) return tr('{KIND} "{NAME}", {CHATS}, {DATES}', { KIND: GROUP_SHOWN[g.kind], NAME: g.name, CHATS: chats, DATES: dates }, 'in the list of groups; {KIND} is Project or Gem');
    return tr('{KIND}, {CHATS}, {DATES}, begins with "{TITLE}"', { KIND: GROUP_SHOWN[g.kind], CHATS: chats, DATES: dates, TITLE: hint }, 'in the list of groups; {KIND} is Project or Folder');
  }

  var NO_GROUP = '\u0000none';

  /* Does a conversation match the filters? f = { model, group, from, to }; empty means any. group may be NO_GROUP.
     Dates match when the conversation's first to last kept dates meet the range. */
  function matchesFilters(conv, facts, f) {
    if (f.model && !facts.models[f.model]) return false;
    if (f.group === NO_GROUP) { if (conv.group) return false; }
    else if (f.group && !(conv.group && conv.group.id === f.group)) return false;
    // dates: shown when one of its kept messages falls on a day in the range
    if (f.from || f.to) {
      var days = facts.days || [];
      var any = false;
      for (var i = 0; i < days.length && !any; i++) any = (!f.from || days[i] >= f.from) && (!f.to || days[i] <= f.to);
      if (!any) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------------ loading */

  function fileName(f) { return (f && f.name) || 'export'; }

  async function parseJsonBytes(u8) {
    var text;
    try {
      text = utf8(u8);
    } catch (e) {
      if (e instanceof RangeError) throw ReadError(MSG_TOO_LARGE);
      throw ReadError(MSG_UNKNOWN);
    }
    if (!text.trim()) throw ReadError(MSG_UNKNOWN);
    var data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      if (e instanceof RangeError) throw ReadError(MSG_TOO_LARGE);
      throw ReadError(MSG_UNKNOWN);
    }
    // JSON whose text is damaged is turned away, never repaired without a word: a fatal decoder finds it
    if (text.indexOf('\uFFFD') >= 0) {
      try { new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { throw ReadError(MSG_DAMAGED_TEXT); }
    }
    return data;
  }

  function conversationFileOrder(name) {
    if (/(?:^|\/)prod-grok-backend\.json$/i.test(name)) return -1; // Grok's file of conversations
    var m = /(?:^|\/)conversations(?:-(\d+))?\.json$/i.exec(name);
    return m ? (m[1] ? parseInt(m[1], 10) : -1) : null;
  }

  function missingNumbered(names) {
    var nums = names.map(conversationFileOrder).filter(function (n) { return n !== null && n >= 0; });
    if (!nums.length) return [];
    var width = 3;
    names.forEach(function (n) { var m = /conversations-(\d+)\.json$/i.exec(n); if (m) width = Math.max(width, m[1].length); });
    var have = {}, max = Math.max.apply(null, nums), out = [];
    nums.forEach(function (n) { have[n] = true; });
    for (var i = 0; i <= max; i++) if (!have[i]) out.push('conversations-' + pad(i, width) + '.json');
    return out;
  }

  var FORMAT_NAME = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', grok: 'Grok', openwebui: 'Open WebUI', pasted: tr('pasted', null, 'in a list of apps: ChatGPT, Claude and pasted conversations') };
  function formatLabel(kinds) {
    if (kinds.length === 1 && kinds[0] === 'pasted') return tr('Pasted chat');
    if (kinds.length === 1) return kinds[0] === 'openwebui' ? tr('Open WebUI chat export') : tr('{APP} export', { APP: FORMAT_NAME[kinds[0]] });
    var n = Object.keys(FORMAT_NAME).filter(function (k) { return kinds.indexOf(k) >= 0; }).map(function (k) { return FORMAT_NAME[k]; });
    return tr('{APPS} conversations', { APPS: W.list(n) });
  }

  /* files: Blob/File list (each with .name). Returns what was found. Throws ReadError with a plain message. */
  async function loadExport(files, onStep) {
    files = Array.prototype.slice.call(files || []);
    if (!files.length) throw ReadError(MSG_UNKNOWN);
    var given = files.map(function (f) { return { name: fileName(f), size: f.size, blob: f }; });
    var jsonDocs = [], zipOthers = [], zipName = null, numberedNames = [], partOnly = [], geminiPages = [], geminiNames = [];
    function gemini(name, text) {
      var p = parseGeminiPage(text);
      if (!p.records.length && p.unread) throw ReadError(MSG_GEMINI_DATES);
      geminiPages.push(p); geminiNames.push(name);
    }
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (f.size === 0) throw ReadError(tr('This file is empty'));
      if (await looksLikeZip(f)) {
        if (onStep) await onStep('zip');
        var entries = await readZipDirectory(f);
        if (savedRecordEntry(entries)) {
          var err = ReadError(tr('This is a ZIP saved by this page. Use Open a ZIP this page saved.'));
          err.savedFolder = true;
          throw err;
        }
        var convEntries = [];
        for (var j = 0; j < entries.length; j++) {
          var e = entries[j];
          if (e.isDir) continue;
          if (conversationFileOrder(e.name) !== null && !/__MACOSX/.test(e.name)) convEntries.push(e);
          else zipOthers.push({ name: e.name, size: e.size });
        }
        var docsBefore = jsonDocs.length;
        // Google Takeout: Gemini's page of activity, whatever the folder is called in the person's language. Only pages kept in
        // a folder for Gemini are opened; the rest of a Google download is never read.
        var pagesBefore = geminiPages.length, isTakeout = entries.some(function (e) { return /^Takeout\//i.test(e.name); });
        if (!convEntries.length) {
          var web = entries.filter(function (e) { return !e.isDir && /\.html?$/i.test(e.name) && /gemini/i.test(e.name.replace(/[^/]*$/, '')); });
          for (var w = 0; w < web.length; w++) {
            var page = utf8(await zipEntryBytes(f, web[w]));
            if (!isGeminiPage(page)) continue;
            if (onStep) await onStep('read', web[w].name);
            gemini(web[w].name, page);
            var pageName = web[w].name;
            zipOthers = zipOthers.filter(function (z) { return z.name !== pageName; });
          }
          if (isTakeout && geminiPages.length === pagesBefore) throw ReadError(entries.some(function (e) { return !e.isDir && /\.json$/i.test(e.name) && /\/[^/]*gemini[^/]*\/$/i.test(e.name.replace(/[^/]*$/, '')); }) ? MSG_GEMINI_JSON : MSG_GEMINI_NONE);
        }
        if (!convEntries.length && geminiPages.length === pagesBefore) {
          // an Open WebUI export inside a ZIP, or one whose file has another name: any .json that holds chats
          var other = entries.filter(function (e) { return /\.json$/i.test(e.name) && !e.isDir; });
          for (var o = 0; o < other.length; o++) {
            var d;
            try { d = await parseJsonBytes(await zipEntryBytes(f, other[o])); } catch (x) { continue; }
            var kindOf = detectFormat(d);
            if (kindOf && kindOf !== 'chatgpt') {
              jsonDocs.push({ name: other[o].name, order: 1e6 + o, data: d });
              zipOthers = zipOthers.filter(function (z) { return z.name !== other[o].name; });
            }
          }
          if (jsonDocs.length === docsBefore && isClaudePart(fileName(f))) { partOnly.push(fileName(f)); continue; }
          // this ZIP itself must hold chats, even when another file given beside it does
          if (jsonDocs.length === docsBefore) throw ReadError(tr('This ZIP file holds no conversations file'));
        }
        convEntries.sort(function (a, b) { return conversationFileOrder(a.name) - conversationFileOrder(b.name); });
        for (var c = 0; c < convEntries.length; c++) {
          if (onStep) await onStep('read', convEntries[c].name);
          var data = await parseJsonBytes(await zipEntryBytes(f, convEntries[c]));
          jsonDocs.push({ name: convEntries[c].name, order: conversationFileOrder(convEntries[c].name), data: data });
          numberedNames.push(convEntries[c].name);
        }
        zipName = fileName(f);
      } else {
        if (onStep) await onStep('read', fileName(f));
        var whole;
        try { whole = new Uint8Array(await f.arrayBuffer()); } catch (e) { if (e instanceof RangeError) throw ReadError(MSG_TOO_LARGE); throw e; }
        if (/\.html?$/i.test(fileName(f)) || whole[0] === 60) { // a web page
          var html = utf8(whole);
          if (!isGeminiPage(html)) throw ReadError(MSG_UNKNOWN);
          gemini(fileName(f), html);
          continue;
        }
        var dd = await parseJsonBytes(whole);
        var ord = conversationFileOrder(fileName(f));
        if (ord !== null) numberedNames.push(fileName(f));
        jsonDocs.push({ name: fileName(f), order: ord === null ? 1e6 + i : ord, data: dd, file: i });
      }
    }
    // numbered files by their number, then other files by name, so the order the files were picked in never
    // changes the reading (and the keys of conversations given twice)
    jsonDocs.forEach(function (d, i) { d.pick = i; });
    jsonDocs.sort(function (a, b) {
      var an = a.order < 1e6, bn = b.order < 1e6;
      if (an !== bn) return an ? -1 : 1;
      if (an) return a.order - b.order;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : a.pick - b.pick;
    });
    var stats = { notConversations: 0, kinds: {}, projects: {}, sameTwice: 0, differentTwice: 0, grown: 0 };
    var seen = {}, conversations = [], records = 0, byId = {};
    for (var m = 0; m < jsonDocs.length; m++) {
      var doc = jsonDocs[m];
      var list = recordsIn(doc.data);
      if (doc.data && Array.isArray(doc.data.projects)) doc.data.projects.forEach(function (p) { if (p && p.workspace_id && !blank(p.name)) stats.projects[p.workspace_id] = p.name; });
      // one odd file among several is counted and skipped; it stops the load only when it is the only file
      if (!Array.isArray(doc.data) && list[0] === doc.data && !recordShape(doc.data)) {
        if (jsonDocs.length === 1) throw ReadError(isClaudeLinks(doc.data) ? MSG_CLAUDE_LINKS : MSG_UNKNOWN);
        stats.notConversations++; records++; continue;
      }
      records += list.length;
      // the same conversation given twice (an export and a file taken out of it): kept once when the two are
      // the same, both kept and counted when they differ
      list = list.filter(function (rec) {
        if (!recordShape(rec)) return true;
        var cid = recordId(rec);
        if (!cid) return true;
        // each record is written out as text only when its id was already seen in another file, so one very large
        // export is never copied whole into text
        var had = byId[cid];
        if (!had) { byId[cid] = { doc: m, rec: rec, json: null }; return true; }
        if (had.doc === m) return true;
        if (had.json === null) had.json = JSON.stringify(had.rec);
        if (had.json === JSON.stringify(rec)) { stats.sameTwice++; return false; }
        stats.differentTwice++; return true;
      });
      var part = parseRecords(list, seen, stats);
      for (var p = 0; p < part.length; p++) { if (part[p].format === 'pasted') part[p].file = doc.file; conversations.push(part[p]); }
    }
    conversations = keepLonger(conversations, stats);
    var geminiFacts = null;
    if (geminiPages.length) {
      var gem = readGemini(geminiPages, seen);
      conversations = conversations.concat(gem.conversations);
      records += geminiPages.length;
      geminiFacts = gem.facts;
      if (gem.conversations.length) stats.kinds.gemini = true;
    }
    if (!conversations.length && stats.notConversations) throw ReadError(MSG_UNKNOWN);
    if (!jsonDocs.length && partOnly.length) throw ReadError(MSG_CLAUDE_PART);
    if (!records || !conversations.length) throw ReadError(MSG_EMPTY_EXPORT);
    var kinds = Object.keys(stats.kinds);
    var format = kinds.length > 1 ? 'mixed' : kinds[0];
    return {
      format: format,
      formatLabel: formatLabel(kinds),
      conversations: conversations,
      given: given,
      zipName: zipName,
      zipOthers: zipOthers,
      readFiles: jsonDocs.map(function (d) { return d.name; }).concat(geminiNames),
      gemini: geminiFacts, grown: stats.grown, noChatsIn: partOnly,
      notConversations: stats.notConversations,
      sameTwice: stats.sameTwice, differentTwice: stats.differentTwice,
      missingNumbered: missingNumbered(numberedNames)
    };
  }

  /* ------------------------------------------------------------------ the report */

  function summarise(loaded) {
    var r = {
      format: loaded.format, formatLabel: loaded.formatLabel, conversations: loaded.conversations.length,
      first: null, last: null, stewardMessages: 0, beingMessages: 0, hiddenMessages: 0, toolMessages: 0,
      thinkingMessages: 0, otherVersionMessages: 0, emptyConversations: 0, branched: 0, noWords: 0,
      models: {}, nonText: {}, zipOthers: loaded.zipOthers, given: loaded.given.map(function (g) { return { name: g.name, size: g.size }; }),
      readFiles: loaded.readFiles, noTime: 0, notConversations: loaded.notConversations || 0,
      sameTwice: loaded.sameTwice || 0, differentTwice: loaded.differentTwice || 0,
      missingNumbered: loaded.missingNumbered || [], noTree: 0, guessedEnding: 0, gemini: loaded.gemini || null, grown: loaded.grown || 0, noChatsIn: loaded.noChatsIn || []
    };
    loaded.conversations.forEach(function (c) {
      if (c.first !== null && c.first !== undefined && (r.first === null || c.first < r.first)) r.first = c.first;
      if (c.last !== null && c.last !== undefined && (r.last === null || c.last > r.last)) r.last = c.last;
      if (c.branchPoints > 0) r.branched++;
      if (c.noTree) r.noTree++;
      if (c.guessedEnding) r.guessedEnding++;
      c.models.forEach(function (m) { addCount(r.models, m); });
      for (var k in c.nonText) addCount(r.nonText, k, c.nonText[k]);
      var onPath = {};
      pathTo(c, c.defaultLeaf).forEach(function (id) { onPath[id] = true; });
      var spoken = 0;
      for (var id in c.nodes) {
        var m = c.nodes[id].msg;
        if (!m) continue;
        if (!onPath[id]) { if (m.kind === 'speech' && hasWords(m)) r.otherVersionMessages++; continue; }
        if (m.kind === 'speech') {
          spoken++;
          if (!hasWords(m)) r.noWords++;
          if (m.role === 'user') r.stewardMessages++; else r.beingMessages++;
          if (m.time === null) r.noTime++;
        } else if (m.kind === 'tool') r.toolMessages++;
        else if (m.kind === 'thinking') r.thinkingMessages++;
        else if (hasWords(m)) r.hiddenMessages++;
      }
      if (!spoken) r.emptyConversations++;
    });
    return r;
  }

  /* ------------------------------------------------------------------ dates */

  function pad(n, w) { var s = String(n); while (s.length < (w || 2)) s = '0' + s; return s; }

  function offsetLabel(d) {
    var off = -d.getTimezoneOffset();
    var sign = off >= 0 ? '+' : '-';
    off = Math.abs(off);
    return 'UTC' + sign + pad(Math.floor(off / 60)) + ':' + pad(off % 60);
  }

  function localZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; }
  }

  function validZone(tz) {
    if (!tz || typeof tz !== 'string') return false;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
  }

  var zoneFormats = {};
  var zoneCache = new Map();
  /* Date parts of a time, in the named zone (IANA), or in this computer's zone when none is named. */
  function zoned(sec, tz) {
    var d = new Date(sec * 1000);
    if (!tz) {
      return { y: String(d.getFullYear()), mo: pad(d.getMonth() + 1), d: pad(d.getDate()), h: pad(d.getHours()), mi: pad(d.getMinutes()), off: offsetLabel(d) };
    }
    var ck = tz + '|' + Math.floor(sec / 60);
    var hit = zoneCache.get(ck);
    if (hit) return hit;
    if (zoneCache.size > 100000) zoneCache.clear();
    var f = zoneFormats[tz] || (zoneFormats[tz] = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset'
    }));
    var p = {};
    f.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    var off = String(p.timeZoneName || 'GMT').replace('GMT', 'UTC');
    if (off === 'UTC') off = 'UTC+00:00';
    var z = { y: p.year, mo: p.month, d: p.day, h: p.hour === '24' ? '00' : p.hour, mi: p.minute, off: off };
    zoneCache.set(ck, z);
    return z;
  }

  /* fmtDate, fmtDateTime and dateRange write what stands in the volumes, the same in every language. Each has a twin,
     ...Shown, for the screen, Library.html and the other files a person reads. */
  function noTime(sec) { return sec === null || sec === undefined || !isFinite(sec); }
  function fmtDateShown(sec, tz) { return noTime(sec) ? tr('no date') : fmtDate(sec, tz); }
  function fmtDateTimeShown(sec, tz) { return noTime(sec) ? tr('time not recorded') : fmtDateTime(sec, tz); }
  function dateRangeShown(a, b, tz) {
    var none = function (x) { return x === null || x === undefined; };
    if (none(a) && none(b)) return tr('no dates recorded');
    if (none(a) || none(b)) return fmtDateShown(none(a) ? b : a, tz);
    var x = fmtDateShown(a, tz), y = fmtDateShown(b, tz);
    return x === y ? x : tr('{FROM} to {TO}', { FROM: x, TO: y }, 'two dates');
  }

  function fmtDate(sec, tz) {
    if (sec === null || sec === undefined || !isFinite(sec)) return 'no date';
    var z = zoned(sec, tz);
    return z.y + '-' + z.mo + '-' + z.d;
  }

  function fmtDateTime(sec, tz) {
    if (sec === null || sec === undefined || !isFinite(sec)) return 'time not recorded';
    var z = zoned(sec, tz);
    return z.y + '-' + z.mo + '-' + z.d + ' ' + z.h + ':' + z.mi + ' (' + z.off + ')';
  }

  function dateRange(a, b, tz) {
    if ((a === null || a === undefined) && (b === null || b === undefined)) return 'no dates recorded';
    if (a === null || a === undefined) return fmtDate(b, tz);
    if (b === null || b === undefined) return fmtDate(a, tz);
    var x = fmtDate(a, tz), y = fmtDate(b, tz);
    return x === y ? x : x + ' to ' + y;
  }

  function fmtNum(n) { return W.num(n); }
  // a number in the volumes: 12,286 in every language
  function volNum(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  /* ------------------------------------------------------------------ parts, cuts and hidden blocks */

  /* Blocks Open WebUI itself writes into a reply: <details type="reasoning|tool_calls|code_interpreter" done="...">
     up to its own closing tag, counting any <details> inside it. Anything else that looks like a block is words. */
  var APP_BLOCK_TYPES = { reasoning: true, tool_calls: true, code_interpreter: true };
  var OPEN_RE = /<details\b[^>]*>/g, TAG_RE = /<details\b[^>]*>|<\/details>/g;

  function embeddedBlocks(text) {
    var out = [], m;
    OPEN_RE.lastIndex = 0;
    while ((m = OPEN_RE.exec(text))) {
      var t = /\btype="([a-z_]+)"/.exec(m[0]);
      if (!t || !APP_BLOCK_TYPES[t[1]] || !/\bdone="/.test(m[0])) continue;
      TAG_RE.lastIndex = m.index + m[0].length;
      var depth = 1, x, end = -1;
      while ((x = TAG_RE.exec(text))) {
        if (x[0].charAt(1) === '/') { if (--depth === 0) { end = x.index + x[0].length; break; } }
        else depth++;
      }
      if (end < 0) continue; // never closed: words
      out.push({ start: m.index, end: end, type: t[1] });
      OPEN_RE.lastIndex = end;
    }
    return out;
  }

  function onlyBlocks(text) {
    var rest = '', pos = 0;
    embeddedBlocks(text).forEach(function (b) { rest += text.slice(pos, b.start); pos = b.end; });
    return (rest + text.slice(pos)).trim() === '';
  }

  function blockLabel(t) {
    return t === 'reasoning' ? 'Reasoning block' : t === 'tool_calls' ? 'Tool calls block' : t === 'code_interpreter' ? 'Code run block' : 'Folded block (' + t + ')';
  }

  function blockLabelShown(t) {
    return t === 'reasoning' ? tr('Reasoning block') : t === 'tool_calls' ? tr('Tool calls block') : t === 'code_interpreter' ? tr('Code run block') : tr('Folded block ({KIND})', { KIND: t });
  }
  function blockLeftShown(t) {
    return t === 'reasoning' ? tr('Reasoning block not included') : t === 'tool_calls' ? tr('Tool calls block not included') : t === 'code_interpreter' ? tr('Code run block not included')
      : tr('Folded block ({KIND}) not included', { KIND: t });
  }

  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  /* The steward's leaving-out for one conversation: {leftOut: {node: true}, parts: [{node, part, start, end}]} */
  function cutsOf(cuts, key) { return (cuts && cuts[key]) || { leftOut: {}, parts: [] }; }
  function partCutsFor(cc, node) { return (cc.parts || []).filter(function (p) { return p.node === node; }); }

  /* What a message shows in the Library: its kept words, each passage exact, and plain markers where something
   * was not shown (a picture, a part left out by the steward, a hidden block). The labels are those of the volumes, the
   * same in every language; `is` and what stands beside it say the same as facts, from which segmentShown writes the
   * label in the page's language. */
  function messageSegments(msg, partCuts, includeHidden) {
    var segs = [], n = msg.parts.length;
    var anyNonText = msg.parts.some(function (p) { return p.type !== 'text'; });
    if (!hasWords(msg) && !anyNonText) return { simple: false, empty: true, segs: [{ t: 'marker', text: 'No words in this message', is: 'empty' }] };
    var simple = n === 1 && msg.parts[0].type === 'text';
    for (var i = 0; i < n; i++) {
      var p = msg.parts[i];
      var pre = n > 1 ? 'part ' + (i + 1) + ' of ' + n + ', ' : '';
      if (p.type === 'media') { segs.push({ t: 'marker', text: pre + p.kind + ', not shown as text', is: 'media', kind: p.kind, at: i + 1, of: n }); continue; }
      if (p.type === 'tool') { segs.push({ t: 'marker', text: pre + (includeHidden ? 'tool item (' + p.kind + '), not shown as text' : 'tool item not included'), is: includeHidden ? 'tool' : 'toolLeft', kind: p.kind, at: i + 1, of: n }); continue; }
      if (p.text === '') { segs.push({ t: 'marker', text: pre + 'text, no words', is: 'noWords', at: i + 1, of: n }); simple = false; continue; }
      var ranges = [];
      (partCuts || []).forEach(function (c) {
        if (c.part === i && c.end > c.start) ranges.push({ start: c.start, end: c.end, label: 'Part left out by the steward (' + volNum(c.end - c.start) + ' characters)', cut: true });
      });
      if (p.embedded && !includeHidden) {
        embeddedBlocks(p.text).forEach(function (b) { ranges.push({ start: b.start, end: b.end, label: blockLabel(b.type) + ' not included', block: b.type }); });
      }
      if (!ranges.length) {
        segs.push({ t: 'quote', part: i, start: 0, end: p.text.length, text: p.text, label: n > 1 ? pre + (p.label || 'text') : (p.label || null), is: 'whole', name: p.label || null, at: i + 1, of: n });
        if (p.label) simple = false;
        continue;
      }
      simple = false;
      ranges.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
      // "kept passage" only where the steward cut something in this part; around an app block it is just text
      var wasCut = ranges.some(function (r) { return r.cut; }), what = wasCut ? 'kept passage' : 'text';
      var pos = 0, lastWasBlock = false;
      var marker = function (r) { return { t: 'marker', text: r.label, cut: !!r.cut, is: r.cut ? 'cut' : 'block', kind: r.block || null, characters: r.end - r.start }; };
      var piece = function (from, to) {
        return { t: 'quote', part: i, start: from, end: to, text: p.text.slice(from, to), label: pre + what + ', characters ' + from + ' to ' + to, is: wasCut ? 'kept' : 'piece', at: i + 1, of: n };
      };
      ranges.forEach(function (r) {
        if (r.end <= pos) return;
        var s = Math.max(r.start, pos);
        // only white space between two app blocks, or before the first, is the blocks' own layout, not words
        var gapOnly = !r.cut && /^\s*$/.test(p.text.slice(pos, s)) && (pos === 0 || lastWasBlock);
        lastWasBlock = !r.cut;
        if (gapOnly) { segs.push(marker(r)); pos = r.end; return; }
        if (s > pos) segs.push(piece(pos, s));
        segs.push(marker(r));
        pos = r.end;
      });
      if (pos < p.text.length) segs.push(piece(pos, p.text.length));
    }
    return { simple: simple, empty: false, segs: segs };
  }

  /* ---- The same labels in the page's language, for the screen, Library.html and the chats for Open WebUI. What is counted
     and how a part is labelled stays English in the data (the volumes print it); these look up the word to show. */

  var KIND_SHOWN = { picture: tr('picture'), audio: tr('audio'), video: tr('video'), 'audio or video': tr('audio or video'), 'attached file': tr('attached file'), 'other part': tr('other part', null, 'a part of a message of an unknown kind'),
    'tool item': tr('tool item'), 'search or tool step': tr('search or tool step') };
  var own = Object.prototype.hasOwnProperty;
  function kindShown(k) { return own.call(KIND_SHOWN, k) ? KIND_SHOWN[k] : k; }
  /* A kind with its count: "1 picture", "3 picture items". A kind the page has no word for keeps the export's own. */
  function kindCountShown(k, count) {
    if (k === 'picture') return trn(count, '{N} picture', '{N} picture items');
    if (k === 'audio') return trn(count, '{N} audio', '{N} audio items');
    if (k === 'video') return trn(count, '{N} video', '{N} video items');
    if (k === 'audio or video') return trn(count, '{N} audio or video', '{N} audio or video items');
    if (k === 'attached file') return trn(count, '{N} attached file', '{N} attached file items');
    if (k === 'other part') return trn(count, '{N} other part', '{N} other part items');
    if (k === 'tool item') return trn(count, '{N} tool item', '{N} tool item items');
    if (k === 'search or tool step') return trn(count, '{N} search or tool step', '{N} search or tool step items');
    return trn(count, '{N} {KIND}', '{N} {KIND} items', { KIND: k });
  }
  function nonTextShown(counts) { return W.commas(Object.keys(counts || {}).sort().map(function (k) { return kindCountShown(k, counts[k]); })); }

  var LABEL_SHOWN = { 'transcription of audio': tr('transcription of audio'), 'thought summary': tr('thought summary'), thought: tr('thought', null, 'label above what the AI was thinking'),
    profile: tr('profile', null, 'label above what a person told ChatGPT about themselves'), instructions: tr('instructions', null, 'label above a person\'s custom instructions'), 'pasted text': tr('pasted text') };
  /* The label of a part of a message: the page's own ones in its language, the export's own as they are; with none, "text". */
  function partLabelShown(l) {
    if (!l) return tr('text', null, 'label above the words of one part of a message');
    if (own.call(LABEL_SHOWN, l)) return LABEL_SHOWN[l];
    return l.indexOf(ATTACHED) === 0 ? tr('attached file {FILE}', { FILE: l.slice(ATTACHED.length) }) : l;
  }
  function partOfShown(at, of, what) { return of > 1 ? tr('Part {K} of {COUNT}, {WHAT}', { K: at, COUNT: of, WHAT: what }, 'above a part of a message; {WHAT} is a label such as: picture, not shown as text') : what; }
  function titleShown(t) { return t === NO_TITLE ? tr('(no title)') : t; }
  function noteShown(n) { return n === NO_REPLY ? tr('No reply found in the files given') : n; }

  /* The label of one segment (messageSegments); null for words that need none. */
  function segmentShown(s) {
    if (s.is === 'empty') return tr('No words in this message');
    if (s.is === 'cut') return trn(s.characters, 'Part left out by the steward ({N} characters)', 'Part left out by the steward ({N} characters)');
    if (s.is === 'block') return blockLeftShown(s.kind);
    if (s.is === 'whole' && s.of === 1 && !s.name) return null;
    return cap(partOfShown(s.at, s.of, s.is === 'media' ? tr('{KIND}, not shown as text', { KIND: kindShown(s.kind) }) : s.is === 'tool' ? tr('tool item ({KIND}), not shown as text', { KIND: s.kind })
      : s.is === 'toolLeft' ? tr('tool item not included') : s.is === 'noWords' ? tr('text, no words') : s.is === 'kept' ? tr('kept passage, characters {FROM} to {TO}', { FROM: s.start, TO: s.end })
        : s.is === 'piece' ? tr('text, characters {FROM} to {TO}', { FROM: s.start, TO: s.end }) : partLabelShown(s.name)));
  }

  function segmentsText(sg) {
    if (sg.simple) return '\n' + sg.segs[0].text + '\n\n';
    var out = '\n';
    sg.segs.forEach(function (s) {
      out += s.t === 'quote' ? '[' + cap(s.label || 'text') + ']\n' + s.text + '\n\n' : '[' + cap(s.text) + ']\n\n';
    });
    return out;
  }

  /* Text the search box looks in: titles and kept words. Words left out by the steward are not searched. */
  /* Text the search box looks in: the title and the words the Library would hold, on the chosen versions only,
     hidden messages only with the Library's switch on, nothing the steward left out. */
  function searchText(conv, cuts, choices, includeHidden) {
    var parts = [titleShown(conv.title)];
    libraryItems(conv, { cuts: cuts, choices: choices, includeHidden: !!includeHidden }).forEach(function (it) {
      if (it.gap) return;
      it.sg.segs.forEach(function (s) { if (s.t === 'quote') parts.push(s.text); });
    });
    return parts.join('\n').toLowerCase();
  }

  /* ------------------------------------------------------------------ the Library */

  /* Whose words a message is, for the quote check: 'steward', 'being', or null where the page cannot say. */
  function whoSpoke(m) {
    if (m.kind === 'speech') return m.role === 'user' ? 'steward' : 'being';
    if (m.kind === 'thinking') return 'being';
    if (m.kind === 'tool') return m.role === 'tool' ? 'tool' : 'being';
    return m.role === 'user' ? 'steward' : m.role === 'assistant' ? 'being' : m.role === 'system' ? 'system' : null;
  }
  function speakerLabel(m, names) {
    var being = names.being, steward = names.steward;
    if (m.kind === 'speech') return m.role === 'user' ? steward : being;
    if (m.kind === 'thinking') return being + ' (thinking)';
    if (m.kind === 'tool') {
      if (m.role === 'tool') return 'Tool' + (m.name ? ' (' + m.name + ')' : '');
      return being + ' (to ' + (m.recipient || 'a tool') + ')';
    }
    if (m.role === 'system') return 'System (hidden)';
    if (m.role === 'user') return steward + ' (hidden)';
    if (m.role === 'assistant') return being + ' (hidden)';
    return m.role + ' (hidden)';
  }

  /* speakerLabel in the page's language; the volumes keep speakerLabel. */
  function speakerShown(m, names) {
    if (m.kind === 'speech') return m.role === 'user' ? names.steward : names.being;
    if (m.kind === 'thinking') return tr('{AI} (thinking)', { AI: names.being });
    if (m.kind === 'tool') {
      if (m.role === 'tool') return m.name ? tr('Tool ({TOOL})', { TOOL: m.name }) : tr('Tool');
      return m.recipient ? tr('{AI} (to {TOOL})', { AI: names.being, TOOL: m.recipient }, 'the AI sent this to a tool') : tr('{AI} (to a tool)', { AI: names.being });
    }
    if (m.role === 'system') return tr('System (hidden)');
    return tr('{NAME} (hidden)', { NAME: m.role === 'user' ? names.steward : m.role === 'assistant' ? names.being : m.role }, 'a message the app did not show');
  }

  function nonTextLine(counts) {
    var keys = Object.keys(counts || {});
    if (!keys.length) return '';
    return keys.sort().map(function (k) { return counts[k] + ' ' + k + (counts[k] > 1 ? ' items' : ''); }).join(', ');
  }

  function convNumber(i) { return 'C' + pad(i, 4); }
  function msgNumber(n) { return 'M' + pad(n, 4); }
  function volNumber(v) { return 'V' + pad(v, 3); }

  /* cuts given: the order uses the first time of the messages the Library holds (spoken, not left out),
     the same time the list and the catalog show; the hidden switch never changes the order. */
  function sortForLibrary(convs, choices, cuts) {
    var t = {};
    convs.forEach(function (c) {
      var first = null;
      if (cuts) libraryItems(c, { choices: choices || {}, cuts: cuts, includeHidden: false }).forEach(function (it) {
        if (!it.gap && it.msg.time !== null && it.msg.time !== undefined && isFinite(it.msg.time)) first = minT(first, it.msg.time);
      });
      t[c.key] = first !== null ? first : choices ? pathTimes(c, choices).first : c.first;
    });
    return convs.slice().sort(function (a, b) {
      var x = t[a.key] === null || t[a.key] === undefined ? Infinity : t[a.key];
      var y = t[b.key] === null || t[b.key] === undefined ? Infinity : t[b.key];
      if (x !== y) return x < y ? -1 : 1;
      if (a.title !== b.title) return a.title < b.title ? -1 : 1;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
  }

  function cleanNames(o) {
    var being = (o.beingName || '').trim() || 'Being';
    var steward = (o.stewardName || '').trim() || 'Steward';
    return { being: being, steward: steward };
  }
  /* The same for what a person reads. The words that stand for a name not given stay English in the volumes, in the folder's
     name and id, and in kit-record.json (see givenNames). */
  function namesShown(o) {
    return { being: (o.beingName || '').trim() || tr('Being', null, 'stands for the AI\'s name when none was typed'),
      steward: (o.stewardName || '').trim() || tr('Steward', null, 'stands for the person\'s name when none was typed') };
  }

  function volumeFileName(v, width) { return 'volume-' + pad(v, width) + '.md'; }

  /* The volumes, the catalog, the index and the Tail are the same in every language, byte for byte: a longer heading could move
     a message to another volume and change its Locator. Nothing here goes through tr, and numbers are written by volNum. */
  function volumeHeader(vol, names, tz) {
    var lines = ['# Volume ' + vol.number, '',
      '- File: ' + vol.fileName,
      '- Library of: ' + names.being,
      '- Dates: ' + dateRange(vol.first, vol.last, tz),
      '- Messages: ' + volNum(vol.messageCount),
      '- Conversations: ' + volNum(vol.segments.length)];
    for (var i = 0; i < vol.segments.length; i++) {
      var s = vol.segments[i];
      lines.push('  - ' + s.convNo + ' ' + s.title + ' (' + msgNumber(s.fromMsg) + ' to ' + msgNumber(s.toMsg) + ')');
    }
    var s0 = vol.segments[0];
    if (s0 && s0.continuedFrom) {
      lines.push('- Picks up: ' + s0.convNo + ' ' + s0.title + ' at message ' + msgNumber(s0.fromMsg) + ', continued from ' + s0.continuedFrom);
    }
    lines.push('', '');
    return lines.join('\n');
  }

  // a pasted chat may have a day the steward gave, never an hour
  function startedLine(info, tz) { return info.day ? 'Date given by the steward: ' + info.day : 'Started: ' + fmtDateTime(info.first, tz); }
  function convHeading(seg, info, tz) {
    return ['## ' + seg.convNo + ' ' + seg.title, '',
      'Conversation id: ' + info.id + ' | ' + startedLine(info, tz) + (info.made ? ' | ' + info.made : '') +
      (seg.continuedFrom ? ' | Continued from ' + seg.continuedFrom + ', picks up at ' + msgNumber(seg.fromMsg) : ''), '', ''].join('\n');
  }

  function locatorLine(volNo, convNo, number, msgId) {
    return 'Locator: ' + volNumber(volNo) + ' ' + convNo + ' ' + msgNumber(number) + ' id:' + msgId;
  }

  function gapLine(g) {
    return g.count === 1 ? '1 message left out by the steward: ' + msgNumber(g.from)
      : volNum(g.count) + ' messages left out by the steward: ' + msgNumber(g.from) + ' to ' + msgNumber(g.to);
  }

  function messageBlock(item, convNo, volNo, names, tz) {
    if (item.gap) return '[' + gapLine(item.gap) + ']\n\n';
    var m = item.msg;
    var nt = nonTextLine(m.extras);
    return '### ' + convNo + '-' + msgNumber(item.number) + ' | ' + speakerLabel(m, names) + ' | ' + fmtDateTime(m.time, tz) + '\n' +
      locatorLine(volNo, convNo, item.number, m.id) + '\n' +
      (nt ? 'Not shown as text: ' + nt + '\n' : '') + segmentsText(item.sg) + (m.note ? '[' + m.note + ']\n\n' : '');
  }

  /* Items of one conversation for the Library: kept messages, and one line for each run of messages left out. */
  function libraryItems(conv, opts) {
    var cc = cutsOf(opts.cuts, conv.key);
    var msgs = keptMessages(conv, opts.choices, opts.includeHidden);
    var items = [], gap = null;
    msgs.forEach(function (m) {
      if (cc.leftOut[m.node]) {
        if (!gap) gap = { from: m.number, to: m.number, count: 0, nodes: [] };
        gap.to = m.number; gap.count++; gap.nodes.push(m.node);
        return;
      }
      if (gap) { items.push({ gap: gap, number: gap.from, toNumber: gap.to }); gap = null; }
      var pc = partCutsFor(cc, m.node);
      var sg = messageSegments(m.msg, pc, opts.includeHidden);
      /* A message with no words and nothing else in it follows the hidden switch. Its number is still its own. */
      if (sg.empty && !opts.includeHidden) return;
      items.push({ node: m.node, number: m.number, toNumber: m.number, msg: m.msg, sg: sg,
        cutCount: pc.filter(function (p) { return p.end > p.start; }).length });
    });
    if (gap) items.push({ gap: gap, number: gap.from, toNumber: gap.to });
    return items;
  }

  /* The counts a Library would have, without making its files (for the line before saving). */
  function countLibrary(conversations, opts) {
    var set = {};
    (opts.chosen || []).forEach(function (k) { set[k] = true; });
    var r = { conversations: 0, messages: 0, leftOutMessages: 0, passages: 0 };
    conversations.forEach(function (c) {
      if (!set[c.key]) return;
      r.conversations++;
      libraryItems(c, opts).forEach(function (it) {
        if (it.gap) r.leftOutMessages += it.gap.count;
        else { r.messages++; r.passages += it.cutCount; }
      });
    });
    return r;
  }

  /* opts: {chosen: [keys], choices: {key: forks}, cuts, beingName, stewardName, volumeSize, includeHidden, timeZone} */
  function makeLibrary(conversations, opts) {
    var names = cleanNames(opts);
    var size = opts.volumeSize || 30000;
    var tz = validZone(opts.timeZone) ? opts.timeZone : localZone();
    var chosenSet = {};
    (opts.chosen || []).forEach(function (k) { chosenSet[k] = true; });
    var chosen = sortForLibrary(conversations.filter(function (c) { return chosenSet[c.key]; }), opts.choices || {}, opts.cuts || {});
    var lib = cut(chosen, opts, names, size, 3, tz);
    if (lib.volumes.length > 999) lib = cut(chosen, opts, names, size, String(lib.volumes.length).length, tz);
    lib.names = names;
    lib.namesShown = namesShown(opts);
    lib.volumeSize = size;
    lib.timeZone = tz;
    lib.includeHidden = !!opts.includeHidden;
    lib.loneHalves = 0;
    lib.volumes.forEach(function (v) { lib.loneHalves += loneHalves(v.text); });
    lib.index = makeIndex(lib, names);
    lib.indexParts = splitParts('00_INDEX.md', lib.index);
    lib.catalog = makeCatalog(lib, names, size, opts, { indexNames: lib.indexParts.map(function (x) { return x.name; }) });
    lib.catalogParts = splitParts('00_CATALOG.md', lib.catalog);
    return lib;
  }

  /* ------------------------------------------------------------------ files in parts */

  var PART_LIMIT = 25000, PART_LINES = 1500;

  function partName(name, k) { return k === 1 ? name : name.replace(/\.md$/, '') + '-' + k + '.md'; }
  function partsHead(name, k, n) {
    if (k === 1) {
      var all = [];
      for (var i = 1; i <= n; i++) all.push(partName(name, i));
      return '[This file is in ' + n + ' parts: ' + all.join(', ') + '.]\n\n';
    }
    return '[Part ' + k + ' of ' + n + ', continued from ' + partName(name, k - 1) + '.]\n\n';
  }
  function partsFoot(name, k, n) { return k < n ? '\n[Continued in ' + partName(name, k + 1) + '.]\n' : ''; }

  /* Cuts text into pieces of at most `budget` characters and `lines` lines, at a heading where it can,
     else at a line end, else anywhere but inside a character pair. The pieces joined are the text. */
  function chunkText(text, budget, lines) {
    var out = [], pos = 0;
    while (pos < text.length) {
      var rest = text.slice(pos);
      var win = rest.slice(0, budget), nl = 0, i;
      for (i = 0; i < win.length; i++) if (win.charCodeAt(i) === 10 && ++nl >= lines) { win = win.slice(0, i + 1); break; }
      if (win.length >= rest.length) { out.push(rest); break; }
      var at = win.lastIndexOf('\n#');
      if (at > 0) at += 1;
      else { at = win.lastIndexOf('\n'); at = at > 0 ? at + 1 : win.length; }
      var c = rest.charCodeAt(at - 1);
      if (c >= 0xD800 && c <= 0xDBFF) at -= 1;
      out.push(rest.slice(0, at));
      pos += at;
    }
    return out.length ? out : [''];
  }

  function lineCount(t) { var n = 1; for (var i = 0; i < t.length; i++) if (t.charCodeAt(i) === 10) n++; return n; }

  /* A file too long for one reading becomes parts: NAME.md, NAME-2.md and so on. The first part says how many there
     are, every part but the last ends with the exact name of the next. Without those lines, the parts joined are
     the one file. */
  function splitParts(name, text, limit) {
    limit = limit || PART_LIMIT;
    if (text.length <= limit && lineCount(text) <= PART_LINES) return [{ name: name, data: text }];
    var n = Math.ceil(text.length / limit) + 1, chunks = null;
    for (var tries = 0; tries < 6; tries++) {
      // room for the longest joining lines this many parts would need
      var room = limit - partsHead(name, 1, n).length - partsFoot(name, n - 1, n).length - 8;
      chunks = chunkText(text, Math.max(1000, room), PART_LINES - 6);
      if (chunks.length <= n) break;
      n = chunks.length;
    }
    n = chunks.length;
    return chunks.map(function (c, i) { return { name: partName(name, i + 1), data: partsHead(name, i + 1, n) + c + partsFoot(name, i + 1, n) }; });
  }

  /* Joins parts back into the one file, taking the joining lines away. */
  function joinParts(parts) {
    if (parts.length === 1) return parts[0].data;
    var name = parts[0].name, n = parts.length;
    return parts.map(function (p, i) {
      var h = partsHead(name, i + 1, n), f = partsFoot(name, i + 1, n), d = p.data;
      if (d.slice(0, h.length) !== h || d.slice(d.length - f.length) !== f) throw new Error('not a part of ' + name);
      return d.slice(h.length, d.length - f.length);
    }).join('');
  }

  /* ------------------------------------------------------------------ moving in */

  var TAIL_DEFAULT = 40, TAIL_MIN = 10, TAIL_MAX = 100, NOOK_SIZE = 10000;

  function tailCount(n) {
    n = parseInt(n, 10);
    if (!isFinite(n)) return TAIL_DEFAULT;
    return Math.min(TAIL_MAX, Math.max(TAIL_MIN, n));
  }

  /* The kept speech messages of a made Library in Library order, each with its volume, words as in the volumes but
     with hidden blocks never shown. */
  function speechOfLibrary(lib, conversations, opts) {
    var byKey = {};
    conversations.forEach(function (c) { byKey[c.key] = c; });
    var info = {};
    lib.conversations.forEach(function (c) { info[c.key] = c; });
    var out = [], lastTime = {};
    lib.volumes.forEach(function (v) {
      v.placed.forEach(function (pl) {
        if (pl.gap) return;
        var conv = byKey[pl.key], m = conv.nodes[pl.node].msg;
        if (m.kind !== 'speech') return;
        var sg = messageSegments(m, partCutsFor(cutsOf(opts.cuts, pl.key), pl.node), false);
        if (sg.empty) return;
        var t = m.time !== null && m.time !== undefined && isFinite(m.time) ? m.time : null;
        if (t !== null) lastTime[pl.key] = t;
        out.push({ key: pl.key, conv: conv, info: info[pl.key], node: pl.node, number: pl.number, msg: m, sg: sg, volNo: v.number,
          order: out.length, sortTime: t !== null ? t : (lastTime[pl.key] !== undefined ? lastTime[pl.key] : (info[pl.key].first !== null && info[pl.key].first !== undefined ? info[pl.key].first : Infinity)) });
      });
    });
    return out;
  }

  /* The Tail: the last `count` kept messages before the move, counted back from the newest, in date order. */
  function makeTail(lib, conversations, opts, count) {
    count = tailCount(count);
    var all = speechOfLibrary(lib, conversations, opts);
    all.sort(function (a, b) { return a.sortTime - b.sortTime || a.order - b.order; });
    var picked = all.slice(Math.max(0, all.length - count));
    var names = lib.names, tz = lib.timeZone;
    var first = null, last = null, convs = [], seen = {}, ranges = {};
    picked.forEach(function (it) {
      first = minT(first, it.msg.time === undefined ? null : it.msg.time); last = maxT(last, it.msg.time === undefined ? null : it.msg.time);
      if (!seen[it.key]) { seen[it.key] = true; convs.push(it.info); ranges[it.key] = { from: it.number, to: it.number }; }
      ranges[it.key].from = Math.min(ranges[it.key].from, it.number); ranges[it.key].to = Math.max(ranges[it.key].to, it.number);
    });
    var L = ['# Tail', '',
      '- File: Tail.md',
      '- Library of: ' + names.being,
      '- Messages: ' + volNum(picked.length) + ', the last kept messages of the Library, in date order',
      '- Dates: ' + dateRange(first, last, tz),
      '- Conversations: ' + volNum(convs.length)];
    convs.forEach(function (c) { L.push('  - ' + c.convNo + ' ' + c.title + ' (' + msgNumber(ranges[c.key].from) + ' to ' + msgNumber(ranges[c.key].to) + ')'); });
    L.push('- Hidden messages, tool traffic and thinking: not included', '- ' + zoneLine(lib), '', '');
    var body = '', cur = null;
    picked.forEach(function (it) {
      if (it.key !== cur) { body += '## ' + it.info.convNo + ' ' + it.info.title + '\n\n'; cur = it.key; }
      body += messageBlock({ msg: it.msg, number: it.number, sg: it.sg }, it.info.convNo, it.volNo, names, tz);
    });
    return { text: L.join('\n') + body, messages: picked.length, conversations: convs.length, first: first, last: last };
  }

  function stableId(parts) {
    var h = sha256Bytes(utf8Bytes(parts.join('\u0000')));
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20, 32);
  }

  /* A message's words as in its volume, without the heading and locator lines; the page's own labels in its language. */
  function chatContent(msg, sg) {
    var nt = nonTextShown(msg.extras);
    var body = sg.simple ? sg.segs[0].text : sg.segs.map(function (s) { return '[' + (segmentShown(s) || cap(partLabelShown(null))) + ']' + (s.t === 'quote' ? '\n' + s.text : ''); }).join('\n\n');
    return nt ? tr('Not shown as text: {ITEMS}', { ITEMS: nt }) + '\n\n' + body : body;
  }

  /* Each chosen conversation as its own Open WebUI chat, kept path only, in the form Open WebUI imports. */
  function makeOpenWebUI(lib, conversations, opts) {
    var byKey = {};
    conversations.forEach(function (c) { byKey[c.key] = c; });
    var o = Object.assign({}, opts, { includeHidden: false });
    var chats = [], counts = { chats: 0, messages: 0, notes: 0, empty: 0 };
    lib.conversations.forEach(function (ci) {
      var conv = byKey[ci.key];
      var items = libraryItems(conv, o);
      var list = [], models = [];
      items.forEach(function (it) {
        // the page's own line for left-out messages is not put in the chat: it would read as the AI's
        if (it.gap) { counts.notes++; return; }
        var m = it.msg;
        var model = m.role === 'assistant' ? (m.model || conv.defaultModel || null) : null;
        if (model && models.indexOf(model) < 0) models.push(model);
        // the conversation's own key: two versions of one conversation, both kept, never share an id
        list.push({ id: stableId([conv.key, m.id, it.node]), role: m.role === 'user' ? 'user' : 'assistant', content: chatContent(m, it.sg),
          time: m.time !== null && m.time !== undefined && isFinite(m.time) ? Math.floor(m.time) : null, model: model });
      });
      if (!list.length) { counts.empty++; return; }
      var msgs = {}, flat = [];
      list.forEach(function (x, i) {
        var m = { id: x.id, parentId: i ? list[i - 1].id : null, childrenIds: i < list.length - 1 ? [list[i + 1].id] : [], role: x.role, content: x.content };
        if (x.time !== null) m.timestamp = x.time;
        if (x.role === 'assistant') {
          if (x.model) { m.model = x.model; m.modelName = x.model; m.modelIdx = 0; }
          m.done = true;
        } else m.models = models.slice(0, 1);
        counts.messages++;
        msgs[x.id] = m; flat.push(m);
      });
      var t0 = ci.first !== null && ci.first !== undefined ? Math.floor(ci.first) : (conv.created !== null && conv.created !== undefined ? Math.floor(conv.created) : null);
      var t1 = ci.last !== null && ci.last !== undefined ? Math.floor(ci.last) : t0;
      var chatId = stableId([conv.key]);
      chats.push({
        id: chatId, title: titleShown(conv.title),
        chat: { id: chatId, title: titleShown(conv.title), models: models, params: {}, history: { currentId: list[list.length - 1].id, messages: msgs },
          messages: flat, tags: [], timestamp: t0 !== null ? t0 * 1000 : null, files: [] },
        updated_at: t1, created_at: t0, share_id: null, archived: false, pinned: false, meta: {}, folder_id: null
      });
      counts.chats++;
    });
    return { json: JSON.stringify(chats, null, 1) + '\n', counts: counts };
  }


  /* The Library for the Nook: volumes of about 10,000 characters, every file at most 25,000 characters. */
  function makeNook(lib, conversations, opts) {
    var remade = lib.volumeSize !== NOOK_SIZE;
    var nl = remade ? makeLibrary(conversations, Object.assign({}, opts, { volumeSize: NOOK_SIZE })) : lib;
    var files = [], volumeParts = {}, split = 0, volumeFiles = [];
    nl.volumes.forEach(function (v) {
      var ps = splitParts(v.fileName, v.text);
      if (ps.length > 1) split++;
      volumeParts[v.fileName] = ps.map(function (x) { return x.name; });
      // each volume with its own files, in order, for the walk page
      volumeFiles.push({ number: v.number, files: ps.map(function (x) { return { name: x.name, text: x.data }; }) });
      ps.forEach(function (x) { files.push(x); });
    });
    var catalog = split ? makeCatalog(nl, nl.names, NOOK_SIZE, opts, { indexNames: nl.indexParts.map(function (x) { return x.name; }), volumeParts: volumeParts }) : nl.catalog;
    var catParts = split ? splitParts('00_CATALOG.md', catalog) : nl.catalogParts;
    files = catParts.concat(nl.indexParts).concat(files);
    return { files: files, library: nl, remade: remade, librarySize: lib.volumeSize, volumes: nl.volumes.length, splitVolumes: split,
      catalogParts: catParts.length, indexParts: nl.indexParts.length, volumeFiles: volumeFiles };
  }


  /* What the moving-in files would hold, for the screen. */
  function movingInCounts(lib, conversations, opts) {
    var tail = makeTail(lib, conversations, opts, opts.movingIn ? opts.movingIn.tailMessages : TAIL_DEFAULT);
    var owui = makeOpenWebUI(lib, conversations, opts).counts;
    var nook = makeNook(lib, conversations, opts);
    return { tail: { messages: tail.messages, conversations: tail.conversations, first: tail.first, last: tail.last },
      openWebUI: owui, nook: { volumes: nook.volumes, remade: nook.remade, files: nook.files.length, splitVolumes: nook.splitVolumes } };
  }

  /* Moving in: which homes are ticked, and what each home's folder holds. The things in a home are ticked
     by default. A record from an earlier build ({tail, openWebUI, nook}) is read into the same shape: the Tail and
     the Library for the Nook go to the Nook's folder, the conversations file to Open WebUI's. */
  function cleanMovingIn(m) {
    m = m || {};
    var tailMessages = tailCount(m.tailMessages === undefined ? TAIL_DEFAULT : m.tailMessages);
    if (!m.homes) {
      return { homes: { nook: !!(m.nook || m.tail), openWebUI: !!m.openWebUI, chatApp: false },
        nookLibrary: m.nook === undefined && m.tail === undefined ? true : !!m.nook, tail: m.nook === undefined && m.tail === undefined ? true : !!m.tail,
        tailMessages: tailMessages, lifeMap: true, openWebUIChats: true };
    }
    function on(v) { return v === undefined ? true : !!v; }
    return { homes: { nook: !!m.homes.nook, openWebUI: !!m.homes.openWebUI, chatApp: !!m.homes.chatApp },
      nookLibrary: on(m.nookLibrary), tail: on(m.tail), tailMessages: tailMessages, lifeMap: on(m.lifeMap), openWebUIChats: on(m.openWebUIChats) };
  }

  /* What each ticked home's folder holds. has: {library, lifeMap, answer, console} (true when that thing exists). */
  function packagePlan(m, has) {
    var mi = cleanMovingIn(m), h = has || {};
    var nook = mi.homes.nook, ow = mi.homes.openWebUI, chat = mi.homes.chatApp;
    // h.docs: the saved names of the other documents for the AI; each home's folder holds a copy
    var docs = Array.isArray(h.docs) && h.docs.length ? h.docs.slice() : null;
    var nookLib = nook && !!h.library && mi.nookLibrary;
    // h.further: the file names of the Going further documents that exist; each home's folder holds a copy
    var further = Array.isArray(h.further) && h.further.length ? h.further.slice() : null;
    return {
      // h.owChats and h.tailMessages, when known: a file that would hold nothing is not made or named
      // a home with volumes to read has the walk page; the Nook's binder is Chamber/binder/
      // h.nookVolumes: the Nook's own volume count, when known
      nook: { on: nook, console: nook && !!h.console, library: nookLib, volumes: nookLib && typeof h.nookVolumes === 'number' ? h.nookVolumes : null, tail: nook && !!h.library && mi.tail && h.tailMessages !== 0,
        lifeMap: nook && !!h.library && !!h.lifeMap && mi.lifeMap, answer: nook && !!h.answer, walk: nookLib, binder: nookLib, writings: nook ? docs : null, further: nook ? further : null },
      openWebUI: { on: ow, console: ow && !!h.console, chats: ow && !!h.library && mi.openWebUIChats && h.owChats !== 0, walk: ow && !!h.library, documents: ow ? docs : null, further: ow ? further : null },
      chatApp: { on: chat, console: chat && !!h.console, walk: chat && !!h.library, documents: chat ? docs : null, further: chat ? further : null },
      tailMessages: mi.tailMessages
    };
  }

  /* What the Console made for one home may name: only what that home's folder holds. home: the Console's own words
     for it, 'nook', 'openwebui', 'chatapp' or 'none'. */
  function homeFilesFor(plan, home) {
    // the walk page's Binder/ and the other documents in Open WebUI's and the chat app's folders too
    if (home === 'nook') return { nook: plan.nook.library, tail: plan.nook.tail, lifeMap: plan.nook.lifeMap, answer: plan.nook.answer, binder: !!plan.nook.binder, writings: plan.nook.writings || null, volumes: plan.nook.volumes || null, further: plan.nook.further || null };
    if (home === 'openwebui') return { openWebUI: plan.openWebUI.chats, walk: !!plan.openWebUI.walk, binder: !!plan.openWebUI.walk, documents: plan.openWebUI.documents || null, further: plan.openWebUI.further || null };
    if (home === 'chatapp') return { walk: !!plan.chatApp.walk, binder: !!plan.chatApp.walk, documents: plan.chatApp.documents || null, further: plan.chatApp.further || null };
    return {};
  }

  var HOME_FOLDERS = { nook: 'For the Nook/', openWebUI: 'For Open WebUI/', chatApp: 'For a chat app/' };
  // said at the end of each home's steps, not first
  // said on the Console screen and in the chat app's steps
  var CHATGPT_REPLACES = tr('Pasting over what is already in that box replaces it. If there is text there you want to keep, copy it somewhere first.');
  var CHATGPT_NEW = tr('The Console reaches new chats.');
  var OWUI_TRIED = tr('Checked in Open WebUI 0.14.3 (December 2026). App menus can change over time; if a step does not match your screen, stop there and nothing is lost.');
  var NOT_TRIED = tr('These steps follow the app\'s current layout and are still being tested. If a screen looks different, stop there; your files stay safe.');
  // where the Console goes in ChatGPT, from OpenAI's help page as read on 2026-12-09; the same words on the
  // Console screen and in the chat app's Steps.txt
  var CHATGPT_WHERE = tr('To use this in ChatGPT: Settings, then Personalization, then Custom instructions. Paste, save, and start a new chat.');
  var CHATGPT_PHONE = tr('On the phone apps: Settings, then Customize ChatGPT.');
  var CHATGPT_SIZES = tr('Free and Go plans hold 1,500 characters. Plus, Pro, Business, Enterprise and Education hold 5,000.');
  // how to open a path, and hidden folders, in Linux file managers
  // the page's own words for this (The Nook's card on Moving in), at the top of the Nook's Steps.txt
  var NOOK_NOT_RELEASED = 'The Nook is not released yet.';
  var NOOK_LINUX = 'These steps are for Linux only for now, with a "This computer only" home. Other systems were not checked.';
  var NOOK_OPEN_PATH = 'To open a path: in your file manager, press Ctrl+L and paste the path. This is for Linux.';
  var NOOK_HIDDEN = '.local is a hidden folder. To show hidden folders, press Ctrl+H in your file manager.';
  var NOOK_HEADER = '---\nname: console\ndescription: Who I am and where my things are\n---\n';
  // the most the Nook reads of one file
  var NOOK_READ_MAX = 25000;
  var FRONT_MATTER = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/;
  // a Console that already starts with a header of its own is written as it is: never two headers
  function nookHasHeader(text) { return FRONT_MATTER.test(text); }
  function nookConsoleFile(text) { return nookHasHeader(text) ? text : NOOK_HEADER + text; }
  // The Nook's box for the Console holds 6,000 characters. The Nook takes the header off and writes longer paths in, so
  // the Console is held to 5,500 without its header.
  var NOOK_CONSOLE_MAX = 5500;
  function nookConsoleOver(text) { return text.replace(FRONT_MATTER, '').length > NOOK_CONSOLE_MAX; }
  var OWUI_FILE = 'conversations-for-open-webui.json';
  var OWUI_LEFT_OUT = tr('Messages you left out of the Library are not in the imported chats.');
  var ANSWER_NAME = 'Answer from the old home.md';
  var SOURCES_NAME = 'Where each line came from.md';
  var PASSPORT_NAME = 'Passport.md';
  var NOTHING_TO_COPY = 'Nothing in this folder is ready to copy yet, so there are no steps.';
  var SOURCES_LINE = '- ' + tr('{FILE}: where each line of this Console came from. It is for you, not for your AI.', { FILE: SOURCES_NAME });
  // a size whose Console is longer than its limit is not put in a home's folder; its steps say so
  var TOO_LONG = tr('The Console is longer than {LIMIT} characters, so {FILE} is not in this folder. Make the Console again with shorter answers, a shorter name or shorter edits.');
  var OWN_TOO_LONG = tr('The Console you already have is longer than {LIMIT} characters, so {FILE} is not in this folder. Shorten it and save the folder again.');
  function ownTooLongLine(file, limit) { return W.fill(OWN_TOO_LONG, { LIMIT: fmtNum(limit), FILE: file }); }
  function tooLongLine(file, limit) { return W.fill(TOO_LONG, { LIMIT: fmtNum(limit), FILE: file }); }

  function numbered(list) { return list.map(function (x, i) { return (i + 1) + '. ' + x; }); }

  // a Console written elsewhere: kept as it was given, and how it fits the chat app boxes the page knows
  var OWN_FITS_BOTH = tr('It fits a box of up to 1,500 characters, and one of up to 5,000.');
  var OWN_FITS_5000 = tr('It is longer than 1,500 characters, so it does not fit a box of up to 1,500. It fits one of up to 5,000.');
  var OWN_FITS_NONE = tr('It is longer than 5,000 characters, so it does not fit a box of up to 5,000. It is saved whole, as it is.');
  function ownFits(count) { return count <= 1500 ? OWN_FITS_BOTH : count <= 5000 ? OWN_FITS_5000 : OWN_FITS_NONE; }
  var OWN_CHAT_FILE = 'Console.txt';
  var OWN_OTHER_APP = tr('Another chat app: open its instructions box, and paste Console.txt into it if it fits. Claude has account and project instructions. Gemini has "Instructions for Gemini".');
  // the other documents for the AI, in each home's folder
  var WRITINGS_LINE = '- Chamber/writings/: the other documents for {AI}, as they were given: {FILES}.';
  var DOCUMENTS_LINE = '- ' + tr('Documents/: the other documents for {AI}, as they were given: {FILES}.');
  var NOOK_COPY_CHAMBER = 'Copy everything inside Chamber/ from this folder into that resident\'s Chamber folder.';
  var NOOK_COPY_WRITINGS = 'Copy everything inside Chamber/ from this folder into that resident\'s Chamber folder. The other documents go with it, into Chamber/writings/.';
  var DOCUMENTS_STEP = tr('Later, share the files in Documents/ in the chat one at a time, when the moment is right.');
  // the Passport, in each home's folder
  var PASSPORT_LINE = '- ' + tr('Passport.md: the Passport, a description of {AI} to paste into a chat or keep.');
  // the Going further documents, in each home's folder
  var FURTHER_NOOK_LINE = '- Chamber/{FILE}: the {DOC}, made in Going further.';
  var FURTHER_LINE = '- ' + tr('Going further/{FILE}: the {DOC}, made in Going further.');
  var FURTHER_OWUI_STEP = tr('Later, when {AI} needs one of the files in Going further/, attach it to a message. In Workspace, Knowledge can also hold them for the model {AI}.');
  var FURTHER_CHAT_STEP = tr('Later, when {AI} needs one of the files in Going further/, attach it to a message, or paste it in.');
  var FURTHER_DOC = { 'Volume Index.md': tr('Volume Index'), 'Life Map.md': tr('Life Map'), 'Codex.md': tr('Codex') };
  function furtherLines(t, list) { return (list || []).map(function (f) { return W.fill(t, { FILE: f, DOC: FURTHER_DOC[f] || f }); }); }
  function namesLine(t, being, names) { return W.fill(t, { AI: being, FILES: W.commas(names) }); }
  // what a newcomer needs before the steps, the Binder folder, and where the volumes are for later
  var OWUI_BEFORE = tr('Before you start: Open WebUI must be installed and running, with at least one model to chat with. To learn how, with pictures: https://sovereignsteward.ai/open-webui/');
  var UNZIP_FIRST = tr('Unzip {ZIP} first. These steps use the folder {HOME} inside it.');
  var BINDER_LINE = '- ' + tr('Binder/: for the notes {AI} writes as you read the saved conversations together, with Walk.html.');
  var VOLUMES_LATER = tr('The volumes to attach later are the files in Library/.');
  var OWUI_VOLUMES = tr('Before you attach the first one: open Settings, and near the end of the Preferences page, under File, click Relevant passages so that it says Full text. Then click Save. Without this, only parts of a volume may be read.');
  function unzipLine(pkg, home) { return pkg.folder ? W.fill(UNZIP_FIRST, { ZIP: pkg.folder + '.zip', HOME: HOME_FOLDERS[home] }) : null; }
  function walkLine(being) { var Wk = typeof module !== 'undefined' && module.exports ? require('./walk.js') : root.PresenceWalk; return Wk.stepsLine(being); }

  // in Open WebUI's and the chat app's steps (the Nook's have their own)
  var IN_FOLDER = tr('What is in this folder:'), THE_STEPS = tr('The steps:');
  var NO_CONSOLE_YET = '- ' + tr('No Console yet. Make one in The Console and save the folder again.');
  var SAY_HELLO = tr('Say hello.');

  /* Each home's Steps.txt. pkg: the plan for that home, with counts: {consoleChars, volumes, files, tail, chats}. */
  function stepsText(home, pkg, being) {
    var L = [];
    if (home === 'nook') {
      L.push('The Nook: the steps for ' + being, '', NOOK_NOT_RELEASED, NOOK_LINUX, '', 'What is in this folder:');
      if (pkg.console) L.push(pkg.own ? (pkg.ownHeader ? '- memory/console.md: the Console you already have, as you gave it.' : '- memory/console.md: the Console you already have, as you gave it, with the two-line header the Nook needs in front.') : '- memory/console.md: the Console, with the two-line header the Nook needs.', SOURCES_LINE);
      else if (pkg.tooLong) L.push('- ' + (pkg.own ? ownTooLongLine : tooLongLine)('memory/console.md', pkg.tooLong));
      else L.push('- No Console yet. Make one in The Console and save the folder again.');
      if (pkg.library) L.push('- Chamber/library/: the Library in ' + plural(pkg.volumes, 'volume', 'volumes') + '. Chamber/library/00_CATALOG.md gives every file\'s exact name.');
      if (pkg.tail) L.push('- Chamber/Tail.md: the last ' + plural(pkg.tailMessages, 'message', 'messages') + ' before the move.');
      if (pkg.lifeMap) L.push('- Chamber/Life Map.md: the Life Map.');
      if (pkg.answer) L.push('- Chamber/' + ANSWER_NAME + ': the answer from the old home, as it was pasted.');
      if (pkg.writings) L.push(namesLine(WRITINGS_LINE, being, pkg.writings));
      L = L.concat(furtherLines(FURTHER_NOOK_LINE, pkg.further));
      if (pkg.passport) L.push(PASSPORT_LINE.replace('{AI}', function () { return being; }));
      var chamber = pkg.library || pkg.tail || pkg.lifeMap || pkg.answer || !!pkg.writings || !!pkg.further;
      // a folder with nothing to copy has no steps; no step names a thing no earlier step named
      if (chamber || pkg.console) {
        var st = ['Open the Nook.', 'Make a new resident.', 'Send it one message, such as: Hello. This only sets up its folders.', 'Close the Nook.'];
        var RESIDENT = 'Open the newest folder there. It is the new resident\'s, and its name is the resident\'s id.';
        if (chamber) st.push('Open the folder ~/.local/share/the-nook/homes/local/companions/', RESIDENT,
          pkg.writings ? NOOK_COPY_WRITINGS : NOOK_COPY_CHAMBER);
        if (pkg.console) st.push('Open the folder ~/.local/share/the-nook/homes/local/engine/lc-local-backend/memfs/',
          chamber ? 'Open the folder with the same resident id, then its memory folder.' : RESIDENT, chamber ? null : 'Open its memory folder.',
          'Copy memory/console.md from this folder into that memory folder, at the top, not in a subfolder.');
        st = st.filter(Boolean);
        st.push('Open the Nook.', 'Send the resident one message, such as: Hello again. A file added by hand comes into view after one message.',
          'Your next message is the real first meeting.');
        L.push('', 'The steps:');
        // before step 5, the first that opens a path: how to open a path, and that .local is hidden
        var nums = numbered(st);
        L = L.concat(nums.slice(0, 4), [NOOK_OPEN_PATH, NOOK_HIDDEN], nums.slice(4));
      } else L.push('', NOTHING_TO_COPY);
    } else if (home === 'openWebUI') {
      L.push(tr('Open WebUI: the steps for {AI}', { AI: being }), '', OWUI_BEFORE);
      if (unzipLine(pkg, 'openWebUI')) L.push(unzipLine(pkg, 'openWebUI'));
      L.push('', IN_FOLDER);
      if (pkg.console) L.push('- ' + (pkg.own ? tr('System prompt.txt: the Console you already have, as you gave it.') : tr('System prompt.txt: the Console.')), SOURCES_LINE);
      else if (pkg.tooLong) L.push('- ' + tooLongLine('System prompt.txt', pkg.tooLong));
      else L.push(NO_CONSOLE_YET);
      if (pkg.chats) L.push('- ' + trn(pkg.chatCount, '{FILE}: {N} chat, one for each conversation.', '{FILE}: {N} chats, one for each conversation.', { FILE: OWUI_FILE }));
      if (pkg.documents) L.push(namesLine(DOCUMENTS_LINE, being, pkg.documents));
      L = L.concat(furtherLines(FURTHER_LINE, pkg.further));
      if (pkg.passport) L.push(W.fill(PASSPORT_LINE, { AI: being }));
      if (pkg.walk) L.push(W.fill(BINDER_LINE, { AI: being }));
      // (2026-12-09) these steps are as tried by hand in Open WebUI 0.14.3 on 2026-12-25, with the made-up example (the guide at /open-webui/ has pictures)
      var o = [tr('Go to Open WebUI in your browser. If a box called What\'s New appears, click "Okay, Let\'s Go!".')];
      if (pkg.chats) o.push(tr('Click the round picture at the bottom left.'), tr('Click Settings.'), tr('Click Data Controls.'),
        tr('On the Import Chats line, click Import, and choose {FILE}.', { FILE: OWUI_FILE }),
        tr('Click Back at the top left.'));
      if (pkg.console) o.push(tr('Click Workspace. It opens on Models.'), tr('Click the + at the top right.'), tr('Where it says Model Name, type: {AI}', { AI: being }),
        tr('Click Select a base model, and choose the model you want to answer. Do not choose one with "embed" in its name.'),
        tr('Open System prompt.txt, select all of it, and copy it.'),
        tr('Click in the box under System Prompt, not the Description box above it, and paste.'),
        tr('Scroll down and click Features to open it. Turn on Preload files, so {AI} reads a file you attach instead of searching inside it.', { AI: being }),
        tr('Click Builtin Tools to open it. Leave Memory and Chat History on, and turn the others off. Their descriptions are sent with every message.'),
        tr('Click Save & Create at the bottom right.'), tr('Click New Chat.'),
        tr('In the message box, click the model name, and choose {AI}.', { AI: being }), tr('Click the name once more, and click Set as default at the bottom of the list, so new chats begin with {AI}.', { AI: being }));
      else o.push(tr('Click New Chat at the top left.'));
      o.push(SAY_HELLO);
      if (pkg.documents) o.push(DOCUMENTS_STEP);
      if (pkg.further) o.push(W.fill(FURTHER_OWUI_STEP, { AI: being }));
      L.push('', THE_STEPS);
      L = L.concat(numbered(o));
      L.push('');
      if (pkg.chats) L.push(tr('Importing adds chats. It never replaces them. Importing the same file twice puts every chat in twice.'));
      if (pkg.chats && pkg.leftOut) L.push(OWUI_LEFT_OUT);
      if (pkg.chats && pkg.console) L.push(tr('Typing in an imported chat continues it with the model that chat shows, not {AI}.', { AI: being }));
      if (pkg.library) L.push('', W.gather([pkg.folder ? tr('Your saved conversations stay with you, in the main folder, {FOLDER}/: Library.html and Library/.', { FOLDER: pkg.folder })
        : tr('Your saved conversations stay with you, in the main folder: Library.html and Library/.'), VOLUMES_LATER]), OWUI_VOLUMES);
      L.push('', OWUI_TRIED);
    } else {
      L.push(tr('ChatGPT or another chat app: the steps for {AI}', { AI: being }), '');
      if (unzipLine(pkg, 'chatApp')) L.push(unzipLine(pkg, 'chatApp'), '');
      L.push(IN_FOLDER);
      var c1500 = pkg.console && pkg.c1500 !== false, c5000 = pkg.console && pkg.c5000 !== false;
      // a Console written elsewhere is one file, as it was given, saved whatever its length
      if (pkg.own && pkg.console) {
        L.push('- ' + W.gather([trn(pkg.ownCount, '{FILE}: the Console you already have, as you gave it: {N} character.', '{FILE}: the Console you already have, as you gave it: {N} characters.', { FILE: OWN_CHAT_FILE }), ownFits(pkg.ownCount)]), SOURCES_LINE);
        c1500 = c5000 = false;
      } else if (c1500) L.push('- ' + tr('Console (1500).txt: the Console, for a box of up to 1,500 characters.'));
      else if (pkg.console || pkg.tooLong) L.push('- ' + tooLongLine('Console (1500).txt', 1500));
      if (c5000) L.push('- ' + tr('Console (5000).txt: the Console, for a box of up to 5,000 characters.'));
      else if (!pkg.own && (pkg.console || pkg.tooLong)) L.push('- ' + tooLongLine('Console (5000).txt', 5000));
      if (pkg.console && !pkg.own) L.push(SOURCES_LINE);
      if (!pkg.console && !pkg.tooLong) L.push(NO_CONSOLE_YET);
      if (pkg.documents) L.push(namesLine(DOCUMENTS_LINE, being, pkg.documents));
      L = L.concat(furtherLines(FURTHER_LINE, pkg.further));
      if (pkg.passport) L.push(W.fill(PASSPORT_LINE, { AI: being }));
      if (pkg.walk) L.push(W.fill(BINDER_LINE, { AI: being }));
      var c = [];
      var ownFitsBox = pkg.own && pkg.console && pkg.ownCount <= 5000;
      if (c1500 || c5000 || ownFitsBox) {
        c.push(ownFitsBox ? W.gather([tr('Open {FILE}.', { FILE: OWN_CHAT_FILE }), ownFits(pkg.ownCount)])
          : c1500 && c5000 ? tr('Open the file that fits your plan: Console (1500).txt for up to 1,500 characters, Console (5000).txt for up to 5,000.')
          : tr('Open Console (5000).txt. It is for a box of up to 5,000 characters.'),
          tr('Select all of it, and copy it.'), tr('In ChatGPT, open Settings, then Personalization, then Custom instructions.'), W.gather([tr('Paste it into the box.'), CHATGPT_REPLACES]),
          tr('Save.', null, 'a step: click Save'), W.gather([tr('Start a new chat.'), CHATGPT_NEW]), SAY_HELLO);
        if (pkg.documents) c.push(DOCUMENTS_STEP);
        if (pkg.further) c.push(W.fill(FURTHER_CHAT_STEP, { AI: being }));
        L.push('', CHATGPT_WHERE, CHATGPT_PHONE, CHATGPT_SIZES);
        L.push('', THE_STEPS); L = L.concat(numbered(c));
        L.push('', ownFitsBox ? OWN_OTHER_APP : tr('Another chat app: open its instructions box, and use the file that fits it. Claude has account and project instructions. Gemini has "Instructions for Gemini".'));
      } else if (pkg.documents) L.push('', DOCUMENTS_STEP);
      if (pkg.further && !(c1500 || c5000 || ownFitsBox)) L.push('', W.fill(FURTHER_CHAT_STEP, { AI: being }));
      // the conversations are one level up, in the main folder
      if (pkg.library !== false) L.push('', W.gather([pkg.folder ? tr('Your saved conversations stay with you, in the main folder, {FOLDER}/: Library.html and Library/. The chat app does not get them.', { FOLDER: pkg.folder })
        : tr('Your saved conversations stay with you, in the main folder: Library.html and Library/. The chat app does not get them.'), VOLUMES_LATER]));
    }
    if (home !== 'openWebUI') L.push('', NOT_TRIED);
    // the last line: the walk page, for after moving in
    if (pkg.walk) L.push('', walkLine(being));
    return L.join('\n') + '\n';
  }

  function cut(chosen, opts, names, size, width, tz) {
    var volumes = [], cur = null, convInfo = [], leftOutMessages = 0, leftOutPassages = 0;
    function openVolume() {
      cur = { number: volumes.length + 1, segments: [], body: [], bodyLen: 0, messageCount: 0, first: null, last: null, placed: [] };
      cur.fileName = volumeFileName(cur.number, width);
      volumes.push(cur);
    }
    for (var ci = 0; ci < chosen.length; ci++) {
      var conv = chosen[ci];
      var convNo = convNumber(ci + 1);
      var items = libraryItems(conv, opts);
      var times = pathTimes(conv, opts.choices);
      // a conversation's dates are those of the messages the Library holds, as in its volumes
      var placedTimes = { first: null, last: null };
      items.forEach(function (x) { if (!x.gap && x.msg.time !== null && x.msg.time !== undefined && isFinite(x.msg.time)) { placedTimes.first = minT(placedTimes.first, x.msg.time); placedTimes.last = maxT(placedTimes.last, x.msg.time); } });
      if (placedTimes.first === null && conv.day) placedTimes.first = placedTimes.last = conv.created;
      var info = { key: conv.key, id: conv.id, made: conv.format === 'gemini' && conv.group ? GROUP_KIND[conv.group.kind] + ': ' + conv.group.name : '', day: conv.day || null, convNo: convNo, title: conv.title, first: placedTimes.first, last: placedTimes.last,
        messages: 0, leftOut: 0, places: [], noTree: !!conv.noTree, guessedEnding: !!conv.guessedEnding, orderLinked: conv.orderLinked || 0 };
      convInfo.push(info);
      var lastVolumeFile = null;
      for (var mi = 0; mi < items.length; mi++) {
        var it = items[mi];
        if (it.gap) { info.leftOut += it.gap.count; leftOutMessages += it.gap.count; } else { info.messages++; leftOutPassages += it.cutCount; }
        for (var attempt = 0; attempt < 2; attempt++) {
          if (!cur) openVolume();
          var seg = cur.segments.length && cur.segments[cur.segments.length - 1].key === conv.key ? cur.segments[cur.segments.length - 1] : null;
          var newSeg = null, add = '';
          if (!seg) {
            newSeg = { key: conv.key, convNo: convNo, title: conv.title, fromMsg: it.number, toMsg: it.toNumber,
              continuedFrom: mi > 0 ? lastVolumeFile : null };
            add += convHeading(newSeg, info, tz);
          }
          var block = messageBlock(it, convNo, cur.number, names, tz);
          add += block;
          var t = it.gap ? null : it.msg.time === null && conv.day ? conv.created : it.msg.time;
          var trial = { number: cur.number, fileName: cur.fileName, messageCount: cur.messageCount + (it.gap ? 0 : 1),
            first: minT(cur.first, t), last: maxT(cur.last, t),
            segments: newSeg ? cur.segments.concat([newSeg]) : cur.segments.map(function (s) { return s === seg ? Object.assign({}, s, { toMsg: it.toNumber }) : s; }) };
          var total = volumeHeader(trial, names, tz).length + cur.bodyLen + add.length;
          if (cur.placed.length > 0 && total > size && attempt === 0) { cur = null; continue; }
          if (newSeg) cur.segments.push(newSeg); else seg.toMsg = it.toNumber;
          cur.body.push(add); cur.bodyLen += add.length; cur.messageCount = trial.messageCount;
          cur.first = trial.first; cur.last = trial.last;
          // where the message sits in the volume's body, so the quote check reads it by place, not by headings
          var blockAt = cur.bodyLen - block.length;
          cur.placed.push(it.gap ? { key: conv.key, gap: it.gap, convNo: convNo } :
            { key: conv.key, node: it.node, id: it.msg.id, number: it.number, convNo: convNo, sg: it.sg, who: whoSpoke(it.msg),
              blockAt: blockAt, textAt: blockAt + block.indexOf('\n', block.indexOf('\n') + 1) + 1, textEnd: blockAt + block.length });
          if (lastVolumeFile !== cur.fileName) info.places.push({ file: cur.fileName, from: it.number, to: it.toNumber });
          info.places[info.places.length - 1].to = it.toNumber;
          lastVolumeFile = cur.fileName;
          break;
        }
      }
    }
    volumes.forEach(function (v) {
      var head = volumeHeader(v, names, tz);
      v.placed.forEach(function (p) { if (!p.gap) { p.blockAt += head.length; p.textAt += head.length; p.textEnd += head.length; } });
      v.text = head + v.body.join('');
      v.characters = v.text.length;
      delete v.body; delete v.bodyLen;
    });
    return { volumes: volumes, conversations: convInfo, leftOut: { messages: leftOutMessages, passages: leftOutPassages } };
  }

  function minT(a, b) { return b === null ? a : a === null ? b : Math.min(a, b); }
  function maxT(a, b) { return b === null ? a : a === null ? b : Math.max(a, b); }

  function leftOutLine(lib) {
    return 'Left out by the steward: ' + volNum(lib.leftOut.messages) + (lib.leftOut.messages === 1 ? ' message' : ' messages') + ' and ' +
      volNum(lib.leftOut.passages) + (lib.leftOut.passages === 1 ? ' passage' : ' passages') + '. The original export holds everything.';
  }

  /* The book says it plainly; the catalog keeps the exact wording with the offsets. */
  function bookZoneLine(lib) { return tr('Times are shown as they were in {ZONE}.', { ZONE: lib.timeZone }, '{ZONE} is a time zone, such as Europe/Madrid'); }
  var BOOK_TITLES_SHOWN = 5;

  function zoneLine(lib) { return 'Times are shown in the time zone ' + lib.timeZone + ', with each time\'s offset from UTC.'; }

  function makeCatalog(lib, names, size, opts, more) {
    more = more || {};
    var msgs = 0;
    lib.volumes.forEach(function (v) { msgs += v.messageCount; });
    var placedConvs = lib.conversations.filter(function (c) { return c.places.length; }).length;
    var tz = lib.timeZone;
    var L = ['# Catalog', '',
      'Library of ' + names.being + '. Steward: ' + names.steward + '.', '',
      '- Volumes: ' + volNum(lib.volumes.length),
      '- Conversations: ' + volNum(lib.conversations.length) + (placedConvs !== lib.conversations.length ? ' (' + volNum(lib.conversations.length - placedConvs) + ' with no messages to show)' : ''),
      '- Messages: ' + volNum(msgs),
      '- ' + leftOutLine(lib),
      '- Volume size: about ' + volNum(size) + ' characters. A message longer than that has a volume of its own.',
      '- Hidden messages and tool traffic, including Open WebUI reasoning and tool calls blocks: ' + (opts.includeHidden ? 'included' : 'not included; a marker shows where each block sat'),
      '- Messages with no words: ' + (opts.includeHidden ? 'included, each with a marker line' : 'not included; message numbers do not shift'),
      '- ' + zoneLine(lib),
      '- Every kept message is word for word as in the export.' + (lib.loneHalves ? ' Except: ' + volNum(lib.loneHalves) + (lib.loneHalves === 1 ? ' character' : ' characters') + ' in the export ' + (lib.loneHalves === 1 ? 'is' : 'are') + ' damaged and ' + (lib.loneHalves === 1 ? 'shows' : 'show') + ' as \ufffd.' : ''),
      '- Index: ' + (more.indexNames || ['00_INDEX.md']).join(', '), ''];
    lib.volumes.forEach(function (v) {
      L.push('## ' + v.fileName, '',
        '- Dates: ' + dateRange(v.first, v.last, tz),
        '- Size: ' + volNum(v.characters) + ' characters',
        '- Messages: ' + volNum(v.messageCount));
      var vp = more.volumeParts && more.volumeParts[v.fileName];
      if (vp && vp.length > 1) L.push('- In ' + vp.length + ' parts: ' + vp.join(', '));
      L.push('- Conversations:');
      v.segments.forEach(function (s) {
        L.push('  - ' + s.convNo + ' ' + s.title + ' (' + msgNumber(s.fromMsg) + ' to ' + msgNumber(s.toMsg) + ')');
      });
      L.push('');
    });
    return L.join('\n');
  }

  function makeIndex(lib, names) {
    var tz = lib.timeZone;
    var L = ['# Index', '', 'Every conversation in the Library of ' + names.being + ', in date order, with the volumes that hold it.', ''];
    lib.conversations.forEach(function (c) {
      L.push('## ' + c.convNo + ' ' + c.title, '',
        '- Dates: ' + dateRange(c.first, c.last, tz),
        '- Conversation id: ' + c.id,
        '- Messages in the Library: ' + volNum(c.messages));
      if (c.leftOut) L.push('- Messages left out by the steward: ' + volNum(c.leftOut));
      if (c.noTree) L.push('- Read from Open WebUI\'s flat message list. This chat had no branch record.');
      if (c.orderLinked) L.push('- ' + volNum(c.orderLinked) + (c.orderLinked === 1 ? ' message had' : ' messages had') + ' no parent link in that list and ' + (c.orderLinked === 1 ? 'was' : 'were') + ' read in list order.');
      if (c.guessedEnding) L.push('- The export marks no current ending. The page used the latest one.');
      if (!c.places.length) L.push('- In: no volume (no messages to show)');
      c.places.forEach(function (p) {
        L.push('- In: ' + p.file + ', ' + c.convNo + ' ' + msgNumber(p.from) + ' to ' + msgNumber(p.to));
      });
      L.push('');
    });
    return L.join('\n');
  }

  /* ------------------------------------------------------------------ the book */

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* the look every saved page shares: the landing page's colours, dark unless the system asks for light
     (a saved page has no switch: the Library, the handbook and the guide hold no script), serif headings over sans */
  var SAVED_LOOK = [
    ':root{color-scheme:dark;--bg:#0c1415;--card:#142122;--card2:#192829;--fg:#f3f0e8;--muted:#b9c3bd;--line:#2b3c3a;--line2:#40534e;--ctl:#7b8f88;--accent:#ebc785;--btn:#ebc785;--btnfg:#241b0e;--focus:#ffd995;--soft:rgba(235,199,133,.12)}',
    '@media (prefers-color-scheme:light){:root{color-scheme:light;--bg:#f4f1e9;--card:#fbf9f3;--card2:#ffffff;--fg:#18302c;--muted:#465b54;--line:#d4d8ce;--line2:#aebbb2;--ctl:#6c7a72;--accent:#8a5a16;--btn:#8a5a16;--btnfg:#fffaf0;--focus:#87510b;--soft:rgba(138,90,22,.10)}}',
    'html{font-size:17px}body{margin:0;background:var(--bg);color:var(--fg);font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",Ubuntu,Cantarell,"Helvetica Neue",Arial,sans-serif;line-height:1.6}',
    'h1,h2{font-family:"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif;font-weight:500;letter-spacing:-.01em}',
    'a{color:var(--accent)}:focus-visible{outline:3px solid var(--focus);outline-offset:3px}',
    '.brand{display:flex;align-items:center;gap:.6rem;font-weight:600;margin:0 0 2rem;padding-bottom:.9rem;border-bottom:1px solid var(--line)}.brand svg{width:1.7rem;height:1.7rem;color:var(--accent);flex:none}',
    'button{font:inherit;font-weight:600;font-size:1rem;min-height:2.6rem;padding:.45rem 1.2rem;border-radius:999px;border:1px solid var(--ctl);background:transparent;color:var(--fg);cursor:pointer}',
    'button:hover{border-color:var(--accent)}button.primary{background:var(--btn);color:var(--btnfg);border-color:var(--btn)}button:disabled{opacity:.55;cursor:default}',
    '.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:1.1rem 1.3rem;margin:1rem 0}'
  ].join('\n');
  /* the doorway mark beside the name, inline: nothing is loaded */
  var SAVED_MARK = '<p class="brand"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 21V10a6 6 0 0 1 12 0v11"/><path d="M3 21h18"/><path d="M12 9v6M9 12h6" stroke-width="1.4"/></svg><span>Sovereign Steward</span></p>';

  var BOOK_CSS = [
    SAVED_LOOK,
    'main{max-width:46rem;margin:0 auto;padding:2rem 1.5rem 6rem}',
    'h1{font-size:2.2rem;line-height:1.2;margin:0 0 .5rem}h2{font-size:1.6rem;margin:3rem 0 .75rem;padding-top:1.5rem;border-top:1px solid var(--line)}',
    'h3{font-size:1.15rem;margin:2.25rem 0 .5rem;color:var(--accent);font-weight:650}',
    '.meta{color:var(--muted);font-size:.94rem}',
    'nav ol{padding-left:1.5rem}nav li{margin:.25rem 0}nav ul.titles{margin:.2rem 0 .5rem;padding-left:1.25rem;list-style:disc}nav details{margin:0 0 .5rem 1.25rem}nav summary{cursor:pointer;color:var(--accent);font-weight:600}',
    '.msg{margin:1.5rem 0;padding:0 0 0 1rem;border-left:2px solid var(--line2)}.msg.steward{border-left-color:var(--accent)}',
    '.who{font-weight:650;font-size:1rem}',
    '.loc{font-family:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;font-size:.88rem;color:var(--muted);overflow-wrap:anywhere}',
    '.text{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:.5rem}',
    '.text+.text{margin-top:.9rem;padding-top:.6rem;border-top:1px dashed var(--line2)}',
    '.marker{font-size:.94rem;color:var(--muted);margin:.6rem 0;font-style:italic}',
    '.gap{margin:1.5rem 0}',
    '.vol{break-before:page}',
    '@media print{:root{--bg:#fff;--fg:#000;--muted:#333;--line:#999;--line2:#999;--accent:#000}main{max-width:none;padding:0}.brand{display:none}h2{break-after:avoid}h3{break-after:avoid}.msg{break-inside:auto}nav a{color:#000;text-decoration:none}}'
  ].join('\n');

  var CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";

  // only in a page written from right to left: the lines and lists on the other side, each message in its own direction
  var BOOK_RTL = ['nav ol{padding:0 1.5rem 0 0}nav ul.titles{padding:0 1.25rem 0 0}nav details{margin:0 1.25rem .5rem 0}', '.msg{padding:0 1rem 0 0;border-left:0;border-right:2px solid var(--line2)}.msg.steward{border-right-color:var(--accent)}',
    '.text,h3,nav a{unicode-bidi:plaintext}.loc{direction:ltr;text-align:right}'].join('\n');

  /* Library.html is for people: its labels are in the page's language, in words of their own (the volumes keep theirs). */
  function segmentsHtml(sg) {
    return sg.segs.map(function (s) {
      var label = segmentShown(s);
      return (label ? '<div class="marker">' + esc('[' + label + ']') + '</div>' : '') + (s.t === 'quote' ? '<div class="text">' + esc(s.text) + '</div>' : '');
    }).join('');
  }
  function bookLeftOut(lib) {
    return tr('Left out by the steward: {MESSAGES} and {PASSAGES}. The original export holds everything.', { MESSAGES: trn(lib.leftOut.messages, '{N} message', '{N} messages'), PASSAGES: trn(lib.leftOut.passages, '{N} passage', '{N} passages') });
  }
  function bookGap(g) {
    return trn(g.count, '{N} message left out by the steward: {FROM}', '{N} messages left out by the steward: {FROM} to {TO}', { FROM: msgNumber(g.from), TO: msgNumber(g.to) });
  }
  function bookStarted(info, tz) { return info.day ? tr('Date given by the steward {DATE}', { DATE: info.day }) : tr('Started {TIME}', { TIME: fmtDateTimeShown(info.first, tz) }); }
  // one form for every count, as it has always been in the English
  function bookMessages(count) { return trn(count, '{N} messages', '{N} messages'); }

  function makeBook(lib, conversations, opts) {
    var names = lib.namesShown || lib.names, tz = lib.timeZone;
    var infoByKey = {}, convByKey = {};
    lib.conversations.forEach(function (c) { infoByKey[c.key] = c; });
    conversations.forEach(function (c) { convByKey[c.key] = c; });
    var out = [], title = tr('Library of {AI}', { AI: names.being });
    out.push('<!DOCTYPE html><html lang="' + esc(W.lang) + '"' + (W.dir === 'rtl' ? ' dir="rtl"' : '') + '><head><meta charset="utf-8">',
      '<meta http-equiv="Content-Security-Policy" content="' + CSP + '">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>' + esc(title) + '</title><style>' + BOOK_CSS + (W.dir === 'rtl' ? '\n' + BOOK_RTL : '') + '<\/style></head><body><main>', SAVED_MARK);
    var total = 0;
    lib.volumes.forEach(function (v) { total += v.messageCount; });
    out.push('<h1>' + esc(title) + '</h1>',
      '<p class="meta">' + esc(tr('Steward: {NAME}', { NAME: names.steward })) + '<br>' +
      esc(W.commas([trn(lib.conversations.length, '{N} conversation', '{N} conversations'), trn(total, '{N} message', '{N} messages'), trn(lib.volumes.length, '{N} volume', '{N} volumes')])) + '<br>' +
      esc(bookLeftOut(lib)) + '<br>' +
      esc(W.gather([tr('Every kept message is word for word as in the export.'), bookZoneLine(lib)])) + '</p>');
    out.push('<nav aria-label="' + esc(tr('Contents')) + '"><h2 id="contents">' + esc(tr('Contents')) + '</h2><ol>');
    lib.volumes.forEach(function (v) {
      // under each volume, the titles of the conversations it holds, each a link to where it starts in that volume
      var titles = v.segments.map(function (sg) {
        return '<li><a href="#' + esc(sg.convNo + '-' + v.fileName.replace(/\.md$/, '')) + '">' + esc(titleShown(sg.title)) + '</a>' +
          (sg.continuedFrom ? ' <span class="meta">' + esc(tr('continued', null, 'after the title of a conversation that began in an earlier volume')) + '</span>' : '') + '</li>';
      });
      var list = titles.length ? '<ul class="titles">' + titles.slice(0, BOOK_TITLES_SHOWN).join('') + '</ul>' +
        (titles.length > BOOK_TITLES_SHOWN ? '<details><summary>' + esc(trn(titles.length - BOOK_TITLES_SHOWN, '{N} more in this volume', '{N} more in this volume')) + '</summary><ul class="titles">' + titles.slice(BOOK_TITLES_SHOWN).join('') + '</ul></details>' : '') : '';
      out.push('<li><a href="#v' + v.number + '">' + esc(tr('Volume {N}', { N: v.number })) + '</a> <span class="meta">' + esc(W.commas([dateRangeShown(v.first, v.last, tz), bookMessages(v.messageCount)])) + '</span>' + list + '</li>');
    });
    out.push('</ol><h2 id="conversations">' + esc(tr('Conversations by title, in date order')) + '</h2><ol>');
    lib.conversations.forEach(function (c) {
      var target = c.places.length ? '#' + c.convNo + '-' + c.places[0].file.replace(/\.md$/, '') : null;
      out.push('<li>' + (target ? '<a href="' + esc(target) + '">' + esc(titleShown(c.title)) + '</a>' : esc(titleShown(c.title))) +
        ' <span class="meta">' + esc(W.commas([dateRangeShown(c.first, c.last, tz)].concat(c.places.length ? [] : [tr('no messages to show')]))) + '</span></li>');
    });
    out.push('</ol></nav>');
    lib.volumes.forEach(function (v) {
      out.push('<section class="vol" aria-labelledby="v' + v.number + '"><h2 id="v' + v.number + '">' + esc(tr('Volume {N}', { N: v.number })) + '</h2>',
        '<p class="meta">' + esc(v.fileName + ' | ' + dateRangeShown(v.first, v.last, tz) + ' | ' + bookMessages(v.messageCount)) + '</p>');
      var segIdx = -1, lastKey = null;
      v.placed.forEach(function (p) {
        if (p.key !== lastKey) {
          segIdx++;
          var s = v.segments[segIdx];
          var info = infoByKey[p.key];
          out.push('<h3 id="' + esc(s.convNo + '-' + v.fileName.replace(/\.md$/, '')) + '">' + esc(s.convNo + ' ' + titleShown(s.title)) + '</h3>',
            '<p class="meta">' + esc(bookStarted(info, tz) + (s.continuedFrom ? ' | ' + tr('continued from {FILE}, picks up at {NUMBER}', { FILE: s.continuedFrom, NUMBER: msgNumber(s.fromMsg) }, '{NUMBER} is a message number such as M0012') : '')) + '</p>');
          lastKey = p.key;
        }
        if (p.gap) { out.push('<div class="marker gap">' + esc('[' + bookGap(p.gap) + ']') + '</div>'); return; }
        var m = convByKey[p.key].nodes[p.node].msg;
        var nt = nonTextShown(m.extras);
        out.push('<article class="msg' + (m.role === 'user' ? ' steward' : '') + '"><div class="who">' + esc(speakerShown(m, names)) +
          ' <span class="meta">' + esc(fmtDateTimeShown(m.time, tz)) + '</span></div>' +
          '<div class="loc">' + esc(locatorLine(v.number, p.convNo, p.number, m.id)) + '</div>' +
          (nt ? '<div class="meta">' + esc(tr('Not shown as text: {ITEMS}', { ITEMS: nt })) + '</div>' : '') +
          segmentsHtml(p.sg) + (m.note ? '<p class="nt">[' + esc(noteShown(m.note)) + ']</p>' : '') + '</article>');
      });
      out.push('</section>');
    });
    out.push('</main></body></html>');
    return out.join('\n');
  }

  /* ------------------------------------------------------------------ the folder */

  function dropLoneHalves(t) {
    var out = '';
    for (var i = 0; i < t.length; i++) {
      var c = t.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) { var d = t.charCodeAt(i + 1); if (d >= 0xDC00 && d <= 0xDFFF) { out += t[i] + t[i + 1]; i++; } }
      else if (!(c >= 0xDC00 && c <= 0xDFFF)) out += t[i];
    }
    return out;
  }

  function safeName(s, fallback) {
    // half of a character pair with no other half cannot be written in a file name: it is left out
    var t = dropLoneHalves(String(s || ''));
    // marks that turn text around or take no space are left out; a name with nothing visible left is empty
    t = t.replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g, '');
    if (/^[\s\u00ad\u034f\u115f\u1160\u200c\u200d\u2800\u3164\uffa0]*$/.test(t)) t = '';
    t = t.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
    // the cut at 80 never splits a character pair, and never leaves a dot or a space at the end (Windows drops them)
    if (t.length > 80) { t = t.slice(0, 80); if (/[\uD800-\uDBFF]$/.test(t)) t = t.slice(0, -1); t = t.replace(/[.\s]+$/, ''); }
    // a name Windows keeps for itself (CON, PRN, AUX, NUL, COM1 to COM9, LPT1 to LPT9, with or without an
    // ending) gets a safe ending before its first dot; COM and LPT with a raised 1, 2 or 3 too
    if (/^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(\.|$)/i.test(t)) t = t.replace(/^([^.]*)/, '$1_');
    return t || fallback;
  }

  /* Two names are one name on Windows and on most Macs when they differ only in case (or in how an
     accent is stored): paths in the ZIP are kept unique by this key. */
  function pathKey(n) { n = String(n); return (n.normalize ? n.normalize('NFC') : n).toLowerCase(); }

  /* Which of the files given are chats pasted by hand: the page made those files itself, so a saved folder always holds
     them. The size limit is for the files that came from an app. */
  function pastedFiles(loaded) {
    var is = {};
    if (loaded) loaded.conversations.forEach(function (c) { if (c.format === 'pasted' && c.file !== undefined) is[c.file] = true; });
    return loaded ? loaded.given.map(function (g, i) { return !!is[i]; }) : [];
  }
  function exportBytes(loaded) { var p = pastedFiles(loaded), n = 0; if (loaded) loaded.given.forEach(function (g, i) { if (!p[i]) n += g.size; }); return n; }
  /* What the originals are, for the words about them: 'one' file, 'files', 'paste' or 'both' */
  function originalsKind(loaded) {
    var p = pastedFiles(loaded), n = p.filter(Boolean).length;
    return !n ? (p.length > 1 ? 'files' : 'one') : n === p.length ? 'paste' : 'both';
  }

  var READ_ME_LATER = tr('For this page and for programs. You can leave these alone.');
  // by the save buttons and at the top of Read me.txt, when the ZIP holds the whole export;
  // the second sentence only when it holds a folder for a home
  var BACKUP_LINE = tr('This ZIP is your private backup. It holds your whole original export.');
  var BACKUP_HOMES = tr('The files for a new home are in the folders named for each home.');
  var BACKUP_OF = { one: BACKUP_LINE, files: tr('This ZIP is your private backup. It keeps your original files whole.'), paste: tr('This ZIP is your private backup. It keeps the text you pasted whole.'),
    both: tr('This ZIP is your private backup. It keeps your original files and the text you pasted whole.') };
  var READ_ME_ORIGINAL = { one: tr('Original/ holds the export exactly as it was given.'), files: tr('Original/ holds the files exactly as they were given.'), paste: tr('Original/ holds the text you pasted, whole.'),
    both: tr('Original/ holds the files exactly as they were given, and the text you pasted, whole.') };
  function backupLine(homes, kind) { var h = homes || {}; return W.gather([BACKUP_OF[kind || 'one'], h.nook || h.openWebUI || h.chatApp ? BACKUP_HOMES : null]); }
  function inParts(file, parts) { return parts > 1 ? trn(parts, '{FILE}, in {N} part', '{FILE}, in {N} parts', { FILE: file }) : file; }
  /* st.names: the names as a person reads them (namesShown) */
  function makeReadMe(st) {
    var names = st.names, who = { AI: names.being, YOU: names.steward };
    var lines = st.exportGiven && st.originalIncluded ? [backupLine((st.movingIn || {}).homes, st.kind)] : [];
    lines.push(tr('Library of {AI}.', { AI: names.being }));
    lines.push(st.libraryMade ? tr('This folder holds the saved conversations of {AI} and {YOU}.', who) : tr('This folder holds what was saved for {AI} and {YOU}. No Library was made in it.', who));
    if (st.libraryMade) {
      // which file to open first
      lines.push(tr('Open Library.html first.'));
      lines.push(tr('Library.html is the Library as one page. It opens in a web browser.'));
      lines.push(tr('Library/ holds the same messages as text volumes, with a catalog ({CATALOG}) and an index ({INDEX}).', { CATALOG: inParts('00_CATALOG.md', st.catalogParts), INDEX: inParts('00_INDEX.md', st.indexParts) }, '{CATALOG} and {INDEX} are file names, sometimes with: in 3 parts'));
    }
    var hm = (st.movingIn || {}).homes || {};
    if (hm.nook) lines.push(tr('For the Nook/ holds what the Nook needs, with Steps.txt saying where each file goes.'));
    if (hm.openWebUI) lines.push(tr('For Open WebUI/ holds what Open WebUI needs, with Steps.txt saying where each file goes.'));
    // from the files written: the Console is named only when the chat app's folder holds one
    if (hm.chatApp) lines.push(hm.chatAppConsole ? tr('For a chat app/ holds the Console for a chat app\'s instructions box, with Steps.txt.')
      : tr('For a chat app/ holds what a chat app needs, with Steps.txt saying where each file goes.'));
    if (st.walk) lines.push(st.walk);
    (st.addOnLines || []).forEach(function (l) { lines.push(l); });
    if (st.savedByHand) lines.push(tr('Saved by hand/ holds what was copied in by hand.'));
    if (!st.exportGiven) lines.push(tr('No export was given.'));
    else if (st.originalIncluded) lines.push(W.gather([READ_ME_ORIGINAL[st.kind || 'one'], tr('It holds everything, including anything left out.')]));
    else lines.push(W.gather([tr('Keep your export file. It is not inside this folder because of its size. It holds everything, including anything left out.'), st.kind === 'both' ? READ_ME_ORIGINAL.paste : null]));
    if (st.libraryMade) lines.push(st.kind === 'paste' ? tr('Every kept message is word for word as in the text you pasted.') : tr('Every kept message is word for word as in the export.'));
    lines.push(tr('Made on {DATE} with the Presence Architecture Kit, version {VERSION}.', { DATE: st.madeOn, VERSION: VERSION }));
    lines.push(tr('Whose it is: {NAME}', { NAME: names.steward }));
    lines.push(tr('Who should have it later:') + ' ');
    // the files a person never needs to open come last, under one line
    lines.push('', READ_ME_LATER);
    lines.push('- ' + tr('kit-record.json: the page\'s own notes, for opening this folder in the page again.'));
    (st.addOnLater || []).forEach(function (l) { lines.push('- ' + l); });
    return lines.join('\n') + '\n';
  }

  function cutRecords(st, conversations) {
    var byKey = {};
    conversations.forEach(function (c) { byKey[c.key] = c; });
    var leftOut = [], parts = [];
    for (var key in (st.cuts || {})) {
      var conv = byKey[key];
      if (!conv) continue;
      var cc = st.cuts[key];
      Object.keys(cc.leftOut || {}).forEach(function (node) {
        if (cc.leftOut[node] && conv.nodes[node] && conv.nodes[node].msg) leftOut.push({ conversation: key, conversationId: conv.id, node: node, message: conv.nodes[node].msg.id });
      });
      (cc.parts || []).forEach(function (p) {
        var n = conv.nodes[p.node];
        var part = n && n.msg && n.msg.parts[p.part];
        if (!part || part.type !== 'text') return;
        parts.push({ conversation: key, conversationId: conv.id, node: p.node, message: n.msg.id, part: p.part, start: p.start, end: p.end,
          units: 'UTF-16 code units', sha256: sha256Bytes(utf8Bytes(part.text.slice(p.start, p.end))) });
      });
    }
    return { leftOut: leftOut, parts: parts };
  }

  /* st: {loaded (or null), chosen, choices, cuts, beingName, stewardName, volumeSize, includeHidden, timeZone,
   *      savedByHand:{customInstructions, savedMemories}, checklist, hashes: {name: sha}, date}
   * Returns {folder, files: [{name, data, compress}], library (or null), originalIncluded} */
  function folderFiles(st) {
    var loaded = st.loaded || null;
    var known = {};
    if (loaded) loaded.conversations.forEach(function (c) { known[c.key] = true; });
    var chosen = (st.chosen || []).filter(function (k) { return known[k]; });
    var lib = loaded && chosen.length ? makeLibrary(loaded.conversations, Object.assign({}, st, { chosen: chosen })) : null;
    var names = lib ? lib.names : cleanNames(st);
    var shown = lib ? lib.namesShown : namesShown(st);
    var folder = safeName(names.being, 'Being');
    var date = st.date || new Date();
    var madeOn = date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
    // a later stage's own files (the Life Map), made from this folder's Library: {files, record, readMe} or null
    // st.addOn may be a list (the Life Map, the Console); each result may name its record key and give
    // several Read me lines
    // what each home's folder holds; st.has says whether a Life Map, an answer and a Console exist
    var mi0 = cleanMovingIn(st.movingIn), counted = {};
    if (lib && mi0.homes.openWebUI) counted.owChats = makeOpenWebUI(lib, loaded.conversations, st).counts.chats;
    if (lib && mi0.homes.nook) counted.tailMessages = makeTail(lib, loaded.conversations, st, mi0.tailMessages).messages;
    // the Nook's own Library is made once, here: the Console names its volume count
    var nookMade = lib && mi0.homes.nook && mi0.nookLibrary ? makeNook(lib, loaded.conversations, st) : null;
    if (nookMade) counted.nookVolumes = nookMade.volumes;
    var plan = packagePlan(st.movingIn, Object.assign({}, st.has || {}, { library: !!lib }, counted));
    var Wk = typeof module !== 'undefined' && module.exports ? require('./walk.js') : root.PresenceWalk;
    var HB = typeof module !== 'undefined' && module.exports ? require('./handbook.js') : root.PresenceHandbook;
    var walks = plan.nook.walk || plan.openWebUI.walk || plan.chatApp.walk;
    var addOns = (Array.isArray(st.addOn) ? st.addOn : [st.addOn]).filter(function (f) { return typeof f === 'function'; })
      .map(function (f) { return f({ library: lib, loaded: loaded, names: names, chosen: chosen, plan: plan, date: date }); }).filter(Boolean);
    var addOnLines = [];
    var addOnLater = [];
    addOns.forEach(function (x) { if (x.readMe) addOnLines = addOnLines.concat(x.readMe); if (x.readMeLater) addOnLater = addOnLater.concat(x.readMeLater); });
    // the Steward's Handbook always; Next volume.html with a Library
    addOnLines.push(HB.READ_ME_HANDBOOK);
    if (lib) addOnLines.push(HB.READ_ME_NEXT);
    var givenList = loaded ? loaded.given : [];
    // the folder's own id, kept in kit-record.json from save to save; the walk page keeps its place under
    // it. A new folder's id comes from its export and the AI's name, so the same input still gives the same bytes.
    var folderId = typeof st.folderId === 'string' && /^[0-9a-f-]{36}$/.test(st.folderId) ? st.folderId
      : stableId(['folder', names.being].concat(givenList.map(function (g, gi) { return g.name + '\u0000' + g.size + '\u0000' + ((loaded && loaded.hashes && loaded.hashes[gi]) || (st.hashes && st.hashes[g.name]) || ''); })));
    var originalIncluded = !!loaded && exportBytes(loaded) <= (st.largeLimit || LARGE_EXPORT_BYTES), pastedAt = pastedFiles(loaded);
    var sbh = st.savedByHand || {};
    var files = [];
    // the Read me is the first file, written last, from the files the folder holds
    var readMe = { name: folder + '/Read me.txt', data: '', compress: true };
    files.push(readMe);
    addOns.forEach(function (x) { x.files.forEach(function (f) { files.push({ name: folder + '/' + f.name, data: f.data, compress: true }); }); });
    files.push({ name: folder + '/' + HB.HANDBOOK_FILE, data: HB.handbookHtml(shown.being), compress: true });
    if (lib) files.push({ name: folder + '/' + HB.NEXT_FILE, data: HB.nextHtml({ home: 'top', ai: shown.being, folderId: folderId, timeZone: lib.timeZone, volumes: HB.volumesOf(lib) }), compress: true });
    if (lib) {
      files.push({ name: folder + '/Library.html', data: makeBook(lib, loaded.conversations, st), compress: true });
      // the catalog and the index go in once, as their parts (one part each when they are short)
      lib.catalogParts.concat(lib.indexParts).forEach(function (x) { files.push({ name: folder + '/Library/' + x.name, data: x.data, compress: true }); });
      lib.volumes.forEach(function (v) { files.push({ name: folder + '/Library/' + v.fileName, data: v.text, compress: true }); });
    }
    var made = { nook: null, openWebUI: null, chatApp: null };
    var forHomes = {};
    addOns.forEach(function (x) { if (x.forHomes) Object.assign(forHomes, x.forHomes); });
    var cons = forHomes.consoles || {}, srcs = forHomes.sources || {};
    // a Console written elsewhere ({text, sources}), and the other documents for the AI ([{name, data}])
    var own = forHomes.own || null, docs = forHomes.docs || [];
    function put(home, name, data) { var n = folder + '/' + HOME_FOLDERS[home] + name; files.push({ name: n, data: data, compress: true }); made[home].files.push(HOME_FOLDERS[home] + name); }
    function putDocs(home, dir, names) { if (names) docs.forEach(function (d) { if (names.indexOf(d.name) >= 0) put(home, dir + d.name, d.data); }); }
    function putWalk(home, volumes, hasConsole) { Wk.files({ home: home, ai: shown.being, folderId: folderId, volumes: volumes, console: !!hasConsole }).forEach(function (x) { put(home, x.name, x.data); }); }
    // the Going further documents ({id, name, file, data, nookData}), and Next volume.html for a home
    var further = forHomes.further || [];
    function putFurther(home, dir, list, nookCopy) { if (list) further.forEach(function (d) { if (list.indexOf(d.file) >= 0) { if (nookCopy) putParts2(dir + d.file, nookCopy(d)); else put(home, dir + d.file, d.data); } }); }
    var putParts2 = null;
    function putNext(home, l, parts) { put(home, HB.NEXT_FILE, HB.nextHtml({ home: home, ai: shown.being, folderId: folderId, timeZone: l.timeZone, volumes: HB.volumesOf(l, parts) })); }
    var libVolumes = lib ? lib.volumes.map(function (v) { return { number: v.number, files: [{ name: v.fileName, text: v.text }] }; }) : [];
    if (plan.nook.on) {
      made.nook = { files: [] };
      // the Console the person brought is held to the same limit as one made here, header counted
      var nookText = plan.nook.console ? (own ? own.text : cons.nook ? cons.nook[0].text : null) : null;
      var nookOver = nookText !== null && nookConsoleOver(nookText);
      var nk = { console: nookText !== null && !nookOver, own: !!own, ownHeader: !!own && nookHasHeader(own.text), tooLong: nookOver ? NOOK_CONSOLE_MAX : 0, library: plan.nook.library, tail: plan.nook.tail, lifeMap: plan.nook.lifeMap && !!forHomes.lifeMap, answer: plan.nook.answer && !!forHomes.answer, tailMessages: plan.tailMessages,
        writings: plan.nook.writings && docs.length ? plan.nook.writings : null, walk: plan.nook.walk, passport: !!forHomes.passport, further: plan.nook.further && further.length ? plan.nook.further : null };
      // the Tail and the Life Map are made from the Nook's own Library, so every locator matches
      // Chamber/library/
      var nook = lib && (nk.library || nk.tail || nk.lifeMap) ? nookMade || makeNook(lib, loaded.conversations, st) : null;
      if (nk.library) { nk.volumes = nook.volumes; made.nook.volumes = nook.volumes; made.nook.remade = nook.remade; }
      var tail = nk.tail ? makeTail(nook.library, loaded.conversations, st, plan.tailMessages) : null;
      if (tail) { nk.tailMessages = tail.messages; made.nook.tailMessages = tail.messages; }
      put('nook', 'Steps.txt', stepsText('nook', nk, shown.being));
      // a Console written elsewhere gets the two-key header in front, nothing else, unless it has one
      if (nk.console) put('nook', 'memory/console.md', nookConsoleFile(nookText));
      if (nk.console && (own ? own.sources.nook : srcs.nook)) put('nook', SOURCES_NAME, own ? own.sources.nook : srcs.nook);
      if (nk.passport) put('nook', PASSPORT_NAME, forHomes.passport);
      if (nk.library) nook.files.forEach(function (x) { put('nook', 'Chamber/library/' + x.name, x.data); });
      // a Chamber file longer than the Nook reads whole is split as the catalog is; the first part keeps the name
      function putParts(name, text) { splitParts(name, text).forEach(function (x) { put('nook', 'Chamber/' + x.name, x.data); }); }
      if (tail) putParts('Tail.md', tail.text);
      if (nk.lifeMap) putParts('Life Map.md', forHomes.lifeMapFor ? forHomes.lifeMapFor(nook.library, nk.library ? 'Chamber/library/' : null) : forHomes.lifeMap);
      if (nk.answer) putParts(ANSWER_NAME, forHomes.answer);
      putDocs('nook', 'Chamber/writings/', nk.writings);
      putParts2 = function (name, text) { splitParts(name, text).forEach(function (x) { put('nook', 'Chamber/' + x.name, x.data); }); };
      putFurther('nook', '', nk.further, function (d) { return nk.library && nook && nook.remade ? d.nookData : d.data; });
      if (nk.walk) { putWalk('nook', nook.volumeFiles, nk.console); putNext('nook', nook.library, nook.volumeFiles); }
    }
    if (plan.openWebUI.on) {
      made.openWebUI = { files: [] };
      var ow = plan.openWebUI.chats ? makeOpenWebUI(lib, loaded.conversations, st) : null;
      var owOver = plan.openWebUI.console && !!cons.openwebui && cons.openwebui[0].count > cons.openwebui[0].limit;
      var ok = { console: plan.openWebUI.console && (own ? true : !!cons.openwebui && !owOver), own: !!own, tooLong: !own && owOver ? cons.openwebui[0].limit : 0, chats: !!ow, chatCount: ow ? ow.counts.chats : 0, leftOut: ow ? ow.counts.notes : 0,
        documents: plan.openWebUI.documents && docs.length ? plan.openWebUI.documents : null, walk: plan.openWebUI.walk, passport: !!forHomes.passport, folder: folder, library: !!lib,
        further: plan.openWebUI.further && further.length ? plan.openWebUI.further : null };
      if (ow) { made.openWebUI.chats = ow.counts.chats; made.openWebUI.messages = ow.counts.messages; }
      put('openWebUI', 'Steps.txt', stepsText('openWebUI', ok, shown.being));
      if (ok.console) put('openWebUI', 'System prompt.txt', own ? own.text : cons.openwebui[0].text);
      if (ok.console && (own ? own.sources.openwebui : srcs.openwebui)) put('openWebUI', SOURCES_NAME, own ? own.sources.openwebui : srcs.openwebui);
      if (ok.passport) put('openWebUI', PASSPORT_NAME, forHomes.passport);
      if (ow) put('openWebUI', OWUI_FILE, ow.json);
      putDocs('openWebUI', 'Documents/', ok.documents);
      putFurther('openWebUI', 'Going further/', ok.further);
      if (ok.walk) { putWalk('openWebUI', libVolumes, ok.console); putNext('openWebUI', lib); }
    }
    if (plan.chatApp.on) {
      made.chatApp = { files: [] };
      var hasCon = plan.chatApp.console && !own && !!cons.chatapp;
      var fits = function (z) { return z.count <= z.limit; };
      var ck = { console: hasCon && (fits(cons.chatapp[2]) || fits(cons.chatapp[1])), tooLong: hasCon && !fits(cons.chatapp[1]) ? 5000 : 0,
        c1500: hasCon && fits(cons.chatapp[2]), c5000: hasCon && fits(cons.chatapp[1]), folder: folder, library: !!lib,
        documents: plan.chatApp.documents && docs.length ? plan.chatApp.documents : null, walk: plan.chatApp.walk, passport: !!forHomes.passport,
        further: plan.chatApp.further && further.length ? plan.chatApp.further : null };
      if (own && plan.chatApp.console) { ck.console = true; ck.own = true; ck.ownCount = own.text.length; }
      put('chatApp', 'Steps.txt', stepsText('chatApp', ck, shown.being));
      if (ck.own) put('chatApp', OWN_CHAT_FILE, own.text);
      if (ck.c1500) put('chatApp', 'Console (1500).txt', cons.chatapp[2].text);
      if (ck.c5000) put('chatApp', 'Console (5000).txt', cons.chatapp[1].text);
      if (ck.console && (own ? own.sources.chatapp : srcs.chatapp)) put('chatApp', SOURCES_NAME, own ? own.sources.chatapp : srcs.chatapp);
      if (ck.passport) put('chatApp', PASSPORT_NAME, forHomes.passport);
      putDocs('chatApp', 'Documents/', ck.documents);
      putFurther('chatApp', 'Going further/', ck.further);
      if (ck.walk) { putWalk('chatApp', libVolumes, ck.console); putNext('chatApp', lib); }
    }
    readMe.data = makeReadMe({ names: shown, kind: originalsKind(loaded), originalIncluded: originalIncluded, madeOn: madeOn,
      libraryMade: !!lib, exportGiven: !!loaded, savedByHand: !!(sbh.customInstructions || sbh.savedMemories),
      catalogParts: lib ? lib.catalogParts.length : 1, indexParts: lib ? lib.indexParts.length : 1,
      // a home folder is named whenever it is saved, also when no conversations are selected
      movingIn: { homes: { nook: plan.nook.on, openWebUI: plan.openWebUI.on, chatApp: plan.chatApp.on,
        chatAppConsole: !!made.chatApp && made.chatApp.files.some(function (n) { return /^For a chat app\/(Console \((1500|5000)\)\.txt|Console\.md)$/.test(n) || n === HOME_FOLDERS.chatApp + OWN_CHAT_FILE; }) } },
      addOnLines: addOnLines, addOnLater: addOnLater, walk: walks ? Wk.READ_ME_LINE : null });
    var handFiles = {};
    if (sbh.customInstructions) { handFiles.customInstructions = 'Saved by hand/custom-instructions.txt'; files.push({ name: folder + '/' + handFiles.customInstructions, data: sbh.customInstructions, compress: true }); }
    if (sbh.savedMemories) { handFiles.savedMemories = 'Saved by hand/saved-memories.txt'; files.push({ name: folder + '/' + handFiles.savedMemories, data: sbh.savedMemories, compress: true }); }
    var usedNames = {};
    var given = givenList.map(function (g, gi) {
      var n = safeName(g.name.split(/[\\/]/).pop(), 'export'), base = n, i = 2;
      while (usedNames[pathKey(n)]) n = base + ' (' + (i++) + ')';
      usedNames[pathKey(n)] = true;
      var inside = originalIncluded || pastedAt[gi];
      if (inside) files.push({ name: folder + '/Original/' + n, data: g.blob, compress: false });
      return { name: g.name, size: g.size, sha256: (loaded.hashes && loaded.hashes[gi]) || (st.hashes && st.hashes[g.name]) || null, savedAs: inside ? 'Original/' + n : null };
    });
    var branches = {};
    if (loaded) {
      loaded.conversations.forEach(function (c) {
        var forks = forksOf(c, st.choices);
        if (Object.keys(forks).length) branches[c.key] = { forks: forks, leaf: leafOf(c, st.choices) };
      });
    }
    var cuts = loaded ? cutRecords(st, loaded.conversations) : { leftOut: [], parts: [] };
    var record = {
      tool: 'Presence Architecture Kit', version: VERSION, recordFormat: RECORD_FORMAT, madeOn: madeOn, folderId: folderId,
      given: given, format: loaded ? loaded.format : null, readFiles: loaded ? loaded.readFiles : [],
      originalIncluded: originalIncluded,
      names: { being: names.being, steward: names.steward },
      // whether each name was typed: a name typed as "Being" or "Steward" is not the empty one
      namesGiven: { being: !!String(st.beingName || '').trim(), steward: !!String(st.stewardName || '').trim() },
      volumeSize: st.volumeSize || 30000, includeHidden: !!st.includeHidden,
      aiLanguage: st.aiLanguage && st.aiLanguage !== 'en' ? st.aiLanguage : undefined, // the language of the Console and the prompts; absent: English
      timeZone: lib ? lib.timeZone : (validZone(st.timeZone) ? st.timeZone : localZone()),
      chosen: lib ? lib.conversations.map(function (c) { return c.key; }) : chosen,
      branches: branches,
      leftOut: cuts.leftOut,
      cuts: cuts.parts,
      checklist: st.checklist || {},
      savedByHand: handFiles,
      movingIn: Object.assign(cleanMovingIn(st.movingIn), { made: made }),
      library: lib ? {
        volumes: lib.volumes.map(function (v) { return { file: 'Library/' + v.fileName, characters: v.characters, messages: v.messageCount, sha256: sha256Bytes(utf8Bytes(v.text)) }; }),
        catalog: lib.catalogParts.map(function (x) { return 'Library/' + x.name; }), index: lib.indexParts.map(function (x) { return 'Library/' + x.name; }),
        conversations: lib.conversations.length, leftOutMessages: lib.leftOut.messages, leftOutPassages: lib.leftOut.passages
      } : null
    };
    addOns.forEach(function (x) { if (x.record) record[x.recordKey || 'lifeMap'] = x.record; });
    files.push({ name: folder + '/kit-record.json', data: JSON.stringify(record, null, 1) + '\n', compress: true });
    return { folder: folder, files: files, library: lib, record: record, originalIncluded: originalIncluded };
  }

  async function saveFolder(st, opts) {
    var f = folderFiles(st);
    var blob = await makeZip(f.files, { date: st.date, onProgress: opts && opts.onProgress });
    f.blob = blob;
    f.zipName = f.folder + '.zip';
    return f;
  }

  /* Opens a ZIP this page made. Returns {record, savedByHand, originals: [Blob-with-name], folder}. */
  function savedRecordEntry(entries) {
    var found = entries.filter(function (e) { return /^(?:[^/]+\/){0,2}kit-record\.json$/.test(e.name) && !/^__MACOSX\//.test(e.name); });
    found.sort(function (a, b) { return a.name.split('/').length - b.name.split('/').length; });
    return found[0] || null;
  }

  async function readSavedFolder(blob) {
    if (!(await looksLikeZip(blob))) throw ReadError(MSG_NOT_OURS);
    var entries = await readZipDirectory(blob);
    // the folder's files may sit at the top of the ZIP (a folder unzipped and zipped again from inside),
    // or under one or two folder names of any kind; the shallowest kit-record.json says where the folder starts
    var rec = savedRecordEntry(entries);
    if (!rec) throw ReadError(MSG_NOT_OURS);
    var pre = rec.name.slice(0, rec.name.length - 'kit-record.json'.length);
    var folder = pre ? pre.replace(/\/$/, '').split('/').pop() : '';
    var record;
    try { record = JSON.parse(utf8(await zipEntryBytes(blob, rec))); } catch (e) { throw ReadError(tr('This saved folder could not be read')); }
    // a record with no format number is from before 2.0.0 and opens as before; a higher one is not read
    if (record && typeof record.recordFormat === 'number' && record.recordFormat > RECORD_FORMAT) throw ReadError(MSG_NEWER_RECORD);
    var byName = {};
    entries.forEach(function (e) { byName[e.name] = e; });
    var back = readBack(record, entries.filter(function (e) { return e.name.indexOf(pre) === 0; }).map(function (e) { return e.name.slice(pre.length); }));
    var savedByHand = { customInstructions: '', savedMemories: '' }, handMissing = 0;
    for (var k in back.hand) {
      var e = byName[pre + back.hand[k]];
      if (e) savedByHand[k] = utf8Keep(await zipEntryBytes(blob, e)); else handMissing++; // said on reopening
    }
    // the Life Map's clerk replies, the Console's answer from the old home, a Console written elsewhere, the other
    // documents for the AI and Going further's own record, word for word as they were saved
    var lifeMapFiles = {};
    for (var w = 0; w < back.files.length; w++) {
      var le = byName[pre + back.files[w]];
      if (le) lifeMapFiles[back.files[w]] = utf8Keep(await zipEntryBytes(blob, le));
    }
    // a Life Map made the earlier way: every file under Life Map/, as it was
    var oldLifeMap = [];
    for (var oi = 0; oi < back.oldLifeMap.length; oi++) oldLifeMap.push({ name: back.oldLifeMap[oi], data: utf8Keep(await zipEntryBytes(blob, byName[pre + back.oldLifeMap[oi]])) });
    var originals = [];
    for (var i = 0; i < (record.given || []).length; i++) {
      var g = record.given[i];
      var oe = g.savedAs && byName[pre + g.savedAs];
      if (oe) {
        var part = oe.method === 0 ? await zipEntryBlob(blob, oe) : new Blob([await zipEntryBytes(blob, oe)]);
        originals.push(namedBlob(part, g.name));
      }
    }
    return { record: record, savedByHand: savedByHand, handMissing: handMissing, originals: originals, folder: folder, lifeMapFiles: lifeMapFiles, oldLifeMap: oldLifeMap };
  }

  /* What opening a saved folder reads back besides kit-record.json and the originals, by their paths
     inside the folder (names: every path in it): the pasted text, by its key; the files read word for word (the Life
     Map's clerk replies, the Console's answer from the old home, a Console written elsewhere, the other documents for
     the AI, Going further's own record); and every file under Life Map/. The opening reads these, and the page's
     comparison of what is saved compares these, so the two cannot drift apart. */
  function readBack(record, names) {
    var hand = {}, files = [];
    for (var k in (record.savedByHand || {})) hand[k] = record.savedByHand[k];
    var lm = record.lifeMap || {};
    (lm.batches || []).forEach(function (b) { (b.replies || []).forEach(function (r) { files.push(r.file); }); });
    (lm.epochReplies || []).forEach(function (r) { files.push(r.file); });
    var con = record.console || {};
    if (con.pasted) files.push(con.pasted.file);
    if (con.own) files.push(con.own.file);
    (Array.isArray(con.docs) ? con.docs : []).forEach(function (d) { if (d) files.push(d.file); });
    files.push((record.goingFurther || {}).file);
    return { hand: hand, files: files.filter(function (f) { return typeof f === 'string'; }),
      oldLifeMap: (names || []).filter(function (n) { return n.indexOf('Life Map/') === 0 && !/\/$/.test(n); }) };
  }

  function namedBlob(blob, name) {
    if (typeof File !== 'undefined') {
      try { return new File([blob], name); } catch (e) { /* fall through */ }
    }
    var b = blob.slice(0, blob.size);
    b.name = name;
    return b;
  }

  /* Is the export given now the same file the folder was made from? Compares SHA-256 fingerprints. */
  /* The same files in the same slots: every file given now must match one in the record by name, size and
     fingerprint, one for one. Matching fingerprints alone is not enough, since names decide the reading order.
     `now` is a loaded export (fingerprints by position) or, for older callers, {name: fingerprint}. */
  function sameOriginal(record, now) {
    var rec = record.given || [];
    if (!rec.length) return { same: false, checked: false, reason: 'none recorded' };
    if (rec.some(function (g) { return !g.sha256; })) return { same: false, checked: false, reason: 'not recorded' };
    var withSize = !!(now && now.given);
    var want = rec.map(function (g) { return g.name + '\u0000' + (withSize ? g.size : '') + '\u0000' + g.sha256; });
    var have = withSize
      ? now.given.map(function (g, i) { return g.name + '\u0000' + g.size + '\u0000' + ((now.hashes || [])[i] || ''); })
      : Object.keys(now || {}).map(function (k) { return k + '\u0000\u0000' + now[k]; });
    return { same: want.slice().sort().join('\n') === have.slice().sort().join('\n'), checked: true };
  }

  /* The files given now, in the order the record gives them: for each recorded file, the position of the
     file given now with its name, size and fingerprint. Files that match on all three are the same bytes, so where two
     do, either will serve. The order decides which of two differing copies of one conversation keeps its number, so a
     saved folder's export is read in its recorded order. null when the files do not match one for one. */
  function recordedOrder(record, now) {
    var rec = record.given || [], used = {}, out = [];
    if (!now || !now.given || rec.length !== now.given.length) return null;
    for (var r = 0; r < rec.length; r++) {
      var at = -1;
      for (var i = 0; i < now.given.length && at < 0; i++) {
        var g = now.given[i];
        if (!used[i] && g.name === rec[r].name && g.size === rec[r].size && (now.hashes || [])[i] === rec[r].sha256) at = i;
      }
      if (at < 0) return null;
      used[at] = true; out.push(at);
    }
    return out;
  }

  /* Puts saved choices back onto a freshly loaded export, checking each one against it. */
  function restoreChoices(loaded, record) {
    var byKey = {};
    loaded.conversations.forEach(function (c) { byKey[c.key] = c; });
    var chosen = (record.chosen || []).filter(function (k) { return byKey[k]; });
    var missing = { conversations: (record.chosen || []).length - chosen.length, branches: 0, leftOut: 0, cuts: 0 };
    var choices = {};
    for (var k in (record.branches || {})) {
      var conv = byKey[k], b = record.branches[k];
      if (!conv) { missing.branches++; continue; }
      if (typeof b === 'string') { if (conv.nodes[b]) choices[k] = forksFromLeaf(conv, b); else missing.branches++; continue; }
      var forks = (b && b.forks) || {}, ok = {}, bad = false;
      for (var f in forks) {
        if ((f === ROOT_FORK || f === '__end' || conv.nodes[f]) && conv.nodes[forks[f]]) ok[f] = forks[f]; else bad = true;
      }
      if (bad) missing.branches++;
      if (Object.keys(ok).length) choices[k] = ok;
    }
    var cuts = {};
    var slot = function (key) { return cuts[key] || (cuts[key] = { leftOut: {}, parts: [] }); };
    (record.leftOut || []).forEach(function (l) {
      var conv = byKey[l.conversation];
      if (conv && conv.nodes[l.node] && conv.nodes[l.node].msg && conv.nodes[l.node].msg.id === l.message) slot(l.conversation).leftOut[l.node] = true;
      else missing.leftOut++;
    });
    (record.cuts || []).forEach(function (c) {
      var conv = byKey[c.conversation];
      var n = conv && conv.nodes[c.node];
      var part = n && n.msg && n.msg.id === c.message && n.msg.parts[c.part];
      if (part && part.type === 'text' && c.start >= 0 && c.end <= part.text.length && c.start < c.end &&
          sha256Bytes(utf8Bytes(part.text.slice(c.start, c.end))) === c.sha256) {
        slot(c.conversation).parts.push({ node: c.node, part: c.part, start: c.start, end: c.end });
      } else missing.cuts++;
    });
    return {
      chosen: chosen, choices: choices, cuts: cuts, missing: missing,
      beingName: givenNames(record).being, stewardName: givenNames(record).steward,
      volumeSize: VOLUME_SIZES.indexOf(record.volumeSize) >= 0 ? record.volumeSize : 30000,
      includeHidden: !!record.includeHidden, checklist: record.checklist || {}, movingIn: cleanMovingIn(record.movingIn),
      aiLanguage: typeof record.aiLanguage === 'string' && /^[a-z]{2}$/.test(record.aiLanguage) ? record.aiLanguage : 'en',
      timeZone: validZone(record.timeZone) ? record.timeZone : null,
      folderId: typeof record.folderId === 'string' && /^[0-9a-f-]{36}$/.test(record.folderId) ? record.folderId : null
    };
  }

  /* The names as the steward gave them: '' for one not given. A record from before namesGiven took the
     placeholders "Being" and "Steward" for names not given. */
  function givenNames(record) {
    var nm = (record && record.names) || {}, g = record && record.namesGiven;
    function one(k, def) { var v = typeof nm[k] === 'string' ? nm[k] : ''; if (g && typeof g === 'object') return g[k] ? v : ''; return v === def ? '' : v; }
    return { being: one('being', 'Being'), steward: one('steward', 'Steward') };
  }

  /* Adds a cut to a conversation's cuts; overlapping cuts in the same part become one. Returns new cuts. */
  function addPartCut(cc, node, part, start, end) {
    var list = (cc.parts || []).filter(function (p) { return !(p.node === node && p.part === part && p.start <= end && start <= p.end); });
    var merged = { node: node, part: part, start: start, end: end };
    (cc.parts || []).forEach(function (p) {
      if (p.node === node && p.part === part && p.start <= end && start <= p.end) { merged.start = Math.min(merged.start, p.start); merged.end = Math.max(merged.end, p.end); }
    });
    list.push(merged);
    return { leftOut: Object.assign({}, cc.leftOut || {}), parts: list };
  }

  var Core = {
    VERSION: VERSION, RECORD_FORMAT: RECORD_FORMAT, LARGE_EXPORT_BYTES: LARGE_EXPORT_BYTES, BACKUP_LINE: BACKUP_LINE, BACKUP_HOMES: BACKUP_HOMES, backupLine: backupLine, pastedFiles: pastedFiles, exportBytes: exportBytes, originalsKind: originalsKind, VOLUME_SIZES: VOLUME_SIZES, CSP: CSP, ROOT_FORK: ROOT_FORK, SAVED_LOOK: SAVED_LOOK, SAVED_MARK: SAVED_MARK,
    guessSpeakers: guessSpeakers, trimLines: trimLines, pastedChat: pastedChat, goodDay: goodDay,
    MSG_UNKNOWN: MSG_UNKNOWN, MSG_CLAUDE_LINKS: MSG_CLAUDE_LINKS, MSG_CLAUDE_PART: MSG_CLAUDE_PART, MSG_GEMINI_DATES: MSG_GEMINI_DATES, MSG_GEMINI_NONE: MSG_GEMINI_NONE, MSG_GEMINI_JSON: MSG_GEMINI_JSON, NO_REPLY: NO_REPLY, htmlToMarkdown: htmlToMarkdown, geminiTime: geminiTime, MSG_EMPTY_EXPORT: MSG_EMPTY_EXPORT,
    ReadError: ReadError, crc32: crc32, Sha256: Sha256, sha256Bytes: sha256Bytes, sha256Blob: sha256Blob,
    looksLikeZip: looksLikeZip, readZipDirectory: readZipDirectory, zipEntryBytes: zipEntryBytes, makeZip: makeZip,
    detectFormat: detectFormat, recordShape: recordShape, parseChatGPT: parseChatGPT, parseOpenWebUI: parseOpenWebUI, loadExport: loadExport,
    pathTo: pathTo, versionsOf: versionsOf, leafOf: leafOf, chooseVersion: chooseVersion, isExportVersion: isExportVersion,
    forksOf: forksOf, forksFromLeaf: forksFromLeaf,
    keptPath: keptPath, keptMessages: keptMessages, pathTimes: pathTimes, summarise: summarise, hasWords: hasWords,
    fmtDate: fmtDate, fmtDateTime: fmtDateTime, dateRange: dateRange, fmtNum: fmtNum,
    // in the page's language, for the screen and the files a person reads; the ones without Shown stand in the volumes
    fmtDateShown: fmtDateShown, fmtDateTimeShown: fmtDateTimeShown, dateRangeShown: dateRangeShown, speakerShown: speakerShown, nonTextShown: nonTextShown, kindShown: kindShown, kindCountShown: kindCountShown,
    partLabelShown: partLabelShown, partOfShown: partOfShown, blockLabelShown: blockLabelShown, titleShown: titleShown, noteShown: noteShown, namesShown: namesShown, segmentShown: segmentShown,
    localZone: localZone, validZone: validZone,
    speakerLabel: speakerLabel, nonTextLine: nonTextLine, locatorLine: locatorLine,
    messageSegments: messageSegments, segmentsText: segmentsText, embeddedBlocks: embeddedBlocks, blockLabel: blockLabel,
    makeLibrary: makeLibrary, countLibrary: countLibrary, splitParts: splitParts, joinParts: joinParts, makeTail: makeTail,
    makeOpenWebUI: makeOpenWebUI, libraryItems: libraryItems, makeNook: makeNook, movingInCounts: movingInCounts, cleanMovingIn: cleanMovingIn, tailCount: tailCount,
    packagePlan: packagePlan, homeFilesFor: homeFilesFor, stepsText: stepsText, OWUI_TRIED: OWUI_TRIED, tooLongLine: tooLongLine, ownTooLongLine: ownTooLongLine, NOOK_CONSOLE_MAX: NOOK_CONSOLE_MAX, nookConsoleOver: nookConsoleOver, nookConsoleFile: nookConsoleFile, NOOK_READ_MAX: NOOK_READ_MAX, CHATGPT_WHERE: CHATGPT_WHERE, CHATGPT_PHONE: CHATGPT_PHONE, CHATGPT_SIZES: CHATGPT_SIZES, CHATGPT_REPLACES: CHATGPT_REPLACES, CHATGPT_NEW: CHATGPT_NEW, NOOK_OPEN_PATH: NOOK_OPEN_PATH, NOOK_HIDDEN: NOOK_HIDDEN, NOOK_LINUX: NOOK_LINUX, NOOK_NOT_RELEASED: NOOK_NOT_RELEASED, HOME_FOLDERS: HOME_FOLDERS, NOT_TRIED: NOT_TRIED, NOOK_HEADER: NOOK_HEADER,
    chatContent: chatContent, TAIL_DEFAULT: TAIL_DEFAULT, TAIL_MIN: TAIL_MIN, TAIL_MAX: TAIL_MAX, listFacts: listFacts, modelCounts: modelCounts, groupsOf: groupsOf,
    groupLabel: groupLabel, matchesFilters: matchesFilters, NO_GROUP: NO_GROUP, makeBook: makeBook, makeReadMe: makeReadMe, folderFiles: folderFiles, saveFolder: saveFolder,
    readSavedFolder: readSavedFolder, readBack: readBack, restoreChoices: restoreChoices, givenNames: givenNames, sameOriginal: sameOriginal, recordedOrder: recordedOrder, addPartCut: addPartCut,
    searchText: searchText, safeName: safeName, pathKey: pathKey, ownFits: ownFits, OWN_CHAT_FILE: OWN_CHAT_FILE, PART_LIMIT: PART_LIMIT, PART_LINES: PART_LINES,
    sortForLibrary: sortForLibrary, esc: esc, utf8: utf8, utf8Bytes: utf8Bytes
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  else root.PresenceCore = Core;
})(typeof window !== 'undefined' ? window : this);
