"""Life cycle of a job: prepare its directory, queue it, start it, collect it.

There is no daemon keeping track of jobs. The state lives in the runs table
and is brought up to date by reconcile(), which is called when a run unit
ends (cockpit-fleet-finish@.service) and whenever runs are read.
"""

import errno
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import traceback
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from . import journal, notify, paths, store
from .errors import BadRequest, Conflict, FleetError, Unavailable
from .names import check_id
from .runner import CHECK_RCS, is_commit
from .validators import check_key_type, check_known_host

MAX_PROJECT_FILES = 20_000
MAX_PROJECT_BYTES = 500 * 1024 * 1024
# A unit that is neither active nor finished this long after its start is
# lost. Longer than giving it the store (storage.FARM_LOCK_WAIT) and starting
# its unit (_UNIT_TIMEOUT) take at most: started_at is set before both. A
# start still waiting past it has a job queued, which _unit_active counts.
_START_GRACE = 90

ACTIVE = ("queued", "running")
# Prepared, and held until someone approves it (see approvals.py).
WAITING = "pending_approval"

# Where a project may list the collections it needs; the first one found counts.
REQUIREMENTS = ("collections/requirements.yml", "collections/requirements.yaml",
                "requirements.yml", "requirements.yaml")
MAX_REQUIREMENTS = 256 * 1024
_DIGEST_RE = re.compile(r"[0-9a-f]{64}")


def run_dir(run_id: str) -> Path:
    return paths.RUNS_DIR / check_id(run_id, "run id")


# What a run leaves of its own beyond its output: result.json, inventory.json
# (until it is collected).
MAX_RUN_FILE = 64 * 1024 * 1024


def open_run_file(directory: Path, name: str, mode: str = "rb", **options):
    """A file in a run's directory, opened for reading. The run may write
    there, so it may have put a link in its place, which is not followed, or
    a FIFO, which is not waited on: either is as if the file were missing."""
    dir_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC,
                     dir_fd=dir_fd)
    except OSError as error:
        if error.errno == errno.ELOOP:
            raise FileNotFoundError(errno.ENOENT, "not a regular file", name) from None
        raise
    finally:
        os.close(dir_fd)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise FileNotFoundError(errno.ENOENT, "not a regular file", name)
    os.set_blocking(fd, True)
    return os.fdopen(fd, mode, **options)


def read_run_file(directory: Path, name: str, limit: int = MAX_RUN_FILE) -> bytes:
    """The whole of a small file of a run, refused above LIMIT bytes."""
    with open_run_file(directory, name) as source:
        data = source.read(limit + 1)
    if len(data) > limit:
        raise ValueError(f"{name} is larger than {limit} bytes")
    return data


def secret_name(credential_id: str, field: str) -> str:
    return f"c-{credential_id}-{field}"


def secret_file(credential_id: str, field: str) -> Path:
    return paths.SECRETS_DIR / (secret_name(credential_id, field) + ".cred")


def create_dir(run_id: str) -> Path:
    directory = run_dir(run_id)
    directory.mkdir(mode=0o700)
    (directory / "creds").mkdir(mode=0o700)
    # Bound by the unit over the account's ~/.ansible, where Ansible keeps the
    # temporary files of what runs on the controller (a get_url delegated to
    # it, say): on disk, not in the memory of a tmpfs.
    (directory / "scratch" / "remote_tmp").mkdir(mode=0o700, parents=True)
    return directory


def add_secret(directory: Path, credential_id: str | None, field: str, purpose: str) -> None:
    """Give the run the ciphertext of one secret, if that secret is set."""
    if credential_id is None:
        return
    source = secret_file(credential_id, field)
    if source.is_file():
        shutil.copyfile(source, directory / "creds" / purpose)


def take_answer(directory: Path, ticket: str, purpose: str) -> None:
    """Move the ciphertext of a secret answer into the run. It serves one run."""
    source = paths.ANSWERS_DIR / f"{ticket}.cred"
    # Taken first by a rename, which only one of two launches with it can do;
    # then copied, as /run is another file system, and the copy the account's.
    claimed = paths.ANSWERS_DIR / f".{ticket}.{os.getpid()}"
    try:
        os.rename(source, claimed)
    except FileNotFoundError:
        raise BadRequest(
            "a secret answer has expired or was already used: enter it again") from None
    try:
        shutil.copyfile(claimed, directory / "creds" / purpose)
    finally:
        claimed.unlink(missing_ok=True)


# What the units of the service (the scheduler, the end of a run) do not see:
# ProtectHome and PrivateTmp hide it. A project there would work when launched
# from the interface, through sudo, and fail whenever a timer started it.
HIDDEN_FROM_UNITS = ("/home", "/root", "/run/user", "/tmp", "/var/tmp")  # noqa: S108


def hidden_from_units(path: str | Path) -> str | None:
    """The directory of HIDDEN_FROM_UNITS that PATH, or where it leads, is in."""
    for candidate in (Path(path), Path(path).resolve()):
        for hidden in HIDDEN_FROM_UNITS:
            if candidate == Path(hidden) or candidate.is_relative_to(hidden):
                return hidden
    return None


def project_tree(project, config) -> Path:
    """Where the files of a project are on this machine."""
    if project["kind"] in ("git", "managed", "archive"):
        # The account's own: resolved only so that a link of the system on the
        # way (/var, say) does not stop snapshot(), which follows none.
        tree = (paths.PROJECTS_DIR / project["id"] / "tree").resolve()
        if not tree.is_dir():
            raise Conflict("this project has no files yet: upload an archive"
                           if project["kind"] == "archive"
                           else "this project has not been synchronised yet")
        return tree
    hidden = hidden_from_units(project["path"])
    if hidden:
        raise Conflict(f"{project['path']} is under {hidden}, which the scheduler and the"
                       " other units of Fleet cannot see: move it under a directory of"
                       " local_roots, or bind-mount it there to keep it where it is")
    tree = Path(project["path"]).resolve()
    roots = [Path(root).resolve() for root in config.local_project_roots]
    if not any(tree == root or tree.is_relative_to(root) for root in roots):
        raise Conflict(f"{project['path']} is not under a directory allowed in config.toml")
    if not tree.is_dir():
        raise Conflict(f"{project['path']} is not a directory that the service account"
                       " can see")
    return tree


_DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC


def open_tree(tree: Path) -> int:
    """A directory, opened part by part from /, following no link: TREE is a
    resolved path, and what changed since it was resolved is refused."""
    fd = os.open("/", _DIR_FLAGS)
    try:
        for part in tree.parts[1:]:
            child = os.open(part, _DIR_FLAGS, dir_fd=fd)
            os.close(fd)
            fd = child
    except BaseException:
        os.close(fd)
        raise
    return fd


# How long a copy for a run waits for a change of the files to end.
TREE_LOCK_WAIT = 60


def _tree_home(tree: Path) -> Path | None:
    """The home of the managed tree that TREE is in, or is: a project's or a
    managed inventory's, whose lock files.locked() takes to change it."""
    try:
        tree = tree.resolve()
    except OSError:
        return None
    for root in (paths.PROJECTS_DIR, paths.INVENTORIES_DIR):
        root = root.resolve()
        if tree.is_relative_to(root):
            parts = tree.relative_to(root).parts
            if len(parts) >= 2 and parts[1] == "tree":
                return root / parts[0]
    return None


@contextmanager
def tree_locked(home: Path | None, exclusive: bool) -> Iterator[None]:
    """The lock of a managed tree: shared to copy it, exclusive to change it,
    so that a run never takes files half changed. The same lock as
    files.locked(), on another descriptor: never taken by who holds that."""
    if home is None or not home.is_dir():
        yield
        return
    fd = os.open(home / "lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        if not store.flock_within(fd, TREE_LOCK_WAIT, exclusive):
            raise Unavailable("the files are being changed: try again in a while")
        yield
    finally:
        os.close(fd)


def snapshot(tree: Path, destination: Path, what: str = "project",
             run_directory: Path | None = None) -> list[str]:
    """Copy a project for one run. Symbolic links are copied, never followed:
    each directory and file is opened from the one that holds it, so a local
    tree that its owner changes while it is copied cannot lead outside it.

    What the service account cannot read (logs a tool of the owner left in a
    local project, say) is left out rather than failing the run, and told at
    the start of the run's output, in RUN_DIRECTORY (the directory
    DESTINATION is in if None), as paths of WHAT. Returns the paths left
    out, relative to the tree."""
    counts = [0, 0]
    skipped: list[str] = []
    with tree_locked(_tree_home(tree), exclusive=False):
        try:
            fd = open_tree(tree)
        except OSError as error:
            raise Conflict(f"cannot read the {what}: {error.strerror}") from None
        try:
            _copy_tree(fd, destination, counts, skipped, "")
        finally:
            os.close(fd)
    if skipped:
        _tell_skipped(run_directory or destination.parent, skipped, what)
    return skipped


# How many of the paths left out a run's output names.
SKIPPED_SHOWN = 20


def _tell_skipped(directory: Path, skipped: list[str], what: str) -> None:
    lines = [f"fleet: {len(skipped)} paths of the {what} were left out of this run:"
             " the service account cannot read them\n"]
    lines += [f"  {path}\n" for path in skipped[:SKIPPED_SHOWN]]
    if len(skipped) > SKIPPED_SHOWN:
        lines.append(f"  and {len(skipped) - SKIPPED_SHOWN} more\n")
    fd = os.open(directory / "stdout.log",
                 os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    with os.fdopen(fd, "w", errors="replace") as log:
        log.write("".join(lines))


def _copy_tree(source: int, target: Path, counts: list[int], skipped: list[str],
               prefix: str) -> None:
    target.mkdir(mode=0o700, parents=True, exist_ok=True)
    with os.scandir(source) as entries:
        names = sorted(entry.name for entry in entries)
    for name in names:
        try:
            info = os.stat(name, dir_fd=source, follow_symlinks=False)
        except FileNotFoundError:
            continue
        except PermissionError:  # a directory readable but not searchable
            skipped.append(prefix + name)
            continue
        if stat.S_ISDIR(info.st_mode):
            if name == ".git":
                continue
            try:
                child = os.open(name, _DIR_FLAGS, dir_fd=source)
            except PermissionError:
                skipped.append(prefix + name + "/")
                continue
            try:
                _copy_tree(child, target / name, counts, skipped, prefix + name + "/")
            finally:
                os.close(child)
            continue
        if not (stat.S_ISLNK(info.st_mode) or stat.S_ISREG(info.st_mode)):
            continue  # sockets, devices, fifos
        counts[0] += 1
        if stat.S_ISLNK(info.st_mode):
            os.symlink(os.readlink(name, dir_fd=source), target / name)
        else:
            try:
                _copy_file(source, name, target / name, counts)
            except PermissionError:
                skipped.append(prefix + name)
        if counts[0] > MAX_PROJECT_FILES or counts[1] > MAX_PROJECT_BYTES:
            raise Conflict("the project is too large to be copied for a run")


def _copy_file(source: int, name: str, target: Path, counts: list[int]) -> None:
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=source)
    with os.fdopen(fd, "rb") as reader:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            return  # changed into something else since it was listed
        counts[1] += info.st_size
        if counts[1] > MAX_PROJECT_BYTES:
            raise Conflict("the project is too large to be copied for a run")
        out = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
                      info.st_mode & 0o777)
        with os.fdopen(out, "wb") as writer:
            shutil.copyfileobj(reader, writer)
        os.utime(target, ns=(info.st_atime_ns, info.st_mtime_ns), follow_symlinks=False)


def requirements(tree: Path) -> tuple[str, str] | None:
    """The requirements file of a project and the digest of its content.

    It is read here, outside the sandbox, so a symbolic link is not followed.
    """
    for name in REQUIREMENTS:
        target = tree / name
        try:
            if target.parent.is_symlink():
                continue
            descriptor = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except OSError:
            continue
        with os.fdopen(descriptor, "rb") as source:
            if not stat.S_ISREG(os.fstat(descriptor).st_mode):
                continue
            data = source.read(MAX_REQUIREMENTS + 1)
        if len(data) > MAX_REQUIREMENTS:
            raise Conflict(f"{name} is larger than {MAX_REQUIREMENTS // 1024} kB")
        return name, hashlib.sha256(data).hexdigest()
    return None


