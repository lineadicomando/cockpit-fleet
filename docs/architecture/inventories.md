# Inventories

Inventories of files, the inventory chosen at launch, and inventories
written in the interface. Projects: [projects.md](projects.md); the page
of the files and the editor: [files.md](files.md).

**Inventories.** A file inventory is a path of a project: a file of hosts,
a directory of sources (static files and plugin configurations read
together, as Ansible does), or the YAML file of an inventory plugin. Every
one is read by a job, in the sandbox, so a plugin runs there only, with no
credential beyond the inventory's vault.

A job enables Ansible's default inventory plugins but `script`
(`runner._INVENTORY_PLUGINS`): an executable file is read as text, never
run, unless `[inventories] scripts = true` (whole installation; the script
then runs in the sandbox). `ANSIBLE_INVENTORY_UNPARSED_FAILED` is set: an
inventory nothing can read fails the job instead of a playbook succeeding
on no host.

An operator may also ask for a reading by hand (`inventory.parse`, a
job; "Read again" in the page), as a project's fetch or an inventory's
save does by itself. The reading is `ansible-inventory --list --export`, which holds every
variable, a Vault-encrypted file's in clear (inline `!vault` values stay
encrypted). So it is written in the run's runtime directory, gone with the
unit; `fleet-run` writes to the run's directory only hosts, groups and the
three variables of how a host is reached (`ansible_host`, `ansible_port`,
`ansible_connection`: `runner.listing_hosts`), which `fleetctl` deletes
once taken. The whole listings of versions before 0.3.0 are removed by the
packages on such an upgrade (`debian/cockpit-fleet.postinst`, `%pre` of
the spec).

A file inventory serves templates, ad-hoc commands and checks of any
project (public playbooks from git, an organisation's inventory with its
vault in a project of its own). When the job's project is another, the job also
gets a copy of what the inventory reads as `inventory/`, at the same path:
its directory, or the directory its file is in (`group_vars`,
`host_vars`), the whole project for a file at its top; copied like a
project, from `/` part by part, a link on the way refused. Only the job's
project's collections are copied: an inventory plugin from the
inventory's project's collections is missing.

**The inventory chosen at launch.** A template's `inventory_id` is its
default; `inventory_ids` lists others a launch may choose (table
`template_inventories`, schema 38), `any_inventory` allows any, so one
template serves several labs. `run.start` takes `inventory_id`
(`conflict` when not allowed; `resources.launch_inventory`), and the run
records it (`runs.inventory_id`): runs in series, notifications,
approvals and filters read that. The template's limit applies to the
inventory chosen; sets of variables are the inventory's, then the
template's. An inventory has its own `machine_credential_id`: a run takes
the template's, else the inventory's (so labs with different accounts
need no template each); an ad-hoc command or a check with none takes it
too. An inventory a template allows, or a workflow lists
([Workflows](workflows.md)), cannot be deleted (the answer names them) nor
kept as a starter.

Grouped by inventory (by project is the default, `interface.md`), the
template list shows a template under each inventory it allows ("also
on N others") and launches it there. A row speaks of the inventory it is
listed under or, grouped otherwise, of the one the list is filtered on
(`rowInventory`; workflows alike), so that Launch never opens on another:
"Last run" is the last there ("Never here", the last elsewhere
muted with its inventory), as are the order by last run and the filter
and groups by outcome; neither, the last anywhere, naming its
inventory when not the column's, and a mark for the last on each it
allows; Launch then opens on the default, named in the form's title. `template.list` gives `last_runs` (by
inventory id) beside `last_run`, which carries its `inventory_id`. The
launch form offers the choice when there is one; `fleet launch
--inventory` takes a name. A schedule keeps the inventory it launches on
(null: the default); an agent's tool of the template takes `inventory_id`,
an enum of those allowed (for "any", every one not kept as a starter).

A template may have no default (`inventory_id` null, schema 39), so a
launch that forgot to choose cannot hit the wrong lab: it must then allow
others or any (`bad_request` otherwise). `run.start`, `schedule.create`
and `.update` without `inventory_id` answer `bad_request` ("has no default
inventory: choose one"); its agent tool requires `inventory_id` even with
one allowed (a template whose allowed inventories are all starters is no
tool). The default is not removed while a schedule relies on it
(`conflict`, naming them): one of the template naming no inventory, or of
a workflow naming none with the template as a step. The form offers "None:
chosen at each launch", the launch form starts with none chosen, and the
list shows "chosen at launch (N allowed)" when neither grouped by inventory
nor filtered on one.

**Inventories written in the interface** are a tree of files with a git
repository beside it, like a managed project (not a hidden managed project
each, which every list, export and check of projects would have to skip):

```
/var/lib/cockpit-fleet/inventories/<id>/tree/       the files, what a run copies
/var/lib/cockpit-fleet/inventories/<id>/repo.git/   the repository
/var/lib/cockpit-fleet/inventories/<id>/lock        one change at a time
```

The `file.*` commands take its id (an inventory's starts with `i`, a
project's with `p`), under the rules of a managed project: paths, limits,
a commit per change, history, restore, download, clone and push at a
terminal; `file.check` checks the whole inventory ([files.md](files.md)).
A change reads the inventory again. Its source is the
whole tree, read as Ansible reads a directory of sources (hosts with
`group_vars/` and `host_vars/`, a vault file, plugin files named as they
want, `*.aws_ec2.yml`), or a file or directory of it: the inventory's
`path`. A run gets a copy of the tree as `inventory/`; an executable in it
is never run as a script, whatever `[inventories] scripts` says.

`inventory.create` and `inventory.update` take `content`, the text of the
main file, `hosts.yaml` (`hosts` for INI), written as a commit;
`inventory.create` also takes `files`, the whole tree, which is how an
export comes back. An inventory from before trees has its text in the
database (`content`): when its tree is first needed, the text becomes the
main file of a new repository (a commit of the service account) and
leaves the database. The tree's revision is in the database (schema 20)
and in `inventory.get`.

Files the backend names end in `.yaml` (`decisions.md`, "YAML
extension"). An inventory made before 0.3.0 keeps `hosts.yml`
(`files.OLD_MAIN`): `inventory.get` and `inventory.update` use it while
there is no `hosts.yaml`; renaming is left to the administrator. What a
user names keeps its name, and both are read (`requirements.yml`, a
playbook starter `NAME.yml`).
