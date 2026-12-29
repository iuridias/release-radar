"""Release Radar: follows the releases of GitHub repositories (local app)."""

from __future__ import annotations

import asyncio
import html
import json
import logging
import os
import re
import sqlite3
import subprocess
import sys
import time
import unicodedata
import uuid
import webbrowser
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

DATA_DIR = Path(os.getenv("RR_DATA_DIR") or BASE_DIR / "data")
UPLOAD_DIR = DATA_DIR / "uploads"
DB_PATH = DATA_DIR / "repos.db"
STATIC_DIR = BASE_DIR / "static"

GITHUB_TOKEN = os.getenv("GITHUB_TOKEN", "").strip()
CHECK_INTERVAL_MINUTES = max(5, int(os.getenv("CHECK_INTERVAL_MINUTES", "60")))
PORT = int(os.getenv("PORT", "8000"))

MAX_IMAGE_BYTES = 5 * 1024 * 1024
ALLOWED_IMAGE_TYPES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
}
FULL_SYNC_MAX_PAGES = 10  # até 1000 releases no histórico
QUICK_CHECK_RELEASES = 15  # na verificação rotineira, só as releases mais recentes
REFRESH_CONCURRENCY = 8  # repositórios consultados ao mesmo tempo

log = logging.getLogger("release-radar")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

DATA_DIR.mkdir(exist_ok=True)
UPLOAD_DIR.mkdir(exist_ok=True)


# --------------------------------------------------------------------------- DB

SCHEMA = """
CREATE TABLE IF NOT EXISTS repos (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    name              TEXT NOT NULL,
    owner             TEXT NOT NULL,
    repo              TEXT NOT NULL,
    description       TEXT,
    stars             INTEGER,
    avatar_url        TEXT,
    image             TEXT,
    seen_published_at TEXT,
    last_checked      TEXT,
    last_error        TEXT,
    created_at        TEXT NOT NULL,
    UNIQUE (owner, repo)
);
CREATE TABLE IF NOT EXISTS releases (
    id           INTEGER PRIMARY KEY,
    repo_id      INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    tag_name     TEXT,
    name         TEXT,
    body_html    TEXT,
    html_url     TEXT,
    published_at TEXT,
    prerelease   INTEGER NOT NULL DEFAULT 0,
    assets       TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_releases_repo ON releases (repo_id, published_at);
CREATE TABLE IF NOT EXISTS categories (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    color      TEXT NOT NULL DEFAULT '#7c5cff',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS repo_categories (
    repo_id     INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    PRIMARY KEY (repo_id, category_id)
);
"""

# Sugestões iniciais (criadas só na primeira vez; depois você edita/apaga à vontade).
DEFAULT_CATEGORIES = [
    ("Apps", "#7c5cff"),
    ("Developer tools", "#20c4f4"),
    ("Games", "#3ee08f"),
    ("Libraries", "#ffb547"),
    ("Media", "#ff5c7a"),
]


@contextmanager
def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with db() as conn:
        conn.executescript(SCHEMA)
        # Migrações simples para bancos criados em versões anteriores.
        columns = {r["name"] for r in conn.execute("PRAGMA table_info(repos)")}
        if "custom_description" not in columns:
            conn.execute("ALTER TABLE repos ADD COLUMN custom_description TEXT")
        if "favorite" not in columns:
            conn.execute("ALTER TABLE repos ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0")
        # kind: "github" (acompanha releases) ou "link" (outro site, só acesso rápido)
        if "kind" not in columns:
            conn.execute("ALTER TABLE repos ADD COLUMN kind TEXT NOT NULL DEFAULT 'github'")
        if "link_url" not in columns:
            conn.execute("ALTER TABLE repos ADD COLUMN link_url TEXT")
        # ETags do GitHub: permitem perguntar "mudou algo?" sem baixar tudo de novo.
        if "etag_info" not in columns:
            conn.execute("ALTER TABLE repos ADD COLUMN etag_info TEXT")
        if "etag_releases" not in columns:
            conn.execute("ALTER TABLE repos ADD COLUMN etag_releases TEXT")
        # user_version marca o que já foi feito, para não recriar categorias apagadas.
        if conn.execute("PRAGMA user_version").fetchone()[0] < 1:
            conn.executemany(
                "INSERT OR IGNORE INTO categories (name, color, created_at) VALUES (?, ?, ?)",
                [(name, color, now_iso()) for name, color in DEFAULT_CATEGORIES],
            )
            conn.execute("PRAGMA user_version = 1")
        if conn.execute("PRAGMA user_version").fetchone()[0] < 2:
            # Builds com tag reaproveitada (nightly, devel-build...) e releases republicadas deixavam
            # várias entradas com a mesma tag. No GitHub só existe uma release por tag: fica a mais nova.
            conn.execute(
                """DELETE FROM releases WHERE EXISTS (
                       SELECT 1 FROM releases newer
                       WHERE newer.repo_id = releases.repo_id AND newer.tag_name = releases.tag_name
                         AND (newer.published_at > releases.published_at
                              OR (newer.published_at = releases.published_at AND newer.id > releases.id)))"""
            )
            conn.execute("PRAGMA user_version = 2")


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ----------------------------------------------------------------------- GitHub

REPO_RE = re.compile(
    r"^(?:https?://)?(?:www\.)?(?:github\.com/)?"
    r"([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)/([A-Za-z0-9._-]+?)(?:\.git)?(?:[/?#].*)?$"
)


def parse_repo(url: str) -> tuple[str, str]:
    match = REPO_RE.match(url.strip().rstrip("/"))
    if not match:
        raise HTTPException(400, "Invalid link. Use https://github.com/owner/repository or owner/repository.")
    return match.group(1), match.group(2)


def classify_url(raw: str) -> dict:
    """Decide se o link é de um repositório do GitHub (acompanha releases)
    ou de outro site (salvo só como link de acesso rápido)."""
    raw = raw.strip()
    try:
        owner, repo = parse_repo(raw)
        return {"kind": "github", "owner": owner, "repo": repo, "link_url": None}
    except HTTPException:
        pass
    url = raw if re.match(r"^https?://", raw, re.I) else f"https://{raw}"
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    if not host or "." not in host or " " in raw:
        raise HTTPException(400, "Invalid link. Paste the full address, e.g. https://site.com/project")
    if host in ("github.com", "www.github.com"):
        raise HTTPException(400, "Incomplete GitHub link. Use https://github.com/owner/repository")
    path = parts.path.rstrip("/") or "/"
    if parts.query:
        path += f"?{parts.query}"
    # owner/repo guardam host/caminho só para evitar cadastro duplicado do mesmo link.
    return {"kind": "link", "owner": host, "repo": path, "link_url": url}


META_TAG_RE = re.compile(r"<meta\b[^>]*>", re.I)
LINK_TAG_RE = re.compile(r"<link\b[^>]*>", re.I)
TITLE_TAG_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)
ATTR_RE = re.compile(r'([a-zA-Z_:.-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\')')


def _tag_attrs(tag: str) -> dict:
    return {k.lower(): html.unescape(v1 or v2) for k, v1, v2 in ATTR_RE.findall(tag)}


async def fetch_link_meta(url: str) -> dict:
    """Lê título, descrição e imagem (og:image / ícone) da página. Melhor esforço: erros viram {}."""
    try:
        async with httpx.AsyncClient(
            follow_redirects=True,
            timeout=12,
            headers={"User-Agent": "Mozilla/5.0 (compatible; ReleaseRadar/1.0; self-hosted)", "Accept": "text/html"},
        ) as client:
            async with client.stream("GET", url) as resp:
                if resp.status_code >= 400 or "html" not in resp.headers.get("content-type", "html"):
                    return {}
                body = b""
                async for chunk in resp.aiter_bytes():
                    body += chunk
                    if len(body) > 1_000_000:
                        break
                final_url = str(resp.url)
                text = body.decode(resp.encoding or "utf-8", errors="replace")
    except httpx.HTTPError:
        return {}

    meta: dict[str, str] = {}
    for tag in META_TAG_RE.findall(text):
        a = _tag_attrs(tag)
        key = (a.get("property") or a.get("name") or "").lower()
        if key and a.get("content") and key not in meta:
            meta[key] = a["content"].strip()
    icons: list[tuple[int, str]] = []
    for tag in LINK_TAG_RE.findall(text):
        a = _tag_attrs(tag)
        rel = a.get("rel", "").lower()
        if a.get("href") and ("icon" in rel):
            size = max((int(n) for n in re.findall(r"(\d+)x\d+", a.get("sizes", ""))), default=0)
            if "apple-touch-icon" in rel:
                size = max(size, 180)
            icons.append((size, urljoin(final_url, a["href"])))
    title_match = TITLE_TAG_RE.search(text)

    image = meta.get("og:image") or meta.get("twitter:image") or meta.get("twitter:image:src")
    return {
        "title": meta.get("og:title") or (html.unescape(title_match.group(1)).strip() if title_match else None),
        "description": meta.get("og:description") or meta.get("description") or meta.get("twitter:description"),
        "image": urljoin(final_url, image) if image else None,
        "icons": [u for _, u in sorted(icons, reverse=True)],
    }


