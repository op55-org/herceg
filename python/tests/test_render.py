import asyncio
import base64
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import xml.etree.ElementTree as ET
from io import BytesIO
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import herceg as hg
from herceg import _render

ROOT = Path(__file__).resolve().parents[2]
FONT_FIXTURES = ROOT / "packages/herceg/test/fixtures/pdf-fonts"
UNICODE_TEXT = "é Δ Ω Мир 𝌀"
DATA = {
    "t": np.array(
        ["2026-01-01T00:00", "2026-01-01T00:01", "2026-01-01T00:02"], dtype="datetime64[ms]"
    ),
    "v": np.array([3.0, 1.0, 2.0]),
    "host": ["a", "b", "a"],
}


def chart():
    return (
        hg.Chart(DATA, title="Latency", width=400, height=200, locale="en-US", time_zone="UTC")
        .line(x="t", y="v")
        .rule(y=2, label="limit")
    )


def test_html_embeds_herceg_and_the_data():
    page = chart().to_html()
    assert page.startswith("<!doctype html>")
    assert "hercegPython.render(" in page
    assert "<title>Latency</title>" in page
    # The engine is embedded compressed, without the marks the chart has not.
    assert len(page) < 700_000
    fragment = chart().to_html(full_page=False)
    assert not fragment.startswith("<!doctype") and "<script>" in fragment


def test_xml_characters_in_svg_snapshot_and_raster_output():
    chart = hg.Chart(
        {"region": ["A\0\bB", "South"], "count": [3, 4]},
        title="Sa\ud800les 🐈",
        description="By\v reg\uffffion",
    ).bar(x="region", y="count", label="To\udfff\ufffetal")
    root = ET.fromstring(chart.to_svg(tooltip="title"))
    assert root.findtext("{*}title") == "Sales 🐈"
    assert "By region" in root.findtext("{*}desc")
    assert "AB\nTotal: 3" in [title.text for title in root.findall(".//{*}title")]
    snapshot = chart.to_snapshot(id_prefix="sales")["html"]
    assert 'aria-label="Sales 🐈"' in snapshot
    assert "By region" in snapshot
    assert chart.to_png().startswith(b"\x89PNG\r\n\x1a\n")


def test_html_title_keeps_surrogate_pairs_and_escapes_markup():
    chart = hg.Chart(DATA, title="A\ud83d\udc08\udfff\0 & B\ufffe").line(x="t", y="v")
    page = chart.to_html()
    assert "<title>A🐈 &amp; B</title>" in page
    for markup in (page, chart._repr_html_()):
        assert not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]", markup)


def test_notebook_display_is_an_isolated_iframe():
    output = chart()._repr_html_()
    assert output.startswith("<iframe srcdoc=") and 'sandbox="allow-scripts"' in output


def test_what_the_renderer_refuses_raises_its_message():
    # A spec the engine refuses (Python refuses its description sooner, given to
    # the chart): the error is the renderer's message, located in Python's
    # names, without V8's report of where in the bundle it was thrown.
    described = hg.Chart(DATA).line(x="t", y="v")
    described._options = {**described._options, "description": 5}
    with pytest.raises(hg.ChartError) as refused:
        described.to_svg()
    assert str(refused.value) == "Chart description: expected a string; received 5"
    assert refused.value.path == "description"
    # A mark's option in a message only the engine words, too.
    stepped = hg.heatmap(
        {"x": [1, 10], "y": [1, 1], "v": [1, 2]},
        x="x",
        y="y",
        color="v",
        x_step=1,
        x_axis=hg.AxisOptions(type="log"),
    )
    with pytest.raises(hg.ChartError, match="^heatmap x_step: has no one width on a log x axis"):
        stepped.to_svg()
    # Messages carrying the caller's text keep it whole, line breaks included.
    family = "No\n\n    at family"
    with pytest.raises(ValueError) as refused:
        unicode_chart().to_pdf(fonts=unicode_fonts(), fallback=[family])
    assert str(refused.value) == (
        f"to_pdf fallback: family {family.lower()} is not registered; name a family fonts gives"
    )


def test_svg_matches_the_typescript_renderer(tmp_path):
    svg = chart().to_svg()
    assert svg.startswith("<svg") and "Latency" in svg and "limit" in svg
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is needed to compare with the TypeScript renderer")
    spec, buffers = chart().to_spec()
    loader = (ROOT / "packages" / "herceg" / "src" / "from-spec.ts").as_uri()
    entry = tmp_path / "render.mts"
    entry.write_text(
        f"const {{ specToSVG }} = await import({json.dumps(loader)});\n"
        "const { readFileSync } = await import('node:fs');\n"
        "const input = JSON.parse(readFileSync(0, 'utf8'));\n"
        "const buffers = input.buffers.map((b) => Buffer.from(b, 'base64'));\n"
        "process.stdout.write(specToSVG(input.spec, buffers));\n",
        encoding="utf-8",
    )
    payload = json.dumps({"spec": spec, "buffers": [base64.b64encode(b).decode() for b in buffers]})
    result = subprocess.run(
        [node, "--experimental-strip-types", str(entry)],
        input=payload,
        capture_output=True,
        text=True,
        check=True,
    )

    def same_ids(text: str) -> str:
        return re.sub(r"herceg-svg-\d+", "id", text)

    assert same_ids(svg) == same_ids(result.stdout)


def test_pdf_matches_the_typescript_renderer(tmp_path):
    pdf = chart().to_pdf()
    assert pdf.startswith(b"%PDF-1.4\n") and pdf.endswith(b"%%EOF\n")
    # The cross-reference table is where the trailer says it is.
    start = int(pdf.rsplit(b"startxref\n", 1)[1].split(b"\n", 1)[0])
    assert pdf[start : start + 5] == b"xref\n"
    title = "".join(f"{ord(c):04X}" for c in "Latency")
    assert f"/Title <FEFF{title}>".encode() in pdf
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is needed to compare with the TypeScript renderer")
    spec, buffers = chart().to_spec()
    loader = (ROOT / "packages" / "herceg" / "src" / "from-spec.ts").as_uri()
    entry = tmp_path / "render.mts"
    entry.write_text(
        f"const {{ specToPDF }} = await import({json.dumps(loader)});\n"
        "const { readFileSync } = await import('node:fs');\n"
        "const input = JSON.parse(readFileSync(0, 'utf8'));\n"
        "const buffers = input.buffers.map((b) => Buffer.from(b, 'base64'));\n"
        "process.stdout.write(specToPDF({spec: input.spec, buffers}));\n",
        encoding="utf-8",
    )
    payload = json.dumps({"spec": spec, "buffers": [base64.b64encode(b).decode() for b in buffers]})
    result = subprocess.run(
        [node, "--experimental-strip-types", str(entry)],
        input=payload.encode(),
        capture_output=True,
        check=True,
    )
    assert pdf == result.stdout


