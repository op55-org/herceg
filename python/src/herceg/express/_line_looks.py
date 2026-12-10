"""lineplot's ``size`` and ``style``: lines' widths and dashes by a column,
mapped as Seaborn maps them, drawn as a line per combination of the series',
sizes', and styles' levels, with a legend of each."""

from __future__ import annotations

import dataclasses
import itertools
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from .._data import Column, listlike
from .._encoding import Channel, Encodings
from .._errors import ChartError, is_number, shown
from .._guides import LegendEntry, Swatch, legend
from ._common import Levels, Source, _order_label, category_column, levels, neutral, values

#: Herceg's dash styles as Matplotlib's, in multiples of the line's width (style/dash.ts).
_NAMED_DASHES: dict[str, tuple[float, ...]] = {
    "-": (),
    "--": (3.7, 1.6),
    ":": (1.0, 1.65),
    "-.": (6.4, 1.6, 1.0, 1.6),
}


def base_width(theme: Any) -> float:
    """The theme's line width in pixels: its line style's ``stroke_width``,
    or its built-in theme's (theme.ts's ``lineWidth``)."""

    def field(value: Any, name: str) -> Any:
        return value.get(name) if isinstance(value, Mapping) else getattr(value, name, None)

    own = field(field(field(theme, "style"), "line"), "stroke_width")
    if is_number(own) and not isinstance(own, bool) and own >= 0:
        return float(own)
    name = field(theme, "extends") if not isinstance(theme, str) else theme
    return 2.5 if name in ("high-contrast", "high-contrast-dark") else 2.0


def unique_dashes(n: int) -> list[tuple[float, ...]]:
    """Seaborn's ``unique_dashes``: a solid line, then dashes easy to tell
    apart, then combinations of long and short ones, in line widths."""
    dashes: list[tuple[float, ...]] = [(), (4, 1.5), (1, 1), (3, 1.25, 1.5, 1.25), (5, 1, 1, 1)]
    p = 3
    while len(dashes) < n:
        a = itertools.combinations_with_replacement([3, 1.25], p)
        b = itertools.combinations_with_replacement([4, 1], p)
        for segments in itertools.chain(*zip(list(a)[1:-1][::-1], list(b)[1:-1], strict=True)):
            gap = min(segments)
            dashes.append(tuple(itertools.chain(*((segment, gap) for segment in segments))))
        p += 1
    return dashes[:n]


@dataclass(frozen=True)
class Semantic:
    """A column mapped onto lines' looks: its levels, each level's output
    (a width in pixels, or a dash in line widths), and how its legend
    names them."""

    column: str
    #: The levels rows group by: those they hold, or those of the order given.
    levels: Levels
    #: The levels mapped, in order: a categorical's every category, used or
    #: not, as Seaborn maps them, so a level keeps its look in any subset.
    labels: tuple[str, ...]
    outputs: tuple[Any, ...]
    #: For a size column mapped as numbers: the values its legend shows, and their widths.
    shown: tuple[tuple[str, float], ...] | None = None

    def output(self, label: str) -> Any:
        return self.outputs[self.labels.index(label)]