async def link_image(meta: dict) -> tuple[bytes, str] | None:
    """Baixa a melhor imagem do site (og:image, senão o maior ícone). SVG é ignorado."""
    for candidate in [meta.get("image"), *meta.get("icons", [])]:
        if not candidate:
            continue
        try:
            return await download_image(candidate)
        except HTTPException:
            continue
    return None


class GitHubError(Exception):
    pass


rate_limit: dict = {"remaining": None, "limit": None, "reset": None}


def gh_headers(html: bool = False) -> dict:
    headers = {
        "Accept": "application/vnd.github.html+json" if html else "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "release-radar-local",
    }
    if GITHUB_TOKEN:
        headers["Authorization"] = f"Bearer {GITHUB_TOKEN}"
    return headers


NOT_MODIFIED = object()  # resposta 304: nada mudou desde a última consulta


async def gh_get(
    client: httpx.AsyncClient, path: str, params: dict | None = None, html: bool = False, etag: str | None = None
):
    """Consulta a API. Com etag (mesmo vazia), devolve (dados ou NOT_MODIFIED, nova etag)."""
    headers = gh_headers(html)
    if etag:
        headers["If-None-Match"] = etag
    try:
        # follow_redirects: repositórios renomeados/transferidos respondem 301 apontando para o novo endereço.
        resp = await client.get(
            f"https://api.github.com{path}", params=params, headers=headers, timeout=30, follow_redirects=True
        )
    except httpx.HTTPError as exc:
        raise GitHubError(f"Could not connect to GitHub: {exc.__class__.__name__}") from exc

    if "x-ratelimit-remaining" in resp.headers:
        rate_limit["remaining"] = int(resp.headers["x-ratelimit-remaining"])
        rate_limit["limit"] = int(resp.headers.get("x-ratelimit-limit", 0))
        rate_limit["reset"] = int(resp.headers.get("x-ratelimit-reset", 0))

    if resp.status_code == 304:
        return NOT_MODIFIED, etag
    if resp.status_code == 404:
        raise GitHubError("Repository not found on GitHub (or it is private and the token has no access).")
    if resp.status_code == 401:
        raise GitHubError("GitHub token invalid or expired. Check the .env file.")
    if resp.status_code in (403, 429) and resp.headers.get("x-ratelimit-remaining") == "0":
        raise GitHubError("GitHub API rate limit reached. Try again later.")
    if resp.status_code >= 400:
        raise GitHubError(f"GitHub error ({resp.status_code}).")
    if etag is not None:
        return resp.json(), resp.headers.get("etag")
    return resp.json()


def _asset(a: dict) -> dict:
    return {
        "name": a.get("name"),
        "size": a.get("size"),
        "download_count": a.get("download_count"),
        "content_type": a.get("content_type"),
        "url": a.get("browser_download_url"),
        "updated_at": a.get("updated_at"),
    }


async def sync_repo(client: httpx.AsyncClient, repo_id: int, full: bool = False) -> None:
    """Busca dados e releases de um repositório. Lança GitHubError em caso de falha.

    full=True baixa o histórico inteiro (ao cadastrar/editar). A verificação rotineira
    usa ETags (o GitHub responde "304, nada mudou" sem gastar cota) e só pede as
    releases mais recentes; se todas forem desconhecidas, aí busca o histórico completo."""
    with db() as conn:
        row = conn.execute(
            "SELECT owner, repo, kind, etag_info, etag_releases FROM repos WHERE id = ?", (repo_id,)
        ).fetchone()
    if not row or row["kind"] != "github":
        return  # links de outros sites não têm releases para acompanhar
    base = f"/repos/{row['owner']}/{row['repo']}"

    async def fetch_all_releases() -> list[dict]:
        out: list[dict] = []
        for page in range(1, FULL_SYNC_MAX_PAGES + 1):
            batch = await gh_get(client, f"{base}/releases", {"per_page": 100, "page": page}, html=True)
            out.extend(batch)
            if len(batch) < 100:
                break
        return out

    etag_info = etag_releases = None
    if full:
        info, releases = await asyncio.gather(gh_get(client, base), fetch_all_releases())
    else:
        (info, etag_info), (releases, etag_releases) = await asyncio.gather(
            gh_get(client, base, etag=row["etag_info"] or ""),
            gh_get(
                client, f"{base}/releases", {"per_page": QUICK_CHECK_RELEASES}, html=True,
                etag=row["etag_releases"] or "",
            ),
        )
        if releases is not NOT_MODIFIED and len(releases) >= QUICK_CHECK_RELEASES:
            ids = [r["id"] for r in releases]
            with db() as conn:
                known = conn.execute(
                    f"SELECT COUNT(*) FROM releases WHERE id IN ({','.join('?' * len(ids))})", ids
                ).fetchone()[0]
            if known == 0:  # muitas releases desde a última vez: pega o histórico inteiro
                releases = await fetch_all_releases()

    if releases is not NOT_MODIFIED and not isinstance(releases, list):
        raise GitHubError("Unexpected response from GitHub when listing releases.")

    with db() as conn:
        if info is not NOT_MODIFIED and isinstance(info, dict):
            # Repositório renomeado/transferido: passa a usar o nome novo (links e código-fonte).
            new_owner, _, new_repo = (info.get("full_name") or "").partition("/")
            if new_repo and (new_owner, new_repo) != (row["owner"], row["repo"]):
                taken = conn.execute(
                    "SELECT 1 FROM repos WHERE owner = ? COLLATE NOCASE AND repo = ? COLLATE NOCASE AND id != ?",
                    (new_owner, new_repo, repo_id),
                ).fetchone()
                if not taken:
                    conn.execute("UPDATE repos SET owner = ?, repo = ? WHERE id = ?", (new_owner, new_repo, repo_id))
                    log.info("Repository %s/%s is now %s/%s", row["owner"], row["repo"], new_owner, new_repo)
        if info is NOT_MODIFIED:
            conn.execute("UPDATE repos SET last_checked = ?, last_error = NULL WHERE id = ?", (now_iso(), repo_id))
        else:
            conn.execute(
                """UPDATE repos SET description = ?, stars = ?, avatar_url = ?, last_checked = ?,
                   last_error = NULL WHERE id = ?""",
                (
                    info.get("description"),
                    info.get("stargazers_count"),
                    (info.get("owner") or {}).get("avatar_url"),
                    now_iso(),
                    repo_id,
                ),
            )
        # As ETags são gravadas junto com os dados: se algo falhar, a próxima verificação baixa de novo.
        conn.execute(
            "UPDATE repos SET etag_info = ?, etag_releases = ? WHERE id = ?", (etag_info, etag_releases, repo_id)
        )
        if releases is NOT_MODIFIED:
            return
        seen_ids = []
        for rel in releases:
            if rel.get("draft"):
                continue
            seen_ids.append(rel["id"])
            # Uma tag só tem uma release no GitHub: se a tag voltou com outro id, a antiga foi apagada.
            conn.execute(
                "DELETE FROM releases WHERE repo_id = ? AND tag_name = ? AND id != ?",
                (repo_id, rel.get("tag_name"), rel["id"]),
            )
            conn.execute(
                """
                INSERT INTO releases (id, repo_id, tag_name, name, body_html, html_url, published_at, prerelease, assets)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    tag_name = excluded.tag_name, name = excluded.name, body_html = excluded.body_html,
                    html_url = excluded.html_url, published_at = excluded.published_at,
                    prerelease = excluded.prerelease, assets = excluded.assets
                """,
                (
                    rel["id"],
                    repo_id,
                    rel.get("tag_name"),
                    rel.get("name"),
                    rel.get("body_html") or "",
                    rel.get("html_url"),
                    rel.get("published_at") or rel.get("created_at"),
                    1 if rel.get("prerelease") else 0,
                    json.dumps([_asset(a) for a in rel.get("assets", [])]),
                ),
            )
        if full:  # remove releases apagadas no GitHub
            placeholders = ",".join("?" * len(seen_ids)) or "NULL"
            conn.execute(
                f"DELETE FROM releases WHERE repo_id = ? AND id NOT IN ({placeholders})",
                (repo_id, *seen_ids),
            )


