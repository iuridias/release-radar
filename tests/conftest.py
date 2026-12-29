import os
import tempfile

# Must run before app.main is imported: the tests never touch the real data, downloads or token.
_tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
os.environ["RR_DATA_DIR"] = _tmp.name
os.environ["DOWNLOAD_DIR"] = os.path.join(_tmp.name, "downloads")
os.environ["GITHUB_TOKEN"] = ""
os.environ["WIKIMEDIA_CONTACT"] = ""

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main


class FakeGitHub:
    """Answers the requests the app would send to the internet."""

    def __init__(self):
        self.releases = []
        self.etag = None
        self.files = {}
        self.calls = []

    def add_release(self, id, tag, published_at, assets=(), **extra):
        self.releases.insert(0, {
            "id": id, "tag_name": tag, "name": tag, "published_at": published_at, "html_url": f"https://github.com/o/r/releases/{id}",
            "assets": [{"name": n, "size": s, "browser_download_url": f"https://files.test/{n}"} for n, s in assets], **extra,
        })

    def __call__(self, request):
        path = request.url.path
        self.calls.append((path, request.headers.get("if-none-match")))
        if request.url.host == "files.test" or "/archive/" in path:
            content = self.files.get(path.rsplit("/", 1)[-1])
            return httpx.Response(404) if content is None else httpx.Response(200, content=content)
        if request.url.host != "api.github.com" or not path.lower().startswith("/repos/o/r"):
            return httpx.Response(404)
        if self.etag and request.headers.get("if-none-match") == self.etag:
            return httpx.Response(304)
        headers = {"etag": self.etag} if self.etag else {}
        if path.endswith("/releases"):
            page, size = int(request.url.params.get("page", 1)), int(request.url.params["per_page"])
            return httpx.Response(200, json=self.releases[(page - 1) * size : page * size], headers=headers)
        return httpx.Response(200, json={"full_name": "o/r", "description": "Demo", "stargazers_count": 5, "owner": {}}, headers=headers)


@pytest.fixture
def github(monkeypatch):
    fake = FakeGitHub()
    real = httpx.AsyncClient
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(fake), **kw))
    return fake


@pytest.fixture
def client(github, tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "test.db")
    monkeypatch.setattr(main, "DOWNLOAD_DIR", tmp_path / "downloads")
    main.download_jobs.clear()
    main.init_db()
    # The lifespan is not started on purpose: it would begin the periodic check.
    return TestClient(main.app, base_url="http://127.0.0.1:8000")


@pytest.fixture
def add_repo(client):
    def add(name="Demo", url="o/r"):
        resp = client.post("/api/repos", data={"name": name, "url": url})
        assert resp.status_code == 201, resp.text
        return resp.json()
    return add
