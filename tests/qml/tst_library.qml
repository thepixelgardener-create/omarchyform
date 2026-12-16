import QtQuick
import Quickshell
import Quickshell.Io
import "../.."

ShellRoot {
  id: test
  property string dir: Quickshell.env("OMARCHYFORM_TEST_DIR")
  property int stage: -1
  property string notice: ""
  property string stranded: ""

  function check(condition, message) {
    if (!condition) { console.error("FAIL: " + message); Qt.exit(1); throw new Error(message) }
  }
  function checkRecovery(message, source, contents) {
    var match = message.match(/\/\.omarchyform-park-[^/]+\/entry/)
    test.check(match && message.indexOf(source + match[0]) >= 0, "missing recovery path for " + contents)
    reader.path = source + match[0]
    reader.reload()
    reader.waitForJob()
    test.check(reader.text() === contents, "the reported path holds the original " + contents)
  }

  FileView { id: reader; blockLoading: true; blockAllReads: true; printErrors: false }
  BoardLibrary {
    id: library
    boardsDir: test.dir + "/boards"
    trashDir: test.dir + "/trash"
    trashIndexPath: library.trashDir + (test.stage < 0 ? "/too-large.json" : "/index.json")
    helperScript: test.dir + "/failed-move.py"
    currentBoard: "open.json"
    onNotice: function(message) { test.notice = message }
    onTrashIndexSavingChanged: test.check(test.stage >= 4 || !library.trashIndexSaving, "failed move wrote the trash index")
    onOpenBoardMoved: test.check(false, "failed rename moved the open board")
    onOpenBoardMoveFailed: function(from) { test.stranded = from }
  }

  Component.onCompleted: library.show()
  Timer {
    interval: 20
    repeat: true
    running: true
    onTriggered: {
      if (library.busy) return
      if (test.stage < 0) {
        test.check(library.trashIndexError !== "" && library.trashIndexNeedsRead, "refuse an index one byte past the limit")
        test.stage = 0
        return
      }
      if (test.stage < 4)
        test.check(library.trashEntries.length === 1 && library.trashEntries[0].file === "old.json",
                   "failed move changed the trash index")
      if (test.stage === 0) {
        if (!library.entries.length) return
        library.deleteCurrent()
        library.deleteCurrent()
      } else if (test.stage === 1) {
        test.checkRecovery(library.recoveryMessage, library.boardsDir, "draft")
        library.inTrash = true
        library.restoreCurrent()
      } else if (test.stage === 2) {
        test.checkRecovery(library.recoveryMessage, library.trashDir, "old")
        library.inTrash = false
        library.ask("rename-current", "rename to:", "renamed")
        library.commitPrompt()
        library.hide()
      } else if (test.stage === 3) {
        if (library.entries.some(e => e.path === "open.json")) return
        test.checkRecovery(test.notice, library.boardsDir, "open")
        test.check(test.stranded === "open.json", "warn the open document when neither name is safe")
        test.check(library.recoveryHistory.length === 3, "the newer notice keeps both previous recovery paths")
        test.check(library.recoveryMessage === test.notice, "closed browser remembers the recovery path")
        test.check(library.entries.length === 1 && library.entries[0].path === "late.json",
                   "parked entries stay out of the library")
        library.showing = true
        library.deleteCurrent()
        library.deleteCurrent()
      } else if (test.stage === 4) {
        test.check(library.trashIndexError !== "" && library.pendingTrash, "a stale index write stays pending")
        reader.path = library.trashIndexPath
        reader.reload()
        reader.waitForJob()
        test.check(reader.text().includes("after-peek.json") && !reader.text().includes("late.json"),
                   "the stale write must leave the later edit untouched")
        library.retryTrashIndex()
      } else if (test.stage === 5) {
        test.check(library.recoveryMessage.indexOf("moved — original kept at ") === 0, "a completed copy reports retention")
        test.checkRecovery(library.recoveryMessage, library.boardsDir, "late-edit")
        test.check(!library.trashIndexError && !library.pendingTrash &&
                   library.trashEntries.length === 4 && library.trashEntries[3].path === "late.json",
                   "published board missing from the trash index")
        reader.path = library.trashIndexPath
        reader.reload()
        reader.waitForJob()
        test.check(reader.text().includes("concurrent.json") && reader.text().includes("after-peek.json") && reader.text().includes("late.json"),
                   "the move must keep the concurrent index entry on disk")
        library.toggleTrash()
      } else if (test.stage === 6) {
        test.check(!library.rows.some(e => e.path === "link"), "a symlink cannot be recovered as a board")
        library.index = library.rows.findIndex(e => e.path === "work__x/my~1folder" && e.dir)
        test.check(library.index >= 0, "the crash left a recoverable, unindexed folder")
        library.restoreCurrent()
      } else {
        reader.path = library.boardsDir + "/work__x/my~1folder/nested.json"
        reader.reload()
        reader.waitForJob()
        test.check(reader.text() === "after restart", "the unlisted folder returns to its exact path")
        test.check(!library.rows.some(e => e.path === "work__x/my~1folder"), "a restored item leaves the list")
        library.deleteCurrent()
        test.check(library.message.indexOf("recovery files stay") >= 0, "purge explains recovery files")
        library.reset()
        library.show()
        library.trashIndexError = "index error"
        test.checkRecovery(library.recoveryMessage, library.boardsDir, "late-edit")
        console.log("LIBRARY_TESTS_PASSED")
        Qt.quit()
        return
      }
      test.check(library.busy, "move started")
      test.stage++
    }
  }
}
