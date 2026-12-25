#!/usr/bin/env python3
"""The Kit in other languages. The English source is the only thing people edit; languages/<code>.json holds, for every English
sentence, its translation. When an English sentence changes, only that sentence is new.

  python3 tools/languages.py               how many sentences each language still misses
  python3 tools/languages.py --list es     the sentences Spanish misses, as JSON, in the order they stand
  python3 tools/languages.py --check       exit 1 when a language that is "on" misses one, or has lost a {NAME}, a mark or a tag

build.py uses this file to put the languages into the page. Three kinds of sentence:
  code    in tr('...') and trn(...) in src/*.js, found by tools/words.js. A counting sentence has one form for each of the language's
          own counting forms (Arabic six, Japanese one).
  page    a paragraph, heading or label of src/page.html, src/guide-body.html or the Handbook. Its tags are numbered: <1>words</1>, <2/>.
  paper   a line of the six prompts and of the volume prompt in src/texts.js, which the AI reads.
"""
import html
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LANGS = os.path.join(HERE, "languages")
CFG = json.load(open(os.path.join(LANGS, "languages.json"), encoding="utf-8"))["languages"]
# the counting forms of each language, as browsers name them (Intl.PluralRules)
FORMS = {"es": ["one", "many", "other"], "pt": ["one", "many", "other"], "ja": ["other"], "zh": ["other"], "ar": ["zero", "one", "two", "few", "many", "other"]}
TAG = re.compile(r"<!--.*?-->|<(/?)([a-zA-Z][a-zA-Z0-9]*)((?:\"[^\"]*\"|'[^']*'|[^>\"'])*)>", re.S)
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "path", "source", "track", "wbr"}
INLINE = {"a", "b", "bdi", "br", "cite", "code", "em", "i", "kbd", "small", "span", "strong", "sub", "sup"}
LEAVE = {"script", "style", "svg", "input", "img", "textarea"}
ATTRS = ("aria-label", "alt", "placeholder", "title")
TOKEN = re.compile(r"<(/?)(\d+)(/?)>")
SLOT = re.compile(r"\{[A-Z][A-Z0-9_ ]*\}")
# marks the page reads back, or that name a file: the same in every language
FIXED = re.compile(r"(?<![A-Za-z0-9])(?:END QUOTE|QUOTE|Locator:|V\d{3}|C\d{4}|M\d{4}|[A-Za-z0-9_)-]+\.(?:html|md|txt|json|zip))(?![A-Za-z0-9])|\[NAME\]|\[STEWARD\]|\[list\]|\[N\]")


class Stop(Exception):
    pass


class Node:
    def __init__(self, tag="", opening=""):
        self.tag, self.opening, self.closing, self.children = tag, opening, "", []

    def inner(self):
        return "".join(map(str, self.children))

    def __str__(self):
        return self.opening + self.inner() + self.closing

    def attr(self, name):
        m = re.search(r"\s" + re.escape(name) + r'="([^"]*)"', self.opening)
        return m[1] if m else ""


def parse(source, where):
    root = Node(); stack = [root]; end = 0
    while True:
        m = TAG.search(source, end)
        if not m:
            break
        if m.start() > end:
            stack[-1].children.append(source[end:m.start()])
        end = m.end(); closing, tag, attrs = m.groups()
        if tag is None:
            stack[-1].children.append(m[0])
        elif closing:
            if stack[-1].tag != tag:
                raise Stop(f"{where}: </{tag}> inside <{stack[-1].tag}>")
            stack.pop().closing = m[0]
        else:
            n = Node(tag, m[0]); stack[-1].children.append(n)
            if tag not in VOID and not attrs.rstrip().endswith("/"):
                stack.append(n)
    if len(stack) != 1:
        raise Stop(f"{where}: <{stack[-1].tag}> is never closed")
    root.children.append(source[end:])
    return root


def words_in(text):
    return bool(re.search(r"[A-Za-z]{2,}", re.sub(r"<[^>]*>|&\w+;", "", html.unescape(text))))


def tidy(text):
    return re.sub(r"\s+", " ", text)