def unicode_chart(title=UNICODE_TEXT):
    return hg.Chart(
        DATA, title=title, width=400, height=200, theme={"style": {"text": {"font": "Fixture"}}}
    ).line(x="t", y="v")


def unicode_fonts():
    return {
        "Fixture": {
            "normal": FONT_FIXTURES / "sans.ttf",
            "bold": (FONT_FIXTURES / "sans-bold.ttf").read_bytes(),
        },
        "Symbols": str(FONT_FIXTURES / "symbols.ttf"),
    }


@pytest.mark.parametrize("embedded", [False, True])
def test_pdf_is_tagged_with_the_chart_alternative(embedded):
    rendered = unicode_chart() if embedded else chart()
    pdf = (
        rendered.to_pdf(fonts=unicode_fonts(), fallback=["Symbols"])
        if embedded
        else rendered.to_pdf()
    )
    assert b"/MarkInfo << /Marked true >>" in pdf
    assert b"/Type /StructTreeRoot" in pdf
    assert b"/S /Document" in pdf
    assert b"/S /Figure" in pdf
    assert b"/StructParents 0" in pdf
    assert re.search(rb"/Nums \[0 \[\d+ 0 R\]\]", pdf)
    alt = re.search(rb"/Alt <FEFF([0-9A-F]*)>", pdf)
    assert alt is not None
    text = bytes.fromhex(alt[1].decode()).decode("utf-16-be")
    assert text.startswith((UNICODE_TEXT if embedded else "Latency") + " Line chart with 1 series.")
    assert "v: 3 points, from 1 to 3, last 2." in text
    if not embedded:
        assert b"/Lang (en-US)" in pdf


def test_unicode_pdf_accepts_paths_and_bytes_and_matches_typescript(tmp_path):
    fonts = unicode_fonts()
    pdf = unicode_chart().to_pdf(fonts=fonts, fallback=["Symbols"])
    assert b"/Subtype /Type0" in pdf and b"/FontFile2" in pdf and b"/ToUnicode" in pdf
    path = tmp_path / "unicode.PDF"
    unicode_chart().save(str(path), fonts=fonts, fallback=["Symbols"])
    assert path.read_bytes() == pdf
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is needed to compare with the TypeScript renderer")
    spec, buffers = unicode_chart().to_spec()
    loader = (ROOT / "packages/herceg/src/from-spec.ts").as_uri()
    fonts_loader = (ROOT / "packages/herceg/src/fonts.ts").as_uri()
    entry = tmp_path / "unicode.mts"
    entry.write_text(
        f"const {{ specToPDF }} = await import({json.dumps(loader)});\n"
        f"const {{ prepareFonts }} = await import({json.dumps(fonts_loader)});\n"
        "import { readFileSync } from 'node:fs';\n"
        "const input = JSON.parse(readFileSync(0, 'utf8'));\n"
        "const decode = b => Buffer.from(b, 'base64');\n"
        "const { fonts, ...options } = input.options;\n"
        "const prepared = prepareFonts(fonts.map(f => ({...f, data: decode(f.data)})));\n"
        "const output = specToPDF({spec: input.spec, buffers: input.buffers.map(decode)},\n"
        "  {fonts: prepared, ...options});\n"
        "process.stdout.write(output);\n",
        encoding="utf-8",
    )
    faces = []
    for family, source in fonts.items():
        weights = source if isinstance(source, dict) else {"normal": source}
        for weight, data in weights.items():
            raw = data if isinstance(data, bytes) else Path(data).read_bytes()
            faces.append(
                {"family": family, "weight": weight, "data": base64.b64encode(raw).decode()}
            )
    payload = {
        "spec": spec,
        "buffers": [base64.b64encode(b).decode() for b in buffers],
        "options": {"fonts": faces, "fallback": ["Symbols"]},
    }
    result = subprocess.run(
        [node, "--experimental-strip-types", str(entry)],
        input=json.dumps(payload).encode(),
        capture_output=True,
        check=True,
    )
    assert pdf == result.stdout
    assert unicode_chart().to_pdf(fonts=fonts, fallback=["Symbols"]) == pdf


def test_unicode_pdf_requires_coverage_and_allows_explicit_replacement():
    with pytest.raises(
        Exception,
        match='to_pdf fonts: do not cover U\\+96EA in "Fixture"; supply a font covering it and '
        "add its family to the theme's font list or to fallback, or set missing_glyph",
    ):
        unicode_chart("雪").to_pdf(fonts=unicode_fonts())
    assert unicode_chart("雪").to_pdf(fonts=unicode_fonts(), missing_glyph="?").startswith(b"%PDF")
    # Refused at the option given.
    with pytest.raises(
        hg.ChartError, match="to_pdf missing_glyph: chooses among embedded"
    ) as refused:
        chart().to_pdf(missing_glyph="?")
    assert refused.value.path == "missing_glyph"
    with pytest.raises(hg.ChartError, match="supply fonts, or leave fallback out") as refused:
        chart().to_pdf(fallback=["Symbols"])
    assert refused.value.path == "fallback"


def test_uncovered_text_falls_back_and_is_refused_alike_in_every_format(tmp_path):
    pytest.importorskip("resvg_py")

    def starred(font):
        return hg.Chart(
            DATA,
            width=400,
            height=200,
            theme={"style": {"text": {"font": font}}},
            x=hg.AxisOptions(title="Rank \u2605"),
        ).line(x="t", y="v")

    # Glyph after glyph along the theme's font list: Symbols has the star.
    covered = starred("Fixture, Symbols")
    assert "Rank \u2605" in covered.to_svg(fonts=unicode_fonts())
    assert covered.to_png(fonts=unicode_fonts()).startswith(b"\x89PNG")
    assert covered.to_pdf(fonts=unicode_fonts()).startswith(b"%PDF")
    # Without it, every format refuses the axis title, which nothing measures.
    refusal = 'fonts: do not cover U\\+2605 in "Fixture"; supply a font covering it'
    for method in ["to_svg", "to_png", "to_pdf"]:
        with pytest.raises(ValueError, match=f"{method} {refusal}"):
            getattr(starred("Fixture"), method)(fonts=unicode_fonts())


@pytest.mark.parametrize("title", ["مرحبا", "\U00010940"])
def test_unicode_pdf_refuses_text_outside_the_allowlist_before_replacement(title):
    with pytest.raises(Exception, match=rf"U\+{ord(title[0]):04X}"):
        unicode_chart(title).to_pdf(fonts=unicode_fonts(), missing_glyph="?")


