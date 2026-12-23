#!/usr/bin/env python3
"""Make the made-up Claude and Grok practice exports in practice/.

Every word is invented filler written for this script. It reads nothing else on the computer. The shapes follow real
exports: Claude's of 2026-05 to 2026-12, Grok's of 2026-05 to 2026-10.

Usage: python3 tools/make_practice_claude_grok.py [--out DIR]
"""
import argparse
import datetime as dt
import json
import os
import uuid
import zipfile

NS = uuid.UUID("0d5f0a3e-6b0e-4b53-9d5e-2f4c1f3a7b90")
ROOT = "00000000-0000-4000-8000-000000000000"
ZIP_TIME = (2026, 12, 22, 12, 0, 0)
START = dt.datetime(2026, 3, 1, 15, 0, tzinfo=dt.timezone.utc)


def uid(*parts):
    return str(uuid.uuid5(NS, "/".join(map(str, parts))))


def iso(minute):
    return (START + dt.timedelta(minutes=minute)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def write_zip(path, files):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files:
            info = zipfile.ZipInfo(name, ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, json.dumps(data, ensure_ascii=False, indent=1) + "\n")


# ------------------------------------------------------------------------------------------------ Claude
def text(t):
    return {"type": "text", "text": t, "citations": []}


def cmsg(conv, key, parent, sender, minute, content, plain=None, attachments=(), files=()):
    return {"uuid": uid(conv, key), "text": plain if plain is not None else "\n\n".join(b.get("text", "") for b in content if b["type"] == "text"),
            "content": content, "sender": sender, "created_at": iso(minute), "updated_at": iso(minute),
            "attachments": list(attachments), "files": list(files),
            "parent_message_uuid": uid(conv, parent) if parent else ROOT}


def cconv(key, name, minute, messages):
    return {"uuid": uid(key), "name": name, "summary": "", "created_at": iso(minute), "updated_at": iso(minute + 60),
            "account": {"uuid": uid("account")}, "chat_messages": messages}


def claude():
    g, t, e = "c-garden", "c-tools", "c-empty"
    pasted = "PRACTICE pasted letter, line one.\nLine two, with a symbol \U0001F702.\nLine three."
    return [
        cconv(g, "PRACTICE (made-up) Garden talk", 0, [
            cmsg(g, "h1", None, "human", 0, [text("PRACTICE. Which herbs like shade?")]),
            cmsg(g, "a1-first", "h1", "assistant", 1, [{"type": "thinking", "thinking": "PRACTICE first thought."}, text("PRACTICE. Mint does. This is the first reply.")]),
            cmsg(g, "a1-again", "h1", "assistant", 2, [{"type": "thinking", "thinking": "PRACTICE second thought."}, text("PRACTICE. Mint and parsley do. This is the reply made again.")]),
            cmsg(g, "h2-old", "a1-again", "human", 3, [text("PRACTICE. The question before it was edited.")]),
            cmsg(g, "a2-old", "h2-old", "assistant", 4, [text("PRACTICE. The reply to the question before it was edited.")]),
            cmsg(g, "h2", "a1-again", "human", 5, [text("PRACTICE. The edited question: how much water?")]),
            cmsg(g, "a2", "h2", "assistant", 6, [text("PRACTICE. A little, in the morning.")]),
        ]),
        cconv(t, "PRACTICE (made-up) Files and tools", 100, [
            # a long paste arrives as an attachment with no name, here with no other words
            cmsg(t, "h1", None, "human", 100, [], attachments=[{"file_name": "", "file_size": len(pasted), "file_type": "txt", "extracted_content": pasted}]),
            # the short text beside the blocks holds the app's filler; the blocks hold the words
            cmsg(t, "a1", "h1", "assistant", 101, [
                {"type": "thinking", "thinking": "PRACTICE thought before the tool."},
                text("PRACTICE. Words before the tool."),
                {"type": "tool_use", "name": "create_file", "input": {"path": "poem.md", "file_text": "PRACTICE poem\nin two lines"}},
                {"type": "tool_result", "name": "create_file", "content": [{"type": "text", "text": "PRACTICE result: saved."}], "is_error": False},
                {"type": "token_budget"},
                text("PRACTICE. Words after the tool.")],
                plain="PRACTICE. Words before the tool.\n```\nThis block is not supported on your current device yet.\n```\nPRACTICE. Words after the tool."),
            cmsg(t, "h2", "a1", "human", 102, [text("PRACTICE. Here are a note and a picture.")],
                 attachments=[{"file_name": "note.md", "file_size": 20, "file_type": "text/markdown", "extracted_content": "PRACTICE words inside note.md"}],
                 files=[{"file_uuid": uid("f1"), "file_name": "note.md"}, {"file_uuid": uid("f2"), "file_name": "garden.png"}]),
            cmsg(t, "a2", "h2", "assistant", 103, [text("PRACTICE. Said aloud."), {"type": "voice_note", "title": "PRACTICE", "text": "PRACTICE. Words only in the voice note."}]),
            # late 2026: the app's own notes in a person's message, a file named twice, a thought with only its summary
            cmsg(t, "h2b", "a2", "human", 104, [{"type": "injected_prompt_block", "prompt": "PRACTICE note from the app", "injection_source": "date_note"},
                 text("PRACTICE. A newer question."), {"type": "document", "title": "plan.pdf", "file_uuid": uid("f3")}], files=[{"file_uuid": uid("f3"), "file_name": "plan.pdf"}]),
            cmsg(t, "a2b", "h2b", "assistant", 105, [{"type": "thinking", "thinking": "", "summaries": [{"summary": "PRACTICE short summary."}]}, text("PRACTICE. A newer answer.")]),
            # some old messages come empty in a real export
            cmsg(t, "h3", "a2b", "human", 106, []),
            cmsg(t, "a3", "h3", "assistant", 107, []),
        ]),
        cconv(e, "", 200, []),
    ]


# ------------------------------------------------------------------------------------------------ Grok
def when(minute):
    return {"$date": {"$numberLong": str(int((START + dt.timedelta(minutes=minute)).timestamp() * 1000))}}


def gmsg(conv, key, parent, sender, minute, message, model="", **more):
    r = {"_id": uid(conv, key), "conversation_id": uid(conv), "message": message, "sender": sender, "create_time": when(minute),
         "metadata": {}, "model": model}
    if parent:
        r["parent_response_id"] = uid(conv, parent)
    r.update(more)
    return {"response": r, "share_link": None}


def gconv(key, title, minute, responses, leaf=None, project=None):
    return {"conversation": {"id": uid(key), "user_id": uid("person"), "create_time": iso(minute), "modify_time": iso(minute + 60), "title": title,
                             "summary": "", "temporary": False, "leaf_response_id": leaf and uid(key, leaf), "workspace_id": project}, "responses": responses}


def grok():
    s, p = "g-stars", "g-project"
    project = uid("project")
    return {"conversations": [
        gconv(s, "PRACTICE (made-up) Stars", 0, [
            gmsg(s, "h1", None, "human", 0, "PRACTICE. Which star is that?"),
            gmsg(s, "a1", "h1", "ASSISTANT", 1, "PRACTICE. The first reply.", "grok-4", thinking_trace="PRACTICE Grok thought."),
            gmsg(s, "a1-again", "h1", "assistant", 2, "PRACTICE. The reply made again.", "grok-4", steps=[{"tagged_text": {"header": "PRACTICE step"}}]),
            gmsg(s, "h2", "a1", "human", 3, "PRACTICE. Going on from the first reply.", file_attachments=[uid("ga")]),
            gmsg(s, "a2", "h2", "assistant", 4, "PRACTICE. And here is a picture.", "grok-4-auto", card_attachments_json=['{"type": "render_generated_image"}'],
                 agent_thinking_traces=[{"agent_id": "1", "thinking_trace": "PRACTICE helper thought."}]),
        ], leaf="a1-again"),
        # the first message names a parent that is not in the file, as newer exports do
        gconv(p, "PRACTICE (made-up) In a project", 300, [
            gmsg(p, "h1", "not-here", "human", 300, "PRACTICE. Asked inside a project."),
            gmsg(p, "a1", "h1", "assistant", 301, "PRACTICE. Answered inside a project.", "grok-4"),
        ], leaf="a1", project=project),
    ], "projects": [{"workspace_id": project, "name": "PRACTICE project", "custom_personality": "PRACTICE personality"}], "tasks": [], "media_posts": []}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "practice"))
    out = ap.parse_args().out
    write_zip(os.path.join(out, "practice-made-up-claude-export.zip"),
              [("users.json", [{"uuid": uid("account"), "full_name": "PRACTICE person"}]), ("projects/" + uid("cp") + ".json", {"uuid": uid("cp"), "name": "PRACTICE project", "docs": []}),
               ("conversations.json", claude())])
    top = "ttl/30d/export_data/" + uid("person") + "/"
    write_zip(os.path.join(out, "practice-made-up-grok-export.zip"), [(top + "prod-mc-billing.json", {}), (top + "prod-grok-backend.json", grok())])


if __name__ == "__main__":
    main()
