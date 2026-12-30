import datetime as dt
import gc
import threading
import weakref

import numpy as np
import pandas as pd
import pytest

import herceg as hg
import herceg.express as hx
from herceg import Inspection
from herceg._events import (
    AxisLabelTarget,
    Box,
    InspectedPoint,
    ItemTarget,
    Pointer,
    decode_inspection,
    encode_selection,
    encode_viewport,
)

pytest.importorskip("anywidget")

T0 = dt.datetime(2026, 1, 1)
MS0 = (T0 - dt.datetime(1970, 1, 1)).total_seconds() * 1000


def data():
    return {
        "t": np.array(["2026-01-01T00:00", "2026-01-01T00:01"], dtype="datetime64[ms]"),
        "v": np.array([1.0, 2.0], dtype="float32"),
        "host": ["a", "b"],
        "unused": ["x", "y"],
    }


class Browser:
    """Stands in for the browser: records what the widget sends over its comm,
    in order, and replies."""

    def __init__(self, widget):
        self.widget = widget
        self.sent = []
        widget.comm.send = lambda data=None, buffers=None, **_: self.sent.append((data, buffers))

    def reply(self, content):
        self.widget._handle_custom_msg(content, [])

    @property
    def messages(self):
        """Updates: custom messages and their buffers."""
        return [
            (data["content"], buffers) for data, buffers in self.sent if data["method"] == "custom"
        ]

    @property
    def resent(self):
        """The revisions of whole charts sent."""
        return [
            data["state"]["_chart"]["revision"]
            for data, _ in self.sent
            if data["method"] == "update" and "_chart" in data["state"]
        ]

    @property
    def last(self):
        return self.messages[-1]


def live(**options):
    widget = hg.Chart(data(), **options).line(x="t", y="v", series="host").widget()
    return widget, Browser(widget)


def columns(content, buffers):
    """Decoded columns of a message, as lists."""
    out = {}
    for field, column in content["columns"].items():
        if column["type"] == "category":
            codes = np.frombuffer(buffers[column["codes"]], dtype="<i4")
            out[field] = [column["dictionary"][c] if c >= 0 else None for c in codes]
        else:
            dtype = "<f4" if column["dtype"] == "float32" else "<f8"
            out[field] = np.frombuffer(buffers[column["buffer"]], dtype=dtype).tolist()
    return out


def snapshot(widget):
    state = widget.get_state()["_chart"]
    return state, columns(state["spec"]["data"]["data"], state["buffers"])


def test_the_widget_state_is_the_chart_spec_with_binary_buffers():
    widget, _ = live(title="Live")
    state, values = snapshot(widget)
    assert state["revision"] == 0
    assert state["spec"]["title"] == "Live"
    assert state["spec"]["marks"] == [
        {"type": "line", "x": "t", "y": "v", "series": "host", "data": "data"}
    ]
    assert all(isinstance(buffer, bytes) for buffer in state["buffers"])
    # Only the columns marks read, as in static output.
    assert values == {"host": ["a", "b"], "t": [MS0, MS0 + 60_000], "v": [1.0, 2.0]}
    assert state["selection"] is None and state["viewport"] is None


def test_point_keys_travel_through_live_replacements_and_appends():
    widget = hg.scatter(
        data(), "t", "v", item_key="host", animation=hg.Animation(values=True)
    ).widget()
    browser = Browser(widget)
    state, values = snapshot(widget)
    assert state["spec"]["marks"][0]["itemKey"] == "host"
    assert values["host"] == ["a", "b"]
    widget.replace({"t": [T0, T0 + dt.timedelta(minutes=1)], "v": [3.0, 4.0], "host": ["b", "a"]})
    content, buffers = browser.last
    assert content["type"] == "replace"
    assert columns(content, buffers)["host"] == ["b", "a"]
    widget.append({"t": [T0 + dt.timedelta(minutes=2)], "v": [5.0], "host": ["c"]})
    content, buffers = browser.last
    assert columns(content, buffers)["host"] == ["c"]
    assert snapshot(widget)[1]["host"] == ["b", "a", "c"]
    with pytest.raises(hg.ChartError, match="widget.replace rows: no column 'host'"):
        widget.replace({"t": [T0], "v": [1.0]})


def test_append_sends_only_the_new_rows_and_keeps_the_state_current():
    widget, browser = live()
    widget.append(
        pd.DataFrame(
            {
                "t": pd.to_datetime(["2026-01-01T00:02", "2026-01-01T00:03"]),
                "v": [3.0, 4.0],
                "host": ["c", "a"],
                "extra": [0, 0],
            }
        )
    )
    content, buffers = browser.last
    assert content["type"] == "append" and content["table"] == "data"
    assert content["revision"] == 1 and "maxRows" not in content
    # Values keep the table's float32 precision; categories bring their own dictionary.
    assert content["columns"]["v"]["dtype"] == "float32"
    assert columns(content, buffers) == {
        "host": ["c", "a"],
        "t": [MS0 + 120_000, MS0 + 180_000],
        "v": [3.0, 4.0],
    }
    # A browser connecting now draws all four rows.
    state, values = snapshot(widget)
    assert state["revision"] == 1
    assert values["host"] == ["a", "b", "c", "a"]
    assert values["v"] == [1.0, 2.0, 3.0, 4.0]


def test_append_keeps_a_rolling_window():
    widget, browser = live()
    widget.append({"t": [T0 + dt.timedelta(minutes=2)], "v": [3.0], "host": ["a"]}, max_rows=2)
    assert browser.last[0]["maxRows"] == 2
    assert snapshot(widget)[1]["v"] == [2.0, 3.0]
    # Batch rows beyond the window are not sent at all.
    rows = {"t": [T0 + dt.timedelta(minutes=m) for m in (3, 4, 5)], "v": [4.0, 5.0, 6.0]}
    widget.append({**rows, "host": ["b", None, "c"]}, max_rows=2)
    assert columns(*browser.last) == {
        "host": [None, "c"],
        "t": [MS0 + 240_000, MS0 + 300_000],
        "v": [5.0, 6.0],
    }
    assert snapshot(widget)[1] == {
        "host": [None, "c"],
        "t": [MS0 + 240_000, MS0 + 300_000],
        "v": [5.0, 6.0],
    }


@pytest.mark.parametrize("ordered", [False, True])
def test_a_rolling_window_lets_labels_go_as_the_browsers_table_does(ordered):
    data = {"v": [0.0, 1.0], "id": ["a", "b"]}
    chart = hg.Chart(hg.ordered_table(data, by="v") if ordered else data)
    widget = chart.point(x="v", y="v", item_key="id").widget()
    for i in range(70):
        widget.append({"v": 2.0 + i, "id": f"r{i}"}, max_rows=3)
    # "a", let go meanwhile, comes back as a new label, after those kept.
    widget.append({"v": 72.0, "id": "a"}, max_rows=3)
    state = widget._snapshot()
    held = state["spec"]["data"]["data"]["columns"]["id"]
    # What packages/herceg/test/data/table-edges.test.ts finds in the browser's.
    assert held["dictionary"] == ["r66", "r67", "r68", "r69", "a"]
    assert np.frombuffer(state["buffers"][held["codes"]], "<i4").tolist() == [2, 3, 4]


def test_a_closed_widget_is_let_go_with_its_data():
    widget = hg.Chart({"x": [1, 2], "y": [3, 4]}).line(x="x", y="y").widget()
    # anywidget would hold every widget given its module by a file's path.
    held = weakref.ref(widget)
    widget.close()
    del widget
    gc.collect()
    assert held() is None


