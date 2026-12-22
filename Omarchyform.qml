pragma ComponentBehavior: Bound

import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import Quickshell.Wayland
import QtQuick
import "BoardStore.js" as Store

// The plugin entry point, and the workspace every pane lives in: the settings
// and state.json, the boards folder and its library, files coming in and going
// out, the open boards, and the two surfaces the board can live on. A pane
// (BoardPane.qml) is one view of a board and the controller its views read; a
// document (BoardDocument.qml) is one open board and the session saving it.
// The drawing lives in Board.qml and Node.qml, the pure logic in BoardStore.js.
Item {
  id: root

  property var shell: null
  property var manifest: null
  property bool opened: false

  // ----------------------------------------------------------------- language
  // What everything on screen says goes through these, in the language
  // Omarchy is set to (BoardLanguage.qml). `t` takes the English text and what
  // goes in its %1, %2; `tn` a counted string's two English forms and the
  // count, which is its %1.
  readonly property var language: boardLanguage
  function t(text, a, b, c) { return boardLanguage.t(text, a, b, c) }
  function tn(one, other, count, a, b) { return boardLanguage.tn(one, other, count, a, b) }
  // A string out of one of BoardStore's tables, rather than one written out
  // where it is asked for: a command's name, a reason a picture is not drawn.
  function tv(text) { return boardLanguage.t(text) }
  BoardLanguage { id: boardLanguage }

  // --------------------------------------------------------------- appearance
  // What the board looks like is in Theme.qml: one object to pass around and
  // one object for a test to hold, rather than twenty properties here that a
  // stub has to guess at.
  Theme { id: themeTokens }
  readonly property Theme theme: themeTokens
  // What the boards are drawn in: the theme on the chosen canvas colour. The
  // panels and the header stay in the theme's own colours.
  BoardPalette {
    id: scenePalette
    base: themeTokens
    chosen: Store.canvasPalette(root.canvasColour)
    shade: root.canvasColour
  }
  readonly property BoardPalette sceneTheme: scenePalette

  // -------------------------------------------------------------------- panes
  // Two views, both always there: the second shows nothing while the layout is
  // single. `panes` is their order on screen. The first is the one shown alone
  // and the one whose board state.json remembers, so closing a split keeps the
  // pane the keyboard was in by putting it first.
  BoardPane { id: firstPane; workspace: root }
  BoardPane { id: secondPane; workspace: root }
  readonly property var paneSlots: [firstPane, secondPane]
  property var panes: [firstPane, secondPane]
  // The view the keyboard is in. Commands from the keys, the palette, the
  // library and files arriving from outside go to it.
  property BoardPane activePane: firstPane

  // "single", "side-by-side" or "stacked".
  property string layout: "single"
  readonly property bool split: root.layout !== "single"
  // The first pane's share of the width, side by side, or of the height.
  property real splitRatio: 0.5
  // Two panes asked for and room for one: the surface shows the pane the
  // keyboard is in, and keeps the layout for when the room comes back. Set by
  // the surface, which is the only thing that knows how big it is.
  property bool squeezed: false
  // One picture at a time: both panes render into the same file on the way out.
  readonly property bool imageBusy: firstPane.imageBusy || secondPane.imageBusy

  function otherOf(pane) {
    if (!root.split) return null
    return root.panes[0] === pane ? root.panes[1] : root.panes[0]
  }

  // The keyboard moves to a pane. Not while the browser or a file dialog is
  // up: each belongs to the pane that opened it, and a click on the other one
  // must not carry it off.
  function activate(pane) {
    if (!pane || pane === root.activePane || !pane.doc) return
    if (root.library.showing || boardExchange.dialogOpen) return
    root.activePane.deactivate()
    root.activePane = pane
    pane.focusKeys()
  }

  function focusOther() {
    var other = root.otherOf(root.activePane)
    if (!other) { root.activePane.flash(root.t("one pane · v or V splits it")); return }
    root.activate(other)
  }

  // The key that made a layout takes it away again; the other key turns one
  // split into the other.
  function toggleSplit(layout) {
    if (layout !== "side-by-side" && layout !== "stacked") return
    var from = root.activePane
    if (!from.doc) return
    if (root.layout === layout) { root.closeSplit(); return }
    if (root.split) {
      root.layout = layout
      root.writeState()
      return
    }
    // A new split is a second view of the board that is open, where this one
    // is looking, with the keyboard in it: b there opens another board.
    var fresh = root.panes[1]
    var prior = fresh.doc
    fresh.doc = from.doc
    if (prior && prior !== from.doc) root.dropIfUnviewed(prior)
    fresh.resetSelection(true)
    fresh.camX = from.camX
    fresh.camY = from.camY
    fresh.zoom = from.zoom
    from.deactivate()
    root.layout = layout
    root.activePane = fresh
    root.writeState()
    fresh.flash(layout === "stacked" ? root.t("Stacked · b opens another board here · o switches")
                                     : root.t("Side by side · b opens another board here · o switches"))
  }

  // Back to one pane, the one the keyboard is in. The other one's board is
  // left the way any board is left: saved first, and not at all while it has
  // two versions or a failed save, which one pane would otherwise hide.
  function closeSplit() {
    var keep = root.activePane
    var gone = root.otherOf(keep)
    if (!gone) return
    root.leavePane(gone, function () {
      // Focus may have moved while the discarded pane finished saving.
      if (root.activePane !== keep) root.activePane.deactivate()
      root.activePane = keep
      root.layout = "single"
      root.panes = [keep, gone]
      gone.doc = null
      gone.resetSelection(true)
      root.writeState()
      keep.focusKeys()
    })
  }

  function evenSplit() {
    root.splitRatio = 0.5
    root.writeState()
  }

  // While the divider is dragged. It is written down when it is let go of, not
  // on every pixel of the way.
  function setSplitRatio(ratio) {
    if (!(ratio > 0 && ratio < 1)) return
    root.splitRatio = Math.max(0.1, Math.min(0.9, ratio))
  }

  // ---------------------------------------------------------------- documents
  // Every board that is open, each once, however many panes show it.
  property var documents: []

  Component {
    id: documentComponent
    BoardDocument { workspace: root }
  }

  // `fresh` makes the file if it is not there yet, the way a new board is made.
  function createDocument(path, fresh) {
    var doc = documentComponent.createObject(root, { currentBoard: path, fresh: fresh === true })
    root.documents = root.documents.concat([doc])
    return doc
  }

  function documentAt(path) {
    for (var i = 0; i < root.documents.length; i++)
      if (root.documents[i].currentBoard === path) return root.documents[i]
    return null
  }

  function panesViewing(doc) {
    var out = []
    for (var i = 0; i < root.panes.length; i++) if (root.panes[i].doc === doc) out.push(root.panes[i])
    return out
  }

  // A document nobody is showing is closed. Only ever after it has been left
  // properly, so there is nothing in it that is not on disk.
  function dropIfUnviewed(doc) {
    if (!doc || root.panesViewing(doc).length > 0) return
    root.documents = root.documents.filter(function (d) { return d !== doc })
    doc.keepIfLost()
    doc.destroy()
  }

  function bind(pane, doc) {
    pane.doc = doc
    pane.resetSelection(true)
    // A board that is already loaded is framed now; one still loading is
    // framed by its session when it arrives.
    if (doc.boardLoaded) pane.resetView()
    root.writeState()
  }

  // A pane asks for a board. Which of four things that is depends on who else
  // is showing what — see "Switching boards in a pane" in
  // docs/splitview-timeline-plan.md.
  function paneVisible(pane) {
    if (!pane) return false
    if (pane === root.activePane) return true
    return root.split && (pane === root.panes[0] || pane === root.panes[1])
  }

  function exchangeStatusPane() {
    return root.paneVisible(root.exchangePane) ? root.exchangePane : root.activePane
  }

  // If another pane opened `path` while this document was finishing a save,
  // rebind this document's viewers to that existing document instead of
  // creating a second editable document for the same file.
  function switchDocToExisting(doc, path) {
    const existing = root.documentAt(path)
    if (!existing || existing === doc) return false
    const panes = root.panesViewing(doc)
    for (let i = 0; i < panes.length; i++) root.bind(panes[i], existing)
    root.dropIfUnviewed(doc)
    return true
  }

  function openInPane(pane, path, fresh) {
    if (!Store.safeRelative(path) || !root.paneVisible(pane)) return
    if (!pane.doc) { root.bind(pane, root.documentAt(path) || root.createDocument(path, fresh)); return }
    var doc = pane.doc
    if (path === doc.currentBoard && !fresh) return
    var other = root.otherOf(pane)
    var shared = other !== null && other.doc === doc
    var open = root.documentAt(path)
    if (open === doc) {
      // Asked to make the one on screen, which has no file yet.
      if (fresh && doc.absent) doc.writeBack()
      return
    }
    // Nobody else is showing this board and nobody has the other one open: the
    // session's own switch, which saves first, waits for a write in flight and
    // will not walk away from two versions of a board.
    if (!shared && !open) { doc.openBoard(path, fresh); return }
    root.leavePane(pane, function () { root.bind(pane, root.documentAt(path) || root.createDocument(path, fresh)) })
  }

  // Leaving a pane's board, then doing `then`. A board another pane is still
  // showing can simply be left. One that nobody else is showing is saved
  // first and not left at all while it has two versions or a failed save:
  // the pane stays on it, saying why, the way switching boards always has.
  property var pendingLeave: null
  function leavePane(pane, then) {
    var doc = pane.doc
    if (doc && doc.pointerOwner === pane) pane.finishPointerEdit(true)
    var other = root.otherOf(pane)
    if (!doc || (other !== null && other.doc === doc)) { then(); return }
    if (root.pendingLeave !== null || !root.mayLeave(pane)) return
    if (doc.pointerOwner) doc.pointerOwner.finishPointerEdit(true)
    doc.flushSave()
    if (doc.saving) {
      pane.leaving = true
      root.pendingLeave = { pane: pane, doc: doc, then: then }
      return
    }
    if (!root.mayLeave(pane)) return
    then()
    root.dropIfUnviewed(doc)
  }

  function mayLeave(pane) {
    var doc = pane.doc
    if (doc.diskChanged) {
      root.activate(pane)
      pane.flash(root.t("Two versions of this board exist · ctrl+s to choose which to keep"))
      pane.decideConflict()
      return false
    }
    if (doc.saveError !== "") {
      // The line already says what failed and how to retry it.
      root.activate(pane)
      return false
    }
    return true
  }

  // A slow write only delays leaving; a failed one cancels it, and the pane
  // stays where it is with the failure on its line.
  function retryLeave() {
    var p = root.pendingLeave
    if (!p || p.doc.saving) return
    root.pendingLeave = null
    p.pane.leaving = false
    if (p.pane.doc !== p.doc || !root.mayLeave(p.pane)) return
    p.then()
    root.dropIfUnviewed(p.doc)
  }
  Timer {
    interval: 20
    repeat: true
    running: root.pendingLeave !== null
    onTriggered: root.retryLeave()
  }

  property bool launchNewBoard: false
  Timer {
    interval: 20
    repeat: true
    running: root.launchNewBoard
    onTriggered: if (root.stateReady && !root.library.busy && root.exchangeIdle) {
      root.launchNewBoard = false
      root.activePane.newBoard()
    }
  }

  // A board handed in from outside — a file manager opening one, or a summon
  // carrying a path. It waits for the same three things a new board waits for,
  // because a summon arrives before the state has been read and importing into
  // a board that is still loading is how you lose one.
  //
  // It goes through the exchange rather than straight to openBoard: a path
  // from outside is not a board in the library, and the exchange is what knows
  // how to bring one in, refuse what is not a board, and leave the original
  // alone.
  property string launchOpenPath: ""
  Timer {
    interval: 20
    repeat: true
    running: root.launchOpenPath !== ""
    onTriggered: if (root.stateReady && !root.library.busy && root.exchangeIdle) {
      const path = root.launchOpenPath
      root.launchOpenPath = ""
      boardExchange.importPath(path)
    }
  }

  // The pane the exchange works for. It follows the keyboard while nothing is
  // in flight, and stays with the pane that started an import, an export or a
  // file dialog until that has finished, so the answer lands where it was asked.
  property BoardPane exchangePane: firstPane
  property int exchangeDocSerial: 0
  readonly property bool exchangeIdle: !boardExchange.busy && !boardExchange.dialogOpen
  onActivePaneChanged: if (root.exchangeIdle) root.exchangePane = root.activePane
  onExchangeIdleChanged: if (root.exchangeIdle) root.exchangePane = root.activePane; else root.exchangeDocSerial = root.exchangePane ? root.exchangePane.docSerial : 0

  BoardExchange {
    id: boardExchange
    ctl: root.exchangePane
    onCreated: function(path, editFirst) {
      root.library.rescan()
      var pane = root.exchangePane
      var message = editFirst ? root.t("New board · F2 to name it") : root.t("Board imported") + boardExchange.createdNote
      if (root.paneVisible(pane) && pane.doc !== null && pane.docSerial === root.exchangeDocSerial) {
        if (editFirst) pane.pendingFirstNote = path
        pane.openBoard(path, false)
        pane.flash(message, "board")
        return
      }
      var target = root.exchangeStatusPane()
      if (target) target.flash(message, "board")
    }
    onFinished: function(message, kind) {
      var target = root.exchangeStatusPane()
      if (target) target.flash(message, kind)
    }
    onFailed: function(message, kind) {
      if (root.copyingFor && !boardExchange.busy) root.copyingFor = null
      var target = root.exchangeStatusPane()
      if (target) target.report(message, kind)
    }
    onCopied: function(name) {
      root.library.rescan()
      var copy = root.copyingFor
      root.copyingFor = null
      if (copy && copy.doc) copy.doc.keptAsCopy(name, copy.text, copy.board)
    }
  }
  readonly property BoardExchange exchange: boardExchange

  // The board whose edits are being kept as a copy before it takes the version
  // from disk. Held from the request to the answer, because the answer is the
  // exchange's to give and the pane that asked may be somewhere else by then.
  property var copyingFor: null
  function saveConflictCopy(doc, text, name) {
    if (!boardExchange.saveCopy(text, name)) return
    root.copyingFor = { doc: doc, text: text, board: doc.currentBoard }
  }

  // Configurable from the bar widget's settings, and remembered in state.json
  // so opening from the keyboard uses the same values.
  property int autosaveMs: 700
  property int step: 40
  property bool showGrid: true
  property string canvasPattern: "Dots"
  property bool canvasBackgroundChosen: false
  // Chosen in the board only, and remembered in state.json: one of
  // Store.CANVAS_COLOURS.
  property string canvasColour: "Theme"
  property bool startWindowed: true
  property bool windowMode: true

  property bool stateReady: false
  property bool storageReady: false
  property string startupError: ""
  readonly property bool startupBusy: initProc.running || migrateProc.running || stateRead.running
  function retryStartup() {
    if (root.storageReady || root.startupBusy) return
    root.startupError = ""
    initProc.running = true
  }
  // Said once the board is up: the folders are private, but something in them
  // is not this user's, which only root can have put there.
  property string storageNotice: ""
  function storageChecked(code) {
    if (code === 4) {
      root.storageNotice = root.t("Something in ~/.local/share/omarchyform belongs to another user; your boards are still private")
      code = 0
    }
    if (code !== 0) {
      root.startupError = code === 127
        ? root.t("Python 3 could not start. Install Python 3, then retry.")
        : root.t("Could not make the board folders private. Check ownership and write permissions in ~/.local/share/omarchyform, then retry.")
      return
    }
    root.storageReady = true
    migrateProc.running = true
  }

  readonly property string helperScript: decodeURIComponent(Qt.resolvedUrl("BoardFiles.sh").toString().replace(/^file:\/\//, ""))
  function fileCommand(action, args) {
    return ["bash", root.helperScript, action].concat(args)
  }

  property var boardScreen: null

  // The version this checkout was installed at, from its own manifest, so the
  // help can say which Omarchyform it describes. Empty until read, and if the
  // manifest cannot be read the help just leaves the number out.
  property string pluginVersion: ""
  FileView {
    path: decodeURIComponent(Qt.resolvedUrl("manifest.json").toString().replace(/^file:\/\//, ""))
    watchChanges: false
    printErrors: false
    onLoaded: {
      try {
        var version = Store.parseJson(text()).version
        root.pluginVersion = typeof version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(version) ? version : ""
      } catch (e) {
        root.pluginVersion = ""
      }
    }
  }

  function toggleWindowMode() {
    // The surface owns the PNG renderer and its completion callback.
    if (root.imageBusy) { root.activePane.flash(root.t("Finishing image export…")); return }
    root.windowMode = !root.windowMode
    root.writeState()
  }

  // The same background behind every pane: it is a setting, not part of a
  // board. Whether it changed is the caller's to say.
  function setCanvasBackground(pattern) {
    if (pattern !== "Plain" && Store.CANVAS_PATTERNS.indexOf(pattern) < 0) return false
    root.showGrid = pattern !== "Plain"
    if (root.showGrid) root.canvasPattern = pattern
    // A deliberate choice in the board wins over the bar's opening defaults.
    root.canvasBackgroundChosen = true
    root.writeState()
    return true
  }

  function setCanvasColour(colour) {
    if (Store.CANVAS_COLOURS.indexOf(colour) < 0) return false
    root.canvasColour = colour
    root.writeState()
    return true
  }

  // ------------------------------------------------------------------ library
  // Browsing, naming, folders and the trash, in BoardLibrary.qml. It is told
  // where the library is and which board is open, and asks for the rest.
  BoardLibrary {
    id: boardLibrary
    boardsDir: root.boardsDir
    trashDir: root.trashDir
    versionsDir: root.versionsDir
    translator: boardLanguage
    trashIndexPath: root.storageReady ? root.trashIndexPath : ""
    indexLock: root.locksDir + "/trash-index.lock"
    indexBackupDir: root.backupsDir
    helperScript: root.helperScript
    currentBoard: root.activePane.currentBoard
    openBoards: root.documents.map(function (d) { return d.currentBoard })
    boardConflicted: root.documents.some(function (d) { return d.diskChanged })
    boardSettled: root.documents.every(function (d) { return !d.saving && !d.opening && !d.pointerOwner && d.saveError === "" })
    onOpenRequested: function (path, fresh) { root.activePane.openBoard(path, fresh) }
    onOpenBoardMoveFailed: function (from) {
      const doc = root.documentAt(from)
      if (doc) doc.moveFailed()
    }
    onOpenBoardMoved: function (from, to) {
      var doc = root.documentAt(from)
      if (doc) {
        doc.loadSerial += 1
        doc.currentBoard = to
      }
      root.writeState()
    }
    onNotice: function (message) { root.activePane.flash(message) }
    onClosed: root.activePane.focusKeys()
    // A rename can move any open board, so every one of them is saved first.
    onAboutToRename: {
      for (let i = 0; i < root.documents.length; i++) {
        const doc = root.documents[i]
        if (doc.pointerOwner) doc.pointerOwner.finishPointerEdit(true)
        // One with nothing on it yet has no file to rename until it is written.
        if (doc.absent && root.library.promptEntry && root.library.promptEntry.path === doc.currentBoard) doc.writeBack()
        else if (doc === root.activePane.doc) root.activePane.flushSave()
        else doc.flushSave()
      }
    }
  }
  readonly property BoardLibrary library: boardLibrary

  function writeState() {
    if (!root.stateReady || root.stateUnread) return
    stateFile.setText(JSON.stringify({
      version: 1,
      lastBoard: root.panes[0].doc ? root.panes[0].doc.currentBoard : "board.json",
      layout: root.layout,
      splitRatio: root.splitRatio,
      otherBoard: root.split && root.panes[1].doc ? root.panes[1].doc.currentBoard : "",
      windowMode: root.windowMode,
      autosaveMs: root.autosaveMs,
      step: root.step,
      showGrid: root.showGrid,
      canvasPattern: root.canvasPattern,
      canvasBackgroundChosen: root.canvasBackgroundChosen,
      canvasColour: root.canvasColour,
      startWindowed: root.startWindowed
    }, null, 2) + "\n")
  }

  // Which board was open last time, and whether it was windowed. Kept out of
  // the board files so the same board can be opened on two machines without
  // dragging one machine's window preference along with it.
  function applyState(raw) {
    if (!root.storageReady) return
    var st = null
    try { st = Store.parseJson(raw) } catch (e) { st = null }
    var board = st && Store.safeRelative(st.lastBoard) ? st.lastBoard : ""
    // The first pane's board is the one the state names. Until now nothing was
    // open: there was no board to say what is on it.
    var first = root.panes[0]
    if (!first.doc) first.doc = root.createDocument(board !== "" ? board : "board.json")
    else if (board !== "") first.doc.currentBoard = board
    // The second pane comes back with the board it had, or the same one again.
    var second = root.panes[1]
    if (st && (st.layout === "side-by-side" || st.layout === "stacked") && Store.safeRelative(st.otherBoard)
        && !root.split && !second.doc) {
      second.doc = root.documentAt(st.otherBoard) || root.createDocument(st.otherBoard)
      root.layout = st.layout
    }
    if (st && typeof st.splitRatio === "number" && st.splitRatio === st.splitRatio)
      root.splitRatio = Math.max(0.1, Math.min(0.9, st.splitRatio))
    if (st) {
      root.windowMode = st.windowMode === true
      root.takeSettings(st)
      if (typeof st.showGrid === "boolean") root.showGrid = st.showGrid
      if (Store.CANVAS_PATTERNS.indexOf(st.canvasPattern) >= 0) root.canvasPattern = st.canvasPattern
      root.canvasBackgroundChosen = st.canvasBackgroundChosen === true
      if (Store.CANVAS_COLOURS.indexOf(st.canvasColour) >= 0) root.canvasColour = st.canvasColour
      if (typeof st.startWindowed === "boolean") root.startWindowed = st.startWindowed
      // With no board open yet, the bar's preference decides the surface.
      if (st.windowMode === undefined) root.windowMode = root.startWindowed
    }
    root.stateReady = true
    if (root.adoptedNotice !== "") root.activePane.flash(root.adoptedNotice)
    if (root.stateUnread) root.activePane.flash(root.t("Could not read %1, so it is left as it is and nothing is remembered this time", "state.json"))
    if (root.storageNotice !== "") root.activePane.flash(root.storageNotice)
  }

  // ----------------------------------------------------------------- lifecycle
  // The output Hyprland has focused, which is where a keyboard-summoned board
  // belongs. Without this the overlay lands wherever Quickshell picks, which
  // on a two-monitor desk is rarely the one being used.
  function focusedScreen() {
    // The same guard the theme reads its own singletons through: this one is
    // Hyprland's, and it is no more a versioned API than the palette is.
    var monitor = root.theme.token(function () { return Hyprland.focusedMonitor }, null)
    var wanted = monitor ? String(monitor.name || "") : ""
    var screens = Quickshell.screens
    if (!screens || screens.length === 0) return null
    for (var i = 0; i < screens.length; i++)
      if (String(screens[i].name) === wanted) return screens[i]
    return screens[0]
  }

  // The bar's numeric settings, from the bar or from state.json, held to the
  // same ranges either way: state.json used to be taken as it was, so an
  // autosave of 0 wrote the whole board on every keystroke.
  function takeSettings(st) {
    var autosave = Store.settingValue("autosaveMs", st.autosaveMs)
    if (autosave !== null) root.autosaveMs = autosave
    var step = Store.settingValue("step", st.step)
    if (step !== null) root.step = step
  }

  function parsePayload(payloadJson) {
    if (payloadJson && typeof payloadJson === "object" && !Array.isArray(payloadJson)) return payloadJson
    if (typeof payloadJson !== "string" || payloadJson.length > 65536) return null
    try {
      const parsed = Store.parseJson(payloadJson || "{}")
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null
    } catch (e) { return null }
  }

  // A summon from the bar carries that widget's settings. Applying them here
  // and writing them to state keeps the two entry points in step: configure on
  // the bar, and the keybinding opens the same board the same way.
  function applyPayload(payloadJson) {
    var p = root.parsePayload(payloadJson)
    if (!p || !p.settings || typeof p.settings !== "object" || Array.isArray(p.settings)) return false
    var st = p.settings
    root.takeSettings(st)
    if (!root.canvasBackgroundChosen) {
      if (typeof st.showGrid === "boolean") root.showGrid = st.showGrid
      if (Store.CANVAS_PATTERNS.indexOf(st.canvasPattern) >= 0) root.canvasPattern = st.canvasPattern
    }
    if (!root.imageBusy && typeof st.startWindowed === "boolean" && st.startWindowed !== root.startWindowed) {
      // A changed bar preference chooses the surface; an unchanged one leaves
      // the mode last chosen with W alone, including after a restart.
      root.startWindowed = st.startWindowed
      root.windowMode = st.startWindowed
    }
    return true
  }

  function open(payloadJson) {
    var request = root.parsePayload(payloadJson || "{}")
    if (request && request.action === "new") root.launchNewBoard = true
    if (request && request.action === "open" && typeof request.path === "string" && request.path !== "")
      root.launchOpenPath = request.path
    if (request && root.applyPayload(request)) root.writeState()
    root.boardScreen = root.focusedScreen()
    root.leaveWarned = false
    root.opened = true
    Qt.callLater(function () {
      root.activePane.focusKeys()
      for (var i = 0; i < root.panes.length; i++) {
        root.panes[i].repaintGrid()
        root.panes[i].repaintLinks()
      }
    })
  }

  // A board on screen whose edits are not in its file: its write failed, or
  // someone else's version is on disk. Closing keeps them in the session, as
  // it always has, but once the window is gone nothing says so. The first ask
  // to close says it on that board's line instead, and the next one closes.
  property bool leaveWarned: false
  function unsavedPane() {
    var shown = root.split ? root.panes : [root.panes[0]]
    for (var i = 0; i < shown.length; i++) {
      var doc = shown[i].doc
      if (doc && (doc.saveError !== "" || doc.diskChanged)) return shown[i]
    }
    if (root.library.trashIndexSaving || (root.library.trashIndexError && !root.library.trashIndexNeedsRead))
      return root.activePane
    return null
  }
  // Saved after all, by a retry or a choice: a later failure warns again.
  readonly property bool unsaved: root.unsavedPane() !== null
  onUnsavedChanged: if (!root.unsaved) root.leaveWarned = false

  // The host calls close() for IPC hide/toggle; Escape and window close use
  // the same cleanup before notifying the scoped shell facade. `force` is the
  // window already gone, closed by the compositor: there is nothing left to
  // warn on. False when it stays open.
  function close(force) {
    for (var p = 0; p < root.panes.length; p++)
      if (force !== true && root.panes[p].imageBusy) { root.panes[p].flash(root.t("Finishing image export…")); return false }
    var unsaved = force === true || !root.opened ? null : root.unsavedPane()
    if (unsaved && !root.leaveWarned) {
      root.leaveWarned = true
      // Where the line can be seen: the browser covers the header, and help
      // and the find query stand in its line's place. Escape takes each of
      // them down before it gets here; the keybinding and the bar do not.
      if (root.library.showing) root.library.hide()
      root.activate(unsaved)
      unsaved.helpVisible = false
      if (unsaved.finding) unsaved.endFind()
      if (root.library.trashIndexSaving) unsaved.flash(root.t("finishing the previous operation…"))
      return false
    }
    root.leaveWarned = false
    // Closing is not a decision either. A board with two versions keeps both —
    // the edits stay in the session, and the question is still there when it
    // comes back — rather than being asked on the way out of the window.
    root.library.retryTrashIndex()
    for (var d = 0; d < root.documents.length; d++) {
      if (root.documents[d].diskChanged) continue
      root.documents[d].flushSave()
    }
    root.opened = false
    for (var v = 0; v < root.panes.length; v++) root.panes[v].closeView()
    root.library.reset()
    return true
  }

  // The shell's hide calls close() again, which would answer a warning with
  // the close it was holding back.
  function dismiss(force) {
    if (!root.close(force)) return
    if (root.shell && typeof root.shell.hide === "function")
      root.shell.hide((root.manifest && root.manifest.id) || "thepixelgardener.omarchyform")
  }

  function toggle() {
    if (root.opened) root.dismiss()
    else root.open("{}")
  }

  readonly property string dataDir: Quickshell.env("HOME") + "/.local/share/omarchyform"
  readonly property string boardsDir: root.dataDir + "/boards"
  // Backups sit outside the boards tree: that tree is meant to be browsed,
  // hand-edited and committed, and .bak files beside every board are noise in
  // all three. The relative path is flattened so one directory holds them all
  // without needing a folder created for every board folder.
  readonly property string backupsDir: root.dataDir + "/backups"
  // Deleting moves a board aside rather than destroying it. The index records
  // where each one came from, so putting it back is exact.
  readonly property string trashDir: root.dataDir + "/trash"
  // Earlier versions of each board: the file a save replaced, kept at most
  // every ten minutes (BoardFiles.py, keep_version). Outside the boards tree
  // for the reason backups are, in a folder for each board that mirrors where
  // the board is; one in the trash keeps its versions under the trash's name
  // for it, so they come back with it and go with it.
  readonly property string versionsDir: root.dataDir + "/versions"
  function versionsPathFor(relative) { return root.versionsDir + "/v1/" + relative }
  readonly property string trashIndexPath: root.trashDir + "/index.json"
  // Pasted pictures are shared by every board, and nothing deletes them: a
  // board in the trash still points at its images, and so does a copy someone
  // exported last month. An orphan costs disk; a missing one costs the board.
  readonly property string imagesDir: root.dataDir + "/images"
  // One lock per board, outside the boards tree: the folder people are invited
  // to browse, hand-edit and commit stays free of files that are not boards.
  readonly property string locksDir: root.dataDir + "/locks"
  function lockPathFor(relative) {
    return root.locksDir + "/" + Store.lockKey(String(relative)) + ".lock"
  }

  // The only way a file name out of a board file becomes a URL to load, and
  // only once the file behind it has been checked (pictureState).
  function imagePath(name) {
    return root.pictureState(name) === "" ? Store.fileUrl(root.imagesDir + "/" + name) : ""
  }

  // Qt reads every byte of a picture it draws, in the shell. The ways a picture
  // lands check it as it lands, but one can be copied or synced into the
  // folder, or have landed before a check existed, so each is checked before
  // it is first drawn: by BoardFiles.sh checkimages, in the background, a few
  // at a time, so a board full of pictures fills in rather than waits. ""
  // means draw it, "waiting" that it is being checked, and anything else says
  // why it is not drawn ("missing" for a file that is not there).
  property var pictures: ({})
  // Asked for and not yet sent, with the revision each was last found fit at.
  // Asking happens inside bindings, so nothing binds to this.
  readonly property var pictureQueue: ({ names: [], revisions: {}, queued: false })
  readonly property int pictureBatch: 32
  function pictureState(name) {
    if (!Store.imageIsValid(name)) return "missing"
    var known = Object.prototype.hasOwnProperty.call(root.pictures, name) ? root.pictures[name] : undefined
    if (known === undefined) { root.askPicture(name, ""); return "waiting" }
    return known.checking ? "waiting" : known.refused
  }
  function askPicture(name, revision) {
    var queue = root.pictureQueue
    if (Object.prototype.hasOwnProperty.call(queue.revisions, name)) return
    queue.revisions[name] = revision
    queue.names.push(name)
    if (!queue.queued) {
      queue.queued = true
      Qt.callLater(root.checkPictures)
    }
  }
  // A board just read: what it draws is checked again before it is drawn, in
  // case a file changed under its name. One unchanged since it was found fit
  // costs a share of one stat.
  function recheckPictures(names) {
    var next = Object.assign(Object.create(null), root.pictures)
    for (var i = 0; i < names.length; i++) {
      var known = Object.prototype.hasOwnProperty.call(next, names[i]) ? next[names[i]] : undefined
      if (known === undefined) continue
      next[names[i]] = { refused: known.refused, revision: known.revision, checking: true }
      root.askPicture(names[i], known.revision)
    }
    root.pictures = next
  }
  function checkPictures() {
    var queue = root.pictureQueue
    queue.queued = false
    if (pictureCheck.running || queue.names.length === 0) return
    var batch = queue.names.splice(0, root.pictureBatch)
    var next = Object.assign(Object.create(null), root.pictures)
    var lines = []
    for (var i = 0; i < batch.length; i++) {
      var known = Object.prototype.hasOwnProperty.call(next, batch[i]) ? next[batch[i]] : undefined
      lines.push(batch[i] + "\t" + queue.revisions[batch[i]] + "\n")
      delete queue.revisions[batch[i]]
      next[batch[i]] = { refused: known ? known.refused : "", revision: known ? known.revision : "", checking: true }
    }
    root.pictures = next
    pictureCheck.asked = batch
    pictureCheck.input = lines.join("")
    pictureCheck.command = root.fileCommand("checkimages", [root.imagesDir])
    pictureCheck.stdinEnabled = true
    pictureCheck.running = true
  }
  // An answer the helper did not give, because it failed or was cut short, is
  // not a picture to draw.
  function checkedPictures(asked, code, text) {
    var answers = code === 0 ? Store.pictureAnswers(text) : Object.create(null)
    var next = Object.assign(Object.create(null), root.pictures)
    for (var i = 0; i < asked.length; i++) {
      var found = Object.prototype.hasOwnProperty.call(answers, asked[i]) ? answers[asked[i]] : null
      next[asked[i]] = found ? { refused: found.refused, revision: found.revision, checking: false }
                             : { refused: Store.UNCHECKED_PICTURE, revision: "", checking: false }
    }
    root.pictures = next
    root.checkPictures()
  }

  BoardProcess {
    id: pictureCheck
    property var asked: []
    property string input: ""
    stdout: StdioCollector { id: pictureVerdicts; waitForEnd: true }
    // Written once the pipe is there, and closed straight after, or the helper
    // waits for an end of file that never comes.
    onStarted: {
      pictureCheck.write(pictureCheck.input)
      pictureCheck.stdinEnabled = false
    }
    onExited: function (code) { root.checkedPictures(pictureCheck.asked, code, pictureVerdicts.text) }
  }

  function backupPathFor(relative) {
    return root.backupsDir + "/" + "v2/" + relative + ".bak"
  }
  readonly property string statePath: root.dataDir + "/state.json"

  // The boards directory has to exist before the first atomic write, otherwise
  // the board silently fails to save on a fresh install. Every folder is private (BoardFiles.sh private): made
  // 0700 whatever the shell's umask, and one already there made so too, with
  // what is in it, whatever an older version or a sync tool left it as. The
  // shell writes its state, staged imports and the trash index itself, with
  // its own umask; only the folder keeps those to their owner. The data folder
  // is named first, so it is one of them rather than a parent made in passing.
  BoardFileProcess {
    id: initProc
    running: true
    command: root.fileCommand("private", [root.dataDir, root.boardsDir, root.backupsDir, root.trashDir, root.imagesDir, root.locksDir, root.versionsDir])
    onExited: function(code) { root.storageChecked(code) }
  }

  // What an older version or the last session left outside the boards: the
  // one board there was before there were folders, and text that was on screen
  // when the shell took a board down (rescueText). Whatever becomes of either,
  // the start goes on.
  BoardFileProcess {
    id: migrateProc
    command: root.fileCommand("adopt", [root.dataDir, root.boardsDir, root.backupsDir, root.versionsDir])
    stdout: StdioCollector { id: adopted; waitForEnd: true }
    onExited: {
      const names = adopted.text.split("\n").filter(function (name) { return name !== "" })
      if (names.length > 0)
        root.adoptedNotice = root.t("%1 had changes that were not saved last time · they are in its Earlier versions",
          names.map(function (name) { return Store.displayName({ path: name, dir: false }) }).join(", "))
      stateRead.running = true
    }
  }
  property string adoptedNotice: ""

  // The state is read the way a board on disk is, and no more of it than a
  // board may be: read whole, a file that had grown to gigabytes ended the
  // shell at every login. One that cannot be read is not written over either.
  property bool stateUnread: false
  BoardFileProcess {
    id: stateRead
    property int retries: 0
    command: root.fileCommand("state", [root.statePath])
    stdout: StdioCollector { id: stateText; waitForEnd: true }
    onExited: function (code) {
      if (code !== 0 && stateRead.retries < 2) {
        stateRead.retries += 1
        stateRead.running = true
        return
      }
      root.stateUnread = code !== 0
      stateFile.path = root.statePath
      root.applyState(code === 0 ? stateText.text.slice(stateText.text.indexOf("\n") + 1) : "")
    }
  }

  // Text that is on screen and nowhere else, on its way to a board's earlier
  // versions: left behind with a board whose file has gone (BoardSession).
  property var keepQueue: []
  function keepText(board, text) {
    root.keepQueue = root.keepQueue.concat([{ board: board, text: text }])
    root.keepNext()
  }
  function keepNext() {
    if (keepProc.running || root.keepQueue.length === 0) return
    keepProc.command = root.fileCommand("keep", [root.versionsPathFor(root.keepQueue[0].board), root.versionsDir])
    keepProc.stdinEnabled = true
    keepProc.running = true
  }
  function keptText(code) {
    const kept = root.keepQueue[0]
    root.keepQueue = root.keepQueue.slice(1)
    if (code !== 0) root.rescueText(kept.board, kept.text)
    root.activePane.flash(root.t("%1 was gone from disk · what was on screen is in its Earlier versions",
      Store.displayName({ path: kept.board, dir: false })))
    root.keepNext()
  }
  BoardFileProcess {
    id: keepProc
    onStarted: {
      keepProc.write(root.keepQueue[0].text)
      keepProc.write("\0")
      keepProc.stdinEnabled = false
    }
    onExited: function (code) { root.keptText(code) }
  }

  // The shell can take the plugin down at any moment, and does whenever any
  // plugin's files change. No helper can be waited for by then, so what is not
  // in its file is written here and now, and the next start files it with the
  // board's earlier versions (BoardFiles.py, adopt).
  property int rescues: 0
  function rescueText(board, text) {
    rescue.path = root.backupsDir + "/unsaved-" + Date.now() + "-" + (root.rescues++ % 100) + ".txt"
    rescue.setText(board + "\n" + text)
  }
  FileView { id: rescue; preload: false; blockWrites: true; atomicWrites: true; printErrors: false }
  Component.onDestruction: {
    for (let d = 0; d < root.documents.length; d++) {
      const doc = root.documents[d]
      if (doc.boardLoaded && (doc.waiting || doc.saving || doc.diskChanged || doc.diskLost || doc.saveError !== ""))
        root.rescueText(doc.currentBoard, doc.fileText())
    }
    for (let k = 0; k < root.keepQueue.length; k++) root.rescueText(root.keepQueue[k].board, root.keepQueue[k].text)
  }

  // No path until the folders exist and an old single board has been moved
  // into them (migrateProc): the board the state names is checked as soon as
  // it is read, and a check of a folder not yet made fails. Read from the
  // start, the state raced the folders on a fresh install, and the first board
  // opened read-only as "goes through a symlink".
  // Written here and read by stateRead.
  FileView {
    id: stateFile
    path: ""
    preload: false
    watchChanges: false
    atomicWrites: true
    printErrors: false
  }

  Component {
    id: boardContent
    BoardSplit { workspace: root }
  }
  Component {
    id: startupContent
    Item {
      focus: true
      Keys.onEscapePressed: root.dismiss()
      Keys.onPressed: function(event) {
        if (event.key === Qt.Key_R && root.startupError !== "") {
          event.accepted = true
          root.retryStartup()
        }
      }
      Column {
        anchors.centerIn: parent
        width: Math.max(0, Math.min(parent.width - 48, 600))
        spacing: root.theme.sp(20)
        Text {
          width: parent.width
          text: root.startupError === "" ? root.t("Opening boards…") : root.t("Cannot open boards")
          textFormat: Text.PlainText
          color: root.theme.foreground
          font.family: root.theme.fontFamily
          font.pixelSize: root.theme.fontSubtitle
          wrapMode: Text.Wrap
        }
        Text {
          objectName: "startup-error"
          width: parent.width
          text: root.startupError
          textFormat: Text.PlainText
          color: root.theme.foreground
          font.family: root.theme.fontFamily
          font.pixelSize: root.theme.fontSubtitle
          wrapMode: Text.Wrap
        }
        Text {
          visible: root.startupError !== ""
          text: root.t("Retry · R")
          textFormat: Text.PlainText
          color: root.theme.accent
          font.family: root.theme.fontFamily
          font.pixelSize: root.theme.fontSubtitle
          Accessible.role: Accessible.Button
          Accessible.name: root.t("Retry opening boards")
          Accessible.onPressAction: root.retryStartup()
          MouseArea { anchors.fill: parent; onClicked: root.retryStartup() }
        }
      }
    }
  }

  // ----------------------------------------------------------------- surfaces
  // Built through Variants so the surface is constructed with its screen
  // already set: assigning `screen` to a window that already exists leaves it
  // unmapped, which looks exactly like the board failing to open.
  Variants {
    model: root.opened && !root.windowMode && root.boardScreen ? [root.boardScreen] : []

    delegate: Component {
      PanelWindow {
        required property var modelData

        screen: modelData
        visible: true
        color: "transparent"
        WlrLayershell.namespace: "omarchyform"
        WlrLayershell.layer: WlrLayer.Overlay
        WlrLayershell.keyboardFocus: boardExchange.dialogOpen ? WlrKeyboardFocus.None : WlrKeyboardFocus.Exclusive
        exclusionMode: ExclusionMode.Ignore
        anchors { top: true; bottom: true; left: true; right: true }

        Loader {
          anchors.fill: parent
          focus: true
          sourceComponent: root.stateReady ? boardContent : startupContent
        }
      }
    }
  }

  // An ordinary toplevel, so Hyprland tiles it beside your other windows.
  FloatingWindow {
    id: boardWindow
    visible: root.opened && root.windowMode
    title: "Omarchyform"
    color: root.sceneTheme.canvasBackground
    implicitWidth: 1100
    implicitHeight: 750
    minimumSize: Qt.size(480, 360)

    // Closing from the titlebar or a compositor keybind ends the session the
    // same way Escape does.
    onVisibleChanged: if (!visible && root.opened && root.windowMode) root.dismiss(true)

    Loader {
      anchors.fill: parent
      focus: true
      active: boardWindow.visible
      sourceComponent: root.stateReady ? boardContent : startupContent
    }
  }
}
