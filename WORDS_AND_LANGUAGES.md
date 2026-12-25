# The Kit's words, and other languages: how the source is written

English is the source. Every sentence a person can see, on the screen or in a file the page makes, stands in the source as one whole
sentence inside `tr('...')`, or `trn(count, '...', '...')` when it counts. `src/words.js` explains both. A page for another language is the same
page with a dictionary put in by `build.py`; a sentence the dictionary lacks shows in English. With no dictionary, nothing changes.

## Rules for the source

1. **Whole sentences.** Never join one from pieces. `'Saved in ' + name + '.'` becomes `tr('Saved in {FILE}.', { FILE: name })`.
2. **Counts.** `plural(k, 'chat', 'chats')` alone becomes `trn(k, '{N} chat', '{N} chats')`. When the sentence has one count, count the whole
   sentence: `trn(k, '{N} chat is saved.', '{N} chats are saved.')`. With two counts, fill one in: `{CHATS}` from its own `trn`.
   `{N}` is already written out with separators. Any other number: `W.num(x)`; with decimals `W.dec(x, 1)`.
3. **Optional parts.** If a line has parts that come and go, make each a sentence of its own and put them together with `W.gather([a, b, null])`.
   When a part sits inside a sentence, write the whole sentence once for each case. Two or three cases in full are better than a clever one.
4. **Lists.** `W.list(items)` is "a, b and c"; `W.commas(items)` is "a, b, c".
5. **The first argument is one plain literal** (`node tools/words.js` stops otherwise). No `+`, no variable, no template string.
6. **Names in {CAPITALS}** that tell a translator what goes there: {AI}, {FILE}, {SIZE}, {DATE}. Keep a constant's present names.
7. **Tags stay outside**: `'<p>' + esc(tr('...')) + '</p>'`. If a link stands inside a sentence, `{LINK}` is filled in after escaping.
8. **One English word, two meanings** ("Read" on a button, "Read" as a past tense): give a note, `tr('Read', null, 'button: open this chat')`.
9. **Never in tr:** file and folder names (`Library/`, `Console.md`, `Steps.txt`, `For Open WebUI/`), `QUOTE`, `END QUOTE`, `Locator:`, the numbers V001 C0001
   M0001, ids, class names, event names, keys and values stored in `kit-record.json`, `console.json`, `passport.json` or `going-further.json`,
   words of the export that are read (a role, a type), words of the person or the AI, and `PRACTICE` texts in tests. A file name inside a
   sentence is filled in or stands in the English as it is.
10. **Stored words.** If a word is stored in a saved folder and shown later, what is stored stays exactly as it is, and the showing looks it up:
    `var KIND_SHOWN = { gem: tr('Gem'), ... }`. A folder saved by any language must open in any other.
11. **Never read the screen back in English.** Code that compares `textContent` with a literal compares with the same constant instead.
12. Internal errors that only a programmer sees need no `tr`. Errors shown to a person do.
13. Dates written 2026-12-25 stay so everywhere. "December 2026" comes from `W.monthYear(y, m)`.

14. **Two readers.** `tr`/`trn`: what the person reads (screens, Steps, Read me, Walk.html's buttons, "Where each line came from"). `ptr`/`ptrn`: what the
    AI reads (the Console, the Passport, first-evening words, prompts, questions to copy into a chat). They may be in two languages. In a file that
    needs both, the top line reads `..., tr = W.tr, trn = W.trn, P = W.paper, ptr = P.tr, ptrn = P.trn;`, and dates, lists and numbers in a paper use `P.`.
15. **The Library's volumes are the same, byte for byte, in every language.** Headings count toward a volume's size: a longer word could move a message to
    another volume and change its Locator. So everything the page writes into `volume-*.md`, `00_CATALOG.md`, the index and `Tail.md` stays in English,
    outside `tr`. `Library.html`, which people read, is translated, from words of its own.

## Checks

- `bash tools/test.sh`: every node check, side by side.
- `node tools/words.js`: every sentence is found; `--left ui.js` lists the literals outside `tr`, to look through by eye.
- `node tools/walk_through.js --write FILE` before a change to the code, `--same FILE` after: the English is the same, word for word.
- `node tools/walk_through.js --marks`: walks through the page with every sentence in marks and lists what is still outside them.

## The Nook's words

The Nook is not released yet, and its steps here can still change. They stand outside `tr`, in English: in `src/core.js` the whole
Nook branch of `stepsText` and `NOOK_NOT_RELEASED`, `NOOK_LINUX`, `NOOK_OPEN_PATH`, `NOOK_HIDDEN`, `NOOK_COPY_*`; in `src/console.js` `HISTORY_NOOK`;
in `src/walk.js` the `NOOK_VOLUME*` prompts; in `src/page.html` the two "not released yet" notes.

The Nook itself is in English only: its button names ("Move in from another app", "Choose a folder") and folder names stay in
English in every language of the Kit, with the reader's language in brackets where that helps.