def test_an_export_past_the_engines_memory_is_refused_and_the_next_one_drawn():
    small = chart()
    expected = small.to_pdf()
    # Large columns, which reach the engine as memory rather than text.
    many = {"x": range(100_000), "y": range(100_000)}
    large = hg.Chart(many).point(x="x", y="y", fill_opacity=0.5)
    assert large.to_svg().count("<circle") == 100_000
    engine = _render._engine()
    # What it holds already is more, which V8 finds as it next collects: within any large export.
    engine.set_hard_memory_limit(1)
    try:
        with pytest.raises(hg.ChartError, match="to_svg: the chart is too large for the export"):
            large.to_svg()
        assert _render._engine() is not engine
        assert small.to_pdf() == expected
    finally:
        _render._on_exporter(lambda: _render._drop_engine(_render._engine()))


def test_a_color_that_reads_like_an_engines_failure_is_refused_as_a_color():
    odd = hg.Chart({"x": [1], "y": [2]}).point(x="x", y="y", fill="Invalid string length")
    with pytest.raises(hg.ChartError, match='cannot read the color "Invalid string length"'):
        odd.to_pdf()


def test_exports_under_an_event_loop_do_not_wait_for_it():
    small = chart()
    expected = small.to_pdf()
    # The engine is made under a running loop, which one export then blocks
    # while another thread's is on its way, and is used after it has closed.
    _render._on_exporter(lambda: _render._drop_engine(_render._engine()))

    async def exports() -> list[bytes]:
        first = small.to_pdf()
        elsewhere = asyncio.get_running_loop().run_in_executor(None, small.to_pdf)
        return [first, *(small.to_pdf() for _ in range(50)), await elsewhere]

    assert set(asyncio.run(exports())) == {expected}
    assert small.to_pdf() == expected


@pytest.mark.skipif(not hasattr(os, "fork"), reason="needs fork")
@pytest.mark.parametrize("way", ["fork", "interrupt"])
def test_an_export_ends_in_a_forked_process_and_after_an_interrupted_start(way):
    # Either would wait forever for the engine's thread: the last one as Python exits.
    script = f"""
import os, signal, sys
import herceg as hg
chart = hg.Chart({{"x": [1], "y": [2]}}).point(x="x", y="y")
if {way!r} == "fork":
    chart.to_svg()
    if os.fork() == 0:
        try:
            chart.to_svg()
        except RuntimeError as error:
            os._exit(7 if "forked" in str(error) else 1)
    sys.exit(os.waitstatus_to_exitcode(os.wait()[1]))
def interrupt(frame, event, arg):
    if event == "return" and frame.f_code.co_name == "start":
        sys.setprofile(None)
        os.kill(os.getpid(), signal.SIGINT)
signal.signal(signal.SIGINT, signal.default_int_handler)
sys.setprofile(interrupt)
try:
    chart.to_svg()
except KeyboardInterrupt:
    sys.setprofile(None)
    sys.exit(7 if chart.to_svg() else 1)
"""
    ran = subprocess.run([sys.executable, "-W", "ignore", "-c", script], timeout=30)
    assert ran.returncode == 7


def test_unicode_pdf_segmentation_with_and_without_intl():
    engine = _render._engine()
    has_segmenter = engine.eval(
        'typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"'
    )
    # Exercise whichever runtime is installed, then force the conservative path.
    titles = ["e\u0301", "ｶﾞ", "ﾊﾟ"]
    if has_segmenter:
        for text in titles:
            assert (
                engine.eval(
                    f'Array.from(new Intl.Segmenter("und", {{granularity: "grapheme"}})'
                    f".segment({json.dumps(text)})).length"
                )
                == 1
            )
    native = [
        unicode_chart(text).to_pdf(fonts=unicode_fonts(), missing_glyph="?") for text in titles
    ]
    engine.eval("globalThis.__hercegTestIntl = globalThis.Intl; globalThis.Intl = undefined")
    try:
        for text, expected in zip(titles, native, strict=True):
            assert unicode_chart(text).to_pdf(fonts=unicode_fonts(), missing_glyph="?") == expected
        for text in ["a\u200dB", "★\ufe0f", "👍🏽"]:
            with pytest.raises(Exception, match="leave fonts out"):
                unicode_chart(text).to_pdf(fonts=unicode_fonts(), missing_glyph="?")
    finally:
        engine.eval(
            "globalThis.Intl = globalThis.__hercegTestIntl; delete globalThis.__hercegTestIntl"
        )


def test_unicode_pdf_rejects_malformed_fonts_and_html_font_options(tmp_path):
    with pytest.raises(Exception, match="Malformed font"):
        chart().to_pdf(fonts={"Fixture": b"bad"}, fallback=["Fixture"])
    with pytest.raises(ValueError, match="save fonts: an option of SVG, image, and PDF export"):
        chart().save(str(tmp_path / "chart.html"), fonts=unicode_fonts())


@pytest.mark.parametrize("method", ["to_pdf", "to_svg"])
def test_static_export_counts_weighted_faces_before_reading_or_encoding(monkeypatch, method):
    def unexpected(*args, **kwargs):
        pytest.fail("font transport started before the face count was checked")

    monkeypatch.setattr(Path, "open", unexpected)
    monkeypatch.setattr(_render.base64, "b64encode", unexpected)
    monkeypatch.setattr(_render, "_engine", unexpected)
    fonts = {f"Font {i}": {"normal": "missing.ttf", "bold": "missing.ttf"} for i in range(33)}
    with pytest.raises(ValueError, match=f"{method} fonts: export supports at most 64 font faces"):
        getattr(chart(), method)(fonts=fonts)


@pytest.mark.parametrize("method", ["to_pdf", "to_svg", "to_png"])
def test_static_export_checks_all_byte_lengths_before_reading_or_encoding(monkeypatch, method):
    def unexpected(*args, **kwargs):
        pytest.fail("font transport started before byte lengths were checked")

    monkeypatch.setattr(Path, "open", unexpected)
    monkeypatch.setattr(_render.base64, "b64encode", unexpected)
    monkeypatch.setattr(_render, "_engine", unexpected)
    with pytest.raises(
        ValueError, match=f'{method} fonts: the "Large" normal face exceeds the 32 MiB limit'
    ):
        getattr(chart(), method)(
            fonts={"Path": "missing.ttf", "Large": bytes(32 * 1024 * 1024 + 1)}
        )


@pytest.mark.parametrize("method", ["to_pdf", "to_svg", "to_png"])
def test_static_export_bounds_path_reads_before_encoding(monkeypatch, method):
    limit = 32 * 1024 * 1024
    reads = []

    class FontFile(BytesIO):
        def read(self, size=-1):
            reads.append(size)
            assert size == limit + 1
            return bytes(size)

    def unexpected(*args, **kwargs):
        pytest.fail("oversized path was encoded or sent to V8")

    monkeypatch.setattr(Path, "open", lambda self, mode: FontFile())
    monkeypatch.setattr(_render.base64, "b64encode", unexpected)
    monkeypatch.setattr(_render, "_engine", unexpected)
    with pytest.raises(
        ValueError, match=f'{method} fonts: the "Large" normal face exceeds the 32 MiB limit'
    ):
        getattr(chart(), method)(fonts={"Large": "large.ttf"})
    assert reads == [limit + 1]


