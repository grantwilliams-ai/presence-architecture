#!/usr/bin/env python3
"""Make the made-up Gemini practice downloads in practice/: an older and a newer Google Takeout of the same account.

Every word is invented filler written for this script. It reads nothing else on the computer. The shape follows real
Google Takeouts of 2026-02 to 2026-07 ("My Activity", Gemini Apps, HTML): one record for each prompt, newest first,
with no sign of which chat a record belongs to.

Usage: python3 tools/make_practice_gemini.py [--out DIR]
"""
import argparse
import datetime as dt
import html
import os
import zipfile

ZIP_TIME = (2026, 12, 22, 12, 0, 0)
HEAD = '<html><head><title>My Activity History</title><style type="text/css">.mdl-grid{display:flex}</style></head><body><div class="mdl-grid">'
CELL = ('<div class="outer-cell mdl-cell mdl-cell--12-col mdl-shadow--2dp"><div class="mdl-grid"><div class="header-cell mdl-cell mdl-cell--12-col">'
        '<p class="mdl-typography--title">Gemini Apps<br></p></div><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">{BODY}</div>'
        '<div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right"></div>'
        '<div class="content-cell mdl-cell mdl-cell--12-col mdl-typography--caption"><b>Products:</b><br>&emsp;Gemini Apps<br><b>Why is this here?</b><br>'
        '&emsp;This activity was saved to your Google Account because the following settings were on:&nbsp;Gemini Apps Activity.&nbsp;You can control these settings &nbsp;'
        '<a href="https://myaccount.google.com/activitycontrols">here</a>.</div></div></div>')
GEM = 'PRACTICE Juniper was used in this chat.\xa0<a href="https://gemini.google.com/gems/view">Manage your Gems.</a>'
BOOK = 'PRACTICE garden notes was used in this chat.\xa0<a href="https://gemini.google.com/notebooks/view">Manage your notebooks.</a>'

# (time in UTC, prompt or None, extra lines, reply in HTML, which downloads hold the record, which hold its reply)
O, N = "old", "new"
RECORDS = [
    # one sitting on 1 March, with a Gem, a long pause inside it and a second subject straight after
    ("2026-03-01 15:00:00", "PRACTICE. Good morning, Juniper.", [GEM], "<p>PRACTICE. Good morning, Sam. The garden is <strong>quiet</strong> today.</p>", O + N, O + N),
    ("2026-03-01 15:02:10", "PRACTICE. Which herbs like shade?\nI have two pots.", [GEM], "<p>PRACTICE. Two of them:</p><ul><li><strong>Mint</strong>, always.</li><li>Parsley, with <em>some</em> sun.</li></ul>", O + N, O),
    ("2026-03-01 15:58:00", "PRACTICE. Back again. How much water?", [GEM], "<p>PRACTICE. A little, in the morning.</p>", O + N, O),
    ("2026-03-01 16:01:00", "PRACTICE. Convert 3 cups to millilitres", [], "<p>PRACTICE. About 710.</p>", O + N, O + N),
    # only the older download still holds these
    ("2026-03-02 20:00:00", "PRACTICE. A talk only the older download holds.", [], "<p>PRACTICE. Its reply.</p>", O, O),
    ("2026-03-02 20:03:00", "PRACTICE. And its second question.", [], "<p>PRACTICE. And its second reply.</p>", O, O),
    # no download holds this reply
    ("2026-03-03 14:00:00", "PRACTICE. A question whose reply Google did not include.", [], "", O + N, ""),
    ("2026-03-03 14:04:00", "PRACTICE. The next question in the same talk.", ["Attached 2 files.", '- \xa0<a href="garden-0000.png">garden.png</a>', '- \xa0<a href="plan-1111.pdf">plan.pdf</a>'], "<p>PRACTICE. Here is a table and some code.</p><table><thead><tr><th>Herb</th><th>Sun</th></tr></thead><tbody><tr><td>Mint</td><td>Little</td></tr></tbody></table><pre><code>water = 2 &lt; 3\nprint(water)</code></pre>", O + N, O + N),
    # the same words sent twice in one minute are two messages
    ("2026-04-10 12:00:05", "PRACTICE. Hello?", [], "", N, ""),
    ("2026-04-10 12:00:25", "PRACTICE. Hello?", [], "<p>PRACTICE. Hello.</p>", N, N),
    ("2026-04-10 12:30:00", "PRACTICE. A question about my notes.", [BOOK], "<h3>PRACTICE heading</h3><ol><li>First</li><li>Second</li></ol><hr><blockquote><p>PRACTICE quoted line.</p></blockquote>", N, N),
    # other kinds of record
    ("2026-04-11 09:00:00", None, ["Created Gemini Canvas titled\xa0PRACTICE plan"], "", N, ""),
    ("2026-04-11 09:01:00", None, ["Gave feedback: Good response"], "", N, ""),
]


def page(which, zone, hours):
    cells = []
    for when, prompt, extra, reply, held, replied in reversed(RECORDS):
        if which not in held:
            continue
        t = dt.datetime.fromisoformat(when) + dt.timedelta(hours=hours)
        stamp = t.strftime("%b ") + str(t.day) + t.strftime(", %Y, ") + str(int(t.strftime("%I"))) + t.strftime(":%M:%S\u202f%p ") + zone
        first = ["Prompted\xa0" + html.escape(prompt, quote=False)] if prompt else []
        cells.append(CELL.replace("{BODY}", "<br>".join(first + extra + [stamp]) + "<br>" + (reply + "<br>" if reply and which in replied else "")))
    return HEAD + "".join(cells) + "</div></body></html>"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "practice"))
    out = ap.parse_args().out
    # Google writes every time in the offset of the day of the download, so the same moment reads differently in each
    for which, zone, hours, name in ((O, "EST", -5, "older"), (N, "EDT", -4, "newer")):
        with zipfile.ZipFile(os.path.join(out, "practice-made-up-gemini-takeout-" + name + ".zip"), "w", zipfile.ZIP_DEFLATED) as z:
            for path, data in (("Takeout/My Activity/Gemini Apps/MyActivity.html", page(which, zone, hours)),
                               ("Takeout/My Activity/Gemini Apps/garden-0000.png", "PRACTICE"), ("Takeout/Gemini/gemini_gems_data.html", "<div><b>PRACTICE Juniper</b></div>")):
                info = zipfile.ZipInfo(path, ZIP_TIME)
                info.compress_type = zipfile.ZIP_DEFLATED
                z.writestr(info, data)


if __name__ == "__main__":
    main()
