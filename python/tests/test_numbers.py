"""Options of numbers take every real number (a ``Fraction``, NumPy's), and
the spec holds Python's own, which are all JSON has."""

from __future__ import annotations

import collections
import enum
import html
import json
import numbers
import re
from collections.abc import Callable
from fractions import Fraction
from typing import Any

import numpy as np
import pytest
from malformed import Converting

import herceg as hg
import herceg.express as hx
import herceg.web as web
from herceg._errors import native
from herceg._live import LiveChart

DATA = {
    "t": [0.0, 1.0, 2.0, 3.0],
    "v": [1.0, 2.0, 3.0, 4.0],
    "w": [2.0, 3.0, 4.0, 5.0],
    "s": ["a", "b", "a", "b"],
    "u": ["b", "c", "c", "a"],
}


def _chart(**options: Any) -> hg.Chart:
    return hg.Chart(DATA, **options).line(x="t", y="v")


def _line(**options: Any) -> hg.Chart:
    return hg.Chart(DATA).line(x="t", y="v", **options)


def _bar(**options: Any) -> hg.Chart:
    return hg.Chart(DATA).bar(x="s", y="v", **options)


def _point(**options: Any) -> hg.Chart:
    return hg.Chart(DATA).point(x="t", y="v", **options)


def _boxen(**options: Any) -> hg.Chart:
    return hg.Chart(DATA).boxen(x="s", y="v", **options)


def _treemap(**options: Any) -> hg.Chart:
    return hg.Chart(DATA).treemap(path=["s", "u"], value="v", **options)


def _styled(**roles: Any) -> hg.Chart:
    return _chart(theme=hg.Theme(style=hg.Style(**roles)))


def _titled(**options: Any) -> hg.Chart:
    return _styled(title=hg.TextStyle(**options))


def _labels(**options: Any) -> hg.Chart:
    return _chart(guides=[hg.axis("x", labels=hg.TickLabels(**options))])


def _colorbar(**options: Any) -> hg.Chart:
    return _chart(guides=[hg.colorbar(**options)])


def _ticks(**options: Any) -> hg.Chart:
    return _chart(x=hg.AxisOptions(ticks=hg.Ticks(**options)))


def _tracks(column: Any) -> hg.Chart:
    chart = hg.Chart(DATA, panels=["a"], layout=hg.GridLayout(columns=[column]))
    return chart.line(x="t", y="v", panel="*")


def _scaled(**options: Any) -> hg.Chart:
    scale = hg.OrdinalScale(**options)
    return hg.Chart(DATA, scales={"sizes": scale}).point(
        x="t", y="v", size=hg.Channel(field="s", scale="sizes")
    )


