import QtQuick
import Quickshell.Io
import "BoardStore.js" as Store

// The board library: browsing the boards folder, naming boards and folders,
// and the trash. It is told where the library is and which board is open, and
// asks for everything else — opening a board, a word on the board — through
// its signals, so it holds no controller and a test can drive it on its own.
// Browser.qml draws it; Omarchyform.qml wires it to the rest of the board.
Item {
  id: library

  // ---------------------------------------------------------- what it is told
  required property string boardsDir
  required property string trashDir
  // Where boards' earlier versions are kept, so they follow a board that is
  // renamed, moved, deleted, put back or destroyed. "" keeps none in step.
  property string versionsDir: ""
  // Whoever says things in the person's language: the library holds no
  // controller, and a test runs it without one.
  property var translator: null
  function t(text, a, b) { return library.translator ? library.translator.t(text, a, b) : Store.fillText(text, [a, b]) }
  function versionsOf(path) { return library.versionsDir === "" ? "" : library.versionsDir + "/v1/" + path }
  function versionsInTrash(file) { return library.versionsDir === "" ? "" : library.versionsDir + "/trash/" + file }
  required property string trashIndexPath
  // BoardFiles.sh, as a path: every change to the library goes through it.
  required property string helperScript
  // The board the keyboard's pane has open. Browsing starts in its folder, and
  // renaming "this board" renames it.
  property string currentBoard: ""
  // Every board open in any pane, the current one among them. None of them, nor
  // a folder holding one, can be sent to the trash from under the pane showing
  // it, and a rename that moves one moves the pane along with it.
  property var openBoards: []
  // Whether boards can be renamed now: not while two versions of an open one
  // are outstanding, nor while a save of one is in flight or has failed.
  property bool boardConflicted: false
  property bool boardSettled: true

  // --------------------------------------------------------- what it asks for
  signal openRequested(string path, bool fresh)
  // An open board was renamed, or a folder it is in was: this is where it is.
  signal openBoardMoved(string from, string to)
  // A word on the board, for something that finished after the browser had
  // nothing left to say it in.
  signal notice(string message)
  // The browser closed; the keyboard goes back to the board.
  signal closed()
  // A rename is about to ask whether the open board is settled: save it first.
  signal aboutToRename()

  function fileCommand(action, args) {
    return ["bash", library.helperScript, action].concat(args)
  }

  // -------------------------------------------------------------------- state
  property bool showing: false
  property string dir: ""
  property string query: ""
  property int index: 0
  property var entries: []
  property bool searching: false
  // "" when navigating; otherwise the label of the line being typed into.
  property string promptLabel: ""
  property string input: ""
  property string action: ""
  // Armed by the first x, cleared by anything else.
  property string pendingDelete: ""
  // A line of feedback shown in place of the path, cleared by the next key.
  property string message: ""
  // The browser shows the trash instead of the boards while this is on.
  property bool inTrash: false
  property var trashEntries: []
  property bool trashIndexSaving: false
  property bool trashIndexLoading: true
  property bool trashIndexNeedsRead: true
  property string trashIndexError: ""
  readonly property bool busy: mkdirProc.running || moveProc.running || trashProc.running
    || restoreProc.running || purgeProc.running || library.trashIndexSaving || library.trashIndexLoading

  function refreshTrashIndex() {
    if (library.trashIndexSaving || (library.trashIndexError !== "" && !library.trashIndexNeedsRead)) return
    library.trashIndexLoading = true
    library.trashIndexNeedsRead = true
    trashIndexFile.reload()
  }

  function acceptTrashIndex(raw) {
    library.trashIndexLoading = false
    if (library.trashIndexSaving || (library.trashIndexError !== "" && !library.trashIndexNeedsRead)) return
    var parsed = null
    try { parsed = Store.parseJson(raw) } catch (e) {}
    var listed = Store.trashEntriesOf(parsed)
    if (!parsed || (parsed.version !== undefined && parsed.version !== 1) || !Array.isArray(parsed.entries) || listed.length !== parsed.entries.length) {
      library.trashIndexNeedsRead = true
      library.trashIndexError = library.t("trash index is invalid — repair index.json, then ctrl+s to reload")
      return
    }
    library.trashEntries = listed
    library.trashIndexNeedsRead = false
    library.trashIndexError = ""
  }

  function ready() {
    if (library.busy) { library.message = library.t("finishing the previous operation…"); return false }
    if (library.trashIndexError !== "") { library.message = library.trashIndexError; return false }
    return true
  }

  readonly property var rows: library.inTrash
    ? Store.sortedTrash(library.trashEntries)
    : Store.filterEntries(library.entries, library.dir, library.query)

  // ----------------------------------------------------------------- browsing
  function show() {
    library.query = ""
    library.searching = false
    library.promptLabel = ""
    library.input = ""
    library.message = ""
    library.pendingDelete = ""
    library.index = 0
    library.dir = Store.parentOf(library.currentBoard)
    library.inTrash = false
    library.showing = true
    library.refreshTrashIndex()
    library.rescan()
  }

  function hide() {
    library.showing = false
    library.promptLabel = ""
    library.query = ""
    library.searching = false
    library.closed()
  }

  function rescan() { scanProc.running = true }

  function clamp() {
    var n = library.rows.length
    if (n === 0) library.index = 0
    else if (library.index >= n) library.index = n - 1
    else if (library.index < 0) library.index = 0
  }

  function current() {
    var rows = library.rows
    if (library.index < 0 || library.index >= rows.length) return null
    return rows[library.index]
  }

  // Enter descends into a folder or opens a board.
  function enter() {
    // Opening a board or folder does not touch the trash, so a broken trash
    // index must not block it; restoreCurrent() checks the index itself.
    if (library.busy) { library.message = library.t("finishing the previous operation…"); return }
    var e = library.current()
    if (!e) return
    if (library.inTrash) { library.restoreCurrent(); return }
    if (e.dir) {
      library.dir = e.path
      library.query = ""
      library.index = 0
      return
    }
    library.openRequested(e.path, false)
    library.hide()
  }

  function up() {
    if (library.searching) { library.searching = false; library.query = ""; library.index = 0; return }
    if (library.dir === "") return
    var leaving = library.dir
    library.dir = Store.parentOf(leaving)
    library.index = 0
    // Land on the folder we just came out of, the way cd .. leaves you.
    var rows = library.rows
    for (var i = 0; i < rows.length; i++) if (rows[i].path === leaving) library.index = i
  }

  function ask(action, label, initial) {
    library.action = action
    library.promptLabel = label
    library.input = initial || ""
  }

  function cancelPrompt() {
    library.action = ""
    library.promptLabel = ""
    library.input = ""
  }

  function commitPrompt() {
    if (!library.ready()) return
    var name = library.input.trim()
    var action = library.action
    library.promptLabel = ""
    library.input = ""
    library.action = ""
    if (!Store.nameIsValid(name)) { library.message = library.t("use a name without slashes or control characters"); return }

    if (action === "board") {
      var path = Store.uniquePath(library.entries, library.dir, name, false)
      library.createBoard(path)
    } else if (action === "folder") {
      var dir = Store.uniquePath(library.entries, library.dir, name, true)
      mkdirProc.command = library.fileCommand("mkdir", [library.boardsDir, dir])
      mkdirProc.running = true
    } else if (action === "rename" || action === "rename-current") {
      if (library.boardConflicted) {
        library.message = library.t("two versions of this board exist — esc, then ctrl+s to choose")
        return
      }
      library.aboutToRename()
      if (!library.boardSettled) {
        library.message = library.t("finish saving before renaming; try again")
        return
      }
      var e = action === "rename-current" ? {path: library.currentBoard, dir: false} : library.current()
      if (!e) return
      if (name === Store.displayName(e)) { library.hide(); return }
      var target = Store.uniquePath(library.entries, Store.parentOf(e.path), name, e.dir)
      moveProc.command = library.fileCommand("move", [library.boardsDir, e.path, library.boardsDir, target,
                                                      library.versionsOf(e.path), library.versionsOf(target), library.versionsDir])
      moveProc.renamedFrom = e.path
      moveProc.renamedTo = target
      moveProc.running = true
    }
  }

  // A new board is created by pointing at it and saving: the file appears with
  // an empty board in it, which is also what makes it the open one.
  function createBoard(path) {
    library.openRequested(path, true)
    library.hide()
  }

  // True when this entry is, or contains, a board that is open.
  function holdsOpenBoard(e) {
    var open = library.openBoards.concat([library.currentBoard])
    for (var i = 0; i < open.length; i++) {
      if (!e.dir && e.path === open[i]) return true
      if (e.dir && open[i].indexOf(e.path + "/") === 0) return true
    }
    return false
  }

  function deleteCurrent() {
    if (!library.ready()) return
    var e = library.current()
    if (!e) return

    if (library.inTrash) {
      // Inside the trash there is nowhere further to put something, so this
      // one really does destroy it.
      if (library.pendingDelete !== e.file) {
        library.pendingDelete = e.file
        library.message = library.t("press x again to destroy %1 for good", Store.baseName(e.path))
        return
      }
      library.pendingDelete = ""
      library.message = ""
      purgeProc.entryFile = e.file
      purgeProc.command = library.fileCommand("purge", [library.trashDir, e.file, library.versionsInTrash(e.file), library.versionsDir])
      purgeProc.running = true
      return
    }

    // Refuse to delete the open board, or the folder it lives in.
    if (library.holdsOpenBoard(e)) {
      library.message = library.t("that is a board you have open — switch away first")
      return
    }
    if (library.pendingDelete !== e.path) {
      library.pendingDelete = e.path
      library.message = e.dir ? library.t("press x again to move %1/ and everything in it to the trash", Store.displayName(e))
                              : library.t("press x again to move %1 to the trash", Store.displayName(e))
      return
    }
    library.pendingDelete = ""
    library.message = ""

    var stamp = Qt.formatDateTime(new Date(), "yyyyMMdd-hhmmss")
    var file = Store.trashFile(library.trashEntries, e.path, stamp)
    trashProc.pendingEntry = { file: file, path: e.path, dir: e.dir, at: stamp }
    trashProc.command = library.fileCommand("move", [library.boardsDir, e.path, library.trashDir, file,
                                                     library.versionsOf(e.path), library.versionsInTrash(file), library.versionsDir])
    trashProc.running = true
  }

  function restoreCurrent() {
    if (!library.ready()) return
    var e = library.current()
    if (!e || !library.inTrash) return
    restoreProc.entryFile = e.file
    restoreProc.command = library.fileCommand("move", [library.trashDir, e.file, library.boardsDir, e.path,
                                                       library.versionsInTrash(e.file), library.versionsOf(e.path), library.versionsDir])
    restoreProc.running = true
  }

  // A failed rollback or a late edit can leave a private recovery copy.
  // The browser may have closed while the helper was running.
  function moveFeedback(code, path, reason) {
    if (code === 0 && !path) return
    var message = reason
    if (code === 0) message = library.t("moved — check for later edits in %1", path)
    else if (code === 7) message = library.t("move stopped — the original changed during the copy")
    else if (code === 9 && path) message = library.t("move failed — recover the original from %1", path)
    if (library.showing) library.message = message
    else library.notice(message)
  }

  function toggleTrash() {
    library.inTrash = !library.inTrash
    library.index = 0
    library.query = ""
    library.searching = false
    library.pendingDelete = ""
    library.message = ""
    if (library.inTrash) library.refreshTrashIndex()
  }

  function saveTrashIndex(entries) {
    library.trashEntries = entries
    library.trashIndexSaving = true
    library.trashIndexNeedsRead = false
    library.trashIndexError = ""
    trashIndexFile.setText(Store.writeTrash(entries))
  }

  function key(event) {
    if (event.key === Qt.Key_S && (event.modifiers & Qt.ControlModifier)) {
      library.retryTrashIndex()
      event.accepted = true
      return
    }
    var text = event.text

    // Arming a delete lasts exactly until the next keystroke.
    if (text !== "x") {
      library.pendingDelete = ""
      library.message = ""
    }

    // While typing a name, every printable key is input.
    if (library.promptLabel !== "") {
      if (event.key === Qt.Key_Escape) library.cancelPrompt()
      else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) library.commitPrompt()
      else if (event.key === Qt.Key_Backspace) library.input = library.input.slice(0, -1)
      else if (text && text >= " ") library.input += text
      else return
      event.accepted = true
      return
    }

    // While searching, printable keys extend the query; the arrow keys and
    // Enter still navigate the results.
    if (library.searching && text && text >= " ") {
      library.query += text
      library.index = 0
      event.accepted = true
      return
    }

    if (event.key === Qt.Key_Escape) {
      if (library.inTrash) { library.toggleTrash() }
      else if (library.searching) {
        library.searching = false
        library.query = ""
        library.index = 0
      } else library.hide()
    }
    else if (event.key === Qt.Key_Down || text === "j") { library.index += 1; library.clamp() }
    else if (event.key === Qt.Key_Up || text === "k") { library.index -= 1; library.clamp() }
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || text === "l"
             || event.key === Qt.Key_Right) library.enter()
    else if (event.key === Qt.Key_Left || text === "h") library.up()
    else if (event.key === Qt.Key_Backspace) {
      if (library.searching) {
        library.query = library.query.slice(0, -1)
        if (library.query === "") library.searching = false
        library.index = 0
      } else library.up()
    }
    else if (text === "/") { library.searching = true; library.query = ""; library.index = 0 }
    else if (library.inTrash && ["a", "A", "r"].indexOf(text) >= 0) library.message = library.t("enter: restore this item · t: return to boards")
    else if (text === "a") library.ask("board", library.t("new board:"), "")
    else if (text === "A") library.ask("folder", library.t("new folder:"), "")
    else if (text === "r") {
      var e = library.current()
      if (e) library.ask("rename", library.t("rename to:"), Store.displayName(e))
    }
    else if (text === "x") library.deleteCurrent()
    else if (text === "t") library.toggleTrash()
    else if (text === "g") { library.index = 0 }
    else if (text === "G") { library.index = library.rows.length - 1; library.clamp() }
    else return
    event.accepted = true
  }

  function retryTrashIndex() {
    if (library.trashIndexLoading || library.trashIndexSaving || library.trashIndexError === "") return
    if (library.trashIndexNeedsRead) library.refreshTrashIndex()
    else library.saveTrashIndex(library.trashEntries)
  }
  // Everything a closed board forgets: the browser comes back shut, on no
  // prompt, search or half-armed delete.
  function reset() {
    library.showing = false
    library.promptLabel = ""
    library.input = ""
    library.action = ""
    library.query = ""
    library.searching = false
    library.message = ""
    library.pendingDelete = ""
  }


  BoardProcess {
    id: scanProc
    command: ["find", library.boardsDir, "-mindepth", "1", "-printf", "%y\\t%P\\n"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        library.entries = Store.parseListing(text)
        library.clamp()
      }
    }
  }

  BoardFileProcess {
    id: mkdirProc
    onExited: function(code) {
      if (code !== 0) library.message = library.t("could not create that folder")
      library.rescan()
    }
  }

  BoardFileProcess {
    id: moveProc
    property string renamedFrom: ""
    property string renamedTo: ""
    stdout: StdioCollector { id: renameRecovery; waitForEnd: true }
    onExited: function (code) {
      // Follow every open board, whether it was renamed itself or sits inside
      // a folder that was. The list is read once: following one changes it.
      if (code === 0) {
        var from = moveProc.renamedFrom
        var open = library.openBoards.concat([library.currentBoard])
        var moved = {}
        for (var i = 0; i < open.length; i++) {
          if (moved[open[i]] === true) continue
          moved[open[i]] = true
          if (open[i] === from) library.openBoardMoved(from, moveProc.renamedTo)
          else if (open[i].indexOf(from + "/") === 0)
            library.openBoardMoved(open[i], moveProc.renamedTo + open[i].slice(from.length))
        }
      }
      library.moveFeedback(code, renameRecovery.text, library.t("could not rename that; destination exists or path is unavailable"))
      library.rescan()
    }
  }

  BoardFileProcess {
    id: trashProc
    property var pendingEntry: null
    stdout: StdioCollector { id: trashRecovery; waitForEnd: true }
    onExited: function (code) {
      if (code === 0 && trashProc.pendingEntry) {
        var next = library.trashEntries.slice()
        next.push(trashProc.pendingEntry)
        library.saveTrashIndex(next)
        if (!trashRecovery.text) library.notice(library.t("moved to the trash · t in the browser to get it back"))
      }
      library.moveFeedback(code, trashRecovery.text, library.t("could not move that to the trash"))
      trashProc.pendingEntry = null
      library.rescan()
    }
  }

  BoardFileProcess {
    id: restoreProc
    property string entryFile: ""
    stdout: StdioCollector { id: restoreRecovery; waitForEnd: true }
    onExited: function (code) {
      if (code === 0) {
        library.saveTrashIndex(Store.withoutTrash(library.trashEntries, restoreProc.entryFile))
        library.message = library.t("restored")
      }
      library.moveFeedback(code, restoreRecovery.text, library.t("could not restore that; something is in its place"))
      restoreProc.entryFile = ""
      library.rescan()
    }
  }

  BoardFileProcess {
    id: purgeProc
    property string entryFile: ""
    onExited: function (code) {
      if (code === 0) library.saveTrashIndex(Store.withoutTrash(library.trashEntries, purgeProc.entryFile))
      else library.message = library.t("could not remove that trash entry")
      purgeProc.entryFile = ""
    }
  }

  FileView {
    id: trashIndexFile
    path: library.trashIndexPath
    watchChanges: false
    atomicWrites: true
    printErrors: false
    onLoaded: library.acceptTrashIndex(text())
    onLoadFailed: function(error) {
      library.trashIndexLoading = false
      if (library.trashIndexSaving || !library.trashIndexNeedsRead) return
      if (error === FileViewError.FileNotFound) {
        library.trashEntries = []
        library.trashIndexNeedsRead = false
        library.trashIndexError = ""
      } else library.trashIndexError = library.t("trash index could not be read — ctrl+s to retry")
    }
    onSaved: { library.trashIndexSaving = false; library.trashIndexError = "" }
    onSaveFailed: {
      library.trashIndexSaving = false
      library.trashIndexError = library.t("trash index could not be saved — ctrl+s to retry; keep the board open")
      library.message = library.trashIndexError
    }
  }
}
