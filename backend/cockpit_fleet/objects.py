"""The names of objects known by their identifier, for the interface to say
what a call names when it shows one (the question of the assistant before
it acts). An identifier starts with a letter of its kind (`store.new_id`):
the letter says the table, the row the name. Read only.
"""

import re

from .cli import Context, Strs, Values, command

# The letter of an identifier: its kind, its table, the column of its name.
KINDS = {
    "c": ("credential", "credentials", "name"),
    "p": ("project", "projects", "name"),
    "i": ("inventory", "inventories", "name"),
    "t": ("template", "templates", "name"),
    "w": ("workflow", "workflows", "name"),
    "s": ("schedule", "schedules", "name"),
    "v": ("variable_set", "variable_sets", "name"),
    "h": ("host", "hosts", "name"),
    "k": ("check", "checks", "name"),
    "n": ("channel", "channels", "name"),
    "u": ("rule", "notify_rules", "name"),
    "r": ("run", "runs", "title"),
}
_ID = re.compile(r"^[a-z][0-9a-f]{12}$")


@command("object.names", role="viewer", tool=False,
         params={"ids": Strs("Identifiers of objects of Fleet", max_items=100)})
def object_names(ctx: Context, params: Values) -> dict:
    """The kind and name of each identifier that names an object; one that
    names nothing is left out."""
    found: dict[str, dict] = {}
    for ident in dict.fromkeys(params["ids"]):
        if not _ID.match(ident) or ident[0] not in KINDS:
            continue
        kind, table, column = KINDS[ident[0]]
        row = ctx.conn.execute(f"SELECT {column} AS name FROM {table} WHERE id = ?",  # noqa: S608
                               (ident,)).fetchone()
        if row is not None:
            found[ident] = {"kind": kind, "name": row["name"] or ""}
    return {"names": found}
