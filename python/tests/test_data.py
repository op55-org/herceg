import datetime as dt
import decimal

import numpy as np
import pandas as pd
import polars as pl
import pyarrow as pa
import pytest

import herceg as hg
import herceg.express as hx
from herceg._data import Table, convert

JAN_1 = 1_767_225_600_000  # 2026-01-01T00:00:00Z in epoch milliseconds


def to_columns(data):
    table = Table(data)
    return {name: table.column(name) for name in table.names}


def test_numbers_become_float64_with_nan_for_missing():
    column = convert([1, None, 3.5])
    assert column.kind == "number"
    assert column.values.dtype == np.dtype("<f8")
    assert np.isnan(column.values[1]) and column.values[2] == 3.5


def test_float32_stays_float32():
    column = convert(np.array([1.5, 2.5], dtype=np.float32))
    assert column.values.dtype == np.dtype("<f4")


def test_strings_become_dictionary_codes_in_order_of_appearance():
    column = convert(["web", None, "db", "web"])
    assert column.kind == "category"
    assert column.dictionary == ("web", "db")
    assert column.values.tolist() == [0, -1, 1, 0]
    assert column.values.dtype == np.dtype("<i4")


def test_datetimes_become_epoch_milliseconds():
    naive = convert([dt.datetime(2026, 1, 1), None])
    assert naive.kind == "time"
    assert naive.values[0] == JAN_1 and np.isnan(naive.values[1])
    aware = convert([dt.datetime(2026, 1, 1, 1, tzinfo=dt.timezone(dt.timedelta(hours=1)))])
    assert aware.values[0] == JAN_1
    assert convert(np.array(["2026-01-01", "NaT"], dtype="datetime64[ms]")).values[0] == JAN_1


def test_times_without_a_zone_say_so_whatever_holds_them():
    day, moment = dt.date(2026, 1, 1), dt.datetime(2026, 1, 1)
    aware = moment.replace(tzinfo=dt.UTC)
    stamps = pd.Series(pd.to_datetime(["2026-01-01", None]))
    for values in (
        [day, None],
        [moment, None],
        [moment, day],
        [pd.Timestamp(moment), pd.NaT],
        np.array(["2026-01-01"], dtype="datetime64[D]"),
        stamps,
        stamps.astype("datetime64[s]"),
        stamps.astype(pd.ArrowDtype(pa.timestamp("us"))),
        pl.Series([day]),
        pl.Series([moment]),
        pa.array([day]),
        pa.array([moment]),
    ):
        column = convert(values)
        assert (column.kind, column.naive, column.values[0]) == ("time", True, JAN_1), values
    for values in (
        [aware, None],
        [pd.Timestamp(aware), pd.NaT],
        stamps.dt.tz_localize("UTC"),
        stamps.astype(pd.ArrowDtype(pa.timestamp("us", tz="UTC"))),
        pl.Series([aware]),
        pa.array([aware]),
    ):
        column = convert(values)
        assert (column.kind, column.naive, column.values[0]) == ("time", False, JAN_1), values
    for mixed in ([moment, aware], [day, None, aware], [pd.Timestamp(moment), pd.Timestamp(aware)]):
        with pytest.raises(TypeError, match="mixes times without a time zone .* and with one"):
            convert(mixed)


def test_specs_mark_times_without_a_zone():
    moments = [dt.datetime(2026, 1, 1, 9), dt.datetime(2026, 1, 2, 9)]
    data = {"day": moments, "at": [m.replace(tzinfo=dt.UTC) for m in moments], "v": [1, 2]}
    chart = hg.Chart(data).line(x="day", y="v").line(x="at", y="v")
    (table,) = chart.to_spec()[0]["data"].values()
    assert table["columns"]["day"]["naive"] is True
    assert "naive" not in table["columns"]["at"]
    # Express functions' own tables keep it, estimated or taken as they are.
    for estimator in ("mean", None):
        chart = hx.lineplot(data, x="day", y="v", estimator=estimator, errorbar=None)
        (table, *_) = chart.to_spec()[0]["data"].values()
        assert table["columns"]["day"]["naive"] is True