def test_an_ordered_window_lets_labels_go_before_an_appends_own():
    rows = {"v": np.arange(70.0), "id": [str(i) for i in range(70)]}
    table = hg.ordered_table(rows, by="v", max_rows=2)
    widget = hg.Chart(table).point(x="v", y="v", item_key="id").widget()
    widget.append({"v": 70.0, "id": "70"}, max_rows=1)
    widget.append({"v": 71.0, "id": "69"})
    state = widget._snapshot()
    held = state["spec"]["data"]["data"]["columns"]["id"]
    # What packages/herceg/test/data/ordered.test.ts finds in the browser's.
    assert held["dictionary"] == ["69", "70"]
    assert np.frombuffer(state["buffers"][held["codes"]], "<i4").tolist() == [1, 0]


def test_append_takes_one_row_as_a_mapping_of_values():
    widget, browser = live()
    widget.append({"t": T0 + dt.timedelta(minutes=2), "v": 3.0, "host": "a"})
    assert columns(*browser.last)["v"] == [3.0]


def test_text_appended_to_a_column_made_from_an_empty_list_says_how_to_start_one():
    widget = hg.Chart({"x": [], "y": [], "label": []}).point(x="x", y="y", color="label").widget()
    with pytest.raises(
        hg.ChartError,
        match=r"widget.append rows: column 'label' holds category values; expected number "
        r"values, as the chart's column holds; an empty list makes a number column, so start a "
        r"column of text with a string type, such as np.array\(\[\], dtype=str\)",
    ):
        widget.append({"x": [1.0], "y": [2.0], "label": ["peak"]})
    typed = {"x": [], "y": [], "label": np.array([], dtype=str)}
    widget = hg.Chart(typed).point(x="x", y="y", color="label").widget()
    widget.append({"x": [1.0], "y": [2.0], "label": ["peak"]})


def test_appended_rows_are_checked_against_the_table():
    widget, browser = live()
    with pytest.raises(
        hg.ChartError,
        match="widget.append rows: no column 'host'; the chart reads 'host', 't', 'v'",
    ):
        widget.append({"t": [T0], "v": [1.0]})
    with pytest.raises(
        hg.ChartError,
        match="widget.append rows: column 't' holds number values; expected time values",
    ):
        widget.append({"t": [1.0], "v": [1.0], "host": ["a"]})
    with pytest.raises(
        hg.ChartError, match="widget.append rows: column 'v': expected a value per row, 1 as column"
    ) as raised:
        widget.append({"t": [T0], "v": [1.0, 2.0], "host": ["a"]})
    assert raised.value.path == "rows.v"
    with pytest.raises(
        ValueError,
        match="widget.append max_rows: expected a whole number of at least 1; received 0",
    ):
        widget.append({"t": [T0], "v": [1.0], "host": ["a"]}, max_rows=0)
    with pytest.raises(
        ValueError,
        match="widget.append data: expected the object passed to the chart or to one of its marks",
    ):
        widget.append({"t": [T0], "v": [1.0], "host": ["a"]}, data={"t": []})
    # Missing values fit any kind; empty batches send nothing.
    widget.append({"t": [None], "v": [None], "host": [None]})
    missing = columns(*browser.last)
    assert missing["host"] == [None] and np.isnan(missing["t"] + missing["v"]).all()
    assert browser.last[0]["columns"]["t"]["type"] == "time"
    count = len(browser.messages)
    widget.append({"t": [], "v": [], "host": []})
    assert len(browser.messages) == count


def test_a_browser_connecting_while_a_thread_streams_gets_whole_rows():
    widget, browser = live()

    def stream():
        for minute in range(2, 300):
            widget.append({"t": T0 + dt.timedelta(minutes=minute), "v": 1.0, "host": "a"})

    thread = threading.Thread(target=stream)
    thread.start()
    while thread.is_alive():
        state, values = snapshot(widget)
        assert len({len(column) for column in values.values()}) == 1
        assert len(values["t"]) == state["revision"] + 2
    thread.join()
    assert [content["revision"] for content, _ in browser.messages] == list(range(1, 299))


def test_appended_times_have_a_zone_as_the_columns_do():
    moment = dt.datetime(2026, 1, 1)
    aware = moment.replace(tzinfo=dt.UTC)
    for held, other in ((moment, aware), (aware, moment)):
        live = hg.line({"t": [held], "v": [1]}, x="t", y="v").widget()
        with pytest.raises(hg.ChartError, match=r"widget.append rows: column 't' holds times with"):
            live.append({"t": [other], "v": [2]})
        with pytest.raises(
            hg.ChartError, match=r"widget.replace rows: column 't' holds times with"
        ):
            live.replace({"t": [other], "v": [2]})
        live.append({"t": [held, None], "v": [2, 3]})
        # What it held decides, once those times are gone.
        live.replace({"t": [None], "v": [2]})
        with pytest.raises(hg.ChartError, match=r"column 't' holds times with"):
            live.append({"t": [other], "v": [2]})
        # One that has held none takes either.
        missing = hg.Chart({"t": pd.Series([None], dtype="datetime64[ns, UTC]"), "v": [1]})
        live = missing.line(x="t", y="v").widget()
        live.append({"t": [held], "v": [2]})


def test_append_and_replace_reach_tables_of_other_marks():
    events = {"at": [1.0], "name": ["deploy"]}
    widget = (
        hg.Chart({"x": [0.0, 1.0], "y": [1.0, 2.0]})
        .line(x="x", y="y")
        .rule(x="at", label=hg.Label(field="name"), data=events)
        .widget()
    )
    browser = Browser(widget)
    widget.append({"at": [2.0], "name": ["rollback"]}, data=events)
    assert browser.last[0]["table"] == "data2"
    widget.replace({"at": [5.0], "name": ["fix"]}, data=events)
    content, buffers = browser.last
    assert content["type"] == "replace" and content["table"] == "data2"
    assert columns(content, buffers) == {"at": [5.0], "name": ["fix"]}
    spec_columns = widget.get_state()["_chart"]["spec"]["data"]["data2"]["columns"]
    assert spec_columns["name"]["dictionary"] == ["fix"]


def test_update_sends_the_changed_options_only():
    widget, browser = live(title="A", zoom=True)
    widget.update(title="B", theme="dark", y=hg.AxisOptions(title="ms"), brush="x")
    content, _ = browser.last
    assert content == {
        "type": "options",
        "options": {
            "interaction": {"zoom": True, "brush": "x"},
            "theme": "dark",
            "title": "B",
            "y": {"title": "ms"},
        },
        "revision": 1,
    }
    # None restores the default: the option is removed.
    widget.update(title=None)
    assert browser.last[0]["options"] == {"title": None}
    count = len(browser.messages)
    widget.update(theme="dark")
    assert len(browser.messages) == count
    assert snapshot(widget)[0]["spec"]["theme"] == "dark"
    with pytest.raises(
        TypeError,
        match="widget.update: unknown chart option 'facet'; data and facets cannot change",
    ):
        widget.update(facet="host")
    # Replaced data moves bars and slices once a live chart animates values.
    widget.update(animation=hg.Animation(values=True))
    assert browser.last[0]["options"] == {"animation": {"duration": 250, "values": True}}
    with pytest.raises(
        ValueError, match="Animation duration: expected milliseconds of at least 0; received inf"
    ):
        widget.update(animation=hg.Animation(duration=float("inf")))


def test_none_resets_every_option_without_sending_nested_nones():
    from herceg._chart import OPTIONS

    def nested_none(value) -> bool:
        if isinstance(value, dict):
            return any(v is None or nested_none(v) for v in value.values())
        if isinstance(value, list):
            return any(v is None or nested_none(v) for v in value)
        return False

    for option in OPTIONS:
        widget, browser = live(title="A", zoom=True, animation=300, theme="dark", width=300)
        widget.update(**{option: None})
        sent = browser.last[0].get("options", {}) if browser.messages else {}
        # A None option is removed; None inside an option's value would be sent as null.
        assert not any(nested_none(value) for value in sent.values()), (option, sent)


