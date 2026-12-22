import QtQuick
import Quickshell.Io
import "BoardStore.js" as Store

// Owns loading, autosave, and the transition between boards. Its controller is
// the document, which holds the models and passes what the session asks of the
// view on to the panes showing it; BoardPersistence owns I/O.
Item {
  id: session
  required property var ctl

  property bool boardLoaded: false
  property bool damaged: false
  // Why a damaged board is read-only, when it is not simply unreadable.
  property string damageReason: ""
  property string saveError: ""
  property string lastSavedText: ""
  // A file notification compares the screen both before and after the
  // locked read. Until the first model change the normalized bytes made
  // by finishLoad still describe it exactly. A drag and a change made by
  // another pane count even if neither has asked for a save. Once changed,
  // keep taking fresh snapshots all the way through conflict resolution.
  property bool unchangedSinceLoad: false
  Connections {
    target: session.ctl.items
    enabled: session.unchangedSinceLoad
    function onDataChanged() { session.unchangedSinceLoad = false }
    function onRowsInserted() { session.unchangedSinceLoad = false }
    function onRowsRemoved() { session.unchangedSinceLoad = false }
    function onRowsMoved() { session.unchangedSinceLoad = false }
    function onModelReset() { session.unchangedSinceLoad = false }
  }
  Connections {
    target: session.ctl.links
    enabled: session.unchangedSinceLoad
    function onDataChanged() { session.unchangedSinceLoad = false }
    function onRowsInserted() { session.unchangedSinceLoad = false }
    function onRowsRemoved() { session.unchangedSinceLoad = false }
    function onRowsMoved() { session.unchangedSinceLoad = false }
    function onModelReset() { session.unchangedSinceLoad = false }
  }
  Connections {
    target: session.ctl
    function onNextIdChanged() { session.unchangedSinceLoad = false }
  }
  function comparisonText() {
    return session.unchangedSinceLoad ? session.lastSavedText : session.ctl.fileText()
  }
  // The file as it was read, while that differs from what this would write: a
  // board with an old history, or one laid out by hand. Until this session
  // writes the board, those bytes on disk are still its own, whatever their
  // revision says: a touch or a sync tool writing them again is not someone
  // else's version. "" once written, and for a board written the way this
  // writes one, which lastSavedText already recognises.
  property string loadedText: ""
  property int savingCount: 0
  property int lastSavedCount: -1
  property var pendingBoard: null
  property bool createWhenLoaded: false
  // Set when a board is opened, so its first load frames the view; see loadBoard.
  // True to begin with: the board a session starts on is loaded by the file
  // watcher when the shell starts, not through openBoard, and it is opened
  // all the same.
  property bool frameWhenLoaded: true
  // A newer version of the open board is on disk and the screen has changes of
  // its own. Autosave stops while this is set and nothing clears it but a
  // decision: leaving the board, closing, renaming and the save timer all have
  // to leave both versions intact, because none of them is someone choosing.
  property bool conflict: false
  // Which resolution is in flight, so a failed one can put the conflict back
  // rather than losing the edits it was trying to keep.
  property string resolving: ""
  // The revision this session believes is on disk: what the last write
  // produced, or what checking the path before opening it reported. A write
  // that does not still find this refuses rather than replacing it.
  property string revision: ""
  // True only for a board just made under this name, until it is saved: its
  // first commit sets aside any versions folder another board left there. A
  // board opened again whose file is missing is the same board, and keeps them.
  property bool freshBoard: false
  // Set when the user deliberately empties a previously non-empty board so a
  // ctrl+s retry after a failed write or stale peek is not blocked by the
  // accidental-empty guard.
  property bool emptyAllowed: false
  property bool forceNextSave: false
  // Incremented when a save starts or finishes so a watcher peek begun before
  // that save never mistakes pre-save bytes for an external edit.
  property int saveSerial: 0
  // When the oldest edit not yet written was made, or 0 when there is none.
  property real waitingSince: 0
  // The file has gone, or no longer holds a board, and what is on screen is
  // the only copy of it. Nothing writes it back unasked: a board can be
  // deleted on purpose. ctrl+s does (writeBack), and leaving keeps the text.
  property bool diskLost: false
  // Opened with no file there, and not written since.
  property bool absent: false
  readonly property bool diskReading: screenKeep.running || versionSwap.running || diskRead.running || (diskPeek.running && diskPeek.stale) || diskPeek.againStale !== ""
  readonly property bool canEdit: boardLoaded && !damaged && pendingBoard === null && !diskReading
  readonly property bool busy: persistence.busy || diskReading

  // Typing is debounced; structural edits call save() directly. Typing that
  // never pauses is still written every five seconds: the delay restarts with
  // every keystroke, and a long enough run of them would keep it waiting.
  function scheduleSave() {
    if (!session.boardLoaded) return
    if (session.waitingSince === 0) session.waitingSince = Date.now()
    if (Date.now() - session.waitingSince > 5000) session.flushSave()
    else saveTimer.restart()
  }

  // Routine flushing: write what is waiting, now rather than in a moment.
  // It does not resolve a conflict. Leaving a board, closing one and renaming
  // all come through here, and none of them is a person choosing which version
  // of a board to keep — so all of them leave both versions where they are.
  function flushSave() {
    if (saveTimer.running) saveTimer.stop()
    session.save()
  }

  function openBoard(path, fresh) {
    if (!Store.safeRelative(path) || session.diskReading) return
    if (path === session.ctl.currentBoard && !fresh) return
    // Leaving is not a decision. Both versions of this board still exist, and
    // walking away from it would drop the one that is only on screen — so the
    // switch waits for someone to say which one to keep.
    if (session.conflict) {
      session.ctl.flash(session.ctl.t("Two versions of this board exist · ctrl+s to choose which to keep"))
      session.ctl.decideConflict()
      return
    }
    if (session.ctl.pointerOwner) session.ctl.pointerOwner.finishPointerEdit(true)
    session.flushSave()
    // A slow write only delays the switch; it runs once the write completes.
    // failedSave() drops the queued switch if the write fails instead.
    if (persistence.busy) {
      session.pendingBoard = { path: path, fresh: fresh === true }
      return
    }
    if (session.saveError !== "") return
    if (typeof session.ctl.switchToExisting === "function" && session.ctl.switchToExisting(path)) return
    session.keepIfLost()
    session.createWhenLoaded = fresh === true
    session.clearConflict()
    session.resolving = ""
    session.forceNextSave = false
    session.revision = ""
    session.freshBoard = false
    session.emptyAllowed = false
    if (!persistence.busy) persistence.contents = ""
    session.loadedText = ""
    session.versions = []
    session.pendingRestore = ""
    session.restoredTo = ""
    session.boardLoaded = false
    session.damaged = false
    session.lastSavedCount = -1
    session.ctl.undoStack = []
    session.ctl.redoStack = []
    session.ctl.resetSelection(true)
    session.ctl.loadSerial += 1
    // A board still being filled in is left as it is: the next one's file can
    // arrive before the fill would notice on its own. A change to its file
    // while it was opening is that board's, not the next one's.
    session.filling = null
    session.changedWhileOpening = false
    session.ctl.currentBoard = path
    session.ctl.resetView()
    // Again once it has loaded: the view frames what is on the board, and until
    // then the model still holds the one being left.
    session.frameWhenLoaded = true
    session.ctl.writeState()
  }

  function save(allowEmpty) {
    if (!session.boardLoaded || session.diskReading) return
    // A pointer gesture can still be canceled. A preceding write completing
    // must not publish its intermediate geometry.
    if (session.ctl.pointerOwner) return
    // Something else wrote this board and the screen disagrees with it. Waiting
    // is the only safe answer: a debounced keystroke must not be what decides
    // whose version survives.
    if (session.conflict) return
    if (session.ctl.items.count > 0) session.emptyAllowed = false
    else if (allowEmpty === true) session.emptyAllowed = true
    if (session.ctl.items.count === 0 && session.lastSavedCount > 0 && allowEmpty !== true && !session.emptyAllowed) return
    if (persistence.busy) return // Completion serializes the latest model again.
    session.waitingSince = 0
    var text = session.ctl.fileText()
    if (text === session.lastSavedText && !session.forceNextSave) {
      // Nothing to write, so what failed was reading what is there. That is
      // asked again: clearing the error would call the board saved unseen.
      if (session.saveError !== "") {
        session.saveError = ""
        session.externalWrite()
      }
      return
    }
    session.saveError = ""
    // Remember what this write contains, so completing it does not have to
    // parse the whole board back again just to count the items.
    session.savingCount = session.ctl.items.count
    persistence.save(session.ctl.boardPath, text,
                     session.ctl.backupPathFor(session.ctl.currentBoard),
                     session.ctl.boardsDir, session.ctl.backupsDir,
                     session.ctl.lockPathFor(session.ctl.currentBoard),
                     session.forceNextSave ? "-" : session.revision,
                     session.ctl.versionsPathFor(session.ctl.currentBoard), session.ctl.versionsDir,
                     session.forceNextSave,
                     session.freshBoard && !session.forceNextSave && session.revision === "")
    session.forceNextSave = false
  }

  // ctrl+s on a board whose file has gone, or was never there: written as it is
  // on screen. What is there by then is still looked at first (reconcileStale).
  function writeBack() {
    if ((session.diskLost || session.absent) && !session.conflict) {
      session.lastSavedText = ""
      session.emptyAllowed = true
    }
    session.flushSave()
  }

  // Leaving a board whose file has gone: its text goes to its versions.
  function keepIfLost() {
    if (!session.diskLost) return
    session.diskLost = false
    session.ctl.keepText(session.ctl.currentBoard, session.ctl.fileText())
  }

  // ------------------------------------------------------ earlier versions
  // The helper keeps the file a save replaces, at most one every ten minutes
  // (BoardFiles.py, keep_version). Listing them and going back to one are
  // asked of it too: going back is the helper putting that version in the
  // board's place, under the lock and only onto the revision this session
  // holds, with the board as it was kept as a version first. The board then
  // arrives the way any change on disk does (externalWrite), so it is read,
  // bounded and filled in by the one path that does that, and edits made in
  // the meantime are a conflict to be asked about rather than lost.
  property var versions: []
  readonly property bool versionsLoading: versionList.running
  // The version a save has to finish before going back to, or "".
  property string pendingRestore: ""
  // What going back says once the board has been read again, or "".
  property string restoredTo: ""

  function listVersions() {
    if (versionList.running) { versionList.again = true; return }
    versionList.board = session.ctl.currentBoard
    session.versions = []
    versionList.command = session.ctl.fileCommand("versions",
      [session.ctl.versionsPathFor(session.ctl.currentBoard), session.ctl.versionsDir])
    versionList.running = true
  }

  function restoreVersion(name) {
    if (isNaN(Store.versionTime(name))) return
    // A file that is not a board any more is what this is most needed for.
    const broken = session.damaged && !session.opening
    if ((!session.boardLoaded && !broken) || session.opening || session.diskReading || session.pendingBoard !== null || versionSwap.running) {
      session.ctl.flash(session.ctl.t("the board is not ready yet"))
      return
    }
    if (session.conflict) {
      session.ctl.flash(session.ctl.t("Two versions of this board exist · ctrl+s to choose which to keep"))
      session.ctl.decideConflict()
      return
    }
    // What is on screen is written first: going back replaces the file, and
    // the board as it was is kept from the file.
    if (session.ctl.pointerOwner) session.ctl.pointerOwner.finishPointerEdit(true)
    if (!broken) session.flushSave()
    if (persistence.busy) { session.pendingRestore = name; return }
    session.pendingRestore = ""
    if (!broken && (session.saveError !== "" || session.ctl.fileText() !== session.lastSavedText)) {
      session.ctl.flash(session.ctl.t("This board has changes that are not saved yet · ctrl+s, then go back"))
      return
    }
    versionSwap.board = session.ctl.currentBoard
    versionSwap.label = Store.versionLabel(Store.versionTime(name), Date.now(), session.ctl.tv)
    versionSwap.command = session.ctl.fileCommand("restore",
      [session.ctl.boardPath, session.ctl.versionsPathFor(session.ctl.currentBoard), name,
       session.ctl.backupPathFor(session.ctl.currentBoard), session.ctl.lockPathFor(session.ctl.currentBoard),
       broken ? "-" : session.revision, session.ctl.boardsDir, session.ctl.backupsDir, session.ctl.versionsDir])
    versionSwap.running = true
  }

  // What the helper listed, for the board it was asked about. One asked for
  // again meanwhile, or for a board since left, is asked for again rather
  // than shown.
  function listedVersions(board, code, text) {
    if (versionList.again || board !== session.ctl.currentBoard) {
      versionList.again = false
      session.listVersions()
      return
    }
    session.versions = code === 0 ? Store.versionRows(text) : []
  }

  // The helper has put the version in the board's place, or has said why not.
  function swappedVersion(board, label, code, result) {
    if (code === 12 || code === 9) {
      const message = code === 12
        ? session.ctl.t("Disk sync failed after a change. Check %1 before closing.", result)
        : session.ctl.t("Restore interrupted — check the recovery file at %1", result)
      session.ctl.library.recoveryMessage = message
      if (board !== session.ctl.currentBoard) return
      // Nothing of a board that would not open is on screen to choose.
      if (session.damaged) session.ctl.flash(message)
      else session.raiseConflict(message)
      return
    }
    const split = code === 7 && result ? result.indexOf("\n") : -1
    if (split >= 0) {
      const message = session.ctl.t("Restore interrupted — check the recovery file at %1", result.slice(split + 1))
      session.ctl.library.recoveryMessage = message
      session.ctl.flash(message)
    }
    if (board !== session.ctl.currentBoard) return
    if (code === 0) {
      session.restoredTo = label
      // The watcher says so as well; asked for here in case it is slow to. A
      // board that would not open is watched by nobody, so it is read outright.
      if (session.damaged) session.requestDisk(false)
      else session.externalWrite()
    } else if (code === 7) {
      if (split < 0) session.ctl.flash(session.ctl.t("The board changed on disk first, so nothing was put back"))
      session.externalWrite()
    } else if (code === 8) session.ctl.flash(session.ctl.t("That version is no longer there"))
    else if (code === 6) session.ctl.flash(session.ctl.t("Another program has this board open for writing. Close it and retry."))
    else if (code === 10) session.ctl.flash(session.ctl.t("Could not get a file lease to replace this board safely"))
    else if (code === 11) session.ctl.flash(session.ctl.t("Could not keep an earlier version. The board is unchanged."))
    else if (code === 5) session.ctl.flash(session.ctl.t("That version is %1, so the board is as it was", session.ctl.tv(Store.TOO_LARGE)))
    else session.ctl.flash(session.ctl.t("Could not go back to that version; the board is as it was"))
  }

  BoardFileProcess {
    id: versionList
    property string board: ""
    property bool again: false
    stdout: StdioCollector { id: versionLines; waitForEnd: true }
    onExited: function (code) { session.listedVersions(versionList.board, code, versionLines.text) }
  }

  BoardFileProcess {
    id: versionSwap
    property string board: ""
    property string label: ""
    stdout: StdioCollector { id: swapResult; waitForEnd: true }
    onExited: function (code) { session.swappedVersion(versionSwap.board, versionSwap.label, code, swapResult.text) }
  }

  function savedBoard(path, text, revision) {
    session.saveSerial += 1
    session.revision = revision
    if (session.resolving === "replace") session.clearConflict()
    session.resolving = ""
    // A completion belongs to the board it names. Adopting it as the baseline
    // for a different board suppresses that board's first write whenever the
    // two serialise the same — which two empty boards always do, so creating a
    // board straight after switching away from an empty one wrote nothing.
    if (path === session.ctl.boardPath) {
      session.unchangedSinceLoad = false
      session.freshBoard = false
      session.emptyAllowed = false
      session.diskLost = false
      session.absent = false
      session.lastSavedText = text
      session.lastSavedCount = session.savingCount
      session.loadedText = ""
    }
    // Always compare the latest model after completion: edits made while the
    // writer was busy are coalesced here without a separate pending flag.
    session.save(true)
    session.drainPending()
  }

  function drainPending() {
    if (persistence.busy || session.diskReading || session.conflict) return
    if (session.pendingBoard !== null) {
      const next = session.pendingBoard
      session.pendingBoard = null
      session.pendingRestore = ""
      session.openBoard(next.path, next.fresh)
      return
    }
    // Going back was waiting for this write.
    if (session.pendingRestore !== "") session.restoreVersion(session.pendingRestore)
  }

  function failedSave(message) {
    session.saveError = session.ctl.t("%1 — ctrl+s to retry", message)
    if (session.ctl.library.showing) session.ctl.library.message = session.ctl.t("%1 — esc, then ctrl+s to retry", message)
    session.pendingBoard = null
    session.pendingRestore = ""
    // A resolution that failed is not a resolution. The edits are still on
    // screen and the other version is still on disk, so the choice stands.
    if (session.resolving === "replace") {
      session.conflict = true
      session.resolving = ""
    }
  }

  // An edit can race a rename. Either the refused save or its subsequent
  // read can arrive after the path changes. The old revision says nothing
  // about the new path. Retry only the still-dirty model.
  function retryAfterRename(path) {
    if (path === session.ctl.boardPath) return false
    session.resolving = ""
    session.save(true)
    session.drainPending()
    return true
  }

  // The write was refused because the file is no longer the revision this
  // session last saw. Nothing was written and the text is still in hand, so
  // the only question is whether what is there now is really someone else's.
  // Keep the previous revision until peek returns both its descriptor's
  // revision and bytes and reconciliation proves that disk copy is ours.
  function staleSave(path, revision) {
    if (session.retryAfterRename(path)) return
    // The revision says how big what is there now is. Larger than a board may
    // be, it is not read to find out whose it is: it is not this session's.
    if (Store.revisionBytes(revision) > Store.MAX_BOARD_BYTES) {
      session.resolving = ""
      session.raiseConflict(session.largeOnDisk())
      return
    }
    session.peekDisk(true, path)
  }

  function reconcileStale(board, path, peekRevision, raw) {
    if (board !== session.ctl.currentBoard || path !== session.ctl.boardPath) {
      session.resolving = ""
      return
    }
    var mine = session.ctl.fileText()
    session.resolving = ""
    // The open board's file went missing externally: recreate it against an
    // empty revision while keeping freshBoard false so existing versions stay.
    // One that is there and empty is asked about, like any other change.
    if (raw === "" && peekRevision === "") {
      session.revision = ""
      session.freshBoard = false
      session.unchangedSinceLoad = false
      session.lastSavedText = ""
      session.lastSavedCount = 0
      session.save(true)
      session.drainPending()
      return
    }
    // Not a version this session knows about: someone else wrote it, and only
    // a person can say which of the two survives. Empty sentinels never match.
    var known = raw !== "" && (
      (session.lastSavedText !== "" && raw === session.lastSavedText) ||
      (session.loadedText !== "" && raw === session.loadedText) ||
      (persistence.contents !== "" && raw === persistence.contents) ||
      raw === mine
    )
    if (!known) {
      session.raiseConflict()
      return
    }
    // Ours after all — a revision read before the file had settled, or a write
    // recorded late. Adopt the revision of the descriptor peek actually read.
    session.revision = peekRevision
    session.freshBoard = false
    var data = Store.readFile(raw)
    session.unchangedSinceLoad = false
    session.lastSavedText = raw
    session.lastSavedCount = data ? data.items.length : 0
    session.save(true)
    session.drainPending()
  }

  // Nothing of the disk version is kept: whichever way out is chosen reads the
  // file again, with the revision that goes with what it reads.
  function raiseConflict(message) {
    // A refused switch or restore is cancelled; resolving stays on the current board.
    session.pendingBoard = null
    session.pendingRestore = ""
    session.restoredTo = ""
    session.conflict = true
    session.ctl.flash(message || session.ctl.t("Board changed on disk · ctrl+s to choose which version to keep"))
  }

  // What is said when the version on disk is larger than a board may be. It is
  // not read; keeping the version on screen is still a choice there is.
  function largeOnDisk() {
    return session.ctl.t("Board changed on disk to something %1 · ctrl+s to choose which version to keep", session.ctl.tv(Store.TOO_LARGE))
  }

  function clearConflict() {
    session.conflict = false
  }

  // The three ways out. Each one leaves the edits on screen until the thing it
  // chose has actually happened.
  //
  // Taking the version on disk first files the one on screen with the board's
  // earlier versions: it is not on disk anywhere, and undo starts again with
  // what is read. If that fails, nothing is read.
  property bool screenKept: false
  function useDisk() {
    if (!session.conflict || session.diskReading || persistence.busy) return
    screenKeep.board = session.ctl.currentBoard
    screenKeep.contents = session.ctl.fileText()
    screenKeep.command = session.ctl.fileCommand("keep",
      [session.ctl.versionsPathFor(session.ctl.currentBoard), session.ctl.versionsDir])
    screenKeep.stdinEnabled = true
    screenKeep.running = true
  }

  function keptScreen(board, text, code) {
    if (board !== session.ctl.currentBoard || !session.conflict) return
    if (code !== 0) {
      session.ctl.flash(session.ctl.t("Could not keep what is on screen, so nothing was replaced · save it as a copy instead"))
      return
    }
    session.screenKept = true
    session.requestDisk(true, text)
  }

  BoardFileProcess {
    id: screenKeep
    property string board: ""
    property string contents: ""
    onStarted: {
      screenKeep.write(screenKeep.contents)
      screenKeep.write("\0")
      screenKeep.stdinEnabled = false
    }
    onExited: function (code) {
      const text = screenKeep.contents
      screenKeep.contents = ""
      session.keptScreen(screenKeep.board, text, code)
    }
  }

  function replaceDisk() {
    if (!session.conflict || !session.boardLoaded || persistence.busy || session.diskReading) return
    session.resolving = "replace"
    session.conflict = false
    session.forceNextSave = true
    session.save(true)
  }

  // Called once a copy of the local edits has actually been written. The board
  // then takes the version from disk only if local edits have not moved on
  // since that copy was captured, so neither version is guessed or lost.
  function keptAsCopy(name, savedText, board) {
    if (board !== undefined && board !== session.ctl.currentBoard) return
    session.conflict = true
    session.screenKept = false
    if (savedText !== undefined && session.ctl.fileText() !== savedText) {
      session.raiseConflict()
      session.ctl.flash(session.ctl.t("Your version was saved as %1", name))
      return
    }
    session.requestDisk(true, savedText)
    session.ctl.flash(session.ctl.t("Your version was saved as %1", name))
  }

  // The helper reads bytes and their revision under the same lock as commits.
  // Keep the originating board and local text with the request; a late answer
  // must never replace a different board or edits made after the read began.
  function requestDisk(resolve, expectedText) {
    if (session.diskReading || persistence.busy) return
    diskRead.board = session.ctl.currentBoard
    // compareDisk has just proved the screen equals lastSavedText. Only a
    // conflict choice can start a read with unsaved edits on screen.
    diskRead.localText = expectedText !== undefined ? expectedText : (resolve ? session.ctl.fileText() : session.lastSavedText)
    diskRead.resolve = resolve
    diskRead.command = session.ctl.fileCommand("snapshot",
      [session.ctl.boardPath, session.ctl.lockPathFor(session.ctl.currentBoard), session.ctl.boardsDir])
    diskRead.running = true
  }

  function acceptDisk(board, localText, resolve, result) {
    if (board !== session.ctl.currentBoard) return
    var split = result.indexOf("\n")
    var raw = split >= 0 ? result.slice(split + 1) : ""
    // Read once: what is opened below is this reading of it, not a second one.
    var read = split >= 1 ? Store.readFile(raw) : null
    if (!read) {
      session.diskLost = session.lastSavedText !== ""
      session.diskReadFailed(board)
      return
    }
    var mine = resolve ? session.ctl.fileText() : session.comparisonText()
    // A board that would not open has nothing on screen to lose.
    if (!session.damaged && (mine !== localText || (!resolve && (session.conflict || mine !== session.lastSavedText)))) {
      session.raiseConflict()
      return
    }
    session.pendingBoard = null
    session.pendingRestore = ""
    session.revision = result.slice(0, split)
    session.clearConflict()
    session.loadBoard(raw, false, read)
    // One refused before it was opened was not watched until now.
    session.checkedPath = session.wantedPath
    var wentBack = session.restoredTo
    session.restoredTo = ""
    session.ctl.flash(resolve && session.screenKept ? session.ctl.t("Kept the version from disk · yours is in Earlier versions")
      : resolve ? session.ctl.t("Kept the version from disk")
      : wentBack !== "" ? session.ctl.t("Went back to %1 · the board as it was is in Earlier versions too", wentBack)
      : session.ctl.t("Board changed on disk; reloaded"))
  }

  function diskReadFailed(board, why) {
    if (board !== session.ctl.currentBoard) return
    session.pendingBoard = null
    session.pendingRestore = ""
    session.saveError = session.ctl.t("%1; local edits kept — ctrl+s to retry", why || session.ctl.t("Could not read the disk version"))
    session.ctl.flash(session.saveError)
  }

  BoardFileProcess {
    id: diskRead
    property string board: ""
    property string localText: ""
    property bool resolve: false
    property int retries: 0
    stdout: StdioCollector { id: diskContents; waitForEnd: true }
    onExited: function (code) {
      if (code === 7 && diskRead.retries < 2 && diskRead.board === session.ctl.currentBoard) {
        diskRead.retries += 1
        diskRead.running = true
        return
      }
      diskRead.retries = 0
      // 5: the helper found it larger than a board may be, and read none of it.
      if (code === 5) session.diskReadFailed(diskRead.board, session.ctl.t("The disk version is %1", session.ctl.tv(Store.TOO_LARGE)))
      else if (code !== 0) session.diskReadFailed(diskRead.board)
      else session.acceptDisk(diskRead.board, diskRead.localText, diskRead.resolve, diskContents.text)
    }
  }

  // Only a confirmed missing file may become a new, writable empty board.
  //
  // The items go in a slice at a time (fillMore), with frames drawn between
  // slices: each one on screen is built on the shell's thread, and a board at
  // the item limit held it 5 to 9 seconds at once (tests/hostile.js). Until the
  // last is in, the board is not loaded: nothing edits or saves it, and a load
  // or a switch that comes first leaves the rest unfilled.
  //
  // `read` is what Store.readFile has already made of this same text, when
  // the caller had to read it first (acceptDisk): parsing it again held the
  // shell twice as long for a large board (tests/hostile.js, session).
  function loadBoard(raw, missing, read) {
    if (session.ctl.pointerOwner) session.ctl.pointerOwner.discardPointerEdit()
    session.ctl.loadSerial += 1
    // A note too long to lay out, or more items or connectors than a board
    // holds, would hold the shell up while it was drawn. The board is opened
    // the way an unreadable one is, empty and read-only, so nothing waits on
    // it and nothing saves over it; the command line can still read it and cut
    // it down (Store.boardLimit). One with a list too long to parse at all
    // never got that far, and says so (Store.jsonFits).
    var admitted = read ? Store.admitRead(read) : Store.admitBoard(raw)
    var data = admitted.data
    session.unchangedSinceLoad = false
    session.emptyAllowed = false
    if (!persistence.busy) persistence.contents = ""
    session.ctl.items.clear()
    session.ctl.links.clear()
    session.damaged = !data && !missing
    session.damageReason = admitted.refused
    session.saveError = ""
    session.diskLost = false
    session.boardLoaded = false
    session.ctl.nextId = 1
    session.ctl.nextColor = 0
    session.ctl.resetSelection(false)
    session.ctl.undoStack = []
    session.ctl.redoStack = []
    // Read from disk, so a picture it draws may have changed under its name
    // since it was checked: each is checked again before it is drawn.
    if (data) session.ctl.recheckPictures(Store.pictureNames(data.items))
    session.openedShare = 0
    session.filling = { serial: session.ctl.loadSerial, raw: raw, data: data, missing: missing === true,
                        rows: data ? Store.itemModelRows(data.items) : [], at: 0 }
    // On a file full of long notes, parsing and making the normalized
    // snapshot can each occupy a frame. Keep the board read-only between
    // them, under the same load serial and cancellation as any other slice.
    if (data && raw.length >= 1024 * 1024) fillTimer.restart()
    else session.fillMore()
  }

  // The load under way, or null: its rows, and how many are in.
  property var filling: null
  readonly property bool opening: session.filling !== null
  // The file changed while the board was opening; see externalWrite.
  property bool changedWhileOpening: false
  // How much of the board is in, from 0 to 1, while it is opening.
  property real openedShare: 0
  Timer {
    id: fillTimer
    interval: 1
    onTriggered: session.fillMore()
  }

  function fillMore() {
    var f = session.filling
    if (!f) return
    // Another load or a switch has begun since: this one is left unfinished.
    if (f.serial !== session.ctl.loadSerial) {
      if (session.filling === f) session.filling = null
      return
    }
    f.at = Store.appendRows(session.ctl.items, f.rows, f.at, session.ctl.fillSliceMs)
    session.openedShare = f.rows.length > 0 ? f.at / f.rows.length : 1
    if (f.at < f.rows.length) { fillTimer.restart(); return }
    session.filling = null
    session.finishLoad(f.raw, f.data, f.missing)
  }

  function finishLoad(raw, data, missing) {
    if (data) {
      Store.fillLinks(session.ctl.links, session.ctl.items, data.links)
      session.ctl.nextId = Store.nextFreeId(session.ctl.items, data.nextId)
      session.ctl.nextColor = session.ctl.items.count
    }
    // Only for a board being opened. A reload because the file changed under an
    // open board keeps the view where it is.
    if (session.frameWhenLoaded) {
      session.frameWhenLoaded = false
      session.ctl.resetView()
    }
    // Whatever was selected while it filled in pointed into half a board.
    session.ctl.resetSelection(false)
    session.lastSavedCount = session.ctl.items.count
    // A damaged board is displayed empty but stays read-only.
    session.unchangedSinceLoad = !!data && !session.damaged
    session.freshBoard = missing === true && !session.damaged && session.createWhenLoaded
    // A board whose file is missing is not made by being looked at: only a new
    // one, or one with something put on it. An empty file under a name that a
    // sync or a branch is about to bring back is in its way.
    session.absent = missing === true && !session.damaged
    session.lastSavedText = (data && !session.damaged) || (session.absent && !session.createWhenLoaded) ? session.ctl.fileText() : ""
    session.loadedText = session.lastSavedText !== "" && raw !== session.lastSavedText ? raw : ""
    session.boardLoaded = !session.damaged
    if (session.createWhenLoaded && session.boardLoaded) session.save(true)
    session.createWhenLoaded = false
    if (session.changedWhileOpening) {
      session.changedWhileOpening = false
      session.externalWrite()
    }
    // Remember which board this was, so the next session opens it again.
    session.ctl.writeState()
    session.ctl.repaintLinks()
    // Filling the model tears down every delegate and takes the keyboard with
    // it. The load lands after the browser has closed, so without this a board
    // switch leaves nothing listening.
    if (!session.ctl.library.showing) session.ctl.focusKeys()
    session.ctl.resumeEditing()
  }

  // The board is a file in a folder people are invited to hand-edit, and the
  // command line writes boards too. Without watching it, the two ends overwrite
  // each other in silence: the shell keeps its own copy in memory and the next
  // keystroke saves it over whatever arrived.
  //
  // Every watcher and stale-save read goes through the helper's bounded
  // open_plain descriptor (peek): never a separate stat followed by an
  // unbounded blocking FileView read on the shell's thread. Initial load still
  // uses check + FileView (documented in docs/security-review.md). A helper
  // failure fails closed and preserves local edits.
  function externalWrite() {
    if (session.opening) { session.changedWhileOpening = true; return }
    if (!session.boardLoaded || session.pendingBoard !== null || session.conflict) return
    session.peekDisk(false, "")
  }

  function peekDisk(stale, path, retrying) {
    if (diskPeek.running) {
      if (stale) diskPeek.againStale = path
      else diskPeek.again = true
      return
    }
    if (retrying !== true) diskPeek.retries = 0
    diskPeek.board = session.ctl.currentBoard
    diskPeek.stale = stale === true
    diskPeek.path = path || ""
    diskPeek.peekSaveSerial = session.saveSerial
    diskPeek.command = session.ctl.fileCommand("peek", [session.ctl.boardPath, session.ctl.boardsDir])
    diskPeek.running = true
  }

  function diskPeeked(board, stale, path, code, payload, serial) {
    if (stale && session.retryAfterRename(path)) return
    var peekRevision = ""
    var raw = ""
    if (code === 0 && payload !== "") {
      const split = payload.indexOf("\n")
      if (split <= 0) {
        if (stale) {
          session.resolving = ""
          session.pendingRestore = ""
        }
        session.diskReadFailed(board)
        return
      }
      peekRevision = payload.slice(0, split)
      raw = payload.slice(split + 1)
    }
    if (stale) {
      if (code === 5) {
        session.resolving = ""
        session.pendingRestore = ""
        if (board === session.ctl.currentBoard && path === session.ctl.boardPath) session.raiseConflict(session.largeOnDisk())
        return
      }
      if (code !== 0) {
        session.resolving = ""
        session.pendingRestore = ""
        session.diskReadFailed(board)
        return
      }
      session.reconcileStale(board, path, peekRevision, raw)
      return
    }
    if (board !== session.ctl.currentBoard) return
    if (session.opening) { session.changedWhileOpening = true; return }
    if (!session.boardLoaded || session.pendingBoard !== null || session.conflict) return
    if (serial !== undefined && serial !== session.saveSerial) {
      diskPeek.again = true
      return
    }
    if (code === 5) {
      session.raiseConflict(session.largeOnDisk())
      return
    }
    if (code !== 0) {
      session.diskReadFailed(board)
      return
    }
    // Gone, or emptied, under a board that had something saved in it. A tool
    // that deletes and writes again is back in a moment, and this with it.
    session.diskLost = raw === "" && session.lastSavedText !== "" && !session.absent && !persistence.busy
    if (raw === "") return
    // Our own writes arrive here as well, and the content is what tells them
    // apart. Comparing text rather than watching the writer means a
    // notification that arrives late is still recognised as ours. Only match
    // persistence.contents while a write is actually in flight so restoring an
    // earlier version cannot be ignored against a stale completed save.
    //
    // The two texts already in hand are asked first. Nearly every notification
    // is the save that just landed, and writing the board out again only to
    // recognise it cost as much as the save had: 31ms on a 3000-item board,
    // after every save, on the shell's thread.
    if (raw === session.lastSavedText || (session.loadedText !== "" && raw === session.loadedText)) {
      // Copying a board or restoring identical bytes changes its inode.
      // Adopt the revision read with those bytes for the next restore.
      if (!session.busy) {
        session.revision = peekRevision
        session.restoredTo = ""
      }
      return
    }
    if (persistence.busy && raw === persistence.contents) return
    var mine = session.comparisonText()
    if (raw === mine) return
    if (mine === session.lastSavedText) {
      // Nothing unsaved on screen, so the newer version simply wins: a board
      // built by the command line appears instead of being overwritten.
      session.requestDisk(false)
      return
    }
    session.raiseConflict()
  }

  BoardFileProcess {
    id: diskPeek
    property string board: ""
    property bool stale: false
    property string path: ""
    property int peekSaveSerial: 0
    property int retries: 0
    property bool again: false
    property string againStale: ""
    stdout: StdioCollector { id: diskPeekBytes; waitForEnd: true }
    onExited: function (code) {
      var b = diskPeek.board, s = diskPeek.stale, p = diskPeek.path, ser = diskPeek.peekSaveSerial
      diskPeek.stale = false
      diskPeek.path = ""
      if (code === 7 && diskPeek.retries < 2 && b === session.ctl.currentBoard) {
        diskPeek.retries += 1
        session.peekDisk(s, p, true)
        return
      }
      diskPeek.retries = 0
      session.diskPeeked(b, s, p, code, diskPeekBytes.text, ser)
      if (diskPeek.againStale !== "") {
        const nextPath = diskPeek.againStale
        diskPeek.againStale = ""
        session.peekDisk(true, nextPath)
      } else if (diskPeek.again) {
        diskPeek.again = false
        session.externalWrite()
      }
    }
  }

  BoardPersistence {
    id: persistence
    translator: session.ctl
    onCompleted: function(path, text, revision) { session.savedBoard(path, text, revision) }
    onFailed: function(message) { session.failedSave(message) }
    onRecovery: function(message) { session.ctl.library.recoveryMessage = message }
    onSyncFailed: function(message) { session.raiseConflict(message) }
    onStale: function(path, revision) { session.staleSave(path, revision) }
    onDelayed: function(message) { session.saveError = message }
  }

  Timer {
    id: saveTimer
    interval: session.ctl.autosaveMs
    repeat: false
    onTriggered: session.save()
  }

  // Saving refuses a path that goes through a symlink inside the boards
  // folder. Loading applies the same rule first: otherwise such a board opens
  // and edits normally, and nothing typed into it can ever reach disk.
  readonly property string wantedPath: session.ctl.stateReady ? session.ctl.boardPath : ""
  property string checkedPath: ""
  onWantedPathChanged: { session.checkedPath = ""; pathCheck.retried = false; session.checkPath() }

  function checkPath() {
    if (session.wantedPath === "" || pathCheck.running) return
    pathCheck.checking = session.wantedPath
    pathCheck.command = session.ctl.fileCommand("check", [session.ctl.boardsDir, session.ctl.currentBoard])
    pathCheck.running = true
  }

  function refusePath(code) {
    session.loadBoard("", false)
    session.damageReason = code === 3 ? Store.DAMAGE_SYMLINK : Store.DAMAGE_UNCHECKED
  }

  // The helper found the file larger than a board may be, and read none of it.
  function refuseLarge() {
    session.loadBoard("", false)
    session.damageReason = Store.DAMAGE_LARGE
  }

  BoardFileProcess {
    id: pathCheck
    property string checking: ""
    property bool retried: false
    // Checking the path also reports what revision is there, so the first
    // write after opening knows what it is replacing.
    stdout: StdioCollector { id: checkedRevision; waitForEnd: true }
    onExited: function(code) {
      // The board changed while this one was being checked: check the new one.
      if (pathCheck.checking !== session.wantedPath) { session.checkPath(); return }
      if (code === 0) {
        const alreadyLoaded = session.boardLoaded
        if (!alreadyLoaded) session.revision = checkedRevision.text
        session.checkedPath = pathCheck.checking
        if (alreadyLoaded) session.externalWrite()
      }
      else if (!session.boardLoaded) {
        if (code === 5) session.refuseLarge()
        // The helper did not start, or did not finish: asked once more before
        // a board there may be nothing wrong with is shown as unreadable.
        else if (code !== 3 && !pathCheck.retried) { pathCheck.retried = true; session.checkPath() }
        else session.refusePath(code)
      } else session.diskReadFailed(session.ctl.currentBoard)
    }
  }

  FileView {
    id: boardFile
    // Empty until the state file has said which board to open, and until that
    // board's path has been checked: loading too early would mark an empty
    // board as loaded, and the next save would write that emptiness over a
    // real file.
    path: session.wantedPath !== "" && session.checkedPath === session.wantedPath ? session.wantedPath : ""
    watchChanges: true
    onFileChanged: session.externalWrite()
    atomicWrites: true
    printErrors: false
    // Loading and writing use separate FileViews. Ignore duplicate load
    // notifications once this board has been initialized.
    onLoaded: { if (session.boardLoaded || session.opening || path === "") return; session.loadBoard(text(), false) }
    // Nothing to read is a new board; unreadable content is not.
    onLoadFailed: function(error) {
      if (session.boardLoaded || session.opening || path === "") return
      session.loadBoard("", error === FileViewError.FileNotFound)
    }
  }
}
