import QtQuick
import "BoardStore.js" as Store

// One open board: what is on it, the ids it hands out, its undo history and
// the session that loads and saves its file. A pane shows a document and the
// workspace keeps the list of them; two panes on the same board are two views
// of one of these, so they cannot disagree about what the board holds or race
// each other to write it.
//
// The session reads its controller by name, as it always has. This is that
// controller now: what the session asks of the view — forget the selection,
// frame the board, say something on the line — goes on to every pane showing
// this board, and the rest comes from the workspace.
Item {
  id: doc

  required property var workspace

  property alias items: itemModel
  property alias links: linkModel

  ListModel { id: itemModel }
  ListModel { id: linkModel }

  property int nextId: 1
  property int nextColor: 0
  property var undoStack: []
  property var redoStack: []

  // Relative to boardsDir, e.g. "work/project-a.json".
  property string currentBoard: "board.json"
  readonly property string boardPath: doc.workspace.boardsDir + "/" + doc.currentBoard
  readonly property string boardTitle: Store.displayName({ path: doc.currentBoard, dir: false })

  // ------------------------------------------------------- what panes read
  readonly property bool boardLoaded: session.boardLoaded
  // Still filling its items in, and how much of it is in (BoardSession.loadBoard).
  readonly property bool opening: session.opening
  readonly property real openedShare: session.openedShare
  // How long one slice of a fill may take; tests/qml/tst_opening.qml makes it
  // nothing, so every row is a slice of its own.
  property int fillSliceMs: Store.FILL_SLICE_MS
  readonly property bool damaged: session.damaged
  readonly property string damageReason: session.damageReason
  readonly property string saveError: session.saveError
  readonly property bool diskLost: session.diskLost
  readonly property bool absent: session.absent
  // Someone else wrote this board while it was open and the screen has changes
  // of its own. Autosave is waiting, and nothing but a choice clears it.
  readonly property bool diskChanged: session.conflict
  readonly property bool saving: session.busy
  // Typed into and not yet written: autosave is waiting for a pause.
  readonly property bool waiting: session.waitingSince !== 0
  readonly property var pendingBoard: session.pendingBoard
  readonly property bool canEdit: session.canEdit

  // A pane changed what is on the board. Every edit ends in a save, so this is
  // said there; the other pane showing this board looks its cursor up again,
  // because a cursor is a row and rows move when someone else deletes one.
  signal edited(var by)
  function noteEdit(by) { doc.edited(by) }

  function save(allowEmpty) { session.save(allowEmpty) }
  function scheduleSave() { session.scheduleSave() }
  function flushSave() { session.flushSave() }
  function openBoard(path, fresh) { session.openBoard(path, fresh) }
  function moveFailed() {
    if (session.boardLoaded && !session.damaged) session.raiseConflict()
  }
  // The board as it stood at earlier saves, newest first, once asked for:
  // rows of a name, a size and a time (Store.versionRows).
  readonly property var versions: session.versions
  readonly property bool versionsLoading: session.versionsLoading
  function listVersions() { session.listVersions() }
  function restoreVersion(name) { session.restoreVersion(name) }
  function useDisk() { session.useDisk() }
  function replaceDisk() { session.replaceDisk() }
  function writeBack() { session.writeBack() }
  function keepIfLost() { session.keepIfLost() }
  function keepText(board, text) { doc.workspace.keepText(board, text) }
  function keptAsCopy(name, savedText, board) { session.keptAsCopy(name, savedText, board) }

  // A new board opened straight into a pane: the file is made once it is
  // confirmed missing, the way a board switched to in place is made. Set when
  // the document is made, before its file has been looked for.
  property bool fresh: false
  Component.onCompleted: if (doc.fresh) session.createWhenLoaded = true

  // ------------------------------------------------ what the session reads
  readonly property int autosaveMs: doc.workspace.autosaveMs
  readonly property bool stateReady: doc.workspace.stateReady
  readonly property string boardsDir: doc.workspace.boardsDir
  readonly property string backupsDir: doc.workspace.backupsDir
  readonly property string versionsDir: doc.workspace.versionsDir
  function versionsPathFor(relative) { return doc.workspace.versionsPathFor(relative) }
  readonly property var library: doc.workspace.library
  function backupPathFor(relative) { return doc.workspace.backupPathFor(relative) }
  function recheckPictures(names) { doc.workspace.recheckPictures(names) }
  function lockPathFor(relative) { return doc.workspace.lockPathFor(relative) }
  function fileCommand(action, args) { return doc.workspace.fileCommand(action, args) }
  function switchToExisting(path) {
    return doc.workspace && typeof doc.workspace.switchDocToExisting === "function"
      ? doc.workspace.switchDocToExisting(doc, path) : false
  }
  // What the session says, in the workspace's language.
  function t(text, a, b, c) { return doc.workspace.t(text, a, b, c) }
  function tn(one, other, count, a, b) { return doc.workspace.tn(one, other, count, a, b) }
  function tv(text) { return doc.workspace.tv(text) }
  function writeState() { doc.workspace.writeState() }

  // Every pane showing this board, for what the session has to say to the view.
  function viewers() { return doc.workspace.panesViewing(doc) }

  // The pane the keyboard is in, if it is showing this board. Filling the model
  // takes the keyboard from the delegates it tears down, and only a pane that
  // had it needs it back.
  function focusKeys() {
    var pane = doc.workspace.activePane
    if (pane && pane.doc === doc) pane.focusKeys()
  }

  // The board under every view is about to be a different one, or the same one
  // read again: what was selected on it means nothing now. Leaving the board
  // also ends what was half done on it.
  function resetSelection(endModes) {
    var panes = doc.viewers()
    for (var i = 0; i < panes.length; i++) panes[i].resetSelection(endModes)
  }

  function resumeEditing() {
    const panes = doc.viewers()
    for (let i = 0; i < panes.length; i++) panes[i].resumeEditing()
  }

  function resetView() {
    var panes = doc.viewers()
    for (var i = 0; i < panes.length; i++) panes[i].resetView()
  }

  function repaintLinks() {
    var panes = doc.viewers()
    for (var i = 0; i < panes.length; i++) panes[i].repaintLinks()
  }

  function flash(text) {
    var panes = doc.viewers()
    for (var i = 0; i < panes.length; i++) panes[i].flash(text)
  }

  // The question goes where the keyboard is, if that pane is showing this
  // board, and otherwise to whichever pane is.
  function decideConflict() {
    var pane = doc.workspace.activePane
    var panes = doc.viewers()
    if (!pane || pane.doc !== doc) pane = panes.length > 0 ? panes[0] : null
    if (pane) pane.decideConflict()
  }

  // ------------------------------------------------------------ gestures
  // The pane whose pointer gesture is under way, if one is: a drag or a resize
  // can still be cancelled, so nothing is written until it ends.
  property var pointerOwner: null
  // Bumped whenever the document starts on another board or reads its board
  // again, so a gesture begun on the board as it was is recognised and dropped.
  property int loadSerial: 0

  // What the file holds: the board as it is.
  function fileText() {
    return Store.writeFile(itemModel, linkModel, doc.nextId)
  }

  BoardSession { id: session; ctl: doc }
}
