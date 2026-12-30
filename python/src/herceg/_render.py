"""Output: HTML with herceg embedded, notebook display, and static SVG, PNG, and PDF."""

from __future__ import annotations

import atexit
import base64
import gzip
import html as _html
import io
import itertools
import json
import math
import os
import re
import struct
import tempfile
import threading
import uuid
import webbrowser
import zlib
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import Future
from contextlib import suppress
from functools import cache, partial
from importlib.resources import files
from os import PathLike
from pathlib import Path
from queue import SimpleQueue
from typing import TYPE_CHECKING, Any, Literal, TypedDict, cast

from ._data import listlike
from ._errors import (
    ChartError,
    Hint,
    check_hints,
    is_finite,
    is_number,
    native,
    shown,
    unknown_option,
    warn,
)
from ._export import ExportPlan, LengthUnit, plan_export
from ._items import SvgItemOutput, item_output_of
from ._omissions import OmissionReport, ReportedOutput, report_of

if TYPE_CHECKING:
    from ._chart import Chart

FontData = bytes | str | PathLike[str]
FontWeight = Literal["normal", "bold"]
Fonts = Mapping[str, FontData | Mapping[FontWeight, FontData]]
#: How a standalone SVG sizes: at the chart's size, or as CSS or its container says.
SvgSizing = Literal["fixed", "fluid"]
#: How SVG strokes scale with the SVG: with it, or keeping their width in pixels.
StrokeScaling = Literal["scale", "fixed"]
#: What ``to_image`` writes.
ImageFormat = Literal["png", "jpeg", "webp"]
#: What ``save`` writes.
SaveFormat = Literal["html", "svg", "png", "jpeg", "webp", "pdf"]
PdfPageSize = Literal["A4", "Letter"]
PdfOrientation = Literal["portrait", "landscape"]
_FONT_LIMIT = 32 * 1024 * 1024

# Text an output takes, or None.
_TEXT = Hint(frozenset({str}), (), True)


def asset_path(name: str) -> Path:
    """A JavaScript bundle, or the spec's schema, shipped in the package (built
    by `npm run build:python`)."""
    path = Path(str(files("herceg") / "static" / name))
    if not path.exists():
        raise RuntimeError(
            f"herceg's {name} is missing. In a source checkout, "
            "run `npm run build:python` from the repository root."
        )
    return path


def asset(name: str) -> str:
    return asset_path(name).read_text(encoding="utf-8")


def _encoded(buffers: list[bytes]) -> list[str]:
    return [base64.b64encode(buffer).decode("ascii") for buffer in buffers]


def _buffers_json(buffers: list[bytes]) -> str:
    """Columns as HTML's script takes them: base64, or ``{"gzip": base64}`` for
    those that compress well. Base64 needs no escapes in JSON or HTML."""
    texts = []
    for buffer in buffers:
        packed = _shrinks(buffer)
        text = base64.b64encode(gzip.compress(buffer, 1, mtime=0) if packed else buffer).decode()
        texts.append(f'{{"gzip":"{text}"}}' if packed else f'"{text}"')
    return f"[{','.join(texts)}]"


def _shrinks(buffer: bytes) -> bool:
    """Whether compressing a column saves a quarter of it or more, as 64 KB from
    its middle say: noise would take longer to compress than its bytes to write."""
    start = len(buffer) // 2
    sample = buffer[start : start + 65536]
    return len(buffer) > 4096 and len(gzip.compress(sample, 1)) < 0.75 * len(sample)


_SCRIPT_ESCAPES = {
    ord("<"): "\\u003c",
    ord(">"): "\\u003e",
    ord("&"): "\\u0026",
    0x2028: "\\u2028",
    0x2029: "\\u2029",
}


def _script_json(value: Any) -> str:
    """JSON safe inside a <script> element: no character can end or alter it."""
    return json.dumps(value, separators=(",", ":")).translate(_SCRIPT_ESCAPES)


