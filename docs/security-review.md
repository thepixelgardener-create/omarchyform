# Security and privacy release screen

Run this for every release and after changes to processes, storage, imports,
rendering, the CLI, desktop integration or dependencies. Record the commit and
working-tree status, commands, results, reviewer and unresolved findings in the
release/PR description. A passing screen is regression evidence, not proof that
there are no vulnerabilities. Do not call the release reviewed until the manual
items below have been checked against that revision.

Every flaw found since 0.4.7 was in a commit this screen had passed, and none
was a missing byte limit ([how reviews have missed](#how-reviews-have-missed)).
The [cost trace](#cost-trace) is the part of the review that looks for the
next one. It is not optional, and a green command does not stand in for it.

## Commands

```sh
npm run test:security
npm run test:security:full
```

The first command needs Node, Bash and the existing GNU filesystem tools. It
runs security guards and the filesystem, installer and CLI suites. CI runs the
new guards alongside the existing suites. The full command additionally needs
`qs`, `/usr/lib/qt6/bin/qmltestrunner` (or `QMLTESTRUNNER`), a C++ compiler,
`pkg-config` and Qt development headers. It runs actual QML clipboard/persistence
tests, Qt rendering tests, and native clipboard/IME/drop probes. Missing tools or timeouts
are failures, not skipped checks. All fixtures use temporary directories and
stub clipboard commands; these commands do not touch the user's clipboard.

Also run `npm test` for general regressions. No scan uploads boards or source to
an external service.

## How reviews have missed

Nine flaws were found in work this screen had passed. Seven were found by
someone reviewing from outside, two by measuring something else.

| In | Flaw | The screen bounded | The cost followed | Found by |
|---|---|---|---|---|
| 0.4.7, `6eb82bb` | Qt's own Ctrl+V read a clipboard owner's whole stream | what the paste helper reads | Qt's built-in paste, which runs before any handler here | marketplace review |
| 0.4.8 | Reading `drop.urls` took a drag's whole payload | the drop handler | Qt's Wayland drag reader | marketplace review |
| `0f12e80` | An editable `TextInput` read the clipboard on every change | pasting | Qt 6.12.0's `canPaste` check, with nobody pasting | marketplace review |
| `336e0e9` | A 392 KB PNG cost 1.9 GB when loaded | its bytes and pixels | text chunks the decoder inflates | marketplace review |
| `336e0e9` | 20,000 small items took 92 s to open | an import's bytes | one delegate per item, built on the shell's thread | measuring |
| `336e0e9` | An array of 560,000 zeros segfaulted `JSON.parse` | the file's bytes | elements the parser holds open at once | measuring |
| 0.4.10, `cb4a80c` | Compact pictures, each within limits, exhausted memory together | each picture | one decode per reference, across items | marketplace review |
| `edcc014` | A two-item board held the shell 25 s when its timeline opened; new ids wrapped negative | the number of items | an id's value, used as an array index, and a 32-bit `int` | a review of `edcc014` |
| the history removal, before merge | A newer version written after an old history, on its line, was saved over as version 5 | — | text the reader skipped as history without proving it was | review before merge |

None of the first eight was a missing byte limit. Each was a cost that grew
with something the screen did not bound: Qt reading before this code ran, a
decoder or parser expanding what it read, a count, a repetition, a value. Byte
limits are necessary and never enough. The [cost trace](#cost-trace) asks, of
every consumer, what its cost grows with, and wants the answer measured at
the bound, not on a realistic board: the history codec met every budget on
benchmark boards whose ids ran from 1.

The ninth was of another kind, and came from the change that wrote this
section: a reader that skipped part of a file on an assumption nothing proved.
The trace's third rule is for it.

## What crosses a boundary

| Input/data | Where it goes | Required property and evidence |
| --- | --- | --- |
| Copied notes | QML → helper → `wl-copy` | Content only on stdin; never argv/environment/logs. `security.js` inspects live Linux process metadata; `tst_clipboard.qml` exercises the QML caller, repeat copies, failure and large Unicode text. |
| Pasted text/images | `wl-paste` → staging → QML/library | Bound bytes before returning text; reject bad image types, excessive supported dimensions and headers that do not say a picture's size; remove staging on success/failure. Filesystem and security tests. |
| Text pasted into a field | Paste keys → `pasteInto` → helper → the field that asked | Qt's own paste reads everything a clipboard owner sends before any limit can count it, so no field may run it. The note editor, command list, find field and browser field hand Ctrl+V and Shift+Insert to the exchange, which reads through `cliptext`'s 1 MiB bound, refuses a paste that would not fit the field, and inserts only while that field is still taking text; failures go to the pane that asked. The line fields also take the middle button (primary selection); the pan surface takes it above the note editor. `security.js` refuses any text field without both; `tst_node.qml` and `tst_pan.qml` show each field no longer pastes for itself; `tst_fieldpaste.qml` runs the real exchange and helper against an owner that never stops sending, a late answer, a destroyed field and a clipboard with no text. |
| Board JSON, titles, paths, errors | Models → Qt text | Explicit plain text for labels. Canvas notes use bounded literal previews and Text.PlainText; status escapes variable messages. Source guards, hostile markup tests and Qt title test. |
| Long note text | Board file, import, editor, CLI → text layout on the shell's thread | A note is at most 1 MiB: a board with a longer one opens read-only and empty, import and the CLI refuse one, the editor refuses to grow one. Unbroken runs wrap anywhere, and the editor holds a note only while open, so layout stays linear. Store, controller, node, exchange and CLI tests. |
| Board size | Board file, import, outside writes, CLI → delegates on the shell's thread | At most 5,000 items, 20,000 connectors and 32 MiB. The helper refuses a larger file by its size before any of it is read (`check`, `snapshot`, `filesize`, exit 5) and refuses to commit one. A file picked for import is read by the helper once, from one open descriptor, and the read stops at the bound (`read`, exit 5): a size asked first and a read made afterwards are two looks at a file that may grow between them, and an import may come from a folder another account can write to. `snapshot` holds its copy to the same bound. Boards inside the library are still sized, then read by the shell: the library is a private folder, so only the person's own processes can change a board between the two; a board over a count opens read-only and empty with the reason and is never written over. Adding, duplicating, connecting, import and the CLI stop at the limits. Store, controller, exchange, filesystem and CLI tests. |
| JSON text | Board, import, state, trash index, IPC → `JSON.parse` on the shell's engine | Qt's parser holds each element of an open array on an unchecked stack and segfaults past about 557,000. Every shell-side parse goes through `parseJson`, which refuses more than 100,000 held at once. Store, controller and exchange tests; `security.js` refuses any other `JSON.parse` in shell code. |
| Image names from boards | Local image URL, bundle/copy helper | Plain validated names, no URL or traversal; helper rejects symlink components. Logic/filesystem tests. |
| Pictures already in `images/` | File → Qt image reader in the shell | Whatever put it there, a picture is drawn only after `checkimages` holds it to what landing would (size, type, pixels, compressed text). `imagePath` answers a URL only for a picture `pictureState` has cleared; a board read from disk has its pictures checked again, unchanged ones by revision (size, inode, modification and change time). Filesystem, controller and `tst_node` tests; `security.js` refuses any other picture URL. |
| Notes and edits | Helper commit stdin → board/backup | Atomic replacement, revision check, lock, no content in diagnostics, private modes for newly committed files and the folders made for them. Filesystem, CLI and QML persistence tests. |
| The plugin's folders and what the shell writes in them | `private` as the shell starts → data, boards, backups, trash, images, locks | 0700 folders and owner-only files under any umask, existing installs tightened, another account's files left alone and named, never the home folder; the shell writes its own files only inside them; imports are 0600 before they have a name; nothing is staged in the shared `/tmp`. `tests/filesystem.js` (umask 022, an old 0755 install, a linked boards folder, a second account), `tests/security.js`. |
| Shared boards and PNG exports | Staging → chosen external destination | Explicit user action, refuse app-data overwrite, keep unrelated files on failure. Filesystem/exchange tests. |
| Images in foreign shared boards | Landed files → aggregate header check → published board | At most 40,000,000 pixels and 32 MiB of file data across live image items, counting repeated references and offscreen items. Compressed PNG text and profiles are refused before landing. `imagebudget` reads dimensions without decoding rasters; unreadable dimensions or a helper failure refuse publication. Foreign history is discarded first. Filesystem, exchange and `tst_imagebudget.qml` tests. |
| Foreign board fields | Parsed input → normalized canvas → import staging | Only known primitive canvas fields survive, serialized compactly within the UTF-8 byte cap. Unknown nested data is dropped; invalid fields fail without leaving the exchange busy. Store, exchange and real QML regressions. |
| Numbers in a board | Board file, import, CLI → lookups, layout, the ids handed out | No value decides an array's length or a loop's count, each range fits every type it passes through, and positions and sizes are held within the board; see [Board values](#board-values). `security.js` refuses an array written at an id; `tests/editing.js` and `tests/cli.js` take a board at the largest id through new items, copies and connectors and open it again, and `tst_ids.qml` does it through Qt's own document and `int`. |
| CLI operations | stdin/file → model → helper | Parse as data, no evaluation. Invalid JSON must not echo content. CLI/security tests. |
| Old board history | Board file → `readFile` → dropped | The edit history Omarchyform 0.4.7 to 0.4.10 kept after a board is parsed with the rest of the file, as any JSON reader parses it, through `parseJson`, and then dropped; it is never evaluated. A key after it counts on any line, so a newer version named there keeps the board read-only and the canvas after it is the canvas. A history that is not JSON, or holds more at once than `parseJson` allows, makes the file unreadable rather than half read. A full one costs about 0.2 s once, until the next save writes the board without it. `tests/suite.js`, `tests/editing.js`, `tests/cli.js`, `tst_legacy.qml`. |
| The board's language | `~/.config/omarchy/language` → `BoardLanguage.qml` → `i18n/<code>.json` → text on screen | The language file is read for a code alone (`Store.languageCode`: two or three letters and a region, else English), so it never becomes a path of its own. It is read whole, unbounded: it is the user's own setting, one short line Omarchy writes, and anyone who can make it large can as well write the shell's own configuration. A catalog is the plugin's own file, parsed through `parseJson` and passed over if it is not an object. `tests/i18n.js` refuses a catalog entry English does not have, a hole it does not have, a missing plural form, a control character, and markup characters English does not have; where a translation is drawn as markup it is escaped as any text is. What is put into a translation (`%1`) is put in once and never read for holes. |
| A board's earlier versions | Save → helper `commit` → `versions/v1/<board>/` → `versions`, `restore` → board file | The file a save replaces is copied by the helper, under the board's lock, at most every ten minutes, 40 a board and 64 MiB, oldest first. Ordinary autosaves tolerate a missing history copy. Explicit replacement and restore stop if a required version cannot be kept (exit 11). Names and paths travel on stdin; folders are 0700 and versions 0600. A version is listed by name and size only, and only a name of the helper's own form (`YYYYMMDD-HHMMSS.json`, checked on both sides) is ever sent back. Going back is the helper replacing the board file under the lock, onto the revision the session holds, after keeping the board as it is; the board then reads it through the path every change on disk takes, so it is bounded and filled in as any board is, and unsaved edits become a conflict rather than being overwritten. Links are never followed, and nothing outside the versions folder is moved or removed. `tests/versions-files.py`, `tests/controller.js`, `tests/qml/tst_versions.qml`. |
| A board drawn from the command line | `render` → loader → staging → Quickshell offscreen → chosen PNG | The board is read and bounded by the loader before anything starts (`boardLimit`, the byte limit), and its pictures go through `checkimages` first; the scene opens only what was cleared, up to eight times an imported board's total, since this process has its memory to itself. The scene is handed a private staging folder inside the library by its environment: no path or name on a command line. It logs nothing and writes only `out.png` there; the stage is removed whether the run succeeds, is refused or times out, and a killed run's is cleared by the next. `tests/render.js`, `security.js`. |
| Desktop install/open | Opt-in launcher files and summon payload | No automatic install hook; ownership/conflict checks, correct path encoding, no shell interpretation. Desktop tests and manual review. |

## Cost trace

For every consumer a change adds or touches (opening a board, drawing it,
each command, undo, duplication, arranging, finding, export, split view, the
library, the CLI), list what its time and memory grow with, and check each
one where the input arrives:

1. **Bytes.** The size of what is read, bounded before it is collected (the
   table above).
2. **Expansion.** What a parser, decoder or layout makes of those bytes:
   elements held open, pixels and metadata, glyphs. Bound the expanded size,
   measured in the reader that expands it.
3. **Count.** Items, connectors, references. Bound the count and price each
   one: 5,000 delegates are seconds of the shell's thread.
4. **Repetition.** A thing named many times costs many times. Pictures
   decode once per reference, and so will anything else drawn by name.
5. **Value.** A number from a board, the clipboard, state or the CLI used as
   an index, a length, a loop bound, a repeat count, a size or an interval.
   No value may decide an array's length or a loop's count: look things up by
   id in a `Store.numberMap()`, never an array or a plain object (below), and
   build arrays with `push`. Every range must fit
   each type it passes through: a QML `int` wraps past 2,147,483,647, the
   scene graph draws in `float`, and Qt's image sizes are `int`.
6. **Who reads first.** Qt reads some input before any handler here runs:
   paste, drag payloads, `TextInput`'s clipboard check, image readers,
   `JSON.parse`. Assume a Qt control or reader takes everything it is offered
   until a test counts what it asks for.

Three rules keep the trace honest:

- **A new consumer reopens old bounds.** A field admitted for one use is not
  admitted for the next. The history codec read item ids that boards had
  always been allowed to carry, and turned their value into work. When a
  change reads an existing field in a new way, its row in
  [Board values](#board-values) is traced again for that use before merge.
- **The evidence is an adversarial fixture.** Realistic benchmarks are
  performance evidence, not security evidence. Each bound gets a small
  fixture at the bound and one past it: two items at the largest id, not
  3,000 ordinary ones. Run it in the engine the cost depends on, Qt's
  (`qmltestrunner` or `qs`, offscreen) for types, parsing, layout and drawing,
  node only for plain JavaScript both engines share. Where the revision before
  the fix would hang, run it under `prlimit --cpu --as`, so that a regression
  is a killed test rather than a frozen desktop. It must fail on that
  revision.
- **Read the whole input, or prove what you skip.** A reader that takes part
  of its input for the whole has to prove where the part it skips ends;
  otherwise it reads everything. The first version of the history removal
  read only the board in front of an old history, and a newer version written
  after the history on the same line was then saved over (below).

### What the engines do with a sparse array

Measured on 2026-10-14 on an array holding two elements, the last at index
10,000,000: Qt 6.12.0's engine in `qmltestrunner` offscreen, and node v26, on a
Ryzen 5 PRO 4650U. Costs grow with the length, not the two elements; at an
id's 2,147,483,646, multiply by about 215.

| Operation | Qt 6.12.0 | node v26 |
|---|---|---|
| `slice()` | 116 ms | 350 ms |
| `indexOf`, `lastIndexOf` | 118, 119 ms | 208, 323 ms |
| `includes` | 125 ms | 0 ms |
| `forEach`, `some`, `reduce` | 114–117 ms | 314–320 ms |
| `filter`, `map` | 229, 364 ms | 316, 341 ms |
| `reverse`, `splice(0, 1)` | 176, 188 ms | 326, 862 ms |
| `sort()` | 0 ms | 872 ms |
| `join()` | 313 ms, a 10 MB string | 281 ms |
| `JSON.stringify` | 445 ms, 50 MB of `null` | 678 ms |
| `for (i = 0; i < a.length; i++)` | 430 ms | 288 ms |
| `Array.from(a)`, `[...a]` | 5.7 s, 7.1 s | 621, 677 ms |
| `concat`, `Object.keys`, `for…in` | 0 ms | 0–1 ms |
| A plain object with the same two keys: `Object.keys`, `JSON.stringify`, `for…in` | 0 ms | 0 ms |

Both engines walk the holes, so testing in node did not hide this flaw;
fixtures whose ids ran from 1 did. What node cannot show is the parser: Qt's
`JSON.parse` segfaults past about 557,000 elements held at once (below) where
node's does not. And a QML `int` property at 2,147,483,647, plus one, is
−2,147,483,648.

A plain object is not safe either, which the table's last row hid because its
key was too large. Qt keeps an object's whole-number keys in one flat array,
grown to a quarter past the last key, until a key lands so far out that it
turns sparse. Keys chosen a quarter apart (4095, 5119, 6399, …) never do, and
two dozen of them ask for 16 GB: measured 2026-12-22 on Qt 6.12.1, a 4 KB board
with such ids, or an 800-byte one with such names in its JSON, ended the
shell, and again at each start, since the last board opens by itself.
`numberMap()` returns an object already made sparse, and `jsonFits` refuses
number-like names before `JSON.parse` sees them. Names that are merely many
and different cost quadratic time there, so those are counted too.

### Board values

What each scalar in a board may be and where it goes, from the first trace on
2026-10-14 of every use in shell code. Trace a row again whenever something
new reads it.

| Value | Admitted | Reaches | What its value can cost |
|---|---|---|---|
| `id`, connector `from` and `to` | whole numbers 1 to `MAX_ID`, 2,147,483,646; anything else is renumbered on load (`isItemId`) | lookups in `numberMap()` objects (`idIndex`, marks, duplication's map); the `int` properties `iid`, `cursorId` and `linkingFrom` | Nothing: neither an array nor a plain object is written at an id (`security.js` refuses both), and each fits an `int`. |
| `nextId` | an id, or one past the largest id on the board | `newIds`; the `int` property `nextId` | Nothing: at most `MAX_ID` + 1, after which new items take the smallest free ids. |
| `x`, `y` | within `MAX_COORD`, 1,000,000, of the middle; a file's are brought within it on load, and moves, copies, new items and the CLI stop at it (`clampCoord`, `boundedMove`) | position, culling, bounds, fit, arranging, export | Nothing: a 32-bit float holds a position to a sixteenth of a unit there, and bounds, fit and export stay finite. Fit holds zoom between 0.2 and 1, export holds a picture to 4,096 px a side, and culling hides what is off screen. |
| `w`, `h` | from 60 to `MAX_SIZE`, 100,000; a file's are brought within it on load, and resizing and the CLI stop at it (`clampSize`) | layout, the outline, texture strokes, export | A texture's spacing grows with its item, so it has about 1,000 strokes at most at any size (950 is the most a search of sizes and shapes found), a dashed line has at most 500 dashes, and all of a pane's together have a budget (`DrawBudget.qml`), and every outline and texture is finite at the largest size. On the renderer the shell draws with, an item at the largest size draws in a frame (below). Unbounded, an ellipse with a side of about 1e150 or more drew `Infinity` into a ruled, grid or hatch texture path. |
| `text` | at most 1 MiB | plain-text layout, find | In proportion to its length (the long-note row above). A note's preview is no longer than its box can show, and all of a pane's together have a budget (`DrawBudget.qml`). The editor's cost grows with the square of the lines and tabs in one paragraph: line separators are handed to it as paragraphs, and past 32,768 tabs in one it does not open. A no-break space is not a break (`hasLongRun`). |
| `link.label` | optional string in format 9, 64 UTF-16 units per row and 1,280,000 UTF-8 bytes in all | field, list, canvas, PNG, snapshots, clipboard, CLI | [Connector cost trace](#connector-labels--2026-12-13) |
| `kind`, `tint`, `texture`, `pinned` | one of their known values, else the default | drawing | Nothing. |
| `src` | a plain image name in this library | picture checks, decoding | The picture rows above. |
| `version` | 1 to 9, newer opens read-only | which fields are read | Nothing. |

The counts, 5,000 items and 20,000 connectors, and the file's bytes are the
board size row above.

### Connector labels — 2026-12-13

- **Admission.** `boardOf` ignores the unknown label field through format 8.
  Format 9 rejects nonstrings. `boardLimit` checks each raw label and the
  aggregate before folding whitespace, dropping dangling links or merging
  repeated pairs. All counts use the input rows, including padding. ASCII
  needs one byte per unit. `utf8Bytes` counts pairs and unpaired surrogates
  explicitly for other text. The 32 MiB serialized limit also covers escaping.
  Import keeps only the flat schema. CLI validation reports overages, and the
  CLI checks the result of a repair transaction even on a dry run.
- **Input and output.** A `LineField` limits typing and input-method commits.
  Paste goes through the 1 MiB helper limit and refuses the whole insertion
  if it would exceed the field limit. Closing the editor invalidates its
  pending paste, even if a new link immediately reuses the same endpoints.
  The pane, file and document generation are checked on return. Copy sends
  the label through stdin. The command list uses literal plain text and
  canvas drawing uses `fillText`. No label becomes a URL, markup or executable
  command. The probe in `tests/qt/clipboard_watch.cpp` also opens this field.
- **Selection and drawing.** The list indexes up to 5,000 items once and walks
  at most 20,000 links. It keeps up to 4,999 incident rows, each with a
  40-unit peer preview or kind and ID plus a bounded label. Filtering reuses
  these rows. A click scans the cached geometry and visible captions. Mouse
  movement does no hit search. Caption layout uses a spatial grid and
  measures at most one candidate per midpoint cell. A covered midpoint
  reserves its cell without shaping text. The width table has no prototype
  and lasts for one layout at one font size, with at most 20,000 distinct
  strings already subject to both label limits. Each accepted rectangle
  occupies a bounded number of neighboring cells because the label length is
  bounded. Offscreen text is skipped in the live view. PNG layout includes
  both ends in the crop and still caps the output at 4,096 pixels per side.
- **Loading.** The undirected duplicate check encodes pairs of model row
  numbers in a plain object. Only encountered pairs get entries. The
  largest key on a board of 5,000 items is below 25 million regardless of
  item IDs. Empty and offscreen long previews can skip text layout, with
  the same 4,000-unit cap on return and in PNG export.
- **Large JSON.** The guard still counts every open array and element.
  Inside an object it can skip up to 16 complete strings and intervening
  scalar text per match. A container boundary or escape stops that match.
  Escaped strings advance in chunks of at most 1,024 units without splitting
  escape pairs. The parser still sees the entire file once. The store and
  real Qt legacy tests include an overflowing array after escaped text.
- **File notifications.** The normalized baseline doubles as the local
  comparison only until an item, link, row order, next ID or baseline
  changes. No second board-sized cache is kept. The session checks again
  after the locked read and always takes fresh bytes for a conflict choice.
  The Qt session test mutates each model, including changing a label without
  changing the number of rows. The controller tests exercise an edit during
  the read and a board switch before the first delayed slice.
- **Edits.** Duplication checks copied endpoints, link count and label bytes
  before changing the board. The undo depth uses the larger of the item and
  connector counts, with a minimum depth setting of 10 and a maximum of 100.
  A second check across undo and redo together drops old snapshots above
  200,000 connector rows or 8 MiB of UTF-8 label text. These are payload
  bounds. Qt objects, strings, the current board and transient work use
  additional memory.

`node tests/omarchy.js --live --link-history` used an isolated Quickshell
process without mounting a window on Qt 6.12.1. On `max-links-labeled`, 12
edits followed by three undos and three redos kept at most six snapshots,
120,000 rows and 7,680,000 label bytes. The first edit took 130 ms, the next
11 took 34–43 ms, and undo/redo took 117–184 ms per operation. The highest
child peak RSS reported by Linux `getrusage(RUSAGE_CHILDREN)` for that run
was 318,992 KiB, including the runtime. The harness checks the saved state
and stack sizes. Wall time and process memory vary by machine.

`tests/hostile-fixtures.js` covers the exact limits, a byte or unit too many,
malformed and nested values, combining marks, emoji, bidi, markup, escaping
and neighbors near the maximum item ID. The real Qt test builds and filters
all 4,999 rows. See the [timings](performance.md#editable-connectors--2026-12-13)
and the controller, exchange, versions, clipboard, paste and CLI regressions.

## Before submitting to the marketplace

A listing passes two checks on the exact commit submitted. The bot's
Automated Security Baseline reads it without running it and matches a short
list of patterns (the marketplace's `SECURITY.md`). Then a maintainer reads
every runtime file of that commit by hand, against no written list, and each
new commit is read again. Documenting a risk does not stand in for fixing it.

```sh
npm run review:marketplace             # the baseline, pinned, against HEAD
npm run review:marketplace -- --latest # against the marketplace's current scanner
```

`tests/marketplace.js` runs the marketplace's own scanner (its `scripts/`,
fetched at a pinned commit), answering the GitHub requests it makes from git,
so it reads exactly the files it would read there. It fails on any finding, on
any capability other than those accepted in it for the paths named, on a
policy version it was not written for, and within a quarter of a scan limit.
CI runs it. At 0.4.9 it reports `review-required` for one capability,
`installer` (`desktop/install.sh`), with the reason in the file; that reason
belongs in the submission's maintainer notes.

What the maintainer review has raised, from 22 recent submission threads, and
where this plugin answers each:

| Raised against plugins | Here | Checked by |
|---|---|---|
| Private files readable by other accounts: a default umask, files in `/tmp`, a file replaced without its mode, an existing install left loose | The helper writes with `umask 077`; the six folders are made private as the shell starts, existing ones and what is in them too; the shell writes only inside them; imports are 0600 before they are named; temporary files are made in the plugin's own folders | `tests/filesystem.js`, `tests/security.js` |
| Private data in process arguments (`/proc/<pid>/cmdline`): message text, dictation, tokens, `sh -c` payloads, search terms | Board filesystem requests (including names) go on stdin to a child-free Python helper; image/clipboard helper arguments remain reviewed paths/names; a new argument fails until reviewed | `tests/security.js` (argument table), clipboard and commit tests |
| Downloads not pinned to a digest, a download piped straight into a shell, unpinned remote git | No network at all; the baseline finds nothing | `tests/security.js`, `npm run review:marketplace` |
| Freezing or exhausting the shared shell: clipboard auto-reads (hidden fields included), Qt's own paste, drag-and-drop payloads, PNG text bombs, work set by a value in the input | No `TextInput`; bounded paste through the helper; drops refused unread; pictures checked on the way in and before they are drawn; JSON guarded; board, note and file limits; no value from a board decides an array's length, and ids fit an `int` | `test:clipboard`, `test:drop`, `tests/security.js`, filesystem, controller, editing and CLI tests |
| Local services without per-user authentication | Nothing listens; IPC is Quickshell's own | `tests/security.js` |
| Changes outside the plugin without consent | The launcher entry is installed only by hand and replaces or removes only its own unchanged files | `tests/desktop.js` |
| Privilege (setuid, `sudo`) | None | `npm run review:marketplace` |

Submitting, or asking for an update to be verified:

- [ ] `npm test`, `npm run test:security`, `npm run test:ui`, `npm run test:drop`,
  `npm run test:clipboard`, `npm run test:wayland` and `npm run review:marketplace` pass on the commit
  to be named, and `-- --latest` reports nothing new.
- [ ] The [cost trace](#cost-trace) is current for that commit: every consumer
  it adds or changes has what it grows with listed and bounded, and each bound
  has a fixture at the bound and one past it, in the engine the cost depends
  on, that fails on the commit before the fix.
- [ ] The issue names that exact commit, in full, and keeps the form's headings
  as they are: a changed heading stops validation before any scan.
- [ ] A finding is fixed in code for its whole class, not the one line quoted:
  search for every other place the same thing happens, and follow the input
  the finding names to every other consumer of it. Following the id past the
  history found the id ceiling. The reply names the commit, what changed and
  the test that shows it.

## Marketplace review of 0.6.0 — 2026-12-02

The verification review of `6d95f49`
([omacom/omarchy-plugin-marketplace#15607](https://github.com/omacom/omarchy-plugin-marketplace/issues/15607#issuecomment-7340161018))
found that `keep_backup`, which a save and going back to an earlier version
call while holding the board's lock, copied the existing board to its end with
`shutil.copyfileobj`: no size cap and no check that it was a plain file. A
board replaced from outside by a large file was copied into backups whole,
and a FIFO there held the helper, and the lock, until something wrote to it.

The class was wider than the function. `keep_version` and `snapshot` also
asked about the board by path and then opened it, so something put in its
place in between was read; and `check` let a non-plain file open as a board
no save could reach. Now:

- `replace_board`, shared by `commit` and `restore`, opens the board once
  under the lock with `O_NONBLOCK | O_NOFOLLOW` (`open_plain`) and asks
  everything of that descriptor: its revision, the version kept of it and its
  backup. Anything that is not a plain file is refused (3) before a byte is
  read or anything is replaced.
- The backup is the bounded copy versions and snapshots use. A board larger
  than a board may be is not copied, as it was already not kept as a version,
  and neither is one that grows past that while it is read; the save goes
  ahead and the backup stays the one before. That is the case the session
  offers as "Replace the version on disk" after saying the disk version is too
  large; refusing it would break that choice and report the wrong size error.
- `snapshot`, `restore`'s version read and `export`'s staged read all use
  `open_plain`, and `check` uses one `os.lstat` to refuse non-plain files (3)
  so they open read-only as a link does.

Not in the class: moving a board across filesystems copies without the lock,
`shutil` refuses a FIFO there, and the source is the user's own board; a
picture is read with `head -c` past a `[[ -f ]]` check.

Fixtures. `tests/private-files.py` commits onto a FIFO (expecting `-`,
nothing, and a stale revision), a folder, a socket and a link, and checks the
lock is free and the backup and versions untouched; writes over a board one
byte past the cap with its backup unchanged, backs up one at the cap whole,
and copies a stream that grows past the cap mid-copy, leaving the backup as
it was. `tests/versions-files.py` goes back over a FIFO, a folder, a socket
and an oversized board. `tst_persistence.qml` saves onto a FIFO and an
oversized board from QML. On `6d95f49` the FIFO cases hang past the runner's
timeout, the folder and socket ones exit 1 rather than 3, and the oversized
ones copy the whole file into backups; the link and at-cap cases pass there
too. `tst_timeout.qml` made its slow save from a FIFO backup, the very wait
this removes, and now holds the lock for a quarter of a second instead.

## Marketplace review of 0.7.0 — 2026-12-15

The verification review of `a4d4c2d`
([omacom/omarchy-plugin-marketplace#18192](https://github.com/omacom/omarchy-plugin-marketplace/issues/18192#issuecomment-7712689265))
found that `replace_board` (`BoardFiles.py:305–324`), after checking the opened
board and copying its backup and earlier version, called `os.replace(staged,
board)` without verifying that the path still pointed to the same board. An
external tool (which does not hold Omarchyform's private lock) writing a newer
edit during those copies could be silently overwritten, with neither backup nor
earlier versions containing the newer edit.

Auditing the full class across `BoardFiles.py`, `BoardSession.qml`, and
`bin/omarchyform` surfaced related post-copy, revision, and replacement races.
Now (v0.7.1):

- `replace_board` captures `committed_revision` from `staged` *before*
  replacement (never re-stating `board` after replacement/version publishing,
  which could acknowledge an external edit as ours).
- Backup (`staged_backup`) and earlier version (`staged_version`) copies are
  staged into private temporary files written directly through their `mkstemp`
  descriptors (`temporary_file`, never closed and reopened by pathname) without
  mutating `backup` or `versions/` yet.
- Before replacement, `ensure_unchanged` verifies `board` via `os.lstat`
  (`S_ISREG` + `(st_dev, st_ino, st_size, st_mtime_ns, st_ctime_ns)`), and
  `check_backup_target` rejects directory/symlink/non-regular backup targets.
- Existing boards are replaced via `renameat2(RENAME_EXCHANGE)`: the kernel
  atomically swaps `staged` and `board`, placing whatever occupied `board` at
  the exact swap instant into `staged`. If that evicted file does not match
  `info`'s identity (`(st_dev, st_ino, st_size, st_mtime_ns)`) or is
  non-regular, `replace_board` swaps it back (when our `staged_info` still
  occupies `board`), leaves `backup` and `versions/` untouched, and aborts with
  exit `7` (printing the evicted revision) or exit `3` (non-regular). On
  filesystems rejecting `RENAME_EXCHANGE` (`EINVAL`/`ENOSYS`/`EOPNOTSUPP`), it
  falls back to `ensure_unchanged` + `os.replace`.
- New boards (`info is None`) use `move_new` (`renameat2(RENAME_NOREPLACE)`,
  falling back to atomic `os.link` + `os.unlink` on filesystems rejecting
  `renameat2` flags) so concurrent creation fails atomically with exit `7`/`3`
  without deleting stale versions.
- `snapshot` releases the board lock before streaming stdout and verifies
  `same_stat(stat_plain(board), info)` under lock; `peek`, `restore`, and
  `read_bounded` verify `same_content_stat` (`(st_size, st_mtime_ns)`) on the
  open descriptor to reject torn in-place writes without false-failing on
  atomic replacements that only bump `st_ctime_ns`.
- Cross-filesystem `move` (`EXDEV`) atomically parks `old` in a private sibling
  directory on its source filesystem before copying so concurrent edits at `old`
  are never deleted.
- In `BoardSession.qml`, **Replace the version on disk** now passes
  `keepAlways = true` so the replaced disk version is recorded in Earlier
  versions before the next autosave overwrites `.bak`; renaming an open board
  keeps its existing revision and triggers `externalWrite()` instead of blindly
  adopting disk's revision; watcher peeks stamp `saveSerial` to avoid pre-save
  false conflicts/reloads, defer cleanly when `opening`, and retry up to twice
  on transient exit `7`.
- In `bin/omarchyform`, `apply --out` requires `--force` to overwrite an
  existing file, rejects input/backup collisions, confines library writes to the
  library's `boards/` and `backups/` roots, and writes JSON synchronously
  before exiting.

Fixtures. `tests/private-files.py` deterministically tests mid-copy atomic
replace (matching `expected` and `expected='-'`), mid-version in-place edit,
FIFO/symlink swap, deletion, concurrent creation at `move_new`, post-replace
external edit during version publish, last-instant edit swapped back by
`RENAME_EXCHANGE`, `EINVAL` fallbacks for `RENAME_NOREPLACE` and
`RENAME_EXCHANGE`, lock-free `snapshot` streaming, `restore` concurrent edit,
and `peek` in-place vs atomic-replace behavior. `tests/controller.js` covers
`replaceDisk` `keepAlways`, transient peek exit `7` retry, pre-save peek
re-check, and peek-while-opening deferral. `tests/cli.js` covers `apply --out`
overwrite refusal and backup collision refusal.

## Manual release checklist

- [ ] Trace every changed process call through to the final executable. List
  argv, stdin, stdout, stderr, environment, temporary files and cleanup. Search
  for `Process`, `fileCommand`, `spawn`, `exec`, `command`, `console`, `setText`
  and `FileView`; inspect newly added files too. Note text or image bytes must
  never be quietly copied into metadata or diagnostics.
- [ ] Inspect every styled renderer's complete text expression. A count of
  renderers is only a change alarm; it does not establish escaping. New Qt
  controls, image sources, URL handlers or rich text require the same review.
  Qt's [text-format documentation](https://doc.qt.io/qt-6/qml-qtquick-text.html#textFormat-prop)
  warns that automatic/rich text can load remote images. Check filenames,
  titles, error messages and search text as well as note bodies.
- [ ] Check that all file destinations derive from trusted roots or explicit
  user choices. Exercise traversal, absolute paths, option-like names, quotes,
  control characters, dangling symlinks, existing files and failed writes.
  Validate the final bytes, not just a filename or MIME claim.
- [ ] Run the [cost trace](#cost-trace) for every changed consumer: bytes,
  expansion, count, repetition, value and who reads first. Test failure
  halfway through an import, malformed JSON/base64 and readers that never
  finish. A byte limit is not a decode-memory limit, and a count limit is not
  a limit on what a value can make the code do.
- [ ] Review retention: boards, previous versions, trash, images, staging,
  exports and clipboard history. Make sure UI/docs do not promise erasure that
  leaves copies. Test error cleanup and explain what can survive a crash.
- [ ] Check new commands, packages, QML imports, install hooks and workflow
  permissions for network access, privilege changes and dependency risk.
  Actions should remain pinned; do not execute untrusted PR code with secrets.
- [ ] Use synthetic canary notes for screenshots, logs and issue reports.
  Reports should contain test results and paths needed to reproduce, not
  real note contents. Exports intentionally contain selected user data.
- [ ] Record unresolved risks and their disposition. Re-run the screen after
  the final changes; do not reuse a previous commit's green result.

## Known limits and intentional disclosures

These are review obligations, not claims covered by a green test:

- The plugin shares the shell's user privileges. It does not defend against
  arbitrary code running as that user, or a concurrent attacker swapping
  symlinks between checks and use. A user-chosen symlinked library root is
  supported. A picture is checked before Qt reads it, but by a separate step:
  a file replaced in between is read as it is then. The next time its board
  is read, the replacement shows in the picture's revision and it is checked
  again.
- Board files are plaintext, and private only by their modes. As the shell
  starts, the helper makes the plugin's six folders 0700 and removes group and
  other access from everything in them that is this user's, existing installs
  included; the files the shell writes itself (its state, staged imports and
  the trash index) take the shell's umask and are kept to their owner by those
  folders. Something in them that is not this user's, which only root can
  put inside a 0700 folder, is left as it is: the board still opens and says
  so (helper exit 4). A file copied out of them, or an export saved where the
  user chooses, is 0600 when this writes it and then the user's to keep.
- Ordinary deletion is not secure erasure. Backups, trash, image assets,
  exported copies and clipboard managers can retain content. A board written
  by 0.4.7 to 0.4.10 keeps the text deleted from its notes in its history, in
  the board file itself, until its next save writes it without one; the backup
  of that previous version holds it until the save after, and a history those
  versions set aside as unreadable stays in the backups folder. Copies made to
  share never carried history. Crashes can leave
  staging files; EXIT traps do not run after SIGKILL or power loss.
- `bin/omarchyform new --note TEXT` deliberately accepts text in argv, so it
  can also enter shell history and process metadata. For sensitive text use
  `new FILE` followed by `apply FILE -` with operations fed from a protected
  file or a pipe. Do not put secrets in the shell command that builds the pipe.
  `inspect` (with or without `--full`) and exports intentionally emit board
  contents. Explicit CLI
  filenames and file-manager/desktop-opener paths can appear in the caller's
  arguments; image helper paths also remain arguments. Internal board saves,
  reads, renames, trash/restore, publication, exports and permission repair
  send names over stdin rather than native arguments.
- Local board and CLI reads are bounded by path and size, with two remaining
  asynchronous boundaries to note. Watcher reloads and stale-save checks now
  read through the helper's single-descriptor bounded `peek` (`O_NONBLOCK |
  O_NOFOLLOW`, 32 MiB cap), failing closed on helper errors while retaining the
  previous expected revision until reconciliation succeeds and blocking saves
  across queued reconciliations; `bundleimages` bounds bytes actually read into
  private staging; editable exports enforce the same 128-picture and 32 MiB
  ceilings as imports before replacing any destination; `omarchyform render`
  reads its input through a single non-blocking descriptor capped at 32 MiB
  before parsing and applies a 120-second deadline across both picture checks
  and rendering; and `BoardImage` clears its internal scene when export ends.
  Other CLI verbs (`inspect`, `validate`, `apply`) read local boards up to
  256 MiB in Node so oversized boards can be diagnosed and repaired, never from
  a device or a pipe other than the operations', and still refuse to write
  past 32 MiB. Initial board opening still checks the
  path and size via `check` before `FileView` reads the private library file.
  Pixel checks cover PNG, GIF, BMP, JPEG and WebP headers, a
  header that does not say the picture's size is refused where it lands as
  in the aggregate check, and a PNG carrying compressed text (zTXt,
  compressed iTXt) is refused. Foreign
  imports also bound distinct embedded image count (`MAX_BUNDLE_IMAGES = 128`),
  only unbundle live referenced images, retain and clean up landed images across
  budget, staging, and publish failures (best-effort via `discardimages`,
  batched up to 128 names per helper call), and enforce the aggregate
  pixel/byte budget. This is not
  a process-wide memory cap: existing local boards, subsequent duplication or
  image pastes and split panes still need separate aggregate resource
  controls. Pixel counts do not include metadata, GPU textures, mipmaps or
  decoder overhead. Do not claim complete denial-of-service coverage.
- Offscreen runs get only Qt's software renderer. What the GPU renderer makes
  of the largest items was measured on one machine, an AMD Radeon with Mesa's
  radeonsi over OpenGL ([Positions and sizes](#positions-and-sizes--2026-10-14));
  other GPUs and drivers have not been.
- The source guards are targeted pattern checks, not a QML parser, taint
  analysis, secret scanner, network monitor or dependency vulnerability audit.
  They do not catch indirect network access or prove every data flow safe.
  `bin/store.js` evaluates the trusted bundled BoardStore source; board data
  must never be substituted for that source.

## Findings from the initial pass

At base commit `8bf4c73`, the screen work found and fixed two further gaps:

1. Several labels relied on Qt automatic text detection. Explicit plain text
   prevents user-controlled titles/filenames from being interpreted as markup.
2. CLI JSON parse errors returned engine error messages, which can include an
   excerpt of private operation input. The response now gives a generic error.

The clipboard argv fix remains covered at both the helper and QML boundaries.

## Marketplace review of 0.4.7

The verification review of `6eb82bb`
([omacom/omarchy-plugin-marketplace#10902](https://github.com/omacom/omarchy-plugin-marketplace/issues/10902))
found that the note editor still accepted Qt's own Ctrl+V and Shift+Insert,
bypassing `cliptext`: Qt's Wayland data-offer reader appends until the sender
stops, so a hostile clipboard owner could exhaust the shell's memory before
the editor's 1 MiB check ran. The same was true of the command list, find and
browser fields. Fixed in 0.4.8 as described in the table above. The review
also named middle-click primary-selection paste in the note editor; that
button was already taken by the pan surface (`tst_pan.qml`,
`test_middleDragOverAnEditorPansInsteadOfPasting`), and the three line fields,
which the pan surface does not cover, now take it themselves.

The follow-up review identified the same unbounded read through `drop.urls`.
External drag offers are now rejected on entry and on drop, without reading
URLs, text or raw MIME payloads. Drag-and-drop image import is disabled; image
paste still uses the bounded helper. Re-enabling external drops requires a
transport that enforces byte/time limits before Qt collects the payload.

`npm run test:drop` injects URI and text offers through Qt's window-system drag
entry points in single and split views. Its instrumented `QMimeData` counts
payload retrieval and requires zero reads and rejected drag/drop responses.
This is not a native Wayland streaming attack test: it proves the production
handlers do not request payload bytes at the Qt application boundary. The
static security screen also rejects payload access or acceptance in DropAreas.

The next follow-up, at `0f12e80`, found the three one-line fields still
`TextInput`s, and Qt 6.12.0's `TextInput` reading the clipboard's whole text
whenever the clipboard changes while it is editable, with nobody pasting:
`QQuickTextInput::q_canPasteChanged` calls `QMimeData::text()` (qtdeclarative
`v6.12.0`; 6.11, the 6.12 branch since and `dev` check `hasText()` only). No
handler here runs before that read. `TextEdit` asks only which formats are on
offer, and the note editor already was one.

The find field, the board browser's field and the command list's query are now
`LineField.qml`, a plain-text `TextEdit` held to one line: Return, Enter and Tab
never reach the text, a paste is handed to the owner's bounded `pasteInto`, and
the middle button stops at a guard. Input methods still compose into them. The
static screen refuses `TextInput` anywhere in the plugin.

`npm run test:clipboard` builds `tests/qt/clipboard_watch.cpp` against the
installed Qt, opens each field in turn — find, the command list, the browser
searching and naming a board, a note being typed in, and two panes at once —
and changes the clipboard three times in each, counting
`QMimeData::retrieveData`. It requires no requests, and checks that a
deliberate read is counted. The Qt it runs on decides what it proves: Qt 6.4
does not read on a change, so the old fields pass there too. On Qt 6.12.0 the
same binary, built against the system Qt and run on PySide6 6.12.0's
libraries, which Qt's binary compatibility allows:

```
g++ -std=c++17 -fPIC tests/qt/clipboard_watch.cpp -o /tmp/clipboard_watch \
  $(pkg-config --cflags --libs Qt6Quick Qt6Gui)
QT=<site-packages>/PySide6/Qt   # pip install pyside6-essentials==6.12.0
LD_LIBRARY_PATH=$QT/lib QT_PLUGIN_PATH=$QT/plugins QML_IMPORT_PATH=$QT/qml \
  CLIPBOARD_WATCH=/tmp/clipboard_watch npm run test:clipboard
```

| Fields at | Qt 6.4.2 | Qt 6.12.0 |
|---|---|---|
| `0f12e80` (`TextInput`) | 0 requests | 36 requests on 3 changes, with nothing open |
| `LineField` | 0 requests | 0 requests, in every state |

`npm run test:ui` passes on both versions the same way, with
`LD_LIBRARY_PATH`, `QT_PLUGIN_PATH` and `QML_IMPORT_PATH` set. Like the drop
test, this proves what the plugin asks Qt for, not behaviour under a real
streaming Wayland owner.

`npm run test:wayland` covers that owner. It builds
`tests/qt/wayland_clipboard.cpp` (needs `pkg-config` and `Qt6WaylandCompositor`)
and runs a private compositor on its own 0700 runtime folder and socket, never
the desktop's, with a provider and a consumer under time and memory limits. The
production fields must make no native receive request while a clipboard owner
replaces its text every 600 ms. Its positive control, one deliberate read, asks
the owner to hold its offer and reads only once that held offer arrives: a read
that met a replacement found the offer withdrawn, got nothing and failed about
one run in 14. The helper's `cliptext` must return 32 bytes and exactly 1 MiB
whole, refuse 1 MiB + 1 byte with exit 5 and no output, wait out a provider
paused for a second, and give up on a stalled one at its 3-second deadline
(exit 4). It is not in CI, which does not install Qt's compositor module; run it before
asking for verification.

The review of `336e0e9` confirmed that and found that a pasted PNG was held
only to its bytes (32 MiB) and its IHDR dimensions, which say nothing about
the text inside it. Qt's PNG reader keeps every text chunk
(`QPngHandlerPrivate::readPngTexts`, before and after the image data) and sets
none of libpng's limits, so libpng's defaults apply: a zTXt or compressed iTXt
chunk is inflated to just under 8 MB, and up to about a thousand are kept.
Measured on Qt 6.12.0 with `QImageReader`, on a PNG two pixels square:

| Compressed text | On disk | Extra memory to load it |
|---|---|---|
| none | 74 B | +1 MB |
| 10 × 4 MB | 39 KB | +203 MB |
| 10 × 7.9 MB | 77 KB | +400 MB |
| 100 × 4 MB | 392 KB | +1.9 GB |

About five bytes per inflated character, linear in the text: the thousand
chunks libpng keeps, at 7.9 MB each, are a file of about 8 MB asking for some
40 GB. Pasted through `0f12e80`'s `clipimage`, the 392 KB file landed and cost
the shell 1.9 GB when loaded.

`BoardFiles.sh` now refuses a PNG with a zTXt chunk or a compressed iTXt chunk
on every way a picture arrives: pasted, dropped or picked, and carried inside a
shared board. Exit 9 says so, and each route reports it as compressed text
rather than as an unreadable picture. Plain tEXt and uncompressed iTXt cost no
more than their bytes, so a screenshot tool's metadata still lands. A file
without either chunk name in its bytes, which is every ordinary picture, costs
one `grep`; one with the name is walked chunk by chunk in a single `od` pass
into `awk`, so the same four bytes inside the image data are not taken for a
chunk. That pass is bounded by the file's size rather than by how many chunks
it holds (about a second for 8 MiB), and a walk that does not reach IEND is a
refusal. `tests/filesystem.js` runs each route against zTXt before and after
the image data, compressed and malformed iTXt, a file cut off before IEND, and
the names inside image data and inside a tEXt value; `tests/exchange.js` checks
the three messages, and the static screen requires every way a picture lands
in `images/` to run both the pixel and the text check first.

That check is on the way in. A picture already in the folder, copied or
synced in by hand, or pasted before the check existed, never went through it,
and Qt read it all the same. Every picture is now checked before it is first
drawn: `imagePath`, the only place a picture's name becomes a URL, answers one
only once `BoardFiles.sh checkimages` has held the file to everything landing
holds it to. Until then the picture counts as loading, so an export waits for
it; a refused one shows why in its place. A board read from disk has its
pictures checked again. One unchanged since it was found fit is known by its
revision, which includes the change time, so a file rewritten in place with
its modification time put back is still read again. That costs one `stat` for
the lot: 65 ms for 300 pictures. A fresh check took about 14 ms a picture where
this was measured, and goes 32 at a time so a board fills in rather than waits. On
Qt 6.12.0, with the real `Node.qml` and the 392 KB picture already in the
folder:

| Picture already in `images/` | `336e0e9` | Checked first |
|---|---|---|
| plain PNG | drawn, +2 MB | drawn, +2 MB |
| 100 × 4 MB zTXt, 392 KB | drawn, +1,154 MB still held, 6.9 s | not loaded, +0 MB, "carries compressed text" |

While that was open, two more ways a board alone could stop or crash the
shell were found and closed here.

A board had no limit on how much it held. Every item is a delegate built on
the shell's thread, with the bar and everything else waiting. Measured on
Qt 6.12.0, offscreen, with the real board and the smallest item a file can
describe:

| Items | Board file | Time to open | Extra memory |
|---|---|---|---|
| 1,000 | 0.04 MB | 2.1 s | +138 MB |
| 5,000 | 0.22 MB | 12.3 s | +675 MB |
| 20,000 | 0.89 MB | 92 s | +2.7 GB |

`docs/performance.md` benchmarks up to 3,000, where pan and zoom are already
over the frame budget. A board now holds at most 5,000 items and 20,000
connectors, and its file at most 32 MiB (the import limit it already had).
One over a count opens read-only and empty with the reason, like a note over
1 MiB, and is never written over; one over the size is refused by the helper
before any of it is read, on opening and when it is written over from outside.
Turning one away costs reading its rows: 9 ms for 5,001 items. Adding,
duplicating, connecting, import and timeline steps stop at the limits, the CLI
refuses to add past them and `validate` names them, and the helper refuses to
commit a board larger than 32 MiB, so nothing here writes a board it would
then refuse to open.

Measuring that turned up the second. Qt's `JSON.parse` allocates a
`ScopedValue` for each element of an array in the array's own scope, so every
element of an array still being read stays on the engine's JavaScript stack,
and scoped allocations do not check the stack's limit (4 MiB of 8-byte values,
plus its margin, about 557,000). On Qt 6.12.0:

| JSON | Size | Result |
|---|---|---|
| one array of 540,000 zeros | 1.08 MB | parsed in 70 ms |
| one array of 560,000 zeros | 1.12 MB | segfault |
| 300,000 inside 300,000 | 1.2 MB | segfault |
| 300,000 beside 300,000 | 1.2 MB | parsed |
| an object of 600,000 members | 7.1 MB | parsed |
| 1,100 arrays deep | 2 KB | parse error, no crash |

A board file of 1.12 MB took the shell down through `Store.readFile`, and a
history would through the worker, which runs in the same process. `split`,
`match`, `stringify`, `sort`, `slice` and `Object.keys` on two million elements
were all fine; the plugin never spreads an array into a call.

Every `JSON.parse` in shell code now goes through `parseJson` (`BoardStore.js`,
with an identical copy in `BoardHistory.js` for the worker), which refuses text
holding more than 100,000 elements at once on the way in. Anything this writes
stays under 40,000 (a full history's 10,000 records, one holding 20,000
connectors). A text with fewer commas and brackets than that is settled by
counting them; anything else is walked, strings stepped over, which took
208 ms for a 34 MiB board and a second for a full history (their parses took
186 ms and 875 ms). The 1.12 MB board that crashed the committed `readFile`
on Qt 6.12.0 now reads as unreadable in about 150 ms, and the real worker,
included the way the shell includes it, answers it as it answers text that
does not parse. A board refused this way opens read-only with the reason.

Everything from the follow-up on drops onward, with the private folders and
the routine in [Before submitting](#before-submitting-to-the-marketplace), was
released in 0.4.9.

## Aggregate image follow-up — 2026-10-13

The [marketplace follow-up](https://github.com/omacom/omarchy-plugin-marketplace/issues/10902#issuecomment-6137223238)
confirmed the compressed-PNG-text fix at
`cb4a80c0a8d8f0fb23f78e148a735c00a695981a`, then identified a separate gap:
many individually accepted compact PNGs could exhaust the shell when an
imported board opened. `Node` keeps an active image source even while culled,
and `cache: false` means repeated references also need separate accounting.

The correction on `codex/aggregate-image-budget`, based on that commit, adds
`BoardFiles.sh imagebudget` between unbundling and publication.
`BoardExchange` supplies the remapped live image names on stdin, once per item,
including offscreen items. The helper sums width × height, allowing at most
40,000,000 pixels and 32 MiB of file data, and refuses unreadable dimensions.
Both totals count repeated references separately. Header walks cover JPEG
and the three WebP headers as well as PNG, GIF and BMP; raster and compressed
metadata are never decoded for this calculation. These added dimension readers
also apply to the existing per-image landing and load checks.

Until the helper succeeds, no board is staged or published and no `created`
signal can open it. Failure retains the requesting pane through its error
signal, then releases the busy state for another import. Foreign history is
discarded by the existing remapping step. The external file is unchanged;
images already unbundled remain unreferenced in the library, as they do after
other partial import failures. This check introduces no new executable,
dependency, network operation or data-bearing command-line argument: its only
argument is the trusted images directory, with file names on stdin.

Three additional foreign-input findings were reproduced and corrected:

- **Repeated metadata retention.** A native Qt 6.12.0 probe with four invisible
  `Image` objects (`cache: false`, asynchronous) retained four copies of a
  65,536-character PNG text field despite accounting for only four pixels.
  The per-item file-data budget now bounds this independently of pixels.
  Compressed PNG colour profiles (`iCCP`) could bypass that byte accounting;
  they are now refused on every landing route and when checking existing
  pictures (exit 11), alongside the existing compressed-text refusal (exit 9).
  This deliberately excludes otherwise valid profiled PNGs: re-export without
  the embedded profile to use one. Plain metadata remains accepted within the
  budgets. The probe was small; it did not attempt to exhaust the shell.
- **Unknown-field serialization amplification.** Actual Qt expanded an
  accepted 20,645-byte foreign tree into 2,091,566 bytes while pretty-printing
  unknown nested fields. `importBoard` now keeps only primitive fields from
  the flat canvas schema, discards foreign history and unknown fields, and
  serializes compactly. `withSharedImages` checks the resulting UTF-8 size
  before staging. Local history loading remains unchanged.
- **Malformed-field import lockout.** An object used as `src`, with null
  coercion methods, threw during remapping and left the exchange busy.
  Foreign canvas fields now have explicit primitive type checks before image
  landing, remapping uses own-property lookups, and import completion paths
  release busy state and report failure on exceptions. A subsequent valid
  import succeeds without restarting the plugin.

### Reconciliation with the local development tree

The candidate starts at published 0.4.10, rather than applying upstream changes
over the dirty 0.4.8 development checkout. That original checkout is preserved.
The candidate retains upstream private folders, PNG compressed-text refusal,
board/JSON caps, image load checks and the 0.4.10 window-mode migration.

| Overlap | Resolution |
|---|---|
| `LineField.qml` | Ported the local bounded typing/IME behavior, separator normalization and surrogate-safe truncation. Production fields retain bounded helper paste and zero automatic clipboard reads. |
| `BoardExchange.qml` | Ported local field-paste board-path and document-generation ownership, plus field-close invalidation; retained upstream private staging and added the import guards above. |
| `tests/qml/tst_windowmode.qml` | Current local and upstream copies are byte-identical; retained upstream. |
| `tests/windowmode.js` | Retained upstream's broader suite, including migration from 0.4.9 and bar-versus-keyboard behavior. |
| Clipboard and field-paste regressions | Ported local tests, retained the upstream test controller's private data directory, and test with production `LineField`. CI now runs the native clipboard/IME probe. |

The version remains 0.4.10 with changes recorded under Unreleased; this is a
review candidate, not a published release or marketplace approval.

### Validation

Evidence from this candidate:

- `tst_imagebudget.qml` exercises the real exchange and helper with valid,
  compact PNG streams: three distinct 20 MP files; three references to one
  20 MP file; 40 MP plus one pixel; exactly 40 MP; and a small import after
  refusals. It additionally rejects repeated plain metadata over 32 MiB and
  malformed image fields, recovers after each, and strips nested extra fields.
  It checks error delivery, absence of publication and recovery.
  The new test fails on `cb4a80c` with `many must fail before publication` and
  passes with the correction. It never instantiates a hostile board's images.
- Filesystem tests independently cover the exact boundary, repeated names,
  mixed formats, truncated dimensions, missing files, traversal and symlinks,
  repeated metadata, and compressed profile refusal on landing and load.
  Exchange tests cover a focus change while awaiting the aggregate result,
  including a helper failure and an unmeasurable image.
- `npm test` and `npm run test:security:full` passed: source/process guards,
  filesystem/installer/CLI suites, nine real QML scenarios, 189 Qt UI checks,
  zero clipboard payload reads, synthetic native IME commits (normalization
  and overflow), and zero drop payload reads in single and split panes.
  Installed Qt was 6.12.0. This verifies delivered input-method events, not a
  manual session with each platform's IME.
- `npm run test:windowmode` passed on live Wayland with isolated boards and
  windows. Bash syntax, manifest shape/entry points and the QML final-property
  override check passed; plain `qmllint` still lacks Quickshell import metadata.
  `git diff --check` was clean. The filesystem suite's
  existing second-account ownership check was skipped because this run was
  not root. Initial sandboxed runs could not exercise private Qt IPC and
  clipboard subprocesses; successful runs used isolated fixtures outside
  those sandbox restrictions.
- The pinned marketplace scanner (`05b8c4243b4c6b3e05e81cf654560e24d22852e9`)
  passed with no findings and only the documented installer capability
  (`review-required`). The marketplace's current revision,
  `8357233582df521b240e3c95ccecb1d07623edcb`, has an identical Git blob and path
  listing for every file under `scripts/`. Current-scanner equivalence was
  established by this read-only comparison; newly downloaded code was not
  executed after automatic approval review rejected an unrestricted latest run.
- The optional mutation run detected 887 of 1,085 mutations (81.8%); 198
  survived. This is coverage information, not a release gate or a claim of
  exhaustive testing.

The 40 MP limit applies to the imported canvas, not the whole shell's memory.
It does not add runtime admission control for subsequent local edits, existing
local boards, split panes or export scenes, nor measure decoder/GPU overhead.
The small native metadata-retention probe is not a whole-shell RSS ceiling or
an exhaustive image-decoder audit. No marketplace submission was performed.

The known limits above remain open hardening areas, not completed fixes.

## Sparse ids and the id ceiling — 2026-10-14

A review of `edcc014` found that the history codec kept rows in an array
indexed by item id and copied it with `slice()`. Boards keep any id up to
2,147,483,646, and `slice()` walks every index up to the largest. Reproduced
on Qt 6.12.0, offscreen: a board with two items, after one edit, spent 25 s in
a single indexing call when its timeline opened, on the shell's thread.

Tracing the same id further found a second flaw, outside the history. On a
board with an item at 2,147,483,646, the next new note got 2,147,483,647, one
past what a board keeps, and the one after it −2,147,483,648, because
`nextId` is a QML `int`. The history's first record then failed its own check,
and opening the board again renumbered both notes and dropped their
connectors: one of three survived.

A correction that kept the history, string keys in place of the arrays
(`5b0de36`, not merged), ended the freeze but was about three times slower on
dense boards and took the index's memory past its 128 MiB budget. The history
and the timeline were removed instead. New ids come from `newIds`, which takes
the smallest free ids once the next would pass `MAX_ID`; the CLI's `add`
shares it.

Review before merge then found a flaw in that removal. To keep from parsing
an old history, its first version read only the board in front of it whenever
the history stood on one line. JSON allows another key after the history on
that same line: a file whose only version, 8, stood there opened editable, and
its first edit saved it over as version 5, in the plugin and in the CLI;
canvas fields there were ignored. What the reader skipped was taken for
history, and nothing proved it. Files are now read whole, as any JSON reader
reads them. Measured on Qt 6.12.0, a full old history costs 184 to 218 ms
once, and a crafted 31 MiB one is refused by `parseJson` in 161 ms, the board
then read-only. `tests/suite.js`, `tests/editing.js`, `tests/cli.js` and
`tst_legacy.qml` put a newer version and canvas fields after the history, on
its line and on their own, with and without a version in front; on the reader
before the fix, the editing, CLI and QML ones fail.

Evidence: `tests/editing.js` and `tests/cli.js` take a board at the largest id
through new notes, copies and connectors and open it again. On `edcc014` they
fail: the pane, in the JavaScript harness, handed out 2,147,483,647 and
2,147,483,648 (in Qt the second wraps, as above), and so did the CLI.
`tst_ids.qml` (`npm run test:qml`) does the same through a real document,
whose `int` must hold one past the largest id, the real writer and a second
document reading the board back. `tests/suite.js` checks `newIds` at and past
the bound. The guard added to `security.js` refuses an array written at an id;
on `edcc014` it names five such writes in `BoardHistory.js`, among them the
lines the review cited. The [cost trace](#cost-trace), the engine table and
[Board values](#board-values) are what this changed in the screen.

## Positions and sizes — 2026-10-14

The first [cost trace](#cost-trace) left one row of [Board values](#board-values)
open: an item's width and height had no upper limit, and its position none at
all. Past about 1e150 an ellipse drew `Infinity` into its texture, and well
before that the scene graph's 32-bit floats stop holding a position to the
unit. Both are now held: positions within `MAX_COORD`, 1,000,000, of the
middle, and sizes from 60 to `MAX_SIZE`, 100,000. A board's file is brought
within them when it loads (`fillItems`), `validate` names the items it brought
in, and every edit that makes a position or a size stops at them: a move cuts
short for the whole selection, so it keeps its shape (`boundedMove`), and a
nudge or resize that cannot happen records no step. Aligning and spreading
work from the selection's bounds, which reach `MAX_SIZE` past the last
position, so each position they make is clamped before it is saved, and the
board opens again as it was saved (`tests/editing.js`). The command line holds its
`add`, `move` and `resize` to the same, and `ops` reports the limits.

Measured on the renderer the shell itself uses, Qt 6.12.0's OpenGL backend on
an AMD Radeon (radeonsi, Mesa 26.2.4), in a test window: an item at the
largest size, square and at both extremes of thin, as an ellipse, a diamond
and a box, plain and in each of the four textures, behind the board's own
world transform at zoom 0.2, 1 and 4. None of those 90 cases had a frame worse
than 15.1 ms, where an ordinary note took 13.6 to 14.0 ms on that 14 ms
display. Every outline and texture path at the largest size is finite.

Evidence: `tests/suite.js` checks the clamps, `boundedMove` and finite paths
and bounds at the limits; `tests/editing.js` takes a board with
`x: 1.7e308, w: 1e300` through loading, saving, nudging, moving a selection,
resizing, duplicating and adding beside it; `tests/cli.js` checks `add`,
`move`, `resize`, `ops` and `validate`. Each of fifteen deliberate breaks of
the limits, in the store, the pane and the command line, fails one of them.


## Plain-text canvas notes — 2026-10-15

All board note text is treated as untrusted, including local and synced boards.
The inline markup parser, formatting shortcuts and formatting commands were
removed. `Node.qml` renders `notePreview(text)` with `Text.PlainText`; the same
component is used by PNG exports. Existing formatting markers remain literal
characters, without rewriting stored content or changing the board schema.

Cost trace: preview preparation slices at most 4,000 UTF-16 code units per note,
with no delimiter searches, regex backtracking or recursive parsing. At 5,000
items the preview strings hold at most 20 million code units. This is not a
whole-shell memory or layout-time guarantee. Existing note/board limits and
long-run wrapping protections still apply; editing retains the full note.
The Qt regression accepts the 20,178,915-byte adversarial board and exercises
all 5,000 previews, while real Node tests verify literal foreign tags, entities,
nested/unclosed spans, truncation, preserved model content and continued use.

Validation: `npm test`, `npm run test:security:full` and the final Qt UI rerun.
The second-account ownership test remains skipped without a second account.
No real-user board was changed and no marketplace submission was made.


## Private board filesystem transport — 2026-10-15

`BoardFileProcess.qml` sends a bounded NUL-delimited request header followed by
optional board contents over stdin to `BoardFiles.py`. Header fields cannot
contain NUL; the helper reads at most 64 KiB of header and 32 fields. No request
values enter argv or environment. The Python helper uses filesystem APIs and
fcntl locks directly, without child processes that could leak names through
stat, cp, mv, chmod or rm arguments. The CLI uses the same transport internally.
The shell compatibility entry point delegates to the same implementation; a
caller explicitly supplying filenames to that old entry point still exposes
its own arguments, just as an explicit CLI/file-manager invocation does.

Existing revision strings and flock locks remain compatible. Commits stage
beside the destination, check the expected revision under lock, preserve a
backup before replacement and clean staging on failure. Renames refuse an
existing destination atomically; cross-filesystem moves copy into a private
staging directory before publication. Publishing remains no-clobber and
owner-only. Symlink confinement and private-directory ownership checks remain.
Helper diagnostics omit filenames. A retained original's path goes to the
library through the private stdout reply.

`tests/private-files.py` holds a real save at its lock and inspects argv,
environment and child PIDs after the private request was consumed. A title
containing Unicode, quotes and shell syntax remains absent from metadata;
the commit succeeds, and backup, conflict, rename collision and publication
checks pass. Static guards require the private wrapper for each board operation.
Actual QML suites exercise this transport, including repeated saves, late
completion, backup failure, conflicts and imports. Python 3 is now required at
runtime; the plugin does not install it automatically.

Validation for this change: `npm test`, `npm run test:security:full` (178 Qt
UI tests), the final `npm run test:qml` and CLI reruns, and
`npm run test:omarchy` all passed. The live test's obsolete inline-formatting
steps were replaced with literal-text assertions. The first live run stalled
at keyboard stage 42; the subsequent run completed. The existing second-UID
ownership fixture was skipped; the metadata probe inspects from the same UID.


## Startup failure handling — 2026-10-16

Quickshell does not emit `exited` when an executable cannot start. The private
process wrapper now tracks each request and whether its process started;
a stopped process that never started completes once with code 127. Deferred
failure handling is scoped to the request generation so an immediate retry
cannot be completed by a previous request. Normal exits, crashes and saves
retain their existing completion path. Persistence reports the missing Python
3 dependency, releases busy state and permits retry.

Private-storage setup must succeed before migration, state loading or trash
index loading. A folder that cannot be made private (helper exit 3), or a
helper that cannot start (127), keeps the board surface unavailable and
presents an ownership/permissions or Python message with Retry. State
callbacks and writes also refuse early work. Repair and retry run the same
privacy check again. Private folders that hold something of another user's
(exit 4) open normally, with a notice: blocking every board over a file only
root could have placed would lock the owner out without protecting anything
(`tests/private-files.py`, `tests/controller.js`).

The real QML processfailure fixture removes Python from PATH, fails twice
(including a retry inside the failure callback), restores the interpreter and
successfully saves. The live startupfailure fixture makes the boards path a
file, verifies no documents/state/trash are loaded and original state/legacy
bytes remain intact, repairs the fixture and verifies successful migration and
opening the saved board. Both cases use temporary data, not user boards.

## Standalone lines — cost trace

Line kinds are four fixed strings. Endpoint fields `ax`, `ay`, `bx`, `by`
are primitive numbers on import and normalized to [0, 1] on load; invalid
local-file values use fixed defaults. Model roles `lax`, `lay`, `lbx`, `lby`
carry these fractions through snapshots, copies and exports. Existing byte,
item-count, coordinate and size limits still apply. Pointer edits bound the
rectangle and endpoints before writing and use the existing document-owned
pointer transaction, so reloads invalidate an in-flight edit.

Glue (`from`/`to` on a line) is one level of object holding three primitive
numbers; import rejects any other shape and copies only those three fields.
On load an id must name an item on the same board that is not a line, not
pinned and not the line itself, or the glue is dropped; fractions clamp to
[0, 1]. Following glue is one pass over the items with one id index, run
after a move, resize, align or spread, so a pointer move costs O(items) as
moving already did; it never chains, because a line can only be glued to
something that is not a line. Finding where a dropped end glues is one pass
over the items from the top; an end dropped inside an item is put where the
line from its other end meets the outline, found by forty halvings, a constant.
A line takes the pointer near its stroke only. Qt's cursor lookup can ask every
line on screen as the pointer moves, not only those under it, so a pointer move
over a board of N visible lines costs N mask calls: four comparisons for each
line whose box the pointer is not in, and one distance to a segment for those it
is. Not yet measured at the 5,000-item fixture with the pointer moving.

Each line makes one vector path with one shaft and at most two heads; geometry
construction is constant work. An arrow is one closed outline of at most ten
points and one tail arc, its head sized from the theme's border width, never
from the board. A selected or marked line adds two endpoint handles, made only
while it is selected. Dashed strokes cost at most the bounded line
length, with a fixed dash pattern, and at most MAX_ITEMS delegates are made.
The `max-line-objects` hostile fixture exercises all styles at MAX_ITEMS;
`line-endpoint-bounds` exercises maximum dimensions and endpoint values at and
past their normalized bounds. No new process, filesystem destination, network
access, image source or text renderer is introduced. Saved lines use format 8;
older versions refuse to edit them instead of dropping their geometry.

## A picture from the command line: cost trace — 2026-11-13

`omarchyform render` draws a board with the export scene (`BoardImage`,
`Node`) under Quickshell's offscreen platform, in a process the command line
starts and waits for. It is a new consumer of every board field the export
already reads, in a new place, so each axis is traced for it.

- **Bytes.** The board is read through a single non-blocking descriptor capped
  at `MAX_BOARD_BYTES` (`readTextBounded`) before parsing, refusing non-regular
  files and oversized inputs before allocation; what the scene is handed is the
  normalized board written by `writeFile` (which can enlarge compact JSON via
  pretty-printing and default fields, bounded by `MAX_ITEMS`, `MAX_LINKS`,
  `MAX_NOTE_LENGTH` and `MAX_LINK_LABEL_BYTES`). The job beside it holds the
  palette, the cropped places (at most `MAX_ITEMS` integers) and one verdict
  per picture name.
- **Expansion and count.** `boardLimit` refuses a board past 5,000 items,
  20,000 connectors or a 1 MiB note before a stage exists, and the scene asks
  it again of what it reads. Notes are drawn through `notePreview` as on the
  board: at most 4,000 characters each. The picture is at most 4096 pixels on
  a side (`BoardImage.save`).
- **Repetition.** Pictures decode once per item that draws them, as in the
  shell. Each name is cleared by `checkimages` (size, type, pixels, compressed
  text) before the scene starts; one not cleared, missing or reached through
  a link is never opened and is named in the answer.
- **Value.** `--only` ids are matched against the board's own ids and become
  places in its list; nothing from the command line sizes an array or bounds
  a loop.
- **Who reads first.** Qt's image reader, held behind the same gate as in the
  shell (`imagePath` in `BoardRender.qml`), and Quickshell's `FileView` on two
  files this program wrote a moment before into a 0700 folder.
- **Where it runs.** Never on the shell's thread: a board that is slow to
  draw holds only the command, which gives up after 120 seconds and says so.
  The scene has its own runtime folder inside the stage, so it registers
  nothing beside the running shell.

Measured on 2026-11-13 (Qt 6.12, offscreen, software), every board in
`tests/hostile-fixtures.js` through `render`: an ordinary board of 50 items
in 0.4 s, 5,000 items in 5 to 8 s, and the slowest, 5,000 notes with long
previews at 32 MB, in 24 s. `npm run test:hostile` now draws or refuses each
of them and fails on a stage left behind (`tests/render.js --hostile`).

## Earlier versions: cost trace — 2026-11-13

The helper sets aside the file a save replaces, and the board can put one
back. Nothing is added to a board's file or its format, and no board field is
read in a new way: a version is a board file, read only by the reader that
reads every board.

- **Bytes.** A version is copied with the same bounded copy a snapshot uses,
  and one larger than a board may be is neither kept nor put back. A board's
  versions hold at most 64 MiB together.
- **Count.** At most 40 a board, and at most one every ten minutes however
  often the board is saved. The listing is one `listdir` of the board's own
  folder; the board reads at most 64 lines of it.
- **Repetition.** Keeping a version costs one copy of the board, in the
  helper's process, at most every ten minutes: nothing on the shell's thread.
  Going back costs one more copy and then what reading a changed board costs,
  once, and only when asked.
- **Value.** A version's name is its time. Only a name matching
  `YYYYMMDD-HHMMSS.json` that reads back as a real time is listed or sent to
  the helper, which checks the form again; no name is used as a path part
  without it. A clock put back cannot file a newer version behind an older
  one.
- **Who reads first.** The helper, in Python, copying bytes. Qt reads a
  version only after it has become the board's file, through `snapshot` and
  `readFile`, with `boardLimit` asked before anything is built.
- **What cannot be lost.** Going back refuses while a write has failed or two
  versions are waiting for a choice, writes what is on screen first, and
  replaces the file only if it is still the revision the session holds. Edits
  made while the helper works are a conflict. The board as it was is kept as a
  version before it is replaced, and the version gone back to is read before
  that can push it out.

The fixtures are in `tests/versions-files.py`: a version at each bound and one
past it (41 versions, 72 MiB of them), a link named like a version, a name
that climbs out of the folder, a versions folder that is a file, a link, or
outside where versions go, and a stale folder under a new board's name.

## The Omarchy UI kit in `kit/` — 2026-11-18

The panels and the header are drawn with the Omarchy UI kit
([omacom/omarchy-ui](https://github.com/omacom/omarchy-ui), MIT), copied into
`kit/` at the revision in `kit/KIT_REV` by `tools/vendor-kit.js`: 29 Qt Quick
components and the kit's theme resolver, about 4,400 lines, all of it runtime
code a reviewer reads. What it is held to:

- **It reads nothing and runs nothing.** The kit's C++ `ThemeSource`, which
  reads the theme files and asks Hyprland, is not copied; a plugin cannot load
  C++. `kit/Theme/ThemeSource.qml` is a plain object of strings and numbers
  that `Theme.qml` fills from files the shell already reads (the current
  theme's `colors.toml` and `shell.toml`, `~/.config/omarchy/shell.toml`, the
  language file), through the same `FileView`s the board uses. The kit parses
  that text with its own resolver: string splitting and number parsing, no
  `eval`, no dynamic QML, no network, no process. `tests/security.js` refuses
  a kit file that imports anything but Qt Quick and itself, runs a process,
  reaches the network, or draws anything but plain text.
- **It types nothing.** The kit's `TextField`, `FilterInput` and `SearchList`
  are `TextInput`s, which in Qt 6.12 read the whole clipboard each time it
  changes. None of them is copied: `tools/vendor-kit.js` refuses a component
  that types, every field is still a `LineField` with bounded paste, and the
  `TextInput` ban in `tests/security.js` covers `kit/` too.
- **Its cost is the panel's, not the board's.** Kit rows draw the command list,
  the browser and the two-versions question, in `ListView`s as before, so a
  large library is still drawn a screenful at a time. Help is at most the
  shortcut table, a fixed size. Nothing in the kit is driven by a board's
  contents.
- **It stays the kit.** A fix belongs upstream, not in `kit/`, where the next
  copy would undo it; `node tools/vendor-kit.js <checkout> --check` shows what
  a newer kit changes before it is taken.

## 0.6.0 release screen — 2026-11-22

Reviewed every runtime change since the last verified marketplace snapshot
(`e87a7a27`, 0.5.0): standalone lines and glue (`Node.qml`, `BoardStore.js`,
`BoardPane.qml`), Omarchy language catalogs (`BoardLanguage.qml`, `i18n/`),
earlier versions (`BoardFiles.py`, `BoardSession.qml`, `BoardLibrary.qml`),
headless PNG rendering (`BoardRender.qml`, `bin/omarchyform render`), agent
skill linking (`bin/omarchyform skill`), the vendored Omarchy UI kit (`kit/`
at `2f35eae`), clickable header hints (`HintButton.qml`), save-mark tooltip,
horizontal-wheel guard, and `manifest.json` version display in `Help.qml`.

Every `FileView` and `Process` in runtime QML was audited: board filesystem
operations continue to run over stdin through `BoardFileProcess.qml` to the
child-free Python helper; `manifest.json` and `i18n/` catalogs are parsed via
`Store.parseJson`; the vendored kit contains no `TextInput`, `TextEdit`,
`Process`, network imports or styled text; no new runtime dependencies,
listening sockets or network calls were added.

Validation on `omarchy-dev 4.0.0.r8160.gaf101a6-1`, Qt 6.12.0, Quickshell
0.3.2, Hyprland 0.57.2:

- `OMARCHYFORM_STRICT=1 ./tests/run` (with `shellcheck 0.11.0`): passed
  (172 unit tests, all controller/split/windowmode/exchange/editing/keyboard/
  contract/filesystem/desktop/cli/i18n/render/export/security suites,
  `lint:qml` ratchet 33/33, 252 Qt UI tests, 13 QML suites).
- `npm run test:clipboard`: passed (0 unasked clipboard reads on Qt 6.12.0).
- `npm run test:drop`: passed (0 payload reads in single and split views).
- `TMPDIR=/tmp npm run test:wayland`: passed (all 6 streaming cases).
- `npm run test:omarchy`, `npm run test:windowmode`, `npm run test:paste`:
  passed on live Wayland (first `test:omarchy` run hit the known Hyprland
  synthesized-key flake at stage 42; the next run completed).
- `npm run test:hostile`: passed (all 36 hostile boards within budget, and all
  36 drawn or refused cleanly by `omarchyform render` with no leftover stage).
- `omarchy plugin validate .`: passed.
- `npm run review:marketplace` (pinned `05b8c42`) and `-- --latest`
  (`e4a3588`): passed with 0 findings and only the documented `installer`
  capability (`desktop/install.sh`).
- Second-UID filesystem ownership check remains skipped without a second
  account; manual IME composition remains unverified beyond synthetic events.

## 0.7.0 release screen — 2026-12-13

Reviewed every runtime change since `6d95f49` (0.6.0) and the last verified
marketplace snapshot (`e87a7a27`, 0.5.0):

- **Marketplace #15607 backup & non-regular file finding (`e719b49`):**
  `BoardFiles.py` `replace_board`, `snapshot`, `restore` and `export` open
  files once via `open_plain` (`O_NOFOLLOW | O_NONBLOCK`, `S_ISREG`) and bound
  backup/version copies to `MAX_BOARD_BYTES`; `check` rejects non-regular files
  via `lstat`.
- **Editable, labeled connectors (format 9):** `BoardStore.js`, `Board.qml`,
  `BoardPane.qml`, `BoardImage.qml`, `Commands.qml`, `bin/omarchyform`. Labels
  are capped at 64 UTF-16 units per connector and 1,280,000 UTF-8 bytes per
  board (`linkLabelLimit`), rendered as plain `fillText` chips, edited through
  `LineField` (never `TextInput`), and bounded across undo/redo history
  (`keepSteps`). Cost trace recorded in
  [Connector labels — 2026-12-13](#connector-labels--2026-12-13).
- **Security and adversarial hardening sweep:**
  - `BoardFiles.py` + `BoardSession.qml` + `BoardPersistence.qml`: replaced
    blocking reload `FileView` + separate size stat with single-descriptor
    bounded `peek` returning `<revision>\n<bytes>`, retaining prior expected
    revision until reconciliation verifies the peeked descriptor, blocking
    saves across queued reconciliations, separating explicit `version_mode ==
    "fresh"` creation from missing-file recreation, ignoring `persistence.contents`
    outside in-flight writes, settling active pointer gestures before
    switch/leave/restore, draining `pendingBoard` on no-op reconciliation,
    clearing `pendingRestore` on conflict/failure/reload, tracking
    `emptyAllowed` for deliberate empty-board retries, handling `OverflowError`
    and invalid timestamps in `keep_version`, capping `versions` output at 200,
    checking resolved private subdirectories on `export`, clearing stale
    versions on `publish`, and treating post-publish/post-export staging unlink
    as best-effort.
  - `BoardProcess.qml`: wraps native `Process` calls in `BoardExchange.qml`,
    `Omarchyform.qml` and `BoardLibrary.qml` so silent launch failures emit
    `exited(127, 0)`.
  - `BoardExchange.qml` + `BoardStore.js` + `BoardFiles.sh` + `BoardImage.qml`:
    single-parse imports, `MAX_BUNDLE_IMAGES = 128`, live-only unbundling,
    batched `discardimages` cleanup (arg cap 130) retained through confirmed
    publication, full import/export parity (`MAX_BUNDLE_IMAGES`, per-item
    `exportBudget`, `MAX_BOARD_BYTES`), `bundleimages` read-byte bounding,
    `clipcopyimage` target validation, prototype-safe image-name maps, and
    `BoardImage.releaseScene()` on export end/failure/timeout.
  - `Omarchyform.qml` + `BoardDocument.qml` + `BoardPane.qml`: conflict-copy
    intervening-edit guard, `switchDocToExisting` deduplication on delayed
    split switches, `paneVisible` + `exchangeDocSerial` guards when closing an
    importing pane, unconditional `editIndex = -1` on reload, explicit pane
    ownership on canvas paste, single-parse 64 KiB `parsePayload`, and
    `exchangeIdle` summon gating.
  - `bin/omarchyform`, `desktop/install.sh`, `tests/security.js`: single-pass
    `parseFlags` (rejecting flag/value confusion and empty `--out`/`--colors`),
    bounded `readTextBounded` + end-to-end 120-second `renderDeadline`,
    canonical 1–9 digit entry version validation (`^[1-9][0-9]{0,8}$`), and
    `kit/` static guards (`bareParse`, `dropPolicy`).

No new runtime dependencies, listening sockets, network calls or `TextInput`
controls were introduced.

Validation on `omarchy-dev 4.6.0.r9018.g8329a59-1`, Qt 6.12.1 (plus Qt 6.12.0
clipboard probe), Quickshell 0.3.2 (`0.3.2.r7.g2b4501a-18`), Hyprland 0.57.2:

- `OMARCHYFORM_STRICT=1 ./tests/run` (with `shellcheck 0.11.0`): passed (176
  store tests, all controller/split/windowmode/exchange/editing/keyboard/
  contract/filesystem/desktop/cli/i18n/render/export/security suites, `lint:qml`
  217 warnings vs 245 baseline with 9 kinds down, 278 Qt UI tests, 13 QML
  suites).
- `prlimit`-bounded `tests/private-files.py` and `tests/versions-files.py`:
  passed; second-UID `unshare -r --map-users=auto --map-groups=auto node
  tests/filesystem.js`: passed with 0 skips.
- Real Qt `QImageReader` media probe: 23/23 fixtures agreed with
  `BoardFiles.sh checkimages`.
- `npm run test:clipboard` (Qt 6.12.1 + Qt 6.12.0), `npm run test:drop`,
  `npm run test:wayland` (6/6), `npm run test:paste`, `npm run test:omarchy`,
  `npm run test:windowmode`, `npm run test:hold`, and
  `node tests/omarchy.js --live --link-history`: passed.
- `OMARCHYFORM_STRICT=1 npm run test:hostile`: passed (44/44 session/canvas
  hostile boards within budget + 44/44 CLI render checks).
- `omarchy plugin validate .`: passed.
- `npm run review:marketplace` (pinned `05b8c424`) and `-- --latest`
  (`98b00179`): passed with 0 findings and only the documented `installer`
  capability (`desktop/install.sh`).
- Manual live desktop observations still open beyond synthetic/isolated suites:
  interactive `xdg-desktop-portal` `FileDialog` cancel/URL flow, real IME
  composition, Orca/AT-SPI readout, and independent usability sessions.

### 0.7.2 follow-up — 2026-12-15

Addressed the marketplace follow-up on `0.7.1` (`be05dc3`) and an independent
adversarial audit of `BoardFiles.py` / QML / CLI rollback semantics:

- Removed both non-atomic `os.replace` fallbacks in `replace_board`: existing
  boards require atomic `renameat2(RENAME_EXCHANGE)` and new boards require
  atomic `renameat2(RENAME_NOREPLACE)` or `os.link`; filesystems without them
  fail closed rather than risking check-then-replace overwrites.
- Detached `staged` from temporary-file cleanup (`set_keep(True)`) *before*
  `exchange_files`, re-attaching only when `exchange_files` itself raised
  `OSError` (no swap occurred), when the swap succeeded cleanly, when rollback
  verified `staged` holds our own `staged_info`, or after `preserve_evicted`
  durably saved the evicted competing version to `backups/*.conflict-*` (via
  O(1) `move_new` or verified bounded copy on `EXDEV`). Unwritable backups or
  `KeyboardInterrupt` after swap leave `staged` detached on disk rather than
  discarding it.
- Separated `FileNotFoundError` from `OSError` (such as `EIO`) in
  `rollback_exchange` and added dedicated exit code `9` (handled by
  `BoardPersistence.qml`, `BoardSession.qml`, and `bin/omarchyform`) so failed
  or superseded rollbacks never claim the disk board is untouched and never
  emit exit `7` with an empty revision.
- Hardened descriptor cleanup in `open_plain`/`read_bounded`/`locked`,
  `temporary_file` cleanup error handling, and post-`os.link` source cleanup in
  `move_new`.
- This revision still allowed a writer holding an open descriptor to lose
  edits after `same_identity`. The 2026-12-16 change below covers this case.

### Cross-filesystem moves — 2026-12-15

[The review of 0.7.2](https://github.com/omacom/omarchy-plugin-marketplace/issues/18192#issuecomment-7744306038)
found that a failed move could delete its only copy during rollback.
`move_parked` now parks the original in a private sibling directory made
with `mkdtemp`. Only the destination stage has automatic recursive cleanup.
Rollback uses no-clobber publication. On failure, exit 9 returns the recovery
path to the browser and leaves the trash index and earlier versions alone.
An interruption immediately after parking also leaves the original on disk.
The hard-link fallback parks the source first so cleanup cannot unlink a
replacement at the old name.

For cross-filesystem copies, this revision checked the source tree before
copying, before publication and before cleanup. `move_stamp` hashes names and file metadata,
without reading board contents or following links. Each pass visits each entry
once and sorts names per directory. Memory holds the current traversal's
directory listings and a fixed-size digest. A change before publication aborts
the move. The final check still left a window for later writes, addressed below.

`tests/private-files.py` covers collisions at both names, partial copies,
rollback I/O errors, interruption, hard-link fallback and edits to an open
file while a sibling is copied or the destination is published.
`tests/qml/tst_library.qml` verifies that the paths shown for rename, trash
and restore contain the original bytes and that the index follows publication.

### Writers that outlive a move or replacement — 2026-12-16

[The follow-up review](https://github.com/omacom/omarchy-plugin-marketplace/issues/18192#issuecomment-7760696316)
identified a gap between the last check and source deletion. An editor can
write through an existing descriptor even after the helper returns. A
correct copy and matching timestamps say nothing about those later writes.

- A cross-filesystem move now retains the original directory entry
  unconditionally. Only the destination stage is disposable. Each copy
  needs space for the whole tree and leaves the original until the owner
  removes it. Same-filesystem renames and hard links share the original
  inode. Only those operations can drop the old name without losing late
  writes. This also covers a hard link falling back to a copy on `EXDEV`.
- Recovery folders usually live at the source root, outside a folder that
  might itself be trashed later. A separately mounted subtree may need a
  local recovery folder. Purge checks the whole target for parked originals
  and detached files before deleting anything. The browser follows a linked
  library root with `find -H`, skips staging and recovery trees, and keeps
  recent recovery paths visible independently of other errors. A failed
  rollback on an open board pauses autosave for a conflict decision.
- For existing boards, save and restore take a
  [Linux read lease](https://man7.org/linux/man-pages/man2/F_SETLEASE.2const.html)
  on the original across the final path check and atomic exchange. An open
  writer blocks replacement (exit 6). An unavailable lease also stops the
  operation (exit 10). The helper ignores SIGIO during the lease, checks for
  a break with `F_GETLEASE` and rolls back on a break. A briefly published
  file returned by rollback also needs a lease before disposal.
- A competing file that cannot be put back stays on its original filesystem.
  Even if a bounded snapshot reaches backups on another filesystem, the
  detached original survives. The private response on exit 9 gives its
  path. A stale response (exit 7) can include that path on a second line
  after the current revision when a third writer won the race.
- A required earlier version that cannot be staged stops explicit
  replacement and restore. Failure to publish it triggers rollback (exit 11
  on a clean rollback). Ordinary autosave history remains best effort.
  The CLI requires explicit force to overwrite an input above the backup
  limit. A future timestamp uses the version's write time for spacing.
  A shared lock on the versions directory lets separate saves proceed
  together. Moves, purge and publication take it exclusively through history
  cleanup so that a new occupant's first version cannot be swept away.
  A large cross-filesystem copy can delay saves on other boards.
- The trash index is read with `peek` and written with the revision-checked
  helper, a separate lock and a backup. Each retry merges one pending change
  into the latest valid listing. An index that lists itself or a private
  recovery file is refused. A changed entry under the same name needs
  attention. Closing warns while an index write is pending or failed.

**Cost trace.** Cross-filesystem moves still make two metadata passes, each
sorting the names in each directory, and one data copy. The former third
pass and recursive deletion are gone. Purge adds a traversal of the names
without following links, linear in the number of entries. The browser keeps
up to eight distinct recovery messages. The lease and history locks use a constant number of
descriptors. The trash index now shares the 32 MiB read and write bounds
and guarded JSON parser. Validation, matching and serialization take time
and space proportional to the index. Index contents go over stdin and the
private reply pipe. No new data goes in process arguments.

**Evidence.** `tests/private-files.py` holds descriptors open past return
and exercises rollback, lease breaks, refused leases, competing writes,
nested recovery folders and history cleanup. `tests/versions-files.py`
covers failed retention and clock changes. The Quickshell library test
injects an index edit during a move and another after the read, checks
the stale write leaves the latter untouched and verifies both edits after
retry. The same test reads a 32 MiB index and refuses one byte more.
The versions test checks the board stays busy during restore.

**Limits.** The protocol coordinates participating helpers and protects
established writers. It cannot cover every kernel scheduling of an
external open already resolving a name, or manual changes to a private
recovery path.

### Power loss and writeback errors — 2026-12-16

An atomic [exchange](https://man7.org/linux/man-pages/man2/rename.2.html)
protects a name from competing changes. Linux requires separate
[fsync calls](https://man7.org/linux/man-pages/man2/fsync.2.html) to persist
file contents and the directory entries that make them reachable.

The CLI and Quickshell append one NUL byte to a commit on stdin. The
helper reads at most 32 MiB plus the terminator and one overflow byte,
then checks for a single final NUL before locking the library. This adds
one bounded in-memory payload and a linear scan. A dead producer cannot
commit a prefix, even if the prefix would be valid JSON. The marker is
never written to the board. The private transport tests interrupt the
input with both locks held and check the board, history and backup.

1. The helper syncs each new directory name in its parent. A commit or
   restore flushes the new data on the writing descriptor, while that
   descriptor can still report delayed errors. For an existing board within
   the backup limit it also syncs the backup data and its private name before
   exchange. A crash during rotation can therefore leave a complete hidden
   backup beside the older public backup.
2. After exchange the helper syncs the board directory with both names
   present. A required earlier version is synced before publication and its
   directory afterwards. Failure here or before backup rotation triggers
   the same guarded rollback as a competing writer. Rollback also syncs
   its directory before allowing cleanup. Optional autosave history remains
   best effort and prunes older files only after successful publication.
3. The public backup name must reach storage before the helper releases
   the evicted inode for cleanup and returns the new revision. A late
   failure after rotation, failed rollback sync or new-file publication
   can leave a visible change. Both an uncertain rollback (exit 9) and
   a late sync error (exit 12) return a path privately and the
   app reports the uncertainty. It keeps pictures referenced by a published
   import, pauses automatic writes to the affected board and retains the
   original for recovery where applicable. A crash before cleanup can
   leave extra private files.
4. Index writes use the same protocol. A move and its matching index update
   are separate. New trash names carry a reversible path, so the browser
   can reconstruct an interrupted addition and hide an already restored
   entry without rewriting the index. Legacy names remain index-based
   and are checked for presence. A visible rename or creation finishes
   history bookkeeping even if the directory sync failed. When a crash
   interrupted a trash move before the history moved, restore leaves the
   history at the original name intact.
   Scanning visits one directory without following links and returns at
   most 10,000 stamped files or folders. The browser discards a partial
   listing and warns if that bound is exceeded. Matching takes linear
   time and space in the listing and the existing index.
5. The helper syncs the source park before a cross-filesystem copy, writes
   each copied file through a synced descriptor and syncs copied directories
   from the leaves up. It syncs the destination before allowing hard-link
   cleanup. Ordinary renames sync both affected directories. The helper
   also syncs imported boards and editable or PNG exports. Image creation
   waits for both file and directory sync before returning the picture name.

`tests/durability.py` injects I/O errors at the staged file, directory,
rotation and rollback steps. It also stops a separate helper process at
three publication points with no cleanup and checks recovery on the next
save. It also checks failed directory sync after rename, copy, import,
export, creation and purge. Quickshell tests exercise a failed rollback,
a visible but unconfirmed write, restoring
an unindexed folder with escaped names and rejecting a symlink.

These tests exercise program ordering, abrupt exit and reported storage
errors. They do not simulate power removal from a physical drive. Durability
assumes a persistent filesystem and hardware that honor successful sync
requests. Pending edits, later writes by other programs, volatile filesystems
and simultaneous loss of the device holding all copies remain outside this
guarantee. Different filesystems cannot commit one atomic transaction.

## Whole-tree review — 2026-12-22

Prompted by the marketplace review of `c5529f9`
([omacom/omarchy-plugin-marketplace#18192](https://github.com/omacom/omarchy-plugin-marketplace/issues/18192#issuecomment-7780549752)),
which found that purging the trash went into a filesystem mounted inside the
entry. That is one member of a class: anything recursive that follows the
tree's names rather than its volume. The class, and then the rest of the
plugin, was traced again.

**Mounts.** `shutil.rmtree` had five callers: purge, a purged board's
versions, the history cleared for a new, imported or moved board. A copy to
another disk and the startup permission repair went through mounts as well.
Now `remove_tree` is the only recursive delete and only purge calls it.
`refuse_volumes` reads `/proc/self/mountinfo`, since a folder bound from the
same filesystem has the same `st_dev`, and compares `st_dev` for btrfs
subvolumes, before anything is deleted (exit 13). The delete then goes by
descriptor and checks each folder's `mnt_id`, which covers one mounted after
the look. The other callers no longer delete: history under a reused name is
renamed to `versions/replaced/`. Purge removes versions before the board, so a
failure leaves the entry to purge again. `tests/mounts.py` does this over
real tmpfs and bind mounts in a namespace of its own, and over a mount table
that says so where namespaces are off.

**What a file can ask for.** Whole-number ids and names, many names, and
stacked drawing (above). A picture's pixels said nothing about its decoding:
a progressive JPEG of thousands of scans, a PNG or GIF whose data stands for
far more than its size, each kept Qt's one image thread for minutes. The
`picture` operation counts those from the file's structure (exit 14).

| Fixture | Before | After |
|---|---|---|
| 24 ids or names a quarter apart, 0.8 to 4 KB | shell ends, 16 GB asked for | opens in 1 ms, or refused |
| 110 KB of small objects at key 4095 | 14.5 s | refused, 1 ms |
| 250 KB of different names | 2.5 s | refused, 12 ms |
| 50 dashed lines at the largest width | 380 MB, 239 ms frame | 141 MB, 51 ms |
| 1,000 dotted boxes, 122 KB | 8.7 s, 898 MB | 2.0 s, 281 MB |
| 1,000 full notes on one spot | 6.6 s, 1.3 GB | 2.4 s, 486 MB |
| the largest legal board (5,000 items, 20,000 connectors), read | 52 ms | 107 ms |

The drawing rows are the scene graph's own work on Qt's null RHI backend
(`QT_QUICK_BACKEND=rhi QSG_RHI_BACKEND=null`), which builds every vertex and
draws none: offscreen, `software` hides what dashes cost.

**Work that could be lost.** Edits on screen when the shell unloaded the
plugin; what was on screen when the version on disk was taken; typing that a
reload turned into commands; a board called saved while its file was gone; a
file too large to copy when it was replaced; a good backup pushed out by an
empty file or by a write that changed nothing. Each is now kept, or refused
and said. `tests/keeping.py`, `tests/unload.js`, `tests/controller.js`.

**The fixes, reviewed.** Two reviewers who had not written them went over the
changes and found eighteen faults, all reproduced and fixed with a test. The
worst: thinning versions could drop the only copy of work done minutes after
another version, so only versions less than a minute apart are thinned now; the
picture checks were themselves slow on a run of `FF` bytes or GIF clear codes;
a `state.json` that is a link was replaced by the defaults, and is now read
through the link (`state`, bounded, a plain file only) and never written over
when it cannot be read; and restoring over a damaged board ended in a conflict
with nothing on one side of it.

**Still open.** These need the person's own action on a very large board, or
only cost time, and were left:

- Bringing 2,000 scattered items forward or deleting them holds the shell for
  15 to 20 s, and undoing a change to 5,000 items about 9 s: every row moved
  renumbers the ones after it.
- One paragraph of a megabyte opens in the editor in seconds.
- Selecting text offers it to the primary selection through Qt, which waits
  for a reader that asks and does not read. Copying goes through the helper.
- A file name with a right-to-left override can look like another in a prompt.
- Not tried: a real GPU, network and FUSE filesystems, power actually lost,
  input methods, and Qt versions other than 6.12.1.
