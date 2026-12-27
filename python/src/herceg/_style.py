"""Styles, themes, titles, legends, and placement: builders of the spec's
style and layout types, in Python's names.

Each builder takes its options as keyword arguments; anywhere one is taken, a
dict of the same keyword names works too (``{"font_size": 14}`` for
``hg.TextStyle(font_size=14)``)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import KW_ONLY, MISSING, dataclass, fields, is_dataclass
from types import MappingProxyType
from typing import Any, Literal, TypedDict

from ._data import listlike
from ._errors import ChartError, Role, finite, listed, placed, refuses, shown

ThemeName = Literal["light", "dark", "high-contrast", "high-contrast-dark", "auto"]
THEME_NAMES = ("light", "dark", "high-contrast", "high-contrast-dark", "auto")

#: The categorical palettes of the built-in themes, by name: the colors
#: series and categories take in order, for drawing beside a chart in its
#: colors. ``"auto"`` takes ``"light"``'s or ``"dark"``'s, as the page is.
#: Read-only: a theme's ``hg.Tokens(palette=...)`` sets a chart's own.
THEME_PALETTES: Mapping[str, tuple[str, ...]] = MappingProxyType(
    {
        "light": (
            *("#3266d6", "#ec6a2c", "#109e7f", "#7651d8"),
            *("#e0464f", "#1f8fc8", "#c18300", "#c4489b"),
        ),
        "dark": (
            *("#5b8def", "#dc6f3a", "#20a181", "#9478ec"),
            *("#e0555d", "#3497cd", "#bf8a12", "#cb5da3"),
        ),
        "high-contrast": (
            *("#0057b8", "#b84a00", "#b3176f", "#7a5c00"),
            *("#007c99", "#c41e2a", "#6a3fc0", "#007a4d"),
        ),
        "high-contrast-dark": (
            *("#6cb6ff", "#4fd18b", "#b49cff", "#ff9a4d"),
            *("#42d6e8", "#ff6b6b", "#e8c547", "#ff7ac6"),
        ),
    }
)
Align = Literal["start", "center", "end"]
Side = Literal["top", "right", "bottom", "left"]
Inside = Literal[
    "top-left", "top", "top-right", "right", "bottom-right", "bottom", "bottom-left", "left"
]
_INSIDE = ("top-left", "top", "top-right", "right", "bottom-right", "bottom", "bottom-left", "left")


def _camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(word.title() for word in rest)


def _number(value: Any, role: str, *, least: float = 0, positive: bool = False) -> None:
    if finite(value, role) is None or value < least or (positive and value <= 0):
        expected = "a positive number" if positive else f"a number of at least {least:g}"
        raise ChartError(f"{role}: expected {expected}; received {shown(value)}")


def number_spec(value: Any, role: str, *, positive: bool = False) -> float:
    """A number of at least 0 (or positive) as its float, refused as given
    and as that, which rounds it."""
    _number(value, role, positive=positive)
    number = float(value)
    _number(number, role, positive=positive)
    return number


def _fraction(value: Any, role: str) -> float:
    """An opacity's float, refused outside 0 to 1."""
    share = finite(value, role)
    if share is None or not 0 <= share <= 1:
        raise ChartError(f"{role}: expected a number from 0 to 1; received {shown(value)}")
    return share


def _flag(value: Any, role: str) -> bool | None:
    """A flag, or None for an option left out; refuses anything else."""
    if value is not None and not isinstance(value, bool):
        raise ChartError(f"{role}: expected True or False; received {shown(value)}")
    return value


def _color(value: Any, role: str) -> None:
    """Refuses a color that is not a CSS color string."""
    if not isinstance(value, str) or not value:
        raise ChartError(f'{role}: expected a CSS color such as "#3266d6"; received {shown(value)}')


def _checked(
    builder: Any,
    role: str,
    colors: Sequence[str] = (),
    widths: Sequence[str] = (),
    fractions: Sequence[str] = (),
    flags: Sequence[str] = (),
) -> None:
    """Checks a builder's flags, colors, widths (0 or more pixels), and opacities."""
    for name in flags:
        _flag(getattr(builder, name), f"{role} {name}")
    for name in colors:
        if (value := getattr(builder, name)) is not None:
            _color(value, f"{role} {name}")
    for name in widths:
        if (value := getattr(builder, name)) is not None:
            _number(value, f"{role} {name}")
    for name in fractions:
        if (value := getattr(builder, name)) is not None:
            _fraction(value, f"{role} {name}")
            if isinstance(value, float):
                # As given, which builders write: a subclass may convert to another.
                _fraction(+value, f"{role} {name}")


