"""Export one chart, or a sequence of charts as one PDF document or HTML page."""

from __future__ import annotations

from collections.abc import Sequence
from os import PathLike
from pathlib import Path
from typing import Any, Literal, Unpack, cast, overload

from . import _render
from ._chart import Chart, in_python
from ._data import listlike
from ._errors import ChartError, checks_hints, refusing, renamed, shown, unknown_option
from ._omissions import ReportedOutput


@overload
def to_pdf(
    charts: Chart | Sequence[Chart],
    *,
    page_size: _render.PdfPageSize | None = None,
    orientation: _render.PdfOrientation | None = None,
    margin: float | None = None,
    title: str | None = None,
    subject: str | None = None,
    language: str | None = None,
    fonts: _render.Fonts | None = None,
    fallback: Sequence[str] = (),
    missing_glyph: str | None = None,
    report: Literal[False] = False,
) -> bytes: ...


@overload
def to_pdf(
    charts: Chart | Sequence[Chart],
    *,
    page_size: _render.PdfPageSize | None = None,
    orientation: _render.PdfOrientation | None = None,
    margin: float | None = None,
    title: str | None = None,
    subject: str | None = None,
    language: str | None = None,
    fonts: _render.Fonts | None = None,
    fallback: Sequence[str] = (),
    missing_glyph: str | None = None,
    report: Literal[True],
) -> ReportedOutput[bytes]: ...


@overload
def to_pdf(
    charts: Chart | Sequence[Chart],
    *,
    page_size: _render.PdfPageSize | None = None,
    orientation: _render.PdfOrientation | None = None,
    margin: float | None = None,
    title: str | None = None,
    subject: str | None = None,
    language: str | None = None,
    fonts: _render.Fonts | None = None,
    fallback: Sequence[str] = (),
    missing_glyph: str | None = None,
    report: bool = False,
) -> bytes | ReportedOutput[bytes]: ...


@checks_hints("to_pdf")
def to_pdf(
    charts: Chart | Sequence[Chart],
    *,
    page_size: _render.PdfPageSize | None = None,
    orientation: _render.PdfOrientation | None = None,
    margin: float | None = None,
    title: str | None = None,
    subject: str | None = None,
    language: str | None = None,
    fonts: _render.Fonts | None = None,
    fallback: Sequence[str] = (),
    missing_glyph: str | None = None,
    report: bool = False,
) -> bytes | ReportedOutput[bytes]:
    """Return vector PDF bytes, with one chart per page (requires the export extra).

    Chart-sized pages default to zero margin; A4 and Letter default to 36
    points (72 per inch). Fonts are subset once across all pages. Use
    subplots for several views on one page. Charts naming one ``align`` group
    line up their plots, as on a page. Metadata leaves chart titles intact.
    ``report=True`` returns ``hg.ReportedOutput``: the PDF as ``.output``, and
    as ``.reports`` what each page's chart left out, in page order.
    """
    with refusing(("to_pdf",), _TO_PDF):
        return _pdf(
            charts,
            page_size=page_size,
            orientation=orientation,
            margin=margin,
            title=title,
            subject=subject,
            language=language,
            fonts=fonts,
            fallback=fallback,
            missing_glyph=missing_glyph,
            report=report,
        )


def _pdf(charts: Chart | Sequence[Chart], **settings: Any) -> bytes | ReportedOutput[bytes]:
    # A chart alone refuses as its own export does; charts in a sequence at their index.
    alone = isinstance(charts, Chart)
    items = _charts(charts, "to_pdf")
    pages = _specs(items, "to_pdf", alone=alone)
    try:
        return _render.pdf(
            [spec for spec, _ in pages], [buffers for _, buffers in pages], **settings
        )
    except ChartError as error:
        raise _of_page(error, items, pages, settings, alone) from error.__cause__


@checks_hints("to_html")
def to_html(charts: Chart | Sequence[Chart], *, full_page: bool = True) -> str:
    """Self-contained HTML that renders the charts one below the other, with
    herceg, once, and their data embedded.

    It is a page with the first chart's title and language, or with
    ``full_page=False`` the charts' ``<div>`` elements and scripts, to put in
    a page. One chart gives what its own ``to_html`` does. Charts with one
    ``sync`` name share cursor and zoom, and charts naming one ``align``
    group line up their plots.
    """
    if isinstance(charts, Chart):
        return charts.to_html(full_page=full_page)
    with refusing(("to_html",), {"charts", "full_page"}):
        items = _charts(charts, "to_html")
        return _render.html(_specs(items, "to_html"), full_page=full_page)


def _specs(
    charts: Sequence[Chart], owner: str, *, alone: bool = False
) -> list[tuple[dict[str, Any], list[bytes]]]:
    """Each chart's spec and buffers; what one refuses is said at its index,
    unless it was given alone."""
    specs = []
    for i, chart in enumerate(charts):
        try:
            specs.append(chart.to_spec())
        except ChartError as error:
            raise _of_chart(error, i, alone, owner) from error.__cause__
    return specs