def collections_home(project_id: str) -> Path:
    """Where the collections installed for a project are kept, beside its tree:
    one directory, named after the digest of the requirements file it answers."""
    return paths.PROJECTS_DIR / check_id(project_id, "project id") / "collections"


def collections_state(project, config) -> dict:
    """Whether a project asks for collections, and whether they are installed."""
    try:
        found = requirements(project_tree(project, config))
    except FleetError:
        found = None
    if found is None:
        return {"file": "", "state": "none"}
    installed = (collections_home(project["id"]) / found[1]).is_dir()
    return {"file": found[0], "state": "installed" if installed else "missing"}


def place_collections(project, directory: Path, required: bool = False) -> None:
    """Give a job a copy of the collections installed for its project.

    The requirements file is the one of the job's own copy of the project.
    A playbook does not start without what its project asks for; a check or
    an inventory listing goes on with what there is.
    """
    found = requirements(directory / "project")
    if found is None:
        return
    source = collections_home(project["id"]) / found[1]
    if not source.is_dir():
        if required:
            raise Conflict(f"the collections listed in {found[0]} are not installed yet:"
                           " install them from the list of projects")
        return
    try:
        snapshot(source, directory / "collections", "collections")
    except OSError:
        raise Conflict("the collections of this project are being replaced: try again") from None


def queue_collections(ctx, project, created_by: str | None = None, start: bool = True) -> str:
    """Queue a job that installs what the requirements file of a project lists."""
    tree = project_tree(project, ctx.config)
    run_id = store.new_id("r")
    directory = create_dir(run_id)
    try:
        snapshot(tree, directory / "project")
        found = requirements(directory / "project")
        if found is None:
            raise Conflict("this project has no requirements file: " + ", ".join(REQUIREMENTS))
        write_known_hosts(ctx.conn, directory)
    except BaseException:
        shutil.rmtree(directory, ignore_errors=True)
        raise
    path, digest = found
    run = {"id": run_id, "kind": "galaxy", "title": project["name"],
           "project_id": project["id"], "revision": project["revision"],
           # The digest names what the job leaves: taken here, not by the job.
           "options": json.dumps({"path": path, "sha256": digest})}
    if created_by:
        run["created_by"] = created_by
    spec = {"kind": "galaxy", "requirements": path, "proxy": ctx.config.proxy}
    (enqueue if start else queue)(ctx, run, spec, directory)
    return run_id


def install_missing(ctx, project_id: str | None, created_by: str | None = None,
                    start: bool = True) -> str | None:
    """Queue the installation when the files of a project changed and what it
    asks for now is not there; returns the job, if one was queued."""
    row = ctx.conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if row is None or collections_state(row, ctx.config)["state"] != "missing":
        return None
    if ctx.conn.execute("SELECT 1 FROM runs WHERE kind = 'galaxy' AND project_id = ?"
                        " AND status IN ('queued', 'running')", (project_id,)).fetchone():
        return None
    return queue_collections(ctx, row, created_by, start)


_KEY_RE = re.compile(r"[A-Za-z0-9+/]+={0,2}")


def known_host_line(row) -> str:
    """One line of known_hosts, or nothing for a row stored before hostkey.add
    checked what it does now: such a row could trust its key for other hosts."""
    try:
        check_known_host(row["host"])
        check_key_type(row["key_type"])
    except BadRequest:
        return ""
    if not isinstance(row["key"], str) or not _KEY_RE.fullmatch(row["key"]):
        return ""
    return f"{row['host']} {row['key_type']} {row['key']}\n"


def write_known_hosts(conn, directory: Path) -> None:
    rows = conn.execute("SELECT host, key_type, key FROM host_keys ORDER BY host")
    (directory / "known_hosts").write_text("".join(known_host_line(row) for row in rows))


def queue(ctx, run: dict, spec: dict, directory: Path, status: str = "queued") -> None:
    """Record a job as queued, without starting anything: dispatch() will.
    One that waits for an approval is recorded as such, and dispatch() leaves
    it alone until it is queued."""
    (directory / "spec.json").write_text(json.dumps(spec))
    store.insert(ctx.conn, "runs", {"created_by": ctx.caller.user, **run, "status": status,
                                    "created_at": store.now()}, "run")


def enqueue(ctx, run: dict, spec: dict, directory: Path) -> None:
    queue(ctx, run, spec, directory)
    dispatch(ctx)


def queue_git(ctx, project, kind: str, start: bool = True) -> str:
    """Queue a job that reaches the server of a git project: "sync", which
    fetches its reference, or "remote", which only asks where it stands."""
    run_id = store.new_id("r")
    directory = create_dir(run_id)
    credential = None
    if project["credential_id"]:
        credential = store.fetch(ctx.conn, "credentials", project["credential_id"], "credential")
        add_secret(directory, credential["id"], "private_key", "git_private_key")
        add_secret(directory, credential["id"], "key_passphrase", "git_key_passphrase")
        add_secret(directory, credential["id"], "token", "git_token")
    write_known_hosts(ctx.conn, directory)
    spec = {"kind": kind, "url": project["url"], "ref": project["ref"],
            "user": credential["username"] if credential else "", "proxy": ctx.config.proxy}
    run = {"id": run_id, "kind": kind, "title": project["name"], "project_id": project["id"]}
    if kind == "remote":
        # What it asked about: an answer about a URL or reference changed
        # meanwhile is not taken.
        run["options"] = json.dumps({"url": project["url"], "ref": project["ref"]})
    queue(ctx, run, spec, directory)
    if start:
        dispatch(ctx)
    return run_id


# A git project whose server is being reached already.
_GIT_UNDER_WAY = ("SELECT 1 FROM runs WHERE project_id = ? AND kind IN ('sync', 'remote')"
                  " AND status IN ('queued', 'running')")


