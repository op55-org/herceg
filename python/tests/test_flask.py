import gzip
import hashlib

import pytest

import herceg as hg
from herceg import web

pytest.importorskip("flask")

from flask import Flask, render_template_string  # noqa: E402

from herceg.flask import init_app  # noqa: E402


def app(**options):
    flask = Flask(__name__)
    init_app(flask, **options)
    return flask


def test_assets_are_served_cached_for_good():
    client = app().test_client()
    manifest = web.manifest()
    for name in (manifest.entry, *manifest.files):
        response = client.get(f"/_herceg/{name}")
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "public, max-age=31536000, immutable"
        assert response.mimetype == "text/javascript"
        assert response.data == web.asset_path(name).read_bytes()
    for name in ("manifest.json", "../web.py", "%2e%2e/web.py", "missing.js"):
        assert client.get(f"/_herceg/{name}").status_code == 404


def test_assets_are_compressed_for_browsers_that_take_gzip():
    client = app().test_client()
    entry = web.manifest().entry
    plain = web.asset_path(entry).read_bytes()

    def get(accepted, **headers):
        response = client.get(f"/_herceg/{entry}", headers={"Accept-Encoding": accepted, **headers})
        assert response.headers["Vary"] == "Accept-Encoding"
        return response

    packed = get("gzip, br")
    assert packed.headers["Content-Encoding"] == "gzip"
    assert packed.headers["Cache-Control"] == "public, max-age=31536000, immutable"
    assert gzip.decompress(packed.data) == plain
    whole = get("br, gzip;q=0")
    assert "Content-Encoding" not in whole.headers and whole.data == plain
    # Each form is its own to caches, and to clients that ask for the rest of one.
    tag = packed.headers["ETag"]
    assert tag == f'"{hashlib.sha256(packed.data).hexdigest()[:32]}"' != whole.headers["ETag"]
    assert get("gzip", **{"If-None-Match": tag}).status_code == 304
    assert get("br", **{"If-None-Match": tag}).status_code == 200
    part = get("gzip", Range="bytes=10-19", **{"If-Range": tag})
    assert part.status_code == 206 and part.data == packed.data[10:20]


def test_templates_get_the_assets_and_charts():
    flask = app(url_prefix="/static/hg")
    chart = hg.Chart({"x": [1.0, 2.0], "y": [3.0, 4.0]}, title="Latency").line(x="x", y="y")
    page = """{{ herceg_assets(nonce="n0nce") }}
{{ herceg_chart(chart, id="latency", nonce="n0nce") }}
{{ herceg_chart(chart, id="remote", data_url="/latency.bin") }}"""
    with flask.test_request_context("/"):
        out = render_template_string(page, chart=chart)
        assert out == "\n".join(
            [
                web.assets("/static/hg", nonce="n0nce"),
                web.fragment(chart, id="latency", nonce="n0nce"),
                web.fragment(chart, id="remote", data_url="/latency.bin"),
            ]
        )
    # Under an application mounted below the root, the assets' URLs are too.
    with flask.test_request_context("/", base_url="http://example.com/apps/ops/"):
        tags = render_template_string("{{ herceg_assets() }}")
        assert f'src="/apps/ops/static/hg/{web.manifest().entry}"' in tags