#: Charts given a number at an option, by where their specs hold it.
OPTIONS: dict[str, Callable[[Any], hg.Chart]] = {
    # The chart's, its axes', and its guides'
    "padding": lambda n: _chart(padding=n),
    "padding.top": lambda n: _chart(padding={"top": n}),
    "animation.duration": lambda n: _chart(animation=hg.Animation(duration=n)),
    "x.room": lambda n: _chart(x=hg.AxisOptions(room=n)),
    "x.domain.0": lambda n: _chart(x=hg.AxisOptions(domain=(n, 4))),
    "x.ticks.finest": lambda n: _ticks(finest=n),
    "x.ticks.every": lambda n: _ticks(every=n),
    "x.ticks.values.0": lambda n: _ticks(values=[n, 2]),
    "legend.room": lambda n: _chart(legend=hg.LegendOptions(room=n)),
    "guides.0.labels.gap": lambda n: _labels(gap=n),
    "guides.0.labels.priority": lambda n: _labels(priority=n),
    "guides.0.labels.rotation": lambda n: _labels(rotation=n),
    "guides.0.tick.length": lambda n: _chart(guides=[hg.axis("x", tick=hg.Tick(length=n))]),
    "guides.0.length": lambda n: _colorbar(length=n),
    "guides.0.thickness": lambda n: _colorbar(thickness=n),
    "layout.columns.0": lambda n: _tracks(hg.Weight(n)),
    "layout.columns.0.min": lambda n: _tracks(hg.Weight(1, min=n)),
    "scales.sizes.map.a": lambda n: _scaled(map={"a": n}),
    "scales.sizes.unknown": lambda n: _scaled(unknown=n),
    # Fields and formats
    "fields.v.min": lambda n: _chart(fields={"v": hg.FieldDisplay(min=n)}),
    "fields.v.max": lambda n: _chart(fields={"v": hg.FieldDisplay(max=n)}),
    "fields.v.mappings.0.value": lambda n: _chart(
        fields={"v": hg.FieldDisplay(mappings=[hg.Mapping(value=n, text="x")])}
    ),
    "x.format.minimumFractionDigits": lambda n: _chart(
        x=hg.AxisOptions(format={"minimumFractionDigits": n})
    ),
    # The theme's and other text's styles
    "theme.style.title.fontSize": lambda n: _titled(font_size=n),
    "theme.style.title.lineHeight": lambda n: _titled(line_height=n),
    "theme.style.title.opacity": lambda n: _titled(opacity=n),
    "theme.style.title.padding": lambda n: _titled(padding=n),
    "theme.style.title.halo.width": lambda n: _titled(halo=hg.Halo(color="red", width=n)),
    "theme.style.title.halo.opacity": lambda n: _titled(halo=hg.Halo(color="red", opacity=n)),
    "theme.style.title.background.radius": lambda n: _titled(
        background=hg.TextBox(fill="red", radius=n)
    ),
    "theme.style.grid.strokeWidth": lambda n: _styled(grid=hg.StrokeStyle(stroke_width=n)),
    "theme.style.grid.dash.0": lambda n: _styled(grid=hg.StrokeStyle(dash=[n, 1])),
    "theme.style.grid.opacity": lambda n: _styled(grid=hg.StrokeStyle(opacity=n)),
    "theme.style.bar.radius": lambda n: _styled(bar=hg.BarStyle(radius=n)),
    "theme.style.brush.fillOpacity": lambda n: _styled(brush=hg.PaintStyle(fill_opacity=n)),
    # Marks'
    "marks.0.zIndex": lambda n: _line(z_index=n),
    "marks.0.strokeWidth": lambda n: _line(stroke_width=n),
    "marks.0.opacity": lambda n: _line(opacity=n),
    "marks.0.strokeOpacity": lambda n: _line(stroke_opacity=n),
    "marks.0.continuity.maxGap.milliseconds": lambda n: _line(
        continuity=hg.Continuity(max_gap=hg.Duration(milliseconds=n))
    ),
    "marks.0.selected.radius": lambda n: _line(selected=hg.Look(radius=n)),
    "marks.0.selected.strokeOpacity": lambda n: _line(selected=hg.Look(stroke_opacity=n)),
    "marks.0.style.marker.radius": lambda n: _line(
        style=hg.MarkStyle(marker=hg.MarkerStyle(radius=n))
    ),
    "marks.0.labels.priority": lambda n: _bar(labels=hg.BarLabels(priority=n)),
    "marks.0.labels.minLength": lambda n: _bar(labels=hg.BarLabels(min_length=n)),
    "marks.0.labels.format.minimumFractionDigits": lambda n: _bar(
        labels=hg.BarLabels(format={"minimumFractionDigits": n})
    ),
    "marks.0.radius": lambda n: _point(radius=n),
    "marks.0.fillOpacity": lambda n: _point(fill_opacity=n),
    "marks.0.jitter.width": lambda n: hg.Chart(DATA).point(x="s", y="v", jitter=hg.Jitter(width=n)),
    "marks.0.cap": lambda n: hg.Chart(DATA).errorbar(x="t", y1="v", y2="w", cap=n),
    "marks.0.y": lambda n: hg.Chart(DATA).rule(y=n),
    "marks.0.y.px": lambda n: hg.Chart(DATA).rule(y=hg.Pixels(n)),
    "marks.0.y.fraction": lambda n: hg.Chart(DATA).rule(y=hg.Fraction(n)),
    "marks.0.y.offset": lambda n: hg.Chart(DATA).rule(y=hg.Fraction(0, offset=n)),
    "marks.0.bandwidth": lambda n: hg.Chart(DATA).violin(x="s", y="v", bandwidth=n),
    "marks.0.outlierProportion": lambda n: _boxen(depth="proportion", outlier_proportion=n),
    "marks.0.trustAlpha": lambda n: _boxen(depth="trustworthy", trust_alpha=n),
    "marks.0.innerRadius": lambda n: hg.Chart(DATA).pie("s", "v", inner_radius=n),
    "marks.0.gap": lambda n: _treemap(gap=n),
    "marks.0.leaf.opacity": lambda n: _treemap(leaf=hg.Look(opacity=n)),
    "marks.0.branch.fillOpacity": lambda n: _treemap(branch=hg.Look(fill_opacity=n)),
    "marks.0.nodeWidth": lambda n: hg.Chart(DATA).sankey("s", "u", "v", node_width=n),
}


