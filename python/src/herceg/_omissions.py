"""What a chart left out, as exports report it (``to_svg(report=True)``): the
engine's ``OmissionReport``, each mark's omissions by reason, read of the scene
the output draws, and the layers it drew none of. Reasons are stable codes;
new ones may be added, so a reader should show one it does not know as it is."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Generic, Literal, TypeVar

#: Why a mark left an observation out (docs/guide/data.md, "What charts leave out").
OmissionReason = Literal[
    "missing-category",
    "missing-value",
    "non-positive-log",
    "time-break",
    "negative",
    "replaced",
    "cycle",
    "overflow",
    "limit",
    "overlapping",
]

#: What an omission counts: rows; observations (one value column of a row that
#: draws others); Sankey flows and pie slices (summed from rows); radar spokes.
OmissionUnit = Literal["row", "observation", "flow", "slice", "spoke"]

#: What an export draws none of, besides what marks leave out: a chart's street
#: map (its spec's ``basemap``), whose tiles no static export draws.
OmittedLayer = Literal["basemap"]


@dataclass(frozen=True)
class Omission:
    """Observations a mark left out for one reason (or, ``"overlapping"``, drew
    over others at one place): how many, of what unit,
    the column whose value is missing or unusable where one is, for flows
    and slices the rows they were summed from, and for a mark drawn whole in
    subplots whose scales differ, the panel that left them out."""

    reason: OmissionReason
    unit: OmissionUnit
    count: int
    field: str | None = None
    source_rows: int | None = None
    panel: str | None = None


@dataclass(frozen=True)
class MarkOmissions:
    """What one mark left out, by its ``id``, else its index among the chart's
    marks. ``unreported`` is True for a mark that does not count all it leaves
    out (segments, contours, dendrograms, annotations, gauges, and 3D
    marks): its empty list promises nothing. Contours count the rows of grid
    lines a log axis cannot place, and nothing else."""

    mark: str | int
    omissions: tuple[Omission, ...]
    unreported: bool = False


@dataclass(frozen=True)
class OmissionReport:
    """What each of a chart's marks left out, in the order of its marks, with
    an empty list for a mark that left nothing out, ``omitted_layers``,
    what the export drew none of (``"basemap"``: the street map's tiles),
    ``omitted_axes``, the value axes the chart was too narrow to
    draw, by declared name or ``"right"`` and ``"left"`` (their scales and series stay),
    and ``omitted_legend``, whether a legend was left out because it would take
    more of the chart than its share (``hg.LegendOptions(max_share=...)``).
    ``revision`` is the chart revision drawn: 0 for a chart exported from Python. Counts of
    different units or marks do not add up to anything."""

    revision: int
    marks: tuple[MarkOmissions, ...]
    omitted_layers: tuple[OmittedLayer, ...] = ()
    omitted_axes: tuple[str, ...] = ()
    omitted_legend: bool = False


_T = TypeVar("_T")


@dataclass(frozen=True)
class ReportedOutput(Generic[_T]):
    """An export with ``report=True``: its ``output`` (SVG text, image or PDF
    bytes), and ``reports``, what each chart's marks left out, one per chart
    in page order."""

    output: _T
    reports: tuple[OmissionReport, ...]


def report_of(report: dict[str, Any]) -> OmissionReport:
    """The engine's report (JSON) as Python's types."""
    return OmissionReport(
        revision=report["revision"],
        marks=tuple(
            MarkOmissions(
                mark=mark["mark"],
                omissions=tuple(
                    Omission(
                        reason=omission["reason"],
                        unit=omission["unit"],
                        count=omission["count"],
                        field=omission.get("field"),
                        source_rows=omission.get("sourceRows"),
                        panel=omission.get("panel"),
                    )
                    for omission in mark["omissions"]
                ),
                unreported=mark.get("unreported", False),
            )
            for mark in report["marks"]
        ),
        omitted_layers=tuple(report.get("omittedLayers", ())),
        omitted_axes=tuple(report.get("omittedAxes", ())),
        omitted_legend=report.get("omittedLegend", False),
    )
