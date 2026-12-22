# Boards on disk and the command line

[Back to the README](../README.md) · [Install](install.md) · [Using the board](guide.md) · [Development](development.md)

## Where your board lives

```
~/.local/share/omarchyform/
├── boards/
│   ├── board.json
│   └── work/
│       └── project-a.json
├── trash/
│   ├── index.json
│   └── 20260924-133036~~work~1sprint.json
├── images/
│   └── paste-1758801036123.png
├── backups/
│   └── v2/
│       ├── board.json.bak
│       └── work/project-a.json.bak
├── versions/
│   └── v1/
│       └── work/project-a.json/
│           ├── 20261113-093205.json
│           └── 20261113-141950.json
└── state.json
```

These folders are yours alone. Each time the shell starts, the plugin makes
them 0700 and takes group and other access off everything in them that is
yours, so an older version, a sync tool or a loose umask cannot leave a board
readable by another account. A boards folder that is a link is tightened where
it lives; something in them that belongs to another account is left as it is.

Each board is plain JSON, written atomically. One generation back is kept in
`~/.local/share/omarchyform/backups/`, under `v2/`, mirroring the board directory tree — out of the boards tree, which is meant to be browsed, hand-edited
and committed without `.bak` files in the way. Older flattened backups are
left untouched. New saves use the mirrored paths to avoid naming collisions.
A save checks that the writer sent the entire board. A closed pipe alone
could also mean the writer stopped halfway through. The helper flushes the
new file and its backup to storage before swapping board
names. It waits for the directories containing the new board and backup
before reporting success. If it cannot install the backup, it tries to
put the old board back. Saves with unchanged contents do not rotate it.

Malformed or unsupported board files open read-only; no edits or saves are allowed over them. So does a board past
5,000 items, 20,000 connectors or 32 MiB, one past the connector label limits
below, or one holding a list too long to read safely. Use `validate` to see why.
Back it up, sync it,
edit it by hand, put it in git — it is your file, and a board that changes while
it is open is noticed rather than overwritten.