def _written(chart: hg.Chart, path: str) -> Any:
    """What a chart's spec, read back from strict JSON, holds at `path`."""
    held = json.loads(json.dumps(chart.to_spec()[0], allow_nan=False))
    for part in path.split("."):
        held = held[int(part) if part.isdigit() else part]
    return held


@pytest.mark.parametrize("path", OPTIONS)
def test_options_write_every_real_number_as_pythons(path):
    for given in (Fraction(1, 2), np.float32(0.5), np.longdouble(0.5)):
        assert _written(OPTIONS[path](given), path) == 0.5
    # One no float holds is refused, whole or not.
    for given in (Fraction(10**400, 3), Fraction(10**400), 10**400):
        with pytest.raises(hg.ChartError, match="0{50}"):
            OPTIONS[path](given).to_spec()


def test_whole_fractions_keep_every_digit():
    large = 2**53 + 1
    path = "fields.v.mappings.0.value"
    assert _written(OPTIONS[path](Fraction(large)), path) == large


#: A hair above 1, which a float rounds to 1.
ABOVE = 1 + Fraction(1, 10**20)

#: Options of whole numbers, given one, by where the spec holds it.
WHOLE: dict[str, Callable[[Any], hg.Chart]] = {
    "x.ticks": lambda n: _ticks(count=n),
    "marks.0.bins": lambda n: hg.Chart(DATA).histogram(x="v", bins=n),
}


@pytest.mark.parametrize("path", WHOLE)
def test_options_of_whole_numbers_take_exact_ones(path):
    for given in (Fraction(1), np.int64(1)):
        assert _written(WHOLE[path](given), path) == 1
    with pytest.raises(hg.ChartError, match="received Fraction"):
        WHOLE[path](ABOVE)


def test_orders_and_grids_take_exact_whole_numbers():
    line = {"x": [0.0, 1.0, 2.0], "y": [1.0, 2.0, 3.0]}
    for given in (Fraction(1), np.longdouble(1)):
        assert hx.regplot(line, x="x", y="y", order=given, ci=None).to_spec()
        assert len(hg.Chart(DATA).columns(given)) == 1
    with pytest.raises(hg.ChartError, match="regplot order: expected a whole number"):
        hx.regplot(line, x="x", y="y", order=ABOVE)
    with pytest.raises(hg.ChartError, match="expected a whole number from 0; received Fraction"):
        hg.Chart(DATA).grid(rows=2, columns=2).cell(ABOVE, 0)
    # Too many to make are refused before any is.
    for tracks in (
        lambda: hg.Chart(DATA).columns(10**400),
        lambda: _chart(panels=["a"], layout=hg.GridLayout(columns=10**400)).to_spec(),
    ):
        with pytest.raises(
            hg.ChartError, match="expected a whole number of tracks a list can hold"
        ):
            tracks()