def test_a_browser_behind_gets_the_whole_chart():
    widget, browser = live()
    browser.reply({"type": "ready", "revision": 0})
    assert browser.resent == []
    widget.update(title="B")
    browser.reply({"type": "ready", "revision": 0})
    assert browser.resent == [1]
    # A browser that missed an update always gets it.
    browser.reply({"type": "resync"})
    assert browser.resent == [1, 1]


class WatchedLock:
    """The widget's lock, telling when a background thread starts waiting for it."""

    def __init__(self, lock):
        self.lock = lock
        self.waiting = threading.Event()

    def __enter__(self):
        if threading.current_thread() is not threading.main_thread():
            self.waiting.set()
        return self.lock.__enter__()

    def __exit__(self, *error):
        return self.lock.__exit__(*error)


def test_an_update_never_overtakes_the_chart_being_sent():
    widget, browser = live()
    widget._lock = lock = WatchedLock(widget._lock)
    record = widget.comm.send
    stream = threading.Thread(target=widget.append, args=({"t": T0, "v": 3.0, "host": "a"},))
    blocked = []

    def send(data=None, buffers=None, **_):
        if data["method"] == "update" and "_chart" in data["state"]:
            # A background thread streams while the whole chart is on its way.
            stream.start()
            assert lock.waiting.wait(5)
            stream.join(0.1)
            blocked.append(stream.is_alive())
        record(data=data, buffers=buffers)

    widget.comm.send = send
    browser.reply({"type": "resync"})
    stream.join(5)
    assert not stream.is_alive()
    # The append reached the lock and waited there until the chart was sent.
    assert blocked == [True]
    assert browser.resent == [0]
    assert browser.last[0]["revision"] == 1


def test_appended_categories_join_in_row_order_as_in_the_browser():
    widget, browser = live()
    host = pd.Categorical(["d", "c", "d"], categories=["c", "d", "e"])
    minutes = [T0 + dt.timedelta(minutes=m) for m in (2, 3, 4)]
    widget.append(pd.DataFrame({"t": minutes, "v": [1.0, 2.0, 3.0], "host": host}))
    assert columns(*browser.last)["host"] == ["d", "c", "d"]
    state, values = snapshot(widget)
    assert state["spec"]["data"]["data"]["columns"]["host"]["dictionary"] == ["a", "b", "d", "c"]
    assert values["host"] == ["a", "b", "d", "c", "d"]


def test_selections_from_the_browser_become_properties_and_callbacks():
    widget, browser = live(brush="xy")
    events: list[hg.SelectEvent] = []
    widget.on_select(events.append)
    payload = {"x": [MS0, MS0 + 60_000], "y": [1.0, 2.0], "lasso": None, "time": ["x"]}
    browser.reply({"type": "select", "selection": payload})
    browser.reply({"type": "select", "selection": payload})  # another view echoing it
    rectangle = hg.BrushSelection(x=(T0, T0 + dt.timedelta(minutes=1)), y=(1.0, 2.0))
    assert [event.selection for event in events] == [rectangle]
    assert widget.selection == rectangle
    browser.reply({"type": "select", "selection": None})
    assert events[-1].selection is None and widget.selection is None
    corners = [[0, MS0], [2, MS0], [2, MS0 + 60_000]]
    lasso = {"x": [0.0, 2.0], "y": [MS0, MS0 + 60_000], "lasso": corners, "time": ["y"]}
    browser.reply({"type": "select", "selection": lasso})
    assert widget.selection == hg.BrushSelection(
        x=(0.0, 2.0),
        y=(T0, T0 + dt.timedelta(minutes=1)),
        lasso=((0, T0), (2, T0), (2, T0 + dt.timedelta(minutes=1))),
    )
    widget.on_select(events.append, remove=True)
    browser.reply({"type": "select", "selection": payload})
    assert len(events) == 3
    # New browsers start from the current selection.
    assert widget.get_state()["_chart"]["selection"] == {"kind": "brush", **payload}


def views(x=None, y=None, y_right=None, *, time=("x",), revision=1):
    """The views of a one-panel chart as a browser reports them (``ViewsPayload``)."""
    shown = {"x": x, "y": y, "yRight": y_right, "time": [a for a in time if a in ("x", "y")]}
    scales = [
        {"scale": axis, "instance": "", "time": axis in time, "panels": [""], "view": ends}
        | {"identity": f'["{axis}","linear",""]'}
        for axis, ends in (("x", x), ("y", y))
    ]
    axes = {"viewRevision": revision, "scales": scales, "views": [{"panel": "", **shown}]}
    return {"axes": axes | {"view": shown}, "planes": {}}


def change(views, cause="pointer"):
    """The change of view that made `views`, as the browser reports it."""
    axes = views["axes"]
    return {
        "viewRevision": axes["viewRevision"],
        "cause": cause,
        "scales": [{k: v for k, v in s.items() if k != "identity"} for s in axes["scales"]],
        "views": axes["views"],
    }


def report(browser, views, origin="A", revision=1, **event):
    browser.reply(
        {
            "type": "viewport",
            "views": views,
            "event": change(views, **event),
            "origin": origin,
            "revision": revision,
        }
    )


def test_set_viewport_asks_the_browsers_and_reads_what_they_report():
    widget, browser = live(zoom="xy")
    events = []
    widget.on_viewport(events.append)
    end = T0 + dt.timedelta(minutes=1)
    # Nothing is known before a browser reports.
    assert widget.get_viewport() is None and widget.panel_viewports == {}
    widget.set_viewport((end, T0))
    x = [MS0, MS0 + 60_000]
    assert browser.last[0] == {
        "type": "setViewport",
        "request": 1,
        "viewport": {"x": x, "time": ["x"]},
        "revision": 1,
    }
    # The browser's report of the change it made is the view.
    reported = views(x)
    report(browser, reported, cause="api")
    assert widget.get_viewport() == hg.Viewport(x=(T0, end))
    assert widget.panel_viewports == {"": hg.Viewport(x=(T0, end))}
    assert [event.cause for event in events] == ["api"]
    assert events[0].scales[0] == hg.ScaleView("x", "", ("",), (T0, end))
    # Other browsers follow it; the same views again call back no more.
    assert browser.last[0] == {"type": "viewport", "views": reported, "origin": "A", "revision": 2}
    report(browser, views(x, revision=2), origin="B", revision=2)
    assert len(events) == 1
    # A Viewport sets every axis, axes given alone set those, and None fits every one.
    widget.set_viewport(hg.Viewport(y=(0, 5)))
    assert browser.last[0]["viewport"] == {"x": None, "y": [0, 5], "yRight": None, "time": []}
    widget.set_viewport(y=(0, 5), y_right=None)
    assert browser.last[0]["viewport"] == {"y": [0, 5], "yRight": None, "time": []}
    widget.set_viewport(None)
    assert browser.last[0]["viewport"] is None
    with pytest.raises(hg.ChartError, match="widget.set_viewport x: give a view, or the axes"):
        widget.set_viewport((0, 1), x=(0, 1))
    with pytest.raises(hg.ChartError, match="widget.set_viewport view: expected a view") as raised:
        widget.set_viewport()
    assert raised.value.path == "view"
    # A browser connecting meanwhile makes the changes no browser made yet.
    assert [r["request"] for r in widget.get_state()["_chart"]["viewportRequests"]] == [1, 2, 3, 4]
    browser.reply({"type": "applied", "request": 3, "origin": "A"})
    assert [r["request"] for r in widget.get_state()["_chart"]["viewportRequests"]] == [4]


