import QtQuick
import QtQuick.Window
import QtQuick.Dialogs
import Quickshell.Io
import "BoardStore.js" as Store

// Import/export snapshots are independent of the open board's save pipeline.
Item {
  id: exchange
  objectName: "board-exchange"
  required property var ctl
  property bool busy: false
  property bool firstNote: false
  property string baseName: ""
  property string operation: ""
  property string destination: ""
  property string error: ""
  property string pasteBoard: ""
  // The pane that asked for the paste. Its answer goes there, and only while
  // that pane still shows the board it was asked on, in the same document
  // (BoardPane.stillShows, as a drop is held to): with two panes, the one the
  // keyboard is in by then may be showing another board entirely, and a pane
  // given its board again is a new view of it, not the one pasted into.
  property var pastePane: null
  property int pasteShown: 0
  // What else to say about a copy that was saved, or a board that arrived:
  // both are reported by the controller, which owns the status line.
  property string exportNote: ""
  property string createdNote: ""
  readonly property bool dialogOpen: picker.visible
  signal created(string path, bool editFirst)
  // Two answers, not one with a phrase in it. `finished` is something that
  // happened; `failed` is something the person asked for that did not, and the
  // board ranks the two differently because one can wait and the other cannot.
  // Both carry which operation they are about, so a success can take down the
  // failure it recovered from and leave the rest alone. The kinds are
  // Store.FAILURE_KINDS; "" on a `finished` means it recovers nothing.
  signal finished(string message, string kind)
  signal failed(string message, string kind)
  // A board written into the library that is not the one to open: the copy
  // someone keeps when two versions of a board have to survive.
  signal copied(string name)

  // Every way out of a failed operation comes through here. The busy flag is
  // what refuses the next import, so leaving it set after a failure strands
  // importing and exporting for the rest of the session, and a failure nobody
  // is told about looks exactly like nothing having happened.
  function fail(message, kind) {
    if (exchange.pendingLanded.length > 0) {
      const stranded = exchange.pendingLanded
      exchange.pendingLanded = []
      exchange.discardLandedFiles(stranded)
    }
    error = message
    try { failed(message, kind) } finally { busy = false }
  }

  function stage(text, name, editFirst) {
    if (busy) return false
    busy = true
    return stageImport(text, name, editFirst)
  }

  function writeStaging(op, prefix, name, fallback, text) {
    error = ""
    baseName = Store.nameIsValid(name) ? name : fallback
    operation = op
    // Cleared and deferred: writing in the same turn as the path assignment
    // goes to the path the view still holds, and onSaved never arrives.
    output.path = ""
    output.path = exchange.ctl.dataDir + "/." + prefix + "-" + Date.now() + ".json"
    var body = text
    Qt.callLater(function () { output.setText(body) })
    return true
  }

  // Internal continuation: retain the operation owner between import stages.
  function stageImport(text, name, editFirst) {
    firstNote = editFirst
    return writeStaging("publish", "import", name, "imported", text)
  }

  // Put this text in the library under a name nothing else has, and say what
  // that name turned out to be. The publisher does the same work it does for a
  // new board, so a copy cannot land on top of anything.
  function saveCopy(text, name) {
    if (busy) return false
    busy = true
    return writeStaging("copy", "copy", name, "copy", text)
  }

  function newBoard() {
    var text = JSON.stringify({version: 4, nextId: 2, items: [
      {id: 1, kind: "note", x: -90, y: -70, w: 240, h: 160,
       text: "", tint: "foreground", pinned: false}], links: []}) + "\n"
    return stage(text, "untitled", true)
  }

  // What a board arriving from outside is allowed to be: what a board may be
  // (Store.MAX_BOARD_BYTES). A board with its pictures inside it is a few
  // megabytes.
  //
  // The helper reads it, once, and stops at that bound (exit 5). Asking its
  // size first and reading it separately afterwards left a moment in which a
  // file somewhere another account can write to could grow, and the read
  // then took all of it.
  function importPath(path) {
    if (busy) return
    error = ""
    createdNote = ""
    pendingLanded = []
    busy = true
    reading.source = path
    reading.command = exchange.ctl.fileCommand("read", [path])
    reading.running = true
  }

  BoardFileProcess {
    id: reading
    property string source: ""
    stdout: StdioCollector { id: importBytes; waitForEnd: true }
    onExited: function (code) {
      if (code === 5) { exchange.fail(exchange.ctl.t("That file is %1 — too large for a board", exchange.ctl.tv(Store.TOO_LARGE)), "board"); return }
      var raw = code === 0 ? importBytes.text : ""
      if (!raw) { exchange.fail(exchange.ctl.t("Could not read that board"), "board"); return }
      exchange.readImport(reading.source, raw)
    }
  }

  function readImport(path, raw) {
    try { exchange.readImportChecked(path, raw) }
    catch (e) {
      exchange.sharing = null
      exchange.fail(exchange.ctl.t("That board has invalid fields or is too large; nothing was imported"), "board")
    }
  }

  function readImportChecked(path, raw) {
    var parsed = null
    try { parsed = Store.parseJson(raw) } catch (e) { parsed = null }
    var data = parsed ? Store.boardOf(parsed) : null
    if (!data) {
      exchange.fail(Store.jsonFits(raw) ? exchange.ctl.t("That file is not a supported board")
                                        : exchange.ctl.t("That board %1", exchange.ctl.tv(Store.TOO_LONG_LIST)), "board")
      return
    }
    // Held to what a board may be before anything of it lands in the library.
    var refused = Store.boardLimit(data)
    if (refused !== "") { exchange.fail(exchange.ctl.t("That board %1", exchange.ctl.tv(refused)), "board"); return }
    var cleanObj = Store.importBoard(parsed)
    var base = Store.baseName(path).replace(/(\.omarchyform)?\.json$/i, "")
    // A copy saved to share carries its pictures inside it. They have to be
    // written into this machine's own images folder, under names of its
    // choosing, before the board can point at them.
    var carried = Store.sharedImages(parsed)
    var carriedNames = Object.keys(carried)
    // A picture the file claims but this will not accept — too large, too many,
    // or a name no board would write — means the board cannot arrive whole.
    var declared = Store.declaredImageCount(parsed)
    if (declared !== carriedNames.length) {
      exchange.fail(exchange.ctl.t("That board carries %1 of %2 pictures this cannot accept; nothing was imported",
                                   declared - carriedNames.length, declared), "board")
      return
    }
    // Only unbundle pictures actually referenced by live image items so
    // unreferenced embedded entries neither spawn helpers nor stay on disk.
    var used = Object.create(null)
    var rows = cleanObj.items || cleanObj.notes || []
    for (let i = 0; i < rows.length; i++)
      if (rows[i].kind === "image" && Store.imageIsValid(rows[i].src)) used[rows[i].src] = true
    var names = []
    for (let j = 0; j < carriedNames.length; j++)
      if (used[carriedNames[j]]) names.push(carriedNames[j])
    // Through the same rewrite even when nothing was carried: a board that
    // leaves its pictures out still names them, and those names would address
    // whatever this library happens to hold under them.
    if (names.length === 0) { exchange.stageImport(Store.withSharedImages(cleanObj, {}), base, false); return }
    busy = true
    exchange.sharing = { raw: cleanObj, base: base, images: carried, names: names, at: 0,
                         landed: Object.create(null), landedFiles: [] }
    exchange.nextSharedImage()
  }

  // Pictures landed for an import currently in staging/publication: kept until
  // publication confirms success, or cleaned up if staging or publish fails.
  property var pendingLanded: []
  property var discardQueue: []
  property string discardDir: ""

  function discardLanded(job) {
    if (!job || !job.landedFiles || !job.landedFiles.length) return
    exchange.discardLandedFiles(job.landedFiles)
  }

  function discardLandedFiles(files) {
    if (!files || !files.length) return
    exchange.discardDir = exchange.ctl.imagesDir
    exchange.discardQueue = exchange.discardQueue.concat(files)
    exchange.nextDiscard()
  }

  function nextDiscard() {
    if (discardImages.running || !exchange.discardQueue.length || !exchange.discardDir) return
    var batch = exchange.discardQueue.slice(0, Store.MAX_BUNDLE_IMAGES)
    exchange.discardQueue = exchange.discardQueue.slice(batch.length)
    discardImages.command = exchange.ctl.fileCommand("discardimages", [exchange.discardDir].concat(batch))
    discardImages.running = true
  }

  BoardFileProcess {
    id: discardImages
    onExited: function () { exchange.nextDiscard() }
  }

  // One picture at a time, and through a staged file rather than an argument:
  // an argument list is measured in kilobytes and a screenshot is not.
  property var sharing: null

  function nextSharedImage() {
    try { exchange.nextSharedImageChecked() }
    catch (e) {
      const job = exchange.sharing
      exchange.sharing = null
      exchange.discardLanded(job)
      exchange.fail(exchange.ctl.t("That board has invalid fields or is too large; nothing was imported"), "board")
    }
  }

  function nextSharedImageChecked() {
    var job = exchange.sharing
    if (job.at >= job.names.length) {
      // Each Node can retain a decode, including repeated and offscreen uses.
      // Counted by the loader's rule: an image item whose src is missing or no
      // picture's name opens as a note and draws nothing.
      const doc = typeof job.raw === "string" ? Store.readFile(job.raw) : job.raw
      const rows = (doc && (doc.items || doc.notes)) || []
      const names = []
      for (let i = 0; i < rows.length; i++) {
        const item = rows[i]
        const mapped = item.kind === "image" && item.src && Object.prototype.hasOwnProperty.call(job.landed, item.src)
          ? job.landed[item.src] : ""
        if (mapped && Store.imageIsValid(mapped)) names.push(mapped)
      }
      imageBudget.input = names.length ? names.join("\n") + "\n" : ""
      imageBudget.command = exchange.ctl.fileCommand("imagebudget", [exchange.ctl.imagesDir])
      imageBudget.stdinEnabled = true
      imageBudget.running = true
      return
    }
    bytes.path = ""
    bytes.path = exchange.ctl.dataDir + "/.shared-" + Date.now() + "-" + job.at + ".b64"
    var body = job.images[job.names[job.at]]
    Qt.callLater(function () { bytes.setText(body) })
  }

  BoardProcess {
    id: imageBudget
    property string input: ""
    onStarted: { imageBudget.write(imageBudget.input); imageBudget.stdinEnabled = false }
    onExited: function (code) {
      var job = exchange.sharing
      exchange.sharing = null
      if (code !== 0) {
        exchange.discardLanded(job)
        exchange.fail(code === 7
          ? exchange.ctl.t("That board's pictures exceed 40 megapixels in total; nothing was imported")
          : code === 12 ? exchange.ctl.t("That board's repeated pictures exceed 32 MiB of image data; nothing was imported")
          : exchange.ctl.t("That board's picture dimensions could not be checked; nothing was imported"), "board")
        return
      }
      exchange.pendingLanded = job && job.landedFiles ? job.landedFiles.slice() : []
      try {
        exchange.createdNote = ""
        exchange.stageImport(Store.withSharedImages(job.raw, job.landed), job.base, false)
      } catch (e) {
        exchange.fail(exchange.ctl.t("That board has invalid fields or is too large; nothing was imported"), "board")
      }
    }
  }

  function sharedImageDone(name, refusal) {
    var job = exchange.sharing
    // A picture that did not arrive is not something to paper over: the board
    // would open with an item pointing at nothing, and nothing would say why.
    // Remove pictures already landed by this aborted import so repeated
    // failures cannot accumulate orphaned image files.
    if (name === "") {
      exchange.sharing = null
      exchange.discardLanded(job)
      exchange.fail(refusal || exchange.ctl.t("A picture in that board could not be read; nothing was imported"), "board")
      return
    }
    job.landed[job.names[job.at]] = name
    if (job.landedFiles) job.landedFiles.push(name)
    job.at += 1
    exchange.nextSharedImage()
  }

  FileView {
    id: bytes
    preload: false
    atomicWrites: true
    printErrors: false
    onSaved: {
      unbundle.command = exchange.ctl.fileCommand("unbundleimage",
        [exchange.ctl.imagesDir, bytes.path, "shared-" + Date.now() + "-" + exchange.sharing.at])
      unbundle.running = true
    }
    onSaveFailed: exchange.sharedImageDone("")
  }

  BoardProcess {
    id: unbundle
    stdout: StdioCollector { id: unbundled; waitForEnd: true }
    onExited: function (code) {
      exchange.sharedImageDone(code === 0 && unbundled.text ? unbundled.text : "",
        code === 9 ? exchange.ctl.t("A picture in that board carries compressed text, which a board will not load; nothing was imported")
        : code === 11 ? exchange.ctl.t("A picture in that board carries a compressed colour profile; nothing was imported")
        : code === 14 ? exchange.ctl.t("A picture in that board would take too long to draw; nothing was imported") : "")
    }
  }

  // Generous for a board and small enough that the encoded copy of it stays
  // something a process can hand over in one piece.
  readonly property int bundleBudget: 16777216

  // An export is a picture of one board at one moment, and collecting its
  // pictures takes long enough for that moment to pass: a board switch, a
  // deleted picture, a note typed into. So everything the export will ever
  // need is taken at the start and carried through every step — the board as
  // text, the pictures it names, which board it was and where it is going.
  // Nothing after this reads the live models.
  property var snapshot: null
  property int exportSeq: 0

  // Set by the command that asks for a copy without pictures, and cleared by
  // the one that asks for an ordinary copy: which of the two was chosen is
  // decided before the file dialog, not after it.
  property bool omitPictures: false

  function exportJson(path) {
    if (busy || !exchange.ctl.boardLoaded) return
    busy = true
    operation = "export"
    destination = path
    exportNote = exchange.omitPictures ? "without" : ""
    exchange.exportSeq += 1
    var itemImages = []
    for (let ei = 0; ei < exchange.ctl.items.count; ei++) {
      const row = exchange.ctl.items.get(ei)
      if (row && row.kind === "image" && Store.imageIsValid(row.isrc)) itemImages.push(row.isrc)
    }
    exchange.snapshot = {
      id: exchange.exportSeq,
      board: exchange.ctl.currentBoard,
      destination: path,
      text: Store.writeFile(exchange.ctl.items, exchange.ctl.links, exchange.ctl.nextId),
      names: Store.imageNames(exchange.ctl.items),
      itemImages: itemImages
    }
    if (exchange.omitPictures || exchange.snapshot.names.length === 0) {
      exchange.stageExport(exchange.snapshot, {})
      return
    }
    if (exchange.snapshot.names.length > Store.MAX_BUNDLE_IMAGES) {
      exchange.fail(exchange.ctl.t("This board has more than %1 pictures, more than a copy can carry · save a copy without its pictures instead",
                                   Store.MAX_BUNDLE_IMAGES), "board")
      return
    }
    collect.forExport = exchange.snapshot.id
    collect.command = exchange.ctl.fileCommand("bundleimages",
      [exchange.ctl.imagesDir, String(exchange.bundleBudget)].concat(exchange.snapshot.names))
    collect.running = true
  }

  function stageExport(taken, images) {
    var body = Store.withEmbeddedImages(taken.text, images)
    if (!Store.fitsBoardBytes(body)) {
      exchange.fail(exchange.ctl.t("This copy is %1 — too large to reimport · save a copy without its pictures instead",
                                   exchange.ctl.tv(Store.TOO_LARGE)), "board")
      return
    }
    output.path = ""
    output.path = exchange.ctl.dataDir + "/.export-" + Date.now() + ".json"
    Qt.callLater(function () { output.setText(body) })
  }

  BoardProcess {
    id: collect
    // Which export asked. An answer for an export that is no longer the one
    // running belongs to nothing and is dropped rather than published.
    property int forExport: 0
    stdout: StdioCollector { id: collected; waitForEnd: true }
    onExited: function (code) {
      if (!exchange.snapshot || collect.forExport !== exchange.snapshot.id) return
      if (code !== 0) { exchange.fail(exchange.ctl.t("Could not read this board's pictures"), "board"); return }
      var images = Object.create(null)
      var missing = 0
      var oversize = -1
      var lines = collected.text.split("\n")
      for (var i = 0; i < lines.length; i++) {
        var at = lines[i].indexOf("\t")
        if (at < 0) continue
        var name = lines[i].slice(0, at)
        var body = lines[i].slice(at + 1)
        if (name === "!toolarge") { oversize = parseInt(body, 10); break }
        if (body === "!missing") { missing += 1; continue }
        images[name] = body
      }
      // A copy that is meant to travel is no good without the pictures it
      // names, so neither of these publishes anything. Saving a copy without
      // them is a separate thing to ask for, by that name.
      if (oversize >= 0) {
        exchange.fail(exchange.ctl.t("This board's pictures come to %1 MB, more than a copy can carry (%2 MB) · save a copy without its pictures instead",
                                     Math.round(oversize / 1048576), Math.round(exchange.bundleBudget / 1048576)), "board")
        return
      }
      if (missing > 0) {
        exchange.fail(exchange.ctl.tn("%1 picture this board names is missing from your library · save a copy without its pictures instead",
                                      "%1 pictures this board names are missing from your library · save a copy without its pictures instead",
                                      missing), "board")
        return
      }
      // Enforce the same aggregate per-item pixel and repeated-byte limits
      // import enforces so an accepted export never fails reimport.
      exportBudget.forExport = exchange.snapshot.id
      exportBudget.images = images
      exportBudget.input = exchange.snapshot.itemImages.length ? exchange.snapshot.itemImages.join("\n") + "\n" : ""
      exportBudget.command = exchange.ctl.fileCommand("imagebudget", [exchange.ctl.imagesDir])
      exportBudget.stdinEnabled = true
      exportBudget.running = true
    }
  }

  BoardProcess {
    id: exportBudget
    property int forExport: 0
    property var images: null
    property string input: ""
    onStarted: { exportBudget.write(exportBudget.input); exportBudget.stdinEnabled = false }
    onExited: function (code) {
      var images = exportBudget.images
      exportBudget.images = null
      if (!exchange.snapshot || exportBudget.forExport !== exchange.snapshot.id) return
      if (code !== 0) {
        exchange.fail(code === 7
          ? exchange.ctl.t("This board's pictures exceed 40 megapixels in total · save a copy without its pictures instead")
          : code === 12 ? exchange.ctl.t("This board's repeated pictures exceed 32 MiB of image data · save a copy without its pictures instead")
          : exchange.ctl.t("This board's picture dimensions could not be checked · save a copy without its pictures instead"), "board")
        return
      }
      exchange.exportNote = "with"
      exchange.stageExport(exchange.snapshot, images)
    }
  }

  function choose(action) {
    if (busy) return
    exchange.ctl.stopEditing()
    exchange.omitPictures = action === "plain"
    if (action === "plain") action = "json"
    operation = action
    picker.title = action === "import" ? exchange.ctl.t("Import a board")
      : action === "png" ? exchange.ctl.t("Export board as PNG") : exchange.ctl.t("Save an editable copy")
    picker.fileMode = action === "import" ? FileDialog.OpenFile : FileDialog.SaveFile
    // A copy saved to share is named .omarchyform.json, which is what makes a
    // file manager recognise it: a board is JSON, and a glob on .json alone
    // would hand every JSON file on the machine to a note-taking program, so
    // the double extension is the only honest way to claim one. Import still
    // accepts any .json, because a board from before this is still a board.
    picker.nameFilters = action === "png" ? [exchange.ctl.t("PNG image") + " (*.png)"]
      : action === "import" ? [exchange.ctl.t("Omarchyform board") + " (*.omarchyform.json *.json)"]
      : [exchange.ctl.t("Omarchyform board") + " (*.omarchyform.json)"]
    picker.defaultSuffix = action === "png" ? "png" : action === "import" ? "json" : "omarchyform.json"
    picker.open()
  }

  // One paste, two possible clipboards. The picture is asked for first: if a
  // copy carries both an image and its text fallback, the image is the thing
  // that was copied.
  function paste(pane) {
    var target = pane || exchange.ctl
    if (clipboard.running || pasteWaits || imageGrab.running || !target || !target.canEdit) return
    pastePane = target
    pasteBoard = target.currentBoard
    pasteShown = target.docSerial
    pasteForField = false
    pasteField = null
    imageGrab.command = target.fileCommand("clipimage", [target.imagesDir, "paste-" + Date.now()])
    imageGrab.running = true
  }

  function pasteFailed(message) {
    var pane = exchange.pastePane
    if (pane && pane !== exchange.ctl && typeof pane.report === "function") pane.report(message, "paste")
    else exchange.failed(message, "paste")
  }

  // Text for a field being typed in: a note, the command list, find, or the
  // browser's search and names. Qt's own paste reads everything the
  // clipboard's owner sends before anything here could count it, and an owner
  // that never stops sending takes the whole shell's memory with it. So the
  // fields hand their paste keys here instead, and the helper reads at most
  // 1 MiB and refuses the rest.
  //
  // A flag rather than the field says which paste this is: a field can be
  // destroyed while the clipboard is answering, and a paste meant for it must
  // not turn into a note on the board. The answer goes into that field only
  // while it is still taking text, and whatever goes wrong is told to the pane
  // that asked, which need not be the one the keyboard is in by then.
  property bool pasteForField: false
  property var pasteField: null
  property int pasteFieldSerial: 0
  property bool pasteWaits: false
  // Closing and reopening the same persistent control must not revive its
  // pending paste, even if it is accepting input again when the helper ends.
  Connections {
    id: pasteWatch
    target: exchange.pasteField
    function onTakesPasteChanged() {
      if (pasteWatch.target && !pasteWatch.target.takesPaste) exchange.pasteField = null
    }
    function onReadOnlyChanged() {
      if (pasteWatch.target && pasteWatch.target.readOnly) exchange.pasteField = null
    }
  }
  function pasteInto(pane, field) {
    if (clipboard.running || pasteWaits || imageGrab.running || !field || !field.takesPaste || field.readOnly) return false
    pastePane = pane
    pasteBoard = pane.currentBoard
    pasteFieldSerial = pane.docSerial
    pasteForField = true
    pasteField = field
    // What was cut a moment ago is still on its way out.
    pasteWaits = copyProc.running
    if (!pasteWaits) clipboard.running = true
    return true
  }

  function fieldPasted(code, text) {
    var pane = exchange.pastePane, field = exchange.pasteField
    var board = exchange.pasteBoard, serial = exchange.pasteFieldSerial
    exchange.pasteField = null
    exchange.pasteForField = false
    if (!pane || board !== pane.currentBoard || serial !== pane.docSerial) {
      if (!pane) return
      pane.report(exchange.ctl.t("Board changed; paste again"), "paste")
      return
    }
    if (code === 5) { pane.report(exchange.ctl.t("Clipboard text exceeds 1 MiB"), "paste"); return }
    if (code !== 0) { pane.report(exchange.ctl.t("Clipboard has no available text"), "paste"); return }
    if (!field || !field.takesPaste || field.readOnly) {
      pane.report(exchange.ctl.t("Stopped typing before the clipboard answered; paste again"), "paste")
      return
    }
    var from = Math.min(field.selectionStart, field.selectionEnd)
    var to = Math.max(field.selectionStart, field.selectionEnd)
    var insert = Store.fitPaste(text, field.text.length - (to - from), field.pasteLimit, field.pasteLines)
    if (insert === null) {
      pane.report(field.pasteLines ? exchange.ctl.t("A note holds up to 1 MB of text") : exchange.ctl.t("Too long to paste here"), "paste")
      return
    }
    field.remove(from, to)
    field.insert(from, insert)
    field.cursorPosition = from + insert.length
    if (pane.failureKind === "paste") pane.clearFailure()
  }

  FileView {
    id: output
    preload: false
    atomicWrites: true
    printErrors: false
    // Staging writes into the app's own data folder, so this is a full disk or
    // a permission problem rather than anything the user chose. It still has to
    // end the operation: without this the board never arrives and nothing else
    // can be imported afterwards.
    onSaveFailed: function (reason) {
      exchange.fail((exchange.operation === "export" ? exchange.ctl.t("Could not prepare the copy: %1", FileViewError.toString(reason))
                                                     : exchange.ctl.t("Could not prepare that board: %1", FileViewError.toString(reason))), "board")
    }
    onSaved: {
      if (exchange.operation === "publish" || exchange.operation === "copy") {
        publish.command = exchange.ctl.fileCommand("publish", [exchange.ctl.boardsDir, exchange.baseName, output.path, exchange.ctl.versionsDir || ""])
        publish.running = true
      } else {
        publish.command = exchange.ctl.fileCommand("export",
          [output.path, exchange.snapshot.destination, exchange.ctl.dataDir])
        publish.running = true
      }
    }
  }
  BoardFileProcess {
    id: publish
    stdout: StdioCollector { id: published; waitForEnd: true }
    onExited: function(code) {
      if (code === 12) {
        // The destination may already reference these pictures.
        exchange.pendingLanded = []
        const message = exchange.ctl.t("Disk sync failed after a change. Check %1 before closing.", published.text)
        if (exchange.ctl.library) exchange.ctl.library.recoveryMessage = message
        exchange.fail(message, "board")
        return
      }
      if (code >= 128) {
        // Stopped part-way: the board may be there, naming these pictures.
        exchange.pendingLanded = []
        exchange.fail(exchange.ctl.t("The filesystem helper was stopped before it finished; look for the board before trying again"), "board")
        return
      }
      if (code !== 0) { exchange.fail(exchange.ctl.t("Could not save there; choose a location outside the app data folder"), "board"); return }
      exchange.pendingLanded = []
      // Completion signals still belong to the pane that started this operation.
      try {
        if (exchange.operation === "copy") exchange.copied(published.text)
        else if (exchange.operation === "publish") exchange.created(published.text, exchange.firstNote)
        else exchange.finished(exchange.exportNote === "with" ? exchange.ctl.t("Editable copy saved, with its pictures")
                               : exchange.exportNote === "without" ? exchange.ctl.t("Editable copy saved · without its pictures")
                               : exchange.ctl.t("Editable copy saved"), "board")
      } finally { exchange.busy = false }
    }
  }
  // Copying out. One picture on its own goes as the picture, so it can be
  // pasted into anything that takes an image; anything else goes as text,
  // because that is what the rest of an item is.
  // Clipboard work can overlap a file operation. Its owner is independent
  // of both the active pane and the pane held for that operation.
  property var copyPane: null
  function copyItems(pane, indices) {
    if (copyProc.running || copyImageProc.running) return
    if (indices.length === 1) {
      var only = pane.items.get(indices[0])
      if (only.kind === "image" && only.isrc !== "") {
        exchange.copyPane = pane
        copyImageProc.command = exchange.ctl.fileCommand("clipcopyimage",
          [exchange.ctl.imagesDir, only.isrc])
        copyImageProc.running = true
        return
      }
    }
    copyPlainText(pane, Store.copyText(pane.items, indices), indices.length)
  }

  function copyLabel(pane, text) {
    if (copyProc.running || copyImageProc.running) return
    copyPlainText(pane, text, 1)
  }

  // What is selected in a note being typed in. Qt's own copy keeps the text in
  // the shell and serves it from there, and a program that asks for it and does
  // not read holds the whole shell up for five seconds, every time.
  //
  // `cutting` is the editor it is being cut from, or null. The text leaves the
  // note once the clipboard has it, if it is still where it was.
  property var cutField: null
  property string cutText: ""
  property int cutFrom: 0
  property int cutLength: 0
  function copyFrom(pane, text, cutting) {
    if (copyProc.running || copyImageProc.running) return false
    copyPlainText(pane, text, 1)
    if (cutting) {
      exchange.cutFrom = cutting.selectionStart
      exchange.cutLength = cutting.text.length
      exchange.cutText = text
      exchange.cutField = cutting
    }
    return true
  }
  function finishCut(copied) {
    const field = exchange.cutField, text = exchange.cutText, from = exchange.cutFrom
    exchange.cutField = null
    exchange.cutText = ""
    if (copied && field && field.takesPaste && !field.readOnly && field.text.length === exchange.cutLength
        && field.text.slice(from, from + text.length) === text) field.remove(from, from + text.length)
  }

  function copyPlainText(pane, text, count) {
    if (text === "") { pane.flash(exchange.ctl.t("nothing written on it to copy"), ""); return }
    exchange.copyPane = pane
    copyProc.command = exchange.ctl.fileCommand("clipcopy", [])
    copyProc.contents = text
    copyProc.copied = count
    copyProc.stdinEnabled = true
    copyProc.running = true
  }

  function copyResult(code, message) {
    var pane = exchange.copyPane
    exchange.copyPane = null
    if (!pane) return
    if (code === 0) pane.flash(message, "copy")
    else pane.report(message, "copy")
  }

  BoardProcess {
    id: copyProc
    property int copied: 0
    property string contents: ""
    onStarted: {
      // Note contents must never appear in process command-line metadata.
      copyProc.write(copyProc.contents)
      copyProc.contents = ""
      copyProc.stdinEnabled = false
    }
    onExited: function (code) {
      copyProc.contents = ""
      exchange.finishCut(code === 0)
      if (exchange.pasteWaits) { exchange.pasteWaits = false; clipboard.running = true }
      exchange.copyResult(code, code === 0 ? exchange.ctl.tn("Copied", "Copied %1 items", copyProc.copied)
                                           : exchange.ctl.t("Could not reach the clipboard"))
    }
  }

  BoardProcess {
    id: copyImageProc
    onExited: function (code) {
      exchange.copyResult(code, code === 0 ? exchange.ctl.t("Picture copied") : exchange.ctl.t("Could not copy that picture"))
    }
  }

  // Dropped files are copied one at a time: a Process is a single slot, and a
  // drop of five screenshots should not race itself. Each entry remembers the
  // pane it was let go on, which is not always the one the keyboard is in, and
  // what that pane was showing. A picture lands there or nowhere: a switch or
  // a closed pane part-way through does not scatter pictures onto other boards.
  property var dropQueue: []
  property int dropSeq: 0

  function importDropped(entries, pane) {
    var queued = exchange.dropQueue.slice()
    for (var i = 0; i < entries.length; i++)
      queued.push({ path: entries[i].path, x: entries[i].x, y: entries[i].y,
                    pane: pane, board: pane.currentBoard, shown: pane.docSerial })
    exchange.dropQueue = queued
    if (!imageImport.running) exchange.nextDrop()
  }

  // What to say about `count` dropped pictures that can no longer go where
  // they were let go of, or "" when this one still can.
  function dropRefusal(entry, count) {
    if (!entry.pane.doc) return exchange.ctl.tn("Pane closed; that picture was not added", "Pane closed; %1 pictures were not added", count)
    if (!entry.pane.stillShows(entry.board, entry.shown))
      return exchange.ctl.tn("Board changed; that picture was not added", "Board changed; %1 pictures were not added", count)
    if (!entry.pane.canEdit)
      return exchange.ctl.tn("Picture not added · %2", "%1 pictures not added · %2", count, entry.pane.commandExcuse(""))
    return ""
  }

  // Said on the pane it was dropped on, or where the keyboard is once that
  // has closed. Only ever the news: the picture itself never goes there.
  function dropReport(entry, message) {
    var pane = entry.pane.doc ? entry.pane : exchange.ctl
    pane.report(message, "picture")
  }

  // The next copy, past any that can no longer land. Those are said, a pane's
  // run of them at once; `turnedAway` is one the last copy already refused.
  function nextDrop(turnedAway) {
    var away = turnedAway ? [turnedAway] : []
    for (;;) {
      var head = exchange.dropQueue.length > 0 ? exchange.dropQueue[0] : null
      var refused = head !== null && exchange.dropRefusal(head, 1) !== ""
      if (refused && (away.length === 0 || head.pane === away[0].pane)) {
        away.push(head)
        exchange.dropQueue = exchange.dropQueue.slice(1)
        continue
      }
      if (away.length > 0) exchange.dropReport(away[0], exchange.dropRefusal(away[0], away.length))
      away = []
      if (!refused) break
    }
    if (exchange.dropQueue.length === 0) return
    var next = exchange.dropQueue[0]
    exchange.dropSeq += 1
    imageImport.command = next.pane.fileCommand("importimage",
      [next.pane.imagesDir, "drop-" + Date.now() + "-" + exchange.dropSeq, next.path])
    imageImport.running = true
  }

  // Shared helper exit codes for dropped and pasted pictures (BoardFiles.sh).
  function dropPictureError(code, fallback) {
    if (code === 6) return exchange.ctl.t("A picture of that name is already there")
    if (code === 7) return exchange.ctl.t("That picture has too many pixels to put on a board")
    if (code === 9) return exchange.ctl.t("That picture carries compressed text, which a board will not load")
    if (code === 11) return exchange.ctl.t("That picture carries a compressed colour profile, which a board will not load")
    if (code === 14) return exchange.ctl.t("That picture would take too long to draw")
    return fallback
  }

  BoardProcess {
    id: imageImport
    stdout: StdioCollector { id: importedName; waitForEnd: true }
    onExited: function (code) {
      var done = exchange.dropQueue[0]
      exchange.dropQueue = exchange.dropQueue.slice(1)
      // Checking the pane before starting the copy is not enough: it can close,
      // show another board or become read-only while the copy runs. A picture
      // on the wrong board is worse than one that has to be dropped again, so
      // the copy is abandoned in the pictures folder rather than placed
      // anywhere, least of all wherever the keyboard is now.
      if (code === 0 && importedName.text && exchange.dropRefusal(done, 1) !== "") { exchange.nextDrop(done); return }
      if (code === 0 && importedName.text) done.pane.imageDropped(importedName.text, done.x, done.y)
      else exchange.dropReport(done, code === 5 ? exchange.ctl.t("That file is too large to put on a board")
        : exchange.dropPictureError(code, exchange.ctl.t("That is not an image this can read")))
      exchange.nextDrop()
    }
  }

  BoardProcess {
    id: imageGrab
    stdout: StdioCollector { id: grabbed; waitForEnd: true }
    onExited: function (code) {
      if (!exchange.pastePane || !exchange.pastePane.stillShows(exchange.pasteBoard, exchange.pasteShown)) {
        exchange.pasteFailed(exchange.ctl.t("Board changed; paste again"))
        return
      }
      // 4 is the script's way of saying the clipboard holds no picture, which
      // is not a failure: text is the other thing it could be holding.
      if (code === 4) { clipboard.running = true; return }
      if (code === 0 && grabbed.text) { exchange.pastePane.imagePasted(grabbed.text); return }
      exchange.pasteFailed(code === 5 ? exchange.ctl.t("Clipboard image exceeds 32 MiB")
        : code === 8 ? exchange.ctl.t("Clipboard image is invalid or could not be read")
        : exchange.dropPictureError(code, exchange.ctl.t("Could not read the clipboard image")))
    }
  }
  BoardProcess {
    id: clipboard
    // Staged in the plugin's own folder, which only its owner can enter.
    command: exchange.ctl.fileCommand("cliptext", [exchange.ctl.dataDir])
    stdout: StdioCollector { id: pasted; waitForEnd: true }
    onExited: function(code) {
      if (exchange.pasteForField) { exchange.fieldPasted(code, pasted.text); return }
      if (code === 5) { exchange.pasteFailed(exchange.ctl.t("Clipboard text exceeds 1 MiB")); return }
      if (code !== 0) { exchange.pasteFailed(exchange.ctl.t("Clipboard has no available text")); return }
      if (!exchange.pastePane || !exchange.pastePane.stillShows(exchange.pasteBoard, exchange.pasteShown)) {
        exchange.pasteFailed(exchange.ctl.t("Board changed; paste again"))
        return
      }
      exchange.pastePane.pasteText(pasted.text)
    }
  }
  FileDialog {
    id: picker
    parentWindow: exchange.ctl.activeBoard ? exchange.ctl.activeBoard.Window.window : null
    onAccepted: {
      var path = decodeURIComponent(selectedFile.toString().replace(/^file:\/\//, ""))
      if (exchange.operation === "import") exchange.importPath(path)
      else if (exchange.operation === "png") exchange.ctl.exportPng(path)
      else exchange.exportJson(path)
      exchange.ctl.focusKeys()
    }
    onRejected: exchange.ctl.focusKeys()
  }
}
