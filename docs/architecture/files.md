# Files of projects and inventories

The page of the files, the editor, syntax checks and help on modules, for
projects ([projects.md](projects.md)) and inventories
([inventories.md](inventories.md)) written in the interface. Every
`file.*` and `module.*` command is for administrators. What agents write
goes to a draft branch first ([agents.md](agents.md); `drafts.py`).

**Syntax checks.** Saving a file that looks like a playbook (a YAML list
with a play at its top) queues a `syntax` job on a copy of the project:
`ansible-playbook --syntax-check`, then `ansible-lint --offline` on the
same file when `/usr/bin/ansible-lint` exists (`runner.LINT`). The job's
status is the syntax check's; ansible-lint's findings are in the output
and marked on the run (`options.lint`), never failing it. `file.check`
asks the same for any playbook of any project. A job, not a call, because
ansible-lint loads the rules a project's `.ansible-lint` points to, which
is the project's Python (`files.sh` ships one and checks where it could
write). No vault password is given to a playbook's check.

A change to an inventory written in the interface (saved, imported,
pushed) queues a `syntax` job too, beside the reading that lists its
hosts, and `file.check` on any of its files asks for it. It is the
reading's `ansible-inventory --list` on a copy of the tree, with the
vault password, plus `ANSIBLE_INVENTORY_ANY_UNPARSED_IS_FAILED`
(`runner.INVENTORY_SYNTAX_ENV`): the reading fails only when no source
could be read, so a broken source among others, or a broken `group_vars`
file Ansible skips with a warning, would pass it. The check keeps nothing
it listed: the hosts and `parse_error` stay those of the last reading. A
file that is no source of the inventory (its `path` names another) is not
checked.

**Files of a managed project or inventory.** Up to 1 MB each
(`files.MAX_FILE`): text is edited; a file not UTF-8 (an installer a
playbook copies) is uploaded in base64 and shown as binary, never edited.
The same page shows the files of other kinds of project, read-only. How a
change becomes a commit: [projects.md](projects.md).

`file.diff` gives one commit as a unified diff. `file.restore` puts a file
or directory back as it was at a revision, exactly (files added since are
removed), as a new commit; only a revision in the history of `main` is
taken, since a refused push leaves its objects in the repository and they
must not reach the tree. `file.download` gives a file in base64 with its
executable bit (as `file.list` does each file's), or a
directory as a gzipped tar built by `fleetctl` (each directory opened from
its parent, links left out), for any kind of project; like `file.bundle`
it is audited as a copy of the files.

`file.import` brings an archive into a managed project or inventory, at
its top or into a directory (`into`), as one commit of the caller. It
travels like an upload (base64 on stdin, within `[projects]
max_upload_mb`) and is unpacked by the same `unpack` job, with the same
rules and the same single top directory dropped. `fleetctl` then reads
what the job left one directory from another, following no link, and
takes it only if every entry is a regular file or a directory, of at most
1 MB, with a path the editor takes, 5000 files at most: a link (which an
uploaded project may keep inside itself) fails the import, since the
editor never writes one. Files are added or replace those of the same
path; nothing else goes. Then what a write does follows: syntax checks,
collections, inventories read again.

**The page of the files** (`FilesPage.tsx`, `#/projects/ID` or
`#/inventories/ID`): a tree with files open in tabs beside it. The tree is
not PatternFly's `TreeView`, which draws nodes as buttons, and Firefox
starts no drag from a button; `FileTree.tsx` follows WAI-ARIA's tree
pattern (one node in the tab order, arrows, Enter opens, Space selects,
F2 renames, Delete), with a menu per node and checkboxes for several. A
node dropped on a folder (or a file in it) moves there; files dropped from
the desktop are uploaded there; "Move to…" and "Upload files" do the same
without a mouse. Every change is one `file.change` quoting the revision
the tree was listed at, so a tree changed meanwhile is refused. Open files
and unsaved text stay in memory while another tab of Fleet is shown;
closing a changed tab, leaving by the links above the title or reloading
asks first. A folder made in the page exists in git only once a file is in
it.

**A file changed elsewhere** (by the assistant, whose draft was merged, by
another window, a restore, an upload). The page lists the files every 10 s
but under a dialog, whose change quotes the revision listed, and at once
when one is refused; open files are read again when the page is shown and
whenever the revision is another. What becomes of each is `reconcile`
(`src/lib/files.ts`): a text with nothing to save is replaced, and says so
unless this page made the change; a text not saved is never touched, and
"Save" waits for a choice: compare (`src/lib/diff.ts`, lines), take the
saved version (undone with Ctrl+Z), or keep one's own, which then quotes
the digest of the other, so a third change is refused as well. A save
refused comes to the same choice. A file deleted keeps its text, to be
saved again. Who and what comes from `file.history`. The editor writes only
what differs, so the cursor stays where it was. The answer to a read that a
save or a later read overtook is dropped. `file.write` still decides: all
this only says sooner what it would refuse. No merge by lines: two changes
to different lines may make YAML that is valid and wrong.

**The editor.** Files, an inventory's text and a template's variables are
edited with CodeMirror 6 (`CodeEditor.tsx`): highlighting (YAML with
Jinja, INI, JSON, Python), indentation, search. CodeMirror writes its
styles as a `<style>` element, which Cockpit's content security policy
refuses, so it is mounted in a shadow root, where it uses constructed
style sheets, which the policy allows; the policy is not relaxed.
On the page of the files, what saves ("What changed", "Save") is above the
editor and sticky (`.fleet-file-save`): below it, it was under the bottom
of a window of ordinary height.

Completion for Ansible files has three sources. Keywords of plays, tasks
and roles are a list in the frontend; where the cursor is (play, task, a
module's parameters) is read from indentation, not a parser, silent when
in doubt. Module names come from `module.list`, a module's parameters
from `module.doc`, both running `ansible-doc` in `fleetctl`: outside the
sandbox, so only on what root installed (a closed environment, a
throwaway home, `/` as working directory, no project). Modules of a
project's own or requirements-installed collections are not suggested.
The module list takes seconds, so it is kept in
`/var/lib/cockpit-fleet/cache/modules.json` (`moduledocs.py`) until a
package or system collection changes; one module's documentation is not
kept. After `{{ fleet_store }}/` the editor completes store paths
([store.md](store.md)).

**Help on modules.** `module.help` returns all `ansible-doc` knows of one
module (description, requirements, parameters with suboptions, notes,
examples, return values), run like `module.doc` with its limit. Shown in a
dialog (`ModuleHelp.tsx`) from the page of the files and the ad-hoc
command.
