"""Refuses to build a package without herceg's JavaScript bundles and spec schema.

They are build outputs (`npm run build:python`), not tracked by git; a
package built without them would install but fail to render.
"""

import json
from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface

BUNDLES = (
    "page/loader.js",
    "herceg-static.js",
    "herceg-widget.js",
    "page/manifest.json",
    "spec.schema.json",
)


class BundleCheck(BuildHookInterface):
    PLUGIN_NAME = "custom"

    def initialize(self, version: str, build_data: dict) -> None:
        static = Path(self.root) / "src" / "herceg" / "static"
        missing = [name for name in BUNDLES if not (static / name).is_file()]
        # The web assets: their manifest and every file it lists.
        manifest = static / "web" / "manifest.json"
        if manifest.is_file():
            listed = json.loads(manifest.read_text(encoding="utf-8"))["files"]
            missing += [f"web/{name}" for name in listed if not (static / "web" / name).is_file()]
        else:
            missing.append("web/manifest.json")
        # What HTML output embeds: a pack for each family its manifest names, and two more.
        manifest = static / "page" / "manifest.json"
        if manifest.is_file():
            needs = json.loads(manifest.read_text(encoding="utf-8"))
            packs = {"base", "later", *needs["marks"].values(), *needs["features"]}
            names = [f"page/{pack}.js.gz" for pack in sorted(packs)]
            missing += [name for name in names if not (static / name).is_file()]
        if len(list((static / "streamlit").glob("herceg-*.js"))) != 1:
            missing.append("streamlit/herceg-*.js (one file)")
        if missing:
            raise RuntimeError(
                f"Missing {', '.join(missing)} in {static}. Run `npm run build:python` "
                "from the repository root before building the Python package."
            )