def test_pandas_columns():
    frame = pd.DataFrame(
        {
            "t": pd.to_datetime(["2026-01-01", None]).tz_localize("UTC"),
            "v": pd.array([1, None], dtype="Int64"),
            "host": pd.Categorical(["b", None], categories=["a", "b"]),
            "name": ["x", None],
            "ok": [True, False],
        }
    )
    columns = to_columns(frame)
    assert columns["t"].kind == "time" and columns["t"].values[0] == JAN_1
    assert np.isnan(columns["v"].values[1])
    assert columns["host"].dictionary == ("a", "b") and columns["host"].values.tolist() == [1, -1]
    assert columns["name"].kind == "category" and columns["name"].values.tolist() == [0, -1]
    assert columns["ok"].values.tolist() == [1.0, 0.0]


def test_polars_columns():
    frame = pl.DataFrame(
        {
            "t": pl.Series([dt.datetime(2026, 1, 1), None]).dt.replace_time_zone("UTC"),
            "v": [1, None],
            "host": pl.Series(["b", None], dtype=pl.Categorical),
            "name": ["x", "y"],
        }
    )
    columns = to_columns(frame)
    assert columns["t"].values[0] == JAN_1 and np.isnan(columns["t"].values[1])
    assert np.isnan(columns["v"].values[1])
    host = columns["host"]
    assert (
        host.kind == "category" and host.values[1] == -1 and host.dictionary[host.values[0]] == "b"
    )
    assert columns["name"].kind == "category"


def test_arrow_columns():
    table = pa.table(
        {
            "t": pa.array([JAN_1, None], type=pa.timestamp("ms", tz="UTC")),
            "d": pa.array([dt.date(2026, 1, 1)], type=pa.date32()).take([0, 0]),
            "v": pa.array([1, None], type=pa.int64()),
            "host": pa.array(["b", None]).dictionary_encode(),
            "name": pa.array(["x", "x"]),
        }
    )
    columns = to_columns(table)
    assert columns["t"].values[0] == JAN_1 and np.isnan(columns["t"].values[1])
    assert columns["d"].values.tolist() == [JAN_1, JAN_1]
    assert np.isnan(columns["v"].values[1])
    assert columns["host"].values.tolist() == [0, -1] and columns["host"].dictionary == ("b",)
    assert columns["name"].dictionary == ("x",)


def test_records_and_mappings():
    columns = to_columns([{"x": 1, "y": "a"}, {"x": 2}])
    assert columns["x"].values.tolist() == [1.0, 2.0]
    assert columns["y"].values.tolist() == [0, -1]
    assert to_columns({"x": np.arange(3)})["x"].values.tolist() == [0.0, 1.0, 2.0]


def test_unsupported_input_is_explained():
    with pytest.raises(hg.ChartError, match="data: expected a pandas, Polars, or PyArrow table"):
        to_columns(42)
    with pytest.raises(hg.ChartError, match="data: an empty list names no columns; give them"):
        to_columns([])
    with pytest.raises(ValueError, match="one-dimensional"):
        convert(np.zeros((2, 2)))


def test_timestamps_keep_their_precision_and_range():
    for unit, value, expected in [
        ("s", 1_767_225_600, JAN_1),
        ("ms", JAN_1, JAN_1),
        ("us", JAN_1 * 1000 + 123, JAN_1 + 0.123),
        ("ns", JAN_1 * 1_000_000 + 123_456, JAN_1 + 0.123456),
        ("us", -1_500, -1.5),
    ]:
        column = convert(pa.array([value, None], type=pa.timestamp(unit, tz="UTC")))
        # Epoch milliseconds as float64 resolve about 0.25 µs near 2026.
        assert column.values[0] == pytest.approx(expected, abs=1e-3)
        assert np.isnan(column.values[1])
    far = convert(np.array(["1500-01-01", "2500-01-01"], dtype="datetime64[D]"))
    assert far.values.tolist() == [
        (dt.date(1500, 1, 1) - dt.date(1970, 1, 1)).days * 86_400_000,
        (dt.date(2500, 1, 1) - dt.date(1970, 1, 1)).days * 86_400_000,
    ]
    fractional = pl.Series([dt.datetime(2026, 1, 1, 0, 0, 0, 500)], dtype=pl.Datetime("us"))
    assert convert(fractional).values[0] == JAN_1 + 0.5


