"""What an agent gets through fleet-mcp: the commands as tools, the job
templates as tools of their own, and the outcome of a run in a form made to
be read by a program.

Nothing here gives an agent a way in of its own. A tool is a call to fleetctl
by the user who started fleet-mcp, so roles and the audit trail are the ones
of the interface, under the ceiling config.toml sets for agents.
"""

import json
import re
import time

from . import approvals, autonomy, jobs, profiles, store
from .auth import role_at_least
from .cli import COMMANDS, Context, Id, Int, Str, Values, command
from .errors import BadRequest, NotFound
from .runs import run_row

_MAX_TASKS = 300
_MAX_MESSAGE = 500
_MAX_PROBLEMS = 50


def _tool_name(name: str) -> str:
    return name.replace(".", "_")


# Characters of a template's description its tool carries; the whole is in
# template.list.
_MAX_ABOUT = 300


def _about(description: str) -> str:
    """A template's description, on one line and cut, for its tool."""
    text = " ".join(description.split())
    if not text:
        return ""
    if len(text) > _MAX_ABOUT:
        text = text[:_MAX_ABOUT - 1].rstrip() + "…"
    return f" About it: {text}"


def _field_schema(field: dict) -> dict:
    """One question of a survey as JSON Schema."""
    kind = field["type"]
    if kind == "number":
        out: dict = {"type": "number"}
        for key, word in (("min", "minimum"), ("max", "maximum")):
            if key in field:
                out[word] = field[key]
    elif kind == "boolean":
        out = {"type": "boolean"}
    elif kind == "choice":
        out = {"type": "string", "enum": list(field.get("choices", []))}
    else:
        out = {"type": "string"}
        for key, word in (("min_length", "minLength"), ("max_length", "maxLength")):
            if key in field:
                out[word] = field[key]
    text = " ".join(part for part in (field.get("label"), field.get("help")) if part)
    if text:
        out["description"] = text
    if "default" in field:
        out["default"] = field["default"]
    return out


def template_tool(template, project: str, inventory: str,
                  choices: dict[str, str] | None = None) -> dict | None:
    """A job template as a tool: its questions are the parameters, and the
    inventory when CHOICES (id: name) offers more than its default, or when
    it has none.

    A template that cannot start without a secret is not offered: a secret
    answer goes from a person to fleet-secret, never through an agent. An
    optional secret question is left out, and the run goes without it.
    """
    survey = store.loads(template["survey"], [])
    if any(field["type"] == "secret" and field.get("required") for field in survey):
        return None
    asked = [field for field in survey if field["type"] != "secret"]
    slug = re.sub(r"[^a-z0-9]+", "_", template["name"].lower()).strip("_")[:32]
    answers = {
        "type": "object",
        "properties": {field["name"]: _field_schema(field) for field in asked},
        "required": [field["name"] for field in asked if field.get("required")],
        "additionalProperties": False,
    }
    limit = template["limit_hosts"]
    properties: dict = {}
    required = ["answers"] if answers["required"] else []
    where = f"on inventory {inventory!r}"
    if template["inventory_id"] is None:
        if not choices:
            return None
        where = "on the inventory chosen with inventory_id"
        required.append("inventory_id")
    elif choices and len(choices) > 1:
        where = (f"on the inventory chosen with inventory_id, {inventory!r} if none is"
                 " chosen")
    if choices and (template["inventory_id"] is None or len(choices) > 1):
        properties["inventory_id"] = {
            "type": "string", "enum": list(choices),
            "description": "The inventory to run on, by id: " + ", ".join(
                f"{key} ({name})" for key, name in choices.items())}
    return {
        # The identifier keeps two templates with look-alike names apart.
        "name": f"launch_{slug}_{template['id'][-6:]}".replace("__", "_"),
        "description": (f"Launch the job template {template['name']!r}: playbook"
                        f" {template['playbook']} of project {project!r} {where}."
                        " Returns the run: follow it with run_result."
                        + _about(template["description"])),
        "command": "run.start",
        "fixed": {"template_id": template["id"]},
        "inputSchema": {
            "type": "object",
            "properties": {
                **properties,
                "answers": answers,
                "limit": {"type": "string", "maxLength": 512, "description":
                          "Host pattern that narrows the hosts of the template"
                          + (f" ({limit})" if limit else "") + "; it cannot widen them."},
                "check": {"type": "boolean", "description":
                          "Dry run: report what would change, change nothing."},
            },
            "required": required,
            "additionalProperties": False,
        },
    }


