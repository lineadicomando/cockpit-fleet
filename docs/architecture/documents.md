# Documents

Markdown written by people and by the assistant (reports of interventions,
studies, analyses), in folders, with their attachments (`documents.py`;
`decisions.md`, "Documents").

```
/var/lib/cockpit-fleet/documents/           the tree: texts (.md) and attachments
/var/lib/cockpit-fleet/documents.git/       the repository of the texts
/var/lib/cockpit-fleet/documents-uploads/   uploads on their way in
/var/lib/cockpit-fleet/documents.lock       one change at a time (waited for 30 s at most, LOCK_WAIT)
document_files (database)                   path, size, sha256, origin, source, created_by
```

A tree of its own, apart from the store and never given to runs (the
tmpfs over the state directory hides it from the sandbox). Roles are the
store's: viewers list, read, search and see history; operators and
administrators also write, upload, move, copy, delete and restore.

**The texts have a history; the rest does not.** A file ending in `.md` is
a text, kept in a git repository beside the tree (`documents.git`, the
work tree given on git's command line as for a managed project; git
helpers from `files.py`). Every change is one commit authored by the
caller: write, move, copy, delete, restore. Any other file is an
attachment (an image a text shows, an export beside a text), out of the
history; its row of `document_files` gives `origin` (`upload` or
`export`), `source` (the text it belongs to or was made from) and who. A
commit takes texts only: before each, the texts on disk and in the index
are given to `git add --all` by path, so an attachment never enters and a
text gone leaves. A text added or changed by hand in the tree is committed
by the service before the next change, so a person's commit holds only
what they did. A change whose own commit failed (git's timeout, a full
disk, a lock left) is not one by hand: before touching the tree each
change notes who it is of in `documents.git/fleet-pending`, removed by a
commit, and the next change commits what it left as theirs, the trailer
of an agent included ("Changes not recorded when they were made"). No
drafts: an agent's write is a commit authored by the
person it acts for, with a trailer `Fleet-Agent: VIA (PROFILE)`
(`doc.history` gives `agent`, the page "through the assistant"), as in the
audit trail.

**Skills of the documents** (`decisions.md`, "Skills in the documents").
`skills/NAME/SKILL.md` and the `.md` beside it are the `documents` source
of `skills.py`, so the assistant may write a skill for a recurring task
and people correct, compare and restore it here. Only texts count (the
`.txt` of other sources is an attachment here). `documents.skill_states`
reads, in two `git log`, the changes under `skills/` with their trailers
and the approvals: a change is approved when a person made it (the
service's commit of a change by hand included) or an approval names it.
A skill whose last change is not approved waits: out of the index,
refused by `skill.read`, listed apart by `skill.list` (`waiting`, with its
last approved change). `skill.approve` (operator; `tool=False`, refused to
a call through an agent) takes the name and the last change the person
saw, refused if another came since, and commits only a message and a
trailer `Fleet-Approves: NAME REVISION` (`--allow-empty`), in the history
and the audit trail. A person's own save approves without it. git leaves
a commit changing no file out of a path's history, so `doc.history` of a
skill's folder or text merges in, by time, the approvals naming it (a
second `git log --grep`). State is in git alone, never in the database:
a restored backup of the documents carries its approvals. The page marks
a waiting skill in its folder and, on each of its texts, says who changed
it, offers "Approve" and the differences since the last approved change
(`doc.diff` of the skill's folder).

**A replacement quotes what was read.** `doc.read` gives the text's
digest; `doc.write` replacing a text takes it as `expected`, and a text
changed or deleted meanwhile is not overwritten. A new text is written
without a digest; an existing one is not, without it.

**What an agent sees.** `doc.read` gives an agent at most 16 KiB at once
(`AGENT_CHUNK`), cut between characters, with the offset of the next
part; a person gets the whole text (1 MiB at most, `MAX_TEXT`, also the
bound of a write). `doc.search` looks for every word of a query in the
name and text of each text, most hits first, with a few matching lines.
Commands that change documents are in the agent class `doc`
([agents.md](agents.md)), those that read them in `read`.

**One renderer, on the backend** (`docrender.py`, standard library only).
`doc.render` gives a text as HTML for the page, the edit preview (it
takes the text being written as `content`, and the path for its links and
images) and the exports; never to agents, which read the Markdown. A
subset of GitHub's Markdown: headings, emphasis, strong, strikethrough,
code spans and blocks, quotes, nested and task lists, tables, thematic
breaks, links inline, by reference, `<autolinks>` and bare addresses,
images. A front matter of `key: value` lines between two `---` is given
apart (`meta`); its `title`, or the first level-1 heading, is the title;
headings come with their ids for an outline. What passes is decided
there, not in the browser:

- raw HTML is text: the source reaches the page escaped, and the only
  tags and attributes are the renderer's own (a test parses the output of
  a corpus of attacks and of random input against that list);