def size_semantic(
    source: Source,
    column: str,
    sizes: Any,
    order: Sequence[Any] | None,
    norm: Any,
    width: float,
    function: str = "lineplot",
) -> Semantic:
    """Seaborn's ``SizeMapping`` of `column` onto widths in pixels: numbers
    linearly from ``norm`` (or their extent) onto ``sizes`` (a range,
    by default half to twice the theme's line width), categories evenly
    from the largest; ``sizes`` as a list or dict gives each level's."""
    data = source.column(column, f"{function} size")
    if norm is not None and not (
        isinstance(norm, (tuple, list))
        and len(norm) == 2
        and all(is_number(v) and not isinstance(v, bool) and math.isfinite(v) for v in norm)
    ):
        raise ChartError(
            f"{function} size_norm: expected the values (low, high) mapped onto the ends of "
            f"sizes; received {shown(norm)}"
        )
    numeric = norm is not None or (not isinstance(sizes, (dict, list)) and data.kind == "number")
    if numeric and data.kind != "number":
        raise ChartError(
            f"{function} size_norm: maps numbers onto widths, and column {column!r} holds "
            f"{'times' if data.kind == 'time' else 'categories'}; drop size_norm"
        )
    if numeric and order is not None:
        raise ChartError(
            f"{function} size_order: numbers take widths by value, in ascending order; "
            "drop size_order, or give sizes as a list or dict"
        )
    default = (0.5 * width, 2 * width)
    if sizes is not None and not isinstance(sizes, (tuple, list, dict)):
        raise ChartError(
            f"{function} sizes: expected (smallest, largest) widths in pixels, a list of "
            f"widths, one per level, or a dict of widths by level; received {shown(sizes)}"
        )
    if isinstance(sizes, tuple) and len(sizes) != 2:
        raise ChartError(
            f"{function} sizes: a tuple gives the (smallest, largest) widths; received "
            f"{len(sizes)} values"
        )
    given = sizes.values() if isinstance(sizes, dict) else sizes if sizes is not None else ()
    for value in given:
        if not (is_number(value) and not isinstance(value, bool) and 0 <= value < math.inf):
            raise ChartError(f"{function} sizes: widths are pixels from 0; received {shown(value)}")
    if numeric:
        found = levels(data)
        v = values(data)
        distinct = np.unique(v[np.isfinite(v)])
        if isinstance(sizes, list):
            raise ChartError(
                f"{function} sizes: a list gives each category's width, and size_norm maps "
                "numbers; give sizes as (smallest, largest), or drop size_norm"
            )
        lookup: dict[float, float] = {}
        if isinstance(sizes, dict):
            lookup = {_number(key, function): float(value) for key, value in sizes.items()}
            low, high = min(lookup.values()), max(lookup.values())
            known = np.array(sorted(lookup))
        else:
            low, high = (float(sizes[0]), float(sizes[1])) if sizes is not None else default
            known = distinct
        vmin, vmax = (
            (float(norm[0]), float(norm[1]))
            if norm is not None
            else (float(known.min()), float(known.max()))
            if len(known)
            else (0.0, 1.0)
        )

        def scaled(value: float) -> float:
            if value in lookup:
                return lookup[value]
            t = 0.0 if vmax == vmin else min(max((value - vmin) / (vmax - vmin), 0.0), 1.0)
            return low + t * (high - low)

        outputs = tuple(scaled(float(value)) for value in distinct)
        shown_values = _ticks(distinct) if len(distinct) > 6 else distinct
        legend_widths = tuple(
            (found.labels[int(np.searchsorted(distinct, value))], scaled(float(value)))
            if value in distinct
            else (_label(float(value)), scaled(float(value)))
            for value in shown_values
        )
        return Semantic(column, found, found.labels, outputs, legend_widths)
    found = levels(data, order, whole=True, role=f"{function} size_order")
    mapped = found.dictionary if found.dictionary is not None else found.labels
    n = len(mapped)
    if isinstance(sizes, dict):
        by_label = {
            _order_label(key, data.kind, f"{function} sizes"): v for key, v in sizes.items()
        }
        missing = [label for label in mapped if label not in by_label]
        if missing:
            raise ChartError(
                f"{function} sizes: gives no width for {', '.join(map(repr, missing))}; "
                "give one for every level"
            )
        widths = [float(by_label[label]) for label in mapped]
    elif isinstance(sizes, list):
        if len(sizes) != n:
            raise ChartError(
                f"{function} sizes: expected {n} widths, one per level of {column!r}; "
                f"received {len(sizes)}"
            )
        widths = [float(value) for value in sizes]
    else:
        low, high = (float(sizes[0]), float(sizes[1])) if sizes is not None else default
        # Evenly spaced, the first level widest, as Seaborn's.
        widths = list(np.linspace(low, high, n)[::-1]) if n else []
    return Semantic(column, found, tuple(mapped), tuple(widths))


