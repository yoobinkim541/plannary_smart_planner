"""Draws the Planary E-R diagram in the textbook (Silberschatz) notation.

Entities are boxes with the name on top and attributes below (primary key underlined,
weak-entity discriminator dash-underlined). Relationships are diamonds; an arrow points at
the "one" side, a double line marks total participation, a double diamond is an identifying
relationship and a double box a weak entity. Relationship attributes hang off a dashed line.

Run with the docs venv:  python docs/report/er_diagram.py  -> er_diagram.svg, er_diagram.png
"""
import math
from pathlib import Path

import pymupdf

HERE = Path(__file__).resolve().parent
W, H = 1620, 1130
HEADER, ROW, PAD, BOX_W = 26, 19, 8, 170
CHAR_W = 6.2  # average glyph width of the 13px serif font the renderer uses

out = []


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def dashes(x1, y1, x2, y2, on=5, off=4, width=1.2):
    """Dashed line drawn as separate segments (the SVG renderer ignores stroke-dasharray)."""
    n = math.hypot(x2 - x1, y2 - y1)
    ux, uy = (x2 - x1) / n, (y2 - y1) / n
    t = 0
    while t < n:
        e = min(t + on, n)
        out.append(f'<line x1="{x1 + ux * t}" y1="{y1 + uy * t}" x2="{x1 + ux * e}" y2="{y1 + uy * e}" '
                   f'stroke="#000" stroke-width="{width}"/>')
        t = e + off


class Entity:
    def __init__(self, name, cx, cy, attrs, weak=False, width=BOX_W):
        self.name, self.attrs, self.weak, self.w = name, attrs, weak, width
        self.h = HEADER + ROW * len(attrs) + PAD
        self.x, self.y = cx - self.w / 2, cy - self.h / 2

    top = property(lambda self: self.y)
    bottom = property(lambda self: self.y + self.h)
    left = property(lambda self: self.x)
    right = property(lambda self: self.x + self.w)

    def draw(self):
        x, y, w, h = self.x, self.y, self.w, self.h
        out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#fff" stroke="#000" stroke-width="1.4"/>')
        if self.weak:
            out.append(f'<rect x="{x + 4}" y="{y + 4}" width="{w - 8}" height="{h - 8}" fill="none" stroke="#000" stroke-width="1"/>')
        out.append(f'<line x1="{x}" y1="{y + HEADER}" x2="{x + w}" y2="{y + HEADER}" stroke="#000" stroke-width="1.2"/>')
        out.append(f'<text x="{x + w / 2}" y="{y + 18}" text-anchor="middle" font-size="15" font-weight="bold">{esc(self.name)}</text>')
        for i, (attr, kind) in enumerate(self.attrs):
            ty = y + HEADER + ROW * (i + 1) - 4
            tx = x + 12
            out.append(f'<text x="{tx}" y="{ty}" font-size="13">{esc(attr)}</text>')
            uw = len(attr) * CHAR_W
            if kind == "pk":
                out.append(f'<line x1="{tx}" y1="{ty + 3}" x2="{tx + uw}" y2="{ty + 3}" stroke="#000" stroke-width="1"/>')
            elif kind == "disc":
                dashes(tx, ty + 3, tx + uw, ty + 3, on=4, off=3, width=1)


def line(p, q, double=False, arrow=False, dashed=False):
    (x1, y1), (x2, y2) = p, q
    if dashed:
        dashes(x1, y1, x2, y2)
        return
    if double:
        n = math.hypot(x2 - x1, y2 - y1) or 1
        ox, oy = -(y2 - y1) / n * 2.5, (x2 - x1) / n * 2.5
        for s in (1, -1):
            out.append(f'<line x1="{x1 + s * ox}" y1="{y1 + s * oy}" x2="{x2 + s * ox}" y2="{y2 + s * oy}" stroke="#000" stroke-width="1.2"/>')
    else:
        out.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="#000" stroke-width="1.2"/>')
    if arrow:
        ang = math.atan2(y2 - y1, x2 - x1)
        a, s = 12, 0.42
        pts = [(x2, y2),
               (x2 - a * math.cos(ang - s), y2 - a * math.sin(ang - s)),
               (x2 - a * math.cos(ang + s), y2 - a * math.sin(ang + s))]
        out.append('<polygon points="' + " ".join(f"{px},{py}" for px, py in pts) + '" fill="#000"/>')


rels = []


def rel(name, cx, cy, identifying=False, w=92, h=46):
    rels.append((name, cx, cy, identifying, w, h))
    return (cx, cy)


def draw_rel(name, cx, cy, identifying, w, h):
    pts = f"{cx},{cy - h / 2} {cx + w / 2},{cy} {cx},{cy + h / 2} {cx - w / 2},{cy}"
    out.append(f'<polygon points="{pts}" fill="#fff" stroke="#000" stroke-width="1.4"/>')
    if identifying:
        pts2 = f"{cx},{cy - h / 2 + 6} {cx + w / 2 - 12},{cy} {cx},{cy + h / 2 - 6} {cx - w / 2 + 12},{cy}"
        out.append(f'<polygon points="{pts2}" fill="none" stroke="#000" stroke-width="1"/>')
    out.append(f'<text x="{cx}" y="{cy + 4}" text-anchor="middle" font-size="12" font-style="italic">{esc(name)}</text>')


def label(x, y, text, anchor="middle", size=12, style="italic"):
    out.append(f'<text x="{x}" y="{y}" text-anchor="{anchor}" font-size="{size}" font-style="{style}">{esc(text)}</text>')


def plain(*names):
    return [(n, "") for n in names]


user = Entity("user", 800, 620, [("user_id", "pk")] + plain("email", "password_hash", "display_name", "photo_url",
                                                           "school", "student_id", "bio", "created_at"), width=200)
