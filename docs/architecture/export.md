# Export and import

`config.export` (`transfer.py`) returns the configuration as one JSON
document (`format` `cockpit-fleet-config`, `version` 1): credentials,
projects, inventories and job templates (each with the names of its sets
of variables), trusted host keys, sets of variables, workflows (with theirs), schedules,
checks, notification channels and rules (`SECTIONS`). Things refer to each
other by name, since identifiers differ between installations.

No secret is in it: a credential is its name, kind, user name and vault
id, its secrets entered again where it is imported; a set of variables
carries the names of its secret variables (`fleet secret --varset`), a
channel its settings without its secret (`fleet secret --channel`). Nor the
files of a project with no source elsewhere (written in the interface,
uploaded): it arrives empty. The files of an inventory written in the
interface (`files`: path, and content, or base64 data for one not text;
`content` its main file, for an import made before inventories were trees)
and the variables and description of a template or a workflow are in it as they are. Not in it: maintenance
windows, the store, documents, runs, the audit trail, the assistant's
profiles.

`config.import` (8 MB, 2000 entries a section at most) creates what the
document lists and is not there yet, by name; what exists is left as it
is, so importing twice changes nothing. Each thing goes through the command
that creates it from the interface: the same checks apply (a local project
outside the allowed roots is refused, a host key that differs from the
trusted one is not replaced) and the same audit record is left, next to
the import's own (the document is redacted from it). One thing that cannot
be created does not stop the others; the answer reports each (`created`,
`exists`, `failed`). Both commands are for administrators, in the System
tab.