def style_semantic(
    source: Source,
    column: str,
    dashes: Any,
    order: Sequence[Any] | None,
    function: str = "lineplot",
) -> Semantic:
    """Seaborn's ``StyleMapping`` of `column` onto dashes, in line widths:
    its own (``dashes=True``), none (``False``: the lines are solid, apart),
    or a list or dict of them; a dash is ``""`` (solid), a sequence of
    lengths on and off, or one of Herceg's styles ("--", ":", "-.")."""
    data = source.column(column, f"{function} style")
    found = levels(data, order, whole=True, role=f"{function} style_order")
    mapped = found.dictionary if found.dictionary is not None else found.labels
    n = len(mapped)
    if dashes is True:
        return Semantic(column, found, tuple(mapped), tuple(unique_dashes(n)))
    if dashes is False or dashes is None:
        return Semantic(column, found, tuple(mapped), tuple(() for _ in range(n)))
    if isinstance(dashes, Mapping):
        by_label = {
            _order_label(key, data.kind, f"{function} dashes"): value
            for key, value in dashes.items()
        }
        missing = [label for label in mapped if label not in by_label]
        if missing:
            raise ChartError(
                f"{function} dashes: gives no dash for {', '.join(map(repr, missing))}; "
                "give one for every level"
            )
        given = [(label, by_label[label]) for label in mapped]
    elif listlike(dashes):
        if len(dashes) != n:
            raise ChartError(
                f"{function} dashes: expected {n} dashes, one per level of {column!r}; "
                f"received {len(dashes)}"
            )
        given = list(zip(mapped, dashes, strict=True))
    else:
        raise ChartError(
            f"{function} dashes: expected True, False, a list of dashes, one per level, or a "
            f"dict of them by level; received {shown(dashes)}"
        )
    return Semantic(
        column,
        found,
        tuple(mapped),
        tuple(_dash(value, f"{function} dashes", label) for label, value in given),
    )


def _dash(value: Any, role: str, label: str) -> tuple[float, ...]:
    if isinstance(value, str):
        if value == "":
            return ()
        if value in _NAMED_DASHES:
            return _NAMED_DASHES[value]
    elif listlike(value) and all(
        is_number(v) and not isinstance(v, bool) and 0 <= v < math.inf for v in value
    ):
        return tuple(float(v) for v in value)
    raise ChartError(
        f'{role}[{label!r}]: expected a dash: "" for solid, lengths on and off in line '
        f'widths such as (4, 1.5), or "--", ":", "-."; received {shown(value)}'
    )


def _number(value: Any, function: str) -> float:
    if not (is_number(value) and not isinstance(value, bool)):
        raise ChartError(
            f"{function} sizes: with size_norm, a dict maps numbers to widths; "
            f"received the key {shown(value)}"
        )
    return float(value)


def _label(value: float) -> str:
    return str(int(value)) if value.is_integer() else np.format_float_positional(value, trim="-")


def _ticks(values: np.ndarray) -> np.ndarray:
    """About four round values across `values`' extent, for a legend."""
    low, high = float(values.min()), float(values.max())
    span = high - low
    raw = span / 3
    power = 10 ** math.floor(math.log10(raw))
    step = next(m * power for m in (1, 2, 2.5, 5, 10) if m * power >= raw)
    first = math.ceil(low / step) * step
    return np.array([v for v in np.arange(first, high + step / 2, step) if v <= high + 1e-9])