def test_unicode_pdf_preserves_composed_and_decomposed_input():
    pdf = unicode_chart("íí A·B OʼBrien ä").to_pdf(fonts=unicode_fonts())
    assert pdf.startswith(b"%PDF")
    with pytest.raises(Exception, match="cannot position combining sequence"):
        unicode_chart("x́").to_pdf(fonts=unicode_fonts())


@pytest.mark.parametrize("flags", [2, 0x200])
def test_unicode_pdf_rejects_restricted_embedding(flags):
    font = bytearray((FONT_FIXTURES / "sans.ttf").read_bytes())
    for index in range(struct.unpack_from(">H", font, 4)[0]):
        at = 12 + index * 16
        if font[at : at + 4] == b"OS/2":
            offset = struct.unpack_from(">I", font, at + 8)[0]
            struct.pack_into(">H", font, offset + 8, flags)
    # Every glyph is covered, so the refusal is the embedding's, not a missing glyph's.
    fonts = {**unicode_fonts(), "Fixture": bytes(font)}
    with pytest.raises(Exception, match="fsType"):
        unicode_chart().to_pdf(fonts=fonts, fallback=["Symbols"])


@pytest.mark.skipif(shutil.which("pdftotext") is None, reason="Poppler is not installed")
def test_unicode_pdf_text_extraction(tmp_path):
    path = tmp_path / "unicode.pdf"
    unicode_chart().save(str(path), fonts=unicode_fonts(), fallback=["Symbols"])
    result = subprocess.run(
        ["pdftotext", str(path), "-"], capture_output=True, text=True, check=True
    )
    assert UNICODE_TEXT in result.stdout


def test_png_export(tmp_path):
    path = tmp_path / "chart.png"
    chart().save(str(path))
    assert path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
    with pytest.raises(
        ValueError,
        match='save path: expected a ".html", ".svg", ".png", ".jpg", ".jpeg", ".webp", or ".pdf"',
    ):
        chart().save(str(tmp_path / "chart.gif"))


def test_css_variables_export_their_fallbacks_and_refuse_without_one():
    image = pytest.importorskip("PIL.Image")

    def painted(stroke):
        return hg.Chart(
            {"x": [0, 1, 2], "y": [1, 1, 1]},
            width=200,
            height=100,
            x={"show": False, "grid": False},
            y={"show": False, "grid": False, "domain": [0, 2]},
        ).line(x="x", y="y", stroke=stroke, stroke_width=10)

    chart = painted("var(--brand, #ff0000)")
    svg = chart.to_svg()
    assert "var(" not in svg and 'stroke="#ff0000"' in svg
    pixels = np.asarray(image.open(BytesIO(chart.to_png())))
    assert tuple(pixels[50, 100]) == (255, 0, 0, 255)
    with pytest.raises(ValueError) as refused:
        painted("var(--brand)").to_png()
    assert str(refused.value) == (
        "line stroke is the CSS variable var(--brand), which only a chart in a page can "
        "read; give a fallback, as var(--name, #2a78d6)"
    )


@pytest.mark.contract("mark.z-index.order.png")
def test_marks_paint_as_declared_with_z_index_over_that():
    image = pytest.importorskip("PIL.Image")

    def layered(**red):
        return (
            hg.Chart(
                {"x": [0, 2], "y": [1, 1]},
                width=200,
                height=100,
                x={"show": False, "grid": False},
                y={"show": False, "grid": False, "domain": [0, 2]},
            )
            .line(x="x", y="y", stroke="#ff0000", stroke_width=20, **red)
            .rule(y=1, stroke="#00ff00", stroke_width=10, dash=[])
        )

    def middle(chart):
        pixels = np.asarray(image.open(BytesIO(chart.to_png())))
        return tuple(int(value) for value in pixels[52, 100])

    svg = layered().to_svg()
    assert svg.index('stroke="#ff0000"') < svg.index('stroke="#00ff00"')
    # The rule, declared after the line, paints over it; raised, the line covers the rule.
    assert middle(layered()) == (0, 255, 0, 255)
    assert middle(layered(z_index=1)) == (255, 0, 0, 255)


def test_labels_break_lines_in_every_format_with_supplied_fonts(tmp_path):
    image = pytest.importorskip("PIL.Image")
    rendered = (
        hg.Chart(
            DATA,
            width=400,
            height=200,
            title="Latency\nby host",
            theme={"style": {"text": {"font": "Fixture"}}},
        )
        .line(x="t", y="v")
        .rule(
            y=2,
            label={"text": "Target\n52.8%", "place": {"attachment": "start", "outside": True}},
        )
        .text(x=DATA["t"][1], y=2.5, label="two\nlines")
    )
    fonts = unicode_fonts()
    svg = rendered.to_svg(fonts=fonts)
    for first, second in [("Latency", "by host"), ("Target", "52.8%"), ("two", "lines")]:
        assert re.search(f">{re.escape(first)}</tspan><tspan[^>]*>{re.escape(second)}<", svg)
    # Only the title and description elements keep the text whole.
    assert "\n" not in re.sub(r"<(title|desc)[^<]*</(title|desc)>", "", svg)
    pixels = np.asarray(image.open(BytesIO(rendered.to_png(fonts=fonts))))
    assert pixels.shape == (200, 400, 4)
    path = tmp_path / "lines.pdf"
    rendered.save(path, fonts=fonts)
    assert path.read_bytes().startswith(b"%PDF")


def test_tick_labels_a_format_writes_in_lines_break_on_both_axes():
    days = {
        "t": np.arange("2026-10-20", "2026-11-04", dtype="datetime64[D]").astype("datetime64[ms]"),
        "v": np.arange(15.0),
    }

    def svg(**axes: object) -> str:
        return (
            hg.Chart(days, width=720, height=300, locale="en-US", time_zone="UTC", **axes)  # type: ignore[arg-type]
            .line(x="t", y="v")
            .to_svg()
        )

    lines = svg(
        x=hg.AxisOptions(format=hg.Format(time="%b %-d\n%Y")),
        y=hg.AxisOptions(format=hg.Format(number=",.0f", suffix="\nms")),
    )
    assert re.search(r">Oct 21</tspan><tspan[^>]*>2026<", lines)
    assert re.search(r">10</tspan><tspan[^>]*>ms<", lines)
    # Listed, with labels kept apart, the same.
    listed = svg(
        guides=[
            hg.axis("x", format=hg.Format(time="%b %-d\n%Y"), labels=hg.TickLabels(overlap="hide"))
        ]
    )
    assert re.search(r">Oct 21</tspan><tspan[^>]*>2026<", listed)