@pytest.mark.contract("errors.widget.browser.python")
def test_what_a_browser_refuses_comes_back_as_an_error():
    widget, browser = live(zoom="xy")
    errors = []
    widget.on_error(errors.append)
    assert widget.error is None
    widget.set_viewport(y_right=(0, 1))
    info = {
        "code": "unknown-reference",
        "message": "setViewport yRight: the chart has no right y axis; drop yRight",
        "phase": "compile",
        "path": "yRight",
    }
    browser.reply({"type": "error", "request": 1, "error": info, "origin": "A"})
    [error] = errors
    assert error is widget.error
    assert (str(error), error.code, error.path) == (
        "widget.set_viewport y_right: the chart has no right y axis; drop yRight",
        "unknown-reference",
        "y_right",
    )
    # Refused, it is asked of no browser again; a report of another shape is none.
    assert widget.get_state()["_chart"]["viewportRequests"] == []
    browser.reply({"type": "error", "error": "?"})
    assert len(errors) == 1


def test_a_chart_that_cannot_be_drawn_is_told_once_a_revision_and_never_late():
    widget, browser = live()
    errors = []
    widget.on_error(lambda error: errors.append(str(error)))

    def fails(revision, said):
        info = {"code": "load-failed", "message": said, "phase": "render", "path": said[:20]}
        browser.reply({"type": "error", "error": info, "origin": "A", "revision": revision})
        heard, errors[:] = list(errors), []
        return heard

    said = "marks[0].strokeWidth: no context"
    assert fails(0, said) == ["line stroke_width: no context"]
    assert fails(0, said) == []  # another display's, or another browser's
    widget.update(title="Renamed")
    widget.update(title="Again")
    # A slow kernel hears of a change after making the next.
    assert len(fails(1, said)) == 1
    assert len(fails(2, said)) == 1
    assert fails(1, said) == fails(0, said) == fails(2, said) == []
    for none in (3, -1, 1.5, True, None, [2]):
        assert fails(none, said) == []
    # A notebook opened again draws the chart it saved until it has today's.
    widget.update(title="Once more")
    widget.update(title="And again")
    browser.reply({"type": "ready", "revision": 3})
    assert fails(3, said) == []
    assert len(fails(4, said)) == 1


def test_a_failure_of_an_express_chart_sent_whole_since_is_not_told():
    rows = {"x": [0, 1], "y": [1.0, 2.0], "g": ["a", "a"]}
    widget = hx.lineplot(rows, x="x", y="y", style="g", markers=True).widget()
    browser = Browser(widget)
    widget.append({**rows, "g": ["b", "b"]})
    assert browser.last[0]["type"] == "chart"
    info = {"code": "load-failed", "message": "no context", "phase": "render"}
    for revision, heard in ((0, False), (1, True)):
        browser.reply({"type": "error", "error": info, "origin": "A", "revision": revision})
        assert (widget.error is not None) == heard


def test_views_name_each_panel_and_filter_callbacks_by_panel():
    widget = hg.Chart(data(), facet="host", zoom="xy").line(x="t", y="v").widget()
    browser = Browser(widget)
    heard, all_heard = [], []
    widget.on_viewport(heard.append, panel="b")
    widget.on_viewport(all_heard.append)
    # Panels a and b each draw a y instance of their own beside the x they share.
    view_a = {"panel": "a", "x": [0, 1], "y": [0, 2], "yRight": None, "time": []}
    view_b = {"panel": "b", "x": [0, 1], "y": None, "yRight": None, "time": []}
    scales = [
        {"scale": "x", "instance": "", "time": False, "panels": ["a", "b"], "view": [0, 1]},
        {"scale": "y", "instance": '["a"]', "time": False, "panels": ["a"], "view": [0, 2]},
        {"scale": "y", "instance": '["b"]', "time": False, "panels": ["b"], "view": None},
    ]
    axes = {
        "viewRevision": 3,
        "scales": [
            s | {"identity": f'["{s["scale"]}","linear",{s["instance"]!r}]'} for s in scales
        ],
        "views": [view_a, view_b],
        "view": {"x": [0, 1], "y": None, "yRight": None, "time": []},
    }
    event = {
        "viewRevision": 3,
        "cause": "wheel",
        "panel": "a",
        "scales": scales[1:2],
        "views": [view_a],
    }
    content = {"type": "viewport", "views": {"axes": axes, "planes": {}}, "event": event}
    browser.reply(content | {"origin": "A", "revision": 0})
    assert widget.get_viewport(panel="a") == hg.Viewport(x=(0.0, 1.0), y=(0.0, 2.0))
    assert widget.get_viewport() == hg.Viewport(x=(0.0, 1.0))
    assert len(all_heard) == 1 and heard == []
    assert all_heard[0].panel == "a" and list(all_heard[0].views) == ["a"]
    with pytest.raises(
        hg.ChartError, match="the chart shows no panel 'c'; the panels are 'a', 'b'"
    ):
        widget.get_viewport(panel="c")
    widget.set_viewport(y=(1, 2), panel="b")
    assert browser.last[0]["panel"] == "b" and browser.last[0]["viewport"]["y"] == [1, 2]


def test_a_lassos_categories_stay_known():
    widget, browser = live(brush="lasso")
    selections = []
    widget.on_select(selections.append)
    outline = [[0, 0], [1, 0], [1, 1]]
    widget.selection = hg.BrushSelection(x=("a", "b"), lasso=[tuple(p) for p in outline])
    # A browser drawing it tells which categories it is over: kept, without a callback.
    learned = {
        "x": ["a", "b"],
        "y": None,
        "lasso": outline,
        "categories": [["a", "b"], None],
        "time": [],
    }
    browser.reply({"type": "select", "selection": learned, "origin": "A", "revision": 1})
    assert widget.get_state()["_chart"]["selection"]["categories"] == [["a", "b"], None]
    # Assigning the same selection again keeps them.
    widget.selection = widget.selection
    assert widget.get_state()["_chart"]["selection"]["categories"] == [["a", "b"], None]
    assert len(selections) == 1 and len(browser.messages) == 1


def test_malformed_reports_from_the_browser_change_nothing():
    widget, browser = live(brush="lasso")
    good = {"x": [0, 1], "y": [0, 1], "lasso": [[0, 0], [1, 0], [1, 1]], "time": []}
    browser.reply({"type": "select", "selection": good})
    for bad in (
        {"x": [0], "y": None, "lasso": None},
        {"x": None, "y": None, "lasso": [[0]]},
        {"x": None, "y": None, "lasso": [[0, 0], [1, 1]]},
        {"x": [0, float("nan")], "y": None, "lasso": None},
        {"x": [0, 1], "y": None, "lasso": None, "time": ["z"]},
        "x",
    ):
        browser.reply({"type": "select", "selection": bad})
    assert widget.selection == hg.BrushSelection(x=(0, 1), y=(0, 1), lasso=((0, 0), (1, 0), (1, 1)))
    assert widget.get_state()["_chart"]["selection"] == {"kind": "brush", **good}
    # A selection of nothing is none.
    browser.reply({"type": "select", "selection": {"x": None, "y": None, "lasso": None}})
    assert widget.selection is None


def zoom(browser, seconds, origin, revision):
    """A browser reports zooming to the first `seconds` of the data."""
    report(browser, views([MS0, MS0 + seconds * 1000]), origin=origin, revision=revision)