def test_arrays_of_one_number_are_that_number():
    line = {"x": [0.0, 1.0, 2.0], "y": [1.0, 2.0, 3.0]}
    # Of long doubles too, whose `item()` stays NumPy's.
    for one in (np.longdouble(1), *(np.array(1, dtype=k) for k in ("i8", "f4", np.longdouble))):
        assert _written(_ticks(count=one), "x.ticks") == 1
        for path in ("marks.0.y.px", "marks.0.strokeWidth", "guides.0.tick.length"):
            assert _written(OPTIONS[path](one), path) == 1
        assert hx.regplot(line, x="x", y="y", order=one, ci=None).to_spec()


def test_other_options_judge_the_float_they_write():
    # The same number is judged and written, 1 here.
    for path in ("marks.0.opacity", "marks.0.strokeOpacity", "theme.style.title.opacity"):
        assert _written(OPTIONS[path](ABOVE), path) == 1
    for steps in ([1, np.nan], [np.inf, 1], [10**400, 1]):
        with pytest.raises(hg.ChartError, match="OrdinalScale map: a dash is a list of lengths"):
            _scaled(map={"a": steps}).to_spec()
        with pytest.raises(hg.ChartError, match=r"line dash\[.\]: expected a number"):
            _line(dash=steps)
    for value in (np.nan, np.inf, Fraction(10**5000)):
        with pytest.raises(hg.ChartError, match="OrdinalScale unknown: expected"):
            _scaled(unknown=value).to_spec()


def test_objects_of_options_keep_the_numbers_they_are_given():
    third = Fraction(1, 3)
    zoom = hg.ZoomAction(factor=third)
    saved = {zoom: "zoom"}
    chart = _chart(bindings=[hg.Binding(hg.KeyGesture(key="+"), zoom)])
    assert _written(chart, "interaction.bindings.0.action.factor") == 1 / 3
    assert zoom.factor is third and saved[zoom] == "zoom"
    weight, title = hg.Weight(third), hg.TextStyle(opacity=third)
    assert _written(_tracks(weight), "layout.columns.0") == 1 / 3
    assert _written(_styled(title=title), "theme.style.title.opacity") == 1 / 3
    assert weight.value is third and title.opacity is third


def test_objects_of_options_read_iterators_once_at_every_depth():
    projection = hg.Projection(fit=(iter((0, 0)), (5, 5)))
    steps = hg.Thresholds(steps=[(Fraction(1, 2), "red"), iter((1, "blue"))])
    pan = hg.PanAction(step=iter((Fraction(1, 2), 0)))
    maps = {"lon": [1.0, 2.0], "lat": [1.0, 2.0]}
    for _ in range(2):
        chart = hg.Chart(maps, projection=projection).geopoint("lon", "lat")
        assert _written(chart, "projection.fit") == [[0, 0], [5, 5]]
        chart = _chart(fields={"v": hg.FieldDisplay(thresholds=steps)})
        assert _written(chart, "fields.v.thresholds.steps.1") == {"value": 1, "color": "blue"}
        chart = _chart(bindings=[hg.Binding(hg.KeyGesture(key="a"), pan)])
        assert _written(chart, "interaction.bindings.0.action.step") == [0.5, 0]


def test_objects_of_options_hold_the_lists_they_are_given():
    step, names, colors, fit = [0.25, 0], ["a"], ["red"], [[0, 1], [5, 6]]
    pan, legend = hg.PanAction(step=step), hg.LegendOptions(include=names)
    tokens, projection = hg.Tokens(palette=colors), hg.Projection(fit=fit)
    assert pan.step is step and legend.include is names and tokens.palette is colors
    assert projection.fit is fit and isinstance(projection.fit[0], list)
    # A list changed later, before a chart takes the object, is the one drawn.
    step[0] = 0.5
    chart = _chart(bindings=[hg.Binding(hg.KeyGesture(key="q"), pan)])
    assert _written(chart, "interaction.bindings.0.action.step") == [0.5, 0]
    # A pair is a tuple of the values as given.
    third = Fraction(1, 3)
    ends = np.array([third, 1], dtype=object)
    assert hg.Mapping(between=ends, text="ok").between[0] is third