def check_remote(ctx, project, start: bool = True) -> str | None:
    """Queue a "remote" job for a git project, unless its reference is a
    commit (it never moves) or a sync or another such job is under way."""
    if project["kind"] != "git" or is_commit(project["ref"]):
        return None
    if ctx.conn.execute(_GIT_UNDER_WAY, (project["id"],)).fetchone():
        return None
    return queue_git(ctx, project, "remote", start=start)


def check_remotes(ctx) -> int:
    """What the tick does for git projects: ask the server of each one not
    asked for [projects] check_updates_hours where its reference stands."""
    hours = ctx.config.check_updates_hours
    if not hours:
        return 0
    rows = ctx.conn.execute(
        "SELECT * FROM projects WHERE kind = 'git'"
        " AND (remote_checked_at IS NULL OR remote_checked_at < ?)",
        (store.now() - hours * 3600,)).fetchall()
    queued = 0
    for row in rows:
        try:
            queued += check_remote(ctx, row, start=False) is not None
        except (FleetError, OSError) as failure:
            journal.send(f"project {row['id']}: cannot ask its server: {failure}", 4)
    if queued:
        dispatch(ctx)
    return queued


# How long systemctl, and fleet-unit, may take to answer.
_UNIT_TIMEOUT = 30


class _StillStarting(Unavailable):
    """fleet-unit did not answer in time: the start it asked of systemd may
    still be waiting (for the network, after a boot), and goes on without
    it. Whether the run started is for _collect to tell, not this."""


def _fleet_unit(verb: str, run_id: str) -> None:
    try:
        result = subprocess.run(
            ["/usr/bin/sudo", "-n", str(paths.LIBEXEC_DIR / "fleet-unit"), verb, run_id],
            capture_output=True, text=True, check=False, stdin=subprocess.DEVNULL,
            timeout=_UNIT_TIMEOUT,
        )
    except subprocess.TimeoutExpired as error:
        raise (_StillStarting if verb == "start" else Unavailable)(
            f"cannot {verb} the run unit: {error}") from error
    except OSError as error:
        raise Unavailable(f"cannot {verb} the run unit: {error}") from error
    if result.returncode != 0:
        raise Unavailable(result.stderr.strip() or f"cannot {verb} the run unit")


# The priority of a diagnostic ad-hoc command in the lane of the runs, when
# it has none of its own: the highest a schedule may give.
DIAGNOSTIC_PRIORITY = 10
_DIAGNOSTIC = "kind = 'adhoc' AND coalesce(json_extract(options, '$.diagnostic'), 0) != 0"


def lanes(config) -> list[tuple[str, str, int]]:
    """The lanes of the dispatch: a name, which runs are in it, how many of
    them may run at once."""
    slow = "coalesce(json_extract(options, '$.slow'), 0)"
    # A workflow run has no unit of its own: only its steps count.
    runs = "kind NOT IN ('check', 'workflow', 'download', 'copy')"
    own = []
    if config.diagnostic_max_concurrent:
        # What looks at a run that seems stuck must not wait behind it.
        runs += f" AND NOT ({_DIAGNOSTIC})"
        own = [("diagnostic", _DIAGNOSTIC, config.diagnostic_max_concurrent)]
    return [("runs", runs, config.max_concurrent_runs),
            # Downloads into the store, and large copies within it: a file of some
            # GB must not hold a lane of playbooks for its whole time.
            ("downloads", "kind IN ('download', 'copy')", config.store_max_downloads),
            ("checks", f"kind = 'check' AND {slow} = 0", config.checks_max_concurrent),
            ("slow", f"kind = 'check' AND {slow} != 0", config.checks_max_concurrent),
            *own]


# What a run launched in series waits for: any run running on its inventory,
# and those queued there that were launched before it. Running ones whatever
# their age, since one approved after a later launch is queued only then. Not
# check cycles, which have lanes of their own, nor workflows, whose steps count;
# nor runs waiting for approval, which may wait for a day; nor diagnostic
# ad-hoc commands, which change nothing.
_AHEAD = ("SELECT id, title FROM runs WHERE inventory_id = ? AND rowid != ?"
          " AND (status = 'running' OR status = 'queued' AND rowid < ?)"
          " AND kind NOT IN ('check', 'workflow')"
          " AND NOT (kind = 'adhoc' AND coalesce(json_extract(options, '$.diagnostic'), 0) != 0)"
          " ORDER BY rowid DESC LIMIT 1")


def _serial(options: str) -> bool:
    return bool(store.loads(options, {}).get("serial"))


def waiting_for(conn, run_id: str) -> dict | None:
    """The run that a queued run launched in series waits for, if any: the
    last launched of those it waits for."""
    row = conn.execute("SELECT rowid, status, inventory_id, options FROM runs WHERE id = ?",
                       (run_id,)).fetchone()
    if row is None or row["status"] != "queued" or not row["inventory_id"] \
            or not _serial(row["options"]):
        return None
    ahead = conn.execute(_AHEAD, (row["inventory_id"], row["rowid"], row["rowid"])).fetchone()
    return {"id": ahead["id"], "title": ahead["title"]} if ahead else None