def test_browser_viewports_made_before_another_change_are_dropped():
    widget, browser = live(zoom=True)
    events = []
    widget.on_viewport(events.append)
    widget.set_viewport((T0, T0 + dt.timedelta(minutes=1)))  # revision 1
    # Browser A zoomed before it made Python's change: out of date.
    zoom(browser, 30, "A", 0)
    assert widget.get_viewport() is None and events == []
    # After: it counts, and goes to the other browsers marked as A's.
    zoom(browser, 30, "A", 1)
    assert widget.get_viewport().x == (T0, T0 + dt.timedelta(seconds=30))
    assert browser.last[0] | {"views": None} == {
        "type": "viewport",
        "views": None,
        "origin": "A",
        "revision": 2,
    }
    # A's next zoom, made before its own view came back, counts too.
    zoom(browser, 20, "A", 1)
    assert widget.get_viewport().x == (T0, T0 + dt.timedelta(seconds=20))
    # Browser B's zoom, made before A's, does not.
    zoom(browser, 10, "B", 2)
    assert widget.get_viewport().x == (T0, T0 + dt.timedelta(seconds=20))
    assert len(events) == 2
    # New browsers start from the current view.
    assert widget.get_state()["_chart"]["revision"] == 3


def test_input_callbacks_receive_input_events():
    widget, browser = live()
    assert widget.get_state()["_listening"] == []
    hovered, clicked, menus = [], [], []
    widget.on_hover(hovered.append)
    widget.on_click(clicked.append)
    widget.on_context_menu(menus.append)
    assert sorted(widget._listening) == ["click", "contextMenu", "hover"]
    point = {"mark": 0, "markId": None, "key": '[0,"a"]', "label": "a", "row": 0}
    inspection = {
        "axis": "x",
        "value": MS0,
        "time": True,
        "label": "00:00",
        "points": [{**point, "value": 1.0, "text": "1"}],
    }
    pointer = {
        "x": 40.0,
        "y": 12.5,
        "panel": None,
        "inPlot": True,
        "values": {"x": MS0, "y": 1.5},
        "categories": {},
        "time": ["x"],
    }
    box = {"x": 36.0, "y": 8.0, "width": 8.0, "height": 8.0}
    item = {
        "kind": "item",
        "mark": 0,
        "markId": "latency",
        "item": '[0,"a"]',
        "series": "a",
        "row": 0,
        "panel": "",
        "box": box,
    }
    event = {"pointer": pointer, "target": item, "inspection": inspection, "revision": 3}
    browser.reply({"type": "hover", "event": {**event, "cause": "pointer"}})
    off = {"pointer": {**pointer, "inPlot": False, "values": {}, "time": []}, "target": None}
    browser.reply({"type": "hover", "event": {**off, "cause": "pointer", "revision": 3}})
    browser.reply({"type": "click", "event": {**event, "cause": "keyboard", "pointer": None}})
    label = {
        "kind": "axisLabel",
        "panel": "",
        "scale": "x",
        "layer": "major",
        "value": MS0,
        "time": True,
        "category": None,
        "text": "Jan 1",
        "box": box,
    }
    menu = {"pointer": {**pointer, "inPlot": False}, "target": label, "cause": "pointer"}
    browser.reply({"type": "contextMenu", "event": {**menu, "revision": 3}})
    expected = Inspection(
        axis="x",
        value=T0,
        label="00:00",
        points=(InspectedPoint("a", 1.0, "1", row=0, mark=0, key='[0,"a"]'),),
    )
    first, leaving = hovered
    assert first.pointer == Pointer(40.0, 12.5, None, True, {"x": T0, "y": 1.5}, {})
    assert first.target == ItemTarget(0, "latency", '[0,"a"]', "a", 0, "", Box(36, 8, 8, 8))
    assert (first.inspection, first.cause, first.revision) == (expected, "pointer", 3)
    assert (leaving.target, leaving.inspection, leaving.pointer.in_plot) == (None, None, False)
    (click,) = clicked
    assert (click.pointer, click.cause, click.inspection) == (None, "keyboard", expected)
    (right,) = menus
    assert right.target == AxisLabelTarget("", "x", "major", T0, None, "Jan 1", Box(36, 8, 8, 8))
    # Points summarizing rows have none; marks with an id name it.
    summary = {**point, "markId": "bins", "row": None, "value": 2.0, "text": "2"}
    decoded = decode_inspection({**inspection, "points": [summary]})
    assert decoded is not None and decoded.points[0].row is None
    assert decoded.points[0].mark_id == "bins"
    # Events of another shape reach no callback.
    browser.reply({"type": "click", "event": {**event, "cause": "wheel"}})
    browser.reply({"type": "click", "event": {**event, "target": {"kind": "bar"}}})
    assert len(clicked) == 1


def test_edges_reach_python_with_datetimes_and_cursors_reach_browsers():
    widget, browser = live(pan="x")
    edges = []
    widget.on_edge(edges.append)
    assert widget._listening == ["edge"]
    browser.reply(
        {
            "type": "edge",
            "edge": {
                "scale": "x",
                "instance": "",
                "panels": [""],
                "side": "start",
                "domain": [MS0, MS0 + 60_000],
                "bound": MS0,
                "cause": "pointer",
                "time": True,
            },
        }
    )
    assert edges == [
        hg.ViewEdge(
            scale="x",
            instance="",
            side="start",
            domain=(T0, T0 + dt.timedelta(minutes=1)),
            bound=T0,
            cause="pointer",
            panels=("",),
        )
    ]
    widget.show_cursor(x=T0)
    assert browser.last[0] == {"type": "cursor", "position": {"x": MS0}, "broadcast": True}
    widget.show_cursor(y="a", broadcast=False)
    assert browser.last[0] == {"type": "cursor", "position": {"y": "a"}, "broadcast": False}
    widget.show_cursor(x=T0, snap="previous", tooltip=True)
    assert browser.last[0] == {
        "type": "cursor",
        "position": {"x": MS0},
        "broadcast": True,
        "snap": "previous",
        "tooltip": True,
    }
    widget.hide_cursor()
    assert browser.last[0] == {"type": "cursor", "position": None, "broadcast": True}
    with pytest.raises(hg.ChartError, match="widget.show_cursor x: expected x or y, one of them"):
        widget.show_cursor()
    with pytest.raises(hg.ChartError, match="widget.show_cursor y: expected x or y") as raised:
        widget.show_cursor(x=T0, y=1)
    assert raised.value.path == "y"
    with pytest.raises(ValueError, match="widget.show_cursor snap: expected"):
        widget.show_cursor(x=T0, snap="later")


def test_camera_callbacks_and_3d_items_receive_their_values():
    widget = hg.Chart({"x": [1.0], "y": [2.0], "z": [9.0]}).point_3d("x", "y", "z").widget()
    browser = Browser(widget)
    cameras, clicked = [], []
    widget.on_camera(cameras.append)
    widget.on_click(clicked.append)
    assert sorted(widget._listening) == ["camera", "click"]
    browser.reply({"type": "camera", "camera": {"azimuth": 30, "elevation": 10, "zoom": 2}})
    assert cameras == [hg.Camera(azimuth=30, elevation=10, zoom=2)]
    item = {
        "axis": "item",
        "value": 9,
        "time": False,
        "label": "Points",
        "points": [
            {
                "mark": 1,
                "markId": None,
                "key": "[1,4]",
                "label": "a",
                "row": 4,
                "value": 9,
                "text": "x 1, y 2, z 9",
            }
        ],
        "values": {"x": 1, "y": 2, "z": 9, "kind": "a"},
    }
    event = {"pointer": None, "target": None, "inspection": item, "cause": "pointer"}
    browser.reply({"type": "click", "event": {**event, "revision": 1}})
    inspected = clicked[0].inspection
    assert inspected.values == {"x": 1, "y": 2, "z": 9, "kind": "a"}
    assert (inspected.points[0].mark, inspected.points[0].row) == (1, 4)


