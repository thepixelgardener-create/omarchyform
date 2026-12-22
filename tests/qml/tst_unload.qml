import QtQuick
import Quickshell
import Quickshell.Io
import "services" as Host

// The shell takes the plugin down whenever any plugin's files change, with no
// warning and without waiting. What was typed and not yet saved is an earlier
// version of its board at the next start, and says so. Nothing is summoned, so
// no surface is shown.
ShellRoot {
  id: test
  property int ticks: 0
  property int stage: 0
  readonly property string library: Quickshell.env("HOME") + "/.local/share/omarchyform"
  readonly property var plugin: holder.item
  function check(value, message) {
    if (!value) { console.error("FAIL: " + message); Qt.exit(1); throw new Error(message) }
  }
  Host.PluginShellApi { id: facade; pluginId: "thepixelgardener.omarchyform" }
  Loader {
    id: holder
    sourceComponent: Component { Omarchyform { shell: facade; manifest: ({ id: facade.pluginId }) } }
  }
  Process {
    id: listing
    command: ["bash", "-c", "cd \"$1\" && find backups -name 'unsaved-*' -printf 'unsaved\\n'; find versions/v1/board.json -type f -exec cat {} +", "-", test.library]
    stdout: StdioCollector { id: found; waitForEnd: true }
  }
  Timer {
    interval: 20
    repeat: true
    running: true
    onTriggered: {
      test.ticks++
      test.check(test.ticks < 700, "stuck at stage " + test.stage)
      var pane = test.plugin ? test.plugin.activePane : null
      if (test.stage === 0 && pane && pane.boardLoaded && pane.canEdit && pane.currentBoard !== "") {
        pane.addItem("note", 0, 0)
        test.stage = 1
      } else if (test.stage === 1 && pane.items.count === 1 && !pane.saving && !pane.waiting && pane.saveError === "") {
        pane.items.setProperty(0, "itext", "typed and not saved")
        pane.scheduleSave()
        test.check(pane.waiting, "the change is not on disk yet")
        holder.active = false
        listing.running = true
        test.stage = 2
      } else if (test.stage === 2 && !listing.running) {
        test.check(found.text.indexOf("unsaved\n") === 0, "what was on screen is written on the way out: " + found.text)
        holder.active = true
        test.stage = 3
      } else if (test.stage === 3 && pane && pane.boardLoaded && pane.canEdit) {
        test.check(pane.items.get(0).itext === "", "the board opens as it was last saved")
        test.check(pane.statusText.indexOf("Earlier versions") > 0, "and says where the rest is: " + pane.statusText)
        listing.running = true
        test.stage = 4
      } else if (test.stage === 4 && !listing.running) {
        test.check(found.text.indexOf("unsaved\n") < 0 && found.text.indexOf("typed and not saved") > 0, "it is an earlier version now: " + found.text)
        console.log("UNLOAD_TESTS_PASSED")
        Qt.quit()
      }
    }
  }
}