@pytest.mark.parametrize("theme", ["light", "dark", "high-contrast", "high-contrast-dark"])
def test_theme_palettes_are_the_colors_charts_give_their_series(theme):
    # Nine series, so the palette's colors come round again.
    names = [f"s{i}" for i in range(9)]
    data = {"x": [0] * 9, "v": list(range(9)), "s": names}
    svg = hg.Chart(data, width=400, height=200, theme=theme).bar(x="s", y="v", color="s").to_svg()
    swatch = r'<rect x="[^"]*" y="[^"]*" width="10" height="10" rx="2" fill="(#[0-9a-f]{6})"'
    palette = hg.THEME_PALETTES[theme]
    assert re.findall(swatch, svg) == [palette[i % len(palette)] for i in range(9)]


def test_a_categorical_color_field_gives_values_their_dictionary_slots():
    pd = pytest.importorskip("pandas")
    import herceg.express as hx

    frame = pd.DataFrame(
        {"site": pd.Categorical(["C"], categories=["A", "B", "C"]), "x": [1.0], "v": [3.0]}
    )
    # The light theme's first and third palette colors: "C" takes the third.
    first, third = "#3266d6", "#109e7f"
    charts = [
        hg.Chart(frame, width=200, height=120).bar(x="site", y="v", color="site", series=False),
        hg.Chart(frame, width=200, height=120).bar(x="site", y="v", color="site"),
        hg.Chart(frame, width=200, height=120).line(x="x", y="v", color="site"),
        hx.lineplot(frame, x="x", y="v", color="site"),
    ]
    for chart in charts:
        svg = chart.to_svg()
        assert third in svg and first not in svg
    # Groups that keep no observations make summaries of no rows.
    missing = frame.assign(v=[float("nan")], k=["a"])
    for plot in [hx.boxplot, hx.boxenplot, hx.violinplot]:
        assert plot(missing, x="k", y="v", color="site").to_svg().startswith("<svg")


def font_collision_chart():
    labels = [f"{'t' * 20}{i}" for i in range(8)]
    return hg.Chart(
        {"x": labels, "y": range(8)},
        width=280,
        height=200,
        theme={"style": {"text": {"font": "Fixture"}}},
        guides=[hg.axis("x", labels=hg.TickLabels(overlap="hide"))],
    ).bar(x="x", y="y")


def test_svg_font_metrics_prevent_label_collisions_and_match_pdf(tmp_path):
    import zlib

    rendered = font_collision_chart()
    fonts = {"Fixture": FONT_FIXTURES / "sans.ttf"}
    svg = rendered.to_svg(fonts=fonts)
    root = ET.fromstring(svg)
    assert root.get("font-family") == "Fixture"
    assert "@font-face" not in svg and "data:font" not in svg

    def positions(svg):
        return [
            float(text.get("x"))
            for text in ET.fromstring(svg).iter("{http://www.w3.org/2000/svg}text")
            if text.text and text.text.startswith("t" * 20)
        ]

    # Noto's t is 0.361 em, versus Helvetica's 0.278 em; digits are 0.572 em.
    # Check widths independently of the measurer used by the export bridge.
    width = (20 * 0.361 + 0.572) * float(root.get("font-size"))
    estimated = positions(rendered.to_svg())
    measured = positions(svg)
    assert len(measured) >= 2 and len(measured) < len(estimated)
    assert any(right - left < width for left, right in zip(estimated, estimated[1:], strict=False))
    assert all(
        right - left >= width + 4 for left, right in zip(measured, measured[1:], strict=False)
    )
    pdf = rendered.to_pdf(fonts=fonts)
    # The labels selected by SVG measurement are exactly those drawn in PDF.
    content = zlib.decompress(re.search(rb"stream\n(.*?)\nendstream", pdf, re.DOTALL)[1])
    assert content.count(b" Tj") == len(list(root.iter("{http://www.w3.org/2000/svg}text")))
    pdf_positions = [
        float(x) + width / 2
        for x, codes in re.findall(rb"1 0 0 -1 (\S+) \S+ Tm <([0-9A-F]+)> Tj", content)
        if len(codes) == 21 * 4
    ]
    assert pdf_positions == pytest.approx(measured, abs=0.1)

    hg.save(rendered, tmp_path / "font.svg", fonts=fonts)
    saved = (tmp_path / "font.svg").read_text()
    assert re.sub(r"herceg-svg-\d+", "id", saved) == re.sub(r"herceg-svg-\d+", "id", svg)


@pytest.mark.parametrize("weighted", [False, True])
@pytest.mark.parametrize("family", ["Fixture", "serif"])
def test_png_renders_supplied_font_pixels_with_paths_bytes_and_aliases(tmp_path, weighted, family):
    import resvg_py

    image = pytest.importorskip("PIL.Image")
    rendered = hg.Chart(
        DATA,
        title="tttttttt latency",
        width=400,
        height=200,
        theme={"style": {"text": {"font": family}}},
    ).line(x="t", y="v")
    fonts = (
        {family: unicode_fonts()["Fixture"]}
        if weighted
        else {family: str(FONT_FIXTURES / "sans.ttf")}
    )
    svg = rendered.to_svg(fonts=fonts)
    actual = rendered.to_png(fonts=fonts)
    # Independent reference: original files selected by their native family,
    # rather than the mapping's alias. This also checks the bold title face.
    native_svg = svg.replace(f'font-family="{family}"', 'font-family="Noto Sans"')
    paths = [str(FONT_FIXTURES / "sans.ttf")]
    if weighted:
        paths.append(str(FONT_FIXTURES / "sans-bold.ttf"))
    expected = resvg_py.svg_to_bytes(
        svg_string=native_svg, zoom=1, font_files=paths, skip_system_fonts=True
    )
    fallback = resvg_py.svg_to_bytes(svg_string=svg, zoom=1)
    pixels = np.asarray(image.open(BytesIO(actual)))
    assert pixels.shape == (200, 400, 4)
    assert np.array_equal(pixels, np.asarray(image.open(BytesIO(expected))))
    assert np.count_nonzero(pixels != np.asarray(image.open(BytesIO(fallback)))) > 100
    path = tmp_path / "font.PNG"
    hg.save(rendered, path, fonts=fonts)
    assert path.read_bytes() == actual
    assert rendered.to_png(fonts=fonts) == actual