def _diagnostic_tool(tool: dict, modules: tuple[str, ...]) -> dict:
    """run_adhoc as a profile that only diagnoses offers it: the modules that
    change nothing, and no become."""
    schema = json.loads(json.dumps(tool["inputSchema"]))
    schema["properties"]["module"] = {"type": "string", "enum": list(modules),
                                      "description": "The module, by its full name."}
    schema["properties"].pop("become", None)
    return {**tool, "inputSchema": schema, "class": profiles.DIAGNOSTIC,
            "description": tool["description"] + " In this profile only modules that change"
            " nothing, without become."}


@command("mcp.tools", role="viewer", tool=False,
         params={"profile": Str("For the page: the tools of an agent in this profile.",
                                max_length=32),
                 "session": Str("For the page: of an agent in this session of fleet-mcp,"
                                " which the caller may have let act without asking",
                                max_length=16)})
def mcp_tools(ctx: Context, params: Values) -> dict:
    """The tools the caller may use: for fleet-mcp, which offers them to an agent.

    Each one says which command it calls, with which fixed parameters, its
    class (cli.AGENT_CLASSES, or adhoc-diagnostic) and how a person is asked
    about a call of it in the profile (profiles.question). For an agent, only
    those of its profile of the assistant; for the page, those of the profile
    it names, or all.
    """
    role = ctx.caller.role
    profile = ctx.profile or params["profile"] or ""
    if profile and profile not in ctx.config.chat_profiles:
        raise BadRequest(f"{profile} is not a profile enabled on this controller")
    mode = ctx.mode if ctx.profile else autonomy.mode(ctx, params["session"], profile)
    return {"tools": tools(ctx, role, profile, mode), "role": role,
            "user": ctx.caller.user, "profile": profile, "mode": mode,
            "unattended": bool(mode)}


def tools(ctx: Context, role: str | None, profile: str, mode: str = "") -> list[dict]:
    """The tools of an agent with ROLE in PROFILE (all, with none), and how
    each is asked about in MODE, the one without questions of the session
    ("" when the person is asked)."""
    modules = ctx.config.mcp_adhoc_modules

    def offered(kind: str) -> bool:
        return not profile or profiles.allows(profile, kind)

    found = []
    for name, spec in sorted(COMMANDS.items()):
        if not spec.tool or not role_at_least(role, spec.role):
            continue
        tool = {
            "name": _tool_name(name),
            "description": " ".join((spec.handler.__doc__ or name).split()),
            "command": name, "fixed": {}, "inputSchema": spec.schema(),
            "readOnly": not spec.mutating, "class": spec.agent,
        }
        if offered(spec.agent):
            found.append(tool)
        elif name == "run.adhoc" and modules and offered(profiles.DIAGNOSTIC):
            found.append(_diagnostic_tool(tool, modules))
    if role_at_least(role, COMMANDS["run.start"].role) and offered(COMMANDS["run.start"].agent):
        projects = {row["id"]: row["name"] for row in ctx.conn.execute(
            "SELECT id, name FROM projects")}
        inventories = {row["id"]: row["name"] for row in ctx.conn.execute(
            "SELECT id, name FROM inventories WHERE NOT starter ORDER BY name COLLATE NOCASE")}
        others: dict[str, set[str]] = {}
        for row in ctx.conn.execute("SELECT template_id, inventory_id FROM template_inventories"):
            others.setdefault(row[0], set()).add(row[1])
        for template in ctx.conn.execute("SELECT * FROM templates ORDER BY name COLLATE NOCASE"):
            allowed = {template["inventory_id"], *others.get(template["id"], ())}
            choices = {key: name for key, name in inventories.items()
                       if template["any_inventory"] or key in allowed}
            tool = template_tool(template, projects.get(template["project_id"], ""),
                                 inventories.get(template["inventory_id"], ""), choices)
            if tool is not None:
                found.append({**tool, "readOnly": False, "class": COMMANDS["run.start"].agent})
    for tool in found:
        tool["question"] = profiles.question(profile, tool["class"], tool["readOnly"],
                                             tool["command"], mode)
    return found


@command("terminal.help", role="viewer",
         params={"topic": Str("What to give the help of, as typed after fleet: a shortcut"
                              " (launch), an area (run) or an area and a verb (run list);"
                              " empty for how fleet is used and the list of all of them",
                              default="", max_length=100)})
def terminal_help(ctx: Context, params: Values) -> dict:
    """How a person does things at a terminal with the command fleet: its
    shortcuts, its commands and their options, as installed here. Read it
    before telling anyone a command line; it runs nothing. It lists what any
    role may do, what is not a tool included, and says the role each needs."""
    # Here, so that the other commands do not pay for it.
    from . import terminal

    words = params["topic"].replace(".", " ").split()
    if words[:1] == ["fleet"]:
        words = words[1:]
    if not words or words == ["help"]:
        return {"topic": "", "text": terminal.guide(COMMANDS)}
    text = terminal.help_text(COMMANDS, words)
    if text is None:
        raise NotFound(f"fleet has no {' '.join(words)}: without a topic, what it has")
    return {"topic": " ".join(words), "text": text}