def _of_page(
    error: ChartError,
    charts: Sequence[Chart],
    pages: list[tuple[dict[str, Any], list[bytes]]],
    settings: dict[str, Any],
    alone: bool,
) -> ChartError:
    """The engine's refusal of a chart's page (its spec, or its layout) in
    Python's names, as the chart's own export says it, at the chart's
    index; the document's settings' refusals (``to_pdf margin: ...``) as
    they are. The engine does not say which chart of several it refused: it
    is the first whose page alone it refuses the same."""
    # The document's settings' and fonts' refusals say so (see `_render.pdf`).
    if str(error).startswith("to_pdf "):
        return error
    if len(charts) == 1:
        return _of_chart(in_python(error, [spec for spec, _ in charts[0]._marks]), 0, alone)
    for i, (chart, (spec, buffers)) in enumerate(zip(charts, pages, strict=True)):
        try:
            _render.pdf(spec, buffers, **settings)
        except ChartError as refused:
            if str(refused) == str(error):
                return _of_chart(in_python(refused, [spec for spec, _ in chart._marks]), i, alone)
    return error


def _of_chart(error: ChartError, index: int, alone: bool, owner: str = "to_pdf") -> ChartError:
    """A refusal of the chart at ``index`` of those given to ``owner``,
    saying which (``to_pdf charts[1] description: ...``), unless it was
    given alone."""
    if alone:
        return error
    info = {**error.info(), "path": f"charts[{index}]" + (f".{error.path}" if error.path else "")}
    where, found, problem = str(error).partition(": ")
    if not found:
        # Said of the chart as a whole ("PDF export cannot read the color ...").
        return ChartError.from_info(info, f"{owner} charts[{index}]: {error}")
    # The engine's layout refusals name the chart in lowercase ("chart x.padding.px").
    where = where.removeprefix("Chart ").removeprefix("chart ")
    return ChartError.from_info(info, f"{owner} charts[{index}] {where}: {problem}")


#: What ``to_pdf`` takes besides the charts.
_TO_PDF = frozenset(
    ("charts", "page_size", "orientation", "margin", "title", "subject", "language", "fonts")
    + ("fallback", "missing_glyph", "report")
)


@checks_hints("save")
def save(
    charts: Chart | Sequence[Chart],
    path: str | PathLike[str],
    **options: Unpack[_render.SaveOptions],
) -> None:
    """Save a chart by extension, as ``Chart.save`` does with the same options,
    or a nonempty sequence as one document: a .pdf file, with ``hg.to_pdf``'s
    options, or a .html page, as ``hg.to_html`` makes it."""
    for name in options:
        if name not in _render.SaveOptions.__optional_keys__:
            raise unknown_option("save", name, _render.SaveOptions.__optional_keys__)
    with refusing(("save",), {"path", *_render.SaveOptions.__optional_keys__}):
        _save(charts, path, options)


def _charts(charts: Any, owner: str) -> list[Chart]:
    """The charts of a document: one chart, or a nonempty list of them."""
    if isinstance(charts, Chart):
        return [charts]
    if not isinstance(charts, Sequence) or isinstance(charts, str):
        raise ChartError(
            f"{owner} charts: expected an hg.Chart or a list of them; received {shown(charts)}",
            path="charts",
        )
    if not charts:
        raise ChartError(
            f"{owner} charts: expected at least one chart; supply a nonempty list", path="charts"
        )
    for i, chart in enumerate(charts):
        if not isinstance(chart, Chart):
            raise ChartError(
                f"{owner} charts[{i}]: expected an hg.Chart; received {shown(chart)}",
                path=f"charts[{i}]",
            )
    return list(charts)


def _save(charts: Chart | Sequence[Chart], path: Any, options: Any) -> None:
    if isinstance(charts, Chart):
        charts.save(path, **options)
        return
    _charts(charts, "save")
    chosen = _render.save_format(path, options.get("format"))
    if chosen not in ("pdf", "html"):
        raise ChartError(
            f"save path: a list of charts is saved as one PDF or HTML file, not {chosen}; "
            "use a .pdf or .html extension or save each chart separately"
        )
    # Options left at None are not given, whichever format they belong to.
    given = {
        name: value for name, value in options.items() if name != "format" and value is not None
    }
    _render.check_save_options(
        chosen,
        # No families is no fallback, as in Chart.save.
        [n for n, v in given.items() if n != "fallback" or not listlike(v) or len(v) > 0],
    )
    try:
        # Without report, to_pdf returns the document alone.
        content = (
            to_html(charts).encode() if chosen == "html" else cast("bytes", to_pdf(charts, **given))
        )
    except ChartError as error:
        # The settings are save's: the location says so (charts' own refusals keep theirs).
        raise renamed(error, f"to_{chosen}", "save") from error.__cause__
    Path(path).write_bytes(content)
