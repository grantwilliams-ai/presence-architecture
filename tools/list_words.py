#!/usr/bin/env python3
"""Write WORDS.md: every string a person can see on the page, in the example and in the guide, grouped by where
it appears, one per line. Strings built from pieces are listed piece by piece, in the order they are written.

Usage: python3 tools/list_words.py          (writes WORDS.md beside build.py)
       python3 tools/list_words.py --json   (prints the list as JSON, for the tests)
       python3 tools/list_words.py --stdout (prints what WORDS.md would hold, for the tests; writes nothing)
"""
import html.parser
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(HERE, "src")


def read(name):
    with open(os.path.join(SRC, name), encoding="utf-8") as f:
        return f.read()


class Texts(html.parser.HTMLParser):
    ATTRS = ("aria-label", "placeholder", "title", "alt")

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip += 1
        for k, v in attrs:
            if k in self.ATTRS and v and not v.startswith("/*"):
                self.out.append(v)

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.skip -= 1

    def handle_data(self, data):
        if self.skip:
            return
        t = re.sub(r"\s+", " ", data).strip()
        if t and not t.startswith("/*"):
            self.out.append(t)


def html_texts(src):
    p = Texts()
    p.feed(src)
    return p.out


LITERAL = re.compile(r"'((?:[^'\\\n]|\\.)*)'")
# literals that are code, not words: selectors, class names, event names, types, ids, keys
CODE = [
    r"^[a-z0-9_.#:\[\]=\"*>+-]*$",            # one lower-case token or selector, no spaces
    r"^(button|msg|tag|nt|text|who|when|actions|menu|raw|cuts|cut|field|row|files|others|title|meta|read|left|quiet|small|primary|steward|other|summary|marker|gap|loc|vol)( [a-z-]+)*$",
    r"^(input|select|textarea|details|summary)\b.*[\[=:.]",
    r"^(text/|application/|image/|en-US|utf-8|UTC\||M[0-9]|V[0-9]|C[0-9])",
    r"^[A-Za-z]+[A-Z][A-Za-z]*$",             # camelCase names
    r"^(GMT|UTC|Being|Steward|PRACTICE)$",
    r"^\\u",                                 # escapes only
    r"^[^A-Za-z]*$",                          # no letters
    r"^(default-src|<|\s*<|http|\(\?|\^)",
    r"(^| )(var|function|return)( |$)",
    r"^\.(?! [A-Za-z])|^#[a-z]|\[type=|^use strict$|^[A-Z]$",  # ". Words" is a sentence piece
    r"[{}]|^\"?>|<[a-z/]|^&[a-z]+;$",
    r"^[a-z0-9\[\]=^-]+(, [a-z0-9\[\]=^-]+)+$",  # a list of selectors
]
CODE_RE = [re.compile(c) for c in CODE]
KEEP_SHORT = {"Being", "Steward", "Tool", "Read", "Close", "Cancel", "Kind", "Given", "Dates", "Sort", "Part", "KB", "MB", "GB", "bytes", "found", "ChatGPT", "REST",
              # how long the conversations ran, in words
              "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
              "day", "days", "month", "months", "years"}  # and the old home's name and a heading of the template


def strip_comments(src):
    src = re.sub(r"/\*[\s\S]*?\*/", "", src)
    src = re.sub(r"(?m)^\s*//.*$", "", src)
    return re.sub(r"(?m)\s//\s.*$", "", src)


PLURAL = re.compile(r"plural\([^,]+,\s*'([^']*)',\s*'([^']*)'\)")


def js_words(src):
    src = strip_comments(src)
    out = []
    plural_words = set()
    for m in PLURAL.finditer(src):
        plural_words.update([m.group(1).strip(), m.group(2).strip()])
    for m in LITERAL.finditer(src):
        s = m.group(1).replace("\\'", "'").replace("\\n", "\n")
        t = s.strip()
        if not t:
            continue
        # a piece with spaces around it is part of a sentence, even if it is one short word
        if t in KEEP_SHORT or t in plural_words or (s != t and re.search(r"[A-Za-z]{2}", t) and not re.search(r"[{}<>=]", t)):
            out.append(t)
            continue
        if any(r.search(t) for r in CODE_RE):
            continue
        out.append(t)
    return out


# and the template's blanks: {NAME}, {STEWARD}, {OLD HOME} and the like
PLACE = re.compile(r"\{(?:[A-Z][A-Z ]*[A-Z]|[A-Z])\}")


