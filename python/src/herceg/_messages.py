"""The words a chart writes itself, as an application gives them."""

from __future__ import annotations

import difflib
import json
import re
from collections.abc import Mapping
from functools import cache
from typing import Any, TypeAlias

from ._errors import Role, listed, shown
from ._render import asset

#: The words a chart writes itself, by name (``hide``, ``legend``): text with
#: its places in braces, or for one with a ``{count}``, a dict of its plural
#: forms.
Messages: TypeAlias = Mapping[str, str | Mapping[str, str]]

_FORMS = ("zero", "one", "two", "few", "many", "other")


@cache
def _places() -> dict[str, list[str]]:
    """Each message's places, as the engine lists them."""
    return {name: places.split() for name, places in json.loads(asset("messages.json")).items()}


def messages_spec(messages: Any) -> dict[str, Any] | None:
    """A chart's ``messages``, checked as the engine checks them."""
    if messages is None:
        return None
    at = Role("Chart messages")
    if not isinstance(messages, Mapping):
        raise at.error(f"expected a dict of texts by name; received {shown(messages)}")
    spec: dict[str, Any] = {}
    for name, message in messages.items():
        if name not in _places():
            close = difflib.get_close_matches(str(name), _places(), n=1, cutoff=0.7)
            meant = f"did you mean {shown(close[0])}?" if close else "remove it"
            raise at.field(str(name)).error(f"no such option; {meant}")
        spec[name] = _message(at.field(name), _places()[name], message)
    return spec


def _message(at: Role, places: list[str], message: Any) -> str | dict[str, str]:
    if not ("count" in places and isinstance(message, Mapping)):
        return _text(at, places, message)
    for form in message:
        if form not in _FORMS:
            raise at.field(str(form)).error(f"no such plural form; use {listed(_FORMS)}")
    if "other" not in message:
        raise at.error('no form "other", which counts of no other form take; add it')
    return {form: _text(at.field(form), places, text) for form, text in message.items()}


def _text(at: Role, places: list[str], text: Any) -> str:
    if not isinstance(text, str):
        forms = " or a dict of its plural forms" if "count" in places else ""
        raise at.error(f"expected text{forms}; received {shown(text)}")
    given = re.findall(r"\{([^{}]*)\}", text)
    for place in places:
        if place not in given:
            raise at.error(f"the text lacks {{{place}}}; put it where it goes")
    for place in given:
        if place not in places:
            use = f"use {', '.join(f'{{{p}}}' for p in places)}" if places else "remove it"
            raise at.error(f"the text has {{{place}}}, which it is not given; {use}")
    if re.search(r"[{}]", re.sub(r"\{[^{}]*\}", "", text)):
        raise at.error("the text has a brace around no place; remove it")
    return str(text)
