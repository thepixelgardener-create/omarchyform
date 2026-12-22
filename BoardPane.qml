pragma ComponentBehavior: Bound

import Quickshell.Io
import QtQuick
import "BoardStore.js" as Store

// One view of a board, and the controller every view reads as `ctl`: where the
// camera is, what is selected, which mode the keys are in, what the line under
// the header says, and every command the keys and the palette run. What is on
// the board belongs to its document, which another pane may be showing too;
// the settings, the library, the files and the windows belong to the
// workspace, Omarchyform.qml. The drawing lives in Board.qml and Node.qml and
// the pure logic in BoardStore.js.
Item {
  id: root

  required property var workspace
  // The board this pane shows. Null only before the state file has said which.
  property var doc: null
  readonly property bool opened: root.workspace.opened

  // Whether the keyboard is in this pane, and whether there is another one.
  readonly property bool active: root.workspace.activePane === root
  readonly property bool split: root.workspace.split
  // Two panes asked for and room on screen for only this one.
  readonly property bool squeezed: root.workspace.squeezed
  // The browser is drawn over the pane that opened it, which is the active one:
  // the workspace does not let the keyboard move while it is up.
  readonly property bool browsing: root.active && root.library.showing
  // Waiting to leave a board nobody else is showing until its last write has
  // landed. Editing stops meanwhile, as it does during a switch in place.
  property bool leaving: false

  // --------------------------------------------------------------- appearance
  // What the board looks like is in Theme.qml, held by the workspace: one
  // object for every pane, and one object for a test to hold.
  readonly property Theme theme: root.workspace.theme
  // What the board and its items are drawn in, which the panels are not.
  readonly property BoardPalette sceneTheme: root.workspace.sceneTheme

  readonly property int minItemSize: Store.MIN_SIZE

  // The step is what the eye sees, so it is divided by the zoom: otherwise one
  // press moves an eighth of the distance when zoomed out and four times it
  // when zoomed in.
  readonly property real worldStep: root.step / root.zoom

  // -------------------------------------------------------------------- state
  // The board's contents, as the views read them. A pane with no board yet
  // reads as an empty one rather than as null.
  readonly property ListModel items: root.doc ? root.doc.items : noItems
  readonly property ListModel links: root.doc ? root.doc.links : noLinks
  ListModel { id: noItems }
  ListModel { id: noLinks }

  property real camX: 0
  property real camY: 0
  property real zoom: 1

  readonly property int nextId: root.doc ? root.doc.nextId : 1
  property int selectedIndex: -1
  // Ids of the items marked alongside the cursor. Ids rather than indices,
  // because a delete renumbers indices and a mark must survive that.
  property var markedIds: []
  // Where a drag has lined something up with something else, in world
  // coordinates: [{x1, y1, x2, y2}]. Drawn by the board while the drag lasts.
  property var guides: []
  // A lookup beside the list rather than a scan through it. isMarked is a
  // binding on every delegate, so marking the board used to ask n x m
  // questions before the next frame could start — a thousand items marked
  // meant a million comparisons, and a board that stopped for two thirds of a
  // second. Rebuilt once per change of the list, then read once per item.
  readonly property var markedLookup: {
    var lookup = Store.numberMap()
    for (var mi = 0; mi < root.markedIds.length; mi++) lookup[root.markedIds[mi]] = true
    return lookup
  }
  property int editIndex: -1      // -1 means normal mode: every key is a command
  // The pane holds a plain value, never a ListModel row. Re-resolve the pair
  // before acting since another pane can change both row and direction.
  property var selectedLink: null
  property int returnItemId: -1
  property bool editingLink: false
  property int linkingFrom: -1    // id of the first end while connecting
  property int gluingFrom: -1     // id of what z started on, while gluing
  // What pressing z again would do with what it started on and the item the
  // keyboard is on now, said on the line before it happens (Store.gluePlan,
  // which glueKey carries out).
  readonly property string glueOutcome: {
    if (root.gluingFrom < 0 || !root.canEdit) return "none"
    return Store.gluePlan(root.items, Store.indexOfId(root.items, root.gluingFrom), root.selectedIndex).outcome
  }
  // What pressing x again would do to the two ends chosen so far, so the line
  // in the header can say it before it happens. addLink asks the same
  // question of the same table when it carries it out, so the promise and the
  // change cannot come apart.
  //
  // It follows the two things that move during the gesture — which end is
  // first, and where the cursor is now. The connectors themselves do not
  // change while one is being drawn: completing it is what ends the gesture.
  readonly property string linkOutcome: {
    if (root.linkingFrom < 0 || !root.canEdit) return "none"
    if (root.selectedIndex < 0 || root.selectedIndex >= root.items.count) return "none"
    var n = root.items.get(root.selectedIndex)
    // A background takes no connectors, so it is not a far end to promise one.
    if (!n || n.ipinned) return "none"
    return Store.linkAt(root.links, root.linkingFrom, n.iid).outcome
  }
  property bool helpVisible: false
  property bool showPinned: false
  property string pendingFirstNote: ""
  property bool imageBusy: false
  readonly property bool exchangeBusy: root.workspace.exchange.busy
  readonly property bool dialogOpen: root.workspace.exchange.dialogOpen
  readonly property string boardState: root.opening ? root.t("Opening… %1%", Math.floor(root.doc.openedShare * 100))
    : root.damaged ? root.t("Read only") : root.saveError !== "" ? root.t("Save failed")
    : root.diskChanged ? root.t("Changed on disk") : root.saving ? root.t("Saving…")
    : root.waiting ? root.t("Not saved yet") : root.t("Saved locally")
  // What everything this pane says goes through: the workspace's language.
  function t(text, a, b, c) { return root.workspace.t(text, a, b, c) }
  function tn(one, other, count, a, b) { return root.workspace.tn(one, other, count, a, b) }
  function tv(text) { return root.workspace.tv(text) }
  readonly property string pluginVersion: root.workspace.pluginVersion || ""
  // What the mark beside the name shows; boardState is what it says aloud.
  readonly property string saveMark: Store.saveMark({ opening: root.opening, damaged: root.damaged,
    saveError: root.saveError, diskChanged: root.diskChanged, waiting: root.waiting, saving: root.saving })
  // Asked to close while a board's edits are not in its file: the line says
  // so, and the next ask closes. See Omarchyform.close.
  readonly property bool leaveWarned: root.workspace.leaveWarned
  // Only a board made to be typed into. A pane that has just been given a
  // board can hear that it loaded before it hears which board it is, and an
  // empty wish matched against a name not yet there is a match.
  onBoardLoadedChanged: if (root.boardLoaded && root.pendingFirstNote !== ""
                            && root.pendingFirstNote === root.currentBoard) {
    root.pendingFirstNote = ""
    Qt.callLater(function() {
      root.selectedIndex = 0
      root.editIndex = 0
      root.centerOnSelected()
    })
  }

  function newBoard() {
    if (!root.stateReady || root.exchangeBusy || root.library.busy) return
    root.stopEditing()
    root.workspace.exchange.newBoard()
  }

  function pasteText(text) {
    if (!root.canEdit || !text) return
    root.addItem("note", root.toWorldX(root.viewW / 2), root.toWorldY(root.viewH / 2),
                 { text: text, width: 300, height: 200 })
    root.flash(root.t("Text pasted · enter to edit"), "paste")
    root.focusKeys()
  }

  // Sizing needs the picture loaded, and only an open board has a scene that
  // will load one, so the board measures it and calls back.
  // Measuring is asynchronous and a scene has one probe, so pictures wait their
  // turn rather than overwriting each other's pending name. Each carries where
  // it should land: a paste goes to the middle of the view, a drop to the point
  // it was let go of.
  property var imageQueue: []

  function imagePasted(name) { root.enqueueImage(name, 0, 0, false) }
  function imageDropped(name, wx, wy) { root.enqueueImage(name, wx, wy, true) }

  function enqueueImage(name, wx, wy, atPoint) {
    var q = root.imageQueue.slice()
    q.push({ name: name, x: wx, y: wy, atPoint: atPoint, board: root.currentBoard, shown: root.docSerial })
    root.imageQueue = q
    if (q.length === 1) root.pumpImages()
  }

  // Each waiting picture names the board it was meant for. Measuring is a round
  // trip through the scene, so a board switch can happen between asking and
  // being answered, and anything waiting for a board that is no longer open is
  // dropped here instead of landing on the one that is.
  function pumpImages() {
    var waiting = root.imageQueue
    var stale = 0
    while (waiting.length > stale && !root.stillShows(waiting[stale].board, waiting[stale].shown)) stale += 1
    if (stale > 0) {
      root.imageQueue = waiting.slice(stale)
      root.report(root.tn("Board changed; that picture was not added", "Board changed; %1 pictures were not added", stale),
                  waiting[0].atPoint ? "picture" : "paste")
    }
    if (root.imageQueue.length === 0) return
    if (root.activeBoard) root.activeBoard.probeImage(root.imageQueue[0].name)
    else root.pasteImage(root.imageQueue[0].name, 0, 0)
  }

  // Files arrive from another application, so nothing here trusts them: the
  // paths are filtered to plain local ones, and the helper decides whether each
  // is really a picture and what it is called once it is ours.
  function dropFiles(urls, wx, wy) {
    if (!root.canEdit) { root.flash(root.commandExcuse("")); return }
    var entries = []
    for (var i = 0; i < urls.length; i++) {
      var dropped = Store.localPath(String(urls[i]))
      if (dropped === "") continue
      // Staggered, so a handful let go together do not land in one stack.
      entries.push({ path: dropped,
                     x: wx + entries.length * Store.DUPLICATE_OFFSET,
                     y: wy + entries.length * Store.DUPLICATE_OFFSET })
    }
    if (entries.length === 0) { root.flash(root.t("drop an image file from your files")); return }
    // This pane, named: the keyboard can be in the other one, and is not what
    // decides where a picture goes.
    root.workspace.exchange.importDropped(entries, root)
  }

  function pasteImage(name, naturalWidth, naturalHeight) {
    // The head of the queue says where this one goes. Called without one — a
    // board that never opened a scene — it lands in the middle of the view.
    var placing = root.imageQueue.length > 0 && root.imageQueue[0].name === name
      ? root.imageQueue[0] : null
    if (placing) root.imageQueue = root.imageQueue.slice(1)
    // The size arrived after a board switch. The point this was meant for
    // belongs to a board that is no longer open, so the picture is not placed.
    if (placing && !root.stillShows(placing.board, placing.shown)) {
      root.report(root.tn("Board changed; that picture was not added", "Board changed; %1 pictures were not added", 1),
                  placing.atPoint ? "picture" : "paste")
      root.pumpImages()
      return
    }
    if (!Store.imageIsValid(name)) { root.pumpImages(); return }
    // Not editable by the time it was measured: read-only, or busy with
    // something else. Said, not dropped without a word.
    if (!root.canEdit) {
      root.report(root.t("Picture not added · %1", root.commandExcuse("")), placing && placing.atPoint ? "picture" : "paste")
      root.pumpImages()
      return
    }
    var w = naturalWidth > 0 ? naturalWidth : 320
    var h = naturalHeight > 0 ? naturalHeight : 240
    // Big enough to see, small enough that a phone screenshot does not arrive
    // taller than the board. Aspect is kept, so nothing is squashed.
    var fit = Math.min(1, 360 / Math.max(w, h))
    var fitW = Math.max(root.minItemSize, Math.round(w * fit))
    var fitH = Math.max(root.minItemSize, Math.round(h * fit))
    var atX = placing && placing.atPoint ? placing.x : root.toWorldX(root.viewW / 2)
    var atY = placing && placing.atPoint ? placing.y : root.toWorldY(root.viewH / 2)
    root.addItem("image", atX, atY, { src: name, width: fitW, height: fitH })
    // A drop carries the point it was let go of; a paste does not. That is
    // also which operation it recovers: the file manager or the clipboard.
    root.flash(naturalWidth > 0 ? root.t("Image added") : root.t("Image added · it could not be read, so the size is a guess"),
               placing && placing.atPoint ? "picture" : "paste")
    // A picture dropped on the pane the keyboard is not in leaves it there.
    if (root.active) root.focusKeys()
    root.pumpImages()
  }

  function copySelection() {
    if (root.selectedLink) {
      if (root.selectedLink.label === "") root.flash(root.t("nothing written on it to copy"))
      else root.workspace.exchange.copyLabel(root, root.selectedLink.label)
      return
    }
    var t = root.targets()
    if (t.length === 0) { root.flash(root.t("nothing selected to copy")); return }
    root.workspace.exchange.copyItems(root, t)
  }

  function pasteClipboard() { root.workspace.exchange.paste(root) }
  // The paste keys of a field being typed in, read through the clipboard
  // helper's limit rather than by Qt: see BoardExchange.pasteInto.
  function pasteInto(field) { root.workspace.exchange.pasteInto(root, field) }
  function copyFrom(text, cutting) { return root.workspace.exchange.copyFrom(root, text, cutting) }
  function importBoard() { root.workspace.exchange.choose("import") }
  function exportBoard() { root.workspace.exchange.choose("json") }
  // The copy that deliberately leaves the pictures behind. Asking for it is a
  // separate thing with a name of its own, because a copy that quietly arrives
  // without them is what this used to do by accident.
  function exportBoardPlain() { root.workspace.exchange.choose("plain") }
  // Which colours the next picture is drawn in. Set by the command that asked
  // for it and read by the board when it renders, rather than carried through
  // the file dialog: choosing where to put a picture and choosing what it looks
  // like are two questions, and the dialog belongs to the desktop.
  property string pngPalette: "theme"

  function choosePng(palette) {
    // Both panes render into the same file on the way out, so a second picture
    // waits for the first rather than being drawn over it.
    if (root.workspace.imageBusy) { root.flash(root.t("Finishing image export…")); return }
    // Half a board is not a picture of it.
    if (root.opening) { root.flash(root.t("Still opening this board…")); return }
    root.pngPalette = Store.EXPORT_PALETTE_NAMES.indexOf(palette) >= 0 ? palette : "theme"
    root.workspace.exchange.choose("png")
  }
  // Whether the last picture was framed around a marked set rather than the
  // whole board. Read off before rendering, because marks can be dropped while
  // the helper is still copying the file into place.
  property bool pngCropped: false
  function exportPng(path) {
    if (!root.activeBoard || root.opening) return
    root.pngCropped = root.targets().length > 0
    root.activeBoard.exportPng(path)
  }

  function finishPng(path) {
    imagePublish.command = root.fileCommand("export", [root.dataDir + "/.image-export.png", path, root.dataDir])
    imagePublish.running = true
  }
  BoardFileProcess {
    id: imagePublish
    stdout: StdioCollector { id: imageResult; waitForEnd: true }
    onExited: function(code) {
      root.imageBusy = false
      // What it actually made a picture of, because the two things that can
      // vary are the two things worth confirming afterwards.
      if (code === 0) root.flash(root.t("PNG saved · %1", root.tv(Store.exportNote(root.pngPalette, root.pngCropped))), "png")
      else if (code === 12) {
        const message = root.t("Disk sync failed after a change. Check %1 before closing.", imageResult.text)
        root.library.recoveryMessage = message
        root.report(message, "png")
      }
      else root.report(root.t("Could not save PNG; choose a location outside the app data folder"), "png")
    }
  }

  function renameBoard() {
    root.openBrowser()
    root.library.ask("rename-current", root.t("board name:"), root.boardTitle)
  }

  // A line that says what just happened and then goes away. Deleting is one
  // keystroke, so it should at least say so, and say how to take it back.
  property string statusText: ""
  // Something happened and is worth a moment of the line. `kind` says which
  // operation it belongs to, and is only passed where a success means an
  // earlier failure of the same kind has recovered — copying something out
  // after the clipboard would not answer. A success of another kind says
  // nothing about it and leaves it where it is.
  function flash(text, kind) {
    root.statusText = text
    statusTimer.restart()
    if (kind !== undefined && kind !== "" && kind === root.failureKind) root.clearFailure()
  }

  // Something the person asked for did not happen. It outranks the gesture
  // they have started since, because a flash they were not looking at is a
  // failure they never learn about, and these arrive on a subprocess's own
  // schedule rather than on the keystroke that caused them.
  property string failureText: ""
  property string failureKind: ""

  function report(message, kind) {
    root.failureText = message
    root.failureKind = Store.isFailureKind(kind) ? kind : ""
    // Replacing a visible failure leaves failureVisible true, so its binding
    // alone cannot reset the elapsed time. Hidden failures wait for visibility.
    if (root.failureVisible) failureTimer.restart()
  }

  function clearFailure() {
    root.failureText = ""
    root.failureKind = ""
  }

  // Everything the line in the header is decided from, gathered in one
  // place. A function rather than a property so that the suite gets it along
  // with the rest of the controller: the decision it feeds is the same one the
  // board draws with, and a second copy of it here is how `opened` went missing
  // from one side and a failure timed out unseen.
  function statusState() {
    return {
      opened: root.opened, helpVisible: root.helpVisible, active: root.active,
      browserVisible: root.browsing, finding: root.finding,
      editingLink: root.editingLink, selectedLink: root.selectedLink,
      saveError: root.saveError, trashIndexError: root.library.trashIndexError,
      recovery: !!root.library.recoveryMessage,
      diskChanged: root.diskChanged, damaged: root.damaged,
      failureText: root.failureText,
      paletteVisible: root.paletteVisible, arranging: root.arranging,
      showPinned: root.showPinned, editing: root.editIndex >= 0,
      linking: root.linkingFrom >= 0, gluing: root.gluingFrom >= 0, statusText: root.statusText,
      switching: root.pendingBoard !== null || root.leaving
    }
  }

  // Whether the line is actually showing the failure, which is what the timer
  // below runs on: one that is not on screen is not spending its time on
  // screen. Asked of the same decision the board draws with, so the two cannot
  // come apart again.
  readonly property bool failureVisible: Store.statusTier(root.statusState()) === "failure"

  // The workspace's settings, as the views read them.
  readonly property int step: root.workspace.step
  readonly property bool showGrid: root.workspace.showGrid
  readonly property string canvasPattern: root.workspace.canvasPattern

  // The document's state, as the views read it; loading and save coordination
  // live together in its session.
  readonly property bool boardLoaded: root.doc !== null && root.doc.boardLoaded
  readonly property bool opening: root.doc !== null && root.doc.opening
  readonly property bool damaged: root.doc !== null && root.doc.damaged
  readonly property string damageReason: root.doc ? root.doc.damageReason : ""
  readonly property string saveError: root.doc ? root.doc.saveError : ""
  // Someone else wrote this board while it was open and the screen has changes
  // of its own. Autosave is waiting, and nothing but a choice clears it.
  readonly property bool diskChanged: root.doc !== null && root.doc.diskChanged
  // The panel that offers the three ways out. The conflict itself is shown
  // whether or not this is open, because it does not go away by being ignored.
  property bool conflictVisible: false
  property int conflictIndex: 0

  function decideConflict() {
    if (!root.diskChanged) return
    root.stopEditing()
    root.paletteVisible = false
    root.menuVisible = false
    root.conflictVisible = true
    // On the choice that keeps both: this opens on ctrl+s, and enter is what
    // a hand does next without reading.
    root.conflictIndex = 1
    root.focusKeys()
  }

  function endConflictChoice() {
    root.conflictVisible = false
    root.focusKeys()
  }

  function moveConflict(step) {
    var n = 3
    root.conflictIndex = ((root.conflictIndex + step) % n + n) % n
  }

  function runConflictChoice() {
    if (root.conflictIndex === 0) root.conflictUseDisk()
    else if (root.conflictIndex === 1) root.conflictSaveCopy()
    else root.conflictReplaceDisk()
  }

  function conflictUseDisk() {
    root.conflictVisible = false
    root.doc.useDisk()
  }

  function conflictReplaceDisk() {
    root.conflictVisible = false
    root.doc.replaceDisk()
  }

  // The copy is written through the same publisher a new board goes through,
  // so it lands under a name nothing else has. Only once it is actually there
  // does the board take the version from disk.
  function conflictSaveCopy() {
    if (!root.diskChanged || root.exchangeBusy) return
    root.conflictVisible = false
    var base = Store.baseName(root.currentBoard).replace(/\.json$/i, "")
    root.workspace.saveConflictCopy(root.doc, root.doc.fileText(), base + "-mine")
  }
  readonly property bool saving: root.doc !== null && root.doc.saving
  readonly property bool waiting: root.doc !== null && root.doc.waiting
  readonly property var pendingBoard: root.doc ? root.doc.pendingBoard : null
  // One picture renders at a time across the workspace, and nothing changes
  // under it while it does: a board shown twice is still one board.
  readonly property bool canEdit: root.doc !== null && root.doc.canEdit && !root.library.busy
    && !root.leaving && !root.workspace.imageBusy
  readonly property bool stateReady: root.workspace.stateReady

  function fileCommand(action, args) { return root.workspace.fileCommand(action, args) }

  property var activeBoard: null
  // Whether the view was last set with no surface to measure the header on.
  property bool framePending: false
  onActiveBoardChanged: {
    if (root.activeBoard && root.framePending) Qt.callLater(root.resetView)
    // A picture whose size was being asked when the surface went away.
    if (root.activeBoard && root.imageQueue.length > 0) Qt.callLater(root.pumpImages)
  }
  readonly property real viewW: root.activeBoard ? root.activeBoard.width : 1920
  readonly property real viewH: root.activeBoard ? root.activeBoard.height : 1080

  function repaintGrid() { if (root.activeBoard) root.activeBoard.repaintGrid() }
  // A batch of items moving is still one repaint. Each item writes two
  // properties, and each write reaches this through the delegate's own
  // onXChanged, so dragging a marked board asked for a repaint twice per item
  // per frame. The canvas coalesces the paint; it does not coalesce being
  // asked. Held off while a batch runs, then asked for once.
  property bool batching: false
  function repaintLinks() {
    if (root.batching) return
    if (root.activeBoard) root.activeBoard.repaintLinks()
  }
  function focusKeys() {
    if (root.activeBoard) root.activeBoard.focusKeys()
  }
  function isMarked(id) { return root.markedLookup[id] === true }
  readonly property bool culling: true
  readonly property DrawBudget drawing: DrawBudget {}
  // The accent as markup understands it. The hint lines name their keys in it,
  // the way btop colours the letter a menu entry answers to, and StyledText
  // wants a string where the rest of the board wants a colour.
  readonly property string accentMarkup: Store.hexColor(root.theme.accent)

  // What an operation applies to: everything marked, or the cursor alone.
  // Descending, so removing by index cannot shift the ones still to come.
  function targets() {
    var out = []
    if (root.markedIds.length === 0)
      return root.selectedIndex >= 0 && !root.items.get(root.selectedIndex).ipinned ? [root.selectedIndex] : []
    // One read of the row rather than two: get() builds a wrapper object
    // each time, and this runs on every frame of a drag.
    var lookup = root.markedLookup
    var model = root.items
    for (var i = model.count - 1; i >= 0; i--) {
      var n = model.get(i)
      if (!n.ipinned && lookup[n.iid] === true) out.push(i)
    }
    return out
  }

  function toggleMark() {
    var n = root.selected()
    if (!n || n.ipinned) return
    var m = root.markedIds.slice()
    var at = m.indexOf(n.iid)
    if (at >= 0) m.splice(at, 1)
    else m.push(n.iid)
    root.markedIds = m
    root.flash(m.length === 0 ? root.t("nothing marked") : root.tn("%1 marked", "%1 marked", m.length))
    root.repaintLinks()
  }

  function markAll() {
    root.clearLink()
    var m = []
    for (var i = 0; i < root.items.count; i++) {
      var n = root.items.get(i)
      if (!n.ipinned) m.push(n.iid)
    }
    root.markedIds = m
    root.flash(root.tn("%1 marked", "%1 marked", m.length))
    root.repaintLinks()
  }

  // The marquee hands back world coordinates, so a mark survives a pan or a
  // zoom that happens mid-drag. Additive keeps what was already marked.
  function markInRect(x0, y0, x1, y1, additive) {
    root.clearLink()
    var ids = Store.idsInRect(root.items,
                              Math.min(x0, x1), Math.min(y0, y1),
                              Math.max(x0, x1), Math.max(y0, y1))
    var m = additive ? root.markedIds.slice() : []
    // A sweep that adds to a large selection scanned the whole of it for
    // every item it touched; the set says the same thing in one read.
    var seen = Store.numberMap()
    for (var s0 = 0; s0 < m.length; s0++) seen[m[s0]] = true
    for (var i = 0; i < ids.length; i++)
      if (seen[ids[i]] !== true) { seen[ids[i]] = true; m.push(ids[i]) }
    root.markedIds = m
    // Leave a cursor inside the marked set so the keyboard carries on from
    // where the rectangle finished rather than from wherever it last was.
    if (m.length === 0) root.selectedIndex = -1
    else if (root.selectedIndex < 0 || !root.isMarked(root.items.get(root.selectedIndex).iid))
      root.selectedIndex = Store.indexOfId(root.items, m[m.length - 1])
    root.editIndex = -1
    root.linkingFrom = -1; root.gluingFrom = -1
    root.repaintLinks()
    root.flash(m.length === 0 ? root.t("nothing marked") : root.tn("%1 marked", "%1 marked", m.length))
    root.focusKeys()
  }

  function clearMarks() {
    if (root.markedIds.length === 0) return false
    root.markedIds = []
    root.repaintLinks()
    return true
  }

  function togglePin() {
    if (!root.canEdit) return
    var n = root.selected()
    var unpin = n && n.ipinned
    var t = unpin ? [root.selectedIndex] : root.targets()
    if (t.length === 0) return
    root.pushUndo()
    for (var i = 0; i < t.length; i++) root.items.setProperty(t[i], "ipinned", !unpin)
    root.markedIds = []
    root.editIndex = -1
    root.linkingFrom = -1; root.gluingFrom = -1
    root.showPinned = false
    if (!unpin) root.selectedIndex = -1
    root.save()
    root.flash(unpin ? root.t("unpinned") : root.t("pinned as background · shift+p to select backgrounds"))
    root.focusKeys()
  }

  function togglePinnedSelection() {
    root.clearLink()
    root.showPinned = !root.showPinned
    root.markedIds = []
    root.selectedIndex = -1
    root.editIndex = -1
    root.linkingFrom = -1; root.gluingFrom = -1
    root.selectNext(1)
    root.focusKeys()
  }

  function selected() { return root.selectedIndex >= 0 ? root.items.get(root.selectedIndex) : null }

  function toWorldX(sx) { return (sx - root.camX) / root.zoom }
  function toWorldY(sy) { return (sy - root.camY) / root.zoom }
  function toScreenX(wx) { return wx * root.zoom + root.camX }
  function toScreenY(wy) { return wy * root.zoom + root.camY }

  // --------------------------------------------------------------------- undo
  function snapshot(existingLinks) {
    var links = existingLinks || Store.linkRows(root.links), bytes = 0
    for (let i = 0; i < links.length; i++)
      if (links[i].label) bytes += Store.utf8Bytes(links[i].label)
    return { items: Store.itemRows(root.items), links: links, nextId: root.nextId, labelBytes: bytes }
  }

  // The board held for redo can be bigger than the one just popped. Charge
  // both stacks every time, using each snapshot's cost measured once above.
  // Drop the farthest steps first and keep at least the immediate undo/redo.
  function keepSteps(undo, redo) {
    var bytes = 0, links = 0
    var steps = undo.concat(redo)
    for (let i = 0; i < steps.length; i++) {
      bytes += steps[i].labelBytes
      links += steps[i].links.length
    }
    while ((bytes > 8 * 1024 * 1024 || links > Store.MAX_LINKS * 10) && undo.length + redo.length > 1) {
      const old = undo.length >= redo.length ? undo.shift() : redo.shift()
      bytes -= old.labelBytes
      links -= old.links.length
    }
    root.doc.undoStack = undo
    root.doc.redoStack = redo
  }

  // An edit is starting: the board as it was goes on the undo stack.
  function pushUndo(existingLinks) {
    if (!root.boardLoaded) return
    if (root.doc.pointerOwner) root.doc.pointerOwner.finishPointerEdit(true)
    var s = root.doc.undoStack.slice()
    s.push(root.snapshot(existingLinks))
    // A snapshot holds the whole board, so depth has to give way as boards
    // grow: a hundred steps of three thousand items is twenty-four megabytes
    // held in the shell. A dense graph has more connectors than items.
    var largest = Math.max(1, root.items.count, root.links.count)
    var maxSteps = Math.min(100, Math.max(10, Math.floor(20000 / largest)))
    while (s.length > maxSteps) s.shift()
    root.keepSteps(s, [])   // a new edit drops the redo branch
  }

  property var pointerEdit: null

  // Reload is about to replace the models and undo stacks. Invalidate the
  // pending pointer result without restoring or saving over the incoming file.
  function discardPointerEdit() {
    var edit = root.pointerEdit
    root.pointerEdit = null
    root.guides = []
    if (edit && edit.doc.pointerOwner === root) edit.doc.pointerOwner = null
  }

  function beginPointerEdit() {
    if (root.doc.pointerOwner) root.doc.pointerOwner.finishPointerEdit(true)
    var beforeUndo = root.doc.undoStack, beforeRedo = root.doc.redoStack
    root.pushUndo()
    root.pointerEdit = { doc: root.doc, token: root.doc.loadSerial,
                         before: root.doc.undoStack[root.doc.undoStack.length - 1],
                         undo: beforeUndo, redo: beforeRedo }
    root.doc.pointerOwner = root
  }

  function finishPointerEdit(cancel) {
    var edit = root.pointerEdit
    root.pointerEdit = null
    root.guides = []
    if (!edit || edit.doc.pointerOwner !== root) return
    edit.doc.pointerOwner = null
    if (edit.doc !== root.doc || edit.token !== edit.doc.loadSerial) return
    if (cancel) {
      // Sync in place: rebuilding delegates inside their canceled handler
      // would destroy the item that is still releasing its pointer grab.
      Store.syncItems(root.items, edit.before.items)
      root.doc.undoStack = edit.undo
      root.doc.redoStack = edit.redo
      root.doc.edited(root)
      root.repaintLinks()
    } else root.save()
    // A preceding save may have completed while this gesture blocked its
    // follow-up write. Resume that accepted state even after cancellation.
    root.doc.flushSave()
  }

  function restore(snap) {
    if (!root.canEdit) return
    root.clearLink()
    root.markedIds = []
    Store.fillItems(root.items, snap.items)
    Store.fillLinks(root.links, root.items, snap.links)
    root.doc.nextId = snap.nextId
    if (root.selectedIndex >= root.items.count) root.selectedIndex = root.items.count - 1
    root.editIndex = -1
    root.linkingFrom = -1; root.gluingFrom = -1
    root.repaintLinks()
    // Rebuilding the model tears down every delegate, which drops keyboard
    // focus; without this a second undo never reaches the key handler.
    if (!root.library.showing) root.focusKeys()
  }

  function stepHistory(forward) {
    if (!root.canEdit) return
    var from = (forward ? root.doc.redoStack : root.doc.undoStack).slice()
    if (from.length === 0) return
    var to = (forward ? root.doc.undoStack : root.doc.redoStack).slice()
    to.push(root.snapshot())
    var target = from.pop()
    if (forward) root.keepSteps(to, from)
    else root.keepSteps(from, to)
    root.restore(target)
    root.save(true)
  }
  function undo() { root.stepHistory(false) }
  function redo() { root.stepHistory(true) }

  // -------------------------------------------------------------------- items
  // Build the complete item before publishing it to the model.
  // Paste supplies its content and final size; ordinary new items use defaults.
  function addItem(kind, wx, wy, content) {
    if (!root.canEdit) return
    // A board past the cap could not be opened again (Store.boardLimit), so
    // it is not built in the first place.
    if (root.items.count >= Store.MAX_ITEMS) { root.flash(root.tv(Store.FULL_ITEMS)); return }
    root.clearLink()
    root.showPinned = false
    root.markedIds = []
    root.pushUndo()
    var initial = content || {}
    var w = Store.clampSize(initial.width === undefined ? (kind === "note" ? 180 : 160) : initial.width)
    var h = Store.clampSize(initial.height === undefined ? (Store.isLine(kind) ? 60 : kind === "note" ? 140 : 110) : initial.height)
    var taken = Store.newIds(root.items, root.doc.nextId, 1)
    root.items.append(Object.assign({ iid: taken.ids[0], kind: kind }, Store.lineEndRoles({}), {
      ix: Store.clampCoord(wx - w / 2), iy: Store.clampCoord(wy - h / 2), iw: w, ih: h,
      itint: Store.TINTS[root.doc.nextColor % Store.TINTS.length],
      itext: initial.text || "", ipinned: false, isrc: initial.src || "", itexture: "plain"
    }, Store.noGlue(), initial.roles || {}))
    root.doc.nextId = taken.next
    root.doc.nextColor += 1
    root.selectedIndex = root.items.count - 1
    root.save()
    root.repaintLinks()
  }

  // A new item lands beside the selected one, so building a row is just
  // n, n, n without touching the mouse.
  function addRelative(kind) {
    var n = root.selected()
    if (n) root.addItem(kind, n.ix + n.iw + 120, n.iy + n.ih / 2)
    else root.addItem(kind, root.toWorldX(root.viewW / 2), root.toWorldY(root.viewH / 2))
    root.centerOnSelected()
    root.editSelected()
  }

  function removeItem(index) {
    if (!root.canEdit) return
    if (index < 0 || index >= root.items.count || root.items.get(index).ipinned) return
    root.removeAt([index])
  }

  function removeTargets() {
    if (!root.canEdit) return
    if (root.selectedLink) { root.removeLink(); return }
    root.removeAt(root.targets())
  }

  // The menu exposes common actions without needing to know their keys.
  property bool menuVisible: false
  property bool zoomMenuVisible: false
  // Which item the keyboard is on. Opening starts at the first, so the menu can
  // be walked without reaching for the mouse.
  property int menuIndex: 0

  function toggleMenu() {
    root.cancelLinkEdit()
    root.menuVisible = !root.menuVisible
    root.zoomMenuVisible = false
    root.menuIndex = 0
    root.focusKeys()
  }

  function moveMenu(step) {
    var n = Store.menuEntries(root.zoomMenuVisible).length
    root.menuIndex = ((root.menuIndex + step) % n + n) % n
  }

  // The dispatch lives here rather than in the toolbar, so a click and a
  // keystroke take the same path and the list can be tested without a scene.
  function runMenu(index) {
    var entry = Store.menuEntries(root.zoomMenuVisible)[index]
    if (!entry || typeof root[entry.run] !== "function") return
    var fromZoom = root.zoomMenuVisible
    if (!entry.keepOpen) root.closeMenu()
    if (entry.arg === undefined) root[entry.run]()
    else root[entry.run](entry.arg)
    if (fromZoom && !entry.keepOpen) root.focusKeys()
  }

  function closeMenu() {
    root.menuVisible = false
    root.zoomMenuVisible = false
    root.menuIndex = 0
  }

  function openZoomMenu() {
    root.zoomMenuVisible = true
    var percent = Math.round(root.zoom * 100)
    root.menuIndex = 1
    for (var i = 0; i < Store.ZOOM_LEVELS.length; i++) {
      if (Math.round(Store.ZOOM_LEVELS[i] * 100) === percent) {
        root.menuIndex = i + 1
        break
      }
    }
    root.focusKeys()
  }

  function backToMenu() {
    root.zoomMenuVisible = false
    root.menuIndex = Store.menuIndex("zoom")
  }

  function setZoom(level) { root.zoomCentre(level / root.zoom) }
  // The menu's Background: the canvas's family, on the pattern it has now.
  function chooseCanvasBackground() {
    root.beginPalette("all")
    root.openGroup("canvas")
    var current = root.showGrid ? root.canvasPattern : "Plain"
    for (var i = 0; i < root.paletteMatches.length; i++)
      if (root.paletteMatches[i].run === "setCanvasBackground" && root.paletteMatches[i].arg === current)
        root.paletteIndex = i
  }

  // Every pane wears the same background: it is a setting, not part of a board.
  function setCanvasBackground(pattern) {
    if (!root.workspace.setCanvasBackground(pattern)) return
    root.flash(root.t("Canvas pattern: %1", root.tv(pattern)))
  }
  function setCanvasColour(colour) {
    if (!root.workspace.setCanvasColour(colour)) return
    root.flash(root.t("Canvas colour: %1", root.tv(colour)))
  }

  function showHelp() { root.cancelLinkEdit(); root.helpVisible = true }

  function toggleHelp() { root.cancelLinkEdit(); root.helpVisible = !root.helpVisible }

  // ------------------------------------------------------------- the palette
  // Every command by name. The keys are fast once they are in your hands and
  // useless before that: a board you have not opened in a month is a list of
  // letters to remember, and one you have never opened is worse. `:` opens
  // this, typing narrows it, enter runs it — and what it runs is the function
  // the key runs, because both come out of the one table in BoardStore.
  property bool paletteVisible: false
  property string paletteQuery: ""
  property int paletteIndex: 0
  // "all" is every command. "selection" and "link" limit the list to
  // actions for the current item selection or the current connector.
  property string paletteScope: "all"
  // A family of commands the list is showing by itself, or "" for all of them.
  property string paletteGroup: ""

  // Reuse the connection rows as the query changes. The model scan runs
  // only while this group is open, never in the middle of loading a board.
  readonly property var connectionRows: root.paletteVisible && root.paletteGroup === "connections" && root.boardLoaded
    ? Store.connectionChoices(root.items, root.links, root.idAt(root.selectedIndex), root.tv) : []
  readonly property var paletteMatches: !root.paletteVisible ? []
    : root.paletteGroup === "connections" ? Store.filterConnections(root.connectionRows, root.paletteQuery)
    : root.paletteGroup === "versions" ? Store.versionChoices(root.doc.versions, root.paletteQuery, Date.now(), root.tv)
    : Store.matchCommands(root.paletteQuery, root.paletteScope, root.paletteGroup, root.tv, root.selectedLink)
  // What the list says when it is empty: nothing answers what was typed, or,
  // for versions, why there are none to show.
  readonly property string paletteEmpty: root.paletteGroup === "connections" && root.paletteQuery === "" ? root.t("no connectors on this item")
    : root.paletteGroup !== "versions" || root.paletteQuery !== "" ? root.t("nothing goes by that")
    : root.doc.versionsLoading ? root.t("looking…")
    : root.t("none yet · one is kept as the board is saved, at most every ten minutes")
  // How many rows the panel draws. The rest are still there to be typed at.
  readonly property int paletteRows: 9

  // The same panel, opened on the commands that act on what is selected. A
  // menu of actions rather than a second list to keep in step with the first:
  // it is the one table, filtered, dispatched the same way.
  function beginSelectionActions() {
    if (root.selectedLink) { root.beginPalette("link"); return }
    if (root.targets().length === 0 && !(root.selected() && root.selected().ipinned)) {
      root.flash(root.t("nothing selected · space marks the one under the cursor"))
      return
    }
    root.beginPalette("selection")
  }

  function beginPalette(scope) {
    if (!root.boardLoaded && !root.damaged) return
    root.paletteScope = scope === "link" || scope === "selection" ? scope : "all"
    // Inspecting a connector must not write a board or report an edit
    // to the pane looking at the same document.
    if (root.editIndex >= 0) root.stopEditing()
    root.cancelLinkEdit()
    root.menuVisible = false
    root.paletteVisible = true
    root.paletteGroup = ""
    root.paletteQuery = ""
    root.paletteIndex = 0
    root.focusKeys()
  }

  function endPalette() {
    root.paletteVisible = false
    root.paletteGroup = ""
    root.paletteQuery = ""
    root.paletteIndex = 0
  }

  // A family by itself: what its entry opens in the list. Backspace with
  // nothing typed goes back to every command.
  function openGroup(group) {
    if (Store.groupTitle(group) === "") return
    if (group === "connections" && !root.commandReady("connections")) {
      root.flash(root.commandExcuse("connections"))
      return
    }
    if (!root.paletteVisible) root.beginPalette("all")
    if (!root.paletteVisible) return
    if (group === "versions") root.doc.listVersions()
    root.paletteGroup = group
    root.paletteQuery = ""
    root.paletteIndex = 0
  }
  // Going back to an earlier version. The document does it, since two panes
  // on one board are going back together.
  function restoreVersion(name) { root.doc.restoreVersion(name) }
  function leaveGroup() {
    root.paletteGroup = ""
    root.paletteQuery = ""
    root.paletteIndex = 0
  }

  // One way for the query to change, whether it came from the field in the
  // panel, a test, or the screenshot harness. The cursor goes back to the top,
  // because the row it was on now means something else.
  function setPaletteQuery(text) {
    if (text === root.paletteQuery) return
    root.paletteQuery = text
    root.paletteIndex = 0
  }

  function movePalette(step) {
    var n = root.paletteMatches.length
    if (n === 0) return
    root.paletteIndex = ((root.paletteIndex + step) % n + n) % n
  }

  // Whether a command can do anything at this moment. Every one of these
  // functions already refuses politely on its own, but a command run from a
  // list that then appears to do nothing teaches the wrong thing about it.
  function commandReady(needs) {
    if (needs === "connections") return root.boardLoaded && root.selected() !== null
    if (needs === "link") return root.canEdit && !!root.selectedLink
    if (needs === "conflict") return root.diskChanged
    if (needs === "edit") return root.canEdit
    if (!root.canEdit) return needs === ""
    if (needs === "texture") return root.textureTargets().length > 0
    if (needs === "target") return root.targets().length > 0
    // A background under the cursor counts: which one is on top, and whether
    // it stays a background at all, are questions about it.
    if (needs === "item") return root.targets().length > 0 || (root.selected() !== null && root.selected().ipinned)
    if (needs === "group") return root.targets().length >= 2
    return true
  }

  function commandExcuse(needs) {
    if (needs === "connections" && root.boardLoaded) return root.t("select an item")
    if (needs === "conflict") return root.t("this board has not changed underneath you")
    if (!root.canEdit) return root.damaged ? root.t("this board is read-only") : root.t("the board is not ready yet")
    if (needs === "link") return root.t("select a connector")
    if (needs === "group") return root.t("mark two or more")
    if (needs === "texture") return root.t("select a note or shape")
    if (needs === "target" || needs === "item") return root.t("nothing is selected")
    return root.t("not now")
  }

  function runPaletteChoice() {
    var choice = root.paletteMatches[root.paletteIndex]
    if (!choice) { root.flash(root.paletteQuery === "" ? root.t("no commands") : root.t("no command goes by that")); return }
    // A family's entry opens the family here, whatever its key does: `g`
    // still waits for a second key, and the list names the answers instead.
    if (choice.opens) { root.openGroup(choice.opens); return }
    root.endPalette()
    if (choice.run === "selectLink") { root.selectLink(choice.from, choice.to); return }
    // A version is not a command in the table: it is run as what it is.
    if (choice.run === "restoreVersion") {
      if (root.commandReady(choice.needs)) root.restoreVersion(choice.arg)
      else root.flash(root.t("%1 · %2", root.t("Earlier versions"), root.commandExcuse(choice.needs)))
      return
    }
    root.runCommand(choice.name)
  }

  // The one dispatch. A name that is not in the table runs nothing, and a
  // function the table names but the controller does not have would be a
  // mistake in the table — which tests/contract.js refuses to let ship.
  function runCommand(name) {
    var command = Store.commandByName(name)
    if (!command || typeof root[command.run] !== "function") return
    if (!root.commandReady(command.needs)) {
      root.flash(root.t("%1 · %2", root.tv(command.name), root.commandExcuse(command.needs)))
      return
    }
    if (command.arg === undefined) root[command.run]()
    else root[command.run](command.arg)
  }

  // A click on a hint in the header: what its key does, through the same
  // dispatch, so a click on something not ready yet says why, as the key does.
  function runHint(word) {
    if (word === "close") { root.back(); return }
    var name = Store.hintCommand(word)
    if (name !== "") root.runCommand(name)
  }

  // Finding is navigation, not editing, so it works on a board that cannot be
  // written to as well as one that can.
  property bool finding: false
  property string findQuery: ""
  property int findCount: 0
  // One read for the whole board rather than a query test per item: while this
  // is true, anything that does not match recedes.
  readonly property bool findDimming: root.finding && root.findQuery !== ""
  // Lowered once per keystroke rather than once per item per keystroke:
  // matchesFind is a binding on every delegate.
  readonly property string findNeedle: root.findQuery.toLowerCase()

  function beginFind() {
    if (root.items.count === 0) { root.flash(root.t("nothing on this board to find yet")); return }
    root.clearLink()
    root.showPinned = false
    root.stopEditing()
    root.finding = true
    root.findQuery = ""
    root.findCount = 0
  }

  function endFind() {
    root.finding = false
    root.findQuery = ""
    root.findCount = 0
  }

  // One way for the query to change, whether it came from the field on the
  // board, a test, or the screenshot harness — so what is exercised without a
  // scene is what typing into it does.
  function setFindQuery(text) {
    if (text === root.findQuery) return
    root.findQuery = text
    root.refreshFind()
  }

  // The board follows the typing: the first match is selected and centred as
  // the query narrows, so you see where you are going before pressing Enter.
  function refreshFind() {
    var m = Store.findMatches(root.items, root.findQuery)
    root.findCount = m.length
    if (m.length === 0) return
    root.selectedIndex = m[0]
    root.centerOnSelected()
  }

  function nextMatch() {
    var m = Store.findMatches(root.items, root.findQuery)
    root.findCount = m.length
    if (m.length === 0) { root.flash(root.findQuery === "" ? root.t("type something to find") : root.t("no match")); return }
    var at = -1
    for (var i = 0; i < m.length; i++) if (m[i] === root.selectedIndex) { at = i; break }
    root.selectedIndex = m[(at + 1) % m.length]
    root.centerOnSelected()
  }

  // Asked per item, so it takes the text it already has rather than scanning
  // the model once for every note on the board.
  function matchesFind(text) {
    if (!root.findDimming || typeof text !== "string") return false
    return text.toLowerCase().indexOf(root.findNeedle) >= 0
  }

  // Arranging is a two-key command: g, then which edge. A mode rather than six
  // more bindings, because the second key is a direction the hands already know
  // and the footer can say what the choices are while it waits.
  property bool arranging: false

  function beginArrange() {
    if (!root.canEdit) return
    if (root.targets().length < 2) { root.flash(root.t("mark two or more items to arrange them")); return }
    root.arranging = true
  }

  function cancelArrange() { root.arranging = false }

  function alignTargets(edge) {
    root.arranging = false
    if (!root.canEdit) return
    var moves = Store.alignMoves(root.items, Store.placedByHand(root.items, root.targets()), edge)
    if (moves.length === 0) { root.flash(root.t("already aligned")); return }
    root.applyMoves(moves)
    root.flash(root.tn("aligned %1 item", "aligned %1 items", moves.length))
  }

  function spreadTargets(axis) {
    root.arranging = false
    if (!root.canEdit) return
    var t = Store.placedByHand(root.items, root.targets())
    if (t.length < 3) { root.flash(root.t("mark three or more items to spread them")); return }
    var moves = Store.spreadMoves(root.items, t, axis)
    if (moves.length === 0) { root.flash(root.t("already evenly spaced")); return }
    root.applyMoves(moves)
    root.flash(root.tn("spread %1 item", "spread %1 items", moves.length))
  }

  function applyMoves(moves) {
    root.pushUndo()
    var moved = []
    for (var i = 0; i < moves.length; i++) {
      root.items.setProperty(moves[i].index, "ix", moves[i].x)
      root.items.setProperty(moves[i].index, "iy", moves[i].y)
      moved.push(moves[i].index)
    }
    // Lined up or spread as one, what was marked together stays glued
    // together, whichever of it had to move.
    Store.unglueMoved(root.items, moved, root.targets())
    Store.followGlue(root.items)
    root.save()
    root.repaintLinks()
  }

  // A copy lands offset from its original rather than on top of it, and becomes
  // the selection, so duplicating then pushing it somewhere is two commands
  // instead of four.
  function duplicateTargets() {
    if (!root.canEdit) return
    var t = root.targets()
    if (t.length === 0) return
    // targets() comes back descending; copying in board order keeps the copies
    // stacked the way the originals were.
    var ordered = t.slice().sort(function (a, b) { return a - b })
    // All of it or none of it: half a duplicate is not what was asked for, and
    // a board past the cap could not be opened again (Store.boardLimit).
    var copying = Store.numberMap()
    for (var c = 0; c < ordered.length; c++) copying[root.items.get(ordered[c]).iid] = true
    var joined = Store.linkRows(root.links)
    var joining = joined.filter(function (l) { return copying[l.from] && copying[l.to] })
    if (root.items.count + ordered.length > Store.MAX_ITEMS) { root.flash(root.tv(Store.FULL_ITEMS)); return }
    if (root.links.count + joining.length > Store.MAX_LINKS) { root.flash(root.tv(Store.FULL_LINKS)); return }
    if (joining.length && Store.linkLabelLimit(joined.concat(joining))) {
      root.flash(root.t("Too much connector text · shorten a label first"))
      return
    }
    root.pushUndo(joined)
    var fresh = []
    var byOriginal = Store.numberMap()
    var taken = Store.newIds(root.items, root.doc.nextId, ordered.length)
    root.doc.nextId = taken.next
    // Every copy's id first, so a copied line can glue to the copy of an
    // item that comes after it.
    for (var o = 0; o < ordered.length; o++) byOriginal[root.items.get(ordered[o]).iid] = taken.ids[o]
    for (var i = 0; i < ordered.length; i++) {
      var n = root.items.get(ordered[i])
      var id = taken.ids[i]
      // An image copy points at the same file: the picture is shared by every
      // board already, and duplicating one should not duplicate megabytes.
      root.items.append(Object.assign({ iid: id, kind: n.kind }, Store.lineEndRoles(Store.lineEnds(n)), {
        ix: Store.clampCoord(n.ix + Store.DUPLICATE_OFFSET), iy: Store.clampCoord(n.iy + Store.DUPLICATE_OFFSET),
        iw: n.iw, ih: n.ih, itint: n.itint, itext: n.itext, ipinned: false, isrc: n.isrc, itexture: Store.normalizeTexture(n.itexture)
      }, Store.copiedGlue(n, byOriginal)))
      fresh.push(id)
    }
    // A connector is copied only when both of its ends were: half of one would
    // have to guess which original it still joins.
    for (let j = 0; j < joining.length; j++) {
      const link = joining[j]
      root.links.append({ lfrom: byOriginal[link.from], lto: byOriginal[link.to], llabel: link.label || "" })
    }
    root.markedIds = fresh.length > 1 ? fresh : []
    root.selectedIndex = root.items.count - 1
    root.save()
    root.repaintLinks()
    root.flash(root.tn("Duplicated", "Duplicated %1 items", fresh.length))
  }

  // Indices must arrive descending: removing one shifts every index after it.
  function removeAt(indices) {
    if (indices.length === 0) return
    root.clearLink()
    root.pushUndo()
    // A line glued to something deleted stays where it is, unglued.
    Store.unglueFrom(root.items, indices)
    var gone = Store.numberMap()
    for (var k = 0; k < indices.length; k++) {
      gone[root.items.get(indices[k]).iid] = true
      root.items.remove(indices[k])
    }
    // Connectors cannot outlive either end: one pass over links for any bulk delete.
    for (var j = root.links.count - 1; j >= 0; j--) {
      var l = root.links.get(j)
      if (gone[l.lfrom] || gone[l.lto]) root.links.remove(j)
    }
    root.markedIds = []
    if (root.selectedIndex >= root.items.count) root.selectedIndex = root.items.count - 1
    root.save(true)
    root.repaintLinks()
    root.flash(root.tn("deleted · u to undo", "%1 deleted · u to undo", indices.length))
    if (!root.library.showing) root.focusKeys()
  }

  // The cursor item decides the next value and the rest follow it, so a mixed
  // selection lands on one colour rather than each cycling from its own.
  // Which item is drawn over which. The order of the model is the order they
  // are painted in, so this moves rows and nothing else: an item keeps its id,
  // its connectors and whether it is pinned — backgrounds are a layer of their
  // own and stay one, so this changes the order within that layer rather than
  // taking anything out of it.
  function layerTargets(where) {
    if (!root.canEdit) return
    // A background under the cursor is its own target, the way unpinning
    // treats it: targets() leaves backgrounds out of the commands that act on
    // the working canvas, and which background is on top is still a question.
    var here = root.selected()
    var t = here && here.ipinned ? [root.selectedIndex] : root.targets()
    if (t.length === 0) { root.flash(root.t("nothing selected to move")); return }
    var moves = Store.layerMoves(root.items.count, t, where)
    if (moves.length === 0) {
      root.flash(where === "front" || where === "forward" ? root.t("already at the front") : root.t("already at the back"))
      return
    }
    root.pushUndo()
    // The cursor follows its item rather than its position, which is about to
    // be somebody else's.
    var cursor = root.selectedIndex >= 0 ? root.items.get(root.selectedIndex).iid : -1
    for (var i = 0; i < moves.length; i++) root.items.move(moves[i].from, moves[i].to, 1)
    if (cursor >= 0) root.selectedIndex = Store.indexOfId(root.items, cursor)
    root.save()
    root.repaintLinks()
  }

  function recolorItem() {
    if (!root.canEdit) return
    var n = root.selected()
    var t = root.targets()
    if (!n || t.length === 0) return
    root.pushUndo()
    var next = Store.cycle(Store.TINTS, n.itint)
    for (var i = 0; i < t.length; i++) root.items.setProperty(t[i], "itint", next)
    root.save()
  }

  function textureTargets() {
    var here = root.selected()
    var targets = here && here.ipinned ? [root.selectedIndex] : root.targets()
    // A picture and a line take no texture.
    return targets.filter(function (at) { return Store.SHAPE_KINDS.indexOf(root.items.get(at).kind) >= 0 })
  }

  function setTexture(texture) {
    if (!root.canEdit || Store.TEXTURES.indexOf(texture) < 0) return
    var targets = root.textureTargets()
    var changed = targets.filter(function (at) { return Store.normalizeTexture(root.items.get(at).itexture) !== texture })
    if (changed.length === 0) { root.flash(targets.length ? root.t("texture already %1", root.tv(texture)) : root.t("select a note or shape")); return }
    root.pushUndo()
    for (var i = 0; i < changed.length; i++) root.items.setProperty(changed[i], "itexture", texture)
    root.save()
    root.flash(root.tn("texture: %2 · %1 item · u to undo", "texture: %2 · %1 items · u to undo", changed.length, root.tv(texture)))
  }

  function cycleKind() {
    if (!root.canEdit) return
    var n = root.selected()
    var t = root.targets()
    if (!n || t.length === 0) return
    // Turning an image into a box would drop the picture with no way back, so
    // it keeps its shape and takes the rest of the selection with it.
    if (n.kind === "image") { root.flash(root.t("an image keeps its shape")); return }
    root.pushUndo()
    // A shape cycles through shapes and a line through lines; the rest of the
    // selection changes only when it is the same sort of thing.
    var family = Store.isLine(n.kind) ? Store.LINE_KINDS : Store.SHAPE_KINDS
    var next = Store.cycle(family, n.kind)
    for (var i = 0; i < t.length; i++)
      if (family.indexOf(root.items.get(t[i]).kind) >= 0) root.items.setProperty(t[i], "kind", next)
    root.save()
  }

  // ------------------------------------------------------------------ linking
  function linkValue(at) {
    var link = root.links.get(at)
    return { from: link.lfrom, to: link.lto, label: link.llabel || "" }
  }

  function selectLink(from, to) {
    if (!root.boardLoaded) return
    var at = Store.linkAt(root.links, from, to).at
    if (at < 0) return
    if (!root.selectedLink) root.returnItemId = root.idAt(root.selectedIndex)
    root.cancelLinkEdit()
    root.markedIds = []
    root.editIndex = -1
    root.selectedIndex = -1
    root.linkingFrom = -1
    root.gluingFrom = -1
    root.showPinned = false
    root.arranging = false
    root.statusText = ""
    root.selectedLink = root.linkValue(at)
    root.focusKeys()
  }

  function clearLink() {
    if (!root.selectedLink) return
    root.cancelLinkEdit()
    root.selectedLink = null
    root.returnItemId = -1
  }

  // Escape returns to the previous item, if any. Navigation needs a
  // starting point even when the connector was picked on an empty canvas.
  function leaveLink(navigating) {
    if (!root.selectedLink) return
    var at = Store.indexOfId(root.items, root.returnItemId)
    if (at < 0 && navigating) at = Store.indexOfId(root.items, root.selectedLink.from)
    root.clearLink()
    root.showPinned = at >= 0 && root.items.get(at).ipinned === true
    root.selectedIndex = at
  }

  function selectedLinkIndex() {
    var link = root.selectedLink
    if (!link) return -1
    var at = Store.linkAt(root.links, link.from, link.to).at
    if (at < 0) root.clearLink()
    return at
  }

  function beginLinkEdit() {
    if (!root.canEdit || root.editingLink || root.selectedLinkIndex() < 0) return
    root.closeMenu()
    root.editingLink = true
  }

  function cancelLinkEdit() { root.editingLink = false }

  function commitLinkEdit(text) {
    if (!root.editingLink) return
    root.cancelLinkEdit()
    if (!root.canEdit || typeof text !== "string") return
    var at = root.selectedLinkIndex()
    if (at < 0) return
    if (text.length > Store.MAX_LINK_LABEL_LENGTH) {
      root.flash(root.t("A connector label can hold up to %1 characters", Store.MAX_LINK_LABEL_LENGTH))
      return
    }
    var label = Store.linkLabel(text)
    if (label === (root.links.get(at).llabel || "")) return
    // Validate before touching the model or the undo/redo stacks. Keep the
    // old rows for the undo step so a large model is read just once.
    var rows = Store.linkRows(root.links), proposed = rows.slice()
    proposed[at] = { label: label }
    if (Store.linkLabelLimit(proposed)) {
      root.flash(root.t("Too much connector text · shorten a label first"))
      return
    }
    root.pushUndo(rows)
    root.links.setProperty(at, "llabel", label)
    root.selectedLink = root.linkValue(at)
    root.save()
  }

  function reverseLink() {
    if (!root.canEdit) return
    var at = root.selectedLinkIndex()
    if (at < 0) return
    root.cancelLinkEdit()
    var link = root.linkValue(at)
    root.pushUndo()
    root.links.setProperty(at, "lfrom", link.to)
    root.links.setProperty(at, "lto", link.from)
    root.selectedLink = root.linkValue(at)
    root.save()
  }

  function removeLink() {
    if (!root.canEdit) return
    var at = root.selectedLinkIndex()
    if (at < 0) return
    root.clearLink()
    root.pushUndo()
    root.links.remove(at)
    root.save(true)
    root.flash(root.t("connector removed · u to undo"))
  }

  function toggleLinking() {
    if (root.selected() && root.selected().ipinned) return
    var n = root.selected()
    if (!n) return
    if (root.linkingFrom < 0) {
      root.gluingFrom = -1
      root.linkingFrom = n.iid
      // Whatever the line was saying is about the last thing that finished,
      // not about the one starting now. The order below the header already
      // keeps it from covering the outcome while this runs; dropping it here
      // is so it cannot come back out from under it afterwards either.
      root.statusText = ""
      root.repaintLinks()
      return
    }
    if (n.iid !== root.linkingFrom) root.addLink(root.linkingFrom, n.iid)
    root.linkingFrom = -1; root.gluingFrom = -1
    root.repaintLinks()
  }

  // z glues, the way x connects: on a shape or a line it holds that as the
  // first item, and pressed again on the item the keyboard has moved to it
  // does what gluePlan says for the pair. Two shapes get an arrow joining
  // them; a shape and a line, either way round, get one end of the line glued
  // to the shape; a shape and itself get an arrow beside it, glued at the
  // tail. With nothing selected it makes a free arrow, as it always has. The
  // keyboard stays on the second item, so z again carries on from there.
  function glueKey() {
    var n = root.selected()
    if (!n) { root.gluingFrom = -1; root.addRelative("arrow"); return }
    if (!root.canEdit || n.ipinned) return
    // What it held was deleted since: this press starts afresh.
    if (root.gluingFrom >= 0 && Store.indexOfId(root.items, root.gluingFrom) < 0) root.gluingFrom = -1
    if (root.gluingFrom < 0) {
      root.linkingFrom = -1
      root.gluingFrom = n.iid
      root.statusText = ""
      root.repaintLinks()
      return
    }
    var from = Store.indexOfId(root.items, root.gluingFrom), to = root.selectedIndex
    root.gluingFrom = -1
    var plan = Store.gluePlan(root.items, from, to)
    // A new arrow goes in whole, glued, in the one step that adds it: the
    // save addItem asks for must not find it half made.
    if (plan.outcome === "join" || plan.outcome === "beside") {
      var keep = root.items.get(to).iid, before = root.items.count
      root.addItem("arrow", 0, 0, { roles: Store.planRoles(plan) })
      if (root.items.count === before) return
      if (plan.outcome === "join") {
        root.selectedIndex = Store.indexOfId(root.items, keep)
        root.flash(root.t("joined with an arrow"))
      } else root.centerOnSelected()
      root.repaintLinks()
      return
    } else if (plan.outcome === "attach") {
      root.pushUndo()
      var values = Store.planRoles(plan)
      for (var key in values) root.items.setProperty(plan.line, key, values[key])
      root.flash(root.t("arrow glued"))
    } else if (plan.outcome === "already") {
      root.flash(root.t("this arrow is glued here already"))
      root.repaintLinks()
      return
    } else if (plan.outcome === "far" || plan.outcome === "touching") {
      root.flash(root.tv(Store.GLUE_HINTS[plan.outcome]))
      root.repaintLinks()
      return
    } else {
      root.flash(root.t("z glues an arrow to a shape, or joins two shapes"))
      root.repaintLinks()
      return
    }
    root.save()
    root.repaintLinks()
  }

  // Z lets go: what is marked, or the item the keyboard is on. An arrow lets
  // go of both its ends and stays where it is; a shape lets go of every arrow
  // glued to it, whose other ends hold on.
  function unglueTargets() {
    if (!root.canEdit) return
    var t = root.targets()
    if (t.length === 0) return
    var ends = Store.unglueAll(root.items, t, false)
    if (ends === 0) { root.flash(root.t("nothing glued here")); return }
    root.pushUndo()
    Store.unglueAll(root.items, t, true)
    root.gluingFrom = -1
    root.save()
    root.repaintLinks()
    root.flash(root.tn("let go of %1 end · u to undo", "let go of %1 ends · u to undo", ends))
  }

  // Connectors point somewhere: an arrow carries a meaning a plain line
  // cannot. Only one runs between any pair, so drawing the same pair again
  // either turns it round or takes it away.
  function addLink(a, b) {
    if (!root.canEdit) return
    // The same question the hint asked while the far end was being chosen, so
    // what happens here is what the board said was about to happen.
    var found = Store.linkAt(root.links, a, b)
    if (found.outcome === "none") return
    // Taking one away or turning one round is always possible; adding one is
    // not, past the cap (Store.MAX_LINKS).
    if (found.outcome !== "remove" && found.outcome !== "reverse" && root.links.count >= Store.MAX_LINKS) {
      root.flash(root.tv(Store.FULL_LINKS))
      return
    }
    root.pushUndo()
    if (found.outcome === "remove") {
      root.links.remove(found.at)
      root.save(true)
      root.repaintLinks()
      root.flash(root.t("connector removed · u to undo"))
      return
    }
    if (found.outcome === "reverse") {
      root.links.setProperty(found.at, "lfrom", a)
      root.links.setProperty(found.at, "lto", b)
      root.save()
      root.repaintLinks()
      return
    }
    root.links.append({ lfrom: a, lto: b, llabel: "" })
    root.save()
    root.repaintLinks()
  }

  function unlinkSelected() {
    if (root.selected() && root.selected().ipinned) return
    if (!root.canEdit) return
    var n = root.selected()
    if (!n) return
    var removed = false
    for (var j = root.links.count - 1; j >= 0; j--) {
      var l = root.links.get(j)
      if (l.lfrom === n.iid || l.lto === n.iid) {
        if (!removed) { root.pushUndo(); removed = true }
        root.links.remove(j)
      }
    }
    if (removed) { root.save(true); root.repaintLinks(); root.flash(root.t("connectors removed · u to undo")) }
  }

  // --------------------------------------------------------------- navigation
  function pointerSelect(index, additive) {
    root.clearLink()
    // Choosing the far end of a connector by clicking it: the near end is
    // held, as moving to it with the keys holds it, until x joins them or
    // escape lets go. A background is not something to join.
    var source = root.linkingFrom, glueSource = root.gluingFrom
    if ((source >= 0 || glueSource >= 0) && root.items.get(index).ipinned) return
    if (additive && !root.items.get(index).ipinned) {
      if (root.markedIds.length === 0 && root.selectedIndex >= 0 && root.selectedIndex !== index
          && !root.items.get(root.selectedIndex).ipinned) root.markedIds = [root.items.get(root.selectedIndex).iid]
      root.selectedIndex = index
      root.toggleMark()
    } else if (root.isMarked(root.items.get(index).iid)) {
      root.selectedIndex = index
    } else root.selectOnly(index)
    root.editIndex = -1
    root.linkingFrom = source
    root.gluingFrom = glueSource
    root.repaintLinks()
    root.focusKeys()
  }

  // `magnetic` is a pointer drag that lines up with other items when it comes
  // near. The pointer's whole travel since the drag began is what is snapped,
  // not each step of it, so an item lets go again once the pointer is pulled
  // past the pull, rather than creeping.
  function moveTargets(dx, dy, magnetic) {
    if (!root.canEdit) return
    var t = root.targets()
    var model = root.items
    if (magnetic && root.pointerEdit && t.length > 0) {
      var edit = root.pointerEdit
      if (!edit.drag) edit.drag = { x0: model.get(t[0]).ix, y0: model.get(t[0]).iy, box: Store.groupAlignBox(model, t) }
      var curX = model.get(t[0]).ix - edit.drag.x0, curY = model.get(t[0]).iy - edit.drag.y0
      var want = Store.magneticMove(model, t, edit.drag.box, curX + dx, curY + dy, 8 / root.zoom)
      dx = want.dx - curX
      dy = want.dy - curY
      root.guides = want.guides
    } else if (root.guides.length > 0) root.guides = []
    var move = Store.boundedMove(model, t, dx, dy)
    root.batching = true
    try {
      for (var i = 0; i < t.length; i++) {
        var n = model.get(t[i])
        model.setProperty(t[i], "ix", n.ix + move.dx)
        model.setProperty(t[i], "iy", n.iy + move.dy)
      }
      // A line moved without what it is glued to comes away from it; a line
      // glued to something that moved goes with it.
      if (move.dx !== 0 || move.dy !== 0) {
        Store.unglueMoved(model, t)
        Store.followGlue(model)
      }
    } finally { root.batching = false }
    root.repaintLinks()
  }

  function resizeTargets(dx, dy) {
    if (!root.canEdit) return
    var t = root.targets()
    var model = root.items
    root.batching = true
    try {
      for (var i = 0; i < t.length; i++) {
        var n = model.get(t[i])
        model.setProperty(t[i], "iw", Store.clampSize(n.iw + dx))
        model.setProperty(t[i], "ih", Store.clampSize(n.ih + dy))
      }
      Store.followGlue(model)
    } finally { root.batching = false }
    root.repaintLinks()
  }

  function selectOnly(index) {
    root.clearLink()
    root.markedIds = []
    root.selectedIndex = index
    root.editIndex = -1
    root.linkingFrom = -1; root.gluingFrom = -1
    root.repaintLinks()
  }

  function move(dx, dy, carry) {
    if (carry) return root.nudgeSelected(dx, dy)
    if (root.selectedLink) root.leaveLink(true)
    if (root.selectedIndex < 0) return root.panBy(-dx * 120, -dy * 120)
    var next = Store.nearest(root.items, root.selectedIndex, dx, dy, root.showPinned)
    if (next >= 0) root.selectedIndex = next
    root.centerOnSelected()
    root.repaintLinks()
  }

  function selectNext(stepBy) {
    if (root.selectedLink) root.leaveLink(true)
    if (root.items.count === 0) return
    var start = root.selectedIndex
    if (start < 0) start = stepBy > 0 ? -1 : 0
    var found = -1
    for (var i = 1; i <= root.items.count; i++) {
      var at = ((start + stepBy * i) % root.items.count + root.items.count) % root.items.count
      if ((root.items.get(at).ipinned === true) === root.showPinned) { found = at; break }
    }
    root.selectedIndex = found
    root.centerOnSelected()
    root.repaintLinks()
  }

  function nudgeSelected(dx, dy) {
    if (!root.canEdit) return
    var t = root.targets()
    if (t.length === 0) return
    // Nothing to record when they are already as far as an item can go.
    var move = Store.boundedMove(root.items, t, dx * root.worldStep, dy * root.worldStep)
    if (move.dx === 0 && move.dy === 0) return
    root.pushUndo()
    root.moveTargets(dx * root.worldStep, dy * root.worldStep)
    root.centerOnSelected()
    // Scheduled rather than written: a held key is one move, written once.
    root.scheduleSave()
  }

  // Resize from the bottom-right, the same corner the mouse grip pulls, so the
  // item's top-left stays where you put it.
  function resizeSelected(dx, dy) {
    if (!root.canEdit) return
    var t = root.targets()
    if (t.length === 0) return
    // Nothing to record when every one of them is already as small, or as
    // large, as an item can be.
    var moved = false
    for (var i = 0; i < t.length; i++) {
      var n = root.items.get(t[i])
      if (Store.clampSize(n.iw + dx * root.worldStep) !== n.iw) { moved = true; break }
      if (Store.clampSize(n.ih + dy * root.worldStep) !== n.ih) { moved = true; break }
    }
    if (!moved) return
    root.pushUndo()
    root.resizeTargets(dx * root.worldStep, dy * root.worldStep)
    root.centerOnSelected()
    root.scheduleSave()
  }

  // The one line the keyboard would aim, or -1. Stretching a line's box keeps
  // its slope, so a line made with t stayed level until the mouse moved an
  // end. With a single line in hand, ctrl+hjkl moves its head instead.
  function lineInHand() {
    var t = root.targets()
    return t.length === 1 && Store.isLine(root.items.get(t[0]).kind) ? t[0] : -1
  }

  // One end moves a step; the other stays where it is, as when dragging.
  // end 0 is the tail, 1 the head (where an arrow points).
  function moveLineEnd(end, dx, dy) {
    if (!root.canEdit) return
    var at = root.lineInHand()
    if (at < 0) return
    var n = root.items.get(at), from = Store.lineEndPoint(n, end)
    // Stepped onto an item, the end glues to its outline, as when dropped.
    var values = Store.placeLineEnd(root.items, at, end,
                                    from.x + dx * root.worldStep, from.y + dy * root.worldStep, 0).values
    var changed = false
    for (var role in values) if (Math.abs(values[role] - (n[role] || 0)) > 1e-9) { changed = true; break }
    if (!changed) return
    root.pushUndo()
    for (var key in values) root.items.setProperty(at, key, values[key])
    root.centerOnSelected()
    root.repaintLinks()
    root.scheduleSave()
  }

  // Keep the selection visible without moving a comfortably framed view.
  function centerOnSelected() {
    var n = root.selected()
    if (!n) return
    var m = 60
    var topInset = root.activeBoard ? root.activeBoard.canvasTop + 24 : m
    var sx = root.toScreenX(n.ix), sy = root.toScreenY(n.iy)
    var sw = n.iw * root.zoom, sh = n.ih * root.zoom
    var dx = sx < m ? m - sx : (sx + sw > root.viewW - m ? (root.viewW - m) - (sx + sw) : 0)
    var dy = sy < topInset ? topInset - sy : (sy + sh > root.viewH - m ? (root.viewH - m) - (sy + sh) : 0)
    if (dx !== 0 || dy !== 0) root.panBy(dx, dy)
  }

  // The board moves what it has drawn rather than drawing it again, where it
  // can (Board.panned).
  function panBy(dx, dy) {
    root.camX += dx
    root.camY += dy
    if (root.activeBoard) root.activeBoard.panned()
  }

  function zoomAt(sx, sy, factor) {
    var next = Math.max(0.2, Math.min(4, root.zoom * factor))
    if (next === root.zoom) return
    // Keep the point under the cursor pinned while the scale changes.
    var wx = root.toWorldX(sx), wy = root.toWorldY(sy)
    root.zoom = next
    root.camX = sx - wx * root.zoom
    root.camY = sy - wy * root.zoom
    root.repaintGrid()
    root.repaintLinks()
  }

  function zoomCentre(factor) { root.zoomAt(root.viewW / 2, root.viewH / 2, factor) }

  // A board opens, and `0` goes back to it, at 100% with the top-left of what
  // is on it just inside the window: clear of the header and the line under
  // it, which are laid over the canvas. It used to put the world's origin at
  // the window's corner, and a board's first row sat under the header.
  //
  // The header is measured on the surface, and a board loads when the shell
  // starts, long before anyone opens it. So a view set with no surface to
  // measure is set again when one arrives — and only then, so switching
  // between fullscreen and windowed keeps your place.
  function resetView() {
    var m = 24
    var b = Store.bounds(root.items)
    root.zoom = 1
    root.camX = m - (b ? b.minX : 0)
    root.camY = (root.activeBoard ? root.activeBoard.canvasTop : 0) + m - (b ? b.minY : 0)
    root.framePending = !root.activeBoard
    root.repaintGrid()
    root.repaintLinks()
  }

  // Centre on everything, so a board is never lost off-screen after a big pan.
  function fitToItems() {
    var b = Store.bounds(root.items)
    if (!b) return root.resetView()
    var pad = 80
    var w = (b.maxX - b.minX) + pad * 2
    var h = (b.maxY - b.minY) + pad * 2
    var top = root.activeBoard ? root.activeBoard.canvasTop : 0
    root.zoom = Math.max(0.2, Math.min(1, Math.min(root.viewW / w, Math.max(100, root.viewH - top) / h)))
    root.camX = root.viewW / 2 - ((b.minX + b.maxX) / 2) * root.zoom
    root.camY = (top + root.viewH) / 2 - ((b.minY + b.maxY) / 2) * root.zoom
    root.repaintGrid()
    root.repaintLinks()
  }

  // -------------------------------------------------------------------- modes
  function editSelected() {
    if (root.selectedLink) { root.beginLinkEdit(); return }
    var item = root.selected()
    if (!root.canEdit || !item || item.ipinned || item.kind === "image" || Store.isLine(item.kind)) return
    if (Store.tooManyTabs(item.itext)) { root.flash(root.t("Too many tabs on one line to edit here")); return }
    root.pushUndo()
    root.editIndex = root.selectedIndex
  }

  function stopEditing() {
    var wasEditing = root.editIndex >= 0
    root.cancelLinkEdit()
    root.editIndex = -1
    root.focusKeys()
    if (wasEditing) root.save()
  }

  function toggleWindowMode() { root.cancelLinkEdit(); root.workspace.toggleWindowMode() }

  // Escape unwinds one layer at a time rather than closing outright.
  function back() {
    if (root.pointerEdit) root.finishPointerEdit(true)
    // Out of the note whose editor was about to come back.
    else if (root.resumeId >= 0) root.resumeId = -1
    else if (root.helpVisible) root.helpVisible = false
    else if (root.menuVisible) root.menuVisible = false
    else if (root.finding) root.endFind()
    else if (root.arranging) root.arranging = false
    else if (root.editingLink) root.cancelLinkEdit()
    else if (root.selectedLink) root.leaveLink()
    else if (root.showPinned) { root.showPinned = false; root.selectedIndex = -1 }
    else if (root.clearMarks()) root.flash(root.t("marks cleared"))
    else if (root.linkingFrom >= 0) { root.linkingFrom = -1; root.gluingFrom = -1; root.repaintLinks() }
    else if (root.gluingFrom >= 0) root.gluingFrom = -1
    // Last, so escape never has to choose between dismissing a failure and
    // leaving a mode — and before closing, so the keystroke that takes an
    // answer down is not also the one that closes the board.
    else if (root.failureText !== "") root.clearFailure()
    else root.dismiss()
  }

  // ------------------------------------------------------------------ library
  // Browsing, naming, folders and the trash, in BoardLibrary.qml, which the
  // workspace holds: there is one boards folder, however many panes.
  readonly property BoardLibrary library: root.workspace.library

  // The two ways in that are commands, so the palette and the keys can name
  // them: what is open is saved before the library is looked at.
  function openBrowser() {
    root.cancelLinkEdit()
    root.flushSave()
    root.library.show()
  }

  // ------------------------------------------------------------------ storage
  // The document saves; the pane says when. ctrl+s with a conflict outstanding
  // is not a save: it is the moment someone is asking about it, which is when
  // the choices are worth putting on screen.
  function scheduleSave() {
    if (!root.doc) return
    root.noteEdit()
    root.doc.scheduleSave()
  }
  function flushSave() {
    root.library.retryTrashIndex()
    if (root.diskChanged) { root.decideConflict(); return }
    if (root.doc) root.doc.flushSave()
  }
  // ctrl+s, and "Save now" in the list: the person asking, which also writes
  // a board whose file has gone, or was never there.
  function saveNow() {
    if (root.doc && (root.doc.diskLost || root.doc.absent)) root.doc.writeBack()
    else root.flushSave()
  }
  function save(allowEmpty) {
    if (!root.doc) return
    root.noteEdit()
    root.doc.save(allowEmpty)
  }

  // ------------------------------------------------------------ two panes
  // The cursor is a row, and a row is only an item until someone else deletes
  // or reorders one. So the pane remembers which item its cursor is on, and
  // when the other pane edits the board it finds that item again — or lets
  // go, if it is gone. Marks are ids already; the ones that no longer name
  // anything are dropped so the count they show is true.
  property int cursorId: -1
  onSelectedIndexChanged: root.cursorId = root.idAt(root.selectedIndex)
  function idAt(index) {
    return index >= 0 && index < root.items.count ? root.items.get(index).iid : -1
  }

  // Said at every save, which is where every edit ends. Its own cursor first:
  // an edit here can have moved the row under it, and what it now points at is
  // what it is on.
  function noteEdit() {
    root.cursorId = root.idAt(root.selectedIndex)
    root.doc.noteEdit(root)
  }

  function followEdit() {
    var at = root.cursorId < 0 ? -1 : Store.indexOfId(root.items, root.cursorId)
    if (at !== root.selectedIndex) root.selectedIndex = at
    if (root.markedIds.length > 0) {
      var present = Store.idIndex(root.items)
      var kept = root.markedIds.filter(function (id) { return present[id] !== undefined })
      if (kept.length !== root.markedIds.length) root.markedIds = kept
    }
    if (root.linkingFrom >= 0 && Store.indexOfId(root.items, root.linkingFrom) < 0) root.linkingFrom = -1
    if (root.gluingFrom >= 0 && Store.indexOfId(root.items, root.gluingFrom) < 0) root.gluingFrom = -1
    if (root.selectedLink) {
      root.cancelLinkEdit()
      const linkAt = root.selectedLinkIndex()
      if (linkAt >= 0) root.selectedLink = root.linkValue(linkAt)
      if (root.returnItemId >= 0 && Store.indexOfId(root.items, root.returnItemId) < 0) root.returnItemId = -1
    }
    if (root.paletteGroup === "connections" || (root.paletteScope === "link" && !root.selectedLink)) root.endPalette()
    root.repaintLinks()
  }

  Connections {
    target: root.doc
    function onEdited(by) { if (by !== root) root.followEdit() }
    function onLoadSerialChanged() { root.docSerial += 1; root.clearLink() }
  }

  // The keyboard is going to the other pane. What was half done here ends the
  // way Escape would end it, typing included, so two views of one board never
  // both have an editor open; what is selected stays for when it comes back.
  function deactivate() {
    root.finishPointerEdit(true)
    root.cancelLinkEdit()
    if (root.editIndex >= 0) root.stopEditing()
    if (root.finding) root.endFind()
    if (root.paletteVisible) root.endPalette()
    root.closeMenu()
    root.arranging = false
    root.conflictVisible = false
    root.helpVisible = false
    if (root.linkingFrom >= 0 || root.gluingFrom >= 0) { root.linkingFrom = -1; root.gluingFrom = -1; root.repaintLinks() }
  }

  function activate() { root.workspace.activate(root) }
  function toggleSplit(layout) { root.workspace.toggleSplit(layout) }
  function otherPane() { root.workspace.focusOther() }
  function evenSplit() { root.workspace.evenSplit() }
  // Which board this pane shows is the workspace's to change: another pane may
  // already have that board open, or still be showing this one.
  function openBoard(path, fresh) { root.workspace.openInPane(root, path, fresh) }

  // The document's board is about to be a different one, or the same one read
  // again: what was selected on it means nothing now. Leaving it also ends
  // whatever was half done.
  function resetSelection(endModes) {
    if (endModes) root.resumeId = -1
    else if (root.editIndex >= 0) { root.resumeId = root.cursorId; root.resumeCaret = root.caretAt }
    else if (root.editingLink) root.strayUntil = Date.now() + root.strayMs
    root.clearLink()
    if (root.paletteGroup === "connections" || root.paletteScope === "link") root.endPalette()
    root.markedIds = []
    root.showPinned = false
    root.selectedIndex = -1
    // Both gestures hold an id, and an open note editor holds a row index.
    // A reload replaces the model, so none of them may carry across it.
    root.linkingFrom = -1
    root.gluingFrom = -1
    root.editIndex = -1
  }

  // A board read again because its file changed takes the editor down with
  // the note it was open on, in the middle of a word, and every letter after
  // that is a command: x links, d duplicates, Delete deletes. The editor comes
  // back on the same note, and until it has, or until the typing pauses if the
  // note is gone, those letters are dropped.
  property int resumeId: -1
  // Where the caret is in the note being typed in, and where an editor that
  // comes back puts it: -1 is the end, as for one just opened.
  property int caretAt: 0
  property int resumeCaret: -1
  property real strayUntil: 0
  readonly property int strayMs: 700
  function resumeEditing() {
    if (root.resumeId < 0) return
    var at = Store.indexOfId(root.items, root.resumeId)
    root.resumeId = -1
    if (root.active && at >= 0 && !root.library.showing) {
      root.selectedIndex = at
      root.editSelected()
    }
    root.resumeCaret = -1
    if (root.editIndex < 0) root.strayUntil = Date.now() + root.strayMs
  }
  function strayKey() {
    if (root.resumeId >= 0 && root.opening) return true
    if (Date.now() >= root.strayUntil) return false
    root.strayUntil = Date.now() + root.strayMs
    return true
  }

  // The surface is going away. What was half done on it ends; the board and
  // the camera stay where they were for when it comes back.
  function closeView() {
    root.finishPointerEdit(true)
    root.resumeId = -1
    root.clearLink()
    if (root.paletteVisible) root.endPalette()
    root.markedIds = []
    root.showPinned = false
    root.selectedIndex = -1
    root.editIndex = -1
    root.linkingFrom = -1; root.gluingFrom = -1
    root.helpVisible = false
  }

  function dismiss() { root.workspace.dismiss() }

  // How many board generations this pane has been given, closing it included.
  // Something on its way here checks it as well as the board's name:
  // a pane closed and opened again on that board is not where it was dropped.
  property int docSerial: 0
  function stillShows(board, shown) { return board === root.currentBoard && shown === root.docSerial }
  onDocChanged: { root.docSerial += 1; root.clearLink() }

  // ------------------------------------------------------- the workspace's
  readonly property string dataDir: root.workspace.dataDir
  readonly property string boardsDir: root.workspace.boardsDir
  readonly property string imagesDir: root.workspace.imagesDir
  readonly property string versionsDir: root.workspace.versionsDir
  function imagePath(name) { return root.workspace.imagePath(name) }
  function pictureState(name) { return root.workspace.pictureState(name) }

  readonly property string currentBoard: root.doc ? root.doc.currentBoard : ""
  readonly property string boardTitle: root.doc ? root.doc.boardTitle : ""

  Timer {
    id: statusTimer
    interval: 2600
    repeat: false
    onTriggered: root.statusText = ""
  }

  // Longer than a flash, because it is an answer rather than an acknowledgement
  // — and it only runs while the failure is the thing on the line. Held behind
  // a conflict or under the browser it does not tick, so a failure cannot
  // expire in the time it spent where nobody could read it.
  Timer {
    id: failureTimer
    interval: 6000
    repeat: false
    running: root.failureVisible
    onTriggered: root.clearFailure()
  }
}
