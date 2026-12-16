import QtQuick
import Quickshell
import Quickshell.Io
import "../.."

ShellRoot {
  id: test
  property string dir: Quickshell.env("OMARCHYFORM_TEST_DIR")
  property string path: dir + "/board with ' quotes.json"
  property int stage: 0
  property string recovery: ""
  property bool uncertain: false
  function check(condition, message) {
    if (!condition) { console.error("FAIL: " + message); Qt.quit(); throw new Error(message) }
  }
  function read(path) { reader.path = path; reader.reload(); reader.waitForJob(); return reader.text() }
  FileView { id: reader; blockLoading: true; blockAllReads: true; printErrors: false }
  BoardPersistence {
    id: writer
    onRecovery: function(message) { test.recovery = message }
    onSyncFailed: test.uncertain = true
    onCompleted: function(path, text) {
      test.check(path === (test.stage === 9 ? test.dir + "/oversize.json" : test.path),
                 "immutable destination: stage " + test.stage + " got " + path + " contents " + text)
      test.check(test.read(path) === text, "saved contents")
      if (test.stage === 0) {
        test.stage = 1
        writer.save(test.path, "second")
      } else if (test.stage === 1) {
        test.check(test.read(path + ".bak") === "first", "previous version backed up")
        test.stage = 2
        writer.save(test.path, "third")
      } else if (test.stage === 2) {
        test.check(test.read(path + ".bak") === "second", "backup advances one version")
        test.stage = 3
        writer.save(test.path + "/child.json", "failed")
      } else if (test.stage === 5) {
        test.check(test.read(path + ".bak") === "third", "retry preserves old version")
        test.stage = 6
        writer.save(test.path + "\0invalid", "must not write")
      } else if (test.stage === 7) {
        test.check(text === "after invalid request", "recovery after rejected header")
        test.stage = 8
        // A FIFO at the board destination must fail immediately instead of blocking.
        writer.save(test.dir + "/fifo.json", "must not hang on fifo")
      } else if (test.stage === 9) {
        test.check(test.read(test.dir + "/oversize.json.bak") === "", "a board too large to open is written over without a copy")
        test.stage = 10
        writer.save(test.path, "after rejected targets")
      } else if (test.stage === 10) {
        test.check(text === "after rejected targets", "recovery after the fifo")
        test.stage = 11
        writer.save(test.dir + "/late-sync.json", "visible")
      } else test.check(false, "unexpected successful write")
    }
    onFailed: function(message) {
      test.check(!writer.busy, "failure releases writer")
      if (test.stage === 3) {
        test.check(test.read(test.path) === "third", "failed write leaves board intact")
        test.stage = 4
        // A directory at the backup destination must fail safely.
        writer.save(test.dir + "/blocked.json", "must not replace original")
      } else if (test.stage === 4) {
        test.check(test.read(test.dir + "/blocked.json") === "original", "backup failure preserves board")
        test.stage = 5
        writer.save(test.path, "retry")
      } else if (test.stage === 6) {
        test.check(test.read(test.path) === "retry", "invalid header leaves board intact")
        test.stage = 7
        writer.save(test.path, "after invalid request")
      } else if (test.stage === 8) {
        test.check(test.read(test.dir + "/fifo.json.bak") === "", "fifo target creates no backup")
        test.stage = 9
        // One larger than a board may be is replaced, and none of it copied.
        writer.save(test.dir + "/oversize.json", "written over")
      } else if (test.stage === 11) {
        test.check(test.uncertain && test.recovery === message, "directory failure must warn of an uncertain save")
        test.check(message.includes(test.dir + "/late-sync.json"), "the notice tells the user where to look")
        test.check(test.read(test.dir + "/late-sync.json") === "visible", "keep the published board")
        test.stage = 12
        test.uncertain = false
        writer.save(test.dir + "/rollback.json", "visible")
      } else if (test.stage === 12) {
        test.check(test.uncertain && test.recovery === message, "failed rollback leaves the save uncertain")
        test.check(message.includes("rollback.json.bak.conflict-"), "the notice contains the original path")
        test.check(test.read(test.dir + "/rollback.json") === "visible", "the unsynced new version is still visible")
        console.log("PERSISTENCE_TESTS_PASSED")
        Qt.quit()
      } else test.check(false, message)
    }
  }
  Component.onCompleted: {
    check(writer.save(path, "first"), "first save accepted")
    check(!writer.save(dir + "/wrong.json", "wrong"), "concurrent save rejected")
  }
}
