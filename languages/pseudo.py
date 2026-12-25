#!/usr/bin/env python3
"""A made-up right-to-left language, to look at the page with: every sentence stands between marks, its counting forms are named, its names
come last. What shows without marks on the screen is a sentence the dictionary does not know.   python3 languages/pseudo.py  ->  test-output/pseudo.html"""
import json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__)); PAGE = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(PAGE, "tools")); sys.dont_write_bytecode = True
import languages as L  # noqa: E402

mark = lambda s: "«" + s + "»"
def line(s):      # a prompt's line keeps the mark it starts with
    a, b = re.match(r"(#+ |- |\* |\d+\. )?(.*)\Z", s, re.S).groups(); return (a or "") + mark(b)
class Made(L.Language):
    def __init__(self): self.code, self.seen, self.missing, self.wrong, self.memory = "ar", {}, [], [], {}
    def get(self, kind, key, more=None):
        if more and "forms" in more: return {f: line(f + ":" + (more["one"] if f == "one" else more["many"])) for f in more["forms"]}
        return line((more or {}).get("en", key))
l = Made(); body = L.page_with_guide(); pack = l.pack(L.code_words(), body, None)
page = open(os.path.join(PAGE, "dist", "presence-kit-page.html"), encoding="utf-8").read()
block = '<script type="application/json" class="pack" id="pack-ar" data-name="«العربية»" lang="ar">' + json.dumps(pack, ensure_ascii=False).replace("</", "<\\/") + "</script>\n"
page = re.sub(r'<script type="application/json" class="pack".*?</script>\n', "", page, flags=re.S)
a = page.index("<script>/* Presence Kit page: which language"); out = os.path.join(PAGE, "test-output", "pseudo.html")
os.makedirs(os.path.dirname(out), exist_ok=True); open(out, "w", encoding="utf-8").write(page[:a] + block + page[a:]); print(out, len(l.wrong), "wrong", l.wrong[:5])
