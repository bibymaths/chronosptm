"""The docs and the atlas share one Pages site: the atlas app is deployed at /atlas/ (docs-deploy.yml). A docs page
built at that path would be overwritten by the app and listed in the docs' sitemap, so the docs' instant navigation
would swap the app's HTML into a docs page, where the app's Content-Security-Policy blocks the docs' inline script and
the atlas renders only after a reload. No docs page may sit at /atlas/, and the Atlas tab opens the app itself."""
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _nav_targets(items):
    for item in items:
        for value in item.values():
            if isinstance(value, list):
                yield from _nav_targets(value)
            else:
                yield value


def test_no_docs_page_at_the_atlas_path():
    assert not (ROOT / "docs" / "atlas" / "index.md").exists()
    assert not (ROOT / "docs" / "atlas" / "README.md").exists()


def test_the_atlas_tab_opens_the_app_as_a_full_page():
    config = tomllib.loads((ROOT / "zensical.toml").read_text())["project"]
    atlas = next(item["Atlas"] for item in config["nav"] if "Atlas" in item)
    first = next(iter(atlas[0].values()))
    assert first == config["site_url"] + "atlas/"
    assert "atlas/index.md" not in set(_nav_targets(config["nav"]))
