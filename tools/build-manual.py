"""Build Foodle/public/manual.html from docs/MANUAL.md.

A tiny Markdown subset converter: headings, tables, lists, paragraphs,
bold, inline code and links. It runs once when the manual changes.
"""
import html
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
SOURCE = ROOT / "docs/MANUAL.md"
TARGET = ROOT / "Foodle/public/manual.html"

slug_counter = {}


def slug(text):
    base = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "section"
    count = slug_counter.get(base, 0) + 1
    slug_counter[base] = count
    return base if count == 1 else f"{base}-{count}"


def inline(text):
    out = html.escape(text, quote=False)
    out = re.sub(r"`([^`]+)`", r"<code>\1</code>", out)
    out = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", out)
    out = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', out)
    return out


def cells(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


lines = SOURCE.read_text(encoding="utf-8").splitlines()
body = []
index = []
i = 0
in_list = None

while i < len(lines):
    line = lines[i]
    stripped = line.strip()

    if stripped.startswith("|") and i + 1 < len(lines) and re.match(r"^\|[\s:|-]+\|$", lines[i + 1].strip()):
        if in_list:
            body.append(f"</{in_list}>")
            in_list = None
        head = cells(stripped)
        body.append("<div class=\"tw\"><table>")
        body.append("<thead><tr>" + "".join(f"<th>{inline(c)}</th>" for c in head) + "</tr></thead><tbody>")
        i += 2
        while i < len(lines) and lines[i].strip().startswith("|"):
            body.append("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in cells(lines[i].strip())) + "</tr>")
            i += 1
        body.append("</tbody></table></div>")
        continue

    if stripped.startswith("### "):
        if in_list:
            body.append(f"</{in_list}>")
            in_list = None
        text = stripped[4:]
        sid = slug(text)
        index.append((sid, text, 3))
        body.append(f'<h3 id="{sid}">{inline(text)}</h3>')
        i += 1
        continue

    if stripped.startswith("## "):
        if in_list:
            body.append(f"</{in_list}>")
            in_list = None
        text = stripped[3:]
        sid = slug(text)
        index.append((sid, text, 2))
        body.append(f'<h2 id="{sid}">{inline(text)}</h2>')
        i += 1
        continue

    if stripped.startswith("# "):
        text = stripped[2:]
        index.append(("top", text, 1))
        body.append(f'<h1 id="top">{inline(text)}</h1>')
        i += 1
        continue

    ordered = re.match(r"^(\d+)\.\s+(.*)$", stripped)
    bullet = re.match(r"^-\s+(.*)$", stripped)

    if ordered or bullet:
        wanted = "ol" if ordered else "ul"
        if in_list != wanted:
            if in_list:
                body.append(f"</{in_list}>")
            body.append(f"<{wanted}>")
            in_list = wanted
        body.append(f"<li>{inline((ordered or bullet).group(2) if ordered else bullet.group(1))}</li>")
        i += 1
        continue

    if in_list:
        body.append(f"</{in_list}>")
        in_list = None

    if stripped == "---":
        body.append('<hr>')
    elif stripped:
        body.append(f"<p>{inline(stripped)}</p>")
    i += 1

if in_list:
    body.append(f"</{in_list}>")

nav = "\n".join(
    f'<a class="lvl{lvl}" href="#{sid}">{html.escape(text)}</a>'
    for sid, text, lvl in index if lvl >= 2
)

page = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Foodle user manual</title>
<meta name="description" content="How to run Foodle, print table QR cards, take orders, bill a table and top up stock.">
<style>
  :root {{
    --paper:#fff7ee; --panel:#fff; --ink:#38221e; --soft:#6b4d45;
    --line:#ecd5c7; --berry:#a14646; --coral:#da6556; --apricot:#eb895b;
    --gold:#fdb773; --focus:#813636; --measure:70ch;
    --serif:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif;
    --sans:-apple-system,"Segoe UI",system-ui,Roboto,sans-serif;
    --mono:ui-monospace,"Cascadia Mono",Consolas,monospace;
  }}
  *,*::before,*::after {{ box-sizing:border-box; }}
  body {{ margin:0; background:var(--paper); color:var(--ink);
    font:16px/1.65 var(--sans); -webkit-font-smoothing:antialiased; }}
  a {{ color:var(--berry); text-underline-offset:2px; }}
  a:hover {{ color:var(--focus); }}
  :focus-visible {{ outline:2px solid var(--focus); outline-offset:2px; border-radius:4px; }}
  .top {{ display:flex; align-items:center; gap:16px; flex-wrap:wrap;
    padding:16px clamp(16px,4vw,40px); border-bottom:1px solid var(--line); background:var(--panel); }}
  .mark {{ font-family:var(--serif); font-size:20px; font-weight:700; color:var(--ink); text-decoration:none; }}
  .mark b {{ color:var(--berry); }}
  .top nav {{ margin-left:auto; display:flex; gap:4px; flex-wrap:wrap; }}
  .top nav a {{ font-size:14px; color:var(--soft); text-decoration:none; padding:7px 10px; border-radius:7px; }}
  .top nav a:hover {{ background:#fdeee0; color:var(--berry); }}
  .wrap {{ display:grid; grid-template-columns:260px minmax(0,1fr); gap:clamp(24px,4vw,56px);
    max-width:1180px; margin:0 auto; padding:clamp(22px,4vw,48px) clamp(16px,4vw,40px) 80px; align-items:start; }}
  @media (max-width:760px) {{ .wrap {{ grid-template-columns:1fr; gap:18px; }} .toc {{ position:static; order:-1; }} main {{ max-width:100%; }} }}
  .toc {{ position:sticky; top:18px; border:1px solid var(--line); background:var(--panel);
    border-radius:12px; padding:16px; }}
  .toc .kicker {{ font-family:var(--mono); font-size:10.5px; letter-spacing:.14em;
    text-transform:uppercase; color:var(--soft); margin:0 0 10px; }}
  .toc a {{ display:block; font-size:13.5px; text-decoration:none; color:var(--soft); padding:4px 0; }}
  .toc a.lvl3 {{ padding-left:14px; font-size:12.5px; opacity:.85; }}
  .toc a:hover {{ color:var(--berry); }}
  main {{ max-width:var(--measure); min-width:0; overflow-wrap:break-word; }}
  h1 {{ font-family:var(--serif); font-size:clamp(1.9rem,3.6vw,2.6rem); line-height:1.15;
    letter-spacing:-.015em; margin:0 0 18px; }}
  h2 {{ font-family:var(--serif); font-size:clamp(1.2rem,2.1vw,1.55rem); line-height:1.2;
    margin:40px 0 12px; padding-top:18px; border-top:1px solid var(--line); }}
  h3 {{ font-family:var(--sans); font-size:15px; letter-spacing:.01em; margin:26px 0 8px; }}
  p {{ margin:0 0 12px; }}
  ul,ol {{ margin:0 0 14px; padding-left:22px; }}
  li {{ margin:5px 0; }}
  code {{ font-family:var(--mono); font-size:.88em; background:#fdeee0;
    border:1px solid var(--line); border-radius:4px; padding:1px 4px; }}
  hr {{ border:0; border-top:1px solid var(--line); margin:32px 0; }}
  .tw {{ overflow-x:auto; margin:0 0 18px; }}
  table {{ border-collapse:collapse; width:100%; font-size:14px; background:var(--panel); }}
  th,td {{ text-align:left; padding:8px 10px; border-bottom:1px solid var(--line); vertical-align:top; }}
  th {{ font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:var(--soft);
    background:#fdf2e6; font-weight:600; }}
  tbody tr:last-child td {{ border-bottom:0; }}
  footer {{ border-top:1px solid var(--line); padding:22px clamp(16px,4vw,40px) 40px;
    font-size:13px; color:var(--soft); display:flex; gap:8px 20px; flex-wrap:wrap; }}
  footer a {{ color:var(--soft); }}
  @media print {{
    .top,.toc,footer {{ display:none; }}
    body {{ background:#fff; font-size:11pt; }}
    .wrap {{ display:block; padding:0; max-width:none; }}
    main {{ max-width:none; }}
    h2 {{ page-break-after:avoid; }}
    table,.tw {{ page-break-inside:avoid; }}
    a {{ color:var(--ink); text-decoration:none; }}
    @page {{ margin:16mm; }}
  }}
</style>
<link rel="stylesheet" href="/pos-public.css">
<style>
  /* Keep fragment jumps clear of the sticky header on wider viewports */
  main [id] {{ scroll-margin-top: 84px; }}

  /* Once the contents and article share a column, scroll the contents away. */
  @media screen and (max-width: 760px) {{
    .wrap {{ grid-template-columns: minmax(0, 1fr); }}
    .wrap > .toc {{ position: static; }}
    .toc a {{ min-height: 44px; display: flex; align-items: center; }}
  }}

  /* Compact, non-sticky header and wrapping nav on narrow screens (320-620px) */
  @media screen and (max-width: 620px) {{
    header.top {{
      position: static;
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      align-items: start;
      gap: 6px;
      padding: 8px 14px 10px;
    }}
    header.top .mark {{
      justify-self: start;
      min-height: 32px;
    }}
    header.top nav {{
      margin-left: 0;
      width: 100%;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }}
    header.top nav a {{
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      padding: 6px 10px !important;
      font-size: 13px !important;
      line-height: 1.2;
      white-space: nowrap;
      background: var(--pos-surface, #fff);
      border: 1px solid var(--pos-line, #e2e6ee);
    }}
    main [id] {{ scroll-margin-top: 16px; }}
    footer nav {{ flex-wrap: wrap; }}
  }}
</style>
</head>
<body>
<header class="top">
  <a class="mark" href="/">Foodle</a>
  <nav aria-label="Sections">
    <a href="/">Landing page</a>
    <a href="/order">Guest menu</a>
    <a href="/staff">Staff</a>
    <a href="/admin">Cafe admin</a>
    <a href="/policy">Terms and privacy</a>
  </nav>
</header>
<div class="wrap">
  <nav class="toc" aria-label="Contents">
    <p class="kicker">Contents</p>
{nav}
  </nav>
  <main>
{chr(10).join(body)}
  </main>
</div>
<footer>
  <span>Foodle · IMS552 coursework build</span>
  <nav aria-label="Footer" style="display:flex;gap:16px">
    <a href="/">Landing</a><a href="/order">Guest menu</a><a href="/staff">Staff</a>
    <a href="/admin">Cafe admin</a><a href="/policy">Terms and privacy</a>
  </nav>
</footer>
</body>
</html>
"""

TARGET.write_text(page, encoding="utf-8")

# verify every internal anchor resolves to an id that exists
ids = set(re.findall(r'id="([^"]+)"', page))
anchors = set(re.findall(r'href="#([^"]+)"', page))
missing = sorted(anchors - ids)
print("sections", len([a for a in index if a[2] >= 2]))
print("bytes", len(page.encode()))
print("anchors", len(anchors), "missing", missing)
assert not missing, missing
assert len(page.encode()) > 8000