def _choice(value: Any, choices: Sequence[str], role: str) -> None:
    """Refuses a value, None too, that is not one of `choices`."""
    if value not in choices:
        raise ChartError(f"{role}: expected {listed(choices)}; received {shown(value)}")


def choice_option(value: Any, choices: Sequence[Any], role: str) -> Any:
    """One of `choices` (strings, True, or False); None leaves it to its default."""
    if value is None or any(
        value is choice or (isinstance(value, str) and value == choice) for choice in choices
    ):
        return value
    raise ChartError(f"{role}: expected {listed(choices)}; received {shown(value)}")


def axis_type(value: Any, role: str) -> Any:
    """The type of an axis or a position scale; None leaves it to the data."""
    types = ("linear", "log", "time")
    if value is None or value in types:
        return value
    raise ChartError(
        f"{role}: expected {listed(types)}; received {shown(value)}; for categories, leave "
        'type out and give the column as strings or astype("category") (domain orders them)'
    )


_ALIGNS = ("top", "middle", "bottom")
#: The roles of text every text inherits from, in Python's spelling and the spec's.
_TEXT_ROLES = frozenset(
    ("text", "title", "panel_title", "axis_title", "tick_label", "legend_label", "legend_title")
    + ("panelTitle", "axisTitle", "tickLabel", "legendLabel", "legendTitle")
)


def _align_problem(align: Any, keys: tuple[str, ...], label: bool) -> str | None:
    """What is wrong with a text style's ``vertical_align`` at ``keys``: a
    mark's label's style (``label``) takes "baseline" too; a role of text
    every text inherits from, and tick labels, refuse it with where it goes."""
    if align is None or align in _ALIGNS or (label and align == "baseline"):
        return None
    if align == "baseline" and keys[-2:-1] == ("style",) and keys[-1] in _TEXT_ROLES:
        where = (
            'tick labels align "top", "middle", or "bottom" at their ticks'
            if keys[-1] in ("tick_label", "tickLabel")
            else "give it in the label's style"
        )
        return f'"baseline" places a mark\'s label by a point; {where}'
    aligns = (*_ALIGNS, "baseline") if label else _ALIGNS
    return f"expected {listed(aligns)}; received {shown(align)}"


#: Options holding values, never styles: a ``map``'s categories, a ``domain``'s.
_NOT_STYLED = frozenset(("map", "domain"))


def vertical_align_problem(
    value: Any, keys: tuple[str, ...], label: tuple[str, ...] | None = None
) -> tuple[str, str] | None:
    """Where a text style under the option ``value`` (its name and its keys
    so far in ``keys``) has a ``vertical_align`` the engine's validator
    refuses there: the place under the option (``.style.vertical_align``)
    and what is wrong. ``label`` is the keys of the style placing a mark's
    label (``("label", "style")`` for text), which takes "baseline"; every
    other style refuses it, an ``hg.TextStyle`` too. Dicts, lists, and
    options classes' fields are looked into, a style's own or a role's of
    one (``style.tick_label``), never a ``map``'s categories or a
    ``domain``'s values, which may be long (a clustermap's rows)."""
    if "style" in keys[-2:] and isinstance(value, (Mapping, TextStyle)):
        own = keys == label
        for key in ("vertical_align", "verticalAlign"):
            align = value.get(key) if isinstance(value, Mapping) else getattr(value, key, None)
            wrong = _align_problem(align, keys, own)
            if wrong:
                return f".{key}", wrong
    if isinstance(value, Mapping):
        items: list[tuple[str, Any]] = [
            (str(key), item) for key, item in value.items() if key not in _NOT_STYLED
        ]
    elif is_dataclass(value) and not isinstance(value, type):
        items = [
            (f.name, getattr(value, f.name)) for f in fields(value) if f.name not in _NOT_STYLED
        ]
    elif isinstance(value, (list, tuple)):
        for i, item in enumerate(value):
            problem = vertical_align_problem(item, keys, label)
            if problem:
                return f"[{i}]{problem[0]}", problem[1]
        return None
    else:
        return None
    for key, item in items:
        problem = vertical_align_problem(item, (*keys, key), label)
        if problem:
            return f".{key}{problem[0]}", problem[1]
    return None


