"""How a chart answers the pointer, the wheel, touch, and keys (``bindings=``),
how far its views may go (``limits=``), what it shares with other charts
(``sync=``), and the items its click callbacks act on (``clickable=``):
Python's builders of the spec's ``interaction`` options."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import KW_ONLY, dataclass, fields
from typing import Any, Literal, TypedDict, TypeVar, get_args

from ._data import listlike
from ._derive import Expr, _fields_of, _Kinds, _type
from ._errors import ChartError, Role, hinted, is_number, listed, shown
from ._events import _UNSET, SeriesPair, _encode_part, _milliseconds

Modifier = Literal["shift", "ctrl", "alt", "meta"]
Axes = Literal["x", "y", "xy"]

_MODIFIERS = ("shift", "ctrl", "alt", "meta")
#: Keys the keyboard cursor and selections answer to (``i`` reads every series
#: at the cursor), which bindings cannot take without Ctrl, Alt, or Meta held.
_CURSOR_KEYS = (
    "ArrowLeft",
    "ArrowRight",
    "ArrowUp",
    "ArrowDown",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "Escape",
    "Enter",
    "i",
)


def _modifiers(value: Sequence[Modifier] | None, role: Role) -> list[str] | None:
    """The keys held, in one order, each once; None for none, as the spec leaves them out."""
    if value is None:
        return None
    if isinstance(value, str) or not isinstance(value, Sequence):
        raise role.error(f"expected a list of keys held; received {shown(value)}")
    for key in value:
        if key not in _MODIFIERS:
            raise role.error(f"expected {listed(_MODIFIERS)}; received {shown(key)}")
    return sorted(set(value), key=_MODIFIERS.index) or None


def _choice(value: Any, choices: Sequence[Any], role: Role) -> Any:
    # True and False equal 1 and 0, which are not the choices they look like;
    # arrays compare element by element, and are none of them.
    if value is not None and (
        isinstance(value, bool)
        or not (isinstance(value, str) or is_number(value))
        or value not in choices
    ):
        raise role.error(f"expected {listed(choices)}; received {shown(value)}")
    return value


def _flag(value: Any, role: Role) -> bool:
    if not isinstance(value, bool):
        raise role.error(f"expected True or False; received {shown(value)}")
    return value


#: The axes ``zoom`` and ``pan`` act on, besides ``True`` (x) and ``False``.
_PRESETS = ("x", "y", "xy")
_BRUSHES = ("x", "y", "xy", "lasso")


def preset_spec(value: Any, role: Role) -> bool | str | None:
    """``zoom=`` or ``pan=`` as the spec takes it (see `_PRESETS`), None when not given."""
    if value is None or isinstance(value, bool) or (isinstance(value, str) and value in _PRESETS):
        return value
    raise role.error(f'expected True, False, "x", "y", or "xy"; received {shown(value)}')


@hinted
@dataclass(frozen=True)
class Brush:
    """A brush with its settings (``brush=``): its ``shape`` ("x", "y", "xy",
    or "lasso"). With ``edit``, dragging inside it moves it, its edges and
    corners resize it, and the wheel over it resizes it (not for lassos).
    ``clear`` is what clears it: a click off it ("click", the default), a
    double click ("double-click"), or neither (False); Escape always does."""

    shape: Literal["x", "y", "xy", "lasso"] = "x"
    _: KW_ONLY
    edit: bool = False
    clear: Literal["click", "double-click", False] = "click"

    def _spec(self, role: Role) -> dict[str, Any]:
        _choice(self.shape, _BRUSHES, role.field("shape"))
        _flag(self.edit, role.field("edit"))
        if self.clear is not False:
            _choice(self.clear, ("click", "double-click"), role.field("clear"))
        if self.edit and self.shape == "lasso":
            raise role.field("edit").error("a lasso is not moved or resized; drop edit")
        return _clean(
            {
                "shape": self.shape,
                "edit": True if self.edit else None,
                "clear": None if self.clear == "click" else self.clear,
            }
        )


def brush_shape(value: Any) -> str | None:
    """The shape of a ``brush=``: its own, or an ``hg.Brush``'s."""
    return value.shape if isinstance(value, Brush) else value


