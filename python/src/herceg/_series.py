"""Which column splits a line's, area's, or bar's rows into series, as the
engine finds it (``seriesOf`` in packages/herceg/src/marks/mark.ts; both read
the conformance cases in packages/herceg/test/fixtures/series-inference.json)."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any


def series_of(
    color: str | Mapping[str, Any] | None,
    encode: Mapping[str, Any] | None,
    kind: Callable[[str], str | None],
) -> str | None:
    """Without a ``series``, the category column ``color`` names (or
    ``encode``'s color channel's field), whatever else paints the mark,
    unless an identity scale of the channel's own reads it; ``kind`` gives
    a column's kind, or None for a name that is no column."""
    # A point's color may be a channel itself, as encode's is; a list splits no series.
    channel = (encode or {}).get("color", color)
    if isinstance(channel, list):
        return None
    if isinstance(channel, Mapping) and isinstance(channel.get("scale"), Mapping):
        # Colors read as they are (an identity scale) stand for nothing to split by.
        return None
    field = channel.get("field") if isinstance(channel, Mapping) else channel
    return field if field is not None and kind(field) == "category" else None