def test_whole_numbers_stay_the_integers_they_are():
    class Count(enum.IntEnum):
        THREE = 3

    ticks = hg.Ticks(count=Count.THREE)
    assert ticks.count is Count.THREE
    chart = _chart(x=hg.AxisOptions(ticks=ticks))
    assert type(chart.to_spec()[0]["x"]["ticks"]) is Count and _written(chart, "x.ticks") == 3


def _dragged(button: Any) -> hg.Chart:
    return _chart(bindings=[hg.Binding(hg.DragGesture(button=button), hg.PanAction())])


def test_choices_among_whole_numbers_take_integers_alone():
    assert _written(_dragged(np.int64(1)), "interaction.bindings.0.gesture.button") == 1
    for given in (Fraction(1), 1.0):
        with pytest.raises(hg.ChartError, match="gesture button: expected 0, 1, or 2") as raised:
            _dragged(given)
        assert raised.value.path == "bindings[0].gesture.button"


class Whole(Fraction):
    """A fraction that converts to `other` as an int, or raises it."""

    other: int | Exception = RuntimeError("no int")

    def __int__(self) -> int:
        if isinstance(self.other, Exception):
            raise self.other
        return self.other


class Seven(Whole):
    other = -7


@numbers.Real.register
class Start:
    """A real number of a caller's own, whose float cannot be read."""

    def __float__(self) -> float:
        raise RuntimeError("no float")


#: Numbers that raise as they are read, or read as another number, by what is said of them.
UNREADABLE = {
    "no float": Start(),
    "none": Converting(RuntimeError("none")),
    "past": Converting(OverflowError("past")),
    "no int": Whole(2),
    "reads as -7": Seven(2),
    "reads as nan": Converting(np.nan),
    "reads as 0.5": Converting(0.5, given=2.0),
}


@pytest.mark.parametrize("cause", UNREADABLE)
def test_numbers_that_cannot_be_read_are_refused_with_what_reading_them_raised(cause):
    given = UNREADABLE[cause]
    pan, zoom = hg.PanAction(step=(given, 0)), hg.ZoomAction(factor=given)
    for path, make in {
        "count": lambda: hg.Ticks(count=given),
        "font_size": lambda: hg.TextStyle(font_size=given),
        "dash[0]": lambda: hg.StrokeStyle(dash=[given, 1]),
        "bins": lambda: hx.histplot(DATA, x="v", bins=given),
        "marks[0].bins.start": lambda: hg.histogram(DATA, "v", bins={"step": 0, "start": given}),
        "marks[0].stroke_width": lambda: _line(stroke_width=given),
        "marks[0].y": lambda: hg.Chart(DATA).rule(y=given),
        "marks[0].encode.opacity.value": lambda: _point(
            encode={"opacity": hg.Channel(value=given)}
        ),
        "value": lambda: hg.DataPosition(given),
        "x.breaks[0].start": lambda: _chart(x={"breaks": [{"start": given, "end": 3}]}).to_spec(),
        "bindings[0].action.step[0]": lambda: _chart(
            bindings=[hg.Binding(hg.KeyGesture(key="a"), pan)]
        ),
        "bindings[0].action.factor": lambda: _chart(
            bindings=[hg.Binding(hg.KeyGesture(key="a"), zoom)]
        ),
    }.items():
        with pytest.raises(hg.ChartError) as raised:
            make()
        assert raised.value.path == path, raised.value
        assert cause in str(raised.value.__cause__)
    with pytest.raises(hg.ChartError, match="expression: expected a finite number") as raised:
        hg.derive(DATA).filter(hg.col("v") > given)
    assert cause in str(raised.value.__cause__)
    # Where no number goes, they are refused as any other value is, after what comes first.
    with pytest.raises(hg.ChartError) as raised:
        hg.Chart(DATA).line("missing", "v", clip=given)
    assert raised.value.path == "marks[0].x"


