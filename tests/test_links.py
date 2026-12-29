import pytest
from fastapi import HTTPException

from app.main import classify_url, is_rolling_tag, release_folder_name, safe_filename, slugify


@pytest.mark.parametrize("url", [
    "godotengine/godot", "https://github.com/godotengine/godot", "github.com/godotengine/godot.git", "http://www.github.com/godotengine/godot/",
    "https://github.com/godotengine/godot/releases/tag/4.0", "https://github.com/godotengine/godot?tab=readme",
])
def test_github_links(url):
    src = classify_url(url)
    assert (src["kind"], src["owner"], src["repo"]) == ("github", "godotengine", "godot")


def test_other_sites_are_saved_as_links():
    src = classify_url("Codeberg.org/forgejo/forgejo/?a=1")
    assert (src["kind"], src["owner"], src["repo"]) == ("link", "codeberg.org", "/forgejo/forgejo?a=1")
    assert src["link_url"].startswith("https://")


@pytest.mark.parametrize("url", ["", "word", "https://github.com/", "https://github.com/godotengine", "two words.com"])
def test_invalid_links(url):
    with pytest.raises(HTTPException):
        classify_url(url)


@pytest.mark.parametrize("name, expected", [
    ("app.zip", "app.zip"), ("../../evil.exe", ".._.._evil.exe"), ("a:b*c?.zip", "a_b_c_.zip"), ("CON.txt", "_CON.txt"), ("..", "x"), ("", "x"),
])
def test_file_names_are_safe_on_windows(name, expected):
    assert safe_filename(name, "x") == expected


def test_folder_names():
    assert slugify("Olá, Mundo! 2") == "ola-mundo-2"
    assert is_rolling_tag("nightly") and not is_rolling_tag("v1.0")
    assert release_folder_name("v1.0", "2026-12-10T15:48:00Z") == "v1.0"
    assert release_folder_name("nightly", "2026-12-10T15:48:00Z") == "nightly_2026-12-10_1548"