def escape_html(text: str, *, url: bool = False) -> str:
    """Display text as in the engine's SVG, without characters XML 1.0 forbids."""
    # In URLs, keep adjacent parts apart. Dropping a control could form "//host".
    replacement = "\ufffd" if url else ""
    if re.search(r"[\ud800-\udfff]", text):
        # A pair written as two escapes represents one scalar, as in JavaScript.
        text = text.encode("utf-16-le", "surrogatepass").decode(
            "utf-16-le", "replace" if url else "ignore"
        )
    return _html.escape(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", replacement, text))


@cache
def _pack(name: str) -> str:
    """A pack of the engine's code, as HTML embeds it: gzip in base64, a string of JavaScript."""
    return f'"{base64.b64encode(asset_path(f"page/{name}.js.gz").read_bytes()).decode("ascii")}"'


@cache
def _page_manifest() -> dict[str, Any]:
    return cast(dict[str, Any], json.loads(asset("page/manifest.json")))


def _given(value: Any, path: Sequence[str]) -> bool:
    """Whether ``path`` leads to something given in ``value``, "*" standing for any key."""
    if not path:
        return value is not None and value is not False
    if not isinstance(value, dict):
        return False
    found = value.values() if path[0] == "*" else [value.get(path[0])]
    return any(_given(each, path[1:]) for each in found)


def _families(spec: dict[str, Any]) -> list[str]:
    """The families of marks and features ``spec`` names, by the table the build
    writes of them (packages/herceg/src/web/families.ts)."""
    needs = _page_manifest()
    marks = {needs["marks"].get(mark["type"]) for mark in spec["marks"]}
    return [
        *sorted(marks - {None}),
        *(
            family
            for family, paths in needs["features"].items()
            if any(_given(spec, path.split(".")) for path in paths)
        ),
    ]


#: A chart's spec and buffers, as ``Chart.to_spec`` returns them.
_Drawn = tuple[dict[str, Any], list[bytes]]


def html(charts: Sequence[_Drawn], *, full_page: bool = True) -> str:
    """HTML that renders charts one below the other: the engine's code for
    them all, once, and each one's spec and base64 buffers."""
    # Packs are unpacked in this order, as far as the page's charts need them.
    families = dict.fromkeys(family for spec, _ in charts for family in _families(spec))
    packs = ",".join(map(_pack, ["base", *families, "later"]))
    engine = f"<script>{asset('page/loader.js')}hercegPython.add({packs});</script>\n"
    # The page is in the first chart's language, and titled as it is.
    first = charts[0][0]
    language = _language(first)
    # Fragments on one page share the first one's engine, so charts with the
    # same `sync` name share cursor and zoom.
    body = "\n".join(
        _element(spec, buffers, page_language=language, engine=engine if i == 0 else "")
        for i, (spec, buffers) in enumerate(charts)
    )
    if not full_page:
        return body
    given = first.get("title", (first.get("messages") or {}).get("chart", "Chart"))
    title = escape_html(given["text"] if isinstance(given, dict) else given)
    lang = f' lang="{escape_html(language)}"' if language else ""
    # Several charts keep apart, and whole on the sheets of a printed page.
    several = "body>div{margin-bottom:16px;break-inside:avoid}" if len(charts) > 1 else ""
    return (
        f'<!doctype html>\n<html{lang}>\n<head>\n<meta charset="utf-8">\n'
        f"<title>{title}</title>\n"
        # White of its own: a notebook's frame would show the notebook, whose
        # colors the chart in it cannot read.
        "<style>body{margin:0;padding:8px;background:#fff;font-family:system-ui,sans-serif}"
        f"{several}</style>\n"
        f"</head>\n<body>\n{body}\n</body>\n</html>\n"
    )


def _element(
    spec: dict[str, Any], buffers: list[bytes], *, page_language: str | None, engine: str
) -> str:
    """A chart's element, saying its language where the page's is another, and
    the script that draws it there, after ``engine``."""
    element = f"herceg-{uuid.uuid4().hex[:12]}"
    width = f"{spec['width']}px" if "width" in spec else "100%"
    height = f"{spec.get('height', 320)}px"
    language = _language(spec)
    lang = f' lang="{escape_html(language or "")}"' if language != page_language else ""
    return (
        f'<div id="{element}"{lang} style="width:{width};height:{height}"></div>\n'
        f"{engine}"
        f'<script>hercegPython.render("{_page_manifest()["entry"]}", '
        f"document.getElementById({_script_json(element)}), "
        f"{_script_json(spec)}, {_buffers_json(buffers)});</script>"
    )


def _language(spec: dict[str, Any]) -> str | None:
    """The language a PDF of the chart says (herceg/pdf): the locale's where
    the summary is in it, and English where it is the chart's own; None where
    the summary is given and no locale is."""
    language = spec.get("locale")
    summary = "chartSummary" in (spec.get("messages") or {})
    if not summary and (language or "").split("-")[0].lower() != "en":
        return "en"
    return language


def notebook_html(spec: dict[str, Any], buffers: list[bytes], *, height: int | None) -> str:
    """The chart in an isolated iframe, as notebooks display it."""
    page = html([(spec, buffers)])
    frame_height = (height or 320) + 20
    return (
        f'<iframe srcdoc="{_html.escape(page, quote=True)}" '
        f'style="width:100%;height:{frame_height}px;border:0" '
        'sandbox="allow-scripts"></iframe>'
    )


#: The most memory V8 can use, in megabytes (its pointers reach no farther).
_HEAP = 4096
#: Bytes in V8's heap past which it is collected after an export: what a large
#: one leaves there would count against the next one's limit.
_LEFT_OVER = 2**26
#: Characters of output from which that is looked at, which takes 0.1 ms.
_LARGE_OUTPUT = 2**16
#: Bytes from which a column is written to the engine's own memory rather
#: than sent as text, which takes less time for less.
_LARGE_BUFFER = 2**16
#: The longest text V8 holds, less room for the name of what it is given to.
_LONGEST_TEXT = 2**29 - 100

#: Exports waiting for the thread that owns the engine and runs them one by
#: one, as V8 does; None ends it, and the engine with it: where processors
#: have memory protection keys, only the thread that started V8, and those it
#: started, may touch its memory. Callers only wait: they may be on any
#: thread, run an event loop, or be interrupted, which leaves the export to
#: end by itself. (A pool's thread would hold up the interpreter's exit if
#: interrupted as it starts, and take a lock all pools share.)
_exports: SimpleQueue[tuple[Future[Any], Callable[[], Any] | None]] = SimpleQueue()
#: Held by that thread for as long as it lives: a second one ends at once.
_exporting = threading.Lock()
#: That thread, by its identity, and the process it is in.
_exporter: tuple[int, int] | None = None


def _run_exports() -> None:
    global _exporter
    if not _exporting.acquire(blocking=False):
        return
    _exporter = (threading.get_ident(), os.getpid())
    while True:
        job, export = _exports.get()
        if export is None:
            if _engine.cache_info().currsize:
                _drop_engine(_engine())
            _exporter = None
            _exporting.release()
            job.set_result(None)
            return
        try:
            job.set_result(export())
        except BaseException as error:
            job.set_exception(error)
        # Not held while waiting for the next: they hold the chart's data.
        del job, export


def _on_exporter(export: Callable[[], Any]) -> Any:
    """What ``export`` returns, run by the thread that owns the engine."""
    if _exporter and _exporter[1] != os.getpid():
        raise RuntimeError(
            "herceg: static export cannot run in a process forked after its parent exported a "
            "chart (V8's threads stay behind); fork before the first export, or start the "
            'process with multiprocessing\'s "spawn"'
        )
    if _exporter and _exporter[0] == threading.get_ident():
        # A finalizer or profiler on that thread cannot wait for it.
        return export()
    if not _exporting.locked():
        try:
            threading.Thread(target=_run_exports, name="herceg-export", daemon=True).start()
        except RuntimeError:
            # As the interpreter exits, no thread starts.
            return export()
    job: Future[Any] = Future()
    _exports.put((job, export))
    return job.result()


def _end_exports() -> None:
    """Ends that thread and its engine, once it has run what it was given."""
    if _exporter and _exporter[1] == os.getpid():
        job: Future[Any] = Future()
        _exports.put((job, None))
        job.result()


@cache
def _engine() -> Any:
    try:
        from py_mini_racer import DEFAULT_V8_FLAGS, MiniRacer, init_mini_racer
    except ImportError as error:
        raise ImportError(
            "Static SVG, PNG, and PDF export need the `export` extra: pip install 'herceg[export]'"
        ) from error
    # Another user of mini-racer in the process may have started V8 with less.
    init_mini_racer(
        flags=(*DEFAULT_V8_FLAGS, f"--max-old-space-size={_HEAP}"), ignore_duplicate_init=True
    )
    engine = MiniRacer()
    # V8's thread must be stopped before interpreter shutdown, which
    # otherwise waits for it forever, and before that, what exports with it.
    atexit.register(engine.close)
    atexit.unregister(_end_exports)
    atexit.register(_end_exports)
    # V8 ends the whole process when its heap is full. Exports are stopped at
    # half of it: a single step, such as writing one long string, runs to its
    # end first, and needs the rest.
    engine.set_hard_memory_limit(engine.heap_stats()["heap_size_limit"] // 2)
    engine.eval(asset("herceg-static.js"))
    return engine


def _drop_engine(engine: Any) -> None:
    """Closes an engine that ran out of memory, which stays unusable; the
    next export starts another."""
    _engine.cache_clear()
    atexit.unregister(engine.close)
    engine.close()


#: A chart's columns, or those of each page of a document.
_Buffers = Sequence[bytes] | Sequence[list[bytes]]
_buffer_ids = itertools.count()


def _sent(engine: Any, buffers: _Buffers) -> list[Any]:
    """Columns as the embedded renderer's next call takes them: base64, or
    the ids of large ones, written to its memory here, as V8 would hold
    their text in its heap, and refuses more than 512 MB of it."""
    sent: list[Any] = []
    for data in buffers:
        if isinstance(data, list):
            sent.append(_sent(engine, data))
        elif len(data) < _LARGE_BUFFER:
            sent.append(base64.b64encode(data).decode("ascii"))
        else:
            sent.append(next(_buffer_ids))
            memory = engine.eval(f"hercegStatic.hold({sent[-1]}, {len(data)})")
            if memory is None:
                raise MemoryError
            memory[:] = data
    return sent


def _answer(function: str, spec: str, buffers: _Buffers, *args: str | bool) -> Any:
    """What an export of the embedded renderer returns, or None for a chart
    too large for the engine's memory; on the thread that owns the engine."""
    engine = _engine()
    from py_mini_racer import JSOOMException

    try:
        given = json.dumps([spec, _sent(engine, buffers), *args], separators=(",", ":"))
        if len(given) > _LONGEST_TEXT:
            raise MemoryError
        answer = engine.eval(f"{function}({given[1:-1]})")
    except BaseException as error:
        # With the columns it may still hold.
        _drop_engine(engine)
        if isinstance(error, (JSOOMException, MemoryError)):
            return None
        raise
    used = 0
    if len(answer) > _LARGE_OUTPUT:
        # Its numbers are JSON, or nothing once the limit is reached.
        with suppress(ValueError):
            used = engine.heap_stats()["used_heap_size"]
    if engine.was_hard_memory_limit_reached():
        _drop_engine(engine)
    elif used > _LEFT_OVER:
        engine.low_memory_notification()
    return json.loads(answer)


def _call(location: str, function: str, spec: str, buffers: _Buffers, *args: str | bool) -> str:
    """The output of an export of the embedded renderer. What it refuses (a
    spec it does not accept, a font it cannot embed) is raised as a
    ChartError with herceg's message, code, and path. What it reports
    drawing on (a selection binding past its budget, drawn without
    highlighting) is a UserWarning where the export was asked for. A chart
    too large for the engine's memory is refused at ``location``."""
    answer = _on_exporter(partial(_answer, function, spec, buffers, *args))
    if answer is None or "tooLarge" in answer:
        raise ChartError(
            f"{location}: the chart is too large for the export engine's memory; bin or sample "
            "its rows first (a heatmap or hexbin of them, say), or use to_html, whose charts "
            "browsers draw",
            code="render-failed",
            phase="render",
        )
    if "info" in answer:
        raise ChartError.from_info(answer["info"])
    for message in answer.get("warnings", ()):
        warn(_in_python(message))
    return cast(str, answer["output"])


def _in_python(message: str) -> str:
    """An engine's report in Python's names: a binding's budget is SelectionBinding's."""
    return re.sub(r"^rowSelection(\[\d+\])? budget:", "SelectionBinding budget:", message).replace(
        "bind a store of ", "bind "
    )


def _settings_json(settings: Mapping[str, Any]) -> str:
    """An export's settings as the engine takes them, those left at None out."""
    given = {name: value for name, value in settings.items() if value is not None}
    return json.dumps(native(given))


def _reworded(error: ChartError, message: str) -> ChartError:
    """`error` with a message in Python's words."""
    return ChartError.from_info(error.info(), message)


_ASPECT = re.compile(r"none|x(Min|Mid|Max)Y(Min|Mid|Max)( (meet|slice))?")


def _chart_size(spec: dict[str, Any]) -> tuple[float, float]:
    """The size a spec lays out at: its own, or 640 by 320 CSS pixels (as the engine's)."""
    return (spec.get("width", 640), spec.get("height", 320))


def _plan(location: str, spec: dict[str, Any], **settings: Any) -> ExportPlan:
    """``plan_export`` for the spec's chart, its refusals located at ``location``
    ("to_image dpi: expected 1 to 1200; ...")."""
    try:
        return plan_export(_chart_size(spec), **settings)
    except ChartError as error:
        raise _reworded(error, f"{location} {error}") from error.__cause__


def svg(
    spec: dict[str, Any],
    buffers: list[bytes],
    *,
    fonts: Fonts | None = None,
    size: tuple[float, float] | None = None,
    unit: LengthUnit = "px",
    tooltip: Literal["title"] | None = None,
    sizing: SvgSizing | None = None,
    preserve_aspect_ratio: str | None = None,
    stroke_scaling: StrokeScaling | None = None,
    location: str = "to_svg",
    report: bool | Literal["items"] = False,
) -> str | ReportedOutput[str] | SvgItemOutput:
    """Standalone SVG, rendered by herceg's DOM-free renderer in an embedded V8;
    with ``report``, beside what the chart's marks left out, and with
    ``report="items"``, its listed items and unlisted marks too."""
    _plan(location, spec, format="svg", size=size, unit=unit, tooltip=tooltip)
    if sizing not in (None, "fixed", "fluid"):
        raise ChartError(
            f'{location} sizing: expected "fixed" or "fluid"; received {shown(sizing)}'
        )
    if preserve_aspect_ratio is not None and not (
        isinstance(preserve_aspect_ratio, str) and _ASPECT.fullmatch(preserve_aspect_ratio)
    ):
        raise ChartError(
            f'{location} preserve_aspect_ratio: expected "none" or an alignment such as '
            f'"xMidYMid meet"; received {shown(preserve_aspect_ratio)}'
        )
    if stroke_scaling not in (None, "scale", "fixed"):
        raise ChartError(
            f'{location} stroke_scaling: expected "scale" or "fixed"; '
            f"received {shown(stroke_scaling)}"
        )
    _check_report(report, location, items=True)
    options = {
        "size": _plain(size),
        "unit": unit if unit != "px" else None,
        "tooltip": tooltip,
        "sizing": sizing,
        "preserveAspectRatio": preserve_aspect_ratio,
        "strokeScaling": stroke_scaling,
        "report": report or None,
    }
    faces = _font_faces(fonts, location)
    try:
        drawn = _call(
            location,
            "hercegStatic.svg",
            json.dumps(spec),
            buffers,
            json.dumps(faces),
            False,
            _settings_json(options),
        )
    except ChartError as error:
        raise _reworded(error, _located(str(error), location)) from error.__cause__
    if not report:
        return drawn
    reported = json.loads(drawn)
    if report == "items":
        return item_output_of(reported)
    return ReportedOutput(
        reported["output"], tuple(report_of(item) for item in reported["reports"])
    )


def omissions(spec: dict[str, Any], buffers: list[bytes]) -> OmissionReport:
    """What the chart's marks leave out (see ``Chart.omissions``), read by
    herceg's DOM-free engine in an embedded V8 without writing an export."""
    return report_of(
        json.loads(_call("omissions", "hercegStatic.omissions", json.dumps(spec), buffers))
    )


def _check_report(report: Any, location: str, *, items: bool = False) -> None:
    """Refuses a ``report`` that is not True or False, or with ``items`` (SVG
    export's), "items"."""
    if not isinstance(report, bool) and not (items and report == "items"):
        expected = 'True, False, or "items"' if items else "True or False"
        raise ChartError(
            f"{location} report: expected {expected}; received {shown(report)}",
            path="report",
        )


def snapshot(
    spec: dict[str, Any],
    buffers: list[bytes],
    *,
    width: int | None,
    height: int | None,
    id_prefix: str,
    fonts: Fonts | None,
    locale: str | None,
    time_zone: str | None,
) -> dict[str, Any]:
    """A chart rendered for a page to show and a browser to hydrate (see
    ``Chart.to_snapshot``), by herceg's DOM-free renderer in an embedded V8."""
    if not isinstance(id_prefix, str) or not re.fullmatch(r"[A-Za-z][\w-]*", id_prefix):
        raise ChartError(
            "to_snapshot id_prefix: expected a name that starts ids, unique in the page "
            f'("latency"); received {shown(id_prefix)}'
        )
    texts = {"locale": locale, "time_zone": time_zone}
    check_hints("to_snapshot", texts, dict.fromkeys(texts, _TEXT))
    for name, value in (("width", width), ("height", height)):
        if value is not None and not (
            isinstance(value, (int, float)) and is_finite(value) and value > 0
        ):
            raise ChartError(
                f"to_snapshot {name}: expected a size in CSS pixels; received {shown(value)}"
            )
    if time_zone == "local":
        raise ChartError(
            'to_snapshot time_zone: "local" is this machine\'s zone, which browsers may '
            'not share; give an IANA zone or "UTC"'
        )
    options = {
        "width": width,
        "height": height,
        "idPrefix": id_prefix,
        "locale": locale,
        "timeZone": time_zone,
        "fonts": _font_faces(fonts, "to_snapshot") or None,
    }
    try:
        result = _call(
            "to_snapshot",
            "hercegStatic.snapshot",
            json.dumps(spec),
            buffers,
            _settings_json(options),
        )
    except ChartError as error:
        message = str(error)
        raise _reworded(
            error,
            message.replace("renderToSnapshot ", "to_snapshot ").replace("timeZone", "time_zone"),
        ) from error.__cause__
    snapshot: dict[str, Any] = json.loads(result)
    return snapshot


def _located(message: str, location: str) -> str:
    """An engine's message of an export, located at ``location`` in Python's names."""
    if message.startswith("fonts:"):
        return f"{location} {message}"
    # The engine's settings in Python's spelling.
    return message.replace("specToSVG ", f"{location} ")


def _font_faces(fonts: Fonts | None, location: str) -> list[dict[str, str]]:
    """Validate and read the same font mapping for every static export."""
    if fonts is not None and not isinstance(fonts, Mapping):
        raise ChartError(
            f"{location} fonts: expected a dict of font files by family, such as "
            f'{{"Brand": "Brand.ttf"}}; received {shown(fonts)}'
        )
    sources = []
    for family, source in (fonts or {}).items():
        if not isinstance(family, str) or not family:
            raise ChartError(
                f"{location} fonts: expected families' names as keys; received {shown(family)}"
            )
        weights = source if isinstance(source, Mapping) else {"normal": source}
        for weight, data in weights.items():
            if weight not in ("normal", "bold"):
                raise ChartError(
                    f'{location} fonts: expected weights "normal" or "bold"; '
                    f"received {shown(weight)}"
                )
            sources.append((family, weight, data))
            if len(sources) > 64:
                raise ChartError(
                    f"{location} fonts: export supports at most 64 font faces; give fewer"
                )
    for family, weight, data in sources:
        if not isinstance(data, (bytes, str, PathLike)):
            raise ChartError(
                f"{location} fonts: expected the {shown(family)} {weight} face as bytes or a "
                f"file's path; received {shown(data)}"
            )
        if isinstance(data, bytes) and len(data) > _FONT_LIMIT:
            raise ChartError(
                f"{location} fonts: the {shown(family)} {weight} face exceeds the 32 MiB limit"
            )
    faces = []
    for family, weight, data in sources:
        if isinstance(data, bytes):
            raw = data
        else:
            with Path(data).open("rb") as font_file:
                raw = font_file.read(_FONT_LIMIT + 1)
            if len(raw) > _FONT_LIMIT:
                raise ChartError(
                    f"{location} fonts: the {shown(family)} {weight} face exceeds the 32 MiB limit"
                )
        faces.append(
            {"family": family, "weight": weight, "data": base64.b64encode(raw).decode("ascii")}
        )
    return faces


def pdf(
    spec: dict[str, Any] | list[dict[str, Any]],
    buffers: list[bytes] | list[list[bytes]],
    *,
    fonts: Fonts | None = None,
    fallback: Sequence[str] = (),
    missing_glyph: str | None = None,
    page_size: PdfPageSize | None = None,
    orientation: PdfOrientation | None = None,
    margin: float | None = None,
    title: str | None = None,
    subject: str | None = None,
    language: str | None = None,
    report: bool = False,
) -> bytes | ReportedOutput[bytes]:
    """Vector PDF, with one chart per page, rendered in embedded V8; with
    ``report``, beside what each page's marks left out."""
    if page_size is not None and page_size not in ("A4", "Letter"):
        raise ChartError(
            'to_pdf page_size: expected "A4" or "Letter"; omit it for chart-sized pages'
        )
    if orientation is not None and (
        page_size is None or orientation not in ("portrait", "landscape")
    ):
        raise ChartError(
            'to_pdf orientation: expected "portrait" or "landscape" with page_size; '
            "supply a named paper size"
        )
    if margin is not None and not (is_finite(margin) and margin >= 0):
        raise ChartError(
            "to_pdf margin: expected finite nonnegative points; supply zero or a positive margin"
        )
    texts = {"title": title, "subject": subject, "language": language}
    texts["missing_glyph"] = missing_glyph
    check_hints("to_pdf", texts, dict.fromkeys(texts, _TEXT))
    if not listlike(fallback) or not all(isinstance(family, str) for family in fallback):
        raise ChartError(
            f"to_pdf fallback: expected a list of font families' names; received {shown(fallback)}"
        )
    faces = _font_faces(fonts, "to_pdf")
    if not faces and (len(fallback) > 0 or missing_glyph is not None):
        option = "fallback" if len(fallback) > 0 else "missing_glyph"
        raise ChartError(
            f"to_pdf {option}: chooses among embedded fonts; supply fonts, or leave {option} out"
        )
    _check_report(report, "to_pdf")
    options = {
        "fonts": faces,
        "fallback": list(fallback),
        "missingGlyph": missing_glyph,
        "report": report or None,
        "pageSize": page_size,
        "orientation": orientation,
        "margin": margin,
        "title": title,
        "subject": subject,
        "language": language,
    }
    try:
        encoded = _call(
            "to_pdf", "hercegStatic.pdf", json.dumps(spec), buffers, _settings_json(options)
        )
    except ChartError as error:
        message = str(error)
        # Text the fonts do not cover is refused as SVG and PNG export refuse it,
        # and fonts and their policy at the options they come from.
        if message.startswith("fonts do not cover"):
            message = "to_pdf fonts: " + message.removeprefix("fonts ")
        elif message.startswith("fonts: "):
            message = "to_pdf " + message
        elif message.startswith("font family "):
            message = "to_pdf fonts: " + message
        elif message.startswith("fallback family "):
            message = "to_pdf fallback: " + message.removeprefix("fallback ")
            message += "; name a family fonts gives"
        elif message.startswith("missingGlyph "):
            message = "to_pdf missing_glyph: " + message.removeprefix("missingGlyph ")
        raise _reworded(
            error,
            message.replace("renderToPDF", "to_pdf")
            .replace("specToPDF", "to_pdf")
            .replace("pageSize", "page_size")
            .replace("missingGlyph", "missing_glyph"),
        ) from error.__cause__
    if not report:
        return base64.b64decode(encoded)
    written = json.loads(encoded)
    return ReportedOutput(
        base64.b64decode(written["output"]), tuple(report_of(item) for item in written["reports"])
    )


def image(
    spec: dict[str, Any],
    buffers: list[bytes],
    *,
    format: ImageFormat = "png",
    size: tuple[float, float] | None = None,
    unit: LengthUnit = "px",
    dpi: float = 96,
    quality: float | None = None,
    background: str | None = None,
    fonts: Fonts | None = None,
    location: str = "to_image",
    report: bool = False,
) -> bytes | ReportedOutput[bytes]:
    """A PNG, JPEG, or WebP of the chart: laid out at ``size`` (or its own),
    drawn by resvg at ``dpi`` image pixels per inch, and encoded by Pillow
    with that resolution recorded (requires the ``export`` extra); with
    ``report``, beside what the chart's marks left out."""
    if format == "svg":
        raise ChartError(
            f'{location} format: writes "png", "jpeg", or "webp" images; to_svg writes SVG',
            code="invalid-option",
            path="format",
        )
    plan = _plan(
        location,
        spec,
        format=format,
        size=size,
        unit=unit,
        dpi=dpi,
        quality=quality,
        background=background,
    )
    try:
        import resvg_py
        from PIL import Image
    except ImportError as error:
        raise ImportError(
            "Image export needs the `export` extra: pip install 'herceg[export]'"
        ) from error
    _check_report(report, location)
    faces = _font_faces(fonts, location)
    settings = {
        "report": report or None,
        "format": format,
        "size": _plain(size),
        "unit": unit,
        "dpi": _plain(dpi),
        "quality": _plain(quality),
        "background": background,
    }
    try:
        result = _call(
            location,
            "hercegStatic.image",
            json.dumps(spec),
            buffers,
            json.dumps(faces),
            _settings_json(settings),
            location,
        )
    except ChartError as error:
        raise _reworded(error, _located(str(error), location)) from error.__cause__
    rendered = json.loads(result)
    width, height = (int(side) for side in plan.pixels)
    png = _resvg(resvg_py, rendered, faces)
    drawn = Image.open(io.BytesIO(png))
    if drawn.size != (width, height):
        raise ChartError(
            f"{location}: resvg drew {drawn.size[0]} by {drawn.size[1]} pixels of the "
            f"{width} by {height} planned; report this as a bug",
            code="render-failed",
        )
    if plan.format == "png" and not rendered["under"]:
        # resvg's file as it is: encoding it again would change no pixel.
        encoded = _with_resolution(png, plan.dpi)
    else:
        picture = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        for color in rendered["under"]:
            picture.alpha_composite(Image.new("RGBA", (width, height), tuple(color)))
        picture.alpha_composite(drawn.convert("RGBA"))
        del drawn
        encoded = _encode(picture, plan)
    if not report:
        return encoded
    return ReportedOutput(encoded, tuple(report_of(item) for item in rendered["reports"]))


def _resvg(resvg_py: Any, rendered: dict[str, Any], faces: list[dict[str, str]]) -> bytes:
    """resvg's PNG of the rendered SVG, its text in the supplied faces alone
    when there are any (resvg takes them as files, local to this export and
    removed on success or failure)."""
    # resvg reads every line left to right but for characters that isolate one
    # reading by its first letter, which it takes in place of the attribute.
    svg = re.sub(r'(unicode-bidi="plaintext"[^>]*>)([^<]+)', "\\1\u2068\\2\u2069", rendered["svg"])
    if not faces:
        return bytes(resvg_py.svg_to_bytes(svg_string=svg))
    families = {}
    for face in faces:
        family = face["family"].strip().strip("\"'").strip()
        families[family.lower()] = family
    with tempfile.TemporaryDirectory(prefix="herceg-fonts-") as directory:
        paths = []
        for index, encoded in enumerate(rendered["fonts"]):
            path = Path(directory) / f"{index}.ttf"
            path.write_bytes(base64.b64decode(encoded))
            paths.append(str(path))
        return bytes(
            resvg_py.svg_to_bytes(
                svg_string=svg,
                font_files=paths,
                skip_system_fonts=True,
                sans_serif_family=families.get("sans-serif"),
                serif_family=families.get("serif"),
                monospace_family=families.get("monospace"),
                cursive_family=families.get("cursive"),
                fantasy_family=families.get("fantasy"),
            )
        )


def _plain(value: Any) -> Any:
    """Planned numbers (NumPy's among them) as JSON writes them: floats, and a
    size as a list of floats."""
    if value is None:
        return None
    if is_number(value):
        return float(value)
    return [float(item) for item in value]


def _half_up(value: float) -> int:
    """``value`` rounded to a whole number, halves up (as the engine rounds)."""
    return math.floor(value + 0.5)


def _with_resolution(png: bytes, dpi: float) -> bytes:
    """A PNG file without one, with its resolution recorded as Pillow records
    it: a pHYs chunk, in pixels per meter, after the header."""
    per_meter = _half_up(dpi / 0.0254)
    chunk = b"pHYs" + struct.pack(">IIB", per_meter, per_meter, 1)
    # The signature takes 8 bytes and the header's chunk 25.
    header, rest = png[:33], png[33:]
    return b"".join(
        [header, struct.pack(">I", 9), chunk, struct.pack(">I", zlib.crc32(chunk)), rest]
    )


def _encode(picture: Any, plan: ExportPlan) -> bytes:
    """``picture`` (RGBA) in the plan's format, with its resolution recorded:
    PNG's pHYs, JPEG's JFIF density (whole dots per inch), and WebP's EXIF
    resolution. JPEG, which has no transparency, keeps every channel of
    color (no subsampling, which blurs a chart's thin colored lines)."""
    from PIL import Image

    out = io.BytesIO()
    if plan.format == "png":
        picture.save(out, "PNG", dpi=(plan.dpi, plan.dpi))
    elif plan.format == "jpeg":
        density = _half_up(plan.dpi)
        picture.convert("RGB").save(
            out,
            "JPEG",
            quality=_half_up(90 if plan.quality is None else plan.quality),
            dpi=(density, density),
            subsampling=0,
        )
    else:
        exif = Image.Exif()
        exif[282] = exif[283] = float(plan.dpi)  # XResolution, YResolution
        exif[296] = 2  # in inches
        # A WebP's EXIF chunk holds the TIFF header itself, without "Exif\0\0".
        picture.save(
            out,
            "WEBP",
            quality=_half_up(90 if plan.quality is None else plan.quality),
            lossless=False,
            exif=exif.tobytes()[6:],
        )
    return out.getvalue()


class SaveOptions(TypedDict, total=False):
    """``Chart.save``'s options, which ``hg.save`` takes too (see ``Chart.save``)."""

    format: SaveFormat | None
    size: tuple[float, float] | None
    unit: LengthUnit | None
    dpi: float | None
    quality: float | None
    background: str | None
    tooltip: Literal["title"] | None
    fonts: Fonts | None
    sizing: SvgSizing | None
    preserve_aspect_ratio: str | None
    stroke_scaling: StrokeScaling | None
    fallback: Sequence[str]
    missing_glyph: str | None
    page_size: PdfPageSize | None
    orientation: PdfOrientation | None
    margin: float | None
    title: str | None
    subject: str | None
    language: str | None


#: The format of each extension ``save`` knows.
_EXTENSIONS: dict[str, str] = {
    ".html": "html",
    ".svg": "svg",
    ".png": "png",
    ".jpg": "jpeg",
    ".jpeg": "jpeg",
    ".webp": "webp",
    ".pdf": "pdf",
}

#: The formats each of ``save``'s options is a setting of, and how to name them.
_SAVE_OPTIONS: dict[str, tuple[frozenset[str], str]] = {
    **{
        name: (frozenset({"svg", "png", "jpeg", "webp"}), "SVG and image")
        for name in ("size", "unit")
    },
    **{name: (frozenset({"png", "jpeg", "webp"}), "image") for name in ("dpi", "background")},
    "quality": (frozenset({"jpeg", "webp"}), "JPEG and WebP"),
    "fonts": (frozenset({"svg", "png", "jpeg", "webp", "pdf"}), "SVG, image, and PDF"),
    **{
        name: (frozenset({"svg"}), "SVG")
        for name in ("tooltip", "sizing", "preserve_aspect_ratio", "stroke_scaling")
    },
    **{
        name: (frozenset({"pdf"}), "PDF")
        for name in (
            "fallback",
            "missing_glyph",
            "page_size",
            "orientation",
            "margin",
            "title",
            "subject",
            "language",
        )
    },
}

#: Paths of each format, as messages name them.
_PATHS = {
    "html": ".html",
    "svg": ".svg",
    "png": ".png",
    "jpeg": ".jpg",
    "webp": ".webp",
    "pdf": ".pdf",
}


def file_path(path: Any) -> Path:
    """The file ``save`` writes, given as text or a path."""
    if not isinstance(path, (str, PathLike)):
        raise ChartError(
            f"save path: expected a file's path, text or a pathlib.Path; received {shown(path)}",
            path="path",
        )
    return Path(path)


def save_format(path: str | PathLike[str], format: str | None) -> str:
    """The format ``save`` writes to ``path``: its extension's, which an explicit
    ``format`` must agree with, or ``format`` for a path without one of them."""
    suffix = file_path(path).suffix.lower()
    by_extension = _EXTENSIONS.get(suffix)
    if format is not None:
        if format not in _PATHS:
            raise ChartError(
                'save format: expected "html", "svg", "png", "jpeg", "webp", or "pdf"; '
                f"received {shown(format)}"
            )
        if by_extension is not None and by_extension != format:
            raise ChartError(
                f'save format: "{format}" contradicts the path\'s {suffix} extension; '
                f"drop format, or save to a {_PATHS[format]} path"
            )
        return format
    if by_extension is None:
        raise ChartError(
            'save path: expected a ".html", ".svg", ".png", ".jpg", ".jpeg", ".webp", or '
            f'".pdf" file, or give format; received {shown(path)}'
        )
    return by_extension


def check_save_options(format: str, given: Sequence[str]) -> None:
    """Refuses options ``save`` was given that ``format`` does not take, and
    names it does not know."""
    for name in given:
        if name not in _SAVE_OPTIONS:
            raise unknown_option("save", name, _SAVE_OPTIONS)
        formats, owners = _SAVE_OPTIONS[name]
        if format not in formats:
            paths = sorted({_PATHS[taker] for taker in formats}, key=list(_PATHS.values()).index)
            listed = paths[0] if len(paths) == 1 else ", ".join(paths[:-1]) + f", or {paths[-1]}"
            raise ChartError(
                f"save {name}: an option of {owners} export; save to a {listed} path or drop {name}"
            )


def show(chart: Chart) -> None:
    """Notebook display when running under IPython, otherwise a browser tab."""
    try:
        from IPython import get_ipython
        from IPython.display import display

        if get_ipython() is not None:
            display(chart)
            return
    except ImportError:
        pass
    with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8") as file:
        file.write(chart.to_html())
    webbrowser.open(f"file://{file.name}")