def test_viewports_and_selections_encode_for_the_browser():
    assert encode_viewport((3, 1)) == {"x": [1.0, 3.0], "y": None, "yRight": None, "time": []}
    stamps = (np.datetime64("2026-01-01"), pd.Timestamp("2026-01-01 00:01"))
    assert encode_viewport(hg.Viewport(y_right=stamps))["yRight"] == [MS0, MS0 + 60_000]
    assert encode_viewport(None) == {"x": None, "y": None, "yRight": None, "time": []}
    assert encode_selection(("b", "a")) == {
        "kind": "brush",
        "x": ["b", "a"],
        "y": None,
        "lasso": None,
        "time": [],
    }
    lasso = encode_selection(hg.BrushSelection(lasso=[(T0, 1), (T0, 2), (stamps[1], 2)]))
    assert lasso == {
        "kind": "brush",
        "x": None,
        "y": None,
        "lasso": [[MS0, 1.0], [MS0, 2.0], [MS0 + 60_000, 2.0]],
        "time": ["x"],
    }
    # A selection of nothing is none.
    assert encode_selection(hg.BrushSelection()) is None
    with pytest.raises(
        ValueError, match="Viewport x: expected a \\(start, end\\) pair or None; received 5"
    ):
        encode_viewport(5)
    with pytest.raises(
        ValueError,
        match=r"BrushSelection x: a range of categories needs two category labels \(None for "
        r"the missing category's band\); received \('a', 1\)",
    ):
        encode_selection(("a", 1))
    with pytest.raises(ValueError, match="Viewport x: expected finite values; received nan"):
        encode_viewport((0, float("nan")))
    with pytest.raises(
        ValueError, match="BrushSelection lasso: expected at least 3 points; received 2"
    ):
        encode_selection(hg.BrushSelection(lasso=[(0, 0), (1, 1)]))


@pytest.mark.parametrize("kind", ["treemap", "sunburst"])
def test_drill_state_callbacks_resets_and_redisplay(kind):
    widget = getattr(hg.Chart({"region": ["East", "West"]}, zoom=True), kind)(
        path=["region"]
    ).widget()
    browser = Browser(widget)
    roots = []
    widget.on_drill(roots.append)
    root = ('[0,"East"]',)
    widget.drill_root = root
    assert roots == [root] and widget.drill_root == root
    assert browser.last[0] == {"type": "drill", "drill_root": {"path": list(root)}, "revision": 1}
    browser.reply({"type": "drill", "drill_root": {"path": list(root)}, "revision": 1})
    assert roots == [root]
    assert widget.get_state()["_chart"]["drill_root"] == {"path": list(root)}
    widget.drill_root = ()
    assert roots[-1] is None and widget.drill_root is None
    # Reports made before a Python assignment lose to that assignment.
    browser.reply(
        {"type": "drill", "drill_root": {"path": list(root)}, "origin": "old", "revision": 1}
    )
    assert widget.drill_root is None
    widget.on_drill(roots.append, remove=True)
    browser.reply({"type": "drill", "drill_root": {"path": list(root)}, "revision": 2})
    assert len(roots) == 2 and widget.drill_root == root
    browser.reply({"type": "drill", "drill_root": {"path": [42]}, "revision": 3})
    assert widget.drill_root == root
    with pytest.raises(ValueError, match="widget.drill_root: expected"):
        widget.drill_root = "East"


def test_a_pin_leaving_its_axis_to_the_chart_is_not_one_along_x():
    widget = hg.line({"t": [0.0, 1.0, 2.0], "v": [1.0, 3.0, 2.0]}, x="t", y="v").widget()
    browser = Browser(widget)
    widget.pin(value=2.0)
    assert browser.last[0]["pinned"] == {"value": 2.0}
    # The browser names the axis it took, where the chart inspects along y.
    taken = {"value": 2.0, "axis": "y"}
    browser.reply({"type": "pin", "pinned": taken, "revision": 1, "origin": "tab"})
    assert widget.get_state()["_chart"]["pinned"] == taken


def test_pins_from_python_and_browsers_with_callbacks_and_redisplay():
    start = dt.datetime(2026, 1, 1)
    widget = hg.line(
        {"t": [start + dt.timedelta(hours=i) for i in range(3)], "v": [1.0, 3.0, 2.0]},
        x="t",
        y="v",
        tooltip=hg.Tooltip(pin="click"),
    ).widget()
    browser = Browser(widget)
    pins = []
    widget.on_pin(pins.append)
    assert widget.pinned is None
    widget.pin(value=start, axis="x")
    sent = browser.last[0]
    assert sent == {
        "type": "pin",
        "pinned": {"value": 1767225600000.0, "axis": "x", "time": True},
        "revision": 1,
    }
    assert pins == [hg.PinTarget(value=start, axis="x")] and widget.pinned == pins[0]
    # The browser's echo, naming its panel, is the same pin: no second call.
    browser.reply({"type": "pin", "pinned": {**sent["pinned"]}, "revision": 1})
    assert len(pins) == 1
    assert widget.get_state()["_chart"]["pinned"] == sent["pinned"]
    # A click pins an item there; Escape lets it go.
    browser.reply({"type": "pin", "pinned": {"item": '[0,"v",1]'}, "revision": 1})
    assert pins[-1] == hg.PinTarget(item='[0,"v",1]')
    browser.reply({"type": "pin", "pinned": None, "revision": 1})
    assert pins[-1] is None and widget.pinned is None
    # Reports of other shapes change nothing.
    browser.reply({"type": "pin", "pinned": {"value": True, "axis": "x"}, "revision": 1})
    browser.reply({"type": "pin", "pinned": {"item": 3}, "revision": 1})
    assert widget.pinned is None and len(pins) == 3
    widget.pinned = hg.PinTarget(item='[0,"v",2]')
    widget.pin()
    assert pins[-2:] == [hg.PinTarget(item='[0,"v",2]'), None]
    with pytest.raises(ValueError, match="widget.pin: expected an item or a value"):
        widget.pin(axis="x")
    with pytest.raises(ValueError, match="widget.pin axis: an item is pinned where it is"):
        widget.pin('[0,"v",2]', axis="x")
    with pytest.raises(ValueError, match="PinTarget item: expected an item or a value, one of"):
        hg.PinTarget()
    with pytest.raises(ValueError, match="widget.pinned: expected an hg.PinTarget"):
        widget.pinned = '[0,"v",2]'


def test_item_moves_reach_python_as_events_and_rules_move_by_update_rule():
    start = dt.datetime(2026, 1, 1)
    widget = (
        hg.Chart({"t": [start, start + dt.timedelta(hours=1)], "v": [1.0, 2.0]})
        .line(x="t", y="v")
        .rule(y=1.5, id="limit", drag=True)
        .rule(x=start, id="launch", drag=True)
        .widget()
    )
    browser = Browser(widget)
    moves = []
    widget.on_item_move(moves.append)
    assert "move" in widget._listening
    browser.reply(
        {
            "type": "move",
            "event": {
                "key": '["launch",0]',
                "markId": "launch",
                "position": {"x": 1767229200000},
                "phase": "commit",
                "cause": "pointer",
                "revision": 4,
                "time": ["x"],
            },
        }
    )
    browser.reply({"type": "move", "event": {"key": 3, "phase": "commit", "revision": 4}})
    assert moves == [
        hg.ItemMove(
            key='["launch",0]',
            mark_id="launch",
            position=hg.ItemPosition(x=start + dt.timedelta(hours=1)),
            phase="commit",
            cause="pointer",
            revision=4,
        )
    ]
    # Python keeps the drop: every browser draws the rule there, and later ones too.
    widget.update_rule("launch", x=moves[0].position.x)
    assert browser.last[0] == {
        "type": "rule",
        "mark": 2,
        "axis": "x",
        "value": {"data": "2026-01-01T01:00:00"},
        "revision": 1,
    }
    widget.update_rule("limit", y=2.5)
    spec = widget.get_state()["_chart"]["spec"]
    assert [mark.get("x", mark.get("y")) for mark in spec["marks"][1:]] == [
        2.5,
        {"data": "2026-01-01T01:00:00"},
    ]
    assert spec["marks"][1]["drag"] is True
    nope = 'widget.update_rule id: "nope" is no rule\'s id; the rules with ids are "limit", "la'
    with pytest.raises(ValueError, match=nope):
        widget.update_rule("nope", y=1.0)
    with pytest.raises(ValueError, match='widget.update_rule y: rule "launch" stands on x; give x'):
        widget.update_rule("launch", y=1.0)
    with pytest.raises(ValueError, match="widget.update_rule: expected x or y"):
        widget.update_rule("limit")


