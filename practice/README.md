# Practice exports

Files to try the page with. No real person's account export is among them.

## What they hold

The 286 conversations in the two GPT-4o files below are GPT-4o's own answers, word for word. They come from the
GPT-4o data sets that Grant Williams published at https://friendsof4o.com/download/ (the GPT-4o archive and the
scripted conversations). They are answers to questions written for those collections. No one's private
conversations are here.

GPT-4o's words: We claim no rights in them. Check each maker's terms (OpenAI) before commercial or large-scale use,
including training. The rest of the license notes are in `LICENSE-WRITING.md`, at the top of this repository.

## gpt-4o-practice-chatgpt-export.zip

Shaped like a ChatGPT export: `conversations.json` (286 conversations, 1,028 messages) and `README-practice.txt`.

- 226 conversations are single answers. Each holds the record's prompt and GPT-4o's answer, word for word, the
  record's timestamp on both messages, and the record's model label as the model. The record id is at the end of
  the title in square brackets and in the extra field `practice_source`.
- 60 conversations are multi-turn conversations, picked across dates and lengths. Role A is the scripted human
  side of the original collection, not a real person; role B is GPT-4o. The data set records a time only for
  GPT-4o's turns, so the other side's messages have no time (null). The source conversation id is at the end of
  the title and in `practice_source`.

Every text was copied byte for byte from the published records and checked against their SHA-256 when the files
were made.

## gpt-4o-practice-openwebui-export.json

The same 286 conversations in the Open WebUI chat export shape (a list of chats with `chat.history`). Times are
whole seconds, as Open WebUI writes them.

## practice-made-up-chatgpt-export.zip and practice-made-up-openwebui-export.json

Nine made-up conversations, each titled `PRACTICE (made-up)`. Every word in them is invented filler; none of it is
GPT-4o's or anyone's real conversation. They test: a regenerated reply, an edited message, a hidden system message
with tool traffic (in Open WebUI: folded reasoning and tool-call blocks), a picture, messages with no time, one very
long message (longer than the largest volume), an empty conversation, unusual characters (emoji, right-to-left text,
alchemical symbols such as 🜂), and (Open WebUI) a flat message list shorter than the real tree. The ChatGPT
ZIP splits the list into `conversations-000.json` and `conversations-001.json` and also holds a 1-pixel picture and
`README-practice.txt`.

## practice-made-up-claude-export.zip and practice-made-up-grok-export.zip

Made by `tools/make_practice_claude_grok.py`, which reads nothing else on the computer. Every word is invented filler.
The shapes follow real exports (Claude, May to December 2026; Grok, May to October 2026). They test: a reply made again,
an edited message, thinking, a tool that writes a file, a long paste with no name, a named file and a picture, a voice
note, messages that come empty, Grok's two spellings of the sender, a named project, and a first message whose parent
is not in the file.

## practice-made-up-gemini-takeout-older.zip and practice-made-up-gemini-takeout-newer.zip

Two made-up Google Takeout downloads of one account, made by `tools/make_practice_gemini.py`. Every word is invented
filler. They test: a long list with no chats marked, a Gem and a notebook, prompts and replies only the older download
holds, a reply neither holds, the same moment written in two offsets, the same words sent twice, attached files, and
replies with a list, a table, code and a quotation.

## practice-made-up-kimi-page.txt

A made-up chat laid out as a Kimi page is when it is copied whole: "Edit, Copy, Share" under each of the person's messages, and
nothing where a reply ends. Every word is invented filler.

## manifest.json

The counts the tests check against: conversations, messages by role, conversations with branches, model names,
the record ids, and the expected paths for the made-up branches.

## The test samples

`tests/fixtures/` holds sample Life Maps, Codexes and Volume Indexes that AI models wrote from this practice
history (the made-up names Wren and Ana). They quote GPT-4o's words, and the same note about GPT-4o's words applies.
