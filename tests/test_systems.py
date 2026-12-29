"""Behavior outside Windows, checked on any system."""
import sys
import types

import pytest
from fastapi import HTTPException

from app import main


@pytest.fixture
def linux(monkeypatch):
    monkeypatch.setattr(main, "sys", types.SimpleNamespace(platform="linux"))


def fake_trash(monkeypatch, action):
    monkeypatch.setitem(sys.modules, "send2trash", types.SimpleNamespace(send2trash=action))


def test_cleanup_uses_the_system_trash(linux, monkeypatch, tmp_path):
    moved = []
    fake_trash(monkeypatch, moved.append)
    main.to_recycle_bin([tmp_path / "a", tmp_path / "b"])
    assert moved == [str(tmp_path / "a"), str(tmp_path / "b")]


def test_trash_failure_is_explained(linux, monkeypatch, tmp_path):
    def fail(path):
        raise PermissionError("no permission")
    fake_trash(monkeypatch, fail)
    with pytest.raises(HTTPException) as error:
        main.to_recycle_bin([tmp_path])
    assert "no permission" in error.value.detail


def test_missing_file_manager_shows_the_folder(linux, monkeypatch, tmp_path):
    def missing(command):
        raise FileNotFoundError(command[0])
    monkeypatch.setattr(main, "DOWNLOAD_DIR", tmp_path)
    monkeypatch.setattr(main.subprocess, "Popen", missing)
    with pytest.raises(HTTPException) as error:
        main.open_folder(main.FolderIn())
    assert (error.value.status_code, str(tmp_path.resolve()) in error.value.detail) == (501, True)