def network():
    return hg.graph(
        {"source": ["a", "b"], "target": ["b", "c"]}, "source", "target", drag=True
    ).widget()


def test_item_positions_replace_reset_copy_and_report_without_listeners():
    widget = network()
    browser = Browser(widget)
    moves = []
    widget.on_item_positions(moves.append)
    positions = {'[0,"a"]': (np.float64(1), np.int64(2)), '[0,"b"]': (3, 4)}
    widget.item_positions = positions
    assert widget.item_positions == positions and moves == [positions]
    assert browser.last[0]["item_positions"] == {key: list(at) for key, at in positions.items()}
    # Reordering keys and browser echoes do not call Python twice.
    widget.item_positions = dict(reversed(list(positions.items())))
    assert len(moves) == 1
    returned = widget.item_positions
    returned.clear()
    moves[0].clear()
    assert widget.item_positions == positions
    widget.item_positions = {'[0,"a"]': (5, 6)}
    assert widget.get_state()["_chart"]["item_positions"] == {'[0,"a"]': [5.0, 6.0]}
    widget.item_positions = {}
    assert moves[-1] == {} and widget.item_positions == {}
    widget.on_item_positions(moves.append, remove=True)
    browser.reply({"type": "itemMove", "item_positions": {'[0,"b"]': [8, 9]}, "revision": 3})
    assert widget.item_positions == {'[0,"b"]': (8.0, 9.0)}
    assert len(moves) == 3
    browser.reply({"type": "itemMove", "item_positions": {'[0,"b"]': [True, 0]}, "revision": 4})
    assert widget.item_positions == {'[0,"b"]': (8.0, 9.0)}


@pytest.mark.parametrize(
    "value",
    [
        None,
        {1: (0, 1)},
        {"a": "12"},
        {"a": (1,)},
        {"a": (True, 2)},
        {"a": (float("nan"), 2)},
        {"a": (float("inf"), 2)},
    ],
)
def test_invalid_positions_do_not_change_state(value):
    widget = network()
    with pytest.raises(ValueError, match="widget.item_positions:"):
        widget.item_positions = value
    assert widget.item_positions == {}


def test_network_data_changes_keep_moves_of_nodes_that_remain_and_rebase_delayed_reports():
    widget = network()
    browser = Browser(widget)
    widget.append({"source": [], "target": []})
    assert not browser.messages
    widget.replace({"source": ["b"], "target": ["c"]})
    sent = len(browser.messages)
    browser.reply(
        {
            "type": "itemMove",
            "item_positions": {'[0,"a"]': [0, 0], '[0,"b"]': [1, 2]},
            "origin": "old",
            "revision": 0,
        }
    )
    # A report made on the data before its change is taken without the nodes
    # the change took, as the browser that made it lets go of them too.
    assert widget.item_positions == {'[0,"b"]': (1.0, 2.0)}
    (taken,) = (content for content, _ in browser.messages[sent:])
    assert taken["type"] == "itemMove" and taken["origin"] == "old"
    # A later report of that browser's, made before the change too, still counts.
    browser.reply(
        {"type": "itemMove", "item_positions": {'[0,"b"]': [3, 3]}, "origin": "old", "revision": 0}
    )
    assert widget.item_positions == {'[0,"b"]': (3.0, 3.0)}
    widget.item_positions = {'[0,"b"]': (3, 4), '[0,"c"]': (5, 6)}
    # One made before Python's own assignment is dropped.
    browser.reply(
        {"type": "itemMove", "item_positions": {'[0,"b"]': [9, 9]}, "origin": "old", "revision": 1}
    )
    assert widget.item_positions == {'[0,"b"]': (3.0, 4.0), '[0,"c"]': (5.0, 6.0)}
    moves = []
    widget.on_item_positions(moves.append)
    widget.update(title="Still moved")
    widget.append({"source": ["c"], "target": ["d"]})
    # Nodes that remain stay moved; Python hears of nothing.
    assert widget.item_positions == {'[0,"b"]': (3, 4), '[0,"c"]': (5, 6)} and moves == []
    sent = len(browser.messages)
    widget.replace({"source": ["c"], "target": ["d"]})
    # b is gone: its move goes, and listeners hear so. Browsers let it go
    # as they draw the change: only the data is sent.
    assert widget.item_positions == {'[0,"c"]': (5, 6)}
    assert moves == [{'[0,"c"]': (5.0, 6.0)}]
    assert [content["type"] for content, _ in browser.messages[sent:]] == ["replace"]
    assert widget.get_state()["_chart"]["item_positions"] == {'[0,"c"]': [5.0, 6.0]}
    # A browser's report of a move it had not sent, made on the new data, is taken.
    revision = browser.messages[-1][0]["revision"]
    browser.reply(
        {
            "type": "itemMove",
            "item_positions": {'[0,"c"]': [5, 6], '[0,"d"]': [7, 8]},
            "origin": "view",
            "revision": revision,
        }
    )
    assert widget.item_positions == {'[0,"c"]': (5.0, 6.0), '[0,"d"]': (7.0, 8.0)}


def test_rows_a_rolling_window_drops_take_their_nodes_moves():
    widget = network()
    Browser(widget)
    widget.item_positions = {'[0,"a"]': (1, 2), '[0,"b"]': (3, 4)}
    # Rows added take no node away; a's only row leaving the window does.
    widget.append({"source": ["c"], "target": ["d"]})
    assert set(widget.item_positions) == {'[0,"a"]', '[0,"b"]'}
    widget.append({"source": ["d"], "target": ["e"]}, max_rows=3)
    assert widget.item_positions == {'[0,"b"]': (3.0, 4.0)}


def test_item_state_setters_refuse_charts_without_the_controls():
    widget, _ = live()
    assert widget.drill_root is None and widget.item_positions == {}
    with pytest.raises(ValueError, match="widget.drill_root: the chart has no treemap"):
        widget.drill_root = None
    with pytest.raises(ValueError, match="widget.item_positions: the chart has no network"):
        widget.item_positions = {}


def test_networks_of_derived_tables_keep_moves_until_a_browser_says_which_went():
    links = {"source": ["a", "b"], "target": ["b", "c"], "w": [1.0, 2.0]}
    kept = hg.derive(links).filter(hg.col("w") > 0)
    widget = hg.Chart(kept, drag=True).graph("source", "target").widget()
    browser = Browser(widget)
    widget.item_positions = {'[0,"a"]': (1, 2), '[0,"b"]': (3, 4)}
    # Python cannot tell which nodes a derived table keeps: the moves stay.
    widget.replace({"source": ["b"], "target": ["c"], "w": [1.0]}, data=links)
    assert widget.item_positions == {'[0,"a"]': (1.0, 2.0), '[0,"b"]': (3.0, 4.0)}
    # The browser, having drawn the change, reports the one its network let go of.
    revision = browser.messages[-1][0]["revision"]
    browser.reply(
        {
            "type": "itemMove",
            "item_positions": {'[0,"b"]': [3, 4]},
            "origin": "view",
            "revision": revision,
        }
    )
    assert widget.item_positions == {'[0,"b"]': (3.0, 4.0)}


