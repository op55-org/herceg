"""Contract tests: ``@pytest.mark.contract("line.z-index.refused.python")``
marks a test proving a contract, by an ID other tooling finds in the run's
JUnit XML (a ``contract`` property). IDs are the engine's (see
docs/contributing.md, "Contracts"): lowercase words joined by dots."""

from __future__ import annotations

import re
from dataclasses import replace

import pytest

CONTRACT_ID = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$")


def pytest_configure(config: pytest.Config) -> None:
    config.addinivalue_line("markers", "contract(id): the test proves the contract id")


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    owners: dict[str, str] = {}
    for item in items:
        for marker in item.iter_markers("contract"):
            (contract,) = marker.args
            if not isinstance(contract, str) or not CONTRACT_ID.match(contract):
                raise pytest.UsageError(
                    f"{item.nodeid}: {contract!r} is not a contract ID; write words.joined.by-dots"
                )
            # A parametrized test proves one contract per case only with an ID per case.
            owner = owners.setdefault(contract, item.nodeid)
            if owner != item.nodeid:
                raise pytest.UsageError(
                    f"{item.nodeid}: contract {contract!r} is proved by {owner}"
                )
            item.user_properties.append(("contract", contract))


@pytest.fixture
def omission_parity(monkeypatch: pytest.MonkeyPatch) -> None:
    """Compares each report ``to_svg(report=True)`` returns at the chart's size
    with ``chart.omissions()`` and with those of SVGs at other sizes: what marks
    leave out depends on neither drawing nor the size drawn at. A size the
    chart refuses (its subplots do not fit) is passed over."""
    import herceg as hg

    to_svg = hg.Chart.to_svg

    def compared(chart: hg.Chart, *args: object, **settings: object) -> object:
        result = to_svg(chart, *args, **settings)  # type: ignore[call-overload]
        if settings.get("report") is not True or settings.get("size") is not None:
            return result
        (report,) = result.reports
        assert chart.omissions() == report
        drawn = 0
        for size in ((60, 40), (160, 120), (2000, 1200)):
            try:
                other = to_svg(chart, size=size, report=True)
            except hg.ChartError as error:
                if error.code == "layout-failed":
                    continue
                raise
            # Size can change which axes and legends fit. All counts and layers stay the same.
            (sized,) = other.reports
            fits = {
                "omitted_axes": report.omitted_axes,
                "omitted_legend": report.omitted_legend,
            }
            assert replace(sized, **fits) == report, f"SVG at {size}"
            drawn += 1
        assert drawn >= 2
        return result

    monkeypatch.setattr(hg.Chart, "to_svg", compared)