def test_object_columns_are_inferred_not_stringified():
    frame = pd.DataFrame(
        {
            "day": pd.Series([dt.date(2026, 1, 1), None], dtype=object),
            "count": pd.Series([1, 2.5], dtype=object),
            "missing": pd.Series([pd.NA, "a", np.nan], dtype=object)[:2],
        }
    )
    columns = to_columns(frame)
    assert columns["day"].kind == "time" and columns["day"].values[0] == JAN_1
    assert columns["count"].kind == "number"
    assert columns["missing"].values.tolist() == [-1, 0]
    with pytest.raises(hg.ChartError, match="Column 'mixed': the column mixes number and text"):
        to_columns({"mixed": ["a", 1]})
    times = convert([pd.NaT, dt.datetime(2026, 1, 1), np.nan])
    assert np.isnan(times.values[0]) and times.values[1] == JAN_1 and np.isnan(times.values[2])


def test_columns_of_one_type_convert_exactly():
    paris = dt.timezone(dt.timedelta(hours=1))
    before = dt.datetime(1969, 12, 31, 23, 59, 59, 500_000)
    for values, expected in (
        ([before, None, dt.datetime(2024, 3, 3, 1, 2, 3, 123_457)], [-500, 1709427723123.457]),
        (
            [dt.datetime(2024, 1, 1, tzinfo=dt.UTC), None, dt.datetime(2024, 1, 1, tzinfo=paris)],
            [1704067200000, 1704063600000],
        ),
        ([dt.date(1, 1, 1), None, dt.date(9999, 12, 31)], [-62135596800000, 253402214400000]),
        ([True, None, 2**53], [1, 2**53]),
    ):
        first, missing, last = convert(values).values.tolist()
        assert [first, last] == expected and np.isnan(missing)
    # Text beside NaN is text with a value missing; beside a number, a mix.
    text = convert(["b", float("nan"), "a", None, float("nan"), "b"])
    assert text.values.tolist() == [0, -1, 1, -1, -1, 0] and text.dictionary == ("b", "a")
    with pytest.raises(TypeError, match="mixes number and text values"):
        convert(["b", 1.0])


class Label(str):
    """Text of a type of its own."""


class Rank(int):
    """An integer that does not say which is larger."""

    def __lt__(self, other):
        return False

    __gt__ = __lt__


def test_columns_of_awkward_values_convert_as_one_by_one():
    utc, new_york = pd.Timestamp("2026-01-01", tz="UTC"), "America/New_York"
    before = pd.Timestamp("1969-12-31 23:59:59.500000001")
    for values, expected in (
        # Numbers, and what NumPy's and pandas' own types leave in lists.
        ([True, np.bool_(False), np.int64(-3), 2.5], [1, 0, -3, 2.5]),
        ([np.uint8(200), None, np.uint8(3)], [200, None, 3]),
        ([pd.NA, 1, np.float32(0.5), pd.NA], [None, 1, 0.5, None]),
        ([pd.NaT, 1.5], [None, 1.5]),
        # Times: to the nanosecond before 1970, zones, units, and
        # years a count of nanoseconds does not reach.
        ([before, None, pd.NaT], [-499.999999, None, None]),
        ([utc, None, utc.tz_convert(new_york)], [JAN_1, None, JAN_1]),
        ([utc, utc.tz_convert(new_york), pd.NA], [JAN_1, JAN_1, None]),
        ([pd.Timestamp("2026-01-01").tz_localize(new_york)], [JAN_1 + 5 * 3_600_000]),
        (
            [pd.Timestamp("9999-12-31"), pd.Timestamp("0001-01-01")],
            [253402214400000, -62135596800000],
        ),
        ([pd.Timestamp("2026-01-01"), dt.date(2026, 1, 1)], [JAN_1, JAN_1]),
        ([np.datetime64("2026-01-01"), np.datetime64("NaT", "D")], [JAN_1, None]),
    ):
        for given in (values, pd.Series(values, dtype=object)):
            found = convert(given).values.tolist()
            assert [None if v != v else v for v in found] == expected, values
    text = convert([pd.NA, Label("b"), "a", "b", pd.NA])
    assert text.values.tolist() == [-1, 0, 1, 0, -1] and text.dictionary == ("b", "a")
    for values, problem in (
        ([1, decimal.Decimal(1)], "received Decimal"),
        ([np.int64(2**53 + 1), None], "2\\*\\*53"),
        ([np.int64(-(2**63))], "2\\*\\*53"),
        ([Rank(1), Rank(2**53 + 1)], "2\\*\\*53"),
        ([np.timedelta64(1, "ns"), np.timedelta64(1, "ms")], "not .datetime.timedelta"),
        ([pd.NA, "a", 1.5], "mixes number and text"),
        ([pd.Timestamp("2026-01-01"), 1], "mixes number and time"),
        ([pd.Timedelta(1, "s")], "received Timedelta"),
    ):
        with pytest.raises((TypeError, ValueError), match=problem):
            convert(values)