def test_cff_fonts_measure_and_draw_svg_and_png_and_pdf_refuses_them(tmp_path):
    import resvg_py

    image = pytest.importorskip("PIL.Image")
    rendered = hg.Chart(
        DATA,
        title="tttttttt latency",
        width=400,
        height=200,
        theme={"style": {"text": {"font": "Brand"}}},
    ).line(x="t", y="v")
    # A face with CFF outlines in a file named as TrueType, as brand fonts often are.
    brand = tmp_path / "Brand-Regular.ttf"
    brand.write_bytes((FONT_FIXTURES / "sans-cff.otf").read_bytes())
    fonts = {"Brand": brand}
    svg = rendered.to_svg(fonts=fonts)
    same = re.sub(
        r"herceg-svg-\d+", "id", rendered.to_svg(fonts={"Brand": FONT_FIXTURES / "sans.ttf"})
    )
    assert re.sub(r"herceg-svg-\d+", "id", svg) == same
    actual = rendered.to_png(fonts=fonts)
    expected = resvg_py.svg_to_bytes(
        svg_string=svg.replace('font-family="Brand"', 'font-family="Noto Sans"'),
        zoom=1,
        font_files=[str(FONT_FIXTURES / "sans-cff.otf")],
        skip_system_fonts=True,
    )
    truetype = resvg_py.svg_to_bytes(
        svg_string=svg.replace('font-family="Brand"', 'font-family="Noto Sans"'),
        zoom=1,
        font_files=[str(FONT_FIXTURES / "sans.ttf")],
        skip_system_fonts=True,
    )
    pixels = np.asarray(image.open(BytesIO(actual)))
    assert np.array_equal(pixels, np.asarray(image.open(BytesIO(expected))))
    # The text is drawn as the TrueType face draws it: the outlines are the same shapes.
    assert np.count_nonzero(pixels != np.asarray(image.open(BytesIO(truetype)))) < 400
    with pytest.raises(hg.ChartError) as refused:
        rendered.to_pdf(fonts=fonts)
    assert str(refused.value) == (
        'to_pdf fonts: the "Brand" normal face has CFF outlines; PDF embedding needs '
        "TrueType (glyf) outlines; SVG and PNG accept this font"
    )


@pytest.mark.parametrize("fails", [False, True])
def test_png_removes_temporary_font_files_even_when_rasterization_fails(monkeypatch, fails):
    import resvg_py

    paths = []
    draw = resvg_py.svg_to_bytes

    def rasterize(**options):
        paths.extend(Path(path) for path in options["font_files"])
        assert paths and all(path.is_file() for path in paths)
        for path in paths:
            data = path.read_bytes()
            padded = data + bytes(-len(data) % 4)
            assert sum(word[0] for word in struct.iter_unpack(">I", padded)) % 2**32 == 0xB1B0AFBA
        if fails:
            raise ValueError("rasterization failed")
        return draw(**options)

    monkeypatch.setattr(resvg_py, "svg_to_bytes", rasterize)
    options = {"fonts": {"Fixture": (FONT_FIXTURES / "sans.ttf").read_bytes()}}
    if fails:
        with pytest.raises(ValueError, match="rasterization failed"):
            unicode_chart("Font").to_png(**options)
    else:
        assert unicode_chart("Font").to_png(**options)[:8] == b"\x89PNG\r\n\x1a\n"
    assert all(not path.parent.exists() for path in paths)


@pytest.mark.parametrize("method", ["to_svg", "to_png"])
def test_svg_and_png_validate_fonts_in_the_callers_spelling(method, tmp_path):
    export = getattr(unicode_chart("Font"), method)
    with pytest.raises(ValueError, match=f"{method} fonts:.*Malformed font"):
        export(fonts={"Fixture": b"bad"})
    with pytest.raises(ValueError, match=f'{method} fonts: expected weights "normal" or "bold"'):
        export(fonts={"Fixture": {"regular": b"bad"}})
    with pytest.raises(ValueError, match=f"{method} fonts:.*is not registered"):
        export(fonts={"Other": FONT_FIXTURES / "sans.ttf"})
    suffix = ".svg" if method == "to_svg" else ".png"
    with pytest.raises(ValueError, match="save fonts:.*Malformed font"):
        hg.save(unicode_chart("Font"), tmp_path / f"bad{suffix}", fonts={"Fixture": b"bad"})
    assert not (tmp_path / f"bad{suffix}").exists()


@pytest.mark.parametrize("extension", ["html", "svg", "png", "PDF"])
def test_module_save_dispatches_single_charts_like_chart_save(tmp_path, extension):
    item = chart()
    path = tmp_path / f"module.{extension}"
    options: dict[str, Any] = (
        {"page_size": "A4", "title": "Report"}
        if extension == "PDF"
        else {"dpi": 288}
        if extension == "png"
        else {}
    )
    hg.save(item, path, **options)
    item.save(tmp_path / f"method.{extension}", **options)
    actual = path.read_bytes()
    expected = (tmp_path / f"method.{extension}").read_bytes()
    if extension in ("html", "svg"):
        # HTML mount IDs and SVG resource IDs are unique for each export.
        pattern = rb"herceg-[0-9a-f]{12}\b|herceg-svg-\d+"
        actual = re.sub(pattern, b"id", actual)
        expected = re.sub(pattern, b"id", expected)
    assert actual == expected
    if extension == "png":
        assert path.read_bytes() == item.to_png(dpi=288)
    assert not hasattr(hg, "save_pdf")


@pytest.mark.parametrize(
    ("name", "problem"),
    [
        ("report.svg", "one PDF or HTML file, not svg; use a .pdf or .html extension"),
        ("report", 'expected a ".html"'),
    ],
)
def test_module_save_refuses_chart_sequences_in_formats_of_one_chart(tmp_path, name, problem):
    path = tmp_path / name
    with pytest.raises(ValueError, match=f"save path: .*{re.escape(problem)}"):
        hg.save([chart()], path)
    assert not path.exists()


def test_several_charts_share_one_html_page_and_its_engine(tmp_path):
    english = hg.Chart({"x": [1, 2], "y": [3, 4]}, title="First").line(x="x", y="y")
    german = hg.Chart(
        {"x": ["a", "b"], "y": [3, 4]},
        locale="de-DE",
        messages={"chartSummary": "{kinds} mit {count} Reihen."},
    ).bar(x="x", y="y")
    pie = hg.pie({"k": ["a", "b"], "v": [1, 2]}, "k", "v")

    def ids_out(html):
        return re.sub(r"herceg-[0-9a-f]{12}\b", "id", html)

    page = hg.to_html([english, german, pie, german])
    assert page.count("hercegPython.add(") == 1
    assert page.count("hercegPython.render(") == 4
    assert '<html lang="en">' in page
    assert "<title>First</title>" in page
    # The page's language is not said again; another chart's is, on its element.
    assert re.findall(r'<div id="id"( lang="[^"]*")? style', ids_out(page)) == [
        "",
        ' lang="de-DE"',
        "",
        ' lang="de-DE"',
    ]
    hg.save([english, german, pie, german], tmp_path / "report.html")
    assert ids_out((tmp_path / "report.html").read_text(encoding="utf-8")) == ids_out(page)
    for full_page in (True, False):
        alone = english.to_html(full_page=full_page)
        assert ids_out(hg.to_html(english, full_page=full_page)) == ids_out(alone)


