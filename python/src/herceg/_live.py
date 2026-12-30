"""A chart's current state after updates from Python: what a live browser draws.

Updates change the data and options kept here and return the message that
brings a browser up to date, with the new columns as binary buffers. A
browser that connects later gets the whole current chart from ``to_spec``.

An express chart's live data is the data its function was given
(``ExpressData``): updates change those rows, the function makes the chart
again from them, and the new chart's tables replace the old ones
(``LiveChart.adopt``).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import replace
from typing import TYPE_CHECKING, Any

import numpy as np

from . import _geo
from ._chart import (
    OPTIONS,
    Camera,
    _mark_axis_problem,
    _method,
    assemble_spec,
    check_axis_limits,
    check_layout_options,
    columns_spec,
    in_python,
    spec_options,
    table_name,
)
from ._data import UNTYPED, Column, Table
from ._derive import OrderedTable, _fields_of
from ._encoding import TREE_MARKS, constant, is_constant
from ._errors import ChartError, UnknownOption, key_path, located, native, shown
from ._guides import guides_spec
from ._interaction import check_where, clickable_reads
from ._marks.networks import remaining_moves
from ._rows import bound_tables
from .express._common import Call, call_of, panel_plots, remake

if TYPE_CHECKING:
    from ._chart import Chart

Message = tuple[dict[str, Any], list[bytes]]


class LiveChart:
    def __init__(
        self,
        chart: Chart,
        overrides: Mapping[str, Any] | None = None,
        rules: Mapping[str, tuple[str, float]] | None = None,
    ) -> None:
        #: The options ``update`` changed, which a chart made again keeps.
        self.overrides = dict(overrides or {})
        #: Where ``update_rule`` put rules, by id: the axis and the place,
        #: which a chart made again keeps for its rules of those ids.
        self.rules = dict(rules or {})
        settings = {**chart._settings, **self.overrides}
        chart._check_spec()
        self._settings = settings
        # Data that field displays match is named as the chart's tables are.
        self._name_of = chart._name_of
        # Panels' legends (``panel.legend``) go after the guides the options list.
        given = len(settings.get("guides") or [])
        self._panel_guides = (
            located("guides", lambda: guides_spec(chart._panel_guides, given))
            if chart._panel_guides
            else []
        )
        self._options = self._spec_options(settings)
        self._layout = native(chart._layout_spec())
        self._marks = native(chart._mark_specs(), "marks")
        # A chart made again (an express chart's, from new rows) keeps the
        # value axes an update declared, which its marks must be on.
        if "y_axes" in self.overrides:
            self._check_axes(self._options)
        check_axis_limits(self._options, self._layout.get("panels", ()), "Chart")
        for index, mark in enumerate(self._marks):
            moved = self.rules.get(mark["id"]) if mark["type"] == "rule" and "id" in mark else None
            if moved and _movable(mark, moved[0]):
                self._marks[index] = {**mark, moved[0]: moved[1]}
        # What option updates are checked against: the layout marks and the subplots.
        self._layouts = chart._layouts()
        self._subplots = len(chart._panels)
        # Current columns by table name: only those marks and links read, as in the spec.
        self._tables = {
            name: {field: _decided(column) for field, column in columns.items()}
            for name, columns in chart._used_columns(settings).items()
        }
        # The columns each table sends under other field displays, as the
        # chart says: what `update(fields=...)` checks against what was sent.
        self._sent_fields = chart._sent_fields
        # Where the columns of each table come from: what `update(clickable=...)`
        # checks rules' columns against.
        self._trace = chart._tracing(self._tables)
        self._ordered = {
            name: spec for name, spec in chart._ordered_specs().items() if name in self._tables
        }
        #: Per ordered table, each row's identity as the browser numbers it
        #: (the ordinal it took as it arrived, since the table was last
        #: replaced), and the next row's: selections follow rows by them.
        self.ordinals: dict[str, np.ndarray] = {}
        self.next_ordinal: dict[str, int] = {}
        for source, name in chart._table_names():
            if isinstance(source, OrderedTable) and name in self._ordered:
                self.ordinals[name] = source.order.astype(np.int64)
                self.next_ordinal[name] = source.given
        self._derived = native(chart._derived_specs(), "data")
        self._matrices = chart._matrices()
        self._sources = chart._table_names()
        self._default = self._sources[chart._default][1] if chart._default is not None else None
        # Joined maps: replacing their rows joins the new rows to the features again.
        self._joins = [
            (join.source, table_name(index), join) for index, join in chart._joins.items()
        ]
        # The tables of the data express plots drawn in panels (``panel=``)
        # computed theirs from; an express chart of its own computes again.
        plots = panel_plots(chart)
        self._plots = ", ".join(repr(panel) for panel in plots)
        self._computed_from = {
            name
            for source, name in self._sources
            if any(call.data is source for call in plots.values())
        }
        rows = native(chart._spec_options().get("rowSelection"), "rowSelection")
        #: The spec's row selection, which updates never change, without the
        #: selections bindings start with: widgets send what each channel
        #: holds now with their state, as positions in the data as it is then.
        self._row_selection = _unseeded(rows)
        #: The tables row selections bind and their channels, as (name, channel, data).
        self.bound = [
            (spec["data"], spec["channel"], self._source_of(spec["data"]))
            for spec in bound_tables(rows)
        ]
        check_live_rows(chart)
        #: Per table, the rows dropped from its front since it was last replaced and
        #: how many times it was: rows of row selections are numbered with them.
        self.dropped = {name: 0 for name in self._tables}
        self.generation = {name: 0 for name in self._tables}

    def state_panels(self, event: str, table: str | None = None) -> list[str]:
        """The keys of the states the chart's trees (``"drill"``), networks
        (``"itemMove"``), 3D marks (``"camera"``), or maps and networks
        (``"viewport"``, their planes) have: each subplot's of theirs, or
        ``""`` for the chart's one (its facet panels share it), which the
        planes' are not listed as. With ``table``, only those of marks
        reading it (a network's links or nodes), directly or through tables
        derived from it."""
        kinds = _STATE_MARKS[event]
        marks = [
            mark
            for mark in self._marks
            if mark["type"] in kinds
            and (
                table is None
                or any(self._reads(mark[key], table) for key in ("data", "nodes") if key in mark)
            )
        ]
        if "panels" not in self._layout:
            return [""] if marks and event != "viewport" else []
        return list(dict.fromkeys(mark["panel"] for mark in marks))

    def plane(self, panel: str | None) -> bool:
        """Whether the view of `panel` (None for the chart's own) is a map's or
        network's plane, in its units, rather than of axes."""
        if panel is None:
            return not self._subplots and any(
                mark["type"] in _STATE_MARKS["viewport"] for mark in self._layouts
            )
        return panel in self.state_panels("viewport")

    @property
    def panel_ids(self) -> list[str]:
        """The ids of the chart's subplots; none without them."""
        return [panel["id"] for panel in self._layout.get("panels", [])]

    def remaining_moves(self, positions: dict[str, Any]) -> dict[str, Any]:
        """A network state's moved nodes without those its data no longer has
        (see `remaining_moves`)."""
        return remaining_moves(positions, self._marks, self._tables, self._derived, self._default)

    def _reads(self, name: str, table: str) -> bool:
        """Whether table ``name`` is ``table`` or derived from it."""
        while name != table and name in self._derived:
            name = self._derived[name]["source"]
        return name == table

    def configured_cameras(self) -> dict[str, dict[str, Any]]:
        """Effective camera defaults per owner, in the engine's resolved form."""
        panels = {panel["id"]: panel.get("camera", {}) for panel in self._layout.get("panels", [])}
        cameras = {}
        for panel in self.state_panels("camera"):
            camera = Camera(**{**(self._options.get("camera") or {}), **panels.get(panel, {})})
            camera.azimuth = (camera.azimuth + 180) % 360 - 180
            if camera.azimuth == -180:
                camera.azimuth = 180
            cameras[panel] = camera._spec()
        return cameras

    def to_spec(self) -> Message:
        options = self._options
        if self._row_selection is not None:
            options = {**options, "rowSelection": self._row_selection}
        return assemble_spec(
            options,
            self._layout,
            self._tables,
            self._marks,
            self._derived,
            self._matrices,
            ordered=self._ordered,
        )

    def columns(self, name: str) -> set[str]:
        """The columns a table sends to the browser."""
        return set(self._tables[name])

    def length(self, name: str) -> int:
        """How many rows a table has now: a matrix's, one per pair of its coordinates."""
        columns = self._tables[name]
        if name in self._matrices:
            matrix = self._matrices[name]
            return len(columns[matrix["x"]]) * len(columns[matrix["y"]])
        return _length(columns) if columns else 0

    def append(self, rows: Any, data: Any = None, max_rows: int | None = None) -> Message | None:
        """Adds rows to a table, keeping at most `max_rows` of them; None when there are none."""
        _check_max_rows(max_rows)
        name = self._table_name(data, "widget.append")
        if any(column.kind == "geometry" for column in self._tables[name].values()):
            raise ChartError(
                "widget.append: a table of shapes is replaced whole; call widget.replace()"
            )
        batch = self._batch(name, rows, "widget.append")
        if _length(batch) == 0:
            return None
        if name in self.ordinals:
            return self._merge(name, batch, max_rows)
        # Rows that would be dropped at once are not sent.
        batch = {field: _last(column, max_rows) for field, column in batch.items()}
        current = self._tables[name]
        before = self.length(name)
        joined = {field: _concatenate(current[field], column) for field, column in batch.items()}
        current.update(_window(joined, max_rows))
        self.dropped[name] += before + _length(batch) - self.length(name)
        buffers: list[bytes] = []
        message: dict[str, Any] = {
            "type": "append",
            "table": name,
            "columns": columns_spec(batch, buffers),
        }
        if max_rows is not None:
            message["maxRows"] = max_rows
        return message, buffers

    def replace(self, rows: Any, data: Any = None) -> Message:
        """Replaces every row of a table; rows joined to a map's features (``geojson=``)
        are joined again."""
        joins = [] if data is None or self._sources_read(data) else self._joins_of(data)
        if len(joins) > 1:
            raise ChartError(
                "widget.replace data: the rows are joined to the features of several geoshape "
                "marks; make a chart per map, or join the rows with GeoPandas first (merge)"
            )
        if joins:
            _, name, join = joins[0]
            batch = self._batch(name, rows, "widget.replace", join.rejoin(_rows_table(rows)))
        else:
            name = self._table_name(data, "widget.replace")
            batch = self._batch(name, rows, "widget.replace")
        buffers: list[bytes] = []
        # The message is made first, so rows it cannot carry change nothing.
        columns = columns_spec(batch, buffers)
        if name in self.ordinals:
            # Rows as given, numbered as given, then put in order.
            order = self._order(name, batch, "widget.replace")
            self._tables[name] = {field: _taken(column, order) for field, column in batch.items()}
            self.ordinals[name] = np.arange(_length(batch), dtype=np.int64)[order]
            self.next_ordinal[name] = _length(batch)
        else:
            self._tables[name] = batch
        # The browser resets the table: rows are numbered from its first again.
        self.dropped[name] = 0
        self.generation[name] += 1
        return {"type": "replace", "table": name, "columns": columns}, buffers

    def _merge(self, name: str, batch: dict[str, Column], max_rows: int | None) -> Message:
        """Rows appended to an ordered table, merged into place as the browser
        merges them (after rows of their value already there, in the order
        given among themselves), keeping the last rows in order. The batch is
        sent as given, so both number its rows alike."""
        buffers: list[bytes] = []
        message: dict[str, Any] = {
            "type": "append",
            "table": name,
            "columns": columns_spec(batch, buffers),
        }
        if max_rows is not None:
            message["maxRows"] = max_rows
        current = self._tables[name]
        count = _length(batch)
        before = _length(current)
        by = self._ordered[name]["orderBy"]
        # Batch rows the table's own window would drop at once are not taken
        # in, as the browser's table takes none of them (their labels join
        # no dictionary), but each is numbered as it arrived. `max_rows`
        # trims after, as the browser's widget does.
        order = self._order(
            name, {by: _concatenate(current[by], batch[by])}, "widget.append", before
        )
        placed = np.arange(before + count)[order]
        taken = np.sort(placed[placed >= before]) - before
        if len(taken) < count:
            batch = {field: _taken(column, taken) for field, column in batch.items()}
        joined = {field: _concatenate(current[field], column) for field, column in batch.items()}
        order = self._order(name, joined, "widget.append", before)
        first = self.next_ordinal[name]
        ordinals = np.concatenate([self.ordinals[name], first + taken.astype(np.int64)])
        kept = {field: _taken(column, order) for field, column in joined.items()}
        # The table's own window drops first, then `max_rows`, each letting labels go.
        if _length(kept) < len(ordinals):
            kept = {field: _compacted(column) for field, column in kept.items()}
        current.update(_window(kept, max_rows))
        self.ordinals[name] = ordinals[order][-self.length(name) :]
        self.dropped[name] += len(ordinals) - self.length(name)
        self.next_ordinal[name] = first + count
        return message, buffers

    def _order(
        self,
        name: str,
        columns: dict[str, Column],
        method: str,
        kept: int = 0,
    ) -> np.ndarray | slice:
        """The positions of an ordered table's rows in order of its column
        (ties as they are), the last of them that the table's `maxRows`
        keeps: a slice where they are in order already. Rows from `kept` on
        are new: each needs a value."""
        by = self._ordered[name]["orderBy"]
        values = columns[by].values
        missing = np.flatnonzero(np.isnan(values[kept:]))
        if missing.size:
            raise ChartError(
                f"{method} rows: column {by!r}: row {int(missing[0])} is missing; an ordered "
                f"table needs every row's {by}",
                path=key_path("rows", by),
            )
        start = max(0, len(values) - self._ordered[name].get("maxRows", len(values)))
        # Rows arriving in order (most of a feed) keep their places: a slice, not a sort.
        if not np.any(values[max(0, kept - 1) + 1 :] < values[max(0, kept - 1) : -1]):
            return slice(start, len(values))
        order = np.argsort(values, kind="stable")
        return order[start:]

    def in_python(self, error: ChartError) -> ChartError:
        """What a browser could not draw, named as Python names it, as an
        export's failure is (``line stroke_width: ...``)."""
        return in_python(error, self._marks)

    def mark_ids(self) -> set[str]:
        """The ids of the marks the chart draws now."""
        return {mark["id"] for mark in self._marks if isinstance(mark.get("id"), str)}

    def numbering(self) -> dict[str, tuple[int, np.ndarray | None]]:
        """How each table's rows are numbered now, for `follow`: the rows
        dropped from its front since it was replaced, and an ordered table's
        identities."""
        return {name: (self.dropped[name], self.ordinals.get(name)) for name in self._tables}

    def follow(
        self, name: str, rows: np.ndarray, before: tuple[int, np.ndarray | None]
    ) -> np.ndarray:
        """Where the rows at positions `rows`, as the table was numbered
        `before`, are now; rows dropped since are gone."""
        dropped, ordinals = before
        if ordinals is None or name not in self.ordinals:
            shifted = rows - (self.dropped[name] - dropped)
            return shifted[shifted >= 0]
        return self.positions(name, ordinals[rows])

    def positions(self, name: str, identities: np.ndarray) -> np.ndarray:
        """The positions now of an ordered table's rows of `identities`,
        ascending; rows dropped since are gone."""
        ordinals = self.ordinals[name]
        if len(ordinals) == 0:
            return np.empty(0, dtype=np.int64)
        index = np.argsort(ordinals)
        known = ordinals[index]
        at = np.minimum(np.searchsorted(known, identities), len(known) - 1)
        return np.sort(index[at[known[at] == identities]])

    def update(self, changes: Mapping[str, Any]) -> Message | None:
        """Changes chart options; the message holds the changed spec options, None
        for removed ones. None when nothing changed."""
        unknown = sorted(set(changes) - set(OPTIONS))
        if unknown:
            fixed = {"data", "facet", "facet_columns"} & set(unknown)
            hint = (
                "data and facets cannot change, so make a new chart"
                if fixed
                else f"the options are {', '.join(OPTIONS)}"
            )
            raise UnknownOption(
                f"widget.update: unknown chart option {', '.join(map(repr, unknown))}; {hint}"
            )
        settings = {**self._settings, **changes}
        # Checked before anything changes, as the chart checks it when made.
        check_layout_options(settings, self._layouts, self._subplots)
        options = self._spec_options(settings)
        if "y_axes" in changes:
            self._check_axes(options)
        if "limits" in changes or "y_axes" in changes:
            check_axis_limits(options, self._layout.get("panels", ()), "widget.update")
        if "fields" in changes:
            self._check_links(settings)
        if "clickable" in changes:
            self._check_clickable(settings)
        changed = self._changed_options(options)
        self._settings, self._options = settings, options
        self.overrides.update(changes)
        return ({"type": "options", "options": changed}, []) if changed else None

    def _check_axes(self, options: Mapping[str, Any]) -> None:
        """Refuses value axes (`options`' ``yAxes``) that leave a mark, or a
        subplot's own settings, on a value axis they do not declare: updates
        change the declarations, never the marks and subplots naming them."""
        declared = [axis["name"] for axis in options.get("yAxes") or ()]
        fix = "keep it in y_axes, or make a new chart"
        for i, mark in enumerate(self._marks):
            problem = _mark_axis_problem(mark.get("axis"), declared)
            if problem:
                raise ChartError(
                    f"widget.update y_axes: the {_method(mark['type'])} at marks[{i}] is on "
                    f"value axis {shown(mark['axis'])}, which these y_axes do not declare; {fix}",
                    code=problem[0],
                    path="y_axes",
                    mark=mark.get("id", i),
                )
        for i, panel in enumerate(self._layout.get("panels") or ()):
            for name in panel.get("yAxes") or {}:
                if name not in declared:
                    raise ChartError(
                        f"widget.update y_axes: panels[{i}] sets value axis {shown(name)}, which "
                        f"these y_axes do not declare; {fix}",
                        code="unknown-reference",
                        path="y_axes",
                    )

    def _check_links(self, settings: dict[str, Any]) -> None:
        """Refuses displays whose links read columns the chart did not send:
        a live chart's tables hold only those, as their rows were sent, and
        derived tables compute theirs from them. What the new displays add
        is judged against the same chart's columns before them, which marks
        added to it after the widget was made do not change."""
        before = self._sent_fields(self._settings)
        sent = located("fields", lambda: self._sent_fields(settings))
        for name, (_, fields) in sent.items():
            added = fields - before.get(name, (0, fields))[1]
            missing = sorted(added - set(self._tables.get(name, added)))
            if missing:
                raise ChartError(
                    f"widget.update fields: a link reads column {missing[0]!r}, which the chart "
                    "did not send; give the chart these fields when it is made",
                    path="fields",
                )

    def _check_clickable(self, settings: dict[str, Any]) -> None:
        """Refuses rules naming marks this chart has not, and conditions the
        chart would refuse or reading columns it did not send: its tables in
        the browser hold only those, as their rows were sent, and derived
        tables compute theirs from them."""
        marks = [(spec, spec.get("data"), spec.get("nodes")) for spec in self._marks]
        rules = settings.get("clickable")
        for name, where, role in clickable_reads(rules, marks, "widget.update clickable"):
            source, fields, columns = self._trace(name, _fields_of(where))
            missing = sorted(fields - set(self._tables.get(source, ())))
            if missing:
                raise ChartError(
                    f"widget.update clickable: where reads column {missing[0]!r}, which the "
                    "chart did not send; give the chart this clickable when it is made",
                    code="unknown-field",
                    path=role.path,
                )
            check_where(where, columns, role)

    def update_rule(self, id: Any, x: Any, y: Any) -> Message:
        """Moves the rule of id `id` to `x` or `y`, along the axis it stands
        on; the message carries the mark's index and its new place."""
        name = "widget.update_rule"
        places = {
            axis: constant(value, f"{name} {axis}")
            for axis, value in (("x", x), ("y", y))
            if value is not None
        }
        if not places:
            raise ChartError(f"{name}: expected x or y, the axis the rule stands on; give one")
        if len(places) == 2:
            raise ChartError(f"{name} x: a rule stands on x or on y; give one of them")
        rules = [
            index
            for index, mark in enumerate(self._marks)
            if mark["type"] == "rule" and mark.get("id") == id
        ]
        if not isinstance(id, str) or not rules:
            ids = [mark["id"] for mark in self._marks if mark["type"] == "rule" and "id" in mark]
            known = ", ".join(shown(i) for i in ids) or "none"
            raise ChartError(
                f"{name} id: {shown(id)} is no rule's id; the rules with ids are {known}"
            )
        index = rules[0]
        mark = self._marks[index]
        [(axis, place)] = places.items()
        if axis not in mark:
            raise ChartError(
                f"{name} {axis}: rule {shown(id)} stands on {'y' if axis == 'x' else 'x'}; "
                f"give {'y' if axis == 'x' else 'x'}"
            )
        if not _movable(mark, axis):
            raise ChartError(
                f"{name} id: rule {shown(id)} stands at a column or a share of the plot; "
                "move a rule at a number or a datetime"
            )
        self._marks[index] = {**mark, axis: place}
        self.rules[id] = (axis, place)
        return ({"type": "rule", "mark": index, "axis": axis, "value": place}, [])

    def _spec_options(self, settings: dict[str, Any]) -> dict[str, Any]:
        """The spec options of `settings`, with the panels' legends after their guides."""
        options = spec_options(settings, self._name_of)
        if self._panel_guides:
            guides = [*(options.get("guides") or []), *self._panel_guides]
            options = {**options, "guides": guides}
        return native(options)

    def _changed_options(self, options: Mapping[str, Any]) -> dict[str, Any]:
        """The spec options that differ from this chart's, None for removed ones."""
        return {
            key: options.get(key)
            for key in sorted(set(options) | set(self._options))
            if options.get(key) != self._options.get(key)
        }

    def drawn_alike(self, other: LiveChart) -> bool:
        """Whether `other`, the same chart made again from other data, has
        this chart's marks, layout, and tables' columns, so that its tables
        can replace these in place (see `adopt`). Matrices are sent whole:
        replacing a table's rows in place would leave its coordinates' pairs."""
        return (
            not self._matrices
            and not other._matrices
            and self._layout == other._layout
            and self._marks == other._marks
            and self._derived == other._derived
            and self._row_selection == other._row_selection
            and {name: list(columns) for name, columns in self._tables.items()}
            == {name: list(columns) for name, columns in other._tables.items()}
        )

    def adopt(self, other: LiveChart) -> Message | None:
        """Takes the tables and options of `other`, drawn alike: the message
        replaces the tables that changed and the options, at once (None
        when nothing did)."""
        buffers: list[bytes] = []
        tables = {
            name: columns_spec(columns, buffers)
            for name, columns in other._tables.items()
            if not _same_columns(columns, self._tables[name])
        }
        changed = self._changed_options(other._options)
        for name in tables:
            # The browser resets the table: rows are numbered from its first again.
            self.dropped[name] = 0
            self.generation[name] += 1
        # A time column of missing values alone stays of the kind it was, as the browser's does.
        for name in tables:
            for field, column in other._tables[name].items():
                held = self._tables[name].get(field)
                if column.kind == "time" and column.naive is None and held is not None:
                    other._tables[name][field] = replace(column, naive=held.naive)
        self._tables = {**self._tables, **{name: other._tables[name] for name in tables}}
        self._settings, self._options = other._settings, other._options
        self._sources, self._default = other._sources, other._default
        # Field displays' Match(table=) names the data drawn now.
        self._name_of = other._name_of
        self._sent_fields = other._sent_fields
        self._trace = other._trace
        if not tables and not changed:
            return None
        return {"type": "tables", "tables": tables, "options": changed}, buffers

    def _table_name(self, data: Any, method: str) -> str:
        """The table `data` names, for `method` (as messages name it): not a
        matrix, whose rows are its coordinates' pairs, nor the data of
        express plots drawn in panels, which do not follow it."""
        name = self._named(data, method)
        if name in self._matrices:
            raise ChartError(
                f"{method} data: a matrix (hg.matrix) changes whole; make a new chart with "
                "its new values"
            )
        if name in self._computed_from:
            raise ChartError(
                f"{method} data: the express plots in panels {self._plots} computed what they "
                "draw from these rows when they were drawn, and would not follow new ones; "
                "make the chart again from the new data"
            )
        return name

    def _named(self, data: Any, method: str) -> str:
        """The table `data` names, for `method` (as messages name it)."""
        if data is None:
            if self._default is None:
                raise ChartError(
                    f"{method} data: the chart has no data of its own; pass data= to choose a table"
                )
            name = self._default
        else:
            found = next((name for source, name in self._sources if source is data), None)
            if found is None:
                raise ChartError(
                    f"{method} data: expected the object passed to the chart or to one of its marks"
                )
            name = found
        if name in self._derived:
            raise ChartError(
                f"{method} data: a derived table follows its source; pass the source's data"
            )
        if name not in self._tables:
            raise ChartError(f"{method} data: no mark of the chart reads its columns")
        return name

    def _source_of(self, name: str) -> Any:
        """The object given to the chart or a mark as the table named `name`."""
        return next(source for source, table in self._sources if table == name)

    def _joins_of(self, data: Any) -> list[tuple[Any, str, Any]]:
        """The joined maps made from `data`, one per table of features."""
        return [join for join in self._joins if join[0] is data]

    def _sources_read(self, data: Any) -> bool:
        """Whether a mark reads the columns of `data` itself."""
        return any(source is data and name in self._tables for source, name in self._sources)

    def _batch(self, name: str, rows: Any, method: str, table: Any = None) -> dict[str, Column]:
        """The table's columns from `rows` (or `table`, rows already read), converted
        to the kinds the table holds, for `method` (as messages name it)."""
        if table is None:
            table = _rows_table(rows)
        return _read_rows(table, self._tables[name], method, "the chart reads")


def _movable(mark: Mapping[str, Any], axis: str) -> bool:
    """Whether the rule spec `mark` stands at a number (or a time) on
    `axis`: one ``update_rule`` moves."""
    return "data" not in mark and is_constant(mark.get(axis))


class ExpressData:
    """The rows an express chart's function computes from, as a live chart
    keeps them: the columns the call read, copied when the widget is made
    (so later changes to the caller's dataframe are not taken), and the
    call, with the chart it made last (whose added marks a new chart keeps)."""

    def __init__(self, chart: Chart, call: Call) -> None:
        self.chart, self.call = chart, call
        table = Table(call.data)
        self.columns = {
            name: _copied(table.column(name)) for name in table.names if name in call.read
        }

    def appended(self, rows: Any, max_rows: int | None) -> dict[str, Column]:
        """The columns with `rows` after them, the oldest beyond `max_rows` dropped."""
        _check_max_rows(max_rows)
        batch = self._batch(rows, "widget.append")
        return {
            field: _last(_concatenate(column, _last(batch[field], max_rows)), max_rows)
            for field, column in self.columns.items()
        }

    def replaced(self, rows: Any) -> dict[str, Column]:
        return self._batch(rows, "widget.replace")

    def make(self, columns: dict[str, Column]) -> Chart:
        """The chart made again from `columns`; nothing changes until `keep`."""
        return remake(self.chart, self.call, columns)

    def keep(self, columns: dict[str, Column], chart: Chart) -> None:
        call = call_of(chart)
        assert call is not None
        self.columns, self.chart, self.call = columns, chart, call

    def _batch(self, rows: Any, method: str) -> dict[str, Column]:
        reads = f"the {self.call.function.__name__} chart is computed from"
        return _read_rows(_rows_table(rows), self.columns, method, reads)


def _copied(column: Column) -> Column:
    return _decided(column.holding(column.values.copy()))


def _same_columns(a: Mapping[str, Column], b: Mapping[str, Column]) -> bool:
    """Whether two tables hold the same values."""
    return all(
        a[name].kind == b[name].kind
        and a[name].naive == b[name].naive
        and a[name].dictionary == b[name].dictionary
        and a[name].values.dtype == b[name].values.dtype
        and np.array_equal(a[name].values, b[name].values, equal_nan=a[name].kind != "category")
        for name in a
    )


def _check_max_rows(max_rows: int | None) -> None:
    if max_rows is not None and not (
        isinstance(max_rows, int) and not isinstance(max_rows, bool) and max_rows >= 1
    ):
        raise ChartError(
            "widget.append max_rows: expected a whole number of at least 1; "
            f"received {shown(max_rows)}"
        )


def _unseeded(rows: Any) -> Any:
    """A spec's row selection without its bindings' starting selections."""
    if rows is None:
        return None

    def one(binding: dict[str, Any]) -> dict[str, Any]:
        return {key: value for key, value in binding.items() if key != "selection"}

    return [one(binding) for binding in rows] if isinstance(rows, list) else one(rows)


def check_live_rows(chart: Chart) -> None:
    """Live charts report rows by position in data Python holds: a derived
    table's rows are computed in the browser."""
    derived = {table_name(index) for index in chart._derived}
    for spec in bound_tables(chart._spec_options().get("rowSelection")):
        if spec["data"] in derived:
            raise ChartError(
                "SelectionBinding data: live charts report rows of data Python holds, and a "
                "derived table's rows are computed in the browser; bind the table it derives from"
            )


#: The marks whose states `LiveChart.state_panels` lists, by event.
_STATE_MARKS = {
    "camera": ("point3d", "line3d", "surface"),
    "drill": TREE_MARKS,
    "itemMove": ("graph",),
    "viewport": ("geoshape", "geopoint", "graph"),
}


def _rows_table(rows: Any) -> Table:
    """The table of rows a widget is given: a table, or one row as a
    mapping of single values; refused at ``rows``."""
    if isinstance(rows, Mapping) and all(_single(value) for value in rows.values()):
        rows = {field: [value] for field, value in rows.items()}
    return located("rows", lambda: Table(rows))


def _single(value: Any) -> bool:
    """Whether a row's value is one value, not a column of them."""
    if isinstance(value, (str, bytes)):
        return True
    if isinstance(value, (Sequence, Mapping, set, frozenset)):
        return False
    try:
        return bool(np.ndim(value) == 0)
    except ValueError:
        return False  # ragged lists are no single value


def _read_rows(
    table: Table, current: Mapping[str, Column], method: str, reads: str
) -> dict[str, Column]:
    """The columns of `current` from the rows given, as the kinds they are now;
    `reads` says what reads them ("the chart reads")."""
    missing = [field for field in current if field not in table.names]
    if missing:
        raise ChartError(
            f"{method} rows: no column {', '.join(map(repr, missing))}; "
            f"{reads} {', '.join(map(repr, current))}",
            code="unknown-field",
            path="rows",
        )
    return {
        field: _as_kind(_read_column(table, field, method), column, field, method)
        for field, column in current.items()
    }


def _read_column(table: Table, field: str, method: str) -> Column:
    """A column of the rows given, its refusal at ``rows`` and the column."""
    try:
        return table.column(field)
    except ChartError as error:
        problem = str(error).removeprefix(f"Column {field!r}: ")
        raise ChartError(
            f"{method} rows: column {field!r}: {problem}",
            code=error.code,
            path=key_path("rows", field),
        ) from error.__cause__


def _length(columns: dict[str, Column]) -> int:
    return len(next(iter(columns.values())))


def _as_kind(column: Column, current: Column, field: str, method: str) -> Column:
    """`column` as the kind of `current`; numbers keep the table's precision."""
    if column.kind != current.kind:
        # A column of missing values converts as numbers but fits any kind.
        if column.kind == "number" and np.isnan(column.values).all():
            if current.kind == "category":
                return Column("category", np.full(len(column), -1, dtype="<i4"))
            if current.kind == "geometry":
                codes, shapes = _geo.pack([None] * len(column))
                return Column("geometry", codes, shapes=shapes)
            return current.holding(column.values.astype("<f8"))
        raise ChartError(
            f"{method} rows: column {field!r} holds {column.kind} values; "
            f"expected {current.kind} values, as the chart's column holds"
            + (UNTYPED if column.kind == "category" and current.untyped else ""),
            path=key_path("rows", field),
        )
    if column.kind in ("category", "geometry"):
        return column
    column = column.holding(column.values.astype(current.values.dtype, copy=False))
    if column.kind != "time":
        return column
    # Missing times fit either kind; a column that has held none yet takes either.
    column = _decided(column)
    if column.naive is None or np.isnan(column.values).all():
        return replace(column, naive=current.naive)
    if current.naive is not None and column.naive != current.naive:
        given, held = ("without", "with") if column.naive else ("with", "without")
        raise ChartError(
            f"{method} rows: column {field!r} holds times {given} a time zone; "
            f"expected times {held} one, as the chart's column holds",
            path=key_path("rows", field),
        )
    return column


def _decided(column: Column) -> Column:
    """A time column as the browser's table holds it: of times with a zone
    once it has one, or of none yet (``naive`` None)."""
    if column.kind == "time" and column.naive is False and np.isnan(column.values).all():
        return replace(column, naive=None)
    return column


def _concatenate(current: Column, new: Column) -> Column:
    if current.kind != "category":
        values = np.concatenate([current.values, new.values])
        return replace(current, values=values, naive=new.naive)
    # New labels join the dictionary in the order rows first use them, as the
    # browser's table adds them, so a browser that loads this state later
    # orders categories (and so bands and colors) the same way. Labels no
    # row uses are left out, as the browser never sees them. Only the batch's
    # labels are looked up: a column of ids has one for every row.
    given = set(new.dictionary)
    lookup = {}
    if not given.isdisjoint(current.dictionary):
        lookup = {label: i for i, label in enumerate(current.dictionary) if label in given}
    added: list[str] = []
    remap = np.full(len(new.dictionary) + 1, -1, dtype="<i4")  # code -1 indexes the last slot
    present = new.values[new.values >= 0]
    _, first = np.unique(present, return_index=True)
    for code in present[np.sort(first)]:
        label = new.dictionary[code]
        if label not in lookup:
            lookup[label] = len(current.dictionary) + len(added)
            added.append(label)
        remap[code] = lookup[label]
    return Column(
        "category",
        np.concatenate([current.values, remap[new.values]]),
        (*current.dictionary, *added) if added else current.dictionary,
    )


def _compacted(column: Column) -> Column:
    """`column` without the labels its rows no longer use, once most are not,
    as the browser's table lets them go when rows drop: a rolling window of
    ids would otherwise keep every one it ever held."""
    if column.kind != "category" or len(column.dictionary) <= 2 * len(column) + 64:
        return column
    held = np.unique(column.values[column.values >= 0])
    remap = np.full(len(column.dictionary) + 1, -1, dtype="<i4")
    remap[held] = np.arange(len(held), dtype="<i4")
    return Column("category", remap[column.values], tuple(column.dictionary[i] for i in held))


def _window(columns: dict[str, Column], count: int | None) -> dict[str, Column]:
    """The last `count` rows of `columns`, without labels only the others
    used; every row for None."""
    if count is None or _length(columns) <= count:
        return columns
    return {field: _compacted(_last(column, count)) for field, column in columns.items()}


def _last(column: Column, count: int | None) -> Column:
    """`column`'s last `count` rows; every row for None."""
    if count is None or len(column) <= count:
        return column
    return column.holding(column.values[-count:])


def _taken(column: Column, order: np.ndarray | slice) -> Column:
    """`column`'s rows at `order`, in turn (a slice takes a view of them)."""
    return column.holding(column.values[order])
