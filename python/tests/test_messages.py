"""The words a chart writes itself (``messages``), as Python takes them."""

import pytest

import herceg as hg

DATA = {"x": [1, 2], "y": [3, 4]}


def chart(messages, **options):
    return hg.line(DATA, "x", "y", messages=messages, **options)


@pytest.mark.contract("messages.python")
def test_messages_travel_in_the_spec_and_name_the_page():
    rows = {"one": "{count} Zeile", "other": "{count} Zeilen"}
    german = {"chart": "Dia<gramm", "chartSummary": "{kinds}: {count}", "rows": rows}
    drawn = chart(german, locale="de-DE")
    assert drawn.to_spec()[0]["messages"] == german
    page = drawn.to_html()
    assert '<html lang="de-DE">' in page
    assert "<title>Dia&lt;gramm</title>" in page
    # The summary is the chart's own until they give it.
    assert '<html lang="en">' in chart({"chart": "Diagramm"}, locale="de-DE").to_html()


@pytest.mark.parametrize(
    ("messages", "path", "message"),
    [
        ({"hdie": "x"}, "messages.hdie", 'hdie: no such option; did you mean "hide"?'),
        ({"hide": "weg"}, "messages.hide", "hide: the text lacks {name}; put it where it goes"),
        (
            {"legend": "{a}"},
            "messages.legend",
            "legend: the text has {a}, which it is not given; remove it",
        ),
        (
            {"hide": "{name} {größe-1}"},
            "messages.hide",
            "hide: the text has {größe-1}, which it is not given; use {name}",
        ),
        (
            {"hide": "{name} {"},
            "messages.hide",
            "hide: the text has a brace around no place; remove it",
        ),
        ({"hide": 3}, "messages.hide", "hide: expected text; received 3"),
        (
            {"rows": {"uno": "{count}", "other": "{count}"}},
            "messages.rows.uno",
            'rows uno: no such plural form; use "zero", "one", "two", "few", "many", or "other"',
        ),
        (
            {"rows": {"one": "{count}"}},
            "messages.rows",
            'rows: no form "other", which counts of no other form take; add it',
        ),
    ],
)
def test_messages_are_refused_as_the_engine_refuses_them(messages, path, message):
    with pytest.raises(hg.ChartError) as refused:
        chart(messages).to_spec()
    assert str(refused.value) == f"Chart messages {message}"
    assert refused.value.path == path
