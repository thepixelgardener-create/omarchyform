import QtQuick
import Quickshell
import "services" as Host

// node tests/omarchy.js --live --link-history
// Keep the real document, ListModels and edit paths. Leave the window closed
// so the cost of the scene graph and canvas doesn't obscure that of history.
ShellRoot {
  id: test
  property int step: -1
  property int ticks: 0
  Host.PluginShellApi { id: facade; pluginId: "thepixelgardener.omarchyform" }
  Omarchyform { id: plugin; shell: facade; manifest: ({ id: facade.pluginId }) }
  function check(ok, what) {
    if (!ok) { console.error("FAIL: " + what); Qt.exit(1); throw new Error(what) }
  }
  function label(n) { return String(n).padEnd(64, "x") }
  Timer {
    interval: 30
    repeat: true
    running: true
    onTriggered: {
      var pane = plugin.activePane
      test.check(++test.ticks < 400, "dense history completed")
      if (!pane.boardLoaded || !pane.canEdit) return
      if (test.step < 0) {
        pane.openBoard("dense.json", false)
        test.step = 0
        return
      }
      if (pane.currentBoard !== "dense.json") return
      test.check(pane.links.count === 20000, "all connectors loaded")
      var n = test.step, started = Date.now()
      if (n === 18) {
        if (pane.waiting || pane.saving) return
        test.check(pane.saveError === "", "the edited board saved")
        console.log("OMARCHY_TESTS_PASSED")
        Qt.quit()
        return
      }
      if (n < 12) {
        pane.selectLink(1, 2)
        pane.beginLinkEdit()
        pane.commitLinkEdit(test.label(n))
      } else if (n < 15) pane.undo()
      else pane.redo()
      var elapsed = Date.now() - started
      var expected = n < 12 ? n : n < 15 ? 22 - n : n - 6
      test.check(pane.links.get(0).llabel === test.label(expected), "label at step " + n)
      var kept = pane.doc.undoStack.concat(pane.doc.redoStack)
      var bytes = 0, rows = 0
      for (var i = 0; i < kept.length; i++) {
        bytes += kept[i].labelBytes
        rows += kept[i].links.length
      }
      test.check(kept.length === Math.min(6, n + 1), "the farthest snapshot expires first")
      test.check(bytes === 1280000 * kept.length && rows === 20000 * kept.length, "history cost")
      console.log("LINK_HISTORY " + JSON.stringify({ step: n, ms: elapsed, undo: pane.doc.undoStack.length,
        redo: pane.doc.redoStack.length, rows: rows, labelBytes: bytes }))
      test.step++
    }
  }
}