class Page:
    """The fixed words of one piece of HTML. say(core) gives the translation of a piece, or None."""

    def __init__(self, say):
        self.say, self.n, self.found = say, 0, {}

    def told(self, text):
        lead, core, tail = re.match(r"(\s*)(.*?)(\s*)\Z", text, re.S).groups()
        core = tidy(core)
        if not words_in(core):
            return text
        to = self.say(core)
        return lead + (core if to is None else to) + tail

    def attrs(self, node):
        node.opening = re.sub(r'\s([a-z-]+)="([^"]*)"', lambda m: f' {m[1]}="{html.escape(self.told(html.unescape(m[2])))}"'
                              if m[1] in ATTRS and words_in(m[2]) else m[0], node.opening)

    def speaks(self, node):
        return any(isinstance(c, str) and not c.startswith("<!--") and words_in(c) for c in node.children)

    def turn(self, node):
        """Puts the translation into node, whose own text it is."""
        tags = []

        def flat(children):
            out = []
            for c in children:
                if isinstance(c, str):
                    out.append("" if c.startswith("<!--") else c); continue
                i = len(tags) + 1; tags.append(c)
                if c.tag in INLINE and c.closing and c.tag not in LEAVE and words_in(c.inner()):
                    self.attrs(c); out.append(f"<{i}>{flat(c.children)}</{i}>")
                else:
                    self.walk(c); out.append(f"<{i}/>")
            return "".join(out)
        told = self.told(flat(node.children))
        back = lambda m: str(tags[int(m[2]) - 1]) if m[3] else tags[int(m[2]) - 1].closing if m[1] else tags[int(m[2]) - 1].opening
        node.children = [TOKEN.sub(back, told)]

    def walk(self, node, top=False):
        """top: number every outermost node with words of its own (data-w) and keep what stands inside it."""
        mine = {}
        if node.opening:
            before = node.opening; self.attrs(node)
            if top and any(re.search(rf'\s{a}="[^"]*[A-Za-z]', before) for a in ATTRS):
                mine["attrs"] = {a: html.unescape(node.attr(a)) for a in ATTRS if node.attr(a)}
        if node.tag not in LEAVE:
            if self.speaks(node):
                self.turn(node); mine["html"] = node.inner()
            else:
                for c in node.children:
                    if isinstance(c, Node):
                        self.walk(c, top)
        if top and mine:
            self.n += 1; self.found[str(self.n)] = mine
            node.opening = re.sub(r"\s*/?>$", f' data-w="{self.n}">', node.opening)


def check(en, to, where):
    """A translation keeps every {NAME}, numbered tag and fixed mark of its English."""
    for what, rx in (("a {NAME}", SLOT), ("a numbered tag", TOKEN), ("a mark or file name", FIXED)):
        a, b = sorted(m[0].strip() for m in rx.finditer(en)), sorted(m[0].strip() for m in rx.finditer(to))
        if rx is SLOT:
            a, b = sorted(set(a)), sorted(set(b))
        if a != b:
            raise Stop(f"{where}: {what} is not as in the English: {sorted(set(a) ^ set(b))} in {to[:100]!r}")
    if en.startswith("[NAME], next is volume [N]: [file name]") and "[file name]" not in to:
        raise Stop(f"{where}: [file name] is filled in by the page here: keep it in English")
    if (re.match(r"(#+ |- |\* |\d+\. )?", en)[1] or "") != (re.match(r"(#+ |- |\* |\d+\. )?", to)[1] or ""):
        raise Stop(f"{where}: a line keeps the mark it starts with ('- ', '## ', '1. '): {to[:100]!r}")
    stack = []
    for m in TOKEN.finditer(to):
        if m[1] and (not stack or stack.pop() != m[2]):
            raise Stop(f"{where}: a numbered tag closes in the wrong place: {to[:100]!r}")
        if not m[1] and not m[3]:
            stack.append(m[2])


def check_form(x, form, to, where):
    """One counting form against its English: "one" against the English for one when that says less, the others against the English for many."""
    bare = lambda s: s.replace("{N}", "")
    try:
        check(bare(x["many"]), bare(to), where)
    except Stop:
        if form not in ("zero", "one", "two") or bare(x["one"]) == bare(x["many"]):
            raise
        check(bare(x["one"]), bare(to), where)


def read(name):
    return open(os.path.join(HERE, "src", name), encoding="utf-8").read()


def texts():
    t = read("texts.js"); a = t.index("var TEXTS = ") + len("var TEXTS = ")
    return json.JSONDecoder().raw_decode(t[a:])[0]


def body_of(page):
    a = page.index("<body>") + len("<body>"); b = page.index("<!--PACKS-->")
    return page[:a], page[a:b], page[b:]