def _built(value: Any, kind: type[Any], role: str) -> Any:
    """`value` as a `kind`: itself, or made from a dict of its keyword arguments."""
    if value is None or isinstance(value, kind):
        return value
    if isinstance(value, Mapping):
        known = [f.name for f in fields(kind)]
        unknown = [key for key in value if key not in known]
        if unknown:
            raise ChartError(
                f"{role}: unknown key {shown(unknown[0])}; name one of {listed(known)}"
            )
        missing = [
            f.name
            for f in fields(kind)
            if f.init
            and f.default is MISSING
            and f.default_factory is MISSING
            and f.name not in value
        ]
        if missing:
            them = "it" if len(missing) == 1 else "them"
            raise ChartError(f"{role}: needs {', '.join(map(shown, missing))}; add {them}")
        return placed(role, lambda: kind(**value))
    raise ChartError(
        f"{role}: expected an hg.{kind.__name__} or a dict of its options; "
        f"received {type(value).__name__}"
    )


def built_spec(value: Any, kind: type[Any], role: str) -> Any:
    """`value` as a `kind` (see `_built`), as the spec takes it: what its
    spec refuses is placed at `role`, as what making it refuses is."""
    if value is None:
        raise ChartError(
            f"{role}: expected an hg.{kind.__name__} or a dict of its options; received None"
        )
    return placed(role, lambda: _built(value, kind, role)._spec())


def built_list(values: Any, kind: type[Any], role: str) -> list[Any] | None:
    """`values`, a list, as a list of `kind`s (see `_built`), each refused at
    its index (``axis layers[1]``); None for None."""
    if values is None:
        return None
    if not listlike(values):
        raise ChartError(f"{role}: expected a list of hg.{kind.__name__}; received {shown(values)}")
    built = []
    for i, value in enumerate(values):
        if value is None:
            raise ChartError(
                f"{role}[{i}]: expected an hg.{kind.__name__} or a dict of its options; "
                "received None"
            )
        built.append(_built(value, kind, f"{role}[{i}]"))
    return built


def _spec(value: Any) -> Any:
    """The spec of a builder, its options in camelCase with unset ones left out."""
    if hasattr(value, "_spec"):
        return value._spec()
    if hasattr(value, "__dataclass_fields__"):
        return builder_spec(value)
    if isinstance(value, Mapping):
        return {key: _spec(item) for key, item in value.items()}
    if isinstance(value, Sequence) and not isinstance(value, (str, bytes)):
        return [_spec(item) for item in value]
    return value


def set_only(options: Mapping[str, Any]) -> dict[str, Any]:
    """`options` without those left out (None)."""
    return {name: value for name, value in options.items() if value is not None}


def builder_spec(builder: Any) -> dict[str, Any]:
    """A builder's set options in camelCase, each as the spec takes it."""
    return set_only({_camel(f.name): _spec(getattr(builder, f.name)) for f in fields(builder)})


class Insets(TypedDict, total=False):
    """Pixels on each side, for paddings that differ by side; a chart's
    sides left out keep their automatic spacing."""

    top: float
    right: float
    bottom: float
    left: float


def insets(value: Any, role: Role) -> Any:
    """Padding as the spec takes it: pixels on every side, or a dict of sides."""
    if value is None:
        return None
    if isinstance(value, Mapping):
        unknown = [key for key in value if key not in ("top", "right", "bottom", "left")]
        if unknown:
            raise role.error(
                f"unknown side {shown(unknown[0])}; "
                f"name one of {listed(('top', 'right', 'bottom', 'left'))}"
            )
        for side, pixels in value.items():
            role.field(side).check(_number, pixels)
        return dict(value)
    role.check(_number, value)
    return value


@refuses
@dataclass
class TextBox:
    """A box drawn behind text: its fill, outline, and corner radius in pixels."""

    _: KW_ONLY
    fill: str
    stroke: str | None = None
    stroke_width: float | None = None
    radius: float | None = None

    def __post_init__(self) -> None:
        _color(self.fill, "TextBox fill")
        _checked(self, "TextBox", colors=("stroke",), widths=("stroke_width", "radius"))


@refuses
@dataclass
class Halo:
    """An outline drawn around text to keep it readable: its color, width in
    pixels (3 by default), and opacity."""

    _: KW_ONLY
    color: str
    width: float | None = None
    opacity: float | None = None

    def __post_init__(self) -> None:
        _color(self.color, "Halo color")
        _checked(self, "Halo", widths=("width",), fractions=("opacity",))


