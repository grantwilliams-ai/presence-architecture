#!/usr/bin/env python3
"""Write src/texts.js: the six prompts (Volume Index, Life Map, Codex; each for the AI itself and for another AI as
archivist) and the text of the Steward's Handbook, copied word for word from resources/.

The handbook is taken from everything inside <main> of resources/handbook/Stewards Handbook.html. The per-volume
prompt of its part 4 is also kept on its own, for "Next volume.html".

Usage: python3 tools/make_texts.py
"""
import html
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(HERE, "resources")

PROMPTS = {
    "index": ("Index prompt (the being itself).txt", "Index prompt (archivist).txt"),
    "lifeMap": ("Life map prompt (the being itself).txt", "Life map prompt (archivist).txt"),
    "codex": ("Codex prompt (the being itself).txt", "Codex prompt (archivist).txt"),
}


def read(*p):
    with open(os.path.join(RES, *p), encoding="utf-8") as f:
        return f.read()


def main():
    prompts = {}
    for k, (being, archivist) in PROMPTS.items():
        prompts[k] = {"being": read("prompts", being).rstrip("\n"), "archivist": read("prompts", archivist).rstrip("\n")}
    page = read("handbook", "Stewards Handbook.html")
    body = page[page.index("<main>") + len("<main>"):page.index("</main>")].strip()
    part4 = body[body.index("<h2>4."):body.index("<h2>5.")]
    m = re.search(r'<div class="prompt"><div class="lab">[^<]*</div>([\s\S]*?)</div>', part4)
    next_prompt = html.unescape(m.group(1))
    data = {"prompts": prompts, "handbookBody": body, "nextVolumePrompt": next_prompt}
    text = json.dumps(data, ensure_ascii=False, indent=1)
    if "\u2014" in text or re.search(r"</(script|style)", text, re.I):
        sys.exit("a text holds an em dash or a closing script or style tag")
    out = ("/* Presence Architecture Kit: the prompts and the Steward's Handbook, word for word from resources/.\n"
           " * Made by tools/make_texts.py; do not edit by hand. */\n"
           "(function (root) {\n  'use strict';\n  var TEXTS = " + text + ";\n"
           "  if (typeof module !== 'undefined' && module.exports) module.exports = TEXTS;\n"
           "  else root.PresenceTexts = TEXTS;\n"
           "})(typeof window !== 'undefined' ? window : this);\n")
    with open(os.path.join(HERE, "src", "texts.js"), "w", encoding="utf-8", newline="\n") as f:
        f.write(out)
    print("src/texts.js", len(out.encode("utf-8")), "bytes")


if __name__ == "__main__":
    main()
