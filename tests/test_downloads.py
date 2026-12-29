import asyncio
import json

import pytest

from app import main


def download(release_id, assets=None):
    async def run():
        job = await main.start_download(release_id, main.DownloadIn(assets=assets))
        await main.download_jobs[job["id"]]["_task"]
        return main.job_public(main.download_jobs[job["id"]])
    return asyncio.run(run())


@pytest.fixture
def three_versions(github, add_repo):
    for i in (1, 2, 3):
        github.add_release(i, f"v{i}.0", f"2026-0{i}-01T00:00:00Z", [("app.zip", 3), ("notes.txt", 5)])
    github.files = {"app.zip": b"abc", "notes.txt": b"notes", **{f"v{i}.0.zip": b"source" for i in (1, 2, 3)}}
    return add_repo()


@pytest.fixture
def trash(monkeypatch):
    moved = []
    monkeypatch.setattr(main, "to_recycle_bin", lambda paths: moved.extend(paths))
    return moved


def test_download_saves_chosen_files_and_source(client, three_versions):
    job = download(3, [0])
    folder = main.DOWNLOAD_DIR / "demo" / "v3.0"
    assert job["status"] == "done"
    assert {f.name for f in folder.iterdir()} == {"app.zip", "r-v3.0-source.zip", main.MANIFEST_NAME}

    release = client.get(f"/api/repos/{three_versions['id']}/releases").json()[0]
    assert [a["on_pc"] for a in release["assets"]] == [True, False]

    again = download(3)
    assert [f["status"] for f in again["files"]][:2] == ["skipped", "done"]


def test_failed_download_leaves_no_partial_file(github, three_versions):
    del github.files["app.zip"]
    job = download(3)
    assert job["status"] == "error" and "404" in job["error"]
    assert list((main.DOWNLOAD_DIR / "demo" / "v3.0").iterdir()) == []


def test_cleanup_suggests_only_old_versions(client, three_versions):
    for i in (1, 2, 3):
        download(i)
    versions = client.get("/api/cleanup").json()["repos"][0]["versions"]
    assert [(v["tag"], v.get("newest", False)) for v in versions] == [("v3.0", True), ("v2.0", False), ("v1.0", False)]


def test_cleanup_can_keep_the_source_code(client, three_versions, trash):
    download(1)
    folder = main.DOWNLOAD_DIR / "demo" / "v1.0"
    resp = client.post("/api/cleanup", json={"items": [{"path": str(folder), "keep_source": True}]})
    assert resp.json() == {"versions": 1, "freed": 8}
    assert {p.name for p in trash} == {"app.zip", "notes.txt"}
    assert json.loads((folder / main.MANIFEST_NAME).read_text("utf-8"))["files"] == ["r-v1.0-source.zip"]


def test_cleanup_refuses_other_folders(client, three_versions, trash, tmp_path):
    download(1)
    outside = tmp_path / "other" / "folder"
    outside.mkdir(parents=True)
    (outside / main.MANIFEST_NAME).write_text("{}")
    unmarked = main.DOWNLOAD_DIR / "demo" / "mine"
    unmarked.mkdir()
    for path in (outside, unmarked, main.DOWNLOAD_DIR, main.DOWNLOAD_DIR / "demo"):
        assert client.post("/api/cleanup", json={"items": [{"path": str(path)}]}).status_code == 400
    assert trash == []
