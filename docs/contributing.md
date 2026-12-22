# Contributing

[Back to the README](../README.md) · [Development](development.md)

Omarchyform is a Quickshell/QML app with shared JavaScript codecs and a Node
CLI. This page holds the rules a code change has to keep. Running the plugin
from a clone, the source layout and the test commands are in
[Development](development.md); [for-agents.md](for-agents.md) describes using
the CLI to create boards and is not a contribution guide.

## Ownership and persistence invariants

- A `BoardDocument` owns saved content; a `BoardPane` owns focus, selection
  and camera. Two panes can share one document. Test both shared and
  independent documents when changing split behavior.
- Bump the document's `loadSerial` **before changing its path**, not only when
  the next file loads, so a pointer gesture begun on the old board cannot
  write. Never combine content from the old board with the new board's path or
  revision. Pending saves must finish before the switch actually begins.
- A writer can outlive a move or replacement. Never delete the original of
  a cross-filesystem copy on the strength of a final metadata check. Keep
  tests that write through an open descriptor after the helper returns.
- For a replacement, sync the staged data before publication and the
  affected directories before retiring the old file or reporting success.
  After a failed sync, distinguish an unchanged destination from a visible
  change. Exercise both cases in `tests/durability.py`.
- Every writer sending a `commit` ends the JSON with one raw NUL byte on
  stdin. Check the complete frame before locking the library. A writer
  that exits early also closes the pipe.
- Settings arrive from the bar and from `state.json`, which a hand or a
  half-finished write can leave saying anything. Both go through
  `takeSettings`, which holds each number to `Store.SETTING_RANGES`, the
  ranges the manifest gives the bar.
- Startup runs in order: the folders are made (`private`), an old single
  board is moved in, and only then is the state read, because reading it has
  the named board's path checked. `npm run test:omarchy` starts once on an
  empty home to keep it so. Failed private-directory setup must leave state,
  trash and board loading disabled; retry only after reporting the error.
  A helper that fails to start must complete its request once and release
  ownership, including when a failure callback immediately retries.
- A board's items go into the model a slice at a time (`loadBoard`,
  `fillMore`), with frames between slices. Until the last is in,
  `boardLoaded` is false and `opening` true: the model holds part of the
  board, so nothing may save, edit, export or compare it. A change to its
  file meanwhile is kept (`changedWhileOpening`) and asked about once the
  board is in, never dropped. `openBoard` and a new `loadBoard` drop a fill
  under way; never let a slice land on a board other than the one it was
  read from. A new way of filling the models goes
  through `Store.itemModelRows` and `appendRows` the same way.
- Resolve a delayed open by the requested path when it completes: a captured
  document may have switched paths meanwhile. A delayed split close must leave
  `activePane` pointing to the surviving, non-null document even if focus moved.
- Keep an exchange operation's pane owner through every asynchronous stage and
  through its completion/error signal. QML change handlers run immediately;
  clearing `busy` can change bindings before the next statement executes.
- Read a board file whole, as any JSON reader would, through `readFile`; never
  part of it as if it were the whole. Parse it once on its way in: a caller
  that has read it already, as `acceptDisk` has, hands `loadBoard` that
  reading. `tests/editing.js` counts the parses of a reload. The edit history 0.4.7 to 0.4.10 kept in
  a board's file is parsed with the rest and dropped, so a key after it counts,
  on any line. Writing a board leaves the history out.
- A board with an old history, or laid out by hand, is not what this would
  write, so its file never equals `lastSavedText`. Until the session first
  writes it, the bytes it loaded (`loadedText`) are still its own: the same
  bytes under a new revision are a touch, not someone else's version.
- External imports remap live images into this library and discard the rest,
  foreign history included, which may reference deleted images with names that
  collide with unrelated local files.
- External imports serialize only the flat, primitive canvas schema through
  `importBoard`; discard unknown fields before serialization and enforce the
  resulting UTF-8 byte limit. Malformed fields must release exchange ownership
  and busy state so another import can succeed.
- New items get their ids from `newIds`, never `nextId + 1`: a board can
  arrive with an id at `MAX_ID`, and one past it is renumbered on the next load,
  which drops its connectors. Look things up by id in plain objects:
  `tests/security.js` refuses an array written at an id, because the array is
  as long as the id.
