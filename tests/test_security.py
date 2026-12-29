import pytest

BLOCKED = [
    {"origin": "https://evil.example"},
    {"origin": "null"},
    {"origin": "http://localhost:3000"},
    {"sec-fetch-site": "cross-site"},
    {"sec-fetch-site": "same-site"},
    {"host": "evil.example"},
    {"host": "127.0.0.1.evil.example:8000"},
    {"host": "[broken"},
]


@pytest.mark.parametrize("headers", BLOCKED)
@pytest.mark.parametrize("method, path", [("GET", "/api/repos"), ("POST", "/api/repos/seen-all"), ("POST", "/api/open-folder"), ("GET", "/uploads/1.png")])
def test_other_sites_cannot_use_the_app(client, headers, method, path):
    assert client.request(method, path, headers=headers).status_code == 403


@pytest.mark.parametrize("headers", [
    {}, {"origin": "http://127.0.0.1:8000", "sec-fetch-site": "same-origin"}, {"sec-fetch-site": "none"},
    {"host": "localhost:9000", "origin": "http://localhost:9000"}, {"host": "[::1]:8000"},
])
def test_the_app_itself_is_allowed(client, headers):
    assert client.post("/api/repos/seen-all", headers=headers).status_code == 200


def test_page_opens_from_a_link_but_not_through_a_fake_host(client):
    assert client.get("/", headers={"sec-fetch-site": "cross-site"}).status_code == 200
    assert client.get("/", headers={"host": "evil.example"}).status_code == 403


def test_cannot_open_folders_outside_downloads(client, tmp_path):
    for path in (tmp_path, tmp_path / "downloads" / ".."):
        assert client.post("/api/open-folder", json={"path": str(path)}).status_code == 400
