# Adding things

What each kind of addition touches, and the test that must know it.

- **A backend command**: `@command("area.verb", role=..., mutating=...,
  redact=(...), params={...})` in a module that `cli.load_commands`
  imports; every parameter declared (`Str`, `Int`, `Bool`, `Id`, `Strs`,
  `Objs`, `Obj`, `Choice` of `cli.py`) and read from the `Values` the
  handler gets. Its docstring and parameters are what an agent sees of it
  as a tool (`tool=False` keeps it from agents) and what `fleet help`
  shows. `agent=` when its class is not the default (`cli.AGENT_CLASSES`;
  then `CLASS_TABLE` in `test_agents.py`); always the table of roles in
  `test_negative.py`, also `RIGHTS` for `right=` and `HOUSEKEEPING` for a
  read that writes the database. A file: `max_input=`, or of any size
  `stream=` (not a tool; as `store.put`, `store.read`). Raise the errors
  of `errors.py`: their codes are part of the interface (add, never
  rename). Test it as `backend/tests/test_cli.py` does.
- **A schema change**: append to `MIGRATIONS` in `db.py`; never edit a
  released entry.
- **A frontend call**: `call<T>("area.verb", params)` from `src/lib/fleet.ts`
  (the one exception: `src/lib/extract.ts` spawns `fleet` as the user, to
  write in the user's home).
  Hide what a role cannot do with `useCan()` (`lib/session.tsx`), never
  relying on it.
- **A job kind**: `fleet-run` dispatches on `spec["kind"]`; the command
  line in `runner.py` (tested), the run directory prepared by the command
  that queues it, the result handled in `jobs._collect`.
- **A page**: a component under `src/components/`, its section in `GROUPS`
  of `src/lib/sections.ts`, its title and route in `src/app.tsx`, a keyword
  in `src/manifest.json`; `useLoad` (`lib/hooks.ts`), `ListState`,
  `FormModal`, `ConfirmDelete` (`common.tsx`), `FileManager.tsx` for a
  tree. What `src/components/pf.tsx` wraps (`Alert`, `Modal`, `Tabs`,
  `Pagination`, `ActionsColumn`…) comes from there, not from PatternFly:
  it carries translated text. Cockpit's policy refuses inline `<style>`
  and `style` attributes (React's `style` prop is fine). What it does for
  a role (`session.commands`, which `useCan` reads) and sends the backend:
  `test/NAME.test.tsx`, asserting on booleans and strings, never on an
  element (a failing assertion prints it whole: gigabytes of happy-dom).
- **A string**: English through `t()`, Italian in `po/it.po`, then
  `make pot && make po-compile`. Plurals: a symbolic key (`things_count`)
  whose English forms are edited by hand in `src/locales/en/translation.json`.