class LineLooks:
    """How lineplot draws its size and style: a series per combination of
    the series', sizes', and styles' levels, each with its width and its
    dash in pixels (the dash's line widths times the line's width)."""

    def __init__(
        self,
        series: str | None,
        size: Semantic | None,
        style: Semantic | None,
        theme: Any,
        width: float,
    ) -> None:
        self.series = series
        self.size = size
        self.style = style
        #: The lines' width without size: the caller's, or the theme's.
        self.width = width
        self.stroke = neutral(theme)

    @property
    def levels(self) -> list[Levels]:
        """The size's and style's levels: rows outside them are left out."""
        return [semantic.levels for semantic in (self.size, self.style) if semantic is not None]

    @property
    def grouping(self) -> dict[str, Levels]:
        """The size's and style's levels, by column, that the series' do not already give."""
        out: dict[str, Levels] = {}
        for semantic in (self.size, self.style):
            if semantic is not None and semantic.column not in (self.series, *out):
                out[semantic.column] = semantic.levels
        return out

    def lines(self, table: Mapping[str, Column]) -> tuple[Column, dict[str, Any]]:
        """Each row's line, a category column of the combinations of its
        levels (labels joined: "female, 2, Yes"), and the lines' looks by
        combination, as ``style=`` takes them."""
        columns = list(
            dict.fromkeys(
                column
                for column in (
                    self.series,
                    *(s.column for s in (self.size, self.style) if s is not None),
                )
                if column is not None
            )
        )
        n = len(next(iter(table.values())).values) if table else 0
        codes = (
            np.stack([table[column].values.astype(np.int64) for column in columns], axis=1)
            if n
            else np.zeros((0, len(columns)), dtype=np.int64)
        )
        combos, inverse = np.unique(codes, axis=0, return_inverse=True)
        labels: list[str] = []
        looks: dict[str, Any] = {}
        for combo in combos:
            level_of = {
                column: table[column].dictionary[int(code)]
                for column, code in zip(columns, combo, strict=True)
            }
            text = ", ".join(level_of.values())
            # Distinct combinations keep distinct names, whatever their labels join to.
            while text in looks:
                text += " "
            labels.append(text)
            looks[text] = self._look(level_of)
        return category_column(inverse.reshape(-1), labels), {"by": {"map": looks}}

    def _look(self, level_of: Mapping[str, str]) -> dict[str, Any]:
        """A line's width (with size) and dash (with style), in pixels."""
        look: dict[str, Any] = {}
        width = self.width
        if self.size is not None:
            width = self.size.output(level_of[self.size.column])
            look["stroke_width"] = width
        if self.style is not None:
            dash = self.style.output(level_of[self.style.column])
            look["dash"] = [length * width for length in dash]
        return look

    def color(self, given: Encodings | None) -> Channel | Any:
        """The lines' color: the caller's channel, else the series' column. A
        channel of the series' names reads the series' column instead, through
        its scale, since the lines' series are combinations of levels."""
        channel = None if given is None else given.color
        if channel is None:
            return Channel(field=self.series) if self.series is not None else None
        named = (
            channel.series
            if isinstance(channel, Channel)
            else (channel.get("series") if isinstance(channel, Mapping) else None)
        )
        if not named:
            return channel
        if self.series is None:
            raise ChartError(
                "lineplot encode.color: the lines' series are the combinations of size and "
                "style levels, which colors by the series' names would tell apart; color by a "
                "column, or give series",
                path="encode",
            )
        scale = (
            channel.scale
            if isinstance(channel, Channel)
            else channel.get("scale")
            if isinstance(channel, Mapping)
            else None
        )
        return Channel(field=self.series, scale=scale)

    def legends(self, series_title: str | None, given: Any, owned: bool) -> list[Any]:
        """Legends of the series' colors (when there are series and the
        caller's guides list no legend of their own), the sizes' widths, and
        the styles' dashes, top to bottom (legends are listed nearest the
        plot first), placed and styled as the chart's ``legend`` option says;
        the series' legend takes its other options too."""
        options = _legend_options(given)
        shared = {name: options[name] for name in ("place", "style", "room") if name in options}
        out = []
        if self.style is not None:
            entries = [
                LegendEntry(
                    key=f"{self.style.column} {label}",
                    label=label,
                    swatch=Swatch(
                        type="line",
                        stroke=self.stroke,
                        stroke_width=self.width,
                        dash=[length * self.width for length in dash],
                    ),
                )
                for label, dash in zip(self.style.labels, self.style.outputs, strict=True)
            ]
            out.append(legend(title=self.style.column, include=[], entries=entries, **shared))
        if self.size is not None:
            shown = self.size.shown or tuple(zip(self.size.labels, self.size.outputs, strict=True))
            entries = [
                LegendEntry(
                    key=f"{self.size.column} {label}",
                    label=label,
                    swatch=Swatch(type="line", stroke=self.stroke, stroke_width=width),
                )
                for label, width in shown
            ]
            out.append(legend(title=self.size.column, include=[], entries=entries, **shared))
        if series_title is not None and not owned:
            out.append(legend(**{"title": series_title, **options}))
        return out


def _legend_options(given: Any) -> dict[str, Any]:
    """The chart's ``legend`` option (an ``hg.LegendOptions`` or a dict of
    one) as a legend guide's keywords; none for True or None."""
    if isinstance(given, Mapping):
        return {name: value for name, value in given.items() if value is not None}
    if dataclasses.is_dataclass(given) and not isinstance(given, type):
        return {
            f.name: getattr(given, f.name)
            for f in dataclasses.fields(given)
            if getattr(given, f.name) is not None
        }
    return {}


def reads_column(channel: Any) -> bool:
    """Whether a color channel reads a column (a field's values name what
    the lines stand for), rather than giving colors of its own."""
    field = (
        channel.field
        if isinstance(channel, Channel)
        else (channel.get("field") if isinstance(channel, Mapping) else None)
    )
    return field is not None