refresh_lock = asyncio.Lock()
last_refresh: dict = {"at": None, "errors": 0}


async def refresh_repos(repo_ids: list[int] | None = None) -> dict:
    async with refresh_lock:
        with db() as conn:
            if repo_ids is None:
                repo_ids = [r["id"] for r in conn.execute("SELECT id FROM repos WHERE kind = 'github' ORDER BY id")]
            labels = {
                r["id"]: f"{r['name']} ({r['owner']}/{r['repo']})"
                for r in conn.execute("SELECT id, name, owner, repo FROM repos")
            }
        errors = 0
        failed: list[dict] = []
        slots = asyncio.Semaphore(REFRESH_CONCURRENCY)

        async def check(client: httpx.AsyncClient, repo_id: int) -> None:
            nonlocal errors
            async with slots:
                try:
                    await sync_repo(client, repo_id)
                except Exception as exc:  # noqa: BLE001 - um repo com problema não pode derrubar os outros
                    errors += 1
                    msg = str(exc) if isinstance(exc, GitHubError) else f"Unexpected error: {exc.__class__.__name__}"
                    with db() as conn:
                        conn.execute(
                            "UPDATE repos SET last_error = ?, last_checked = ? WHERE id = ?",
                            (msg, now_iso(), repo_id),
                        )
                    failed.append({"id": repo_id, "name": labels.get(repo_id, f"repo {repo_id}"), "error": msg})
                    if not isinstance(exc, GitHubError):
                        log.exception("Unexpected error while updating %s", labels.get(repo_id, repo_id))

        started = time.monotonic()
        async with httpx.AsyncClient() as client:
            await asyncio.gather(*(check(client, rid) for rid in repo_ids))
        elapsed = time.monotonic() - started
        if failed:
            failed.sort(key=lambda f: f["name"].lower())
            log.warning(
                "Checked %d repositories in %.1fs, %d with errors:\n%s",
                len(repo_ids), elapsed, len(failed),
                "\n".join(f"    - {f['name']}: {f['error']}" for f in failed),
            )
        else:
            log.info("Checked %d repositories in %.1fs, no errors", len(repo_ids), elapsed)
        last_refresh["at"] = now_iso()
        last_refresh["errors"] = errors
        return {"checked": len(repo_ids), "errors": errors, "failed": failed}


async def periodic_refresh() -> None:
    while True:
        try:
            await refresh_repos()  # o resumo (com os repositórios que falharam) já vai para o log
        except Exception:  # noqa: BLE001 - o loop nunca deve morrer
            log.exception("Periodic check failed")
        await asyncio.sleep(CHECK_INTERVAL_MINUTES * 60)


# ------------------------------------------------------------------- serializers


def latest_published(conn: sqlite3.Connection, repo_id: int) -> str | None:
    row = conn.execute("SELECT MAX(published_at) AS p FROM releases WHERE repo_id = ?", (repo_id,)).fetchone()
    return row["p"]


