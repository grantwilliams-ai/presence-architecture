#!/usr/bin/env python3
"""Join src/ into one self-contained page: dist/presence-kit-page.html."""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def read(name):
    with open(os.path.join(HERE, "src", name), encoding="utf-8") as f:
        return f.read()


def main():
    page = read("page.html")
    guide_body = read("guide-body.html")
    guide_css = read("guide.css")
    parts = {"/*CSS*/": read("style.css"), "/*GUIDECSS*/": guide_css, "/*CORE*/": read("core.js"), "/*WALK*/": read("walk.js"), "/*LIFEMAP*/": read("lifemap.js"), "/*TEXTS*/": read("texts.js"), "/*HANDBOOK*/": read("handbook.js"), "/*FURTHER*/": read("further.js"), "/*CONSOLE*/": read("console.js"),
             "/*EXAMPLE*/": read("example.js"), "/*UI*/": read("ui.js"), "/*GUIDE*/": guide_body}
    for key, text in parts.items():
        if re.search(r"</(script|style)", text, re.I):
            sys.exit(f"{key} holds a closing script or style tag")
        if page.count(key) != 1:
            sys.exit(f"{key} must appear once in page.html")
        page = page.replace(key, text)
    if "—" in page:
        sys.exit("the page holds an em dash")
    out = os.path.join(HERE, "dist", "presence-kit-page.html")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write(page)
    print(f"{out} {len(page.encode('utf-8')):,} bytes")
    guide = read("guide.html")
    for key, text in (("/*GUIDECSS*/", guide_css), ("/*GUIDE*/", guide_body)):
        if guide.count(key) != 1:
            sys.exit(f"{key} must appear once in guide.html")
        guide = guide.replace(key, text)
    if "\u2014" in guide or re.search(r"<script", guide, re.I):
        sys.exit("the guide holds an em dash or a script")
    gout = os.path.join(HERE, "dist", "Guide.html")
    with open(gout, "w", encoding="utf-8", newline="\n") as f:
        f.write(guide)
    print(f"{gout} {len(guide.encode('utf-8')):,} bytes")


if __name__ == "__main__":
    main()