#: A halo option: ``"auto"`` (the surface where text contrasts with it),
#: ``False`` for none, or an ``hg.Halo`` (or a dict of its options).
HaloOption = Literal["auto", False] | Halo | Mapping[str, Any]


def halo_spec(value: Any, role: str) -> Any:
    """The spec of a halo option, or None when unset."""
    if value is None or value is False or value == "auto":
        return value
    if value is True or isinstance(value, str):
        raise ChartError(
            f'{role} halo: expected "auto", False, or an hg.Halo; received {shown(value)}'
        )
    return _spec(_built(value, Halo, f"{role} halo"))


@refuses
@dataclass
class TextStyle:
    """How text looks; unset options inherit from the theme.

    ``font_weight`` is 100 to 900 (400 normal, 600 semibold, 700 bold);
    ``line_height`` is a multiple of ``font_size``; ``align`` puts the text
    at the ``"start"``, ``"center"``, or ``"end"`` of the span it is placed
    in (the chart's width for its title, the plot's for a panel's title),
    or of text placed at a point (text marks, labels of rules, regions, and
    series, flat tick labels along x) that side of its block there; and
    ``vertical_align`` puts the block of its lines' ``"top"``, ``"middle"``,
    or ``"bottom"`` at its place (the same texts, and flat tick labels along
    y at their ticks; titles and legends fill rows of their own), and for a
    mark's label (text marks', rules', regions', and series'), ``"baseline"``
    its first line's alphabetic baseline, later lines ``line_height`` below
    (styles of themes, axes, titles, and legends refuse it);
    ``halo`` is ``"auto"``, ``False``, or an ``hg.Halo``; ``background`` an
    ``hg.TextBox`` (or ``False``) with ``padding`` around the text in pixels.
    """

    _: KW_ONLY
    font: str | None = None
    font_size: float | None = None
    font_weight: int | None = None
    font_style: Literal["normal", "italic"] | None = None
    color: str | None = None
    opacity: float | None = None
    line_height: float | None = None
    align: Align | None = None
    vertical_align: Literal["top", "middle", "bottom", "baseline"] | None = None
    halo: HaloOption | None = None
    background: TextBox | Literal[False] | Mapping[str, Any] | None = None
    padding: float | Insets | None = None

    def __post_init__(self) -> None:
        if self.font_size is not None:
            _number(self.font_size, "TextStyle font_size", positive=True)
        if self.font_weight is not None and (
            isinstance(self.font_weight, bool)
            or not isinstance(self.font_weight, int)
            or not 1 <= self.font_weight <= 1000
        ):
            raise ChartError(
                "TextStyle font_weight: expected a whole number from 1 to 1000, such as 400 or "
                f"600; received {shown(self.font_weight)}"
            )
        choice_option(self.font_style, ("normal", "italic"), "TextStyle font_style")
        if self.font is not None and (not isinstance(self.font, str) or not self.font):
            raise ChartError(
                f'TextStyle font: expected a CSS font family list such as "Inter, sans-serif"; '
                f"received {shown(self.font)}"
            )
        _checked(self, "TextStyle", colors=("color",), fractions=("opacity",))
        if self.line_height is not None:
            _number(self.line_height, "TextStyle line_height", positive=True)
        choice_option(self.align, ("start", "center", "end"), "TextStyle align")
        choice_option(
            self.vertical_align,
            ("top", "middle", "bottom", "baseline"),
            "TextStyle vertical_align",
        )
        if self.halo not in (None, "auto", False):
            self.halo = _built(self.halo, Halo, "TextStyle halo")
        if self.background is not None and self.background is not False:
            self.background = _built(self.background, TextBox, "TextStyle background")
        insets(self.padding, Role("TextStyle").field("padding"))


@refuses
@dataclass
class StrokeStyle:
    """How a line looks: its color, width in pixels, dash (a pixel pattern
    or ``"-"``, ``"--"``, ``":"``, ``"-."``), and opacity."""

    _: KW_ONLY
    stroke: str | None = None
    stroke_width: float | None = None
    dash: Sequence[float] | Literal["-", "--", ":", "-."] | None = None
    opacity: float | None = None

    def __post_init__(self) -> None:
        _checked(
            self,
            "StrokeStyle",
            colors=("stroke",),
            widths=("stroke_width",),
            fractions=("opacity",),
        )
        _dash_checked(self.dash, "StrokeStyle")


