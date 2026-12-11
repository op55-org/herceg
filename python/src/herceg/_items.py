"""The items an SVG export drew (``to_svg(report="items")``): each bar, point,
line or area observation, sector, stage, tree, Sankey, or network node and
link, heatmap cell, bin, hexagon, and box plot group, with what a click on it
carries in a browser (its key, its series' key and reference, the rows it
stands for) and its box. The engine reads them of the scene the SVG writes."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from ._events import Box, SeriesReference, _reference
from ._omissions import OmissionReport, report_of

#: What a drawn item is.
DrawnItemKind = Literal[
    "bar",
    "point",
    "shape",
    "observation",
    "sector",
    "stage",
    "cell",
    "bin",
    "hexagon",
    "node",
    "link",
    "box",
]


@dataclass(frozen=True)
class DrawnItem:
    """One item an export drew, as a click on it names it: its mark's index
    among the chart's marks and its ``id`` (``mark_id``), the ``panel`` it is
    drawn in (``""`` in a chart of one panel), its ``kind``, its item
    ``key`` (None for marks with ``pick=False``, which clicks pass through),
    its series' key and ``hg.SeriesReference`` (the reference for marks with
    an ``id``), the ``row`` it draws where it draws one, and ``rows``, the
    rows it stands for as a click selects them: positions in its mark's data
    (``row_table`` "data") or a network's nodes ("nodes"), ascending. ``box``
    is where it is drawn in the SVG's viewBox units, as far as its clip shows
    it; a line's or area's observation, its point."""

    mark: int
    mark_id: str | None
    panel: str
    kind: DrawnItemKind
    key: str | None
    series_key: str | None
    series: SeriesReference | None
    row: int | None
    row_table: Literal["data", "nodes"]
    rows: tuple[int, ...]
    box: Box


UnlistedMarkReason = Literal[
    "crowded-bars", "pixel-sampled", "gpu-points", "unsupported-mark", "unsupported-element"
]


@dataclass(frozen=True)
class UnlistedMark:
    """A drawn panel/mark whose items cannot be listed, with its reason."""

    panel: str
    mark: int
    mark_id: str | None
    type: str
    reason: UnlistedMarkReason


@dataclass(frozen=True)
class SvgItemOutput:
    """An SVG export with ``report="items"``: the SVG as ``output``, what its
    marks left out as ``reports`` (one ``hg.OmissionReport``), and the items it
    drew as ``items``, by panel, then by mark, then as each mark draws them.
    ``unlisted`` names drawn panel/marks whose items cannot be listed, with a
    reason; an empty tuple means the account is complete."""

    output: str
    reports: tuple[OmissionReport, ...]
    items: tuple[DrawnItem, ...]
    unlisted: tuple[UnlistedMark, ...]


def item_output_of(written: dict[str, Any]) -> SvgItemOutput:
    """The engine's SVG with items (JSON) as Python's types."""
    return SvgItemOutput(
        written["output"],
        tuple(report_of(report) for report in written["reports"]),
        tuple(_item(item) for item in written["items"]),
        tuple(
            UnlistedMark(
                panel=mark["panel"],
                mark=mark["mark"],
                mark_id=mark.get("markId"),
                type=mark["type"],
                reason=mark["reason"],
            )
            for mark in written["unlisted"]
        ),
    )


def _item(item: dict[str, Any]) -> DrawnItem:
    box = item["box"]
    series = item.get("series")
    return DrawnItem(
        mark=item["mark"],
        mark_id=item.get("markId"),
        panel=item["panel"],
        kind=item["kind"],
        key=item["key"],
        series_key=item.get("seriesKey"),
        series=_reference(series) if series is not None else None,
        row=item.get("row"),
        row_table=item["rowTable"],
        rows=tuple(item["rows"]),
        box=Box(box["x"], box["y"], box["width"], box["height"]),
    )
