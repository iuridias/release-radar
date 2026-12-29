def test_existing_releases_are_not_new_but_later_ones_are(client, github, add_repo):
    github.add_release(1, "v1.0", "2026-01-01T00:00:00Z")
    repo = add_repo()
    assert (repo["new_count"], repo["release_count"], repo["stars"]) == (0, 1, 5)

    github.add_release(2, "v1.1", "2026-02-01T00:00:00Z")
    repo = client.post(f"/api/repos/{repo['id']}/refresh").json()
    assert (repo["new_count"], repo["latest"]["tag_name"]) == (1, "v1.1")
    assert client.post(f"/api/repos/{repo['id']}/seen").json()["new_count"] == 0


def test_second_check_uses_etag_and_keeps_the_data(client, github, add_repo):
    github.add_release(1, "v1.0", "2026-01-01T00:00:00Z")
    repo = add_repo()
    github.etag = '"abc"'
    client.post(f"/api/repos/{repo['id']}/refresh")
    github.calls.clear()
    repo = client.post(f"/api/repos/{repo['id']}/refresh").json()
    assert [etag for _, etag in github.calls] == ['"abc"', '"abc"']
    assert (repo["release_count"], repo["last_error"]) == (1, None)


def test_rolling_tag_replaces_the_old_build(client, github, add_repo):
    github.add_release(1, "nightly", "2026-01-01T00:00:00Z")
    repo = add_repo()
    github.releases.clear()
    github.add_release(2, "nightly", "2026-01-02T00:00:00Z")
    repo = client.post(f"/api/repos/{repo['id']}/refresh").json()
    assert (repo["release_count"], repo["new_count"]) == (1, 1)


def test_stable_release_is_shown_before_a_newer_prerelease(github, add_repo):
    github.add_release(1, "v1.0", "2026-01-01T00:00:00Z")
    github.add_release(2, "v2.0-rc1", "2026-02-01T00:00:00Z", prerelease=True)
    assert add_repo()["latest"]["tag_name"] == "v1.0"


def test_duplicate_and_missing_repositories(client, add_repo):
    add_repo()
    assert client.post("/api/repos", data={"name": "Again", "url": "https://github.com/O/R"}).status_code == 409
    assert client.post("/api/repos", data={"name": "Missing", "url": "no/such"}).status_code == 400
    assert len(client.get("/api/repos").json()) == 1


def test_deleting_a_category_keeps_the_repository(client):
    cat = client.post("/api/categories", json={"name": "Engines", "color": "#112233"}).json()
    repo = client.post("/api/repos", data={"name": "Demo", "url": "o/r", "categories": f"{cat['id']},999"}).json()
    assert repo["categories"] == [cat["id"]]
    assert client.post("/api/categories", json={"name": "ENGINES"}).status_code == 409
    client.delete(f"/api/categories/{cat['id']}")
    assert client.get("/api/repos").json()[0]["categories"] == []