- a link goes to `http(s)` (opened apart, `noopener noreferrer`),
  `mailto`, `fleet:KIND/ID` (an object of Fleet, for the page to open), or
  a file of the documents, relative to the text or to the root, made
  `fleet:doc/PATH`; anything else (`javascript:`, `data:`, `file:`,
  `//host`, a path out of the tree) is left as text;
- an image is a file of the tree, read like the others (no link followed)
  and embedded as a `data:` URI, 4 MiB each and 16 MiB per text at most
  (`MAX_IMAGE`, `MAX_IMAGES`), so the page and an exported `.html` need
  nothing else; an image from elsewhere is fetched by neither controller
  nor browser (a tracking pixel in a text an agent wrote): it shows as its
  text, and the answer lists it.

Not CommonMark to the letter (a blank line in an item makes the whole
list loose, a table's delimiter row must have as many cells as its
header, HTML is never HTML); where it differs, the text shows as written.
Costs are bounded for a 1 MiB text: brackets and backticks paired in one
pass, emphasis looking back 200 pieces at most, quotes and lists nested
16 deep.

**The page** (Resources, Documents; `DocumentsPage.tsx`). A folder is the
store's file manager (`FileManager.tsx`) on `doc.list`, changed through
`doc.*`, attachments uploaded through `doc.put`. A text
(`#/documents/PATH.md`) is shown as `doc.render` gives it in an iframe:
`srcdoc`, `sandbox="allow-same-origin allow-modals"` (no scripts; same
origin so the page can reach in, modals for printing) and its own policy
(`default-src 'none'; img-src data:`). The frame also inherits Cockpit's
policy, which refuses inline styles: the renderer aligns cells by class,
and the page adopts the document's stylesheet into the frame as a
constructed sheet (`adoptedStyleSheets`), as for CodeMirror; the frame is
as tall as the document.

Links: a listener the page puts on the frame's document (running in the
page's realm) takes a click: `fleet:doc/` opens another document,
`fleet:run/` and `fleet:host/` their pages, `#id` scrolls (a malformed
one, `#%`, does nothing), http(s) and mailto open a tab with `noopener`
(`linkTarget`, `src/lib/documents.ts`); the frame never navigates.

Editing (`?mode=edit`) is CodeMirror with Markdown beside a preview the
backend renders 400 ms after the last keystroke; a save quotes the digest
read, with an optional line for the history. With unsaved changes,
Cancel, the folder links and a reload ask first. History, diff and
restore are a dialog as for projects. Exports: "Print or save as PDF"
prints the frame (print rules: margins, no breaks inside code and rows);
"Copy" writes `doc.read`'s Markdown as `text/plain` and the rendered
HTML (images inline) as `text/html`, in one `ClipboardItem` written at
the click with the text a promise (a write after an await loses the
click's activation); without `ClipboardItem`, `writeText`. "Download the text" is `doc.get`; "Download as a web page" saves the
rendered page with its stylesheet, policy and images (a `blob:` link
clicked in the shell's document, `saveBlob`: Firefox refuses it from the
page's frame). The frame's theme follows Cockpit's by a class on its
root; a saved page follows `prefers-color-scheme`; paper is always light.
In the chat, an agent's write that went through (`doc_write`,
`doc_restore`, a copy or move to a text) has a link "Open NAME", NAME
the text's file name (its path on hover).

**Files of any size** come in and go out as the store's do
([store.md](store.md)): `doc.put` takes the parameters on one line and the
bytes after them (no resume: attachments are small), `doc.get` writes
them out for a channel opened by a link; at a terminal `fleet doc put`
and `fleet doc get`. A text uploaded enters the history if it is UTF-8.

**Limits.** `[documents] max_mb` (1024) bounds the whole tree,
attachments included; as in the store, a file that would leave less than
1 GB free on the disk is refused. Links in the tree are neither listed nor
followed: every directory is opened from its parent with `O_NOFOLLOW`.

Trials: [history](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/documents.md).