def repo_to_dict(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    rid = row["id"]
    latest = conn.execute(
        """SELECT tag_name, name, published_at, prerelease, assets FROM releases
           WHERE repo_id = ? ORDER BY prerelease ASC, published_at DESC LIMIT 1""",
        (rid,),
    ).fetchone()
    seen = row["seen_published_at"]
    if seen:
        new_count = conn.execute(
            "SELECT COUNT(*) FROM releases WHERE repo_id = ? AND published_at > ?", (rid, seen)
        ).fetchone()[0]
    else:
        new_count = conn.execute("SELECT COUNT(*) FROM releases WHERE repo_id = ?", (rid,)).fetchone()[0]
    total = conn.execute("SELECT COUNT(*) FROM releases WHERE repo_id = ?", (rid,)).fetchone()[0]

    return {
        "id": rid,
        "name": row["name"],
        "owner": row["owner"],
        "repo": row["repo"],
        "kind": row["kind"],
        "url": row["link_url"] if row["kind"] == "link" else f"https://github.com/{row['owner']}/{row['repo']}",
        "description": row["custom_description"] or row["description"],
        "custom_description": row["custom_description"],
        "github_description": row["description"],
        "stars": row["stars"],
        "image_url": f"/uploads/{row['image']}" if row["image"] else row["avatar_url"],
        "has_custom_image": bool(row["image"]),
        "favorite": bool(row["favorite"]),
        "categories": [
            r[0] for r in conn.execute("SELECT category_id FROM repo_categories WHERE repo_id = ?", (rid,))
        ],
        "last_checked": row["last_checked"],
        "last_error": row["last_error"],
        "seen_published_at": seen,
        "new_count": new_count,
        "release_count": total,
        "updated_at": latest_published(conn, rid),
        "latest": None
        if not latest
        else {
            "tag_name": latest["tag_name"],
            "name": latest["name"],
            "published_at": latest["published_at"],
            "prerelease": bool(latest["prerelease"]),
            "asset_count": len(json.loads(latest["assets"])),
        },
    }


def delete_site_image(avatar_url: str | None) -> None:
    if avatar_url and avatar_url.startswith("/uploads/"):
        delete_image_file(avatar_url.removeprefix("/uploads/"))


async def apply_link_meta(repo_id: int, url: str) -> None:
    """Para links de outros sites: guarda descrição e imagem lidas da página.
    A imagem do site vira a imagem padrão (como o avatar no GitHub)."""
    meta = await fetch_link_meta(url)
    img = await link_image(meta) if meta else None
    with db() as conn:
        row = get_repo_or_404(conn, repo_id)
        avatar = row["avatar_url"]
        if img:
            data, ext = img
            filename = f"site_{repo_id}_{uuid.uuid4().hex[:8]}{ext}"
            (UPLOAD_DIR / filename).write_bytes(data)
            delete_site_image(avatar)
            avatar = f"/uploads/{filename}"
        elif row["kind"] == "link" and avatar and not avatar.startswith("/uploads/"):
            avatar = None  # sobrou avatar do GitHub de quando era outro tipo
        conn.execute(
            "UPDATE repos SET description = ?, avatar_url = ?, last_checked = ?, last_error = ? WHERE id = ?",
            (
                (meta.get("description") or "")[:500] or None,
                avatar,
                now_iso(),
                None if meta else "Could not read the page (the link is still saved).",
                repo_id,
            ),
        )


MAX_DESCRIPTION_CHARS = 1000


def clean_description(text: str) -> str | None:
    text = (text or "").strip()
    if len(text) > MAX_DESCRIPTION_CHARS:
        raise HTTPException(400, f"Description too long (maximum {MAX_DESCRIPTION_CHARS} characters).")
    return text or None


def get_repo_or_404(conn: sqlite3.Connection, repo_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM repos WHERE id = ?", (repo_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Repository not found.")
    return row


# ------------------------------------------------------------------------ images


async def read_image(upload: UploadFile | None) -> tuple[bytes, str] | None:
    if upload is None or not upload.filename:
        return None
    ext = ALLOWED_IMAGE_TYPES.get(upload.content_type or "")
    if not ext:
        raise HTTPException(400, "Unsupported image format. Use PNG, JPG, WEBP or GIF.")
    data = await upload.read()
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(400, "Image too large (maximum 5 MB).")
    return data, ext


# A Wikimedia exige um contato (URL ou e-mail) no User-Agent de clientes automáticos.
WIKIMEDIA_CONTACT = os.getenv("WIKIMEDIA_CONTACT", "").strip()
IMG_USER_AGENT = (
    f"ReleaseRadar/1.0 ({WIKIMEDIA_CONTACT}; self-hosted personal app)"
    if WIKIMEDIA_CONTACT
    else "ReleaseRadar/1.0 (self-hosted personal app)"
)


class WikimediaBlocked(Exception):
    pass


def sniff_image_ext(data: bytes) -> str | None:
    """Identifica o formato pelo conteúdo (servidores nem sempre mandam o content-type certo)."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return None


async def download_image(url: str) -> tuple[bytes, str]:
    url = url.strip()
    if not url.lower().startswith(("http://", "https://")):
        raise HTTPException(400, "The image link must start with http:// or https://")
    buf = bytearray()
    try:
        async with httpx.AsyncClient(follow_redirects=True, timeout=20, headers={"User-Agent": IMG_USER_AGENT}) as client:
            async with client.stream("GET", url) as resp:
                if resp.status_code >= 400:
                    raise HTTPException(400, f"Could not download the image (HTTP {resp.status_code}).")
                async for chunk in resp.aiter_bytes():
                    buf.extend(chunk)
                    if len(buf) > MAX_IMAGE_BYTES:
                        raise HTTPException(400, "Image too large (maximum 5 MB).")
    except httpx.HTTPError as exc:
        raise HTTPException(400, "Could not download the image from this link.") from exc
    ext = sniff_image_ext(bytes(buf))
    if not ext:
        raise HTTPException(400, "The link does not point to a PNG, JPG, WEBP or GIF image.")
    return bytes(buf), ext


async def resolve_image(upload: UploadFile | None, image_url: str) -> tuple[bytes, str] | None:
    """Imagem enviada pelo formulário tem prioridade; senão baixa a escolhida na busca."""
    img = await read_image(upload)
    if img is None and image_url.strip():
        img = await download_image(image_url)
    return img


def delete_image_file(filename: str | None) -> None:
    if filename:
        (UPLOAD_DIR / filename).unlink(missing_ok=True)


def store_image(repo_id: int, image: tuple[bytes, str], old: str | None) -> str:
    data, ext = image
    filename = f"{repo_id}_{uuid.uuid4().hex[:10]}{ext}"
    (UPLOAD_DIR / filename).write_bytes(data)
    delete_image_file(old)
    return filename


# --------------------------------------------------------------------------- app


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    task = asyncio.create_task(periodic_refresh())
    if os.getenv("OPEN_BROWSER") == "1":
        asyncio.get_running_loop().call_later(1.0, webbrowser.open, f"http://127.0.0.1:{PORT}")
    yield
    task.cancel()


app = FastAPI(title="Release Radar", lifespan=lifespan)


@app.middleware("http")
async def no_stale_frontend(request, call_next):
    """A interface (HTML/JS/CSS) sempre é conferida com o servidor: depois de uma atualização
    do app, o navegador não fica usando uma cópia antiga do app.js."""
    response = await call_next(request)
    if not request.url.path.startswith(("/api/", "/uploads/")):
        response.headers["Cache-Control"] = "no-cache"
    return response


LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}


def is_local_request(headers) -> bool:
    """The app has no login, so only its own page may use it. Without this, any website open
    in the same browser could send requests to it (CSRF, or DNS rebinding through a fake host)."""
    host = headers.get("host", "")
    try:
        if urlsplit(f"//{host}").hostname not in LOCAL_HOSTS:
            return False
    except ValueError:
        return False
    # "none" is an address typed by the user; other ports on localhost count as "same-site".
    if headers.get("sec-fetch-site", "none") not in ("same-origin", "none"):
        return False
    origin = headers.get("origin")
    return origin is None or origin == f"http://{host}"


@app.middleware("http")
async def only_local_requests(request, call_next):
    # Opening the page from a link on another site is harmless; the API and the images are not public.
    path = request.scope["path"]  # request.url fails on a malformed Host
    headers = request.headers
    if not path.startswith(("/api/", "/uploads/")):
        headers = {"host": headers.get("host", "")}
    if not is_local_request(headers):
        return JSONResponse({"detail": "Request blocked: it did not come from the app itself."}, 403)
    return await call_next(request)


@app.get("/api/status")
def status():
    return {
        "token_configured": bool(GITHUB_TOKEN),
        "rate_limit": rate_limit,
        "interval_minutes": CHECK_INTERVAL_MINUTES,
        "last_refresh": last_refresh["at"],
        "refreshing": refresh_lock.locked(),
        "download_dir": str(DOWNLOAD_DIR),
    }


@app.get("/api/repos")
def list_repos():
    with db() as conn:
        rows = conn.execute("SELECT * FROM repos ORDER BY name COLLATE NOCASE").fetchall()
        return [repo_to_dict(conn, r) for r in rows]


@app.post("/api/repos", status_code=201)
async def create_repo(
    name: str = Form(...),
    url: str = Form(...),
    description: str = Form(""),
    image_url: str = Form(""),
    categories: str = Form(""),
    image: UploadFile | None = File(None),
):
    name = name.strip()
    if not name:
        raise HTTPException(400, "Enter a name.")
    description = clean_description(description)
    src = classify_url(url)
    owner, repo = src["owner"], src["repo"]
    img = await resolve_image(image, image_url)

    with db() as conn:
        exists = conn.execute(
            "SELECT id FROM repos WHERE owner = ? COLLATE NOCASE AND repo = ? COLLATE NOCASE", (owner, repo)
        ).fetchone()
        if exists:
            raise HTTPException(409, "This link has already been added.")
        cur = conn.execute(
            """INSERT INTO repos (name, owner, repo, kind, link_url, custom_description, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (name, owner, repo, src["kind"], src["link_url"], description, now_iso()),
        )
        repo_id = cur.lastrowid

    if src["kind"] == "link":
        await apply_link_meta(repo_id, src["link_url"])
    else:
        try:
            async with httpx.AsyncClient() as client:
                await sync_repo(client, repo_id, full=True)
        except GitHubError as exc:
            with db() as conn:
                conn.execute("DELETE FROM repos WHERE id = ?", (repo_id,))
            raise HTTPException(400, str(exc)) from exc

    with db() as conn:
        # Releases que já existiam no cadastro não contam como "novas".
        conn.execute(
            "UPDATE repos SET seen_published_at = ? WHERE id = ?", (latest_published(conn, repo_id), repo_id)
        )
        if img:
            conn.execute("UPDATE repos SET image = ? WHERE id = ?", (store_image(repo_id, img, None), repo_id))
        set_repo_categories(conn, repo_id, categories)
        return repo_to_dict(conn, get_repo_or_404(conn, repo_id))


@app.put("/api/repos/{repo_id}")
async def update_repo(
    repo_id: int,
    name: str = Form(...),
    url: str = Form(...),
    description: str = Form(""),
    image_url: str = Form(""),
    categories: str | None = Form(None),
    remove_image: bool = Form(False),
    image: UploadFile | None = File(None),
):
    name = name.strip()
    if not name:
        raise HTTPException(400, "Enter a name.")
    description = clean_description(description)
    src = classify_url(url)
    owner, repo, kind = src["owner"], src["repo"], src["kind"]
    img = await resolve_image(image, image_url)

    with db() as conn:
        row = get_repo_or_404(conn, repo_id)
        changed_source = kind != row["kind"] or (owner.lower(), repo.lower()) != (
            row["owner"].lower(),
            row["repo"].lower(),
        )
        if changed_source:
            dup = conn.execute(
                "SELECT id FROM repos WHERE owner = ? COLLATE NOCASE AND repo = ? COLLATE NOCASE AND id != ?",
                (owner, repo, repo_id),
            ).fetchone()
            if dup:
                raise HTTPException(409, "This link has already been added.")

    if changed_source and kind == "github":
        # Valida o novo repositório antes de trocar.
        async with httpx.AsyncClient() as client:
            try:
                await gh_get(client, f"/repos/{owner}/{repo}")
            except GitHubError as exc:
                raise HTTPException(400, str(exc)) from exc

    with db() as conn:
        row = get_repo_or_404(conn, repo_id)
        image_name = row["image"]
        if img:
            image_name = store_image(repo_id, img, row["image"])
        elif remove_image:
            delete_image_file(row["image"])
            image_name = None
        conn.execute(
            """UPDATE repos SET name = ?, owner = ?, repo = ?, kind = ?, link_url = ?, image = ?,
                   custom_description = ? WHERE id = ?""",
            (name, owner, repo, kind, src["link_url"], image_name, description, repo_id),
        )
        if categories is not None:
            set_repo_categories(conn, repo_id, categories)
        if changed_source:
            conn.execute("DELETE FROM releases WHERE repo_id = ?", (repo_id,))
            conn.execute(
                "UPDATE repos SET seen_published_at = NULL, last_error = NULL, stars = NULL WHERE id = ?", (repo_id,)
            )
            if kind == "github":  # imagem salva do site antigo não serve mais
                delete_site_image(row["avatar_url"])
                conn.execute("UPDATE repos SET avatar_url = NULL WHERE id = ?", (repo_id,))

    if changed_source and kind == "link":
        await apply_link_meta(repo_id, src["link_url"])
    elif changed_source:
        try:
            async with httpx.AsyncClient() as client:
                await sync_repo(client, repo_id, full=True)
        except GitHubError as exc:
            raise HTTPException(400, str(exc)) from exc
        with db() as conn:
            conn.execute(
                "UPDATE repos SET seen_published_at = ? WHERE id = ?", (latest_published(conn, repo_id), repo_id)
            )

    with db() as conn:
        return repo_to_dict(conn, get_repo_or_404(conn, repo_id))


# -------------------------------------------------------------------- categories

COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


class CategoryIn(BaseModel):
    name: str
    color: str = "#7c5cff"


def set_repo_categories(conn: sqlite3.Connection, repo_id: int, raw: str) -> None:
    """raw = ids separados por vírgula ("1,3"). Ids inexistentes são ignorados."""
    ids = {int(x) for x in raw.split(",") if x.strip().isdigit()}
    conn.execute("DELETE FROM repo_categories WHERE repo_id = ?", (repo_id,))
    conn.executemany(
        "INSERT INTO repo_categories (repo_id, category_id) SELECT ?, id FROM categories WHERE id = ?",
        [(repo_id, cid) for cid in ids],
    )


def validate_category(data: CategoryIn) -> tuple[str, str]:
    name = data.name.strip()
    if not name:
        raise HTTPException(400, "Enter the category name.")
    if len(name) > 40:
        raise HTTPException(400, "Category name too long (maximum 40 characters).")
    if not COLOR_RE.match(data.color):
        raise HTTPException(400, "Invalid color.")
    return name, data.color.lower()


def category_rows(conn: sqlite3.Connection, where: str = "", params: tuple = ()) -> list[dict]:
    rows = conn.execute(
        f"""SELECT c.id, c.name, c.color, COUNT(rc.repo_id) AS repo_count
            FROM categories c LEFT JOIN repo_categories rc ON rc.category_id = c.id
            {where} GROUP BY c.id ORDER BY c.name COLLATE NOCASE""",
        params,
    ).fetchall()
    return [dict(r) for r in rows]


@app.get("/api/categories")
def list_categories():
    with db() as conn:
        return category_rows(conn)


@app.post("/api/categories", status_code=201)
def create_category(data: CategoryIn):
    name, color = validate_category(data)
    with db() as conn:
        try:
            cur = conn.execute(
                "INSERT INTO categories (name, color, created_at) VALUES (?, ?, ?)", (name, color, now_iso())
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(409, "A category with this name already exists.") from exc
        return category_rows(conn, "WHERE c.id = ?", (cur.lastrowid,))[0]


@app.put("/api/categories/{category_id}")
def update_category(category_id: int, data: CategoryIn):
    name, color = validate_category(data)
    with db() as conn:
        try:
            cur = conn.execute(
                "UPDATE categories SET name = ?, color = ? WHERE id = ?", (name, color, category_id)
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(409, "A category with this name already exists.") from exc
        if cur.rowcount == 0:
            raise HTTPException(404, "Category not found.")
        return category_rows(conn, "WHERE c.id = ?", (category_id,))[0]


@app.delete("/api/categories/{category_id}", status_code=204)
def delete_category(category_id: int):
    with db() as conn:
        conn.execute("DELETE FROM categories WHERE id = ?", (category_id,))


@app.delete("/api/repos/{repo_id}", status_code=204)
def delete_repo(repo_id: int):
    with db() as conn:
        row = get_repo_or_404(conn, repo_id)
        delete_image_file(row["image"])
        delete_site_image(row["avatar_url"])
        conn.execute("DELETE FROM repos WHERE id = ?", (repo_id,))


@app.get("/api/repos/{repo_id}/releases")
def list_releases(repo_id: int):
    with db() as conn:
        repo = get_repo_or_404(conn, repo_id)
        rows = conn.execute(
            "SELECT * FROM releases WHERE repo_id = ? ORDER BY published_at DESC", (repo_id,)
        ).fetchall()
        entries = read_manifests(DOWNLOAD_DIR / slugify(repo["name"]))
        out = []
        for r in rows:
            local = local_info(match_local(entries, r))
            on_pc = set(local["files"]) if local else set()
            assets = json.loads(r["assets"])
            for i, a in enumerate(assets):
                a["on_pc"] = asset_filename(a, i) in on_pc
            out.append(
                {
                    "id": r["id"],
                    "tag_name": r["tag_name"],
                    "name": r["name"],
                    "body_html": r["body_html"],
                    "html_url": r["html_url"],
                    "published_at": r["published_at"],
                    "prerelease": bool(r["prerelease"]),
                    "assets": assets,
                    "local": local,
                }
            )
        return out


# ------------------------------------------------------------------ image search

IMG_TAG_RE = re.compile(r"<img\b[^>]*>", re.I)
IMG_SRC_RE = re.compile(r'\bsrc="([^"]+)"', re.I)
IMG_CANONICAL_RE = re.compile(r'\bdata-canonical-src="([^"]+)"', re.I)
BADGE_RE = re.compile(
    r"(shields\.io|badgen|badge|/workflows/|travis-ci|codecov|coveralls|star-history|contrib\.rocks|"
    r"\.svg(\?|$)|sanitize=true)",
    re.I,
)


WIKI_THUMB_SIZE_RE = re.compile(r"/\d+px-")


def _img(url: str, source: str, title: str = "", thumb: str | None = None) -> dict:
    if thumb is None and "/thumb/" in url and "wikimedia.org" in url:
        # Miniatura menor para a grade (evita limite de requisições); a grande fica para o download.
        thumb = WIKI_THUMB_SIZE_RE.sub("/330px-", url, count=1)
    return {"url": url, "thumb": thumb or url, "source": source, "title": title}


async def search_github_images(client: httpx.AsyncClient, owner: str, repo: str) -> list[dict]:
    results: list[dict] = []

    # Imagem de compartilhamento (a personalizada do repo, quando existir).
    og_url = f"https://opengraph.githubassets.com/1/{owner}/{repo}"
    if GITHUB_TOKEN:
        try:
            resp = await client.post(
                "https://api.github.com/graphql",
                json={
                    "query": "query($o:String!,$n:String!){repository(owner:$o,name:$n){openGraphImageUrl}}",
                    "variables": {"o": owner, "n": repo},
                },
                headers=gh_headers(),
                timeout=15,
            )
            og_url = resp.json()["data"]["repository"]["openGraphImageUrl"] or og_url
        except Exception:  # noqa: BLE001 - cai para a imagem padrão
            pass
    results.append(_img(og_url, "GitHub", "Repository social image"))

    try:
        info = await gh_get(client, f"/repos/{owner}/{repo}")
        avatar = (info.get("owner") or {}).get("avatar_url")
        if avatar:
            results.append(_img(avatar, "GitHub", "Owner avatar"))
    except GitHubError:
        pass

    # Imagens do README (logos, screenshots), ignorando badges.
    try:
        headers = gh_headers()
        headers["Accept"] = "application/vnd.github.html"
        resp = await client.get(f"https://api.github.com/repos/{owner}/{repo}/readme", headers=headers, timeout=15)
        if resp.status_code == 200:
            base = f"https://raw.githubusercontent.com/{owner}/{repo}/HEAD/"
            seen: set[str] = set()
            for tag in IMG_TAG_RE.findall(resp.text):
                src_match = IMG_SRC_RE.search(tag)
                if not src_match:
                    continue
                src = src_match.group(1).replace("&amp;", "&")
                # Imagens externas vêm pelo proxy "camo"; a URL original diz se é badge.
                canonical = IMG_CANONICAL_RE.search(tag)
                original = canonical.group(1) if canonical else src
                if not src.startswith("http"):
                    src = str(httpx.URL(base).join(src.lstrip("/")))
                if BADGE_RE.search(original) or BADGE_RE.search(src) or src in seen:
                    continue
                seen.add(src)
                results.append(_img(src, "README", "README image"))
                if len(seen) >= 12:
                    break
    except httpx.HTTPError:
        pass
    return results


def wikimedia_json(resp: httpx.Response) -> dict:
    if resp.status_code == 403:
        raise WikimediaBlocked()
    resp.raise_for_status()
    return resp.json()


async def search_wikipedia_images(client: httpx.AsyncClient, query: str, lang: str) -> list[dict]:
    resp = await client.get(
        f"https://{lang}.wikipedia.org/w/api.php",
        params={
            "action": "query", "format": "json", "generator": "search", "gsrsearch": query,
            "gsrlimit": 8, "prop": "pageimages", "piprop": "thumbnail", "pithumbsize": 800,
        },
        headers={"User-Agent": IMG_USER_AGENT},
        timeout=15,
    )
    pages = sorted(wikimedia_json(resp).get("query", {}).get("pages", {}).values(), key=lambda p: p.get("index", 0))
    return [
        _img(p["thumbnail"]["source"], "Wikipedia", p.get("title", ""))
        for p in pages
        if p.get("thumbnail")
    ]


async def search_commons_images(client: httpx.AsyncClient, query: str) -> list[dict]:
    resp = await client.get(
        "https://commons.wikimedia.org/w/api.php",
        params={
            "action": "query", "format": "json", "generator": "search", "gsrsearch": query,
            "gsrnamespace": 6, "gsrlimit": 16, "prop": "imageinfo", "iiprop": "url|mime", "iiurlwidth": 800,
        },
        headers={"User-Agent": IMG_USER_AGENT},
        timeout=15,
    )
    pages = sorted(wikimedia_json(resp).get("query", {}).get("pages", {}).values(), key=lambda p: p.get("index", 0))
    results = []
    for p in pages:
        info = (p.get("imageinfo") or [{}])[0]
        if not str(info.get("mime", "")).startswith("image/") or not info.get("thumburl"):
            continue
        title = p.get("title", "").removeprefix("File:").rsplit(".", 1)[0]
        results.append(_img(info["thumburl"], "Wikimedia", title))
    return results


async def search_site_images(url: str) -> list[dict]:
    """Imagens do próprio site (para links fora do GitHub)."""
    meta = await fetch_link_meta(url)
    results = []
    if meta.get("image"):
        results.append(_img(meta["image"], "Site", "Site social image"))
    results += [
        _img(u, "Site", "Site icon")
        for u in meta.get("icons", [])[:4]
        if not urlsplit(u).path.lower().endswith(".svg")  # SVG não é aceito como imagem
    ]
    return results


async def search_wikimedia(client: httpx.AsyncClient, query: str) -> tuple[str, list]:
    """Busca na Wikipédia (en/pt) e no Commons. Se não achar nada, tenta de novo
    sem as últimas palavras (ex.: "Visual Studio Code Insiders" -> "Visual Studio Code")."""
    words = query.split()
    groups: list = []
    for drop in range(0, min(3, len(words) - 1) + 1):
        attempt = " ".join(words[: len(words) - drop])
        groups = await asyncio.gather(
            search_wikipedia_images(client, attempt, "en"),
            search_wikipedia_images(client, attempt, "pt"),
            search_commons_images(client, attempt),
            return_exceptions=True,
        )
        if any(isinstance(g, WikimediaBlocked) for g in groups):
            break
        if any(isinstance(g, list) and g for g in groups):
            return attempt, groups
    return query, groups


@app.get("/api/image-search")
async def image_search(q: str = "", repo: str = ""):
    q = q.strip()[:120]
    used_query = q
    async with httpx.AsyncClient(follow_redirects=True) as client:
        tasks = []
        if repo.strip():
            try:
                src = classify_url(repo)
                if src["kind"] == "github":
                    tasks.append(search_github_images(client, src["owner"], src["repo"]))
                else:
                    tasks.append(search_site_images(src["link_url"]))
            except HTTPException:
                pass
        if q:
            tasks.append(search_wikimedia(client, q))
        raw_groups = await asyncio.gather(*tasks, return_exceptions=True)

    groups: list = []
    for group in raw_groups:
        if isinstance(group, tuple):  # resultado de search_wikimedia
            used_query, wiki_groups = group
            groups.extend(wiki_groups)
        else:
            groups.append(group)

    results, seen, notes = [], set(), []
    if used_query != q:
        notes.append(f'Nothing found for "{q}" on Wikipedia; showing results for "{used_query}".')
    for group in groups:
        if isinstance(group, WikimediaBlocked):
            note = "Wikipedia/Wikimedia refused the search. Set WIKIMEDIA_CONTACT in the .env file and restart the app."
            if note not in notes:
                notes.append(note)
            continue
        if isinstance(group, BaseException):
            log.warning("Image search failed: %r", group)
            continue
        for item in group:
            key = item["url"].split("?")[0] if "wikimedia.org" in item["url"] else item["url"]
            if key not in seen:
                seen.add(key)
                results.append(item)
    return {"results": results, "notes": notes}


class FavoriteIn(BaseModel):
    favorite: bool


@app.post("/api/repos/{repo_id}/favorite")
def set_favorite(repo_id: int, data: FavoriteIn):
    with db() as conn:
        get_repo_or_404(conn, repo_id)
        conn.execute("UPDATE repos SET favorite = ? WHERE id = ?", (1 if data.favorite else 0, repo_id))
        return repo_to_dict(conn, get_repo_or_404(conn, repo_id))


@app.post("/api/repos/{repo_id}/seen")
def mark_seen(repo_id: int):
    with db() as conn:
        get_repo_or_404(conn, repo_id)
        conn.execute(
            "UPDATE repos SET seen_published_at = COALESCE(?, seen_published_at) WHERE id = ?",
            (latest_published(conn, repo_id), repo_id),
        )
        return repo_to_dict(conn, get_repo_or_404(conn, repo_id))


@app.post("/api/repos/seen-all")
def mark_all_seen():
    with db() as conn:
        conn.execute(
            """UPDATE repos SET seen_published_at = COALESCE(
                   (SELECT MAX(published_at) FROM releases WHERE releases.repo_id = repos.id), seen_published_at)"""
        )
    return {"ok": True}


@app.post("/api/repos/{repo_id}/refresh")
async def refresh_one(repo_id: int):
    with db() as conn:
        row = get_repo_or_404(conn, repo_id)
    if row["kind"] == "link":
        await apply_link_meta(repo_id, row["link_url"])
    else:
        await refresh_repos([repo_id])
    with db() as conn:
        return repo_to_dict(conn, get_repo_or_404(conn, repo_id))


@app.post("/api/refresh")
async def refresh_all():
    return await refresh_repos()


# --------------------------------------------------------------------- downloads
#
# Cada release vai para DOWNLOAD_DIR/<nome-do-repo>/<tag>/ com todos os assets
# e o código-fonte (.zip). Um manifesto marca a pasta como "baixada".

DOWNLOAD_DIR = Path(os.getenv("DOWNLOAD_DIR") or BASE_DIR / "downloads")
MANIFEST_NAME = ".release-radar.json"
INVALID_PATH_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
WINDOWS_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}
DOWNLOAD_USER_AGENT = "ReleaseRadar/1.0 (self-hosted personal app)"


def safe_filename(text: str, fallback: str) -> str:
    """Nome válido no Windows (sem caracteres proibidos, sem nomes reservados)."""
    name = INVALID_PATH_CHARS.sub("_", text or "").strip().rstrip(". ")[:120]
    if not name:
        return fallback
    if name.split(".")[0].upper() in WINDOWS_RESERVED:
        name = f"_{name}"
    return name


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()[:60] or "repo"


def is_rolling_tag(tag: str) -> bool:
    """Tags sem número (nightly, devel-build, latest, beta...) costumam ser reaproveitadas:
    o projeto apaga a release e publica outra build com a mesma tag."""
    return not any(ch.isdigit() for ch in tag or "")


def release_folder_name(tag: str, published_at: str | None) -> str:
    name = safe_filename(tag, "release")
    if is_rolling_tag(tag) and published_at:
        # cada build com tag reaproveitada ganha a própria pasta: nightly_2026-12-10_1548
        name = f"{name}_{published_at[:10]}_{published_at[11:16].replace(':', '')}"
    return name


def release_dir(repo_name: str, tag: str, published_at: str | None) -> Path:
    return DOWNLOAD_DIR / slugify(repo_name) / release_folder_name(tag, published_at)


def read_manifests(repo_dir: Path) -> list[dict]:
    """Versões baixadas de um repositório (pastas com manifesto do app)."""
    out = []
    try:
        folders = [d for d in repo_dir.iterdir() if d.is_dir()]
    except OSError:
        return out
    for folder in folders:
        manifest = folder / MANIFEST_NAME
        if not manifest.is_file():
            continue
        try:
            data = json.loads(manifest.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        out.append({"folder": folder.name, "path": str(folder), **data})
    return out


def match_local(entries: list[dict], rel) -> dict | None:
    """Acha a pasta baixada de uma release (rel: linha de releases)."""
    for e in entries:
        if e.get("release_id") == rel["id"]:
            return e
    tag, published = rel["tag_name"], rel["published_at"] or ""
    plain = safe_filename(tag, "release")
    if not is_rolling_tag(tag):
        # mesma versão, mesmo que a release tenha sido republicada com outro id
        return next((e for e in entries if e["folder"] == plain), None)
    # Tag reaproveitada: outra build com a mesma tag NÃO conta. Sem release_id no manifesto
    # (pastas antigas), a pasta "nightly" só vale se foi baixada depois que esta build saiu.
    dated = release_folder_name(tag, published)
    for e in entries:
        if e.get("release_id") is not None:
            continue
        if e["folder"] == dated or (e["folder"] == plain and (e.get("downloaded_at") or "") >= published):
            return e
    return None


def local_info(entry: dict | None) -> dict | None:
    if not entry:
        return None
    return {"path": entry["path"], "downloaded_at": entry.get("downloaded_at"), "files": entry.get("files") or []}


def asset_filename(asset: dict, index: int) -> str:
    return safe_filename(asset.get("name"), f"asset-{index}")


class DownloadError(Exception):
    pass


download_jobs: dict[str, dict] = {}
download_slots = asyncio.Semaphore(2)  # no máximo 2 releases baixando ao mesmo tempo


def job_public(job: dict) -> dict:
    files = job["files"]
    known = [f for f in files if f["size"]]
    return {
        **{k: v for k, v in job.items() if not k.startswith("_")},
        "total_bytes": sum(f["size"] for f in known),
        "done_bytes": sum(min(f["done"], f["size"]) for f in known),
        "files_done": sum(1 for f in files if f["status"] in ("done", "skipped")),
    }


async def download_file(client: httpx.AsyncClient, f: dict, dest: Path) -> None:
    target = dest / f["name"]
    if f["size"] and target.exists() and target.stat().st_size == f["size"]:
        f["done"], f["status"] = f["size"], "skipped"  # já baixado antes
        return
    f["done"], f["status"] = 0, "running"
    part = target.with_name(target.name + ".part")
    async with client.stream("GET", f["url"]) as resp:
        if resp.status_code >= 400:
            raise DownloadError(f"{f['name']}: GitHub answered HTTP {resp.status_code}")
        if not f["size"]:
            f["size"] = int(resp.headers.get("content-length") or 0) or None
        with open(part, "wb") as fh:
            async for chunk in resp.aiter_bytes(256 * 1024):
                fh.write(chunk)
                f["done"] += len(chunk)
    part.replace(target)
    if not f["size"]:
        f["size"] = f["done"]
    f["status"] = "done"


async def run_download_job(job: dict) -> None:
    dest = Path(job["dest"])
    try:
        async with download_slots:
            job["status"] = "running"
            dest.mkdir(parents=True, exist_ok=True)
            timeout = httpx.Timeout(30.0, read=120.0)
            async with httpx.AsyncClient(
                follow_redirects=True, timeout=timeout, headers={"User-Agent": DOWNLOAD_USER_AGENT}
            ) as client:
                for f in job["files"]:
                    try:
                        await download_file(client, f, dest)
                    except BaseException:
                        f["status"] = "error"
                        raise
            manifest = dest / MANIFEST_NAME
            previous: list[str] = []
            try:
                previous = json.loads(manifest.read_text(encoding="utf-8")).get("files") or []
            except (OSError, ValueError):
                pass
            names = [f["name"] for f in job["files"]]
            names += [n for n in previous if n not in names and (dest / n).exists()]
            manifest.write_text(
                json.dumps(
                    {
                        "repo": job["repo_slug"],
                        "name": job["repo_name"],
                        "tag": job["tag"],
                        "release_id": job["release_id"],
                        "published_at": job["published_at"],
                        "release_url": job["release_url"],
                        "downloaded_at": now_iso(),
                        "source": job["source_file"],
                        "files": names,
                    },
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )
            job["status"] = "done"
            log.info("Download finished: %s %s -> %s", job["repo_name"], job["tag"], dest)
    except asyncio.CancelledError:
        job["status"] = "cancelled"
    except (httpx.HTTPError, DownloadError, OSError) as exc:
        job["status"] = "error"
        job["error"] = str(exc) or exc.__class__.__name__
        log.warning("Download failed (%s %s): %s", job["repo_name"], job["tag"], job["error"])
    finally:
        job["finished_at"] = now_iso()
        for part in dest.glob("*.part") if dest.exists() else []:
            part.unlink(missing_ok=True)


class DownloadIn(BaseModel):
    assets: list[int] | None = None  # índices dos assets escolhidos; None = todos


@app.post("/api/releases/{release_id}/download", status_code=202)
async def start_download(release_id: int, payload: DownloadIn | None = None):
    for job in download_jobs.values():
        if job["release_id"] == release_id and job["status"] in ("queued", "running"):
            return job_public(job)

    with db() as conn:
        rel = conn.execute("SELECT * FROM releases WHERE id = ?", (release_id,)).fetchone()
        if not rel:
            raise HTTPException(404, "Release not found.")
        repo = get_repo_or_404(conn, rel["repo_id"])

    tag = rel["tag_name"]
    chosen = None if payload is None or payload.assets is None else set(payload.assets)
    files = [
        {"name": asset_filename(a, i), "url": a["url"], "size": a.get("size"), "done": 0, "status": "pending"}
        for i, a in enumerate(json.loads(rel["assets"]))
        if a.get("url") and (chosen is None or i in chosen)
    ]
    safe_tag = "/".join(quote(part, safe="") for part in tag.split("/"))
    source_file = safe_filename(f"{repo['repo']}-{tag}-source.zip", "source.zip")
    files.append(
        {
            "name": source_file,
            "url": f"https://github.com/{repo['owner']}/{repo['repo']}/archive/refs/tags/{safe_tag}.zip",
            "size": None,
            "done": 0,
            "status": "pending",
        }
    )
    job = {
        "id": uuid.uuid4().hex[:12],
        "release_id": release_id,
        "repo_id": repo["id"],
        "repo_name": repo["name"],
        "repo_slug": f"{repo['owner']}/{repo['repo']}",
        "tag": tag,
        "published_at": rel["published_at"],
        "source_file": source_file,
        "release_url": rel["html_url"],
        "dest": str(release_dir(repo["name"], tag, rel["published_at"])),
        "status": "queued",
        "error": None,
        "created_at": now_iso(),
        "finished_at": None,
        "files": files,
    }
    download_jobs[job["id"]] = job
    job["_task"] = asyncio.create_task(run_download_job(job))
    return job_public(job)


@app.get("/api/downloads")
def list_downloads():
    return [job_public(j) for j in sorted(download_jobs.values(), key=lambda j: j["created_at"], reverse=True)]


@app.post("/api/downloads/{job_id}/cancel")
def cancel_download(job_id: str):
    job = download_jobs.get(job_id)
    if not job:
        raise HTTPException(404, "Download not found.")
    if job["status"] in ("queued", "running"):
        job["_task"].cancel()
    return job_public(job)


@app.post("/api/downloads/clear")
def clear_downloads():
    for job_id in [k for k, j in download_jobs.items() if j["status"] not in ("queued", "running")]:
        del download_jobs[job_id]
    return {"ok": True}


class FolderIn(BaseModel):
    path: str | None = None


@app.post("/api/open-folder")
def open_folder(data: FolderIn):
    """Abre a pasta no Explorer. Só aceita pastas dentro de DOWNLOAD_DIR."""
    root = DOWNLOAD_DIR.resolve()
    root.mkdir(parents=True, exist_ok=True)
    target = Path(data.path).resolve() if data.path else root
    if target != root and root not in target.parents:
        raise HTTPException(400, "This folder is outside the downloads folder.")
    if not target.is_dir():
        raise HTTPException(404, "Folder not found (was it deleted?).")
    if sys.platform == "win32":
        os.startfile(target)  # noqa: S606 - abre o Explorer no PC do próprio usuário
    else:
        try:
            subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(target)])
        except OSError as exc:
            raise HTTPException(501, f"Could not open a file manager. The folder is: {target}") from exc
    return {"ok": True}


# ------------------------------------------------------------- limpeza de versões
#
# Procura as versões baixadas de cada repositório e sugere apagar as antigas
# (mantendo a mais nova). Nada é apagado de vez: tudo vai para a Lixeira.


def folder_size(path: Path) -> int:
    total = 0
    for f in path.rglob("*"):
        try:
            if f.is_file():
                total += f.stat().st_size
        except OSError:
            pass
    return total


def source_files(folder: Path, entry: dict) -> set[str]:
    names = {entry["source"]} if entry.get("source") else set()
    names |= {n for n in entry.get("files") or [] if n.endswith("-source.zip")}
    return {n for n in names if (folder / n).is_file()}


def inside_downloads(path: str) -> Path:
    root = DOWNLOAD_DIR.resolve()
    target = Path(path).resolve()
    # só pastas de versão: DOWNLOAD_DIR/<repo>/<versão>/ com manifesto do app
    if target.parent.parent != root or not (target / MANIFEST_NAME).is_file():
        raise HTTPException(400, f"Invalid folder for cleanup: {path}")
    return target


def to_recycle_bin(paths: list[Path]) -> None:
    """Move arquivos/pastas para a Lixeira do sistema (dá para restaurar)."""
    if not paths:
        return
    if sys.platform != "win32":
        from send2trash import send2trash

        try:
            for path in paths:
                send2trash(str(path))
        except OSError as exc:
            raise HTTPException(500, f"Could not move the files to the Recycle Bin: {exc}") from exc
        return
    import ctypes
    from ctypes import wintypes

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [
            ("hwnd", wintypes.HWND),
            ("wFunc", wintypes.UINT),
            ("pFrom", wintypes.LPCWSTR),
            ("pTo", wintypes.LPCWSTR),
            ("fFlags", ctypes.c_uint16),
            ("fAnyOperationsAborted", wintypes.BOOL),
            ("hNameMappings", ctypes.c_void_p),
            ("lpszProgressTitle", wintypes.LPCWSTR),
        ]

    FO_DELETE, FOF_SILENT, FOF_NOCONFIRMATION, FOF_ALLOWUNDO, FOF_NOERRORUI = 3, 0x4, 0x10, 0x40, 0x400
    op = SHFILEOPSTRUCTW(
        wFunc=FO_DELETE,
        pFrom="\0".join(str(p) for p in paths) + "\0\0",
        fFlags=FOF_SILENT | FOF_NOCONFIRMATION | FOF_ALLOWUNDO | FOF_NOERRORUI,
    )
    result = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
    if result != 0 or op.fAnyOperationsAborted:
        raise HTTPException(500, f"Windows could not move the files to the Recycle Bin (code {result}). Is a file open?")


@app.get("/api/cleanup")
def cleanup_scan():
    root = DOWNLOAD_DIR
    if not root.is_dir():
        return {"download_dir": str(root), "repos": []}
    with db() as conn:
        names = {slugify(r["name"]): r["name"] for r in conn.execute("SELECT name FROM repos")}
        published = {}
        for r in conn.execute(
            "SELECT p.name, r.id, r.tag_name, r.published_at FROM releases r JOIN repos p ON p.id = r.repo_id"
        ):
            published[r["id"]] = r["published_at"]
            published[(slugify(r["name"]), r["tag_name"])] = r["published_at"]

    repos = []
    for repo_dir in sorted(d for d in root.iterdir() if d.is_dir()):
        versions = []
        for e in read_manifests(repo_dir):
            folder = Path(e["path"])
            src = source_files(folder, e)
            size = folder_size(folder)
            src_size = sum((folder / n).stat().st_size for n in src)
            when = (
                e.get("published_at")
                or published.get(e.get("release_id"))
                or published.get((repo_dir.name, e.get("tag")))
                or e.get("downloaded_at")
                or ""
            )
            versions.append(
                {
                    "path": e["path"],
                    "folder": e["folder"],
                    "tag": e.get("tag") or e["folder"],
                    "published_at": when,
                    "downloaded_at": e.get("downloaded_at"),
                    "size": size,
                    "source_size": src_size,
                    "has_source": bool(src),
                    "only_source": bool(src) and size - src_size < 4096,  # sobrou só o código-fonte (+ manifesto)
                }
            )
        versions.sort(key=lambda v: (v["published_at"], v["downloaded_at"] or ""), reverse=True)
        # Dev builds (tag reaproveitada: nightly, devel-build...) não disputam com as versões:
        # fica a versão normal mais nova e, à parte, a build mais nova de cada tag de dev.
        kept: set[str] = set()
        for v in versions:
            v["dev"] = is_rolling_tag(v["tag"])
            group = f"dev:{v['tag']}" if v["dev"] else "release"
            if group not in kept:
                kept.add(group)
                v["newest"] = True
        if all(v.get("newest") for v in versions):
            continue  # nada antigo para sugerir
        repos.append({"slug": repo_dir.name, "name": names.get(repo_dir.name, repo_dir.name), "versions": versions})
    repos.sort(key=lambda r: r["name"].lower())
    return {"download_dir": str(root), "repos": repos}


class CleanupItem(BaseModel):
    path: str
    keep_source: bool = True


class CleanupIn(BaseModel):
    items: list[CleanupItem]


@app.post("/api/cleanup")
def cleanup_run(data: CleanupIn):
    active = {Path(j["dest"]).resolve() for j in download_jobs.values() if j["status"] in ("queued", "running")}
    to_trash: list[Path] = []
    manifests: list[tuple[Path, dict, list[str]]] = []
    folders = 0
    for item in data.items:
        folder = inside_downloads(item.path)
        if folder in active:
            raise HTTPException(409, f"{folder.name} is being downloaded right now.")
        entry = next((e for e in read_manifests(folder.parent) if Path(e["path"]).resolve() == folder), {})
        keep = source_files(folder, entry) if item.keep_source else set()
        if keep:
            removed = [c for c in folder.iterdir() if c.name not in keep and c.name != MANIFEST_NAME]
            to_trash += removed
            manifests.append((folder, entry, sorted(keep)))
        else:
            to_trash.append(folder)
        folders += 1
    freed = sum(folder_size(p) if p.is_dir() else p.stat().st_size for p in to_trash)
    to_recycle_bin(to_trash)

    for folder, entry, kept in manifests:  # manifesto passa a listar só o que ficou
        data_out = {k: v for k, v in entry.items() if k not in ("folder", "path")}
        data_out["files"] = kept
        (folder / MANIFEST_NAME).write_text(json.dumps(data_out, ensure_ascii=False, indent=2), encoding="utf-8")
    for item in data.items:  # remove a pasta do repositório se ficou vazia
        parent = Path(item.path).resolve().parent
        try:
            parent.rmdir()
        except OSError:
            pass
    log.info("Cleanup: %d versions, %d bytes to the Recycle Bin", folders, freed)
    return {"versions": folders, "freed": freed}


app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
