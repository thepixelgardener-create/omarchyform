import QtQuick
import "../.."
import "../../BoardStore.js" as Store

// A stand-in for the pane, BoardPane.qml: the controller a Board reads as ctl.
// Written out rather than instantiated for the reason tst_layout gives —
// Theme.qml reads Omarchy's own singletons, and these suites run where there
// is only Qt. tst_pan mounts one board against it, tst_split two.
Item {
  id: ctl

  // ---- the camera, which is what a pan is allowed to touch
  property real camX: 0
  property real camY: 0
  property real zoom: 1
  property real viewW: 800
  property real viewH: 600
  function panBy(dx, dy) {
    ctl.camX += dx
    ctl.camY += dy
    if (ctl.activeBoard) ctl.activeBoard.panned()
  }
  function zoomAt(sx, sy, factor) {
    var next = Math.max(0.2, Math.min(4, ctl.zoom * factor))
    if (next === ctl.zoom) return
    var wx = ctl.toWorldX(sx), wy = ctl.toWorldY(sy)
    ctl.zoom = next
    ctl.camX = sx - wx * ctl.zoom
    ctl.camY = sy - wy * ctl.zoom
  }
  function toWorldX(sx) { return (sx - ctl.camX) / ctl.zoom }
  function toWorldY(sy) { return (sy - ctl.camY) / ctl.zoom }
  function toScreenX(wx) { return wx * ctl.zoom + ctl.camX }
  function toScreenY(wy) { return wy * ctl.zoom + ctl.camY }

  // ---- what is on the board, and what has been done to it
  property alias items: itemModel
  property alias links: linkModel
  property int docSerial: 0
  property var selectedLink: null
  property bool editingLink: false
  function selectLink(from, to) {
    var match = Store.linkAt(ctl.links, from, to)
    if (match.at < 0) return
    var row = ctl.links.get(match.at)
    ctl.selectedIndex = -1
    ctl.selectedLink = { from: row.lfrom, to: row.lto, label: row.llabel || "" }
  }
  function beginLinkEdit() { ctl.editingLink = !!ctl.selectedLink && ctl.canEdit }
  function cancelLinkEdit() { ctl.editingLink = false }
  function commitLinkEdit(text) {
    if (ctl.editingLink && ctl.canEdit) {
      var link = ctl.selectedLink
      ctl.selectedLink = { from: link.from, to: link.to, label: Store.linkLabel(text) }
      ctl.cancelLinkEdit()
    }
  }
  property int selectedIndex: -1
  property int editIndex: -1
  property int linkingFrom: -1
  property int gluingFrom: -1
  property var guides: []
  property string linkOutcome: "none"
  property string glueOutcome: "none"
  property var markedRect: null
  property int undoCount: 0
  property int saveCount: 0
  property var pointerEdit: null
  function beginPointerEdit() { pointerEdit = {}; pushUndo() }
  function finishPointerEdit(cancel) { guides = []; if (pointerEdit && !cancel) save(); pointerEdit = null }
  property int removeCount: 0
  property int minItemSize: 60
  property bool culling: false
  property DrawBudget drawing: DrawBudget {}
  // ---- one pane of one, which is the board as it has always been
  property bool active: true
  property bool split: false
  property bool squeezed: false
  readonly property bool browsing: ctl.active && ctl.library.showing
  property int activations: 0
  function activate() { ctl.activations += 1 }
  function toggleSplit(layout) {}
  function otherPane() {}
  // The same shape the controller builds, because the board asks one question
  // of BoardStore rather than deciding the line twice.
  function statusState() {
    return {
      opened: true, helpVisible: ctl.helpVisible, browserVisible: ctl.browsing, active: ctl.active,
      finding: ctl.finding, saveError: ctl.saveError, trashIndexError: ctl.library.trashIndexError,
      diskChanged: ctl.diskChanged, damaged: ctl.damaged, failureText: ctl.failureText,
      paletteVisible: ctl.paletteVisible, arranging: ctl.arranging,
      showPinned: ctl.showPinned, editing: ctl.editIndex >= 0,
      editingLink: ctl.editingLink, selectedLink: ctl.selectedLink,
      linking: ctl.linkingFrom >= 0, gluing: ctl.gluingFrom >= 0, statusText: ctl.statusText,
      switching: ctl.pendingBoard !== null
    }
  }
  function isMarked(id) { return false }
  function matchesFind(text) { return false }
  // A two-pixel red PNG, inline: a real decode with no file to create, so an
  // image on this board is an image rather than an empty frame standing in
  // for one. The same picture tst_node uses.
  readonly property string redPixels: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg=="
  // Stands in for the workspace's check of the file behind a picture: ""
  // draws it, "waiting" is being checked, anything else is why not.
  property var pictureStates: ({})
  function pictureState(name) { return pictureStates[name] !== undefined ? pictureStates[name] : "" }
  function imagePath(name) { return name === "" || pictureState(name) !== "" ? "" : ctl.redPixels }
  function pointerSelect(index, additive) { ctl.selectOnly(index); ctl.editIndex = -1 }
  function selectOnly(index) { ctl.selectedLink = null; ctl.selectedIndex = index }
  function markInRect(x0, y0, x1, y1, additive) { ctl.markedRect = [x0, y0, x1, y1] }
  function moveTargets(dx, dy) {
    var i = Math.max(0, ctl.selectedIndex)
    itemModel.setProperty(i, "ix", itemModel.get(i).ix + dx)
    itemModel.setProperty(i, "iy", itemModel.get(i).iy + dy)
  }
  function resizeTargets(dx, dy) {
    var i = Math.max(0, ctl.selectedIndex)
    itemModel.setProperty(i, "iw", Math.max(ctl.minItemSize, itemModel.get(i).iw + dx))
    itemModel.setProperty(i, "ih", Math.max(ctl.minItemSize, itemModel.get(i).ih + dy))
  }
  // What a picture would be framed around, and what it would be drawn in.
  property string pngPalette: "theme"
  function targets() { return ctl.selectedIndex >= 0 ? [ctl.selectedIndex] : [] }
  function removeTargets() { ctl.removeCount++ }
  function pushUndo() { ctl.undoCount++ }
  function save(quiet) { ctl.saveCount++ }
  function scheduleSave() { ctl.saveCount++ }
  function flushSave() {}
  function saveNow() {}
  function strayKey() { return false }
  function report(text) {}
  function stopEditing() { ctl.editIndex = -1 }
  function editSelected() { if (ctl.selectedLink) ctl.beginLinkEdit(); else ctl.editIndex = ctl.selectedIndex }
  function addItem(kind, x, y) {
    itemModel.append({ iid: itemModel.count + 100, kind: kind, ix: x, iy: y, iw: 160, ih: 120,
                       itint: "foreground", itexture: "plain", itext: "", ipinned: false, isrc: "" })
  }

  // ---- the board's own state, and the panels that read it
  property bool canEdit: true
  property bool boardLoaded: true
  property bool damaged: false
  property string damageReason: ""
  property var pendingBoard: null
  property bool saving: false
  property string saveError: ""
  property bool diskChanged: false
  property string statusText: ""
  property string failureText: ""
  property string boardTitle: "notes"
  property string boardState: "Saved locally"
  property bool waiting: false
  property string saveMark: "saved"
  property bool leaveWarned: false
  property string currentBoard: "notes.json"
  property string dataDir: "/tmp"
  property string accentMarkup: "#00ffff"
  property bool showGrid: true
  property string canvasPattern: "Dots"
  property bool showPinned: false
  property bool finding: false
  property string findQuery: ""
  property int findCount: 0
  property bool findDimming: false
  property bool arranging: false
  property bool helpVisible: false
  property string pluginVersion: "0.6.0"
  property bool imageBusy: false
  property var activeBoard: null

  property bool menuVisible: false
  property bool zoomMenuVisible: false
  property int menuIndex: 0
  property string paletteScope: "all"
  property bool paletteVisible: false
  property string paletteQuery: ""
  property string paletteGroup: ""
  property int paletteIndex: 0
  property int paletteRows: 9
  readonly property string paletteEmpty: "nothing goes by that"
  // What it says, as written: these suites read English.
  function t(text, a, b, c) { return Store.translated(null, text, [a, b, c]) }
  function tn(one, other, count, a, b) { return Store.translatedCount(null, "en", one, other, count, [a, b]) }
  function tv(text) { return text }
  property var hintsRun: []
  function runHint(word) { ctl.hintsRun = ctl.hintsRun.concat([word]) }
  readonly property var paletteMatches: Store.matchCommands(ctl.paletteQuery, ctl.paletteScope, ctl.paletteGroup)
  function commandReady(needs) { return true }
  function commandExcuse(needs) { return "" }
  function setPaletteQuery(text) { ctl.paletteQuery = text }
  function runPaletteChoice() {}
  function beginPalette() {}
  function endPalette() { ctl.paletteVisible = false; ctl.paletteGroup = ""; ctl.paletteQuery = "" }
  function leaveGroup() { ctl.paletteGroup = "" }
  function movePalette(step) {}
  property bool conflictVisible: false
  property int conflictIndex: 0
  function runConflictChoice() {}
  function endConflictChoice() {}
  function moveConflict(step) {}

  // Shaped like BoardLibrary.qml, for the browser the board carries.
  property QtObject library: QtObject {
    id: libraryStub
    property bool showing: false
    property bool searching: false
    property string query: ""
    property string promptLabel: ""
    property string input: ""
    property string trashIndexError: ""
    property string message: ""
    property string recoveryMessage: ""
    readonly property var recoveryHistory: recoveryMessage ? [recoveryMessage] : []
    property string dir: ""
    property string currentBoard: ""
    property var rows: []
    property int index: 0
    property bool inTrash: false
    function enter() {}
    function key(event) {}
    function hide() { libraryStub.showing = false }
  }
  function openBrowser() {}

  // ---- everything a keystroke reaches, present and inert: this suite is
  // about the pointer, and a missing one is a TypeError rather than a
  // failure that says so.
  function addRelative(kind) {}
  function glueKey() {}
  function alignTargets(edge) {}
  function spreadTargets(axis) {}
  function beginArrange() {}
  function cancelArrange() {}
  function beginFind() {}
  function endFind() {}
  function nextMatch() {}
  function setFindQuery(text) {}
  function beginSelectionActions() { ctl.actionsOpened++ }
  property int actionsOpened: 0
  property int backs: 0
  function back() { backs++ }
  function choosePng() {}
  function copySelection() {}
  function cycleKind() {}
  // What arrived through the board's DropArea, and at which world point. The
  // addresses are read now, as BoardPane reads them: they go with the event.
  property var dropped: []
  function dropFiles(urls, x, y) {
    var read = []
    for (var i = 0; i < urls.length; i++) read.push(String(urls[i]))
    ctl.dropped = ctl.dropped.concat([{ urls: read, x: x, y: y }])
  }
  function duplicateTargets() {}
  function exportBoard() {}
  function finishPng(path) {}
  function fitToItems() {}
  function flash(text) { ctl.statusText = text }
  function focusKeys() { if (ctl.activeBoard) ctl.activeBoard.focusKeys() }
  function importBoard() {}
  function layerTargets(where) {}
  function markAll() {}
  function move(dx, dy, carry) {}
  function moveMenu(step) {}
  function newBoard() {}
  function pasteClipboard() {}
  // A field handing over its paste keys: recorded, so a test can say the
  // field asked rather than pasted for itself.
  property var pastedInto: null
  property int pasteAsks: 0
  property string copiedOut: ""
  property int caretAt: 0
  property int resumeCaret: -1
  function copyFrom(text, cutting) {
    copiedOut = text
    if (cutting) cutting.remove(cutting.selectionStart, cutting.selectionEnd)
    return true
  }
  function pasteInto(field) { pasteAsks++; pastedInto = field }
  property var pastedImages: []
  function pasteImage(name, w, h) { pastedImages = pastedImages.concat([[name, w, h]]) }
  function recolorItem() {}
  function redo() {}
  function renameBoard() {}
  function repaintLinks() {}
  function resetView() {}
  function resizeSelected(dx, dy) {}
  function lineInHand() { return -1 }
  function moveLineEnd(end, dx, dy) {}
  function runMenu(index) {}
  function selectNext(step) {}
  function toggleHelp() {}
  function toggleLinking() {}
  function toggleMark() {}
  function toggleMenu() {}
  function togglePin() {}
  function togglePinnedSelection() {}
  function toggleWindowMode() {}
  function undo() {}
  function unlinkSelected() {}
  function unglueTargets() {}
  function zoomCentre(factor) {}

  // The board draws in its own palette and the panels in the theme; one
  // stand-in serves both, so it carries the palette's members as well.
  readonly property QtObject sceneTheme: ctl.theme
  property QtObject theme: QtObject {
    // What a picture's palette reads off the theme and off the board's own
    // palette: without them every Board built here logged two assignments of
    // undefined before its first test ran.
    property bool isLight: false
    property var chosen: null
    property string shade: "Theme"
    property color canvasBackground: "#101315"
    property color foreground: "#cccccc"
    property color connector: "#cccccc"
    property real connectorAlpha: 0.55
    property color accent: "cyan"
    property color urgent: "red"
    property color muted: "gray"
    property color dotColor: "#202020"
    // The shell's button fills, its section label and glyph sizes, and the
    // menu's family.
    property string fontFamily: "monospace"
    // Not readonly: one test below turns the text up to what a theme with
    // large type does in a small window, which is where a hint that does
    // not wrap covers the board instead of describing it.
    property int fontBody: 12
    property int fontSubtitle: 13
    property int fontHeading: 18
    property int borderWidth: 1
    property int cornerRadius: 0
    function sp(n) { return n }
    function tintFill(tint, strong) { return "#181818" }
    function tintBorder(tint, strong) { return "#cccccc" }
  }

  ListModel { id: itemModel }
  ListModel { id: linkModel }
}
