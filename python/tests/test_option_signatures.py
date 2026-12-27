"""The option classes' signatures: every field is keyword-only, but for the
first fields the docs pass by position (``hg.Panel("cloud", camera=...)``),
so that adding or reordering fields never changes what a call means."""

import dataclasses
import inspect

import pytest

import herceg as hg

# The option classes whose first fields are positional, and those fields.
POSITIONAL = {
    "Align": ("group",),
    "AtThresholds": ("field",),
    "BandShare": ("band",),
    "Bandwidth": ("method",),
    "Binding": ("gesture", "action"),
    "Brush": ("shape",),
    "Channels": ("channels",),
    "Clickable": ("mark",),
    "DataPosition": ("value",),
    "Fraction": ("value",),
    "ItemAnchor": ("mark", "item"),
    "ItemCoordinate": ("mark", "item"),
    "Measure": ("measure",),
    "NamedYAxis": ("name",),
    "Panel": ("id",),
    "Pixels": ("value",),
    "SelectionBinding": ("channel",),
    "SyncChannel": ("group",),
    "Title": ("text",),
    "TooltipField": ("field",),
    "Weight": ("value",),
}


def _option_classes() -> dict[str, type]:
    """hg's classes of options of more than one field: its dataclasses but
    the event and state records herceg's decoders make (``_events.py``), the
    omission reports exports make (``_omissions.py``), and the items SVG
    exports list (``_items.py``)."""
    found = {}
    for name in hg.__all__:
        value = getattr(hg, name)
        if not (inspect.isclass(value) and dataclasses.is_dataclass(value)):
            continue
        fields = [field for field in dataclasses.fields(value) if field.init]
        records = ("herceg._events", "herceg._omissions", "herceg._items")
        if value.__module__ not in records and len(fields) > 1:
            found[name] = value
    return found


def test_option_classes_take_keywords_after_their_positional_fields():
    classes = _option_classes()
    assert len(classes) == 99
    positional = {}
    for name, kind in classes.items():
        parameters = inspect.signature(kind).parameters.values()
        named = tuple(p.name for p in parameters if p.kind is p.POSITIONAL_OR_KEYWORD)
        if named:
            positional[name] = named
    assert positional == POSITIONAL


def test_later_fields_refuse_positions():
    with pytest.raises(TypeError, match="positional"):
        hg.Panel("cloud", "Point cloud")  # type: ignore[misc]
    assert hg.Panel("cloud", title="Point cloud").title == "Point cloud"