class Language:
    """One language's memory. seen: every sentence met, in order; missing: those it does not have."""

    def __init__(self, code):
        self.code = code; path = os.path.join(LANGS, code + ".json")
        self.memory = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
        self.seen, self.missing, self.wrong = {}, [], []

    def get(self, kind, key, more=None):
        k = f"{kind}: {key}"
        if k not in self.seen:
            self.seen[k] = True
            if k not in self.memory:
                self.missing.append(dict({"key": k, "en": key}, **(more or {})))
        got = self.memory.get(k)
        return got["to"] if got else None

    def safe(self, en, to, where):
        try:
            check(en, to, f"{self.code}: {where[:70]}"); return to
        except Stop as e:
            self.wrong.append(str(e)); return None

    def page(self, where):
        def say(core):
            to = self.get("page", core, {"where": where})
            return None if to is None else self.safe(core, to, core)
        return say

    def lines(self, text, where):
        out = []
        for l in text.split("\n"):
            to = self.get("paper", l, {"where": where}) if words_in(l) and l not in ("QUOTE", "END QUOTE") else l
            out.append(l if to is None else self.safe(l, to, l) or l)
        return "\n".join(out)

    def pack(self, code_words, page_html, guide_html):
        words, c = {}, CFG[self.code]
        for x in code_words:
            where = {"where": x["file"] + (", for the AI" if x.get("paper") else "")}
            if x["kind"] == "t":
                to = self.get("code", x["key"], dict(where, en=x["en"], **({"note": x["note"]} if x.get("note") else {})))
                if to is not None and self.safe(x["en"], to, x["key"]) is not None:
                    words[x["key"]] = to
            else:
                to = self.get("code", x["key"], dict(where, one=x["one"], many=x["many"], forms=FORMS[self.code]))
                if to is not None:
                    if not isinstance(to, dict) or "other" not in to or set(to) - set(FORMS[self.code]):
                        self.wrong.append(f"{self.code}: {x['key'][:70]}: its counting forms should be {FORMS[self.code]}"); continue
                    ok = True
                    for f, s in to.items():      # {N} may be left out where the word itself says the number ("one chat", "two chats")
                        try:
                            check_form(x, f, s, f"{self.code}: {x['key'][:70]}")
                        except Stop as e:
                            self.wrong.append(str(e)); ok = False
                    if ok:
                        words[x["key"]] = to
        p = Page(self.page("the page")); root = parse(page_html, "page.html"); p.walk(root, True)
        t = texts(); hb = Page(self.page("the Handbook")); hr = parse(t["handbookBody"], "handbook"); hb.walk(hr)
        pack = {k: c[k] for k in ("group", "groupFrom", "point", "gap", "comma") if k in c}
        pack.update(lang=c["tag"], dir=c["dir"], code=self.code, words=words, page=p.found, title=self.page("the page")(TITLE) or TITLE,
                    handbookBody=str(hr), prompts={k: {w: self.lines(s, f"the prompt for the {k}, {w}") for w, s in v.items()} for k, v in t["prompts"].items()},
                    nextVolumePrompt=self.lines(t["nextVolumePrompt"], "the prompt for the next volume"))
        return pack


TITLE = "Presence Architecture Kit"


def code_words():
    out = subprocess.run(["node", os.path.join(HERE, "tools", "words.js"), "--json"], capture_output=True, text=True)
    if out.returncode:
        sys.exit(out.stderr)
    seen, all_ = set(), []
    for x in json.loads(out.stdout):
        if x["key"] not in seen:
            seen.add(x["key"]); all_.append(x)
    return all_


def page_with_guide():
    page = read("page.html").replace("/*GUIDE*/", read("guide-body.html"))
    return body_of(page)[1]


def make(codes):
    """{code: (pack, Language)} for these languages, and the page's body with its numbers (data-w)."""
    words, body = code_words(), page_with_guide(); out = {}
    for c in codes:
        l = Language(c); out[c] = (l.pack(words, body, None), l)
    p = Page(lambda core: None); root = parse(body, "page.html"); p.walk(root, True)
    return out, str(root)


def main():
    how = sys.argv[1] if len(sys.argv) > 1 else ""
    codes = [sys.argv[2]] if how == "--list" else list(CFG)
    made, _ = make(codes); bad = False
    for c, (pack, l) in made.items():
        if how == "--list":
            print(json.dumps(l.missing, ensure_ascii=False, indent=1)); return
        print(f"{CFG[c]['english']:<24}{len(l.seen):>5} sentences, {len(l.missing):>5} not translated yet, {len(l.wrong)} wrong" + ("" if CFG[c]["on"] else "   (not on)"))
        for w in l.wrong[:20]:
            print("   " + w)
        bad = bad or (CFG[c]["on"] and bool(l.missing or l.wrong))
    if how == "--check" and bad:
        sys.exit(1)


if __name__ == "__main__":
    main()
