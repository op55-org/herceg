"""Runs the Python of the first pages a newcomer reads, and draws its charts.

A page's blocks share their names, as one notebook's cells do. The comment
``<!-- fragment -->`` before a block, which a reader does not see, leaves it out.
"""

import ast
import re
from pathlib import Path

import pytest

import herceg as hg

ROOT = Path(__file__).parents[2]
BLOCK = re.compile(r"(<!-- fragment -->\n)?^```python\n(.*?)^```$", re.M | re.S)


@pytest.mark.parametrize(
    "page",
    [
        "README.md",
        "python/README.md",
        "docs/guide/getting-started.md",
        "docs/guide/recipes.md",
    ],
)
def test_the_pages_examples_draw(page, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)  # they save files
    names: dict = {}
    drawn = 0
    for fragment, code in BLOCK.findall((ROOT / page).read_text()):
        if fragment:
            continue
        made = set(map(id, names.values()))
        body = ast.parse(code).body
        # A notebook shows a cell's last expression.
        last = body.pop() if isinstance(body[-1], ast.Expr) else None
        exec(compile(ast.Module(body, []), page, "exec"), names)
        charts = [value for value in names.values() if id(value) not in made]
        if last:
            charts.append(eval(compile(ast.Expression(last.value), page, "eval"), names))
        for chart in charts:
            if isinstance(chart, hg.Chart):
                assert "No data" not in chart.to_svg()
                drawn += 1
    assert drawn > 0