def brush_spec(value: Any, role: Role) -> str | dict[str, Any] | None:
    """``brush=`` as the spec takes it: "x", "y", "xy", "lasso", an
    ``hg.Brush`` with its settings, or None for none."""
    if isinstance(value, Brush):
        return value._spec(role)
    if value is None or (isinstance(value, str) and value in _BRUSHES):
        return value
    raise role.error(
        f'expected "x", "y", "xy", "lasso", an hg.Brush, or None; received {shown(value)}'
    )


def select_spec(value: Any, role: Role) -> str | None:
    """``select=``: what a click selects, "items" or "series"; None (or False) for nothing."""
    if value is None or value is False:
        return None
    return _choice(value, ("items", "series"), role)


@dataclass(frozen=True)
class Clickable:
    """Items of one mark a click callback (``widget.on_click``) acts on
    (``clickable=``), which the pointer shows over and the keyboard says
    Enter activates: every item the mark whose ``id`` is ``mark`` draws, or
    those that meet each condition given. ``item`` is one item, by the
    parts of its key after the mark's (as ``hg.ItemReference`` names it:
    ``("North",)``, ``(hg.MissingCategory(field="from"),)``); ``series``
    the items of one series (as ``hg.SeriesReference`` names it: a column,
    a value, ``hg.SeriesPair``, or None for the series of rows missing the
    value); ``where`` a condition on the item's row (``hg.col("open") ==
    1``): its own, or the one row an item summing rows stands for (a slice
    of one row). A bin, a box, or a cell of several rows has no row, and
    meets no ``where``. A network's ``where`` reads its nodes or its links:
    ``table`` says which, "nodes" or "links"; other marks take no table."""

    mark: str
    _: KW_ONLY
    item: Sequence[Any] | None = None
    series: str | SeriesPair | None = _UNSET
    where: Expr | None = None
    table: Literal["nodes", "links"] | None = None

    def _spec(self, role: Role) -> dict[str, Any]:
        if not isinstance(self.mark, str):
            raise role.field("mark").error(
                f"expected the id of one of the chart's marks; received {shown(self.mark)}"
            )
        spec: dict[str, Any] = {"mark": self.mark}
        if self.item is not None:
            at = role.field("item")
            if not listlike(self.item):
                raise at.error(
                    f"expected the parts of the item's key after the mark's; received "
                    f"{shown(self.item)}"
                )
            spec["item"] = [_part(part, at.index(i)) for i, part in enumerate(self.item)]
        if self.series is not _UNSET:
            series = self.series
            if isinstance(series, SeriesPair):
                if not isinstance(series.field, str) or not (
                    series.value is None or isinstance(series.value, str)
                ):
                    raise role.field("series").error(
                        "expected hg.SeriesPair(column, value), a value a string or None; "
                        f"received {shown(series)}"
                    )
                spec["series"] = {"field": series.field, "value": series.value}
            elif series is None or isinstance(series, str):
                spec["series"] = series
            else:
                raise role.field("series").error(
                    "expected a string, None, or an hg.SeriesPair; received " + shown(series)
                )
        if self.where is not None:
            if not isinstance(self.where, Expr):
                raise role.field("where").error(
                    "expected a condition such as hg.col('open') == 1; received "
                    + shown(self.where)
                )
            spec["where"] = self.where.to_json()
        if self.table is not None:
            _choice(self.table, ("nodes", "links"), role.field("table"))
            spec["table"] = self.table
        return spec


def _part(part: Any, role: Role) -> Any:
    """An item's part as the spec writes it (see `_encode_part`), refused at ``role``."""
    try:
        return _encode_part(part, "")
    except ChartError as error:
        raise role.error(str(error).removeprefix(": ")) from None


def clickable_spec(value: Any, role: Role) -> bool | list[dict[str, Any]] | None:
    """``clickable=`` as the spec takes it: True for every item, a list of
    ``hg.Clickable`` rules, or None (or False) for none. Which marks the
    rules name the chart checks once it has its marks."""
    if value is None or value is False:
        return None
    if value is True:
        return True
    if not listlike(value):
        raise role.error(
            f"expected True, False, or a list of hg.Clickable; received {shown(value)}"
        )
    rules = []
    for i, rule in enumerate(value):
        at = role.index(i)
        if not isinstance(rule, Clickable):
            raise at.error(f"expected an hg.Clickable; received {shown(rule)}")
        rules.append(rule._spec(at))
    return rules or None


