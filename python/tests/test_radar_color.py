"""A radar's named polygon reads the color scale, with a constant paint override."""

import json
import re

import pytest

import herceg as hg
from herceg._render import svg

DATA = {"skill": ["a", "b", "c"], "score": [1, 2, 3]}
SCALE = {
    "color": hg.OrdinalScale(
        domain=["score", "Overall"], map={"score": "#111111", "Overall": "#222222"}
    )
}


@pytest.mark.parametrize("helper", [False, True])
@pytest.mark.parametrize("label,paint", [(None, "#111111"), ("Overall", "#222222")])
def test_radar_named_scale_and_constant_round_trip(helper, label, paint):
    def make(color=None):
        if helper:
            return hg.radar(
                DATA, "skill", "score", label=label, color=color, scales=SCALE, legend=True
            )
        return hg.Chart(DATA, scales=SCALE, legend=True).radar(
            "skill", "score", label=label, color=color
        )

    def normalized(output):
        return re.sub(r"herceg-svg-\d+", "herceg-svg", output)

    chart = make()
    spec, buffers = chart.to_spec()
    assert spec["marks"][0].get("label") == label
    assert f'fill="{paint}" fill-opacity="0.15"' in chart.to_svg()
    assert normalized(svg(json.loads(json.dumps(spec)), buffers)) == normalized(chart.to_svg())
    constant = make("#abcdef")
    spec, buffers = constant.to_spec()
    assert spec["marks"][0]["color"] == "#abcdef"
    assert 'fill="#abcdef" fill-opacity="0.15"' in constant.to_svg()
    assert normalized(svg(json.loads(json.dumps(spec)), buffers)) == normalized(constant.to_svg())


def test_radar_constant_without_scale_and_wide_name():
    assert 'fill="#111111"' in hg.radar(DATA, "skill", "score", color="#111111").to_svg()
    wide = {"a": [1], "b": [2], "c": [3]}
    chart = hg.radar(
        wide,
        fields=["a", "b", "c"],
        scales={"color": hg.OrdinalScale(domain=["Value"], map={"Value": "#111111"})},
    )
    assert 'fill="#111111" fill-opacity="0.15"' in chart.to_svg()
    with pytest.raises(hg.ChartError, match="color"):
        hg.radar(DATA, "skill", "score", color=5)
