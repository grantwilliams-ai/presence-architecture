# The Kit's languages

The page is one offline file that holds every language. English is the source: people change English sentences in `src/`, and only those
sentences are translated again.

- `languages.json`: the languages, which are on, and how each writes numbers.
- `es.json`, `pt.json`, `ja.json`, `zh.json`, `ar.json`: for each English sentence, its translation (`to`), who made it and when.
- `GUIDE.md`: what a translator follows.
- `pseudo.py`: a made-up language written from right to left, to look at the page with.

To help with a language, edit its file, for example `es.json`: change the words in `to`, and leave everything else as it is.

## When something in English changes

1. Change the sentence in `src/`. Run `python3 tools/languages.py`: it says how many sentences each language now misses.
2. `python3 tools/languages.py --list es` lists the ones Spanish misses. Put each into `languages/es.json` under its `key`, as
   `{"en": "the English", "to": "the translation", "by": "who made it", "day": "2026-12-25"}`. A sentence that counts has `one`, `many` and `forms` in
   the list: its `en` is the two English sentences with ` || ` between them, and its `to` has one sentence for each form, as `{"one": "...", "other": "..."}`.
3. Let a second reader compare it with the English.
4. `python3 tools/languages.py --check`, then `python3 build.py`.

Until step 4 a changed sentence shows in English; everything else stays translated. A one-word repair in one language: edit its `to` in `languages/es.json`
and build again. Nothing else has to be touched.

## What stays the same in every language

File and folder names; the volumes, catalog, index and tail (`Library/*.md`), byte for byte; `kit-record.json` and the other files programs read;
QUOTE, END QUOTE, `Locator:` and the V, C and M numbers. So a folder saved in one language opens in any other. `Library.html`, Steps, Read me, the walk
and the Handbook are written in the language of the page. The Console, the Passport and the prompts are written in the AI's language, which the person chooses.

## A new language

Add it to `languages.json` (off) and its counting forms to FORMS in `tools/languages.py`; write its file as in steps 2 and 3 above; build with
`python3 build.py --all`; look at every screen; then set `"on": true`.