_K = TypeVar("_K")


def clickable_reads(
    clickable: Any,
    marks: Sequence[tuple[Mapping[str, Any], _K | None, _K | None]],
    name: str = "Chart clickable",
) -> list[tuple[_K, Any, Role]]:
    """What the rules of ``clickable=`` read: for each ``where``, its table
    (a mark's data, or a network's nodes), the condition as the spec writes
    it, and where it is. ``marks`` are the chart's, each its options with the keys of its
    data and of a network's nodes table. Refuses a rule naming no mark of
    the chart, and a ``table`` its mark does not read."""
    if not listlike(clickable):
        return []
    reads: list[tuple[_K, Any, Role]] = []
    for i, rule in enumerate(clickable):
        if not isinstance(rule, Clickable):
            continue
        role = Role(name, "clickable").index(i)
        found = next(
            ((data, nodes) for spec, data, nodes in marks if spec.get("id") == rule.mark), None
        )
        if found is None:
            ids = any(spec.get("id") is not None for spec, _, _ in marks)
            raise role.field("mark").error(
                f"no mark has id {shown(rule.mark)}; "
                + (
                    "give the id of one of the chart's marks"
                    if ids
                    else "the chart's marks have no ids: give a mark an id, or clickable=True"
                ),
                code="unknown-reference",
            )
        data, nodes = found
        spec = next(spec for spec, _, _ in marks if spec.get("id") == rule.mark)
        problem = _table_problem(rule, spec.get("type") == "graph", nodes is not None)
        if problem:
            raise role.field("table").error(problem)
        if rule.where is None:
            continue
        table = nodes if rule.table == "nodes" else data
        if table is None:
            raise role.field("where").error(
                f"mark {shown(rule.mark)} draws no data's rows; drop where"
            )
        reads.append((table, rule.where.to_json(), role.field("where")))
    return reads


def check_where(where: Any, columns: Any, role: Role) -> None:
    """Refuses a rule's ``where`` (as the spec writes it) reading columns
    ``columns`` (a table's, as charts check fields) has not, or giving no
    condition, as the browser's compiler would."""
    names = getattr(columns, "names", None)
    if names is None or not hasattr(columns, "column"):
        return
    missing = sorted(_fields_of(where) - set(names))
    if missing:
        raise role.error(
            f"no column {missing[0]!r}; the data has {', '.join(map(repr, names))}",
            code="unknown-field",
        )
    try:
        kind = _type(where, _Kinds(list(names), {}, lambda name: columns.column(name).kind))
    except (KeyError, TypeError) as error:
        raise role.error(str(error.args[0])) from None
    if kind != "boolean":
        raise role.error(f"expected a true or false condition; received a {kind} expression")


def _table_problem(rule: Clickable, network: bool, nodes: bool) -> str | None:
    """What is wrong with a rule's ``table`` beside its ``where``, for a
    mark that is a network (with a nodes table or not) or not; as the
    engine says it."""
    if not network:
        return (
            None
            if rule.table is None
            else "only a network's rules say which table where reads; drop table"
        )
    if rule.where is None:
        return None if rule.table is None else "says what where reads; give where, or drop table"
    if rule.table is None:
        return 'a network\'s where reads its nodes or its links; give table="nodes" or "links"'
    if rule.table == "nodes" and not nodes:
        return 'the network has no nodes table; give the mark nodes, or read "links"'
    return None


def panel_interaction_spec(
    role: Role,
    *,
    zoom: Any = None,
    pan: Any = None,
    brush: Any = None,
    bindings: Any = None,
    limits: Any = None,
    rotate: Any = None,
    drag: Any = None,
) -> dict[str, Any] | None:
    """A panel's own ``interaction``: what it sets in place of the chart's
    settings, one by one; ``False`` turns the chart's ``zoom``, ``pan``,
    ``rotate``, or ``drag`` off there, ``bindings`` replace the chart's
    list, and each scale's ``limits`` replace the chart's for that scale
    (``hg.ViewLimits()`` clears them). None without any."""
    for name, flag in (("rotate", rotate), ("drag", drag)):
        if flag is not None and not isinstance(flag, bool):
            raise role.field(name).error(f"expected True, False, or None; received {shown(flag)}")
    spec = {
        "zoom": preset_spec(zoom, role.field("zoom")),
        "pan": preset_spec(pan, role.field("pan")),
        "brush": brush_spec(brush, role.field("brush")),
        "bindings": bindings_spec(bindings, role.field("bindings")),
        "limits": limits_spec(limits, role.field("limits")),
        "rotate": rotate,
        "drag": drag,
    }
    return {key: value for key, value in spec.items() if value is not None} or None


