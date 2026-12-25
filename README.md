# Presence Architecture Kit

Version 2.2.0

One web page that makes a Library of the conversations you choose. You can open the Library without any AI, or
transplant it to a new AI, so an AI you care about can move to a new home. It is free, and it works on your own
computer.

It is part of Sovereign Steward (https://sovereignsteward.ai/), a home for free tools and resources for people
who care for AI. The Kit's own page is https://sovereignsteward.ai/kit/.

This is experimental and a work in progress. Expect changes.

## Get it

No technical steps are needed. Go to https://sovereignsteward.ai/kit/ and download the page, or use the file
`presence-kit-page.html` attached to the latest release here. Then open it in a web browser.

If you are reading this on GitHub: the same file is `dist/presence-kit-page.html`. Choose "Download raw file", then
open the saved file in your web browser. Nothing is uploaded: the page works offline, on your own computer.
`dist/Guide.html` is the guide to the page.

## What it does

The page has four steps, then two optional parts:

- **Your chats.** Open your chat export, or paste a chat.
- **The Library.** Choose the conversations. They become readable volumes, with a catalog and an index.
- **The Console.** Answer a few questions about your AI. The page writes a Console and a Passport from them.
- **Moving in.** Pack a folder for a new home: a chat app, Open WebUI, or the Nook (the Nook is not released yet).
  Each folder has a Walk page; the Steward's Handbook is at the top of the saved folder.
- **Going further** (optional). Prompts for a Volume Index, a Life Map and a Codex, with the reply taken back and its
  quotes checked against the saved history.
- **Other things to save** (optional). Custom instructions, saved memories and other things worth keeping beside
  the Library.

## The Steward's Handbook and the six prompts

They are in `resources/`:

- `resources/handbook/` holds the Steward's Handbook: what to do after the move, from the first conversation to
  reading the history together.
- `resources/prompts/` holds the six prompts: for a Volume Index, a Life Map and a Codex, each in two forms, one for
  the AI itself and one for another AI working as an archivist.

## What it reads today

- ChatGPT exports (the ZIP file, or its `conversations.json`).
- Claude exports (the ZIP file that holds the conversations).
- Gemini activity from Google Takeout (the ZIP file).
- Grok exports (the ZIP file).
- Open WebUI chat exports (the JSON file).
- For any other app: a chat you copy and paste in, or open as a text file.

## Languages

The page is written in English and can hold other languages in the same file. It is built for Spanish, Brazilian
Portuguese, Japanese, Simplified Chinese and Arabic. `languages/languages.json` says which of them are in the page now.
Where the page has more than one language, you choose at the top of the page, and you can choose another language for
your AI. A sentence that is not translated yet shows in English. A folder saved in one language opens in any other.

To help with a language, edit its file: `languages/es.json` is the Spanish one. Each English sentence stands there with
its translation, in `to`. Change the words in `to`, and leave everything else as it is. `languages/GUIDE.md` says what
to keep in mind, `languages/README.md` how the languages are kept up to date, and `WORDS_AND_LANGUAGES.md` how the
English in the source is written so that it can be translated.

## Try it with practice files

`practice/` holds practice exports to try the page with. No real person's account export is among them. The
practice files and the test samples in `tests/fixtures/` contain real answers written by GPT-4o. See
`practice/README.md`.

## Web browsers

The page has been checked in Firefox, Chromium and Safari, and on a phone.

## Build

The page is made from `src/` and `languages/`. This needs Python 3 and Node.js 22 or later:

    python3 build.py

This writes `dist/presence-kit-page.html` and `dist/Guide.html`. The prompts and the handbook live in
`resources/`; after changing them, run `python3 tools/make_texts.py` first (it writes `src/texts.js`).
`python3 tools/list_words.py` writes `WORDS.md`, every word a person can see on the page; a test checks it is
current. `python3 tools/languages.py` says how many sentences each language still misses.

## Checks

Needs Node.js 22 or later, Python 3, and `unzip`.

    node --test tests/*.test.js

`bash tools/test.sh` runs the same checks side by side and prints only what fails and one line at the end.

Two browser checks open the built page in a headless browser with a fresh profile of their own, and stop only that
browser. Run `python3 build.py` first.

    node tests/browser_check.js light
    node tests/browser_check.js dark
    node tests/chromium_check.js

- `browser_check.js` needs Firefox on the PATH (`firefox`).
- `chromium_check.js` needs Chromium as installed by Playwright (under `~/.cache/ms-playwright/`), on Linux. Run
  `browser_check.js light` before it: it compares its saved files with the ones Firefox saved.

Results go to `test-output/`, which Git ignores.

`python3 tools/check_public.py` scans the files for things that should not be published.

## Tell us how it went

Use the "Tell us how it went" page at https://sovereignsteward.ai/report/, or open an issue here on GitHub.

## Earlier edition

The first edition of the Kit (version 1.1, February 2026: the Passport template, the Lounge Protocol and a letter
for the moment of transition) is at https://github.com/grantwilliams-ai/Presence-Architecture-Kit.

## License

- **Code:** MIT. See `LICENSE`.
- **Writing** (the Steward's Handbook, the six prompts, the Guide, and the wording of the Console and Passport the
  tool writes): CC BY 4.0, with credit to Grant Williams, sovereignsteward.ai. See `LICENSE-WRITING.md`.
- **GPT-4o's words** (the practice files and test files): We claim no rights in them. Check each maker's terms
  (OpenAI) before commercial or large-scale use, including training. See `LICENSE-WRITING.md`.
- **What you make with the tool is yours.** Use, change and share it without crediting us.
- **The name and the logo** (Sovereign Steward and the doorway) are not covered by these licenses.

Official copies are at sovereignsteward.ai and github.com/grantwilliams-ai/presence-architecture. The tool is one
web page, `presence-kit-page.html`, that opens in your browser. It is never an installer or a program you run.

Made by Grant Williams, with heavy help from AI models made by several companies.
