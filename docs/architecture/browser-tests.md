# Tests in a browser

A scenario (`test/browser/scenarios/NAME.mjs`) is a sequence of steps in
the interface, each with what its page must show (`decisions.md`, "Tests
in a browser"). It stops at the first step that fails, with
`failure.png`.

```
make browser-up SETUP=checks                 # the controller in a container, data of setup/checks.sh
make browser-test SCENARIO=checks-cycles     # into it-results/browser/NAME/
make browser-down
BROWSER_LAB=deb13 test/browser/browser.sh setup|test NAME   # on a VM of the lab instead
```

| Scenario | Setup | Where | Shows |
|---|---|---|---|
| `checks-cycles` | `checks` | container | overview, checks, "Check now", a cycle's page, a check's page and back from a host, cycles among runs |
| `overview-links` | `checks` | container | the open problems, the failed runs and a template that fails most, each part of a `reachability` check in "Switched on" found again on the check's page filtered by state, each figure of the overview found again as the total of the list its link opens, the filter shown; come to Hosts from the menu, the counts of a filter chosen there add up to the figure |
| `checks-off` | `checks` | container | the checks of an inventory turned off as a group until a time and on again from the notice, one from its menu until turned on, a maintenance window that pauses the checks |
| `host-lists` | `lists` | container | host keys, hosts, assets, a check's hosts and the hosts of the inventory opened in Inventories, of an inventory of 120, 50 rows a page: the next and the last page, the page selected then every host that matches, a filter back to the first page, a closed inventory one row, 100 a page kept over a reload; Back from a host to the hosts and the assets, filtered, on the page left |
| `files-elsewhere` | `files` | container | a file open in the editor and changed by a second page: followed, compared, kept, taken and undone; one a draft of an agent changes, merged over a text not saved |
| `project-extract` | `extract` | container | files of a project extracted into the home of `tester`: a script from the menu of the tree, refused in a folder where a file of one's own is in the way, then extracted where configured; a note the project changed since, its change shown and taken, then up to date; a configuration changed in the home left as it is |
| `chat-attachments` | `chat` | container | a screenshot of almost 5 MB pasted, files chosen and dropped, a PDF refused, sent whole to the agent of the tests and shown again after a reload, under Cockpit's own policy (the others bypass it) |
| `chat-runs` | `chat-runs` | container | the output of runs beside the conversation: followed, chosen, resized by mouse and keyboard, kept over a reload, in both themes, at frames of 1190, 1200, 1600 and 2200 pixels; a workflow of four steps down the panel, none cut off, the output of the step running then of the one that failed, another step chosen without leaving the chat, across once the panel is wide |
| `workflow-graph` | `workflow-graph` | container | a workflow of six steps that branch and join again followed to its end on its run's page as a graph: no card over another, an arrow per link from side to side, none over a card, one three layers long around them, the legend; links waiting while a step runs, then six taken and one left; in both themes; the list of layers on a narrow frame; the same graph as the preview of the workflow's form, in both themes, a step's name opening its fields, the others left folded, focused and in sight |
| `workflow-inventories` | `workflow-inventories` | container | a workflow given two of the inventories its steps all allow, its form offering no other, its steps folded then all expanded, each step saying among which it runs; listed with them; its launch choosing one of them only, required, both steps run there; one taken away, the workflow's own inventory |
| `runs-warnings` | `warnings` | container | a run whose rescue let a host pass: "With warnings" on its page, the host named; found by the filter of runs and by the last run of templates; a workflow ending with warnings, its step that let a host pass framed yellow, the failure it handled red, the summary counting it; in both themes |
| `system-archive` | `archive` | container | the archive of the System tab: its size, how long each table keeps its rows, three files of 2020 archived by the tick, the latest month first; one downloaded and read back, one deleted once confirmed |
| `system-backup` | `backup` | container | the backups of the System tab: when and where they are made, the two of the setup, the last in the health; one downloaded holds the database and the configuration where a restore puts them, not the secrets; one made now joins the list; the database compacted once confirmed |
| `system-integrity` | `integrity` | container | a database damaged in an index only the assistant reads: first on the overview, which leads to the System tab, where the health says what SQLite found and the way back; a full check asked; the event offered to a new rule |
| `readme` | `readme` | `deb13` | the screenshots of `README.md`, in the dark theme: the overview, the problems of the hosts, a host, the assets, a template launched with its survey, its run, a workflow's run as a graph, the runs with one waiting for approval, a playbook in the editor; on a VM, since the nodes, containers, show the hardware of the machine that runs them |
| `readme-chat` | `readme` | `deb13`, an agent logged in as `tester` | the screenshots of the assistant in `README.md`, at 1920×1080 (the panel of the runs' output wants a wide frame): a template launched from the chat, allowed once, its output beside the conversation; a workflow in a conversation of its own, its steps down the panel. A real agent answers differently each time: look at the shots |
| `network-scan` | `network` | `deb13`, `win11` up | part of the lab's subnet scanned, MAC written into an inventory, its hosts probed |
| `labs-launch` | `labs` | `deb13`, `win11` up | one template on two labs, Windows Update to its end, Wake-on-LAN, a schedule, the workflow |

`labs-launch` runs Windows Update on `win11` for real (over an hour):
snapshot `win11` first and revert before running it again. `readme` runs
with `BROWSER_SIZE=1440x900 BROWSER_LANG=en`, `readme-chat` with
`1920x1080` (the agent installed by the playbook of `docs/chat.md`, `tester`
logged in through "Open the terminal"); their shots are copied into
`docs/screenshots/` by hand. Its setup takes
ansible-win_edulab from GitHub and needs the secret `it-win-key` on the
controller (as `windows.sh`) and `BROWSER_WIN_USER`.

## The controller

`test/browser/browser.sh` (its header lists the commands and variables:
`up`, `setup`, `test`, `with`, `shell`, `down`; `BROWSER_PORT`,
`BROWSER_URL`, `BROWSER_SIZE`, `BROWSER_LANG`, `BROWSER_SUBNET`,
`BROWSER_STEPS`, also read from `.env`).

- In a container (`DISTRO`, Debian by default): the image of `ct-test`
  plus Cockpit's shell (`cockpit-system`), up until `down`, on
  `127.0.0.1:9093`; plain HTTP allowed (through podman's port a connection
  comes from no local address, which Cockpit sends to HTTPS); units a
  container cannot start masked, so Cockpit shows no failed service; a
  throwaway administrator `tester`.
- On a VM (`BROWSER_LAB`, package deployed): `setup` copies
  `test/integration` and `test/browser` there and runs through `lab.sh
  root`; `tester` is made by the first setup with a random password kept
  in `$XDG_RUNTIME_DIR/cockpit-fleet-browser/`, never on a command line;
  `test` and `with` open `lab.sh tunnel` on `127.0.0.1:9091` while they
  run.

`browser.sh with COMMAND...` runs another tool against the same
controller, with `BROWSER_URL`, `BROWSER_USER` and `BROWSER_PASSWORD` in
its environment.

`setup/NAME.sh` runs as root on the controller, wipes, and makes through
`fleetctl` as `tester` what an account would. `backfill.py` (setup
`checks`) writes two weeks of past into the database as the service
account: values of every metric series, problems begun and ended, runs of
each template with their output deleted. It is the only part of the tests
that writes the database behind `fleetctl`, so it checks the columns it
writes and fails on a schema it does not know.

## The browser

A container of its own (`browser.Containerfile`: Playwright's image pinned
by digest), headless, on the host's network, the password in its
environment. Labels are written in English and translated through
`po/LANG.po` (`s.t()`), so a scenario holds for every language; the cookie
`CockpitLang` sets Cockpit's. PatternFly's tables have the role `grid`,
their cells `gridcell`. Wait for what lasts: a cycle is over in seconds,
so "Checking" may never be seen, while the notice of its start stays.
`s.refresh()` reloads the plugin's frame, for what a page does not poll
for (not while it is asking the backend: at times Cockpit then says
"Server has closed the connection"); `BROWSER_STEPS=4-6` runs some steps only, each of which must then
start from a page of its own.
