import QtQuick
import Quickshell.Io

// Process wrapper that always delivers exited(127, 0) when Quickshell fails
// to start an executable (where Process emits runningChanged without exited).
Item {
  id: runner
  property var command: []
  property bool running: false
  property alias stdout: worker.stdout
  property alias stderr: worker.stderr
  property bool stdinEnabled: false
  property bool ready: false
  property bool pending: false
  property bool began: false
  property int serial: 0
  signal started()
  signal exited(int exitCode, int exitStatus)
  function write(text) { worker.write(text) }
  function launch() {
    serial++
    pending = true
    began = false
    worker.command = command.slice()
    worker.stdinEnabled = stdinEnabled
    worker.running = true
  }
  function finish(code, status) {
    if (!pending) return
    pending = false
    running = false
    // Ended by a signal: the code is the signal's number, and 9 or 11 would
    // be read as one of the helper's own answers. What it had done by then is
    // not known.
    exited(status !== 0 ? 128 + code : code, status)
  }
  onRunningChanged: {
    if (!ready) return
    if (running) launch()
    else {
      pending = false
      if (worker.running) worker.running = false
    }
  }
  Component.onCompleted: {
    ready = true
    if (running) launch()
  }
  onStdinEnabledChanged: if (worker.running) worker.stdinEnabled = stdinEnabled
  Process {
    id: worker
    onStarted: {
      runner.began = true
      runner.started()
    }
    onExited: function(code, status) { runner.finish(code, status) }
    onRunningChanged: {
      if (running || !runner.pending) return
      const attempt = runner.serial
      // Let a real exit arrive first. A failed launch has no such signal.
      Qt.callLater(function() {
        if (runner.serial === attempt && runner.pending && !runner.began && !worker.running)
          runner.finish(127, 0)
      })
    }
  }
}