def test_arrow_dates_in_pandas_are_times():
    days = [dt.date(1900, 2, 3), None, dt.date(2026, 1, 1)]
    for kind in (pa.date32(), pa.date64()):
        column = convert(pd.Series(days, dtype=pd.ArrowDtype(kind)))
        assert column.kind == "time" and np.isnan(column.values[1])
        assert column.values[[0, 2]].tolist() == [-2_206_137_600_000, JAN_1]
        # Dates of a filter that keeps none, or that are all missing.
        for few in ([], [None]):
            assert convert(pd.Series(few, dtype=pd.ArrowDtype(kind))).kind == "time"


def test_empty_columns_take_their_kind_from_their_type():
    # Nothing says what an empty list or object column holds: numbers, as in JavaScript.
    for untyped in ([], pd.Series([], dtype=object), np.array([], dtype=object), pl.Series([])):
        assert convert(untyped).kind == "number"
    # A string type says text, even with no values or only missing ones. Pandas
    # 3 reads "str" as one; pandas 2 as object, which says nothing.
    named = pd.Series([], dtype="str")
    for text in (
        np.array([], dtype=str),
        pd.Series([], dtype="string"),
        pd.Series([None, None], dtype="string"),
        *([named] if isinstance(named.dtype, pd.StringDtype) else []),
        pl.Series([], dtype=pl.String),
        pa.array([], pa.string()),
        pa.array([None], pa.large_string()),
    ):
        column = convert(text)
        assert column.kind == "category" and column.dictionary == ()
        assert (column.values == -1).all()


def test_missing_and_colliding_category_labels():
    with_null = pa.DictionaryArray.from_arrays(pa.array([0, 1], pa.int32()), pa.array(["a", None]))
    assert convert(with_null).values.tolist() == [0, -1]
    assert convert(with_null).dictionary == ("a",)
    collide = pd.Series(pd.Categorical([1, "1"], categories=[1, "1"]))
    with pytest.raises(ValueError, match="both read as '1'"):
        convert(collide)
    assert np.isnan(convert(pa.nulls(2)).values).all()
    assert np.isnan(convert(pl.Series([None, None])).values).all()


def test_integers_beyond_float64_precision_are_refused():
    assert convert(np.array([2**53], dtype=np.int64)).values[0] == 2**53
    for source in [
        np.array([2**53 + 1], dtype=np.int64),
        np.array([2**63], dtype=np.uint64),
        pd.Series([2**53 + 1, None], dtype="Int64"),
        pl.Series([2**53 + 1]),
        pa.array([-(2**53) - 1]),
        [2**53 + 1],
    ]:
        with pytest.raises(ValueError, match="2\\*\\*53"):
            convert(source)


def test_column_names_must_stay_distinct():
    with pytest.raises(ValueError, match="column names 1 and '1' both read as '1'"):
        to_columns({1: [1], "1": [2]})
    duplicated = pd.DataFrame([[1, 2]], columns=["a", "a"])
    with pytest.raises(ValueError, match="column names 'a' and 'a'"):
        to_columns(duplicated)


def test_float32_survives_byte_order_and_pandas_extension_types():
    assert convert(np.array([1.5], dtype=">f4")).values.dtype == np.dtype("<f4")
    assert convert(pd.Series([1.5, None], dtype="Float32")).values.dtype == np.dtype("<f4")
