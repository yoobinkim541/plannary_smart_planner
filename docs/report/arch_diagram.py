"""Overall architecture figure for the report -> arch_diagram.png (python docs/report/arch_diagram.py)."""
from pathlib import Path

import pymupdf

HERE = Path(__file__).resolve().parent
W, H = 1180, 200
o = []


def box(x, y, w, h, title, lines, fill="#fff"):
    o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{fill}" stroke="#000" stroke-width="1.6"/>')
    o.append(f'<text x="{x + w / 2}" y="{y + 26}" text-anchor="middle" font-size="18" font-weight="bold">{title}</text>')
    for i, t in enumerate(lines):
        o.append(f'<text x="{x + w / 2}" y="{y + 54 + i * 22}" text-anchor="middle" font-size="15">{t}</text>')


def arrow(x1, x2, y, label):
    o.append(f'<line x1="{x1}" y1="{y}" x2="{x2 - 12}" y2="{y}" stroke="#000" stroke-width="1.6"/>')
    o.append(f'<polygon points="{x2},{y} {x2 - 14},{y - 6} {x2 - 14},{y + 6}" fill="#000"/>')
    o.append(f'<line x1="{x2 - 12}" y1="{y + 28}" x2="{x1 + 12}" y2="{y + 28}" stroke="#000" stroke-width="1.6"/>')
    o.append(f'<polygon points="{x1},{y + 28} {x1 + 14},{y + 22} {x1 + 14},{y + 34}" fill="#000"/>')
    o.append(f'<text x="{(x1 + x2) / 2}" y="{y - 10}" text-anchor="middle" font-size="14" font-style="italic">{label[0]}</text>')
    o.append(f'<text x="{(x1 + x2) / 2}" y="{y + 50}" text-anchor="middle" font-size="14" font-style="italic">{label[1]}</text>')


box(10, 10, 290, 160, "Browser", ["React SPA (unchanged UI)", "sql-bridge.jsx", "event → REST call", "FIFO write queue + refresh"])
box(470, 10, 300, 160, "Express server", ["auth.js: scrypt, sessions", "api.js: REST, user scope", "db.js: transactions,", "prepared statements"])
box(940, 10, 230, 160, "SQLite file", ["planary.db (WAL)", "13 tables · 1 view", "4 triggers · FK actions", "one connection"], fill="#f2f2f2")
arrow(300, 470, 80, ("/api/* JSON + cookie", "JSON rows"))
arrow(770, 940, 80, ("SQL (node:sqlite)", "result sets"))

svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" '
       f'font-family="Times New Roman, serif"><rect width="{W}" height="{H}" fill="#fff"/>' + "".join(o) + "</svg>")
doc = pymupdf.open(stream=svg.encode("utf-8"), filetype="svg")
doc[0].get_pixmap(dpi=144).save(HERE / "arch_diagram.png")
print("wrote", HERE / "arch_diagram.png")
