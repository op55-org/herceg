"""Draws one of the gallery's Python examples in the light and dark themes
for scripts/generate-gallery.mjs, which runs it in python/'s uv environment:

    python gallery_python.py EXAMPLE.py WIDTH HEIGHT

prints {"light": svg, "dark": svg} as JSON. The example defines
``chart(theme)``, returning the chart drawn in that theme.
"""

import importlib.util
import json
import sys

path, width, height = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
spec = importlib.util.spec_from_file_location("example", path)
assert spec is not None and spec.loader is not None
example = importlib.util.module_from_spec(spec)
spec.loader.exec_module(example)
drawn = {theme: example.chart(theme).to_svg(size=(width, height)) for theme in ("light", "dark")}
print(json.dumps(drawn))