def _clean(spec: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in spec.items() if value is not None}


# Gestures ------------------------------------------------------------------


@hinted
@dataclass(frozen=True)
class WheelGesture:
    """The wheel (or a trackpad's two-finger scroll) along an ``axis``, either by
    default: the axis it moves most along. With ``focused``, only while the
    chart has the keyboard focus. ``modifiers`` are the keys held, exactly."""

    _: KW_ONLY
    axis: Literal["x", "y"] | None = None
    modifiers: Sequence[Modifier] | None = None
    focused: bool = False

    def _spec(self, role: Role) -> dict[str, Any]:
        return _clean(
            {
                "type": "wheel",
                "axis": _choice(self.axis, ("x", "y"), role.field("axis")),
                "modifiers": _modifiers(self.modifiers, role.field("modifiers")),
                "focused": True if _flag(self.focused, role.field("focused")) else None,
            }
        )


@hinted
@dataclass(frozen=True)
class DragGesture:
    """A press that moves: by a mouse ``button`` (0, the primary, by default), or
    only presses of one kind of ``pointer``."""

    _: KW_ONLY
    button: Literal[0, 1, 2] = 0
    pointer: Literal["mouse", "touch", "pen"] | None = None
    modifiers: Sequence[Modifier] | None = None

    def _spec(self, role: Role) -> dict[str, Any]:
        return _clean(
            {
                "type": "drag",
                "button": _choice(self.button, (0, 1, 2), role.field("button")) or None,
                "pointer": _choice(self.pointer, ("mouse", "touch", "pen"), role.field("pointer")),
                "modifiers": _modifiers(self.modifiers, role.field("modifiers")),
            }
        )


@hinted
@dataclass(frozen=True)
class PinchGesture:
    """Two fingers moving apart or together (trackpad pinches arrive as the
    wheel with Ctrl held)."""

    def _spec(self, role: Role) -> dict[str, Any]:
        return {"type": "pinch"}


@hinted
@dataclass(frozen=True)
class KeyGesture:
    """A ``key``, as browsers name it ("+", "a", "ArrowLeft"), while the chart has
    the keyboard focus. Shift is not counted for single characters other
    than letters, which may need it."""

    _: KW_ONLY
    key: str
    modifiers: Sequence[Modifier] | None = None

    def _spec(self, role: Role) -> dict[str, Any]:
        if not isinstance(self.key, str) or not self.key:
            raise role.field("key").error(f"expected a key's name; received {shown(self.key)}")
        modifiers = _modifiers(self.modifiers, role.field("modifiers"))
        if self.key in _CURSOR_KEYS and not set(modifiers or ()) - {"shift"}:
            raise role.field("key").error(
                f"{shown(self.key)} is a key the keyboard cursor takes; "
                "bind another key, or hold ctrl, alt, or meta"
            )
        return _clean({"type": "key", "key": self.key, "modifiers": modifiers})


@hinted
@dataclass(frozen=True)
class DoubleClickGesture:
    """A double click on the plot."""

    modifiers: Sequence[Modifier] | None = None

    def _spec(self, role: Role) -> dict[str, Any]:
        return _clean(
            {
                "type": "doubleClick",
                "modifiers": _modifiers(self.modifiers, role.field("modifiers")),
            }
        )


Gesture = WheelGesture | DragGesture | PinchGesture | KeyGesture | DoubleClickGesture


# Actions -------------------------------------------------------------------


@hinted
@dataclass(frozen=True)
class PanAction:
    """Pans these ``axes`` (x by default, a map's or network's plane both ways):
    by a drag's or the wheel's movement, or for a key, by ``step``, fractions
    of the view across and up (``(0.1, 0)`` moves a tenth of the x range right)."""

    _: KW_ONLY
    axes: Axes | None = None
    step: tuple[float, float] | None = None

    def _spec(self, role: Role) -> dict[str, Any]:
        step = self.step
        if step is not None and (
            not listlike(step)
            or len(step) != 2
            or not all(is_number(v) and math.isfinite(v) for v in step)
        ):
            raise role.field("step").error(
                f"expected two fractions of the view, across and up; received {shown(step)}"
            )
        return _clean(
            {
                "type": "pan",
                "axes": _choice(self.axes, ("x", "y", "xy"), role.field("axes")),
                "step": None if step is None else [float(v) for v in step],
            }
        )