Further back than that is `versions/`: a folder for each board, mirroring the
boards tree, holding the board as it stood before earlier saves. Each is a
whole board file, named by when it was set aside, in UTC, and can be opened,
copied out or deleted like any other. One is kept at most every ten minutes,
forty for a board and no more than 64 MB, the oldest making way.
**Earlier versions…** in the command list puts one back; the
[guide](guide.md#earlier-versions) has the rest. A board's versions move with
it when it is renamed, moved or deleted from the board browser; moved by hand,
they stay behind under the old name. A new board made under that name starts
without them: they are moved to `versions/replaced/`, in a folder named after
the time and the board, and nothing removes them from there but you. Versions
less than a minute apart, as when a script writes a board many times, are
thinned out before the oldest is dropped.

**If the shell goes down with unsaved edits.** Omarchy reloads its plugins
without warning when any of them changes. What was on screen and not yet in
its file is written to `backups/unsaved-*.txt`, and the next start files it as
an earlier version of its board and says so. The same goes for a board whose
file disappears while it is open: the header stops saying it is saved,
`ctrl+s` writes it again, and leaving it files the text in Earlier versions.
A shell that is killed outright, or a machine that loses power, leaves only
what had been saved.

**Folders mounted inside your boards.** Deleting for good never goes into
another disk or a folder mounted inside the one being deleted. The trash entry
and everything in it stay, and the browser says why. Unmount it first.
A move to another disk is refused, before anything moves, if it is more than
there is room for, more than 2 GiB or more than 20,000 files.

**The board from before there were folders.** An old `board.json` directly in
`~/.local/share/omarchyform/` is taken into `boards/` once, unless there is one
of that name, and the old file goes to `backups/board.json.first`.

**After an interrupted save.** If the application reports a disk sync error,
keep it open. A file can be visible even when the drive could not confirm
the write. Save your changes as a copy on reliable storage and check the
path in the notice. If power failed before a notice could appear, compare
the board, its backup and any hidden `.omarchyform-*` files in those two
folders. Open a copy under an unused name before removing any of them.

**After an interrupted move to trash.** Open the trash with `t` in the
board browser. For new entries the name on disk records the entire original
path. For example, `20260924-133036~~work~1sprint.json` came from
`work/sprint.json`. A literal tilde becomes `~0`, a slash becomes `~1`,
and a number between the first two tildes distinguishes entries created
during the same second. The browser can restore an entry even if the move
finished just before a crash and `index.json` still lacks it. If the
board moved before its versions did, restoring it leaves those versions
in place under the original name. Older names
with double underscores still rely on the index. The latest index backup
lives at `backups/trash-index.json.bak`. If the browser cannot check for
unlisted boards, inspect `trash/` directly.

**Finding a retained original.** When a move crosses filesystems, the
destination is a copy. Another editor can still write to the original after
the move finishes. Omarchyform keeps that original, including every file in
a moved folder. It also keeps the original if a failed move cannot be undone.
Press `b` to see the eight most recent recovery notices in the browser.
They stay there until you dismiss them or the shell exits. If a move stopped
before the destination appeared, look for the original on the source drive.

1. Finish any writes in other programs. Show hidden files in your file manager.
   Look for `.omarchyform-park-*/entry` under the source folder, usually
   `boards/` or, for a restore, `trash/`. On a separately mounted subtree
   it can be beside the old name.
2. Compare `entry` with the destination. To open it separately, copy it to
   an unused name under `boards/`, adding `.json` for a single board.
   Check the copy before removing anything. Leave any new file at the
   original name alone.
3. Remove the hidden recovery folder yourself once you have everything you
   need. Each cross-filesystem move can leave another full copy. Emptying
   trash leaves these originals in place. Check hidden files before syncing
   or committing a boards folder.

A save or restore interrupted by another writer can also leave a recovery
file. Check the path reported in the browser or CLI. It can be a
`.bak.conflict-*` file beside the backup, or a hidden `.omarchyform-*` file
beside the board if the original could not move into backups. A copy in
backups on a separate filesystem may lack later edits to that hidden file.

Every write to a board goes through one coordinated step: the file is replaced
under a lock, and only if it is still the version the writer last read. The
version it replaces is kept first. So two writers that both read the same board
cannot both believe they are updating it — the second one is told. That applies
to the plugin and to `bin/omarchyform` alike, because both go through the same
helper. Locks live in `~/.local/share/omarchyform/locks/` and never beside your
boards. This needs `flock` (util-linux) on the path, alongside the `bash` and
coreutils the plugin already uses.

Replacing an existing file also needs Linux file leases and atomic exchange
on its filesystem. Close other programs writing the file and retry. If the
filesystem cannot grant a lease, save a copy under a new name on a supported
filesystem. A network mount or a file owned by another user may allow
creation but refuse the lease needed to replace a file. Even an explicit
overwrite respects this check.

Older boards are migrated on load: v1 had no ids or
shapes, v2 stored fixed pastel hexes which are mapped onto theme roles. Version 4 adds
background pinning, version 5 pasted pictures; older plugin versions open these
files read-only instead of silently losing that state. The format depends on
what you save. A connector label requires version 9, which Omarchyform 0.6
opens read-only. Clearing the last label returns the board to version 8 for
standalone lines or arrows, 7 for textures, or 5 otherwise.

A pasted picture is written to `images/` and the item keeps only its file name,
so a screenshot is not re-encoded into every autosave — and the same picture on
four boards is stored once. A copy saved to share is the exception: it carries
the bytes in an `images` object beside the items, because a file name is not
something another machine can resolve. That key is ignored by anything that does
not know it, so such a copy still opens in an older Omarchyform. Nothing deletes
the files in `images/`: a board in the trash still points at its pictures, and so
does a copy exported last month. An item whose picture has gone says so on the board rather
than drawing an empty frame.

```json
{
  "kind": "omarchyform.board",
  "version": 9,
  "nextId": 4,
  "items": [
    { "id": 1, "kind": "note", "x": 0, "y": 0, "w": 180, "h": 140,
      "tint": "foreground", "text": "Ready?", "pinned": false },
    { "id": 2, "kind": "ellipse", "x": 300, "y": 0, "w": 160, "h": 110,
      "tint": "accent", "text": "Ship", "pinned": false },
    { "id": 3, "kind": "image", "x": 0, "y": 200, "w": 360, "h": 203,
      "tint": "foreground", "text": "", "pinned": false,
      "src": "paste-1758801036123.png" }
  ],
  "links": [ { "from": 1, "to": 2, "label": "yes" } ]
}
```

Connectors reference item ids rather than positions, so they survive
deletions, reordering and hand-editing. They are directed: `from` and `to`
decide which end carries the arrowhead, and only one runs between any pair.
Reversing a connector keeps its optional `label`. The label is plain text on
one line. Tabs and line breaks become spaces, outer whitespace is trimmed and
empty labels are omitted. Formats 1 through 8 load with empty labels.

Each label holds up to **64 UTF-16 code units**. Together, the labels can
hold **1,280,000 UTF-8 bytes**. The reader counts the original strings before
trimming them or dropping duplicate or dangling links. The separate 32 MiB
file limit includes JSON escaping.

## From the command line

`bin/omarchyform` builds and changes boards with no window and no display. The
board's logic is plain JavaScript that already runs outside QML — it is what
the test suite exercises — so the same code that draws a board can build one
headlessly. Every verb answers with JSON on stdout and exits 0 or 1. It runs on
Node.js, which the board itself never needs.

```bash
bin/omarchyform new ideas.json --note "First thought" --note "Second"
bin/omarchyform inspect ideas.json
echo '[{"op":"add","args":["ellipse",680,0,200,140,"the question","accent"]},
       {"op":"link","args":[2,3]},
       {"op":"setLinkLabel","args":[2,3,"asks"]}]' | bin/omarchyform apply ideas.json -
bin/omarchyform inspect ideas.json --full
bin/omarchyform validate ideas.json
bin/omarchyform ops          # what apply accepts, the kinds, the theme roles
```

`inspect --full` includes the connectors and any labels. Pass either order
of an existing pair to `setLinkLabel` to change the text and keep the arrow
pointing the same way. Pass `""` to clear it. If `validate` warns that labels
are too long, shorten or clear them in one `apply`. Add `--dry-run` to check
the result without writing. A non-string label in format 9 is a file error
and both commands refuse it.

Boards written into `~/.local/share/omarchyform/boards/` appear in the browser
on `b`. Writing the board that is open is fine too: the board watches its file,
so a board the CLI changes appears in front of you.

If you have unsaved changes on screen as well, both versions are kept and
neither is guessed at. Autosaving stops, the disk beside the board's name turns
red, and
`ctrl+s` puts the three choices on screen:

| | |
|-|-|
| Keep the version from disk | what is on screen goes to Earlier versions |
| Save my changes as a copy | both versions survive, the copy under a name of its own |
| Replace the version on disk | the old file goes to backups and Earlier versions; a file larger than 32 MiB is moved to backups whole |

Nothing else resolves it. Leaving the board, closing it, renaming it and the
autosave timer all leave both versions where they are, and switching boards
waits until you have chosen. Until then your edits live only on screen, so the
choice is worth making rather than leaving.

The CLI is told the same way. An `apply` whose board changed between being read
and being written answers `{"ok": false, "error": "… changed since it was read"}`
and exits 1, leaving the other writer's board alone; `--force` is the explicit
overwrite. For a board larger than 32 MiB, use `apply --out` with a new
name to keep the original. Overwriting such a file requires `--force`, moves
the oversized file to the backups folder and answers with `replacedKeptAt`.
Every write to a board in the library keeps the version it replaced, and an
`apply` that changes nothing writes nothing (`unchanged`). Boards and operations
are read up to 256 MB, and only from a plain file, a pipe or `-`.

`render` draws a board to a PNG without the board being open:

```bash
bin/omarchyform render ideas.json ideas.png                  # on white
bin/omarchyform render ideas.json ideas.png --colors dark    # or mono, for print
bin/omarchyform render ideas.json part.png --only 2,3        # both ends of the labeled link
```

It is the board's own export scene, the one `ctrl+e` uses, started by
Quickshell with no display in a process of its own, so the running shell is
not involved and cannot be held up by it. The picture is the board's bounds
with 32 pixels around them, at most 4096 on a side, in one of the three export
palettes; the desktop theme's own colours need the shell, so `ctrl+e` is still
the way to those. Pictures on the board are checked before they are opened, as
the board checks them, and one that is missing or refused is drawn as a
missing picture and named in `picturesLeftOut` with the reason. The ones that
were drawn are in `picturesDrawn`: a board from someone else can name a picture
of yours, so look before sending the result on. It will not
write over a file that exists without `--force`.

`skills/omarchyform/SKILL.md` ships alongside it, so a coding agent asked to
sketch something out as a board can do it without being told any of this.
`bin/omarchyform skill install` links it into `~/.agents/skills` and into the
skills folder of each agent you already use (Claude Code, Codex, Pi, Gemini,
Hermes), the way Omarchy links its own; a skill of that name that is not a
link is left alone and named in the answer. `skill remove` takes the links
away, and `skill` alone says where they are. Being links, they follow the
plugin as it updates, and
[`docs/for-agents.md`](for-agents.md) is the long version — this same
program explained to something that drives it through files and will never see
the screen. Most of it is the part a command list cannot teach: how big a note
is, how far apart two of them have to be before they read as two, how much text
fits before it scrolls, which shape means what, and how little of a board to
tint. A board built without that reads as generated whatever is written on it.
