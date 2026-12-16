import QtQuick
import Quickshell
import Quickshell.Io
import "../.."

ShellRoot {
  id: test
  property string dir: Quickshell.env("OMARCHYFORM_TEST_DIR")
  property int stage: 0
  property string notice: ""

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
    trashIndexPath: library.trashDir + "/index.json"
    helperScript: test.dir + "/failed-move.py"
    currentBoard: "open.json"
    onNotice: function(message) { test.notice = message }
    onTrashIndexSavingChanged: test.check(test.stage === 4 || !library.trashIndexSaving, "failed move wrote the trash index")
    onOpenBoardMoved: test.check(false, "failed rename moved the open board")
  }

  Component.onCompleted: library.show()
  Timer {
    interval: 20
    repeat: true
    running: true
    onTriggered: {
      if (library.busy) return
      if (test.stage < 4)
        test.check(library.trashEntries.length === 1 && library.trashEntries[0].file === "old.json",
                   "failed move changed the trash index")
      if (test.stage === 0) {
        if (!library.entries.length) return
        library.deleteCurrent()
        library.deleteCurrent()
      } else if (test.stage === 1) {
        test.checkRecovery(library.message, library.boardsDir, "draft")
        library.inTrash = true
        library.restoreCurrent()
      } else if (test.stage === 2) {
        test.checkRecovery(library.message, library.trashDir, "old")
        library.inTrash = false
        library.ask("rename-current", "rename to:", "renamed")
        library.commitPrompt()
        library.hide()
      } else if (test.stage === 3) {
        if (library.entries.some(e => e.path === "open.json")) return
        test.checkRecovery(test.notice, library.boardsDir, "open")
        test.check(library.entries.length === 1 && library.entries[0].path === "late.json",
                   "parked entries stay out of the library")
        library.showing = true
        library.deleteCurrent()
        library.deleteCurrent()
      } else {
        test.checkRecovery(library.message, library.boardsDir, "late-edit")
        test.check(library.trashEntries.length === 2 && library.trashEntries[1].path === "late.json",
                   "published board missing from the trash index")
        console.log("LIBRARY_TESTS_PASSED")
        Qt.quit()
        return
      }
      test.check(library.busy, "move started")
      test.stage++
    }
  }
}
