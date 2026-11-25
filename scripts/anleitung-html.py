# Erzeugt public/anleitung.html aus ANLEITUNG.md.
# Aufruf: python3 scripts/anleitung-html.py ANLEITUNG.md public/anleitung.html
# Braucht: pip install markdown pymdown-extensions (superfences: Codekästen in nummerierten Listen).
# In ANLEITUNG.md Listen-Fortsetzungen mit 4 Leerzeichen einrücken.
import sys, re, markdown
src = open(sys.argv[1], encoding='utf-8').read()
body = markdown.markdown(src, extensions=['tables', 'pymdownx.superfences', 'toc', 'sane_lists'])
body = body.replace('<li>[ ] ', '<li class="task">☐ ')
css = """
:root { --bg:#0f1216; --panel:#171b21; --panel2:#1f252d; --line:#2b323c; --text:#e8ecf1; --muted:#8b95a3; --accent:#4088c0; --warn:#f2a93b; color-scheme: dark; }
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--text); }
body { font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 860px; margin: 0 auto; padding: 1.2rem 16px 4rem; }
h1 { font-size: 1.8rem; line-height: 1.25; margin: .5rem 0 .4rem; }
h2 { font-size: 1.35rem; margin: 2.2rem 0 .7rem; padding-top: .3rem; border-top: 1px solid var(--line); scroll-margin-top: 1rem; }
h1 + p { color: var(--muted); }
a { color: var(--accent); }
hr { border: 0; margin: 0; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .92em; background: var(--panel2); padding: .08em .35em; border-radius: 5px; }
pre { background: var(--panel); border: 1px solid var(--line); border-left: 4px solid var(--accent); border-radius: 8px; padding: .7rem .9rem; overflow-x: auto; }
pre code { background: none; padding: 0; font-size: .95rem; }
blockquote { margin: 1rem 0; padding: .6rem .9rem; background: var(--panel); border-left: 4px solid var(--warn); border-radius: 6px; color: var(--text); }
blockquote p { margin: .2rem 0; }
table { width: 100%; border-collapse: collapse; margin: .8rem 0; font-size: .95rem; display: block; overflow-x: auto; }
th, td { text-align: left; vertical-align: top; padding: .5rem .6rem; border-bottom: 1px solid var(--line); }
th { color: var(--muted); font-weight: 600; font-size: .85rem; text-transform: uppercase; letter-spacing: .03em; }
li { margin: .25rem 0; }
li.task { list-style: none; margin-left: -1.2rem; }
.toc-hint { color: var(--muted); font-size: .9rem; }
@media print {
  :root { --bg:#fff; --panel:#f4f6f8; --panel2:#eef1f4; --line:#d0d5db; --text:#111; --muted:#555; }
  h2 { break-after: avoid; } pre, table, blockquote { break-inside: avoid; }
}
"""
html = f"""<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dart Manager – Anleitung</title>
<style>{css}</style>
</head>
<body>
<main>
{body}
</main>
</body>
</html>
"""
open(sys.argv[2], 'w', encoding='utf-8').write(html)