#: The calendar units a calendar heatmap's borders stand between.
BorderUnit = Literal["month", "quarter", "year"]


@refuses
@dataclass
class CalendarBorders:
    """The lines between a calendar heatmap's months, quarters, or years
    (``every``), and how they look: by default in the color the chart is
    drawn on, and 2 pixels wider than the ``gap`` between cells, or 1
    between cells smaller than 6 pixels::

        chart.heatmap(
            date="day",
            color="orders",
            borders=hg.CalendarBorders(every="month", stroke="#fff", stroke_width=3),
        )
    """

    _: KW_ONLY
    every: BorderUnit
    stroke: str | None = None
    stroke_width: float | None = None
    dash: Sequence[float] | Literal["-", "--", ":", "-."] | None = None
    opacity: float | None = None

    def __post_init__(self) -> None:
        _choice(self.every, ("month", "quarter", "year"), "CalendarBorders every")
        _checked(
            self,
            "CalendarBorders",
            colors=("stroke",),
            widths=("stroke_width",),
            fractions=("opacity",),
        )
        _dash_checked(self.dash, "CalendarBorders")


def calendar_borders_spec(value: Any, role: str) -> Any:
    """The spec of a calendar's ``borders=``: a unit, an ``hg.CalendarBorders``, or a dict of its
    arguments."""
    if isinstance(value, str):
        _choice(value, ("month", "quarter", "year"), role)
        return value
    return None if value is None else _spec(_built(value, CalendarBorders, role))


def _dash_checked(dash: Any, owner: str) -> None:
    """Refuses a ``dash`` that is neither a pixel pattern nor a named one,
    in the words of the builder it was given to."""
    if isinstance(dash, str):
        _choice(dash, ("-", "--", ":", "-."), f"{owner} dash")
    elif dash is not None:
        if not listlike(dash):
            raise ChartError(
                f'{owner} dash: expected a pixel pattern such as [4, 2], or "-", "--", '
                f'":", or "-."; received {shown(dash)}'
            )
        for i, step in enumerate(dash):
            _number(step, f"{owner} dash[{i}]")


@refuses
@dataclass
class PaintStyle:
    """How a filled shape looks: its ``fill``, its outline (``stroke``,
    ``stroke_width``, ``dash``), their opacities, and ``opacity``, which
    scales both. The theme's ``brush`` role takes one::

        hg.Theme(style=hg.Style(brush=hg.PaintStyle(fill="#4c78a8", fill_opacity=0.2)))
    """

    _: KW_ONLY
    fill: str | None = None
    fill_opacity: float | None = None
    stroke: str | None = None
    stroke_width: float | None = None
    dash: Sequence[float] | Literal["-", "--", ":", "-."] | None = None
    opacity: float | None = None
    stroke_opacity: float | None = None

    def __post_init__(self) -> None:
        _checked(
            self,
            "PaintStyle",
            colors=("fill", "stroke"),
            widths=("stroke_width",),
            fractions=("opacity", "fill_opacity", "stroke_opacity"),
        )
        _dash_checked(self.dash, "PaintStyle")


@refuses
@dataclass(frozen=True)
class Look:
    """Paint laid over a mark's own, and a point's ``radius`` in pixels.

    Marks' ``selected=`` and ``unselected=`` take one for what a selection
    holds of them (items or series selected, or the rows a row selection
    highlights) and what it does not (by default at a quarter of their
    opacity); ``partial=``, for an item of a table made from the selected
    one (a group's mean, say) some of whose rows the selection holds, where
    no selected part of it can be drawn (by default the unselected look,
    outlined in the item's color). Treemaps', sunbursts', and trees'
    ``leaf=`` and ``branch=`` take one, of ``fill``, ``fill_opacity``, and
    ``opacity``, for items without and with children::

        chart.sunburst(path=["ring1", "ring2"], leaf=hg.Look(fill_opacity=0.4))
    """

    _: KW_ONLY
    fill: str | None = None
    stroke: str | None = None
    stroke_width: float | None = None
    dash: Sequence[float] | Literal["-", "--", ":", "-."] | None = None
    opacity: float | None = None
    fill_opacity: float | None = None
    stroke_opacity: float | None = None
    radius: float | None = None

    def __post_init__(self) -> None:
        _checked(
            self,
            "Look",
            colors=("fill", "stroke"),
            widths=("stroke_width", "radius"),
            fractions=("opacity", "fill_opacity", "stroke_opacity"),
        )
        _dash_checked(self.dash, "Look")


