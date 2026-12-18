"""The profiles of the assistant: what an agent may call, by class of command.

A profile only restricts: it applies under the role of the person the agent
acts for and under [mcp] max_role, and the administrator of the controller
enables the ones a user may pick ([chat] profiles). fleet-mcp adds the one of
its session to every call, beside "via"; an agent that leaves it out gets
[chat] default_profile, and one that names another gains nothing it could not
already do by hand.

The classes are those of cli.AGENT_CLASSES, and one more: adhoc-diagnostic,
an ad-hoc command of a module in [mcp] adhoc_modules, without become and
with no template in its arguments. It is not a class of a command but of a
call, decided by its parameters.
"""

from .auth import role_at_least

DIAGNOSTIC = "adhoc-diagnostic"

PROFILES: dict[str, tuple[str, ...]] = {
    "observer": ("read", "doc"),
    "assisted": ("read", "run", "doc"),
    "diagnostic": ("read", "run", "scan", DIAGNOSTIC, "doc"),
    "administrator": ("read", "run", "scan", "adhoc", "config", "code", "doc"),
}
# Profiles beyond assisted, whose risks a user accepts once before a session
# in them (chat.accept).
RISKY = ("diagnostic", "administrator")
# "Without questions": a mode a person turns on for one conversation
# (chat.unattended), in a profile that has one, where config.toml allows it.
# Nobody is asked about the agent's calls, and what holds it instead is the
# mode's. Its risks are accepted once, by its name, as those of a profile.
# In assisted, autonomous: launches and changes to the documents unasked,
# within the limits of autonomy.py.
AUTONOMOUS = "autonomous"
# In administrator, unattended: everything unasked but deletes, its ad-hoc
# commands not waiting for the person (consent.py).
UNATTENDED = "unattended"
MODES = {"assisted": AUTONOMOUS, "administrator": UNATTENDED}
# What fleet-mcp started by hand may still name: autonomous was a profile,
# now assisted in the mode autonomous, for every call of the session.
ALIASES = {AUTONOMOUS: "assisted"}
# The least role, of the agent (the caller's under [mcp] max_role), for which
# a profile does more than one below it: below that role it would be another
# profile's powers under a name that promises more, and risks to accept for
# nothing. A viewer launches nothing and writes no document, an operator runs
# no ad-hoc command and scans nothing.
LEAST_ROLE = {
    "observer": "viewer",
    "assisted": "operator",
    "diagnostic": "admin",
    "administrator": "admin",
}
# What a role below every profile enabled for it gets instead, the first of
# them enabled: profiles that, for it, only read.
FALLBACK = ("observer", "assisted")


def offered(enabled: tuple[str, ...], role: str | None) -> tuple[str, ...]:
    """The profiles enabled that an agent acting with ROLE may be in."""
    fit = tuple(one for one in enabled if role_at_least(role, LEAST_ROLE[one]))
    return fit or tuple(one for one in enabled if one in FALLBACK)[:1]


def needs(profile: str) -> str:
    """Why an agent is not offered PROFILE, for a refusal."""
    return (f"the profile {profile} of the assistant is for an agent acting as"
            f" {LEAST_ROLE[profile]} or above: the caller's role, under [mcp] max_role")


def default(enabled: tuple[str, ...], configured: str, role: str | None) -> str:
    """The profile of an agent that names none: [chat] default_profile, or
    when ROLE may not have it, assisted, or the first it may; "" for none."""
    available = offered(enabled, role)
    if configured in available:
        return configured
    if "assisted" in available:
        return "assisted"
    return available[0] if available else ""

# The modules of an ad-hoc command that only read, when config.toml does not
# say: those of [adhoc] modules among them.
DIAGNOSTIC_MODULES = (
    "ansible.builtin.ping",
    "ansible.builtin.setup",
    "ansible.builtin.service_facts",
    "ansible.builtin.package_facts",
    "ansible.windows.win_ping",
    "ansible.windows.setup",
    "lineadicomando.fleet.net_probe",
    "lineadicomando.fleet.processes",
)


# What makes Ansible read a string as a template, which a lookup in it would
# turn into a command run on the controller.
_TEMPLATE_MARKS = ("{{", "{%", "{#")


def _templated(value: object) -> bool:
    if isinstance(value, str):
        return any(mark in value for mark in _TEMPLATE_MARKS)
    if isinstance(value, dict):
        return any(_templated(key) or _templated(item) for key, item in value.items())
    if isinstance(value, list):
        return any(_templated(item) for item in value)
    return False


def is_diagnostic(params: dict, modules: tuple[str, ...]) -> bool:
    """Whether the parameters of run.adhoc make it a diagnostic command: a
    module that changes nothing, without become, and arguments that are no
    templates."""
    return (params.get("module") in modules and params.get("become", False) is False
            and not _templated(params.get("free_form", ""))
            and not _templated(params.get("args", {})))


def call_class(name: str, kind: str, params: dict, modules: tuple[str, ...]) -> str:
    """The class of one call of the command NAME, whose class is KIND."""
    if name == "run.adhoc" and is_diagnostic(params, modules):
        return DIAGNOSTIC
    return kind


def allows(profile: str, kind: str) -> bool:
    """Whether a profile lets an agent make a call of the class KIND."""
    classes = PROFILES[profile]
    # Whatever ad-hoc command may run, a diagnostic one may too.
    return kind in classes or (kind == DIAGNOSTIC and "adhoc" in classes)


# Classes whose calls a person is asked about every time, in any profile:
# never trusted for a conversation, never made without a question but in
# the mode unattended.
ALWAYS_ASKED = ("scan", "adhoc", "config", "code")
# Commands asked every time whatever their class, but in the mode
# autonomous, where the backend bounds them (autonomy.py).
ALWAYS_ASKED_COMMANDS = ("doc.delete",)


def mode(enabled: dict[str, bool], profile: str) -> str:
    """The mode without questions of PROFILE, when config.toml allows it
    (ENABLED, by mode); "" for none."""
    found = MODES.get(profile, "")
    return found if enabled.get(found, False) else ""


def deletes(name: str) -> bool:
    """Whether the command NAME deletes something: asked about even of an
    agent its person lets act without questions, since nothing puts back
    what is gone."""
    return name.rpartition(".")[2] in ("delete", "remove")


def question(profile: str, kind: str, read_only: bool, name: str = "", mode: str = "") -> str:
    """How the page and the agent at a terminal ask the person about a call of
    the class KIND (of the command NAME) in PROFILE, in MODE ("" when the
    person is asked): "none" (made with no question), "ask" (asked, and
    "always" may trust the class for the conversation) or "every" (asked
    every time). A floor, not a control: what the profile does not allow is
    refused by the backend whatever the person answers."""
    if read_only or kind == "read":
        return "none"
    if mode == UNATTENDED:
        return "every" if deletes(name) else "none"
    # The backend holds an autonomous agent to its limits instead.
    if mode == AUTONOMOUS and kind in ("run", "doc"):
        return "none"
    if kind in ALWAYS_ASKED or name in ALWAYS_ASKED_COMMANDS:
        return "every"
    if profile == "diagnostic" and kind == DIAGNOSTIC:
        return "none"
    return "ask"
