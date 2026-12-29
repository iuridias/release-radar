# Release Radar

[![Tests](https://github.com/iuridias/release-radar/actions/workflows/tests.yml/badge.svg)](https://github.com/iuridias/release-radar/actions/workflows/tests.yml)

A local app that follows the releases of the GitHub repositories you care about. It highlights what is new, shows the full release history and downloads the files to an organized folder on your PC.

![Release Radar home page with followed repositories and new releases highlighted](docs/home.jpg)

Made for my own use: I follow more than 100 open source projects, and checking each page by hand was not practical.

## Features

- **New releases highlighted** with a badge on the card, a banner and a counter in the browser tab. Opening a repository marks it as seen.
- **Automatic checks** when the app starts and then every hour (configurable), with several repositories checked at the same time.
- **Downloads with progress**: choose the files of a release, cancel at any time, and skip files already on the PC. Each version gets its own folder.
- **Cleanup of old versions**: suggests what to remove and always keeps the newest one. Files go to the Recycle Bin (or the trash, on Linux and macOS), never deleted for good.
- **Organization** with categories, favorites, search and custom images. Links to other sites can be saved as shortcuts.
- **English and Portuguese** (chosen from the browser language), light and dark themes.

![Release details with the list of files to download](docs/release.jpg)

## Running it

You need Python 3.11+.

**Windows:** double-click `start.bat` and open http://127.0.0.1:8000. The first run creates the environment and installs the dependencies.

**Linux and macOS:** run `./start.sh` in the project folder and open the same address. On Debian and Ubuntu, you may need to install `python3-venv` first.

To use another port, set the `PORT` variable, for example `PORT=9000 ./start.sh`.

### GitHub token (optional)

Without a token, GitHub allows 60 requests per hour, enough for a few repositories. With one, the limit is 5000. Create a [fine-grained token](https://github.com/settings/personal-access-tokens) with read access to public repositories only, put it in the `.env` file as `GITHUB_TOKEN=...` and restart the app. The other settings are explained in [`.env.example`](.env.example).

## How it works

| Part | Technology |
| --- | --- |
| API, GitHub sync and downloads | Python, FastAPI, httpx (async) |
| Data | SQLite |
| Interface | HTML, CSS and JavaScript, no framework or build step |
| Tests | pytest, with GitHub replaced by a fake server |

Some decisions worth mentioning:

- **Conditional requests (ETag):** the app asks GitHub "has anything changed?". When nothing has, an authenticated check does not count against the API limit.
- **Reused tags:** projects that publish every build as `nightly` replace the same release over and over. Each build is treated as a new release and gets a dated folder.
- **Local only:** the app has no login, so it only accepts requests from its own page. Another website open in the same browser cannot use it, not even through a fake host name (DNS rebinding).
- **Safe file operations:** file names are sanitized, and the cleanup only touches folders created by the app inside the downloads folder.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest
```

The tests do not access the internet or your data, and GitHub Actions runs them on Windows, Linux and macOS after every push. One of them fails if any text on the screen is missing its Portuguese translation.
