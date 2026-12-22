import QtQuick
import Quickshell
import Quickshell.Io

ShellRoot {
  id: test
  property string dir: Quickshell.env("OMARCHYFORM_TEST_DIR")
  property int failures: 0
  property int rawFailures: 0
  function check(value, message) {
    if (!value) { console.error("FAIL: " + message); Qt.exit(1); throw new Error(message) }
  }
  BoardProcess {
    id: rawRunner
    command: [test.dir + "/missing-binary-for-test"]
    onExited: function(code) {
      if (test.rawFailures === 0) {
        test.check(code === 127, "BoardProcess reports missing executable as 127")
        test.check(!rawRunner.running, "BoardProcess clears running after failed start")
        test.rawFailures++
        rawRunner.command = ["/bin/true"]
        rawRunner.running = true
      } else {
        test.check(code === 0 || code === 137, "BoardProcess recovers on retry")
        if (code === 0) {
          // One that is killed did not answer: signal 9 is not an exit of 9,
          // which has a meaning of its own.
          rawRunner.command = ["/bin/bash", "-c", "kill -9 $$"]
          rawRunner.running = true
          return
        }
        console.log("PROCESSFAILURE_TESTS_PASSED")
        Qt.quit()
      }
    }
  }
  BoardPersistence {
    id: writer
    timeoutMs: 100
    onFailed: function(message) {
      test.failures++
      test.check(!writer.busy, "failed launch releases writer")
      test.check(message.indexOf("Python 3") >= 0, "missing dependency is explained")
      if (test.failures === 1) {
        test.check(writer.save(test.dir + "/board.json", "retry without dependency"), "retry accepted")
      } else if (test.failures === 2) {
        repair.running = true
      } else test.check(false, "only two failed launches")
    }
    onCompleted: function(path, contents) {
      test.check(test.failures === 2, "failed starts complete exactly once")
      test.check(contents === "after repair", "successful retry retains its request")
      reader.path = path
      reader.reload(); reader.waitForJob()
      test.check(reader.text() === contents, "retry writes its content")
      rawRunner.running = true
    }
  }
  FileView { id: reader; blockLoading: true; blockAllReads: true; printErrors: false }
  Process {
    id: repair
    command: ["/bin/ln", "-s", "/usr/bin/python3", test.dir + "/stubs/python3"]
    onExited: function(code) {
      test.check(code === 0, "repair fixture")
      test.check(writer.save(test.dir + "/board.json", "after repair"), "retry after repair accepted")
    }
  }
  Component.onCompleted: test.check(writer.save(test.dir + "/board.json", "not saved"), "first request accepted")
  Timer { running: true; interval: 5000; onTriggered: test.check(false, "failed launch or recovery hung") }
}
