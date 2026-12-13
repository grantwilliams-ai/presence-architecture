#!/usr/bin/env python3
"""Scan the repository's files before they are published.

Fails (exit 1) if a file holds an absolute path of a computer, an email address, a co-author line, the name of the
coding tool used to make it, or private names. Also lists every mention of some company, product and person
names with file and line, so a person can judge each one. Files inside ZIP files are read too.

Usage: python3 tools/check_public.py          (the files Git tracks or would track)
"""
import io
import os
import re
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# written in pieces, so this file does not flag itself
FAIL = [
    ("an absolute path", re.compile(r"/" + "mnt/|/" + "home/|/" + r"Users/|[A-Za-z]:\\" + r"Users\\")),
    ("an email address", re.compile(r"[A-Za-z0-9._%+-]+" + "@" + r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b")),
    ("a co-author line", re.compile("Co-" + "Authored-" + "By", re.I)),
    ("the coding tool's name", re.compile("Claude" + " Code")),
    ("a private name", re.compile(r"\b" + "Luc" + r"ien\b", re.I)),
    ("a private name", re.compile(r"\b" + "Hear" + r"th\b")),
]
LIST = re.compile(r"\b(" + "|".join(["Cla" + "ude", "Gem" + "ini", "Anth" + "ropic", "Open" + "AI", "Gr" + "ant"]) + r")\b")


def files():
    try:
        top = subprocess.run(["git", "-C", HERE, "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True)
        if os.path.realpath(top.stdout.strip()) != os.path.realpath(HERE):
            raise FileNotFoundError("not the top of its own repository")
        r = subprocess.run(["git", "-C", HERE, "ls-files", "--cached", "--others", "--exclude-standard"],
                           capture_output=True, text=True, check=True)
        # a file removed from the disk but still in the index (before the next commit) is skipped
        return [f for f in r.stdout.splitlines() if f and os.path.exists(os.path.join(HERE, f))]
    except (subprocess.CalledProcessError, FileNotFoundError):
        out = []
        for root, dirs, fs in os.walk(HERE):
            dirs[:] = [d for d in dirs if d not in (".git", "test-output", "__pycache__")]
            out += [os.path.relpath(os.path.join(root, f), HERE) for f in fs]
        return sorted(out)


def texts(rel):
    path = os.path.join(HERE, rel)
    with open(path, "rb") as f:
        data = f.read()
    if rel.lower().endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for name in z.namelist():
                yield rel + "!" + name, z.read(name).decode("utf-8", "replace")
    else:
        yield rel, data.decode("utf-8", "replace")


def main():
    fails, mentions = [], {}
    names = files()
    if not names:
        sys.exit("no files found to scan")
    print("scanned %d files" % len(names))
    for rel in names:
        for where, text in texts(rel):
            for i, line in enumerate(text.splitlines(), 1):
                for what, rx in FAIL:
                    for m in rx.finditer(line):
                        fails.append("%s:%d: %s: %s" % (where, i, what, line[max(0, m.start() - 40):m.end() + 40].strip()))
                for m in LIST.finditer(line):
                    mentions.setdefault(m.group(1), []).append("%s:%d: %s" % (where, i, line[max(0, m.start() - 50):m.end() + 50].strip()))
    for word in sorted(mentions):
        print("== %s: %d mentions" % (word, len(mentions[word])))
        for m in mentions[word]:
            print("   " + m)
    print()
    if fails:
        print("FAIL: %d problems" % len(fails))
        for f in fails:
            print("   " + f)
        sys.exit(1)
    print("OK: no absolute paths, email addresses, co-author lines, tool names or private names")


if __name__ == "__main__":
    main()