def dispatch(ctx) -> None:
    """Start queued runs while fewer than the configured maximum are running:
    those of a higher priority first, then the oldest. Check cycles have a
    limit of their own, and do not count against that of the other runs;
    cycles of the slow kinds have another, so as not to hold the others back.
    A run launched in series is passed over while another run is running on
    its inventory, or one launched before it is queued there, and takes no
    place meanwhile."""
    conn = ctx.conn
    conn.execute("BEGIN IMMEDIATE")
    try:
        chosen = []
        # Inventories a run was chosen on in this pass: it is still queued in the
        # table, and one launched later but of a higher priority comes first.
        claimed = set()
        for name, lane, limit in lanes(ctx.config):
            running = conn.execute(f"SELECT count(*) FROM runs WHERE status = 'running'"  # noqa: S608
                                   f" AND {lane}").fetchone()[0]
            free = limit - running
            if free <= 0:
                continue
            for row in conn.execute(
                    f"SELECT rowid, id, kind, inventory_id, options FROM runs"  # noqa: S608
                    f" WHERE status = 'queued' AND {lane}"
                    " ORDER BY priority DESC, created_at").fetchall():
                inventory = row["inventory_id"]
                if inventory and _serial(row["options"]) and (inventory in claimed or conn.execute(
                        _AHEAD, (inventory, row["rowid"], row["rowid"])).fetchone()):
                    continue
                if name == "runs":
                    claimed.add(inventory)
                chosen.append((row["id"], row["kind"]))
                free -= 1
                if free == 0:
                    break
        for run_id, _kind in chosen:
            conn.execute("UPDATE runs SET status = 'running', started_at = ? WHERE id = ?",
                         (store.now(), run_id))
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    from . import storage  # it builds on this module
    for run_id, kind in chosen:
        # Its own clock: those before it in this pass took their time to start.
        _mark_started(conn, run_id)
        if kind in storage.FARM_KINDS:
            try:
                storage.make_farm(run_dir(run_id), run_id)
            except Exception:  # noqa: BLE001  (the run goes on without the store)
                journal.send(f"run {run_id}: cannot give it the store", 3, FLEET_RUN=run_id,
                             FLEET_TRACEBACK=traceback.format_exc())
        try:
            _fleet_unit("start", run_id)
        except _StillStarting as error:
            journal.send(f"run {run_id}: {error}; left to start", 4, FLEET_RUN=run_id)
        except FleetError as error:
            end_unstarted(ctx, run_id, "error", str(error))
        else:
            _mark_started(conn, run_id)


def _mark_started(conn, run_id: str) -> None:
    """Start the clock of a run still running: the grace of a run that has
    not started yet counts from here, its duration too."""
    conn.execute("UPDATE runs SET started_at = ? WHERE id = ? AND status = 'running'",
                 (store.now(), run_id))


# Still the run's: starting, or stopping (fleet-run writes its outcome then).
_UNIT_LIVE = frozenset({"active", "activating", "deactivating", "reloading", "refreshing"})


