import QtQuick
import Quickshell
import Quickshell.Io

ShellRoot {
  id: test
  property string dir: Quickshell.env("OMARCHYFORM_TEST_DIR")
  property bool delayed: false
  property int completions: 0
  function check(value, message) {
    if (!value) { console.error("FAIL: " + message); Qt.quit(); throw new Error(message) }
  }
  FileView { id: reader; blockLoading: true; blockAllReads: true; printErrors: false }
  BoardPersistence {
    id: writer
    timeoutMs: 20
    onDelayed: {
      test.delayed = true
      test.check(writer.busy, "slow save retains ownership")
      test.check(!writer.save(test.dir + "/wrong.json", "wrong"), "retry rejected until completion")
    }
    onFailed: function(message) { test.check(false, message) }
    onCompleted: function(path, text) {
      test.check(path === test.dir + "/slow.json", "completion retains original destination")
      test.completions++
      if (test.completions === 1) {
        test.check(test.delayed, "watchdog exercised")
        test.check(text === "first", "slow save retains original contents")
        reader.path = path + ".bak"
        reader.reload(); reader.waitForJob()
        test.check(reader.text() === "previous", "backup completes before replacement")
        test.check(writer.save(path, "second"), "new write accepted after completion")
      } else {
        test.check(text === "second", "subsequent save succeeds")
        console.log("TIMEOUT_TESTS_PASSED")
        Qt.quit()
      }
    }
  }
  Process {
    id: holdLock
    command: ["python3", "-c",
      'import fcntl, sys, time\nf = open(sys.argv[1], "a+b")\nfcntl.flock(f, fcntl.LOCK_EX)\nprint("locked", flush=True)\ntime.sleep(0.25)\n',
      test.dir + "/slow.json.lock"]
    stdout: SplitParser {
      onRead: function(line) {
        if (line.trim() === "locked") test.check(writer.save(test.dir + "/slow.json", "first"), "slow save starts")
      }
    }
  }
  Component.onCompleted: {
    holdLock.running = true
  }
}
