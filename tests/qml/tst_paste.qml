import QtQuick
import Quickshell
import Quickshell.Io

// Exercise the real Image status handler on a mounted board. The runner stubs
// only wl-paste, so the user's clipboard and board library stay untouched.
ShellRoot {
  id: test
  property int stage: 0
  property int ticks: 0
  property int closedAt: 0
  property double reportedAt: 0
  property string pasteBoard: ""
  property var pasteDoc: null
  property var labelField: null
  function findLabel(item) {
    if (item.objectName === "connector-label") return item
    for (var i = 0; i < item.children.length; i++) {
      var found = findLabel(item.children[i])
      if (found) return found
    }
    return null
  }
  function check(ok, message) {
    if (!ok) { console.error("FAIL: " + message); Qt.quit(); throw new Error(message) }
  }
  Omarchyform { id: plugin }
  FileView { id: disk; blockLoading: true; blockAllReads: true }
  // These are write-only signals. There is deliberately no file on first use.
  FileView { id: marker; blockLoading: true; blockAllReads: true; atomicWrites: false; printErrors: false }
  FileView { id: delayed; atomicWrites: false; printErrors: false }
  FileView { id: release; atomicWrites: false; printErrors: false }
  Timer {
    interval: 50
    repeat: true
    running: true
    onTriggered: {
      test.check(++test.ticks < 550, "paste completed at stage " + test.stage)
      if (test.stage === 0 && plugin.activePane.boardLoaded) {
        plugin.windowMode = true
        plugin.open("{}")
        test.stage = 1
      } else if (test.stage === 1 && plugin.activePane.activeBoard) {
        plugin.activePane.pasteClipboard()
        test.stage = 2
      } else if (test.stage === 2 && plugin.activePane.items.count === 1) {
        test.check(plugin.activePane.items.get(0).kind === "image", "paste creates an image")
        test.check(plugin.activePane.imageQueue.length === 0, "image probe completes")
        test.check(plugin.activePane.items.get(0).iw === 60 && plugin.activePane.items.get(0).ih === 60,
                   "uses decoded dimensions with minimum size")
        plugin.activePane.pasteClipboard()
        test.stage = 3
      } else if (test.stage === 3 && plugin.activePane.items.count === 2) {
        test.check(plugin.activePane.items.get(0).isrc !== plugin.activePane.items.get(1).isrc, "repeat paste has its own file")
        plugin.activePane.undo()
        test.check(plugin.activePane.items.count === 1, "undo removes one paste")
        plugin.activePane.redo()
        test.check(plugin.activePane.items.count === 2, "redo restores paste")
        plugin.activePane.flushSave()
        test.stage = 4
      } else if (test.stage === 4 && plugin.activePane.boardState === "Saved locally") {
        disk.path = plugin.boardsDir + "/" + plugin.activePane.currentBoard
        disk.reload()
        disk.waitForJob()
        var saved = JSON.parse(disk.text())
        test.check(saved.items.length === 2 && saved.items[0].kind === "image", "pasted images persist")

        test.pasteBoard = plugin.activePane.currentBoard
        test.pasteDoc = plugin.activePane.doc
        delayed.path = Quickshell.env("OMARCHYFORM_TEST_DIR") + "/delay-clipboard"
        delayed.setText("x")
        delayed.waitForJob()
        plugin.activePane.pasteClipboard()
        plugin.activePane.openBoard("from-cli.json", false)
        test.stage = 40
      } else if (test.stage === 40 && plugin.activePane.boardLoaded && plugin.activePane.currentBoard === "from-cli.json") {
        plugin.activePane.openBoard(test.pasteBoard, false)
        test.stage = 41
      } else if (test.stage === 41 && plugin.activePane.boardLoaded && plugin.activePane.currentBoard === test.pasteBoard) {
        test.check(plugin.activePane.doc === test.pasteDoc, "the round trip reuses the document")
        release.path = Quickshell.env("OMARCHYFORM_TEST_DIR") + "/release-clipboard"
        release.setText("x")
        test.stage = 42
      } else if (test.stage === 42) {
        test.check(plugin.activePane.items.count === 2, "the delayed paste does not land on the returned board")
        if (plugin.activePane.failureText === "") return
        test.check(plugin.activePane.failureText === "Board changed; paste again", "the old paste is rejected after the round trip")

        // A new connector can have the same endpoints, document and field.
        // Reopening the editor must not revive the first paste request.
        var pane = plugin.activePane
        pane.clearFailure()
        var a = pane.items.get(0).iid, b = pane.items.get(1).iid
        pane.addLink(a, b)
        pane.selectLink(a, b)
        pane.beginLinkEdit()
        test.labelField = test.findLabel(pane.activeBoard)
        test.check(test.labelField && test.labelField.takesPaste, "the label field accepts a paste")
        pane.pasteInto(test.labelField)
        pane.removeLink()
        pane.addLink(a, b)
        pane.selectLink(a, b)
        pane.beginLinkEdit()
        test.stage = 43
      } else if (test.stage === 43 && plugin.activePane.failureText !== "") {
        test.check(test.labelField.takesPaste && test.labelField.text === "", "the old paste missed the replacement")
        test.check(plugin.activePane.failureText.indexOf("Stopped typing") === 0, "the stale field was rejected")
        test.labelField.text = "a".repeat(60)
        test.labelField.cursorPosition = 60
        plugin.activePane.pasteInto(test.labelField)
        test.stage = 44
      } else if (test.stage === 44 && plugin.activePane.failureText === "Too long to paste here") {
        test.check(test.labelField.text === "a".repeat(60), "an overlength label paste is refused whole")
        test.labelField.selectAll()
        plugin.activePane.pasteInto(test.labelField)
        test.stage = 45
      } else if (test.stage === 45 && test.labelField.text === "delayed-paste") {
        test.check(plugin.activePane.failureText === "", "a successful retry clears the paste error")
        plugin.activePane.commitLinkEdit(test.labelField.text)
        test.check(plugin.activePane.selectedLink.label === "delayed-paste", "the retried paste commits")
        plugin.activePane.removeLink()

        // And what the board does when the clipboard does not answer. The stub
        // refuses while this marker exists, so the failure arrives the way a
        // real one does — a non-zero exit from a subprocess, some time after
        // the keystroke that asked for it.
        marker.path = Quickshell.env("OMARCHYFORM_TEST_DIR") + "/no-clipboard"
        marker.setText("x")
        marker.waitForJob()
        plugin.activePane.statusText = ""
        plugin.activePane.pasteClipboard()
        test.stage = 5
      } else if (test.stage === 5 && plugin.activePane.failureText !== "") {
        test.check(plugin.activePane.failureKind === "paste",
                   "a clipboard with nothing to give is a failure to paste: " + plugin.activePane.failureKind)
        test.check(plugin.activePane.items.count === 2, "and nothing was added")
        // It is a failure, not an acknowledgement: it went to the line that
        // waits rather than the one that fades, and a gesture started
        // afterwards does not take it down.
        //
        // Asked about this message rather than about the whole line being
        // empty. A flash from something earlier can still be inside its two and
        // a half seconds, which has nothing to do with the claim and made this
        // fail about one run in five.
        test.check(plugin.activePane.statusText.indexOf(plugin.activePane.failureText) < 0,
                   "the failure did not also arrive as a flash: " + plugin.activePane.statusText)
        plugin.activePane.selectOnly(0)
        plugin.activePane.toggleLinking()
        test.check(plugin.activePane.failureText !== "", "starting a connector leaves it alone")
        plugin.activePane.back()
        // Only the same operation working says it recovered.
        plugin.activePane.flash("PNG saved · full board, without controls", "png")
        test.check(plugin.activePane.failureText !== "", "another operation working says nothing about it")
        plugin.close()
        plugin.activePane.report("Failure received while closed", "paste")
        test.closedAt = test.ticks
        test.stage = 6
      } else if (test.stage === 6 && test.ticks - test.closedAt > 140) {
        test.check(!plugin.opened, "board stayed closed for seven seconds")
        test.check(plugin.activePane.failureText === "Failure received while closed",
                   "reporting while closed did not start the expiry timer")
        plugin.open("{}")
        test.stage = 7
      } else if (test.stage === 7 && plugin.activePane.activeBoard) {
        test.check(plugin.activePane.failureVisible, "reopening shows the retained failure")
        // Copying out is its own operation: it cannot answer for pasting.
        plugin.activePane.flash("Copied", "copy")
        test.check(plugin.activePane.failureText !== "", "a copy working says nothing about a paste")
        plugin.activePane.flash("Text pasted · enter to edit", "paste")
        test.check(plugin.activePane.failureText === "", "the paste answering does")
        plugin.activePane.report("First visible failure", "paste")
        test.reportedAt = Date.now()
        test.stage = 8
      } else if (test.stage === 8 && Date.now() - test.reportedAt >= 5000) {
        plugin.activePane.report("Second visible failure", "png")
        test.reportedAt = Date.now()
        test.stage = 9
      } else if (test.stage === 9 && Date.now() - test.reportedAt >= 1500) {
        // The first message's six-second deadline has passed. A replacement
        // must still have its own time on screen, not the old timer's remainder.
        test.check(plugin.activePane.failureText === "Second visible failure",
                   "a replacement gets a fresh display interval")
        test.stage = 10
      } else if (test.stage === 10 && Date.now() - test.reportedAt >= 6500) {
        test.check(plugin.activePane.failureText === "", "the replacement eventually expires")
        console.log("OMARCHY_TESTS_PASSED")
        Qt.quit()
      }
    }
  }
}
