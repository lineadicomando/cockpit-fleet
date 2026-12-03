"""Files of a project in a home: what fleet project extract writes and
fleet project extracted keeps up to date, as the user, with no privilege.

A file is taken with file.download (audited as a copy), written under
[projects] extract_dir in a folder per project, with the project's path and
executable bit, and noted in the user's EXTRACTED file: its project, path,
target and digest. It is brought up to date only when asked, and never over
a file changed in the home since: what is extracted runs out of the sandbox
with the user's privileges, so a change of the project is shown first.
"""

import base64
import difflib
import hashlib
import io
import json
import os
import tarfile
import tempfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

# In the home of the user.
EXTRACTED = Path(".local/state/cockpit-fleet/extracted.json")
# Lines of a diff shown for one file.
MAX_DIFF_LINES = 400


class ExtractError(Exception):
    """What cannot be extracted, said to the person."""


@dataclass(frozen=True)
class Piece:
    """One file of a project, as file.download gave it."""

    path: str
    data: bytes
    executable: bool


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def project_path(path: str) -> str:
    """A path of a project as typed: relative, no "..", no empty part."""
    text = path.rstrip("/")
    clean = PurePosixPath(text)
    if not text or clean.is_absolute() or ".." in clean.parts or "." in text.split("/") \
            or "\x00" in text:
        raise ExtractError(f"not a path of a project: {path!r}")
    return str(clean)


def pieces(answer: dict, path: str) -> tuple[list[Piece], int]:
    """The files of a file.download answer for PATH, and how many entries of
    an archive were left out (links and the like, which fleetctl does not
    pack anyway). Every name is checked: none leaves PATH."""
    if not answer["archive"]:
        return [Piece(path, base64.b64decode(answer["data"]),
                      bool(answer.get("executable")))], 0
    top = PurePosixPath(path)
    found, skipped = [], 0
    with tarfile.open(fileobj=io.BytesIO(base64.b64decode(answer["data"])), mode="r:gz") as tar:
        for member in tar:
            name = PurePosixPath(member.name)
            if name.is_absolute() or ".." in name.parts or name.parts[:1] != (top.name,):
                raise ExtractError(f"the archive of {path} holds {member.name!r}")
            if member.isdir():
                continue
            if not member.isfile():
                skipped += 1
                continue
            source = tar.extractfile(member)
            data = source.read() if source is not None else b""
            found.append(Piece(str(top.parent / name), data, bool(member.mode & 0o100)))
    return found, skipped


# --- the file of what was extracted ----------------------------------------------------------

def load(home: Path) -> list[dict]:
    try:
        data = json.loads((home / EXTRACTED).read_text())
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as error:
        raise ExtractError(f"cannot read ~/{EXTRACTED}: {error}") from None
    entries = data.get("files") if isinstance(data, dict) else None
    if not isinstance(entries, list):
        raise ExtractError(f"~/{EXTRACTED} is not what fleet writes")
    return [entry for entry in entries if isinstance(entry, dict) and "target" in entry]


def save(home: Path, entries: list[dict]) -> None:
    target = home / EXTRACTED
    _mkdirs(target.parent)
    text = json.dumps({"files": sorted(entries, key=lambda entry: entry["target"])}, indent=2)
    _replace(target, text.encode() + b"\n", 0o600)


def note(entries: list[dict], entry: dict) -> list[dict]:
    """ENTRIES with ENTRY in place of any for its target."""
    return [*(old for old in entries if old["target"] != entry["target"]), entry]


# --- the home ------------------------------------------------------------------------------

def local(target: Path) -> bytes | None:
    """What is at TARGET now: None when there is nothing, or no plain file."""
    try:
        if target.is_symlink() or not target.is_file():
            return None
        return target.read_bytes()
    except OSError:
        return None


def check(target: Path, data: bytes, entries: list[dict]) -> str:
    """How DATA would reach TARGET: "new" where nothing is, "same" where the
    file is already that, "ours" over a file extracted before and unchanged
    since; "conflict" over anything else, which is never overwritten."""
    if not os.path.lexists(target):
        return "new"
    now = local(target)
    if now is None:
        return "conflict"
    if now == data:
        return "same"
    noted = next((entry for entry in entries if entry["target"] == str(target)), None)
    return "ours" if noted is not None and noted["sha256"] == digest(now) else "conflict"


def write(target: Path, data: bytes, executable: bool) -> None:
    """DATA at TARGET, whole or not at all, for the user alone."""
    _mkdirs(target.parent)
    _replace(target, data, 0o700 if executable else 0o600)


def _mkdirs(directory: Path) -> None:
    missing = []
    while not directory.exists():
        missing.append(directory)
        directory = directory.parent
    for made in reversed(missing):
        made.mkdir(mode=0o700)


def _replace(target: Path, data: bytes, mode: int) -> None:
    fd, name = tempfile.mkstemp(prefix=".fleet-", suffix=".tmp", dir=target.parent)
    temporary = Path(name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        temporary.chmod(mode)
        temporary.replace(target)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise


# --- what changed ------------------------------------------------------------------------------

def diff(before: bytes | None, after: bytes, name: str) -> str:
    """A unified diff from BEFORE (None: nothing) to AFTER, cut at
    MAX_DIFF_LINES; a line only for a file that is not text."""
    try:
        old = "" if before is None else before.decode()
        new = after.decode()
    except UnicodeDecodeError:
        return f"{name}: not text, {len(after)} bytes\n"
    lines = list(difflib.unified_diff(old.splitlines(keepends=True),
                                      new.splitlines(keepends=True),
                                      f"{name} (here)", f"{name} (project)"))
    if len(lines) > MAX_DIFF_LINES:
        lines = [*lines[:MAX_DIFF_LINES], f"... {len(lines) - MAX_DIFF_LINES} lines more\n"]
    return "".join(line if line.endswith("\n") else line + "\n" for line in lines)


def shown(target: str, home: Path) -> str:
    """TARGET with ~ for the home."""
    try:
        return "~/" + str(Path(target).relative_to(home))
    except ValueError:
        return target