def _unit_active(run_id: str) -> bool:
    """Whether the run's unit is live, or has a job queued: a start waiting
    for what the unit comes after (the network) leaves it inactive."""
    try:
        result = subprocess.run(
            ["/usr/bin/systemctl", "show", "--property=ActiveState", "--property=Job", "--",
             paths.RUN_UNIT.format(run_id)],
            check=False, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            text=True, timeout=_UNIT_TIMEOUT,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise Unavailable(f"cannot ask systemd about the run unit: {error}") from error
    if result.returncode != 0:
        raise Unavailable(f"cannot ask systemd about the run unit: exit {result.returncode}")
    shown = dict(line.partition("=")[::2] for line in result.stdout.splitlines())
    return shown.get("ActiveState", "") in _UNIT_LIVE or bool(shown.get("Job", "").strip())


# What a playbook may pass on to the steps after it, as JSON.
MAX_ARTIFACTS = 64 * 1024


# The longest last line of an events file read for its stats: about 130
# bytes a host, so some hundred thousand hosts.
MAX_STATS_LINE = 64 * 1024 * 1024


def _last_line(events, chunk: int = 256 * 1024) -> bytes:
    """The last line of an open file, read backwards a chunk at a time, so
    that one long line (the stats of many hosts) is read whole."""
    end = events.seek(0, os.SEEK_END)
    data = b""
    position = end
    while position > 0 and len(data) <= MAX_STATS_LINE:
        step = min(chunk, position)
        position -= step
        events.seek(position)
        data = events.read(step) + data
        # A newline before the last line's own end: that line is all here.
        if b"\n" in data.rstrip(b"\n"):
            break
    if len(data) > MAX_STATS_LINE and b"\n" not in data.rstrip(b"\n"):
        return b""
    lines = data.splitlines()
    return lines[-1] if lines else b""


def _last_stats(directory: Path) -> dict:
    """The last line of the events file, if the play got to its stats."""
    try:
        with open_run_file(directory, "events.jsonl") as events:
            last = _last_line(events)
        event = json.loads(last)
    except (OSError, ValueError, IndexError):
        return {}
    return event if isinstance(event, dict) and event.get("event") == "stats" else {}


def _stats(directory: Path) -> dict:
    """Per-host totals from the last line of the events file, if the play got there."""
    return _last_stats(directory).get("hosts", {})


def warned(stats: dict) -> list[str]:
    """The hosts a successful playbook run let pass: a task of theirs failed
    and a rescue took it, or its error was ignored (ignore_errors,
    ignore_unreachable), as Ansible counts them."""
    def counted(numbers: dict, key: str) -> bool:
        value = numbers.get(key)
        return type(value) is int and value > 0
    if not isinstance(stats, dict):
        return []
    return sorted(host for host, numbers in stats.items() if isinstance(numbers, dict)
                  and (counted(numbers, "rescued") or counted(numbers, "ignored")))


def _artifacts(directory: Path) -> str:
    """What the playbook set with set_stats, as JSON: too much is dropped."""
    found = _last_stats(directory).get("artifacts", {})
    if not isinstance(found, dict):
        found = {}
    # Only what the next steps can take as variables: a name Ansible reads
    # itself, or no name at all, would make the next step fail.
    from .survey import check_variable
    kept = {}
    for name, value in found.items():
        try:
            kept[check_variable(name)] = value
        except BadRequest:
            continue
    text = json.dumps(kept)
    return text if len(text) <= MAX_ARTIFACTS else "{}"


def _tidy(directory: Path, kind: str, status: str) -> None:
    """Remove what a run needed only while it ran: the copy of the project
    and the ciphertext of its secrets above all; of a workflow run, the copies
    of the projects its steps took."""
    for leftover in ("project", "creds", "checkout", "checkout.unpack", "inventory",
                     "collections", "projects", "galaxy", "scratch", "store", "download",
                     "copy"):
        # What a download that ended short brought is kept a week, to be taken up.
        if leftover == "download" and kind == "download" and status != "successful":
            continue
        shutil.rmtree(directory / leftover, ignore_errors=True)
    # The archive unpacked; the hosts and groups _store_inventory took; what
    # netscan.ingest took. Files, unless the job made something else of them.
    for name in ("archive", "inventory.json", "netscan.json"):
        path = directory / name
        if path.is_dir() and not path.is_symlink():
            shutil.rmtree(path, ignore_errors=True)
        else:
            path.unlink(missing_ok=True)


def _finish(ctx, run_id: str, status: str, rc: int | None, error: str = "",
            extra: dict | None = None) -> None:
    values = {"status": status, "rc": rc, "error": error, "finished_at": store.now(),
              **(extra or {})}
    store.update(ctx.conn, "runs", run_id, values, "run")
    journal.send(f"run {run_id}: {status}", 6 if status == "successful" else 4,
                 FLEET_RUN=run_id, FLEET_STATUS=status)
    try:
        notify.run_ended(ctx, run_id)
    except Exception:  # noqa: BLE001  (a rule must not keep a run from being recorded)
        journal.send(f"run {run_id}: cannot queue its notifications", 3, FLEET_RUN=run_id,
                     FLEET_TRACEBACK=traceback.format_exc())
    row = ctx.conn.execute("SELECT workflow_run_id FROM runs WHERE id = ?", (run_id,)).fetchone()
    if row is not None and row["workflow_run_id"]:
        _advance(ctx, row["workflow_run_id"])


def finish(ctx, run_id: str, status: str, error: str = "", warnings: int = 0) -> None:
    """Record the end of a run that has no unit: a workflow run."""
    _finish(ctx, run_id, status, None, error, {"warnings": warnings})


def _advance(ctx, workflow_run_id: str) -> None:
    from . import workflows  # it builds on this module
    try:
        workflows.advance(ctx, workflow_run_id)
    except Exception:  # noqa: BLE001  (the tick takes it up again)
        journal.send(f"workflow run {workflow_run_id}: cannot advance", 3,
                     FLEET_RUN=workflow_run_id, FLEET_TRACEBACK=traceback.format_exc())


def _collect(ctx, run) -> None:
    """Bring one 'running' row up to date with what its unit left behind."""
    run_id = run["id"]
    directory = run_dir(run_id)
    if _unit_active(run_id):
        return
    try:
        result = json.loads(read_run_file(directory, "result.json", 1024 * 1024))
        if not isinstance(result, dict):
            raise ValueError("result.json is not an object")
    except (OSError, ValueError):
        if store.now() - (run["started_at"] or 0) < _START_GRACE:
            return  # the unit may not have started yet
        if run["cancel_requested"]:
            _finish(ctx, run_id, "canceled", None)
        else:
            _finish(ctx, run_id, "error", None, "the run ended without a result")
        # Lost (a reboot, killed): what was prepared for it goes as for any run,
        # and its farm is not taken in.
        _tidy(directory, run["kind"], "error")
        from . import storage  # it builds on this module
        storage.drop_farm(run_id)
        if run["kind"] == "remote":
            _store_remote(ctx, run, {}, "error", "the job ended without a result", directory)
            _forget(ctx, run_id, directory)
        return

    rc = result.get("rc")
    if type(rc) is not int:
        rc = None  # written in the run's directory: believed only as far as its shape
    done = CHECK_RCS if run["kind"] == "check" else (0,)
    if run["cancel_requested"] and (rc != 0 or result.get("terminated")):
        status = "canceled"
    else:
        status = "successful" if rc in done and not result.get("error") else "failed"
    stats = _stats(directory)
    extra = {"stats": json.dumps(stats)}
    if run["kind"] == "playbook":
        extra["artifacts"] = _artifacts(directory)
    error = str(result.get("error", ""))
    if run["kind"] == "syntax" and "lint_rc" in result:
        # ansible-lint ran too: what it found does not make the check fail.
        lint = "clean" if result["lint_rc"] == 0 else "findings"
        extra["options"] = json.dumps({**store.loads(run["options"], {}), "lint": lint})

    # An archive unpacked into the files of a managed project or inventory.
    imported = run["kind"] == "unpack" and "import" in store.loads(run["options"], {})
    try:
        if status == "successful" and run["kind"] == "inventory":
            _store_inventory(ctx, run, directory)
        elif run["kind"] == "inventory":
            failure = {"parse_error": _log_tail(directory), "parsed_at": store.now()}
            store.update(ctx.conn, "inventories", run["inventory_id"], failure, "inventory")
        if status == "successful" and run["kind"] == "sync":
            revision = str(result.get("revision", ""))
            extra["revision"] = _store_checkout(ctx, run, directory, revision)
            # Just fetched: no update is waiting.
            store.update(ctx.conn, "projects", run["project_id"],
                         {"remote_revision": revision, "remote_checked_at": store.now(),
                          "remote_error": ""}, "project")
        elif run["kind"] == "remote":
            _store_remote(ctx, run, result, status, error, directory)
        elif run["kind"] == "unpack" and status == "successful" and imported:
            from . import files  # it builds on this module
            extra["revision"] = files.take_import(ctx, run, directory)
        elif run["kind"] == "unpack" and status == "successful":
            # The digest fleetctl took of what it received, not a claim of the job.
            revision = str(store.loads(run["options"], {}).get("sha256", ""))
            extra["revision"] = _store_checkout(ctx, run, directory, revision)
        elif run["kind"] in ("sync", "unpack") and run["project_id"] and not imported:
            store.update(ctx.conn, "projects", run["project_id"],
                         {"sync_error": _log_tail(directory)}, "project")
        if run["kind"] == "check":
            from . import checks  # it builds on this module
            checks.ingest(ctx, run, directory, error)
        if run["kind"] == "netscan":
            # Taken whatever the status: a scan stopped leaves what it found.
            from . import netscan  # it builds on this module
            found = netscan.ingest(ctx, run, directory)
            extra["options"] = json.dumps({**store.loads(run["options"], {}), **found})
        if run["kind"] in ("playbook", "adhoc"):
            from . import storage  # it builds on this module
            taken = storage.take_farm(ctx, run, directory)
            if taken is not None:
                extra["options"] = json.dumps({**store.loads(run["options"], {}),
                                               "store": taken})
        if status == "successful" and run["kind"] == "download":
            from . import storage  # it builds on this module
            storage.take_download(ctx, run, directory, result)
        elif run["kind"] == "download":
            from . import storage  # it builds on this module
            storage.download_ended_short(ctx, run, error or status)
        if status == "successful" and run["kind"] == "copy":
            from . import storage  # it builds on this module
            storage.take_copy(ctx, run, directory)
        if status == "successful" and run["kind"] == "galaxy":
            _store_collections(ctx, run, directory)
        elif run["kind"] == "galaxy" and run["project_id"]:
            store.update(ctx.conn, "projects", run["project_id"],
                         {"collections_error": _log_tail(directory)}, "project")
    except (FleetError, OSError) as failure:
        status, error = "error", str(failure)
        if run["kind"] == "galaxy" and run["project_id"]:
            store.update(ctx.conn, "projects", run["project_id"],
                         {"collections_error": error}, "project")

    if run["kind"] == "playbook" and status == "successful":
        extra["warnings"] = len(warned(stats))
    _finish(ctx, run_id, status, rc, error, extra)
    if run["kind"] == "check":
        from . import checks
        checks.record_cycle(ctx, run, result, status)
    _tidy(directory, run["kind"], status)
    if run["kind"] == "remote":
        _forget(ctx, run_id, directory)

    if status == "successful" and run["kind"] in ("sync", "unpack", "galaxy") and not imported:
        # New files may ask for collections that are not here: reconcile()
        # starts the job that installs them. After an installation, this is
        # for a requirements file that changed while it ran.
        try:
            install_missing(ctx, run["project_id"], run["created_by"], start=False)
        except (FleetError, OSError) as failure:
            store.update(ctx.conn, "projects", run["project_id"],
                         {"collections_error": str(failure)}, "project")
    if status == "successful" and run["kind"] in ("sync", "unpack") and not imported:
        # Inventories that are files of the project may have changed with it.
        from . import files  # it builds on this module
        try:
            project = store.fetch(ctx.conn, "projects", run["project_id"], "project")
            files.reread_inventories(ctx, project, None, run["created_by"], start=False)
        except (FleetError, OSError) as failure:
            journal.send(f"inventories of {run['project_id']} not read again: {failure}", 4)


def _log_tail(directory: Path, limit: int = 2000) -> str:
    try:
        with open_run_file(directory, "stdout.log") as source:
            source.seek(0, os.SEEK_END)
            source.seek(max(source.tell() - 4 * limit, 0))
            return source.read().decode(errors="replace")[-limit:]
    except OSError:
        return "no output"


def _store_inventory(ctx, run, directory: Path) -> None:
    from . import checks  # it builds on this module
    hosts = parse_inventory(json.loads(read_run_file(directory, "inventory.json")))
    store.update(ctx.conn, "inventories", run["inventory_id"],
                 {"hosts": json.dumps(hosts), "parsed_at": store.now(), "parse_error": ""},
                 "inventory")
    checks.sync_hosts(ctx, run["inventory_id"], hosts)


def parse_inventory(listing: dict) -> list[dict]:
    """Hosts with their groups, from `ansible-inventory --list`.

    Host variables may hold secrets, so only the connection address is kept.
    """
    hostvars = listing.get("_meta", {}).get("hostvars", {})
    groups: dict[str, list[str]] = {}

    def members(group: str) -> set[str]:
        # Every group below it visited once: children shared layer after layer
        # would otherwise be walked once a path, twice as many each layer.
        found: set[str] = set()
        visited = {group}
        pending = [group]
        while pending:
            entry = listing.get(pending.pop(), {})
            found.update(entry.get("hosts", []))
            for child in entry.get("children", []):
                if child not in visited:
                    visited.add(child)
                    pending.append(child)
        return found

    for group in listing:
        if group in ("_meta", "all"):
            continue
        for host in members(group):
            groups.setdefault(host, []).append(group)

    names = set(hostvars) | set(groups) | members("all")
    def port(name: str) -> int | None:
        value = hostvars.get(name, {}).get("ansible_port")
        return value if isinstance(value, int) and 0 < value < 65536 else None

    return [
        {
            "name": name,
            "address": str(hostvars.get(name, {}).get("ansible_host", "")),
            "port": port(name),
            "connection": str(hostvars.get(name, {}).get("ansible_connection", "")),
            "groups": sorted(group for group in groups.get(name, []) if group != "ungrouped"),
        }
        for name in sorted(names)
    ]


def _store_checkout(ctx, run, directory: Path, revision: str) -> str:
    """Replace the project's files with the tree a sync or unpack job left."""
    if not run["project_id"]:
        raise Conflict("the project was deleted meanwhile")
    # What a job left is not trusted: a link here would become the tree.
    if not stat.S_ISDIR(os.lstat(directory / "checkout").st_mode):
        raise Conflict("the job did not leave a directory")
    home = paths.PROJECTS_DIR / check_id(run["project_id"], "project id")
    home.mkdir(mode=0o700, exist_ok=True)
    old = home / "tree.old"
    with tree_locked(home, exclusive=True):
        shutil.rmtree(old, ignore_errors=True)
        if (home / "tree").exists():
            (home / "tree").rename(old)
        (directory / "checkout").rename(home / "tree")
    shutil.rmtree(old, ignore_errors=True)
    store.update(ctx.conn, "projects", run["project_id"],
                 {"revision": revision, "synced_at": store.now(), "sync_error": ""}, "project")
    return revision


def _store_remote(ctx, run, result: dict, status: str, error: str, directory: Path) -> None:
    """Keep where a "remote" job found the project's reference on its server:
    the time whatever the outcome (the tick asks again only hours later), the
    revision if it found one, else why not."""
    if not run["project_id"]:
        return
    project = ctx.conn.execute("SELECT * FROM projects WHERE id = ?",
                               (run["project_id"],)).fetchone()
    asked = store.loads(run["options"], {})
    if project is None or (project["url"], project["ref"]) != (asked.get("url"), asked.get("ref")):
        return  # changed meanwhile: the answer is about something else
    values: dict = {"remote_checked_at": store.now()}
    revision = str(result.get("revision", ""))
    if status == "successful" and is_commit(revision):
        values.update(remote_revision=revision, remote_error="")
    else:
        values["remote_error"] = error or _log_tail(directory)
    store.update(ctx.conn, "projects", project["id"], values, "project")


def _forget(ctx, run_id: str, directory: Path) -> None:
    """A "remote" job is not a run anybody follows: what it found is the
    project's, its output in the journal."""
    shutil.rmtree(directory, ignore_errors=True)
    ctx.conn.execute("DELETE FROM runs WHERE id = ?", (run_id,))


def _store_collections(ctx, run, directory: Path) -> None:
    """Keep what a galaxy job installed, in place of what was kept before."""
    if not run["project_id"]:
        raise Conflict("the project was deleted meanwhile")
    digest = str(store.loads(run["options"], {}).get("sha256", ""))
    if not _DIGEST_RE.fullmatch(digest):
        raise Conflict("the job does not say which requirements it installed")
    source = directory / "galaxy"
    if not os.path.lexists(source):
        # Nothing was installed: the controller already has all that is asked for.
        source.mkdir(mode=0o700)
    if not stat.S_ISDIR(os.lstat(source).st_mode):
        raise Conflict("the job did not leave a directory")
    files = size = 0
    for current, _directories, names in os.walk(source):
        for name in names:
            files += 1
            size += os.lstat(os.path.join(current, name)).st_size
    if files > MAX_PROJECT_FILES or size > MAX_PROJECT_BYTES:
        raise Conflict("the collections are too large to be copied for a run")
    home = collections_home(run["project_id"])
    home.mkdir(mode=0o700, parents=True, exist_ok=True)
    for old in home.iterdir():
        shutil.rmtree(old, ignore_errors=True)
    source.rename(home / digest)
    store.update(ctx.conn, "projects", run["project_id"],
                 {"collections_at": store.now(), "collections_error": ""}, "project")


def _lost(ctx, run_id: str) -> None:
    """End a run whose collection failed, so that it is not tried again for
    ever: what it left is in its directory and the traceback in the journal."""
    journal.send(f"run {run_id}: cannot collect it", 3, FLEET_RUN=run_id,
                 FLEET_TRACEBACK=traceback.format_exc())
    if ctx.conn.in_transaction:
        ctx.conn.execute("ROLLBACK")
    try:
        # Recorded already when what failed came after (a check's cycle, say):
        # its outcome and its notification stand.
        row = ctx.conn.execute("SELECT kind, status FROM runs WHERE id = ?",
                               (run_id,)).fetchone()
        if row is not None and row["status"] == "running":
            _finish(ctx, run_id, "error", None, "what the run left could not be collected")
    except Exception:  # noqa: BLE001
        journal.send(f"run {run_id}: cannot record its end", 3, FLEET_RUN=run_id,
                     FLEET_TRACEBACK=traceback.format_exc())
        row = None
    try:
        # The ciphertext of its secrets above all must not stay.
        _tidy(run_dir(run_id), row["kind"] if row is not None else "", "error")
    except Exception:  # noqa: BLE001
        journal.send(f"run {run_id}: cannot remove what it needed", 3, FLEET_RUN=run_id,
                     FLEET_TRACEBACK=traceback.format_exc())


# How long reconcile() waits for another caller to end collecting: a page
# goes on without collecting (who holds the lock does it), the unit that
# records the end of a run waits longer, then fails rather than hang.
RECONCILE_WAIT = 5
RECONCILE_WAIT_ENDED = 120


def reconcile(ctx, ended: bool = False) -> None:
    # One at a time: the unit that ends and a page that reads the runs get here
    # together, and what a job left can be taken only once. The rows are read
    # under the lock, so the second one finds the run already recorded.
    descriptor = os.open(paths.RUNS_DIR, os.O_RDONLY | os.O_DIRECTORY)
    try:
        if not store.flock_within(descriptor, RECONCILE_WAIT_ENDED if ended else RECONCILE_WAIT):
            if ended:
                raise Unavailable("another command is collecting the runs that ended;"
                                  " a later reading of the runs collects this one")
            # What waits to start still starts.
            journal.send("runs not collected: another command holds their lock", 4)
        else:
            for run in ctx.conn.execute("SELECT * FROM runs WHERE status = 'running'"
                                        " AND kind != 'workflow'").fetchall():
                try:
                    _collect(ctx, run)
                except Exception:  # noqa: BLE001  (one run must not keep the others from ending)
                    _lost(ctx, run["id"])
    finally:
        os.close(descriptor)
    # A workflow whose step ended while nothing advanced it, after a crash.
    for row in ctx.conn.execute("SELECT id FROM runs WHERE status = 'running'"
                                " AND kind = 'workflow'").fetchall():
        _advance(ctx, row["id"])
    dispatch(ctx)


def end_unstarted(ctx, run_id: str, status: str, error: str = "") -> None:
    """Record the end of a run that never started, and remove what was
    prepared for it: the ciphertext of its secrets above all."""
    _finish(ctx, run_id, status, None, error)
    shutil.rmtree(run_dir(run_id), ignore_errors=True)
    from . import storage  # it builds on this module
    storage.drop_farm(run_id)


def cancel(ctx, run_id: str) -> str:
    run = store.fetch(ctx.conn, "runs", run_id, "run")
    if run["kind"] == "workflow" and run["status"] == "running":
        from . import workflows
        return workflows.cancel(ctx, run_id)
    if run["status"] in ("queued", WAITING):
        # Claimed first: dispatch or an approval may take it at the same time,
        # and a run started must not be recorded as canceled.
        claimed = ctx.conn.execute(
            "UPDATE runs SET status = 'canceled', finished_at = ? WHERE id = ?"
            " AND status IN ('queued', ?)", (store.now(), run_id, WAITING)).rowcount
        if claimed:
            end_unstarted(ctx, run_id, "canceled")
            return "canceled"
        run = store.fetch(ctx.conn, "runs", run_id, "run")
    if run["status"] != "running":
        raise BadRequest("this run has already ended")
    store.update(ctx.conn, "runs", run_id, {"cancel_requested": 1}, "run")
    _fleet_unit("stop", run_id)
    reconcile(ctx)
    return store.fetch(ctx.conn, "runs", run_id, "run")["status"]