def test_module_save_refuses_options_a_page_does_not_take(tmp_path):
    path = tmp_path / "report.html"
    for options in ({"dpi": 300}, {"size": []}):
        with pytest.raises(hg.ChartError, match=r"^save (dpi|size): an option of"):
            hg.save([chart()], path, **options)
    assert not path.exists()
    hg.save([chart()], path, fallback=[])


def test_html_of_several_charts_names_the_one_refused(tmp_path):
    unscaled = hg.Channel(field="g", scale="missing")
    refused = hg.Chart({"x": [1], "g": ["a"]}).point(
        x="x", y="x", encode=hg.Encodings(color=unscaled)
    )
    with pytest.raises(hg.ChartError, match=r"^to_html charts\[1\] point encode color") as raised:
        hg.to_html([chart(), refused])
    assert raised.value.path == "charts[1].marks[0].encode.color.scale"
    with pytest.raises(hg.ChartError, match=r"^save charts\[1\] point encode color"):
        hg.save([chart(), refused], tmp_path / "report.html")
    assert not (tmp_path / "report.html").exists()


def test_module_save_names_options_it_does_not_take(tmp_path):
    path = tmp_path / "report.pdf"
    with pytest.raises(TypeError) as raised:
        hg.save([chart()], path, page_sizes="A4")  # type: ignore[call-arg]
    assert str(raised.value) == "save page_sizes: no such option; did you mean 'page_size'?"
    assert not path.exists()


def test_titles_and_labels_cannot_break_out_of_the_script():
    nasty = "<!--<script></script><img src=x onerror=alert(1)>"
    page = (
        hg.Chart({"x": [1, 2], "y": [3, 4], nasty: ["a", nasty]}, title=nasty)
        .line(x="x", y="y", series=nasty)
        .to_html()
    )
    script = page.split("hercegPython.render(", 1)[1]
    assert "<" not in script.split("</script>", 1)[0]


def test_export_does_not_keep_the_interpreter_alive():
    code = (
        "import herceg as hg; "
        "print(len(hg.line({'x': [1, 2], 'y': [3, 4]}, x='x', y='y').to_svg()) > 0)"
    )
    result = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, timeout=60, check=True
    )
    assert result.stdout.strip() == "True"


def test_pdf_document_matches_typescript_with_independent_buffers(tmp_path):
    charts = [chart(), hg.Chart({"x": [50, 60], "y": [90, 100]}, title="Second").line(x="x", y="y")]
    options = {"page_size": "Letter", "orientation": "landscape", "margin": 40, "title": "Report"}
    pdf = hg.to_pdf(charts, **options)
    assert b"/Count 2" in pdf
    assert pdf.count(b"/MediaBox [0 0 792 612]") == 2
    assert pdf.count(b"/S /Document") == 1 and pdf.count(b"/S /Figure") == 2
    assert b"/StructParents 0" in pdf and b"/StructParents 1" in pdf
    assert b"/ParentTreeNextKey 2" in pdf and b"/Lang (en-US)" in pdf
    assert "Report".encode("utf-16-be").hex().upper().encode() in pdf
    alternatives = re.findall(rb"/Alt <FEFF([0-9A-F]*)>", pdf)
    assert "Latency" in bytes.fromhex(alternatives[0].decode()).decode("utf-16-be")
    assert "Second" in bytes.fromhex(alternatives[1].decode()).decode("utf-16-be")
    path = tmp_path / "report.PDF"
    hg.save(charts, path, **options)
    assert path.read_bytes() == pdf
    pages = [c.to_spec() for c in charts]
    payload = {
        "pages": [
            {"spec": spec, "buffers": [base64.b64encode(b).decode() for b in buffers]}
            for spec, buffers in pages
        ]
    }
    loader = (ROOT / "packages/herceg/src/from-spec.ts").as_uri()
    entry = tmp_path / "document.mts"
    entry.write_text(
        f"const {{ specToPDF }} = await import({json.dumps(loader)});\n"
        "const { readFileSync } = await import('node:fs');\n"
        "const { pages } = JSON.parse(readFileSync(0, 'utf8'));\n"
        "const decoded = pages.map(p => ({spec: p.spec,\n"
        "buffers: p.buffers.map(b => Buffer.from(b, 'base64'))}));\n"
        "process.stdout.write(specToPDF(decoded, {pageSize: 'Letter', orientation: 'landscape',\n"
        "margin: 40, title: 'Report'}));\n",
        encoding="utf-8",
    )
    result = subprocess.run(
        ["node", "--experimental-strip-types", str(entry)],
        input=json.dumps(payload).encode(),
        capture_output=True,
        check=True,
    )
    assert result.stdout == pdf
    assert hg.to_pdf([chart()], title="Latency", language="en-US").startswith(b"%PDF")


def test_pdf_document_embeds_each_face_once_and_preserves_later_glyphs(tmp_path):
    charts = [unicode_chart("é"), unicode_chart("Ω Мир 𝌀")]
    fonts = unicode_fonts()
    pdf = hg.to_pdf(charts, fonts=fonts, fallback=["Symbols"], title="Unicode report")
    assert pdf.count(b"/FontFile2") == 3  # normal, bold, and symbol fallback
    first = hg.to_pdf(charts, fonts=fonts, fallback=["Symbols"], title="Unicode report")
    unicode_chart("Other").to_pdf(fonts=fonts)
    assert hg.to_pdf(charts, fonts=fonts, fallback=["Symbols"], title="Unicode report") == first
    path = tmp_path / "unicode-report.pdf"
    hg.save(charts, path, fonts=fonts, fallback=["Symbols"], title="Unicode report")
    assert path.read_bytes() == pdf
    if shutil.which("pdftotext"):
        text = subprocess.run(
            ["pdftotext", str(path), "-"], capture_output=True, text=True, check=True
        ).stdout
        assert "é" in text and "Ω Мир 𝌀" in text and "\f" in text


@pytest.mark.parametrize(
    "options, location",
    [
        ({"page_size": "Legal"}, "page_size"),
        ({"orientation": "landscape"}, "orientation"),
        ({"margin": -1}, "margin"),
        ({"margin": float("nan")}, "margin"),
        ({"margin": float("inf")}, "margin"),
        ({"page_size": "A4", "margin": 300}, "margin"),
    ],
)
def test_pdf_page_options_validate_in_python(options, location):
    with pytest.raises(ValueError, match=f"to_pdf {location}:"):
        hg.to_pdf([chart()], **options)
    with pytest.raises(ValueError, match=f"to_pdf {location}:"):
        chart().to_pdf(**options)