@hinted
@dataclass(frozen=True)
class ZoomAction:
    """Zooms these ``axes``: the wheel and pinches about the pointer, a double
    click there by ``factor`` (2 by default), and a key about the plot's middle
    by ``factor`` (1.25 by default); a factor above 1 zooms in."""

    _: KW_ONLY
    axes: Axes | None = None
    factor: float | None = None

    def _spec(self, role: Role) -> dict[str, Any]:
        factor = self.factor
        if factor is not None and not (is_number(factor) and math.isfinite(factor) and factor > 0):
            raise role.field("factor").error(
                f"expected a positive number; received {shown(factor)}"
            )
        return _clean(
            {
                "type": "zoom",
                "axes": _choice(self.axes, ("x", "y", "xy"), role.field("axes")),
                "factor": None if factor is None else float(factor),
            }
        )


@hinted
@dataclass(frozen=True)
class BrushAction:
    """Selects what a drag covers: a range along x or y, a rectangle ("xy"), or a
    freehand region ("lasso"); with ``zoom``, zooms to its ranges instead (a
    lasso still selects)."""

    _: KW_ONLY
    shape: Literal["x", "y", "xy", "lasso"] | None = None
    zoom: bool = False

    def _spec(self, role: Role) -> dict[str, Any]:
        return _clean(
            {
                "type": "brush",
                "shape": _choice(self.shape, ("x", "y", "xy", "lasso"), role.field("shape")),
                "zoom": True if _flag(self.zoom, role.field("zoom")) else None,
            }
        )


@hinted
@dataclass(frozen=True)
class ResetAction:
    """Back to the configured view."""

    def _spec(self, role: Role) -> dict[str, Any]:
        return {"type": "reset"}


@hinted
@dataclass(frozen=True)
class PageScrollAction:
    """Nothing: the page scrolls or zooms as it would, and later bindings are not tried."""

    def _spec(self, role: Role) -> dict[str, Any]:
        return {"type": "pageScroll"}


@hinted
@dataclass(frozen=True)
class CursorAction:
    """The cursor follows a drag, which pans nothing (as a touch scrubs along a line)."""

    def _spec(self, role: Role) -> dict[str, Any]:
        return {"type": "cursor"}


@hinted
@dataclass(frozen=True)
class OrbitAction:
    """A 3D chart's camera turns with a drag."""

    def _spec(self, role: Role) -> dict[str, Any]:
        return {"type": "orbit"}


@hinted
@dataclass(frozen=True)
class MoveItemAction:
    """A network's node moves with a drag that starts on it."""

    def _spec(self, role: Role) -> dict[str, Any]:
        return {"type": "moveItem"}


@hinted
@dataclass(frozen=True)
class EditBrushAction:
    """The brush moves with a drag that starts inside it and resizes with one on
    its edges or corners, or with the wheel over it; elsewhere, later bindings
    are tried."""

    def _spec(self, role: Role) -> dict[str, Any]:
        return {"type": "editBrush"}


@hinted
@dataclass(frozen=True)
class ClearBrushAction:
    """The brush clears; without one, later bindings are tried."""

    def _spec(self, role: Role) -> dict[str, Any]:
        return {"type": "clearBrush"}


Action = (
    PanAction
    | ZoomAction
    | BrushAction
    | ResetAction
    | PageScrollAction
    | CursorAction
    | OrbitAction
    | MoveItemAction
    | EditBrushAction
    | ClearBrushAction
)

#: The actions each gesture can perform.
_ACTIONS: dict[type[Any], tuple[type[Any], ...]] = {
    WheelGesture: (PanAction, ZoomAction, PageScrollAction, EditBrushAction),
    DragGesture: (
        PanAction,
        BrushAction,
        PageScrollAction,
        CursorAction,
        OrbitAction,
        MoveItemAction,
        EditBrushAction,
    ),
    PinchGesture: (ZoomAction, PageScrollAction),
    KeyGesture: (PanAction, ZoomAction, ResetAction, ClearBrushAction),
    DoubleClickGesture: (ZoomAction, ResetAction, ClearBrushAction),
}


