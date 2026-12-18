# Workflows

A workflow (`workflows.py`) chains job templates into a graph of at most 50
steps and 200 links (`MAX_NODES`, `MAX_EDGES`). A step is a template with a
limit that narrows its own (and may ignore the workflow's: "Values at
launch"), forks and verbosity of its own, if given, answers to its survey (no secret: as for a
schedule, a template with a required secret question cannot be a step), and
an approval mode, which may ask more than its template ([Approvals](approvals.md)).
A link says when a step runs after another: on `success`, `failure` or
`always`. A step with no link to it runs at launch; one with several waits
until all the steps before it have ended, then runs if one of its links
holds, or is skipped, and so are those that only follow it. Loops are
refused, so a step runs at most once.

**Where its steps are from.** A workflow may name a project, an inventory
or both (`project_id`, `inventory_id`, null for any): its steps are then
templates of that project, and every step runs on that inventory, which
each template must allow ([Inventories](inventories.md), "The inventory
chosen at launch"). In place of one inventory it may list several, among
which a launch chooses (`launch_inventory_ids`, table
`workflow_inventories`, schema 50; `decisions.md`, "Inventories of a
workflow"): each must be allowed by every step, so that the workflow serves
some labs and not every one its steps allow. A starter is not named. The workflow run itself keeps
`project_id` and `inventory_id` empty: runs in series wait by inventory,
and its steps would wait for it.

| The workflow | Each step runs on |
|---|---|
| names an inventory | that one |
| names none; the launch chooses one (`inventory_id` of `workflow.launch`, among the workflow's `inventory_ids`: those every step allows, null when every step allows any) | the one chosen, kept as `options.inventory`, which a resume carries; `conflict`, naming the step, when a step does not allow it. So one workflow (wake, update, maintain, shut down) serves every lab |
| lists several; the launch chooses one of them (required) | the one chosen, as above; `bad_request` when none is chosen, `conflict` when the one chosen is not listed. No "each step's own": a step's default could be outside the list (`needs_inventory` is true) |
| names none; none chosen | its template's default: steps may be on several inventories (rooms, staging before production, hypervisors before guests) |

A step whose template has no default inventory makes the choice necessary
(`needs_inventory`): `workflow.launch` without `inventory_id` answers
`bad_request` naming the step, and so does a schedule of it without one;
`workflow.update` refuses such a step (`conflict`) while a schedule
launches the workflow on each step's default.

`inventory_id` and a list that is not empty are not given together
(`bad_request`); a list left out of `workflow.update` stays as it is, unless
`inventory_id` is given, which empties it. `workflow.list` gives the list
(`launch_inventory_ids`, `[]` for none) and, in `inventory_ids`, what a
launch may choose: the list where there is one, else those every step
allows. A change that leaves a schedule of the workflow on no inventory, or
on one not listed, is refused (`conflict`, naming them); an inventory
listed by a workflow is not deleted nor kept as a starter (`conflict`,
naming the workflows).

These rules are checked when the workflow is saved (`bad_request`); when a
template that is a step is moved to another project or stops allowing the
inventory, or one of those listed (`template.update` answers `conflict`:
make another template, as one in use is not deleted); and when a run starts a step, against the copy
the run holds (`options.scope`): the step then counts as one that could not
start. The form has one field, "Inventories", of several choices among
those every step allows: none, any of them at launch (or each step's own);
one, every step runs there (saved as `inventory_id`); several, the list.
It groups the templates it offers by inventory ("Chosen at launch" for
those with no default; the launch form then offers no "Each step's own"),
offers as steps only those that allow every inventory chosen, and says
under each step where it runs; `workflow.progress`
gives each step's inventory, the one its run took or will take.
`workflow.list` gives each workflow `last_run` and, in `last_runs`, its last
run per inventory id (`options.inventory`, else
`options.scope.inventory_id`, `""` for each step's own).

**Runs.** `workflow.launch` (operator) records a run of kind `workflow`,
with no unit and no place in the queue (the lanes of `dispatch` leave it
out); it holds a copy of the steps, links and scope, so changing the
workflow does not change a run under way. Its steps are runs of their
templates, launched through `runs.launch` as the user who launched the
workflow, with `workflow_run_id` and `workflow_node`; they queue, wait for
approvals and are told about as any other run.

```
workflow.launch ─▶ run (kind workflow, running) ─▶ advance()
                                                   │ steps whose links hold
                                                   ▼
                        runs.launch(step) ─▶ queued/pending_approval ─▶ … ─▶ _finish
                                                   ▲                          │
                                                   └──────── advance() ◀──────┘
```

`workflows.advance` looks at the latest run of each step (`plan`), starts
those whose time has come and records the end when nothing is left; it is
called when a step ends (`jobs._finish`), at launch, and by `reconcile` for
every workflow still running, so the tick takes up one a crash left behind.
One process at a time per workflow run (a `lock` file in its directory); a
step that ends while the same process advances it (its unit could not
start) asks for another pass. A step that cannot be launched (stored
answers no longer fit, project without files) counts as failed, the reason
kept in the run (`options.failures`). The workflow ends `failed` when a
step failed (or was rejected, expired, canceled) and no `failure` link
leaves it: an `always` link, such as one to a step that reports the
outcome, does not handle it. Otherwise `successful`.
A successful run counts in `warnings` its steps that let hosts pass
and those whose failure a `failure` link handled, carried steps included
([Runs with warnings](warnings.md)).

**Variables of a workflow.** A workflow takes sets of variables
(`workflow_variable_sets`, in order) and extra variables of its own
(`extra_vars`), checked as a template's; `workflow.update` leaves either
as it is when left out, so a client that knows nothing of them does not
drop them. Every step takes them after its template's, in the same
merge (`variables.effective`), so a secret variable of a set reaches each
step as a credential, like a template's:

| Order (a later one wins) | From |
|---|---|
| 1 | the sets of the step's inventory |
| 2 | the sets of its template, then the template's extra variables |
| 3 | the workflow's sets, then its extra variables |
| 4 | the answers of the step (a file of its own) |
| 5 | what earlier steps passed on (a file of its own) |

They are for the steps of a workflow, not for its template launched alone:
a value that makes a step tolerant of failed hosts (`wf_tolerant` of
`win_edulab`), which a report at the end of the workflow checks, belongs
here, not in the template, where a run of the template alone would pass
with hosts failed. A run keeps a copy of the extra variables and of which
sets (`options.variables`), as of its graph, and a resume carries them;
the sets' values are read as each step starts, as a template's are, and a
set gone meanwhile stops the step (it counts as failed). Not per step:
answers to the survey are for that.

**Values at launch** (`decisions.md`, "Values of a workflow at launch").
Forks, verbosity and a host limit may be given to the whole workflow: as
its defaults (`forks`, `verbosity`, `limit` of `workflow.create` and
`.update`; columns `overrides` and `limit_hosts`, as a schedule's; left out
of an update, unchanged; forks or verbosity null, and limit empty, are
none), and at each launch (the same parameters of `workflow.launch`), where
one given replaces the default, a limit given empty dropping it. Forks and
verbosity replace each step's template's (`runs.OVERRIDES`, within
`[runs] max_forks`), unless the step has its own (`forks`, `verbosity` of
a node, left out for none; `decisions.md`, "Values of a step of a
workflow"), which win over the launch's too: a step that must go one host
at a time stays so whatever a launch gives every step:

| Forks, verbosity (the first given wins) | Limit (a host must match all) |
|---|---|
| 1. the step's (`forks`, `verbosity` of a node) | the template's (`limit_hosts`), always |
| 2. the launch (or the schedule) | the step's (`limit` of a node) |
| 3. the workflow's default | the launch's, else the workflow's default, unless the step ignores it |
| 4. the step's template | |
| 5. `[runs] default_forks`; verbosity 0 | |

The limit narrows and never widens: whoever launches does not reach a host
the template or the step left out, and a step meant for one group does not
move to another; `fleet-run` keeps the hosts in every limit (three at most:
`limits` of the spec). A step with no host left fails, as a template
launched with such a limit. A step marked `ignore_limit` ("Ignore the
workflow's limit": a report on `localhost`, such as `wf_report` of
`win_edulab`) runs on its own hosts. Tags are not taken: they are a
template's. The run keeps what applies in `options.overrides` and
`options.limit`, as a template's run does; a resume carries them; each step
keeps in `options.overrides` the forks and verbosity that replaced its
template's (its own or the workflow's) and in `options.workflow_limit` the limit it took. A schedule of
a workflow stores its own (`limit`, `forks`, `verbosity` of `schedule.*`),
which replace the workflow's defaults as a launch does. The form has them
under "Values for every step" (empty: each template's), and a step's
fields its limit, forks and output detail in one row, then "Ignore the
workflow's limit"; the launch dialog and a schedule's form, folded, start
from the workflow's and send what differs (`replacedValues`), naming the
steps that keep values of their own; a step's run page names the
workflow's limit.

**Passing on.** A playbook's `set_stats` with `per_host: false` leaves data
that the callback writes with the run's stats; `jobs._collect` keeps it as
the run's `artifacts` (at most 64 kB of JSON, `MAX_ARTIFACTS`). A step gets
what its successful ancestors in the graph passed on, merged in the order
they ended, as an extra-vars file of its own after the template's variables
and the node's answers: what was passed on wins, as in AWX. Every string at
every depth is tagged `!unsafe`, never rendered as a template. It is kept
in clear like extra variables: not for secrets, only the known ones are
masked.

**Scheduled.** A schedule launches only a workflow none of whose steps
waits for an approval ([Schedules](schedules.md), "Workflows"). Its run
carries `schedule_id`, and a step that would wait fails instead
(`workflows.unattended`).

**Cancel and resume.** `run.cancel` on a workflow run sets
`cancel_requested`, cancels its steps under way and starts nothing more; it
ends `canceled` once they have. `workflow.resume` (operator), on a run that
ended `failed`, `error` or `canceled` (`RESUMABLE`), makes a new run with
that run's steps, links, scope and chosen inventory, where the steps that
succeeded there count as done (`options.carried`) with what they passed on,
and the others run. The resumed run stays as it ended.

**Revisions.** A workflow run holds its projects at one revision: when it
starts (a launch, a resume, a schedule), `fleetctl` copies each project its
steps' templates are of, with its collections, into
`runs/RUN/projects/PROJECT/` (`project/`, `collections/`), and keeps their
revisions in `options.revisions`; a step copies from there, not from the
project's tree, and takes that revision. A sync while it goes on, or a
managed or local project changed, does not reach its later steps: a pair
of steps meant to work together (pause, resume) runs the same files. The
copies are removed when the run ends; nothing is held to the sync, which
does not wait (a fix is synchronised at once). What cannot be copied at
the start (a project not synchronised yet, collections not installed) is
left out, and a step copies it as it starts, failing there as it would
have; so is a project a step's template was moved to since. A resume is a
new run and copies again: it runs a fix synchronised after the failure,
while the steps it carries ran at the old revision.

`workflow.progress` gives in `mixed_revisions` each project whose steps
ran at more than one revision (its id, name and those revisions, the
carried steps' first, then by launch; a step at no revision is left out):
after a resume with a fix, or a step that copied as it started. The run's
page says it in a warning above the steps, and each step shows its
revision.

**Roles and records.** An administrator creates, changes and deletes; an
operator launches, cancels and resumes; a viewer sees the workflows and the
progress of their runs (`workflow.progress`). A template used by a workflow
cannot be deleted (table `workflow_templates`), nor a set of variables it
takes. The export names steps' templates, the project, the inventory or
those listed, and the sets of variables by name ([Export](export.md)).

**The interface.** The list, its filters and groups, the steps in columns:
"Long lists" in [the interface](interface.md); Launch always opens the
launch dialog, the steps in sight ("Runs started and opened", there).

The steps of a run (`WorkflowStepsView`; on the run's page and in the
chat's panel, `WorkflowOutput`) are, where the graph is not drawn, an `<ol>`
of the layers of `layers()`, a layer's steps in a `<ul>`, a line from each
layer to the one before. Across, a column per layer, where all fit (16rem
each and the gaps: a container query on `.fleet-wf`, one per count of
layers up to 8, `app.scss`); else down, a layer's steps side by side.
Nothing is cut off or scrolled sideways. Above them `stepsSummary`
(succeeded of how many, with warnings, failed, not run, the inventory
when shared); each
step its start and duration, the one running `aria-current="step"`,
framed as one that failed (`stepOutcome`); how it is reached written under
it unless the line says it (`plainLink`). Below, the output of one step:
the one followed (`stepFollowed`) or one chosen by its name ("Open the
step's run" opens its page); scrolled into sight only in the panel.

**The graph** (`decisions.md`, "Graph of a workflow"): on the run's page
(not in the chat's panel) and as the preview of the form (`StepsPreview`),
where all layers fit (`graphFits`, two at least; `GRAPH_SIZE` 16rem a layer
and 3rem a gap, `PREVIEW_SIZE` 10rem and 2.5rem in the form's large dialog:
five layers either way on a frame of 1600 px); else the list, or the form's
columns of labels. In the form a card has the step's name, its approval and
how it is reached; the name scrolls to the step's fields and focuses them.

**Order of the steps in the form** (`decisions.md`, "Order of a workflow's
steps"). A step trades places with the one next to it in a chain:
`stepNeighbour` gives the step it alone follows and which leads to it
alone (or the other way round), null where the graph branches or ends, and
`swapSteps` swaps the two. Each keeps its id and fields and takes the
other's place in the list and its links: a link's condition stays with
the place, the preview shows what came of it. ← and → on a card of the
graph, ↑ and ↓ beside "Remove" in a step's fields (where the graph is not
drawn, a long chain); shown only where the step can move. The button
pressed keeps the focus on its step, the other one when the step reaches an
end. Frontend only: `workflow.update` takes the nodes and links as ever.

**Folding a step in the form** (`decisions.md`, "Folding a workflow's
steps"). Each step's card folds to its header: "Step s1 · wol" (its name,
else its template's, as in the preview; the same title open), the ↑ and ↓
that move it, and, folded only, "To complete" in red when the step keeps
the form from being saved (`stepProblem`, pure: no template, one out of
the workflow's project or inventories, a survey's answer missing, a link
with no step, a template that asks for a secret; the form's `isDisabled`
is `steps.some(stepProblem)`). "Remove" is shown open only. A toggle in the
header (PatternFly's expandable `Card`, `aria-expanded`, "Show the fields
of NAME" / "Hide the fields of NAME"), and the title by mouse (not a
second stop of the keyboard); with two steps or more, one button
above the cards, "Expand all" while one is folded, else "Collapse all".
On opening (`initiallyFolded`): a new workflow, or one of a single step,
open; an existing one of several steps, every step folded (the preview
shows its shape); a step added opens. A step's name in the preview opens
it, then scrolls to its fields and focuses them, after the render. Folded
by id, the state follows a step that moves; it lives as long as the
dialog, nothing kept. The fields of a folded step are not rendered: what
they hold stays in the draft.

- **Layout**, `graphLayout` (pure): the layers of `layers()`, a column each;
  a link that skips layers has a place of its own in each layer between
  (an empty cell, keyed by link and layer), so no arrow crosses a card.
  Places ordered to cross less: sweeps down then up by barycentres (mean
  position of the neighbours in the layer before, then after; none keeps
  its own), at most 8, the fewest crossings kept, the given order first and
  kept when nothing crosses. 50 steps and 200 links: about 2 ms.
- **Drawing**, `WorkflowGraph.tsx`: a CSS grid, a column per layer, a place
  spanning two tracks (a track per half place of the widest layer, so a
  smaller layer is centred); layers and steps stay `<ol>`/`<ul>` on the
  tracks through subgrids. Arrows: an SVG over the grid, `aria-hidden` (a
  card says how it is reached), measured from the cards after every render
  and resize (`linkPath`: a level curve across a gap, straight across a
  place); placed by physical sides (no right-to-left language offered).
- **Conditions** by stroke and a mark on the last gap, not colour alone:
  solid on success, dashed ✕ on failure, dotted ± either way; a legend
  when a link is not on success.
- **In a run**, `linkState` as `workflows._fires`: taken (thicker), left
  (its step ended otherwise, was skipped, or the run ended; faded), else
  waiting; "Taken"/"Not taken" in the legend once a link is left. In a form
  every link is waiting.