def look_spec(value: Any, role: str) -> Any:
    """The spec of a mark's ``selected=``, ``unselected=``, or ``partial=``: an ``hg.Look``,
    or a dict of its arguments."""
    return None if value is None else _spec(_built(value, Look, role))


@refuses
@dataclass
class PlotStyle:
    """A plot's area: a background under its grid lines and a border around it."""

    _: KW_ONLY
    fill: str | None = None
    stroke: str | None = None
    stroke_width: float | None = None

    def __post_init__(self) -> None:
        _checked(self, "PlotStyle", colors=("fill", "stroke"), widths=("stroke_width",))


@refuses
@dataclass
class LineStyle:
    """Lines, area outlines, and contour lines that set no width of their own."""

    stroke_width: float | None = None

    def __post_init__(self) -> None:
        if self.stroke_width is not None:
            _number(self.stroke_width, "LineStyle stroke_width", positive=True)


@refuses
@dataclass
class BarStyle:
    """Bars: the radius of the corners at the value end of unstacked bars."""

    radius: float | None = None

    def __post_init__(self) -> None:
        _checked(self, "BarStyle", widths=("radius",))


@refuses
@dataclass
class TooltipStyle:
    """The tooltip's box; its text is the theme's text color."""

    _: KW_ONLY
    fill: str | None = None
    stroke: str | None = None

    def __post_init__(self) -> None:
        _checked(self, "TooltipStyle", colors=("fill", "stroke"))


#: Each role's builder, and the roles of text.
_ROLES: dict[str, type[Any]] = {
    "text": TextStyle,
    "title": TextStyle,
    "panel_title": TextStyle,
    "axis_title": TextStyle,
    "tick_label": TextStyle,
    "legend_label": TextStyle,
    "legend_title": TextStyle,
    "plot": PlotStyle,
    "grid": StrokeStyle,
    "axis_line": StrokeStyle,
    "tick": StrokeStyle,
    "crosshair": StrokeStyle,
    "inspection_outline": StrokeStyle,
    "brush": PaintStyle,
    "line": LineStyle,
    "bar": BarStyle,
    "tooltip": TooltipStyle,
}

#: The roles an axis, a legend, and a panel style.
AXIS_ROLES = ("axis_line", "tick", "tick_label", "axis_title", "grid")
LEGEND_ROLES = ("legend_label", "legend_title", "tick_label")
PANEL_ROLES = ("plot", "panel_title", *AXIS_ROLES)


@refuses
@dataclass
class Style:
    """Styles by visual role. A theme's style gives every role its look; an
    axis', a legend's, or a panel's gives the roles it draws, over the theme's.

    Text roles (``text``, the base of every text, ``title``, ``panel_title``,
    ``axis_title``, ``tick_label``, ``legend_label``, ``legend_title``) take
    an ``hg.TextStyle``; ``plot`` an ``hg.PlotStyle``; ``grid``,
    ``axis_line``, ``tick``, ``crosshair`` (the line the pointer's, the
    keyboard's, and other charts' cursors draw across a plot), and
    ``inspection_outline`` (the outline of the slice, sector, node, or stage
    the pointer or the pinned tooltip is on: the text color at 2 pixels by
    default, ``stroke="none"`` for none; the keyboard's cursor always keeps
    that default) an ``hg.StrokeStyle``; ``brush`` (brushes and lassos, of
    charts, maps, and networks: the muted color at ``fill_opacity`` 0.18 by
    default, a lasso outlined in its fill's color at ``stroke_opacity`` 0.6)
    an ``hg.PaintStyle``; ``line`` an ``hg.LineStyle``, ``bar`` an
    ``hg.BarStyle``, and ``tooltip`` an ``hg.TooltipStyle``::

        hg.Style(tick_label=hg.TextStyle(color="#555"), grid=hg.StrokeStyle(dash="--"))
    """

    _: KW_ONLY
    text: TextStyle | Mapping[str, Any] | None = None
    title: TextStyle | Mapping[str, Any] | None = None
    panel_title: TextStyle | Mapping[str, Any] | None = None
    axis_title: TextStyle | Mapping[str, Any] | None = None
    tick_label: TextStyle | Mapping[str, Any] | None = None
    legend_label: TextStyle | Mapping[str, Any] | None = None
    legend_title: TextStyle | Mapping[str, Any] | None = None
    plot: PlotStyle | Mapping[str, Any] | None = None
    grid: StrokeStyle | Mapping[str, Any] | None = None
    axis_line: StrokeStyle | Mapping[str, Any] | None = None
    tick: StrokeStyle | Mapping[str, Any] | None = None
    crosshair: StrokeStyle | Mapping[str, Any] | None = None
    inspection_outline: StrokeStyle | Mapping[str, Any] | None = None
    brush: PaintStyle | Mapping[str, Any] | None = None
    line: LineStyle | Mapping[str, Any] | None = None
    bar: BarStyle | Mapping[str, Any] | None = None
    tooltip: TooltipStyle | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        for role, kind in _ROLES.items():
            setattr(self, role, _built(getattr(self, role), kind, f"Style {role}"))

    def roles(self) -> list[str]:
        """The roles this style sets."""
        return [role for role in _ROLES if getattr(self, role) is not None]