- Every position and size goes through `clampCoord`, `clampSize` or
  `boundedMove`: a file's when it loads (`fillItems`), and each edit and CLI
  operation that makes one. Past `MAX_COORD` and `MAX_SIZE` the scene graph's
  32-bit floats lose precision and texture paths stop being finite.
- Anything that reads board, clipboard, state or CLI input in a new way, a new
  feature reading an old field included, gets the
  [cost trace](security-review.md#cost-trace) before merge: what its time and
  memory grow with, each bounded where the input arrives, and a fixture at
  each bound in the engine the cost depends on. Benchmarks on realistic boards
  are not that fixture. A new field a board carries also gets its fixture in
  `tests/hostile-fixtures.js`, and `npm run test:hostile` must stay within
  budget.
- CLI failures must remain JSON, and rejected edits must leave both files and
  backups unchanged. A flag that takes a value reads it through `valueAfter`,
  which refuses a missing one in JSON.

- Reject external drag offers without reading `urls`, `text`, or raw MIME data.
  Qt's Wayland reader is not byte-bounded; a size check after a getter is too
  late. Keep `test:drop` proving rejection with zero payload retrieval. Do not
  restore external drag-and-drop without a bounded transport.
- Build one-line text fields from `LineField`, never `TextInput`: Qt 6.12.0's
  `TextInput` reads the clipboard's whole text on every clipboard change while
  it is editable. Keep `test:clipboard` at zero content reads with every field
  open, and run it on Qt 6.12.0 as `docs/security-review.md` describes.
- Keep one-line limits on typing and IME commits, not only paste. A delayed
  field paste belongs to its pane, board path and document generation; closing
  the field invalidates it even when that same field is reopened before reply.
  A paste onto the board, like a drop, lands only while its pane `stillShows`
  the board and document it was asked on.
- Every picture that lands in `images/` goes through `BoardFiles.sh`, which
  holds it to its bytes, its pixels (`refuse_huge_pictures`) and what
  decoding it expands to (`refuse_expansion`: compressed text and colour
  profiles, and image data that keeps the decoder busy). A new way in
  calls all three on the bytes that land. A header that does not say the
  picture's size is refused with 10, as `imagebudget` refuses it: a size that
  cannot be read is never taken as fine.
- Nothing private goes on a command line: another account can read it in
  `/proc`. Send contents on stdin or in a staged file in a private folder; a
  new helper argument fails `tests/security.js` until it is added, reviewed,
  to its table.
- Folders are made through the helper's `private`, never a bare `mkdir`; the
  shell writes its own files only inside the plugin's folders; temporary
  files go in those folders, never the shared `/tmp`; nothing listens on a
  socket.
- Before submitting, or asking for an update to be verified, work through
  "Before submitting to the marketplace" in `docs/security-review.md`.
- A picture is drawn only through `imagePath`, which waits for `checkimages`
  to clear the file (`pictureState`). Never build a URL into `images/`
  anywhere else; `tests/security.js` refuses one.
- A foreign board with embedded images must pass `imagebudget` before
  publication. Count every live image item, including repeated file names and
  offscreen items; unique-file or encoded-byte totals do not bound retained
  decodes. Bound both aggregate pixels (40 MP) and per-item file bytes (32 MiB),
  since each instance can retain metadata. Unknown dimensions fail closed.
  Keep the real QML import regression
  covering refusal, the exact boundary and a successful import after failure.
- Parse JSON in shell code with `parseJson`, never `JSON.parse`: Qt's parser
  segfaults on a 1.1 MB array (`MAX_JSON_OPEN` in `BoardStore.js`), and
  `tests/security.js` refuses any other call.
- Canvas text must use `notePreview` and `Text.PlainText`. Never interpret note
  contents as markup, including in exports. Keep the 4,000-character preview
  cap without truncating the saved/editor text, and retain the real Qt hostile
  input and aggregate preview regression.
- A board holds at most `MAX_ITEMS` items, `MAX_LINKS` connectors and
  `MAX_BOARD_BYTES` on disk. Anything new that adds items or connectors stops
  at the limit with `FULL_ITEMS` or `FULL_LINKS`, and anything that reads a
  board asks `boardLimit` before building it.

## The Omarchy UI kit

- The panels and the header are built from the Omarchy UI kit's Qt Quick
  components ([omacom/omarchy-ui](https://github.com/omacom/omarchy-ui)),
  copied into `kit/` by `node tools/vendor-kit.js /path/to/omarchy-ui`. The
  copy is verbatim but for its imports; `kit/KIT_REV` names the revision and
  `--check` says what a newer kit would change. Fix a kit file upstream, never
  in `kit/`: the next copy would undo it.
- A shell plugin cannot load the kit's C++ theme reader, so
  `kit/Theme/ThemeSource.qml` stands in for it and `Theme.qml` (`feedKit`)
  fills it from the files the shell reads. A test fills it from a fixture.
- Chrome reads the kit (`import "kit/Theme" as Kit`, `import "kit/Ui" as O`);
  the board and its items read `Theme.qml` through `BoardPalette`. Don't
  hard-code a colour, size or radius a kit token covers.
- Nothing that types comes from the kit: its fields are `TextInput`s, and
  every field here is a `LineField`. `tools/vendor-kit.js` refuses to copy a
  component that types, and `tests/security.js` holds `kit/` to the plugin's
  rules. `tests/contract.js` checks every kit token a panel names.
- A kit row in a delegate must not declare a property the kit already has
  (`current` on a `ListRow`): the shell refuses the file. `npm run lint:qml`
  fails on it.

## Words on screen

- Nothing the board shows is written into a view as bare text. A string said
  where it is shown goes through the controller's `t("…")`, with `%1`, `%2`
  for what goes in it, never English glued together; a counted one through
  `tn("one", "other", count)`, whose `%1` is the count. A string kept in one
  of BoardStore's tables is said through `tv(…)`, and `Store.displayStrings()`
  lists every table it comes from.
- `node tests/i18n.js` holds `i18n/en.json` to exactly what the source says;
  after adding or changing a string, run it with `--write-english` and commit
  the result. A string used two ways in English with two meanings in another
  language (`open`, the verb, and `open now`, the state) gets two keys.
- A translation goes in `i18n/<code>.json`, translating only what `en.json`
  has, with the same holes, the plural forms its language counts in, and no
  markup. `--pending` lists what each catalog still lacks.
- Drawn as markup, a translated string is escaped like any other text
  (`Store.escapeMarkup`, or `hintMarkup`, which escapes its word).
- Test stand-ins carry `t`, `tn` and `tv` saying English as written, and every
  runner that starts the whole plugin points `OMARCHY_LANGUAGE_FILE` at a file
  of its own, so a machine set to another language does not change what the
  suites read.

## Regression checks

For these paths, run `npm test` and `npm run test:qml`. Changes to QML interaction
or bindings also need `npm run test:ui`. Use temporary boards and isolated data
folders; do not test by editing a user's real boards or restarting their shell.

Changes to QML also need `npm run lint:qml`: no file may gain a qmllint warning
of any kind (see [Development](development.md)). Changes to a shell or Python
script need `npm run lint`, which runs shellcheck at every severity; a finding
that is meant is disabled on its line with the reason beside it.

Before a release, and after any change CI cannot run, run `npm run
check:local`: everything above plus `test:hostile` and the live
`test:omarchy`, which need Quickshell and a desktop with its displays on.

Relevant suites: `tests/split.js`, `tests/exchange.js`, `tests/editing.js`,
`tests/suite.js`, `tests/cli.js`, and `tests/qml/`.
The JavaScript harness executes production QML functions but models signals and
bindings; retain real QML coverage for lifecycle or binding changes. Add a
reproduction that fails on the old behavior and assert user-visible outcomes or
saved content, not just a helper's implementation. Include adverse completion
ordering, empty retention, and malformed nested inputs where applicable.

Report commands actually run and any remaining manual checks. External drops
are intentionally rejected; internal import-queue tests do not establish a
safe external drag transport. IME behavior remains unverified until observed.
