# Workflows

A workflow (`workflows.py`) chains job templates into a graph of at most 50
steps and 200 links (`MAX_NODES`, `MAX_EDGES`). A step is a template with a
limit that narrows its own, answers to its survey (no secret: as for a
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
chosen at launch"). A starter is not named. The workflow run itself keeps
`project_id` and `inventory_id` empty: runs in series wait by inventory,
and its steps would wait for it.

| The workflow | Each step runs on |
|---|---|
| names an inventory | that one |
| names none; the launch chooses one (`inventory_id` of `workflow.launch`, among the workflow's `inventory_ids`: those every step allows, null when every step allows any) | the one chosen, kept as `options.inventory`, which a resume carries; `conflict`, naming the step, when a step does not allow it. So one workflow (wake, update, maintain, shut down) serves every lab |
| names none; none chosen | its template's default: steps may be on several inventories (rooms, staging before production, hypervisors before guests) |

A step whose template has no default inventory makes the choice necessary
(`needs_inventory`): `workflow.launch` without `inventory_id` answers
`bad_request` naming the step, and so does a schedule of it without one;
`workflow.update` refuses such a step (`conflict`) while a schedule
launches the workflow on each step's default.

These rules are checked when the workflow is saved (`bad_request`); when a
template that is a step is moved to another project or stops allowing the
inventory (`template.update` answers `conflict`: make another template, as
one in use is not deleted); and when a run starts a step, against the copy
the run holds (`options.scope`): the step then counts as one that could not
start. The form groups the templates it offers by inventory ("Chosen at
launch" for those with no default; the launch form then offers no "Each
step's own") and says under each step where it runs; `workflow.progress`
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

**Roles and records.** An administrator creates, changes and deletes; an
operator launches, cancels and resumes; a viewer sees the workflows and the
progress of their runs (`workflow.progress`). A template used by a workflow
cannot be deleted (table `workflow_templates`), nor a set of variables it
takes. The export names steps' templates, the project, the inventory and
the sets of variables by name ([Export](export.md)).

**The interface.** The list, its filters and groups and the steps laid in
columns: "Long lists" in [the interface](interface.md); Launch always opens
the launch dialog, with the steps in sight ("Runs started and opened",
there). The steps of a run (`WorkflowStepsView`, on the run's page and in the
chat's panel) are, where the graph below is not drawn, an `<ol>` of the layers of `layers()`, the steps of a
layer in a `<ul>`, a line from each layer to the one before it. Across, a
column per layer, only where all the columns fit (16rem each, and the
gaps); else down, each layer's steps side by side as they fit. The width
is the box's, not the window's: a CSS container query on `.fleet-wf`, one
per number of layers up to 8 (`app.scss`); more go down. Nothing is cut
off or scrolled sideways, as the panel beside the chat did with a chain of
four steps. Above them, how many succeeded of how many, failed, not run,
and the inventory when all share it (`stepsSummary`), which the steps then
leave out; each step its start and how long it took, the one running
`aria-current="step"`, framed as the one that failed (`stepOutcome`); how
a step is reached is written under it unless the line says it all
(`plainLink`: on success, from the lone step of the layer before).
Below the steps, on the run's page as in the chat's panel
(`WorkflowOutput`, [the chat page](chat-page.md)), the output of one:
the step followed, or one chosen by its name, which shows its output
instead of opening its page ("Open the step's run" does that); only in
the panel is the step shown scrolled into sight, not to move a page
under its reader.

**The graph** (`decisions.md`, "Graph of a workflow"), on the run's page
(`WorkflowOutput` asks for it; not in the chat's panel) and as the preview
of the workflow's form (`StepsPreview`), where all its layers fit across the
box (`graphFits`, two layers at least: `GRAPH_SIZE` 16rem a layer and 3rem a
gap on the page, `PREVIEW_SIZE` 10rem and 2.5rem in the form, whose dialog
is large, so five layers fit), else the list above, or the form's columns
of labels. In the form a step's card has its name, how it waits for a
person and how it is reached; its name leads to the step's fields below,
scrolled into sight and focused, and the graph follows the fields as they
change; no link of a form is taken or left. `graphLayout`, a pure function,
places it: the layers of `layers()`, each a column; a link that skips layers
goes through a place of its own in each layer between (an empty cell of
the grid, named by link and layer), so no arrow crosses a card. The places
of each layer are ordered so that links cross less: sweeps down then up,
each place by the mean position of its neighbours in the layer before, then
after (barycentres), a place with none keeping its own; at most 8 sweeps,
the order with the fewest crossings kept, the steps' own order first, so a
graph that need not cross keeps it, and stopping at none. Crossings are
counted between segments of the same two layers. Fifty steps and two
hundred links take about 2 ms.

`WorkflowGraph.tsx` draws it: the cards in a CSS grid, a column per layer,
a place spanning two tracks, a track per half place of the widest layer,
so a layer of fewer places is centred by whole tracks; layers and their
steps stay an `<ol>` and `<ul>`s, set on the grid's tracks by subgrids. The
arrows are an SVG over the grid, hidden from assistive technology (each
card says in words how it is reached), drawn from where the cards and
places are, measured after every render and every change of size: from the
side of a step, across each place, to the side of the next (`linkPath`: a
curve across a gap, level at both ends, a straight line across a place). A
link's condition is told by its stroke and a mark halfway across its last
gap, not by colour alone: solid on success, dashed with ✕ on failure,
dotted with ± either way, in a legend under the graph when a link is not on
success. In a run each link is where `linkState` puts it, by the state
`workflow.progress` gives its step, as `workflows._fires` decides: taken,
its step ended and its condition held (thicker); left, the step ended
otherwise, was not run, or the run ended before it (faded and thinner);
else waiting (as drawn). "Taken" and "Not taken" join the legend once a
link is left. The SVG is placed by physical sides, as the rectangles it measures
(no right-to-left language is offered).