def style_spec(value: Any, role: str, allowed: Sequence[str] | None = None) -> Any:
    """The spec of a style given as an ``hg.Style`` or a dict, of the
    `allowed` roles only (all of them without), for `role` in messages."""
    if value is None:
        return None
    style = _built(value, Style, role)
    if allowed is not None:
        extra = [name for name in style.roles() if name not in allowed]
        if extra:
            raise ChartError(
                f"{role}: styles {listed(allowed)}; drop {shown(extra[0])}, "
                "which belongs in the theme's style"
            )
    return _spec(style)


@refuses
@dataclass
class Tokens:
    """A theme's tokens: the colors its styles are made from. Changing one
    changes every role using it (``muted`` the tick labels, ``axis`` the
    axis lines and ticks) unless the role sets its own color."""

    _: KW_ONLY
    background: str | None = None
    text: str | None = None
    muted: str | None = None
    grid: str | None = None
    axis: str | None = None
    palette: Sequence[str] | None = None
    sequential: Sequence[str] | None = None
    diverging: Sequence[str] | None = None
    rise: str | None = None
    fall: str | None = None

    def __post_init__(self) -> None:
        for f in fields(self):
            value = getattr(self, f.name)
            if value is None:
                continue
            if f.name in ("palette", "sequential", "diverging"):
                if not listlike(value) or not all(isinstance(color, str) for color in value):
                    raise ChartError(
                        f'Tokens {f.name}: expected a list of colors, such as ["#5b8def", '
                        f'"#dc6f3a"]; received {shown(value)}'
                    )
                if f.name == "palette" and len(value) == 0:
                    raise ChartError("Tokens palette: expected at least one color; received []")
                if f.name != "palette" and len(value) < 2:
                    raise ChartError(
                        f"Tokens {f.name}: expected at least two colors; received {shown(value)}"
                    )
            elif not isinstance(value, str):
                raise ChartError(f"Tokens {f.name}: expected a color; received {shown(value)}")

    def _spec(self) -> dict[str, Any]:
        return {
            f.name: list(value) if listlike(value) else value
            for f in fields(self)
            if (value := getattr(self, f.name)) is not None
        }


@refuses
@dataclass
class Theme:
    """Changes to a built-in theme (``extends``, ``"light"`` by default): its
    ``tokens`` (an ``hg.Tokens`` or a dict) and role styles (``style``, an
    ``hg.Style`` or a dict)::

        hg.Theme(
            extends="dark",
            tokens=hg.Tokens(palette=["#5b8def", "#dc6f3a"]),
            style=hg.Style(title=hg.TextStyle(font_size=18, align="center")),
        )

    Colors and fonts may be CSS variables with a fallback for static output,
    ``"var(--ink, #1c2333)"``."""

    _: KW_ONLY
    extends: ThemeName | None = None
    tokens: Tokens | Mapping[str, Any] | None = None
    style: Style | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        choice_option(self.extends, THEME_NAMES, "Theme extends")
        self.tokens = _built(self.tokens, Tokens, "Theme tokens")
        self.style = _built(self.style, Style, "Theme style")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "extends": self.extends,
            "tokens": _spec(self.tokens) or None,
            "style": _spec(self.style) or None,
        }
        return set_only(spec)


def theme_spec(theme: Any) -> Any:
    """A chart's theme as the spec takes it: a name, or an ``hg.Theme`` (or a
    dict of its options) as an object."""
    if theme is None or isinstance(theme, str):
        return theme
    return built_spec(theme, Theme, "Chart theme")


