"""Every text must have a Portuguese version, and no translation may be left unused."""
import ast
import json
import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).parent.parent
I18N = (ROOT / "static/i18n.js").read_text("utf-8")
STRING = r'"(?:[^"\\]|\\.)*"'


def table(name):
    body = re.search(rf"const {name} = \{{(.*?)\n\}};", I18N, re.S).group(1)
    return {json.loads(k): json.loads(v) for k, v in re.findall(rf"({STRING}): ({STRING})", body)}


def js_texts():
    code = (ROOT / "static/app.js").read_text("utf-8")
    found = set()
    for call in re.findall(rf"\bt\(((?:[^\"()]|{STRING})*)", code):
        strings = re.findall(rf"(=== )?({STRING})", call.split(", {")[0])
        found |= {json.loads(s) for compared, s in strings if not compared}
    return found


class PageTexts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.found, self.skip = set(), 0

    def handle_starttag(self, tag, attrs):
        self.skip += tag in ("script", "title")
        self.found |= {v for k, v in attrs if k in ("title", "placeholder", "aria-label")}

    def handle_endtag(self, tag):
        self.skip -= tag in ("script", "title")

    def handle_data(self, data):
        if not self.skip and re.search(r"[A-Za-z]", data):
            self.found.add(data.strip())


def page_texts():
    page = (ROOT / "static/index.html").read_text("utf-8")
    rich = set(re.findall(r"<(?:span|p)[^>]* data-i18n>(.*?)</(?:span|p)>", page))
    parser = PageTexts()
    parser.feed(re.sub(r"<(span|p)[^>]* data-i18n>.*?</\1>", "", page))
    return (parser.found | rich) - {"Release Radar"}


def server_texts():
    """Texts of HTTPException, GitHubError, DownloadError and of the errors saved in the database."""
    def text(node):
        if isinstance(node, ast.JoinedStr):
            return "".join(v.value if isinstance(v, ast.Constant) else "{}" for v in node.values)
        return node.value if isinstance(node, ast.Constant) and isinstance(node.value, str) else None

    found = set()
    for node in ast.walk(ast.parse((ROOT / "app/main.py").read_text("utf-8"))):
        if isinstance(node, ast.Call) and getattr(node.func, "id", "") in ("HTTPException", "GitHubError", "DownloadError"):
            found |= {text(a) for a in node.args} - {None}
    return found


def test_page_and_script_texts_are_translated():
    used = js_texts() | page_texts()
    assert used - table("PT").keys() == set()
    assert table("PT").keys() - used == set()


def test_server_messages_are_translated():
    known = {re.sub(r"\{\w+\}", "{}", k) for k in table("PT_SERVER")}
    assert server_texts() - known == set()


def test_translations_keep_the_placeholders():
    for source, translated in {**table("PT"), **table("PT_SERVER")}.items():
        assert sorted(re.findall(r"\{\w+\}", source)) == sorted(re.findall(r"\{\w+\}", translated)), source