@hinted
@dataclass(frozen=True)
class Binding:
    """A ``gesture`` and the ``action`` it performs, as ``bindings=`` lists them::

        hg.Binding(hg.WheelGesture(focused=True), hg.ZoomAction(axes="x"))

    Bindings are matched in order before those ``pan``, ``zoom``, and ``brush``
    stand for: the first whose gesture matches, and whose action applies where
    the input happens, takes it.
    """

    gesture: Gesture
    action: Action

    def _spec(self, role: Role) -> dict[str, Any]:
        takes = _ACTIONS.get(type(self.gesture))
        if takes is None:
            raise role.field("gesture").error(
                f"expected an hg.WheelGesture, hg.DragGesture, hg.PinchGesture, "
                f"hg.KeyGesture, or hg.DoubleClickGesture; received {type(self.gesture).__name__}"
            )
        if not isinstance(self.action, takes):
            names = ", ".join(f"hg.{kind.__name__}" for kind in takes)
            raise role.field("action").error(
                f"a {type(self.gesture).__name__} performs {names}; "
                f"received {type(self.action).__name__}"
            )
        return {
            "gesture": self.gesture._spec(role.field("gesture")),
            "action": self.action._spec(role.field("action")),
        }


def bindings_spec(
    value: Sequence[Binding] | None, role: Role, *, brushes_rows: bool = False
) -> list[dict[str, Any]] | None:
    """The spec of ``bindings=``; refuses a gesture bound twice, and a brush that
    zooms in a chart whose brushes select rows."""
    if value is None:
        return None
    if isinstance(value, (str, Mapping)) or not isinstance(value, Sequence):
        raise role.error(f"expected a list of hg.Binding; received {shown(value)}")
    specs: list[dict[str, Any]] = []
    for i, binding in enumerate(value):
        at = role.index(i)
        if not isinstance(binding, Binding):
            raise at.error(f"expected an hg.Binding; received {type(binding).__name__}")
        spec = binding._spec(at)
        gesture = {key: v for key, v in spec["gesture"].items() if key != "modifiers"}
        for k, other in enumerate(specs):
            same = {key: v for key, v in other["gesture"].items() if key != "modifiers"}
            if same == gesture and other["gesture"].get("modifiers") == spec["gesture"].get(
                "modifiers"
            ):
                raise at.error(f"duplicates binding {k}; remove one or change its gesture")
        if spec["action"].get("zoom") is True and brushes_rows:
            raise (
                at.field("action")
                .field("zoom")
                .error(
                    "brushes select rows for row_selection, which never zoom; "
                    'drop zoom, or "brush" from the binding\'s events'
                )
            )
        specs.append(spec)
    return specs


# Limits --------------------------------------------------------------------


@hinted
@dataclass(frozen=True)
class Edge:
    """When a view nearing an end of its limits is reported (``widget.on_edge``):
    within ``threshold`` (a fraction of its span) of the end (the extent's,
    or on an x scale every panel shares, the data's where the extent has
    none), and again only once it moved ``hysteresis`` farther away, or the
    end moved. A scale fitted to its data, with no view set, reports none."""

    _: KW_ONLY
    threshold: float = 0.1
    hysteresis: float = 0.05

    def _spec(self, role: Role) -> dict[str, Any]:
        for name in ("threshold", "hysteresis"):
            value = getattr(self, name)
            if not (is_number(value) and math.isfinite(value) and float(value) >= 0):
                raise role.field(name).error(
                    f"expected a number of at least 0; received {shown(value)}"
                )
        return {"threshold": float(self.threshold), "hysteresis": float(self.hysteresis)}