@refuses
@dataclass
class Place:
    """Where a legend or colorbar goes: outside on a ``side`` (``"top"``, ``"right"``,
    ``"bottom"``, ``"left"``), at the ``align`` (``"start"``, ``"center"``,
    ``"end"``) of it, ``offset`` pixels farther out than usual; or
    ``inside`` a plot, at a corner or the middle of an edge (``"top-right"``,
    ``"bottom"``, ...), ``inset`` pixels in. ``scope="chart"`` places it
    beside or over the whole figure; ``scope="panel"`` beside or inside the
    plot of ``panel`` (the first one by default). The default scope is
    ``"chart"`` on a side and ``"panel"`` inside. ``align`` and ``offset``
    apply only on a side; ``inset`` only inside."""

    _: KW_ONLY
    side: Side | None = None
    align: Align | None = None
    offset: float | None = None
    inside: Inside | None = None
    inset: float | None = None
    scope: Literal["chart", "panel"] | None = None
    panel: str | None = None

    def __post_init__(self) -> None:
        if (self.side is None) == (self.inside is None):
            raise ChartError("Place: give a side or inside, one of them")
        if self.side is not None:
            _choice(self.side, ("top", "right", "bottom", "left"), "Place side")
            if self.inset is not None:
                raise ChartError("Place inset: places inside a plot only; give offset instead")
        if self.inside is not None:
            _choice(self.inside, _INSIDE, "Place inside")
            for name in ("align", "offset"):
                if getattr(self, name) is not None:
                    raise ChartError(f"Place {name}: places on a side only; drop it")
        choice_option(self.align, ("start", "center", "end"), "Place align")
        choice_option(self.scope, ("chart", "panel"), "Place scope")
        if self.panel is not None and not isinstance(self.panel, str):
            raise ChartError(
                f"Place panel: expected a string; give a panel name instead of {shown(self.panel)}"
            )
        for name in ("offset", "inset"):
            if getattr(self, name) is not None:
                _number(getattr(self, name), f"Place {name}")


@refuses
@dataclass
class Title:
    """A chart's or a panel's title: its ``text``, how it looks (``style``, an
    ``hg.TextStyle``, whose ``align`` puts it at the start, center, or end),
    and for a chart's, where it goes: ``place=hg.Place(side="bottom")`` under
    the chart (above by default), and the most lines it wraps to the chart's
    width in: ``max_lines``, by default 2 or as many as its ``"\n"`` breaks
    make, the last ending with an ellipsis when text is left; 1 keeps it on
    one line."""

    text: str
    _: KW_ONLY
    place: Place | Mapping[str, Any] | None = None
    style: TextStyle | Mapping[str, Any] | None = None
    max_lines: int | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.text, str):
            raise ChartError(f"Title text: expected a string; received {shown(self.text)}")
        lines = self.max_lines
        whole = isinstance(lines, int) and not isinstance(lines, bool) and lines >= 1
        if lines is not None and not whole:
            raise ChartError(
                f"Title max_lines: expected a whole number of at least 1; received {shown(lines)}"
            )
        place: Place | None = _built(self.place, Place, "Title place")
        self.place = place
        self.style = _built(self.style, TextStyle, "Title style")
        if place is not None and place.side not in ("top", "bottom"):
            raise ChartError(
                'Title place: expected side "top" or "bottom"; '
                f"received {shown(place.side or place.inside)}"
            )
        if place is not None:
            extra = [
                name
                for name in ("align", "offset", "scope", "panel")
                if getattr(place, name, None) is not None
            ]
            if extra:
                raise ChartError(
                    f"Title place: a title takes only side (style.align aligns it); drop {extra[0]}"
                )


def title_spec(title: Any, role: str, *, placed: bool) -> Any:
    """A title as the spec takes it: its text alone, or an object; `placed`
    when it may say where it goes (a chart's, not a panel's)."""
    if title is None or isinstance(title, str):
        return title
    built: Title = _built(title, Title, role)
    place = built.place
    if not placed and place is not None:
        raise ChartError(f"{role} place: a panel's title goes above it; drop place")
    if not placed and built.max_lines is not None:
        raise ChartError(
            f"{role} max_lines: a panel's title is shortened to its plot's width, "
            "not wrapped; drop max_lines"
        )
    spec: dict[str, Any] = {"text": built.text}
    if built.max_lines is not None:
        spec["maxLines"] = built.max_lines
    if isinstance(place, Place):
        spec["place"] = {"side": place.side}
    if built.style is not None:
        spec["style"] = _spec(built.style)
    return spec
