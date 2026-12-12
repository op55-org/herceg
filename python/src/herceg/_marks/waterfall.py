"""Waterfalls: a running total carried across positions, each row a step."""

from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, Literal, TypedDict

from .._errors import ChartError, keys_shown, shown
from .._style import Look, look_spec
from .common import (
    Clip,
    MarkAxis,
    _check_method_options,
    _clip,
    _flag,
    _mark_facet,
    _mark_legend,
    _other_axis,
)
from .tooltips import Tooltip

if TYPE_CHECKING:
    from .._chart import Chart

WaterfallValue = Literal["step", "total", "both"]


class WaterfallLabels(TypedDict, total=False):
    """What a waterfall's labels write (``Chart.waterfall``'s ``labels``):
    each step's amount (``"step"``, the default), the balance after it
    (``"total"``), or ``"both"``."""

    value: WaterfallValue


#: What a waterfall's labels may write.
_LABEL_VALUES = ("step", "total", "both")


@_check_method_options
def waterfall(
    self,  # type: Chart
    x: str,
    y: str,
    *,
    data: Any = None,
    measure: str | None = None,
    orient: Literal["x", "y"] | None = None,
    rise: str | None = None,
    fall: str | None = None,
    total_color: str | None = None,
    connectors: bool | None = None,
    labels: bool | WaterfallLabels | None = None,
    label: str | None = None,
    legend: Literal[False] | None = None,
    axis: MarkAxis | None = None,
    facet: Literal["repeat"] | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    tooltip: Tooltip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    item_key: str | None = None,
    id: str | None = None,
) -> Chart:
    """A waterfall: a running total carried across positions, each row a
    step from the total before it.

    Steps stand at ``x`` (a category, number, or datetime column), their
    amounts along ``y``; a category ``y``, or ``orient="y"``, stands them
    on y with their amounts along x. ``measure`` names a category column of
    each step's role: ``"relative"`` (the default) adds its amount,
    ``"absolute"`` resets the total to it, and ``"total"`` draws the total
    so far from zero, its amount ignored (a subtotal in the middle, the
    closing total at the end). Each facet panel is a waterfall of its own.

    Rising and level steps are drawn in ``rise``, falling ones in ``fall``,
    totals and resets in ``total_color`` (the theme's by default), which a
    key in the legend explains. ``connectors`` (on by default) carry the
    balance from each body to the next. ``labels=True`` writes each step's
    amount; ``labels={"value": "total"}`` the balance after it, or
    ``"both"``. Tooltips read a step and the balance after it.
    """
    table = self._mark_table(data)
    if orient not in (None, "x", "y"):
        raise ChartError(f'waterfall orient: expected "x" or "y"; received {shown(orient)}')
    horizontal = orient == "y" if orient is not None else self._kind(table, y) == "category"
    along, across = ("y", "x") if horizontal else ("x", "y")
    position, amount = (y, x) if horizontal else (x, y)
    if orient is not None and self._kind(table, amount) == "category":
        raise ChartError(
            f'waterfall orient: "{orient}" makes {across} the amounts, and {amount!r} holds '
            f'categories; give orient="{across}", or a number column as {across}'
        )
    if horizontal and axis not in (None, "left"):
        raise ChartError(f"waterfall axis: a waterfall along y has no {_other_axis(axis)}")
    self._require(table, position, ("number", "time", "category"), f"waterfall {along}")
    self._require(table, amount, ("number",), f"waterfall {across}")
    self._require(table, measure, ("category",), "waterfall measure")
    if isinstance(labels, Mapping):
        unknown = set(labels) - {"value"}
        if unknown:
            raise ChartError(
                f'waterfall labels: takes "value" alone; drop {keys_shown(unknown)}',
                path=self._path("waterfall", "labels"),
            )
        if labels.get("value") not in (None, *_LABEL_VALUES):
            raise ChartError(
                'waterfall labels value: expected "step", "total", or "both"; '
                f"received {shown(labels.get('value'))}",
                path=self._path("waterfall", "labels.value"),
            )
    elif labels is not None and not isinstance(labels, bool):
        raise ChartError(
            'waterfall labels: expected True, False, or {"value": "step", "total", or "both"}; '
            f"received {shown(labels)}"
        )
    return self._add(
        {
            "type": "waterfall",
            "x": x,
            "y": y,
            "orient": orient,
            "measure": measure,
            "rise": rise,
            "fall": fall,
            "totalColor": total_color,
            "connectors": _flag(connectors, "waterfall connectors"),
            "labels": dict(labels) if isinstance(labels, Mapping) else labels,
            "label": label,
            "legend": _mark_legend(legend, "waterfall"),
            "axis": axis,
            "facet": _mark_facet(facet, "waterfall"),
            "panel": panel,
            "clip": _clip(clip, "waterfall"),
            "tooltip": self._mark_tooltip(table, tooltip, "waterfall"),
            "zIndex": z_index,
            "pick": pick,
            "selected": look_spec(selected, "waterfall selected"),
            "unselected": look_spec(unselected, "waterfall unselected"),
            "partial": look_spec(partial, "waterfall partial"),
            "inspect": inspect,
            "itemKey": self._item_key(table, item_key, "waterfall"),
            "id": id,
        },
        table,
    )