@hinted
@dataclass(frozen=True)
class ViewLimits:
    """How far the view of a scale may go, and when it nears its ends.

    Every view asked for keeps inside ``extent`` (pans keep their span; a view
    wider than the extent shows the extent): numbers, or datetimes on time
    axes, and None for no end on that side. A view fitted to the data (the
    first, or after a reset) shows the data, or the axis' domain. ``edge`` reports coming near an
    end (``True`` takes the defaults; see ``hg.Edge``)::

        limits={"x": hg.ViewLimits(extent=(first_loaded, None), edge=True)}

    The chart's value axes of ``y_axes`` take theirs by name under
    ``"y_axes"``: ``limits={"y_axes": {"rate": hg.ViewLimits(extent=(0, 1))}}``.
    """

    _: KW_ONLY
    extent: tuple[Any, Any] | None = None
    edge: bool | Edge | Mapping[str, float] = False

    def _spec(self, role: Role) -> dict[str, Any]:
        spec: dict[str, Any] = {}
        if self.extent is not None:
            if not listlike(self.extent) or len(self.extent) != 2:
                raise role.field("extent").error(
                    f"expected two ends, either of them None; received {shown(self.extent)}"
                )
            extent = role.field("extent")
            ends = [
                None if end is None else extent.check(_milliseconds, end) for end in self.extent
            ]
            if ends[0] is not None and ends[1] is not None and not ends[0] < ends[1]:
                raise role.field("extent").error(
                    f"expected two ends, ascending; received {shown(self.extent)}"
                )
            spec["extent"] = ends
        edge = self.edge
        if isinstance(edge, Mapping):
            known = [f.name for f in fields(Edge)]
            unknown = [key for key in edge if key not in known]
            if unknown:
                raise role.field("edge").error(
                    f"unknown key {shown(unknown[0])}; name one of {listed(known)}"
                )
            edge = Edge(**edge)
        if edge is True:
            spec["edge"] = True
        elif isinstance(edge, Edge):
            spec["edge"] = edge._spec(role.field("edge"))
        elif edge is not False:
            raise role.field("edge").error(
                f"expected True, False, or an hg.Edge; received {shown(edge)}"
            )
        return spec


class Limits(TypedDict, total=False):
    """How far the views of the chart's scales may go (``limits=``), by
    scale: x's, y's, y_right's, and those of its value axes of ``y_axes`` by
    name (``{"y_axes": {"rate": hg.ViewLimits(extent=(0, 1))}}``)."""

    x: ViewLimits
    y: ViewLimits
    y_right: ViewLimits
    y_axes: Mapping[str, ViewLimits]


def limits_spec(value: Mapping[str, Any] | None, role: Role) -> dict[str, Any] | None:
    """The spec of ``limits=``: by scale, "x", "y", or "y_right", and those
    of the chart's value axes of ``y_axes`` by name under "y_axes"
    (``{"y_axes": {"rate": hg.ViewLimits(extent=(0, 1))}}``)."""
    if value is None:
        return None
    if not isinstance(value, Mapping):
        raise role.error(
            f'expected a dict of hg.ViewLimits by scale ("x", "y", "y_right", "y_axes"); '
            f"received {shown(value)}"
        )

    def limits_of(limits: Any, at: Role) -> dict[str, Any]:
        if not isinstance(limits, ViewLimits):
            raise at.error(f"expected an hg.ViewLimits; received {type(limits).__name__}")
        return limits._spec(at)

    spec: dict[str, Any] = {}
    for name, limits in value.items():
        if name == "y_axes":
            at = role.field(name)
            if not isinstance(limits, Mapping) or not all(isinstance(n, str) for n in limits):
                raise at.error(
                    f"expected a dict of hg.ViewLimits by value axis name; received {shown(limits)}"
                )
            spec["yAxes"] = {n: limits_of(each, at.key(n)) for n, each in limits.items()}
            continue
        if name not in ("x", "y", "y_right"):
            raise role.error(
                f'expected the scales "x", "y", "y_right", or "y_axes"; received {shown(name)}'
            )
        spec["yRight" if name == "y_right" else name] = limits_of(limits, role.field(name))
    return spec


# Sync ----------------------------------------------------------------------


#: Which point of each series an inspection along an axis reads (see
#: ``hg.InspectionOptions``).
Snap = Literal["shared", "each", "previous", "next"]
SNAPS = get_args(Snap)