def summarize(lines) -> tuple[list[dict], float | None]:
    """The view by task of a run, from its events: for each task how many
    hosts went each way, what was said where it did not succeed, when it
    started and the hosts that started it and have not answered yet (host:
    since); and the time of the last event."""
    tasks: dict[str, dict] = {}
    play = ""
    last = None
    for line in lines:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        if isinstance(event.get("ts"), (int, float)):
            last = event["ts"]
        kind = str(event.get("event", ""))
        uuid = event.get("task_uuid")
        if kind == "play_start":
            play = str(event.get("play", ""))
        elif kind == "task_start" and uuid not in tasks and len(tasks) < _MAX_TASKS:
            tasks[uuid] = {"task": str(event.get("task", "")), "play": play, "ok": 0,
                           "changed": 0, "failed": 0, "unreachable": 0, "skipped": 0,
                           "problems": {}, "started_at": event.get("ts"), "pending": {}}
        elif kind == "runner_start" and uuid in tasks:
            tasks[uuid]["pending"][str(event.get("host", ""))] = event.get("ts")
        elif kind.startswith("host_") and uuid in tasks:
            task = tasks[uuid]
            task["pending"].pop(str(event.get("host", "")), None)
            outcome = kind[5:]
            if outcome == "ok" and event.get("changed"):
                outcome = "changed"
            if outcome not in ("ok", "changed", "failed", "unreachable", "skipped"):
                continue
            task[outcome] += 1
            if outcome in ("failed", "unreachable") and len(task["problems"]) < _MAX_PROBLEMS:
                result = event.get("result") if isinstance(event.get("result"), dict) else {}
                said = result.get("msg") or result.get("stderr") or ""
                if not isinstance(said, str):
                    said = json.dumps(said, default=str)
                task["problems"][str(event.get("host", ""))] = said[:_MAX_MESSAGE]
    for task in tasks.values():
        pending = task["pending"]
        task["pending_count"] = len(pending)
        if len(pending) > _MAX_PROBLEMS:
            task["pending"] = dict(sorted(pending.items(), key=lambda item: item[1] or 0)
                                   [:_MAX_PROBLEMS])
    return list(tasks.values()), last


@command("run.result", role="operator",
         params={
             "id": Id("The run."),
             "wait": Int(0, 50, "Seconds to wait for the run to end before answering.",
                         default=0),
         })
def run_result(ctx: Context, params: Values) -> dict:
    """How a run went: its status, the outcome per host and, task by task,
    how many hosts went each way and what was said where one failed.
    "warnings" above 0 on a successful run: it let something pass, and the
    person should hear which: hosts of a playbook whose failure a rescue
    took or whose errors were ignored (rescued, ignored in their counts),
    steps of a workflow that did, or that failed and a step after them
    handled (workflow.progress). With
    wait it answers when the run ends or after that many seconds; "done"
    tells which. A run that waits for an approval is not done: it is
    answered at once, with "approval" saying in which mode it waits (confirm:
    the person who launched it confirms it, other: another person) and until
    when. While it runs, "now" is the controller's time; with "last_event_at"
    (when Ansible last said anything) and, in each task, "started_at" and
    "pending" (host: since when it has been at the task without answering;
    the longest waiting, pending_count all of them), it tells a run that is
    slow from one held by a host. Times are seconds since the epoch.
    This is the way to follow a run; its raw output is run.log."""
    run_id = params["id"]
    deadline = time.monotonic() + params["wait"]
    while True:
        jobs.reconcile(ctx)
        row = store.fetch(ctx.conn, "runs", run_id, "run")
        if row["status"] not in jobs.ACTIVE or time.monotonic() >= deadline:
            break
        time.sleep(1)
    try:
        with jobs.open_run_file(jobs.run_dir(run_id), "events.jsonl", "r", encoding="utf-8",
                                errors="replace") as events:
            tasks, last = summarize(events)
    except OSError:
        tasks, last = [], None
    out = {**run_row(row), "done": row["status"] not in (*jobs.ACTIVE, jobs.WAITING),
           "tasks": tasks, "last_event_at": last}
    if row["status"] in jobs.ACTIVE:
        out["now"] = store.now()
    approval = approvals.of_run(ctx, run_id)
    if row["status"] == jobs.WAITING and approval:
        out["approval"] = {key: approval[key] for key in ("mode", "requested_by", "expires_at")}
    return out