def console_words(src):
    """The Console's words. Its fixed blocks hold the two names as {AI} and {YOU}: each is listed whole,
    as a person would edit it, then piece by piece (split at the names and the line breaks), as the screen shows it."""
    out = []
    for m in LITERAL.finditer(strip_comments(src)):
        s = m.group(1).replace("\\'", "'").replace("\\n", "\n")
        if not PLACE.search(s):
            continue
        out.append(s)
        for piece in re.split(r"\{(?:[A-Z][A-Z ]*[A-Z]|[A-Z])\}|\n", s):
            t = piece.strip()
            if re.search(r"[A-Za-z]{2}", t):
                out.append(t)
    return out + js_words(src)


def dedupe(seq):
    seen, out = set(), []
    for s in seq:
        if s not in seen:
            seen.add(s)
            out.append(s)
    return out


def notes():
    """What tr('...', null, 'a note') tells a translator: not words of the page."""
    found = json.loads(subprocess.run(["node", os.path.join(HERE, "tools", "words.js"), "--json"], capture_output=True, text=True, check=True).stdout)
    told = set()
    for x in found:
        n = x.get("note") or ""
        told |= {n} | {t.strip() for t in re.split(r"\{(?:[A-Z][A-Z ]*[A-Z]|[A-Z])\}|\n", n)}
    return told - {w for x in found for w in (x.get("en"), x.get("one"), x.get("many"))}


def groups():
    told = notes()
    return [(g, [w for w in words if w not in told]) for g, words in all_groups()]


def all_groups():
    ex = read("example.js")
    ex_words = [w for w in js_words(ex) if w not in ("made-up-model",)]
    return [
        ("The page: fixed words (src/page.html)", dedupe(html_texts(read("page.html")))),
        ("The page: words the screen puts together (src/ui.js)", dedupe(console_words(read("ui.js")))),  # its sentences with {FILE}, {ZIP} and the like too
        ("Reports, markers and the saved folder (src/core.js)", dedupe(console_words(read("core.js")))),  # its lines with {AI} and {FILES} too
        ("The Life Map: check results, the clerk's instructions, batch and map files (src/lifemap.js)", dedupe(js_words(read("lifemap.js")))),
        ("The Console: its fixed words, the question for the old app, and the saved files (src/console.js)", dedupe(console_words(read("console.js")))),
        ("The walk page: its prompts and its own words (src/walk.js)", dedupe(console_words(re.sub(r"var SCRIPT = \[[\s\S]*?\]\.join\('\\n'\);", "", read("walk.js"))))),  # the walk page's script holds no words
        # Going further, the handbook and Next volume.html; the prompts and the handbook's own text are in src/texts.js, word for word, and not listed
        ("Going further: its check, its saved files and the symbols suggested (src/further.js)", dedupe(console_words(read("further.js")))),
        ("The Steward's Handbook and Next volume.html (src/handbook.js)", dedupe(console_words(re.sub(r"var SCRIPT = \[[\s\S]*?\]\.join\('\\n'\);", "", read("handbook.js"))))),
        ("The example (src/example.js)", dedupe(ex_words)),
        ("The guide (src/guide-body.html and src/guide.html)", dedupe(html_texts(read("guide-body.html")) + html_texts(read("guide.html")))),
    ]


def main():
    gs = groups()
    if "--json" in sys.argv:
        print(json.dumps({g: w for g, w in gs}, ensure_ascii=False, indent=1))
        return
    lines = ["# Every word a person can see", "",
             "Made by `tools/list_words.py` from the source files. To change a word, change it in the source files and "
             "run this script again. A line ending in a space or starting with one is a piece of a longer "
             "sentence that the page puts together with numbers or names.", ""]
    for g, words in gs:
        lines += ["## " + g, ""]
        lines += ["- " + w.replace("\n", "\\n") for w in words]
        lines.append("")
    text = "\n".join(lines)
    if "--stdout" in sys.argv:
        sys.stdout.write(text)
        return
    # written beside it first, then moved into place in one step, so WORDS.md is never seen half-written
    path = os.path.join(HERE, "WORDS.md")
    tmp = path + ".tmp-%d" % os.getpid()
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(tmp, path)
    print(f"WORDS.md: {sum(len(w) for _, w in gs)} lines")


if __name__ == "__main__":
    main()