@hinted
@dataclass(frozen=True)
class SyncChannel:
    """A sync channel: the ``group`` of charts it is shared with, and the chart's
    ``scale`` that carries it ("x" by default; for selections, "xy", all of
    them, by default). The cursor's channel says how the chart shows the
    cursors it receives: ``snap`` says which point of each series it reads,
    as ``hg.InspectionOptions`` says (by default, as the chart's inspection
    reads): the data's x nearest the shared value and each series' point
    there ("shared"), each series' own nearest point ("each"), its last
    point at or before it ("previous", for readings at other frequencies: an
    hourly series' 10:00 for 10:37), or its first at or after it ("next");
    ``tooltip=True`` shows the chart's tooltip there too. ``panel`` names the
    panel whose scale carries the channel (a subplot's id, or a facet
    panel's key); by default, the scale every panel shares. Given as
    ``hg.Sync(panels=...)``, without a group, it says the same of the cursor
    across the chart's own panels."""

    group: str | None = None
    _: KW_ONLY
    scale: Literal["x", "y", "xy"] | None = None
    tooltip: bool | None = None
    snap: Snap | None = None
    panel: str | None = None

    def _show(self, role: Role) -> dict[str, Any]:
        return _clean(
            {
                "snap": _choice(self.snap, SNAPS, role.field("snap")),
                "tooltip": None
                if self.tooltip is None
                else _flag(self.tooltip, role.field("tooltip")),
            }
        )


@hinted
@dataclass(frozen=True)
class Sync:
    """What a chart shares, each channel with the charts of its group: the
    cursor's position, the view's range, and the selection, as values (times,
    categories by name). Channels left out are not shared::

        sync=hg.Sync(cursor="operations")
        sync=hg.Sync(cursor=hg.SyncChannel("operations", snap="previous", tooltip=True))

    ``panels`` shares the cursor among the chart's own panels: on by default
    for panels sharing an x scale; ``True`` or an ``hg.SyncChannel`` without a
    group (``snap``, ``tooltip``) also for panels with x scales of their own;
    ``False`` turns it off.
    """

    _: KW_ONLY
    cursor: str | SyncChannel | None = None
    viewport: str | SyncChannel | None = None
    selection: str | SyncChannel | None = None
    panels: bool | SyncChannel | None = None

    def _spec(self, role: Role) -> dict[str, Any]:
        spec: dict[str, Any] = {}
        for name in ("cursor", "viewport", "selection"):
            channel = getattr(self, name)
            if channel is None:
                continue
            if isinstance(channel, str):
                spec[name] = _group(channel, role.field(name))
                continue
            if not isinstance(channel, SyncChannel):
                raise role.field(name).error(
                    f"expected a group's name or an hg.SyncChannel; "
                    f"received {type(channel).__name__}"
                )
            # Showing it checks the channel's fields first.
            shows = channel._show(role.field(name))
            scales = ("x", "y", "xy") if name == "selection" else ("x", "y")
            if name != "cursor" and (channel.snap is not None or channel.tooltip is not None):
                raise role.field(name).error(
                    "snap and tooltip are how a cursor shows; give them to the cursor's channel"
                )
            spec[name] = _clean(
                {
                    "group": _group(channel.group, role.field(name).field("group")),
                    "scale": _choice(channel.scale, scales, role.field(name).field("scale")),
                    "panel": _panel(channel.panel, role.field(name).field("panel")),
                    **shows,
                }
            )
        panels = self.panels
        if isinstance(panels, bool):
            spec["panels"] = panels
        elif isinstance(panels, SyncChannel):
            shows = panels._show(role.field("panels"))
            if panels.group is not None or panels.scale is not None or panels.panel is not None:
                raise role.field("panels").error(
                    "the chart's own panels share the cursor; "
                    "drop group, scale, and panel, giving snap or tooltip"
                )
            spec["panels"] = shows
        elif panels is not None:
            raise role.field("panels").error(
                f"expected True, False, or an hg.SyncChannel; received {type(panels).__name__}"
            )
        return spec


def _panel(value: Any, role: Role) -> str | None:
    if value is not None and (not isinstance(value, str) or value in ("", "*")):
        raise role.error(f"expected a panel's id (or a facet panel's key); received {shown(value)}")
    return value


def _group(value: Any, role: Role) -> str:
    if not isinstance(value, str) or not value:
        raise role.error(f"expected a group's name; received {shown(value)}")
    return value


def sync_spec(value: str | Sync | None, role: Role) -> str | dict[str, Any] | None:
    """The spec of ``sync=``: a group's name for every channel, or an hg.Sync."""
    if value is None or isinstance(value, str):
        return value
    if not isinstance(value, Sync):
        raise role.error(f"expected a group's name or an hg.Sync; received {shown(value)}")
    return value._spec(role)