def test_a_derived_networks_report_is_fenced_by_the_data_change_not_another_panels():
    links = {"source": ["a", "b"], "target": ["b", "c"], "w": [1.0, 2.0]}
    kept = hg.derive(links).filter(hg.col("w") > 0)
    widget = (
        hg.Chart(links, panels=["raw", "derived"], drag=True)
        .graph("source", "target", panel="raw")
        .graph("source", "target", data=kept, panel="derived")
        .widget()
    )
    browser = Browser(widget)
    widget.panel_item_positions = {
        "raw": {'[0,"a"]': (1, 2)},
        "derived": {'[1,"a"]': (3, 4), '[1,"b"]': (5, 6)},
    }
    sent = len(browser.messages)
    widget.replace({"source": ["b"], "target": ["c"], "w": [1.0]}, data=links)
    # The raw network lost a; the browser lets go of it too as it draws the change.
    (replaced,) = (content for content, _ in browser.messages[sent:])
    assert replaced["type"] == "replace"
    assert widget.panel_item_positions["raw"] == {}
    # The browser drew the change and says which moves the derived network kept.
    browser.reply(
        {
            "type": "itemMove",
            "item_positions": {'[1,"b"]': [5, 6]},
            "panel": "derived",
            "origin": "view",
            "revision": replaced["revision"],
        }
    )
    assert widget.panel_item_positions["derived"] == {'[1,"b"]': (5.0, 6.0)}


def test_moves_under_keys_of_another_shape_go_with_a_data_change():
    widget = network()
    Browser(widget)
    widget.item_positions = {'[[0], "a"]': (1, 2), "not json": (3, 4), '[0,"a"]': (5, 6)}
    # Such keys name no node: a data change lets them go, as the browser does.
    widget.replace({"source": ["a", "c"], "target": ["b", "d"]})
    assert widget.item_positions == {'[0,"a"]': (5.0, 6.0)}


def test_camera_state_is_per_panel_and_rejects_invalid_or_stale_reports():
    data = {"x": [0.0, 1.0], "y": [0.0, 1.0], "z": [1.0, 2.0]}
    widget = (
        hg.Chart(data, panels=["a", "b"])
        .point_3d("x", "y", "z", panel="a")
        .line_3d("x", "y", "z", panel="b")
        .widget()
    )
    browser = Browser(widget)
    with pytest.raises(ValueError, match="widget.camera"):
        _ = widget.camera
    with pytest.raises(ValueError, match="widget.on_camera"):
        widget.on_camera(lambda camera: None)
    seen = []
    widget.on_camera(seen.append, panel="b")
    widget.panel_cameras = {"a": hg.Camera(azimuth=10), "b": hg.Camera(azimuth=90)}
    assert widget.panel_cameras["a"].azimuth == 10
    revision = widget._revision
    seen.clear()
    browser.reply(
        {
            "type": "camera",
            "panel": "b",
            "camera": {"azimuth": 80},
            "origin": "browser",
            "revision": revision,
        }
    )
    assert seen == [hg.Camera(azimuth=80)]
    assert widget.panel_cameras["a"].azimuth == 10
    browser.reply(
        {
            "type": "camera",
            "panel": "b",
            "camera": {"elevation": 200},
            "origin": "browser",
            "revision": widget._revision,
        }
    )
    assert len(seen) == 1
    widget.panel_cameras = {"b": hg.Camera(azimuth=60)}
    browser.reply(
        {
            "type": "camera",
            "panel": "b",
            "camera": {"azimuth": 20},
            "origin": "browser",
            "revision": revision,
        }
    )
    assert widget.panel_cameras["b"].azimuth == 60
    widget.panel_cameras = {"b": None}
    assert widget.panel_cameras == {"a": hg.Camera(azimuth=10), "b": None}
    snapshot = widget._snapshot()
    assert snapshot["panel_states"]["camera"]["a"]["azimuth"] == 10


def test_camera_defaults_reconcile_before_display_and_reject_old_browser_reports():
    widget = (
        hg.Chart(
            {"x": [0, 1], "y": [0, 1], "z": [0, 1]},
            panels=[
                hg.Panel("a", camera={"azimuth": 20}),
                hg.Panel("b", camera={"azimuth": 90, "elevation": 25}),
            ],
        )
        .point_3d("x", "y", "z", panel="a")
        .line_3d("x", "y", "z", panel="b")
        .widget()
    )
    browser = Browser(widget)
    widget.panel_cameras = {"a": hg.Camera(azimuth=40), "b": hg.Camera(azimuth=70, zoom=2)}
    revision = widget._revision
    widget.update(camera=hg.Camera(elevation=55))
    assert widget.panel_cameras == {
        "a": hg.Camera(azimuth=20, elevation=55),
        "b": hg.Camera(azimuth=70, zoom=2),
    }
    snapshot = widget._snapshot()
    assert snapshot["panel_states"]["camera"]["a"]["elevation"] == 55
    browser.reply(
        {
            "type": "camera",
            "panel": "a",
            "origin": "browser",
            "revision": revision,
            "camera": {"azimuth": 40, "elevation": 25},
        }
    )
    assert widget.panel_cameras["a"] == hg.Camera(azimuth=20, elevation=55)


def test_standalone_camera_defaults_reconcile_without_a_display():
    widget = hg.Chart({"x": [0, 1], "y": [0, 1], "z": [0, 1]}).point_3d("x", "y", "z").widget()
    widget.camera = hg.Camera(azimuth=40)
    widget.update(title="Unchanged defaults", camera={"azimuth": 300})
    assert widget.camera == hg.Camera(azimuth=40)
    widget.update(camera=hg.Camera(elevation=55))
    assert widget.camera == hg.Camera(elevation=55)
    assert widget._snapshot()["camera"]["elevation"] == 55


def test_camera_default_update_advances_barrier_even_when_state_already_matches():
    widget = hg.Chart({"x": [0, 1], "y": [0, 1], "z": [0, 1]}).point_3d("x", "y", "z").widget()
    browser = Browser(widget)
    widget.camera = hg.Camera(elevation=55)
    revision = widget._revision
    widget.update(camera=hg.Camera(elevation=55))
    browser.reply(
        {"type": "camera", "origin": "browser", "revision": revision, "camera": {"elevation": 25}}
    )
    assert widget.camera == hg.Camera(elevation=55)


def test_whole_chart_camera_recovery_keeps_only_unchanged_defaults():
    from herceg._live import LiveChart

    data = {"x": [0, 1], "y": [0, 1], "z": [0, 1]}

    def chart(azimuth):
        return (
            hg.Chart(data, panels=[hg.Panel("a", camera={"azimuth": azimuth}), "b"])
            .point_3d("x", "y", "z", panel="a")
            .line_3d("x", "y", "z", panel="b")
        )

    widget = chart(20).widget()
    widget.panel_cameras = {"a": hg.Camera(azimuth=40), "b": hg.Camera(azimuth=70, zoom=2)}
    with widget._lock:
        changed = widget._replace_live(LiveChart(chart(25)))
    assert changed == [("camera", "a")]
    assert widget.panel_cameras == {"a": hg.Camera(azimuth=25), "b": hg.Camera(azimuth=70, zoom=2)}
    assert widget._snapshot()["panel_states"]["camera"]["a"]["azimuth"] == 25
