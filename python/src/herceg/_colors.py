"""Which strings are colors, as herceg's renderers read them: for checking a
mark's ``color``, which names a column or gives a color, and the colors of a
ramp, as they are added; and colors as hex, for strips of them."""

from __future__ import annotations

import re
from typing import Any

from ._errors import is_finite


def _named(text: str) -> dict[str, str]:
    parts = text.split()
    return {name: f"#{value}" for name, value in zip(parts[::2], parts[1::2], strict=True)}


#: CSS's color names and their hex values, as the engine's scale/css-color.ts lists them.
_NAMED = _named(
    "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff "
    "beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff "
    "blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 "
    "chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c "
    "cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 "
    "darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f "
    "darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f "
    "darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 "
    "darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 "
    "dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff "
    "gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 "
    "greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c "
    "indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 "
    "lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff "
    "lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 "
    "lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa "
    "lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 "
    "lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 "
    "mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db "
    "mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a "
    "mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa "
    "mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 "
    "olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 "
    "palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 "
    "papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 "
    "purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 "
    "saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee "
    "sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 "
    "slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 "
    "thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff "
    "whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32"
)

_HEX = re.compile(r"#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})")
# rgb(), hsl(), and other functions (color-mix(), var()), which SVG passes on.
_FUNCTION = re.compile(r"[a-zA-Z-]+\(.*\)", re.DOTALL)

_NUMBER = r"(?:\d*\.)?\d+(?:e[+-]?\d+)?"
# The engine's ``RAMP_STOP`` (scale/mix.ts).
_RAMP_COLOR = re.compile(
    r"transparent|#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})"
    rf"|rgba?\( *{_NUMBER}(%?)(?:"
    rf"(?: *, *{_NUMBER}\1){{2}}(?: *, *{_NUMBER}%?)?"
    rf"|(?: +{_NUMBER}\1){{2}}(?: */ *{_NUMBER}%?)?"
    r") *\)",
    re.IGNORECASE | re.ASCII,
)
#: What ramps take, in messages.
RAMP_COLORS = 'hex, rgb() such as "rgb(8 48 107 / 50%)", "transparent", or var()'


def is_ramp_color(value: Any) -> bool:
    """Whether ``value`` is a color a ramp takes, or holds a CSS variable, which the page reads."""
    return isinstance(value, str) and bool(
        _RAMP_COLOR.fullmatch(value) or re.search(r"\bvar\(", value)
    )


def is_color(value: str) -> bool:
    """Whether ``value`` is a CSS color: hex, a function such as ``rgb()``, or a name."""
    text = value.strip()
    return (
        bool(_HEX.fullmatch(text) or _FUNCTION.fullmatch(text))
        or text.lower() in _NAMED
        or text.lower() in ("transparent", "currentcolor")
    )


def hex_color(value: Any) -> str | None:
    """``value`` as ``"#rrggbb"``: a hex color (any alpha dropped), a CSS color
    name, or a tuple of red, green, blue (and alpha) from 0 to 1, as Seaborn's
    palettes give them; None for anything else."""
    if isinstance(value, str):
        text = value.strip().lower()
        if text in _NAMED:
            return _NAMED[text]
        if not _HEX.fullmatch(text):
            return None
        digits = text[1:]
        if len(digits) in (3, 4):
            digits = "".join(digit * 2 for digit in digits)
        return f"#{digits[:6]}"
    if (
        isinstance(value, (tuple, list))
        and len(value) in (3, 4)
        and all(is_finite(v) and 0 <= v <= 1 for v in value)
    ):
        return "#" + "".join(f"{round(float(v) * 255):02x}" for v in value[:3])
    return None