def test_counts_that_cannot_be_read_are_refused():
    class Rows(int):
        def __int__(self) -> int:
            return -7

    class Unread(int):
        def __int__(self) -> int:
            raise RuntimeError("no int")

    for given in (Rows(2), Unread(2)):
        for path, make in {
            "n": lambda n: hg.top(n, "v"),
            "widths": lambda n: hg.Chart(DATA).columns(n),
            "row": lambda n: hg.Chart(DATA).grid(rows=3, columns=1).cell(n, 0),
        }.items():
            with pytest.raises(hg.ChartError) as raised:
                make(given)
            assert raised.value.path == path and raised.value.__cause__ is not None


def test_exports_refuse_a_number_that_cannot_be_read_at_its_path():
    title = hg.TextStyle(font_size=12)
    theme = hg.Theme(style=hg.Style(title=title))
    title.font_size = Start()
    for export in (
        lambda: _chart(theme=theme).to_spec(),
        lambda: _chart(theme=theme).to_svg(),
        lambda: LiveChart(_line()).update({"theme": theme}),
    ):
        with pytest.raises(hg.ChartError) as raised:
            export()
        assert raised.value.path == "theme.style.title.font_size"
        assert isinstance(raised.value.__cause__, RuntimeError)


def test_bindings_check_their_axes_before_the_hints_of_their_numbers():
    tiny = Fraction(1, 10**400)
    for option, action in {
        "axes": hg.PanAction(axes="bad", step=(True, 0)),  # type: ignore[arg-type]
        "step[0]": hg.PanAction(step=(True, 0)),
    }.items() | {
        ("axes", hg.ZoomAction(axes="bad", factor=True)),  # type: ignore[arg-type]
        ("axes", hg.ZoomAction(axes="bad", factor=tiny)),  # type: ignore[arg-type]
        ("factor", hg.ZoomAction(factor=True)),
        ("factor", hg.ZoomAction(factor=tiny)),
    }:
        with pytest.raises(hg.ChartError) as raised:
            _chart(bindings=[hg.Binding(hg.KeyGesture(key="q"), action)])
        assert raised.value.path == f"bindings[0].action.{option}"


def test_confidence_levels_are_compared_as_they_are_given():
    for level, path in ((100 + Fraction(1, 10**30), "ci"), (Fraction(1, 10**400), "grid_size")):
        with pytest.raises(hg.ChartError) as raised:
            hx.regplot(DATA, x="t", y="v", ci=level, grid_size=1)
        assert raised.value.path == path


def test_every_output_writes_sequences_as_lists():
    theme = hg.Theme(
        style=hg.Style(grid=hg.StrokeStyle(dash=collections.UserList([Fraction(1, 2), 2])))
    )
    chart = _chart(theme=theme)
    assert _written(chart, "theme.style.grid.dash") == [0.5, 2]
    live = LiveChart(_line())
    message, _ = live.update({"theme": theme})
    for spec in (LiveChart(chart).to_spec()[0], live.to_spec()[0], message["options"]):
        assert json.loads(json.dumps(spec))["theme"]["style"]["grid"]["dash"] == [0.5, 2]
    for page in (chart.to_html(), html.unescape(chart._repr_html_()), str(web.fragment(chart))):
        assert re.search(r'"dash": ?\[0.5, ?2\]', page)
    assert 'stroke-dasharray="0.5 2"' in chart.to_svg()
    assert chart.to_pdf().startswith(b"%PDF")


def test_specs_refuse_numbers_no_float_holds_at_their_path():
    # Above 0, as it must be, but written as 0.
    chart = _titled(font_size=Fraction(1, 10**400))
    with pytest.raises(hg.ChartError, match="expected a number a float holds") as raised:
        chart.to_spec()
    assert raised.value.path == "theme.style.title.font_size"
    for given in (Start(), Fraction(10**400, 3), np.longdouble(np.inf)):
        with pytest.raises(hg.ChartError, match="expected a number a float holds") as raised:
            native({"marks": [{"strokeWidth": given}]})
        assert raised.value.path == "marks[0].stroke_width"