def test_pdf_document_rejects_empty_and_non_chart_pages(tmp_path):
    with pytest.raises(ValueError, match="to_pdf charts: expected"):
        hg.to_pdf([])
    with pytest.raises(hg.ChartError, match=r"to_pdf charts\[1\]: expected an hg.Chart; received"):
        hg.to_pdf([chart(), "invalid"])
    with pytest.raises(ValueError, match="save charts:"):
        hg.save([], tmp_path / "report.pdf")
    assert not (tmp_path / "report.pdf").exists()
    with pytest.raises(ValueError, match="save path:"):
        hg.save([chart()], tmp_path / "report.svg")
    with pytest.raises(ValueError, match="save page_size:"):
        chart().save(tmp_path / "chart.svg", page_size="A4")
    chart().save(tmp_path / "single.pdf", page_size="A4", title="Report")
    assert (tmp_path / "single.pdf").read_bytes() == chart().to_pdf(page_size="A4", title="Report")


@pytest.mark.parametrize(
    "options",
    [
        {},
        {"margin": 0},
        {"page_size": "A4"},
        {"title": "Report"},
        {"language": "en-GB"},
        {"subject": "Report description"},
    ],
)
def test_single_pdf_metadata_matches_module_sequence_and_paper_options(tmp_path, options):
    item = hg.Chart(
        {"x": [0, 1], "y": [2, 3]},
        title="Chart title",
        description="Chart description",
        locale="de-DE",
    ).line(x="x", y="y")
    pdf = item.to_pdf(**options)
    assert hg.to_pdf(item, **options) == pdf
    assert hg.to_pdf([item], **options) == pdf
    assert hg.to_pdf((item,), **options) == pdf
    title = options.get("title", "Chart title")
    subject = options.get("subject", "Chart description")
    assert b"/Title <FEFF" + title.encode("utf-16-be").hex().upper().encode() + b">" in pdf
    assert b"/Subject <FEFF" + subject.encode("utf-16-be").hex().upper().encode() + b">" in pdf
    language = options.get("language", "en")
    assert f"/Lang ({language})".encode() in pdf
    hg.save(item, tmp_path / "module.pdf", **options)
    item.save(tmp_path / "method.pdf", **options)
    assert (tmp_path / "module.pdf").read_bytes() == pdf
    assert (tmp_path / "method.pdf").read_bytes() == pdf


def test_mixed_pdf_languages_scope_visible_content_and_english_alternatives():
    import zlib

    charts = [
        hg.Chart({"x": [0, 1], "y": [2, 3]}, locale=locale).line(x="x", y="y")
        for locale in ["de-DE", "fr-FR"]
    ]
    pdf = hg.to_pdf(charts, language="en-GB")
    assert b"/Lang (en-GB)" in pdf
    figures = re.findall(rb"/Type /StructElem /S /Figure .*? >>", pdf)
    assert len(figures) == 2 and all(b"/Lang" not in figure for figure in figures)
    streams = [
        zlib.decompress(data) for data in re.findall(rb"stream\n(.*?)\nendstream", pdf, re.DOTALL)
    ]
    for locale in ["de-DE", "fr-FR"]:
        matching = [
            content
            for content in streams
            if f"/Span << /Lang ({locale}) >> BDC".encode() in content
        ]
        assert len(matching) == 1
        content = matching[0]
        assert content.index(b"/Figure << /MCID 0 >> BDC") < content.index(b"/Span")
        assert content.endswith(b"EMC\nEMC\n")


@pytest.mark.parametrize("locale, language", [("en-US", "fr-FR"), ("fr-FR", "en-US")])
@pytest.mark.parametrize("shape, embedded", [("single", False), ("multiple", True)])
def test_pdf_summary_language_uses_catalog_not_chart_locale(
    tmp_path, locale, language, shape, embedded
):
    import zlib

    item = hg.Chart(
        {"x": [0, 1], "y": [2, 3]}, locale=locale, theme={"style": {"text": {"font": "Fixture"}}}
    ).line(x="x", y="y")
    charts = {
        "single": item,
        "multiple": [item, item],
    }[shape]
    options = {"language": language}
    if embedded:
        options["fonts"] = unicode_fonts()
    pdf = hg.to_pdf(charts, **options)
    catalog = re.search(rb"/Type /Catalog [^\n]*", pdf)[0]
    assert f"/Lang ({language})".encode() in catalog
    figures = re.findall(rb"/Type /StructElem /S /Figure .*? >>", pdf)
    assert len(figures) == (2 if shape == "multiple" else 1)
    for figure in figures:
        summary = re.search(rb"/Alt <FEFF([0-9A-F]*)>", figure)[1]
        assert (
            bytes.fromhex(summary.decode())
            .decode("utf-16-be")
            .startswith("Line chart with 1 series.")
        )
        if language == "fr-FR":
            assert f"/Lang ({'en-US' if locale == 'en-US' else 'en'})".encode() in figure
        else:
            assert b"/Lang" not in figure
    streams = [
        zlib.decompress(data) for data in re.findall(rb"stream\n(.*?)\nendstream", pdf, re.DOTALL)
    ]
    assert sum(f"/Span << /Lang ({locale}) >> BDC".encode() in data for data in streams) == len(
        figures
    )
    hg.save(charts, tmp_path / "module.pdf", **options)
    assert (tmp_path / "module.pdf").read_bytes() == pdf
    if shape == "single":
        assert item.to_pdf(**options) == pdf
        item.save(tmp_path / "method.pdf", **options)
        assert (tmp_path / "method.pdf").read_bytes() == pdf


def test_pdf_module_validates_chart_sequences_and_reports_fitting_correction(tmp_path):
    with pytest.raises(hg.ChartError, match="to_pdf charts: expected"):
        hg.to_pdf(42)
    with pytest.raises(hg.ChartError, match=r"save charts\[1\]: expected an hg.Chart; received"):
        hg.save([chart(), "invalid"], tmp_path / "invalid.pdf")
    assert not (tmp_path / "invalid.pdf").exists()
    with pytest.raises(hg.ChartError, match="save charts: expected"):
        hg.save(42, tmp_path / "invalid.pdf")
    large = hg.Chart(width=1e16, height=320)
    with pytest.raises(ValueError, match="to_pdf scale:.*; reduce chart dimensions or margins"):
        hg.to_pdf(large, page_size="A4")
    with pytest.raises(ValueError, match="save scale:.*; reduce chart dimensions or margins"):
        large.save(tmp_path / "too-large.pdf", page_size="A4")
    assert not (tmp_path / "too-large.pdf").exists()
    with pytest.raises(ValueError, match="save scale:.*; reduce chart dimensions or margins"):
        hg.save([large], tmp_path / "too-large.pdf", page_size="A4")
    assert not (tmp_path / "too-large.pdf").exists()
    with pytest.raises(ValueError, match="save subject:.*; save to a .pdf path or drop subject"):
        chart().save(tmp_path / "chart.svg", subject="Description")
