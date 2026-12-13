# Omarchyform 0.7 — Editable, labeled connectors

[Roadmap](roadmap.md) · [Current connector controls](guide.md#connectors) · [Contributing](contributing.md)

## Release status — 2026-12-13

Shipped in `0.7.0`. The [backup and file handling fix](../CHANGELOG.md#070--2026-12-13)
and the 0.7.0 security/adversarial sweep are included alongside editable,
labeled connectors. Independent usability sessions, real IME composition and
manual pointer/portal observations remain tracked under **Still to observe**.

| Area | Evidence |
|---|---|
| Select, edit and undo | Qt pointer tests cover the line, label, head, crossings, overlapping items, 20% and 400% zoom, and a 320 px pane. Controller tests cover shared and independent panes, read-only inspection, stale gestures and undo. |
| Decision diagram | The live tiled test opens a CLI board, chooses a connection with the keyboard, changes “yes” to “no”, saves it and reopens it in the other pane. The fullscreen test creates both branches, moves “Ship”, edits “yes”, undoes the change, exports and switches surfaces. |
| Format 9 | The shell, CLI and portable copy tests cover normalization, limits, refusal and retry, duplication, conflicts, backup and version restore. The tagged 0.6 reader rejects the labeled fixtures. Empty labels do not force an upgrade. |
| Clipboard | The probes on Qt 6.12.0 and 6.12.1 found zero unasked content reads. The private Wayland tests and delayed-paste tests use isolated providers. Input-method commits were synthetic. |
| Performance | [After the performance fixes](performance.md#after-the-performance-fixes), all 21 candidate openings and all 16 chain phase medians met the targets. The slowest dense gesture took 210 ms and the slowest pick took 4 ms. [History measurements](security-review.md#connector-labels--2026-12-13) cover the full label budget. |
| Still to observe | Run the [discovery sessions](usability-checklist.md) and [manual pointer checks](pointer-checks.md#connector-editing) in tiled and fullscreen modes. Record a real input method and a second person's reading of the exported diagram. |

### Local verification

The candidate was tested with isolated boards on Qt 6.12.1 and Quickshell
0.3.2. The release commands were `npm run check:local`, `npm run
test:security:full`, `npm run test:wayland`, `npm run test:paste`, `npm run
test:windowmode` and `node tests/omarchy.js --live --link-history`.
The 6.12.0 clipboard check used the alternate Qt libraries documented in
[the security review](security-review.md). The normally skipped second-owner
test in `node tests/filesystem.js` also ran in a private user and mount
namespace. A stale test expected a blocking error when an owned, private
folder contained a foreign file. It now checks the helper's warning result
and verifies that the foreign file's mode is unchanged.

The performance pass also ran `npm run test:hold`. After the final text
slice change, `OMARCHYFORM_STRICT=1 ./tests/run` passed 176 store tests,
277 Qt UI tests, all 13 Quickshell scenarios and the controller, CLI,
security and lint checks. A targeted rerun covered the [large-file
cases](performance.md#stress-cases-outside-the-connector-comparison) and
the three largest labeled fixtures. The remaining large-file pauses are
tracked separately from the connector targets.

Against a scratch board with both branches labeled, the CLI from
`git archive v0.6.0` refused an `unlink` and left the file byte-for-byte
unchanged. After clearing both labels with 0.7, the same CLI validated the
resulting format 5 board.

The pinned and latest marketplace checks use a Git tree assembled from the
candidate in a temporary index. Repeat both on the exact release commit
before submission. No tag or marketplace submission was made.

## Original scope

**The goal is a decision diagram someone else can read.** Connect “Ready?”
to “Ship” and “Revise”. Label the branches “yes” and “no”. Move “Ship”, change
“yes” to “approved”, undo it, then reopen the board and send a PNG. A reader
should be able to tell which outcome leads where without an explanation.

Work on the straight connectors made with `x`. Standalone lines and arrows
are items with handles and glue (`t`, `z`, `Z`). Keep their behavior and file
format. Defer routing, free placement of labels, multiple links per pair,
searching connector labels in `/`, cross-board object paste, groups and SVG.

## 1. Select and change one connector

Start with a change that works on existing boards and writes the same format.
This fixes single-connector editing on `x` links without committing to a file
format bump, so it can proceed alongside the Phase 2 discovery and rendering
checks.

| Action | Expected result |
|---|---|
| Press `x`, click an item or move with `Tab` or `hjkl`, then press `x` | Choosing the destination previews the result. Only the second `x` creates, reverses an opposite arrow or removes a matching arrow. Keep the cursor on the destination. `Esc` cancels. |
| Choose **Connections…** from `.` or `:` on the cursor item | List incoming and outgoing connectors for that item, including hidden ones, even on read-only boards. Show direction, the other item's short name or kind and ID, and the label when present. Filter, move with arrows or `Tab`, then press `Enter` or click to select. |
| Left-click a stroke, head or label, or select from the list | Highlight just that connector and clear item selection, marks and pending `x`/`z` modes. Shift-click selects only the connector (connectors are not multi-marked). Double-clicking a connector must not create a note (in Phase 3 it opens **Edit label…**). |
| Right-click or press `.` on a selected connector | Open the action menu scoped to connector actions only (**Reverse connector**, **Remove connector**, and in Phase 3 **Edit label…**). Right-clicking open canvas directly over a connector selects it first; right-clicking over a foreground item must never pick a connector underneath it. |
| Press `Delete` or `Backspace` with a connector selected | Remove only that connector in one undo step. |
| Press `Esc`, `Tab` or `hjkl` with a connector selected | `Esc` clears connector selection and restores the previous item if it still exists (running before failure dismissal or board close in `BoardPane.back()`). `Tab`, `Backtab` and `hjkl` leave connector selection and step from that previous item (or the connector's `from` item). `Shift+hjkl`, `Ctrl+hjkl`, `x` and bulk unlink (`X`) stay inactive while a connector is selected. |

Let foreground items and standalone line strokes take their usual left presses.
Because `Node.qml` accepts only `Qt.LeftButton`, right-clicks on items fall
through to `Board.qml`'s background `MouseArea`; check foreground item bounds
(and line reach) before letting a right-click pick a connector. On left press,
defer clearing selection or picking until release when `!marquee.wide`,
preserving Shift-marquee, plain marquee, right and middle pan, double-click on
empty space, background mode and pending `x` or `z` gestures. When picking,
prefer a visible label, then the nearest stroke or head within eight logical
pixels, breaking ties by paint order. Overlapping items can have no visible
stroke, so **Connections…** must work without a hit on the canvas.

`BoardDocument` owns the links. Each `BoardPane` owns its connector selection,
`returnItemId` and label draft. Identify a link by its unordered pair of item
IDs, with direction in `from` and `to`. Resolve the pair again before acting:
row indices shift under deletion, undo or an edit in another pane. Wire
`followEdit()`, `deactivate()`, `resetSelection(endModes)`, `closeView()` and
`restore(snap)` so another pane's edit, a pane switch, a reload or undo never
leaves stale selection or an open draft behind.

Reuse the command list's dynamic groups (`paletteGroup: "connections"`), with
its own empty message (`"no connectors on this item"`) distinct from
`"nothing goes by that"`. Format each row onto one line matching `CommandRow`'s
measured `panel.rowHeight`, bound item previews before building or filtering
the list, dispatch rows by pair, and flag dynamic rows so `Commands.qml` skips
`tv()` on user text (both display and `Accessible.name`) while `O.ListRow`
keeps `Text.PlainText`. Give connector actions a dedicated `needs: "link"` so
`.` on a connector shows only connector actions and `tests/contract.js` checks
every command and controller member.

**Done when** both keyboard and pointer paths work with shared and independent
split panes, checking keyboard, header and command dispatch together. A
completed change adds one undo step; selection, cancellation, no-ops and
refused edits add none and schedule no save. Reading/selecting through
**Connections…** works on read-only boards; mutations respect `canEdit`,
including during opening, export and read-only states. Test deleting an
endpoint and undoing it.

## 2. Test the workflow and measure drawing time

Run these checks in parallel with Phase 1. Use temporary boards and an
in-memory label prototype. Keep the on-disk format unchanged until both gates
below pass.

**Try a real decision.** Follow the [discovery checklist](usability-checklist.md).
Ask about recent diagrams and workarounds first. Then ask people to show which
way a decision goes without teaching the keys. Record whether they reach for
`x` or `z`, find the label action, correct a branch and understand another
person's diagram. Proceed to Phase 3 when multiple people bring a use for
labels and can complete that task unaided. If they consistently choose glued
arrows, revisit which object should own the label. No sessions are recorded yet.

**Set the prototype limits.** Try **64 UTF-16 code units per label** (matching
`LineField`'s counting unit) and **1,280,000 UTF-8 bytes of label text per
board**. This admits 20,000 full ASCII labels; changing one ASCII letter to
`é` tests one byte over the aggregate limit without exceeding the field limit.
Normalize single-line text by folding line breaks and tabs (`\r\n`, `\r`, `\n`,
`\t`, `\u2028`, `\u2029`) to spaces and trimming leading and trailing
whitespace so whitespace-only text clears the label instead of drawing an empty
pill or forcing format 9. Always check length and UTF-8 byte limits on the raw
file input before normalization or deduplication so hostile padding cannot
bypass `boardLimit`. Keep the separate 32 MiB serialized board limit, including
escaping. Confirm these budgets in Qt before adopting them.

**Measure before changing the renderer.** Extend `tests/connectors.js` and
`tests/hostile-fixtures.js` with labeled versions of the ordinary boards,
`mesh-20000` and `max-links`. On the last, fill every label to the limit.
Time first paint, repeated pan, zoom, selection, drag, hit and miss. Because
`tests/connectors.js` forces a repaint on every step, also exercise the real
cached pan path (`Board.panned`). Separate text layout, geometry and raster
time. Repeat with real save, reload and export once the format is in place.

### Baseline

Measured on `e719b49`, 2026-12-13. Ryzen 5 PRO 4650U, Qt 6.12.1, Quickshell
0.3.2, Omarchy 4.6.0.r9018.g8329a59-1, offscreen software renderer, 1100×700.
These are **unlabeled** boards. The ranges cover three runs of the first
command. All passed the regression ceilings.

```sh
node tests/hostile.js ordinary-50 ordinary-500 max-links
npm run bench:connectors -- max-links mesh-20000 chain-300 chain-3000
```

| Board | Time until editable | Worst pause | Runs over pause target |
|---|---:|---:|---:|
| 50 items, 53 connectors | 34–43 ms | 79–91 ms | 0 of 3 |
| 500 items, 548 connectors | 340–364 ms | 78–103 ms | 1 of 3 |
| 201 items, 20,000 connectors | 230–233 ms | 488–703 ms | 2 of 3 |

In one connector benchmark run (12 steps per phase), `max-links` at 100% zoom
had median/worst frame times of 480/490 ms (pan), 518/574 ms (zoom, 419/484 ms
raster), 486/496 ms (select) and 486/526 ms (drag). At 20% zoom the median
zoom frame took 250 ms. Rasterising 16,575 translucent strokes dominates the
100% frame; a faster search for offscreen connectors alone will not fix it.

### Drawing and picking

Derive stroke and midpoint label bounds from `Store.connectorGeometry`.
Include label extents in culling and cached pan validity (`inside`). Pick in at
most one pass over current geometry per click. Avoid a delegate per connector,
hover scans and pairwise label comparisons. Prototype three specific changes and
measure each back to back:

1. **Separate the highlight/preview layer** from the background connector
   canvas so changing selection or previewing `x` does not re-rasterise
   unchanged normal strokes.
2. **Bound label layout with a fixed screen-space grid** (at most one label
   measured and painted per cell, prioritizing the selected connector, then
   connectors attached to the selected item, then paint order) so text work
   stays proportional to viewport cells even at 20,000 labeled connectors, with
   full text always reachable via **Connections…**.
3. **Measure dense-stroke raster reductions** (such as opaque normal strokes
   under `Canvas.opacity`, previously measured at roughly a third of translucent
   stroke raster time in [performance.md](performance.md#connectors-and-patterns-drawn-less--2026-10-25))
   and review the visual crossing tradeoff before adopting any change to
   translucent crossings.

### Proposed release thresholds

Run the unchanged and proposed builds back to back three times on the same
machine and renderer. Record every miss. Apply the [opening targets](performance.md#targets--2026-10-26)
to the ordinary and dense fixtures above, both with and without labels.
The hostile runner reports misses and still passes `max-links` up to two seconds.

- Ordinary boards must be editable within 1 s with no pause above 100 ms.
  At 20,000 connectors allow 10 s and 500 ms respectively.
- At 20% and 100%, keep the worst dense pan, zoom, selection and drag frame
  within 500 ms and hit or miss computation within 100 ms. Keep unlabeled
  chain phase medians within 10% of baseline. Check readability at 400% too.
- Verify that the “yes” and “no” labels stay readable and follow the correct
  branch during move, resize and zoom. At crossings, selection must make the
  direction and both endpoints clear.

If the workflow or performance gate fails, keep Phase 1 selection, reversal and
removal available for review on format 8. Revisit the release scope before
shipping a smaller version. Keep the limits and the failed measurements visible.

## 3. Save and edit labels

Once Phase 2 passes, implement the same contract across the shell and CLI.

- **Label editor in the header line.** **Edit label…**, `Enter`, `i` or
  double-clicking a connector opens a `LineField` in the header status line
  (following `findLine` in `Board.qml`, with its own `statusTier` entry), so
  editing works identically at 20% or 400% zoom, over overlapping items, in
  narrow split panes and on off-screen connectors chosen via **Connections…**.
  `Enter` commits (trimming whitespace; an empty result clears the label);
  `Esc`, clicking outside, switching panes or boards, opening a panel or losing
  the target connector discards the draft. Push undo only on commit when the
  normalized label actually changes, so cancel and unchanged commits never
  consume a waiting redo step. Copying (`Ctrl+C` / `Super+C`) a selected
  connector copies its label when non-empty.
- **Bounded typing, IME and paste.** Hold typing, IME commits and
  helper-mediated paste (`BoardExchange.pasteInto`) to the field limit; refuse
  an oversized paste whole. Before committing, preflight the board-wide
  aggregate UTF-8 label byte limit as well and refuse without mutating or
  pushing undo. Check pane, path, `docSerial` (document + `loadSerial`) and
  edit-session identity before a delayed paste lands; invalidate on close and
  reopen, pane or board switch, reload, undo and removal followed by recreation
  of the same pair. Extend `tests/clipboard.js` (`clipboard_scene.qml`) to open
  the new label field and verify zero unasked clipboard reads.
- **Schema, validation and compatibility.** In `BoardStore.js`, accept an
  optional single-line string `label` on a link, e.g.
  `{"from":1,"to":2,"label":"yes"}`. Distinguish malformed from over-limit
  consistently with existing boards:
  - *Malformed* (`label !== undefined && typeof label !== "string"`): `boardOf`
    returns `null`, `importBoard` throws and CLI `validate`/`apply` exits 1
    with a JSON error.
  - *Over-limit* (`label.length > MAX_LINK_LABEL_LENGTH` or aggregate raw
    label UTF-8 bytes `> MAX_LINK_LABEL_BYTES`, counted across raw `data.links`
    before deduplication or dangling-link filtering): `boardLimit` refuses in
    the shell and on import without overwriting the file; CLI `validate`
    succeeds with warnings so CLI `apply` can shorten or clear labels to
    recover the board.
  Carry a consistent `llabel` string role through `fillLinks`, all appends,
  `linkRows`, snapshots and the flat `importBoard` allowlist. Read formats 1–8
  with empty labels and omit empty `label` fields on write. Add
  `LINE_VERSION = 8` and bump `FORMAT_VERSION = 9`; write format 9 only while a
  non-empty label exists, restoring 8, 7 or 5 when the last label is cleared.
  Verify 0.6 refuses to overwrite format 9. Update hardcoded version-9 tests
  (`tests/hostile-fixtures.js`, `tests/suite.js`, `tests/persistence.js`,
  `tests/hostile-runner-test.js`, `tests/cli.js`, `tests/editing.js`) to
  `FORMAT_VERSION + 1`, including a version after legacy history.
- **Undo memory and board operations.** Today's item-only `maxSteps` formula in
  `BoardPane.qml` permits 99 snapshots of the 20,000-link fixture (~2 million
  link rows and >120 MB of label strings). Bound undo/redo depth by
  `Math.max(items.count, links.count)` and cap total retained label bytes
  across both stacks before enabling persistent labels. Reversing keeps the
  label. Duplication (`duplicateTargets`) copies labels only when both
  endpoints are copied, remapped to the new IDs, preflighting item, link and
  aggregate label-byte limits before mutating any model or undo stack. Check
  save, external reload, conflict copies, earlier-version restore, portable
  export and import, including a successful retry after refusal.
- **CLI parity.** Add `setLinkLabel(from, to, text)` to `bin/omarchyform apply`
  for an existing pair in either direction, leaving direction intact, applying
  the same normalization, empty-clear rule and per-label/aggregate limits.
  Expose the op and both label limits via `ops`, and non-empty labels via
  `inspect --full`. Preserve idempotent `link` and explicit `unlink`. Test
  `validate` diagnostics, repairs, `--dry-run` and JSON failures with unchanged
  files, backups and versions.

## 4. Export and release

- **PNG export (`BoardImage.qml` and CLI `render`).** Share connector and label
  placement rules between `Board.qml` and `BoardImage.qml`, and batch connector
  strokes and heads in `BoardImage.qml` (replacing its current per-connector
  draw loop). Include label bounds when computing `area` for framing,
  especially along a vertical arrow at the edge, expanding only for connectors
  whose endpoints are both in `part.frame` (excluding unframed pinned scenery
  outside a crop). A crop keeps a label only when it keeps both endpoints.
  Unlike the live board, exports apply no viewport culling and no selection
  highlight, so every non-overlapping label across the exported frame is
  painted; apply the same screen/export-pixel density grid so pathological
  pileups like 20,000 stacked labels on `max-links` stay well within the 60 s
  hostile render limit. Wait for `linksPainted` before capture. Check whole and
  marked PNGs in `theme`, `light`, `dark` and `mono`, and CLI `render --only`
  in its three palettes, verifying pixels, the 4096 px side cap, the 60 s
  hostile render limit and stage cleanup after failure.
- **Security and cost trace.** Complete the
  [cost trace](security-review.md#cost-trace) (adding `link.label` to Board
  values and documenting undo-stack link/label bounds). Add hostile fixtures
  for exact and one-past per-label and aggregate limits, malformed non-string
  labels, nested fields, markup, combining marks, emoji, bidi, escaped quotes,
  largest IDs and a **Connections…** list with 4,999 neighbors in real Qt.
  Measure repeated edits and undo/redo memory under the new bounds.
- **Docs, i18n and manual checks.** Explain when to use `x` vs `z` in help and
  [guide.md](guide.md). Update `Accessible.description` on `Board.qml` to
  describe a selected connector (direction, endpoints and truncated label).
  Update `i18n/en.json` (`node tests/i18n.js --write-english`) and
  `i18n/de.json`, [files.md](files.md), [for-agents.md](for-agents.md),
  [SKILL.md](../skills/omarchyform/SKILL.md) and [CHANGELOG.md](../CHANGELOG.md).
  Verify the decision task in tiled and fullscreen modes, with keyboard and
  pointer separately, on isolated boards. Record real IME results separately.
- **Release candidate gate.** Follow the
  [regression checks](contributing.md#regression-checks) and
  [marketplace checklist](security-review.md#before-submitting-to-the-marketplace)
  on the release candidate: `npm run check:local`, `npm run test:clipboard`
  (covering the new label field; also on Qt 6.12.0 if available, alongside the
  static `TextInput` ban), `npm run review:marketplace` (and `-- --latest`) and
  the paired before/after measurements above. Record the revision, commands,
  misses and manual checks before tagging `v0.7.0`.