def test_express_computes_with_every_real_number():
    data = {"x": np.arange(12.0), "y": np.arange(12.0) % 5}
    for make, options in (
        (hx.histplot, {"binrange": (0, 12), "binwidth": 2}),
        (hx.kdeplot, {"clip": (1, None), "cut": 2}),
        (hx.regplot, {"y": "y", "ci": 90, "n_boot": 20, "seed": 1}),
    ):
        exact = {
            name: tuple(None if end is None else Fraction(end) for end in given)
            if isinstance(given, tuple)
            else Fraction(given)
            if name in ("binwidth", "ci", "cut")
            else given
            for name, given in options.items()
        }
        assert make(data, x="x", **exact).to_spec() == make(data, x="x", **options).to_spec()


def test_live_charts_and_outputs_write_pythons_numbers():
    half = Fraction(1, 2)
    live = LiveChart(_line(opacity=half))
    message, _ = live.update({"animation": hg.Animation(duration=half)})
    held = json.loads(json.dumps([live.to_spec()[0], message]))
    assert held[0]["marks"][0]["opacity"] == 0.5
    assert held[0]["animation"] == held[1]["options"]["animation"] == {"duration": 0.5}
    assert _line().to_pdf(margin=half).startswith(b"%PDF")


@pytest.mark.parametrize("given", [np.nan, np.inf, 10**400])
def test_options_read_apart_refuse_what_is_no_finite_number(given):
    chart = hg.Chart(DATA)
    refused = {
        "marks[0].y": lambda: chart.rule(y=given),
        "value": lambda: hg.DataPosition(given),
        "padding": lambda: _chart(x=hg.AxisOptions(padding=given)).to_spec(),
        "marks[0].encode.opacity.value": lambda: _point(
            encode={"opacity": hg.Channel(value=given)}
        ),
        "x.breaks[0].start": lambda: _chart(x={"breaks": [{"start": given, "end": 3}]}).to_spec(),
        "bindings[0].action.step": lambda: _chart(
            bindings=[hg.Binding(hg.KeyGesture(key="a"), hg.PanAction(step=(given, 0)))]
        ),
        "bindings[0].action.factor": lambda: _chart(
            bindings=[hg.Binding(hg.KeyGesture(key="a"), hg.ZoomAction(factor=given))]
        ),
    }
    for path, make in refused.items():
        with pytest.raises(hg.ChartError) as raised:
            make()
        assert raised.value.path == path, raised.value
    with pytest.raises(hg.ChartError, match="expression: expected finite numbers"):
        hg.derive(DATA).filter(hg.col("v") > given)


def test_outputs_refuse_integers_past_floats():
    chart = _line()
    for setting, output in {
        "margin": lambda: chart.to_pdf(margin=10**400),
        "width": lambda: chart.to_snapshot(id_prefix="a", width=10**400),
    }.items():
        with pytest.raises(hg.ChartError) as raised:
            output()
        assert raised.value.path == setting, raised.value


def test_objects_read_from_outside_give_pythons_numbers():
    half, three = Fraction(1, 2), Fraction(3)
    titled = _chart(title=hg.Title("t", max_lines=three))
    assert _written(titled, "title.maxLines") == 3
    jittered = hx.stripplot(DATA, x="s", y="v", jitter=hg.Jitter(width=half, seed=three))
    assert _written(jittered, "marks.0.jitter") == {"width": 0.5, "seed": 3}
    chart = hg.Chart(DATA)
    main = chart.mosaic([["a"]])["a"]
    main.line(x="t", y="v")
    main.inset("detail", width=hg.Fraction(half), height=hg.Pixels(half)).line(x="t", y="v")
    assert _written(chart, "layout.cells.0.content.insets.0.width") == {"fraction": 0.5}
    with pytest.raises(hg.ChartError, match="expected a fraction of the parent's plot above 0"):
        main.inset("none", width=hg.Fraction(Fraction(1, 10**400)))