project = Entity("project", 800, 250, [("project_id", "pk")] + plain("name", "color", "icon", "created_at", "progress ( )"))
wiki = Entity("wiki_page", 420, 250, [("page_id", "pk")] + plain("title", "icon", "cover_url", "order_index",
                                                                "content_json", "created_at", "updated_at"))
task = Entity("task", 1180, 250, [("task_id", "pk")] + plain("title", "memo", "due_date", "due_time", "priority",
                                                           "completed", "completed_at", "archived", "order_index"))
revision = Entity("revision", 100, 250, [("saved_at", "disc")] + plain("author_name", "blocks_json"), weak=True, width=150)
reminder = Entity("reminder", 1515, 250, [("minutes_before", "disc")], weak=True, width=150)
tag = Entity("tag", 330, 620, [("tag_id", "pk"), ("name", "")])
setting = Entity("setting", 1300, 620, [("scope", "disc"), ("setting_key", "disc"), ("value_json", "")], weak=True)
bookmark = Entity("bookmark", 420, 1000, [("bookmark_id", "pk")] + plain("url", "title", "created_at"))
note = Entity("note", 800, 1000, [("note_id", "pk")] + plain("text", "color", "x", "y", "archived", "created_at"))
session = Entity("session", 1180, 1000, [("token_hash", "pk")] + plain("created_at", "expires_at"))
entities = [user, project, wiki, task, revision, reminder, tag, setting, bookmark, note, session]

# owns: every content entity belongs to exactly one user (arrow at user, total participation on the other side)
d = rel("owns", 800, 421)
line(d, (800, project.bottom), double=True); line(d, (800, user.top), arrow=True)
d = rel("owns", 560, 432)
line(d, (470, wiki.bottom), double=True); line(d, (user.left, 545), arrow=True)
d = rel("owns", 1040, 432)
line(d, (1130, task.bottom), double=True); line(d, (user.right, 545), arrow=True)
d = rel("owns", 557, 620)
line(d, (tag.right, 620), double=True); line(d, (user.left, 620), arrow=True)
d = rel("owns", 560, 830)
line(d, (480, bookmark.top), double=True); line(d, (user.left, 700), arrow=True)
d = rel("owns", 800, 820)
line(d, (800, note.top), double=True); line(d, (800, user.bottom), arrow=True)
d = rel("logs_in", 1040, 830)
line(d, (1120, session.top), double=True); line(d, (user.right, 700), arrow=True)
d = rel("configures", 1057, 620, identifying=True, w=124, h=52)
line(d, (setting.left, 620), double=True); line(d, (user.right, 620), arrow=True)

# project relationships: many tasks / pages to at most one project (partial on both sides)
d = rel("belongs_to", 990, 250, w=104)
line(d, (task.left, 250)); line(d, (project.right, 250), arrow=True)
d = rel("links", 610, 250)
line(d, (wiki.right, 250)); line(d, (project.left, 250), arrow=True)

# wiki tree: recursive, a child page has at most one parent
d = rel("parent_of", 420, 70, w=104)
line(d, (380, wiki.top), arrow=True); line(d, (460, wiki.top))
label(352, 120, "parent"); label(490, 120, "child")

# weak entities and their identifying relationships
d = rel("has_version", 255, 250, identifying=True, w=124, h=52)
line(d, (revision.right, 250), double=True); line(d, (wiki.left, 250), arrow=True)
d = rel("has_reminder", 1342, 250, identifying=True, w=132, h=52)
line(d, (reminder.left, 250), double=True); line(d, (task.right, 250), arrow=True)

# tags: many-to-many, with the tag order stored on the relationship
d = rel("tagged", 330, 470)
line(d, (375, wiki.bottom)); line(d, (330, tag.top))
line(d, (200, 470), dashed=True)
d = rel("tagged", 330, 820)
line(d, (330, tag.bottom)); line(d, (400, bookmark.top))
line(d, (200, 820), dashed=True)

for r in rels:
    draw_rel(*r)
for e in entities:
    e.draw()
for y in (470, 820):
    out.append(f'<rect x="120" y="{y - 18}" width="80" height="36" fill="#fff" stroke="#000" stroke-width="1.2"/>')
    label(160, y + 5, "position", size=13, style="normal")

# legend
lx, ly = 1400, 760
out.append(f'<rect x="{lx}" y="{ly}" width="205" height="150" fill="none" stroke="#888" stroke-width="1"/>')
label(lx + 10, ly + 20, "Legend", anchor="start", size=13, style="normal")
line((lx + 12, ly + 42), (lx + 62, ly + 42), arrow=True); label(lx + 72, ly + 46, "one side", anchor="start")
line((lx + 12, ly + 66), (lx + 62, ly + 66), double=True); label(lx + 72, ly + 70, "total participation", anchor="start")
out.append(f'<line x1="{lx + 12}" y1="{ly + 95}" x2="{lx + 62}" y2="{ly + 95}" stroke="#000"/>')
label(lx + 72, ly + 99, "primary key", anchor="start")
dashes(lx + 12, ly + 120, lx + 62, ly + 120, on=4, off=3, width=1)
label(lx + 72, ly + 124, "discriminator", anchor="start")
label(lx + 10, ly + 143, "double box / diamond = weak entity", anchor="start", size=11)

svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" '
       f'font-family="Times New Roman, serif"><rect width="{W}" height="{H}" fill="#fff"/>'
       + "".join(out) + "</svg>")
(HERE / "er_diagram.svg").write_text(svg, encoding="utf-8")
doc = pymupdf.open(stream=svg.encode("utf-8"), filetype="svg")
doc[0].get_pixmap(dpi=144).save(HERE / "er_diagram.png")
print("wrote", HERE / "er_diagram.png")
