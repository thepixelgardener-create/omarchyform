import QtQuick
import Quickshell
import Quickshell.Io
import "../.."
import "../../BoardStore.js" as Store

ShellRoot {
  id: test
  property string dir: Quickshell.env("OMARCHYFORM_TEST_DIR")
  property int round: 0
  property string secret: "private-note-秘密 🔒"
  property var samples: [secret + "\n'quoted' $HOME\n\n", "--help", secret.repeat(20000)]
  property string expected: ""
  function check(ok, message) {
    if (!ok) { console.error("FAIL: " + message); Qt.quit(); throw new Error(message) }
  }
  function read(name) {
    reader.path = ""; reader.path = test.dir + "/" + name
    reader.reload(); reader.waitForJob(); return reader.text()
  }
  FileView { id: reader; blockLoading: true; blockAllReads: true; printErrors: false }
  FileView { id: failure; path: test.dir + "/fail-copy"; printErrors: false }
  Item {
    id: ctl
    // What it says, as written: these suites read English.
    function t(text, a, b, c) { return Store.translated(null, text, [a, b, c]) }
    function tn(one, other, count, a, b) { return Store.translatedCount(null, "en", one, other, count, [a, b]) }
    function tv(text) { return text }
    property alias items: items
    ListModel { id: items }
    function fileCommand(action, args) {
      if (action === "clipcopy") test.check(args.length === 0, "helper argv contains no note text")
      return ["bash", test.dir + "/BoardFiles.sh", action].concat(args)
    }
    function flash(message, kind) {
      test.check(test.round < 4, "clipboard failure must not report success")
      test.check(kind === "copy", "copy success feedback")
      test.check(test.read("copied") === test.expected, "exact clipboard bytes including Unicode and trailing newlines")
      test.check(test.read("copy-argc") === "2", "wl-copy is told the type and nothing else")
      test.check(test.read("copy-argv").indexOf(test.secret) === -1, "process metadata excludes private text")
      test.round++
      if (test.round === 4) failure.setText("fail")
      else Qt.callLater(test.next)
    }
    function report(message, kind) {
      test.check(test.round === 4 && kind === "copy", "clipboard failure feedback")
      console.log("CLIPBOARD_TESTS_PASSED")
      Qt.quit()
    }
  }
  Item {
    id: other
    function t(text) { return text }
    function tn(one, many, count) { return ctl.tn(one, many, count) }
    function flash(message, kind) { test.check(false, "success went to the other pane") }
    function report(message, kind) { test.check(false, "failure went to the other pane") }
  }
  function next() {
    items.clear()
    expected = samples[round % samples.length]
    items.append({kind: "note", itext: expected})
    // The first copy also exercises multiple selected notes.
    if (round === 0) {
      items.append({kind: "note", itext: "second note"})
      expected += "\n\nsecond note"
    }
    exchange.ctl = ctl
    if (round >= 3) exchange.copyLabel(ctl, expected)
    else exchange.copyItems(ctl, round === 0 ? [1, 0] : [0])
    // Focus moves before the child can return a result, including on failure.
    exchange.ctl = other
    items.setProperty(0, "itext", "edited after copying")
  }
  BoardExchange {
    id: exchange
    ctl: ctl
    onFinished: test.check(false, "copy must answer the pane that asked")
    onFailed: test.check(false, "copy errors must answer the pane that asked")
  }
  Connections { target: failure; function onSaved() { test.next() } }
  Component.onCompleted: Qt.callLater(test.next)
}
