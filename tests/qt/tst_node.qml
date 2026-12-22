import QtQuick
import QtTest
import "../.."
import "../../BoardStore.js" as Store

TestCase {
  id: test
  name: "NodeInteraction"
  when: windowShown
  visible: true
  width: 640
  height: 480
  Item {
    id: ctl
    property alias items: model
    property bool canEdit: true
    property bool showPinned: false
    property int selectedIndex: -1
    property int editIndex: -1
    property int linkingFrom: -1
    property int gluingFrom: -1
    property var guides: []
    property int minItemSize: 60
    property color itemFill: "#222222"
    property color itemStroke: "#999999"
    // Shaped like BoardPalette.qml, because a node cannot tell the difference
    // between this and the real one. tests/contract.js checks that every token
    // a node reads is declared in both.
    readonly property QtObject sceneTheme: ctl.theme
    // What it says, as written: these suites read English.
    function t(text, a, b, c) { return Store.translated(null, text, [a, b, c]) }
    function tn(one, other, count, a, b) { return Store.translatedCount(null, "en", one, other, count, [a, b]) }
    function tv(text) { return text }
    property QtObject theme: QtObject {
      property int cornerRadius: 0
      property int borderWidth: 1
      property color foreground: "white"
      property color accent: "cyan"
      property string fontFamily: "monospace"
      property int fontSubtitle: 13
      property int fontBody: 11
      property color muted: "#999999"
      property color canvasBackground: "#111111"
      function sp(n) { return n }
      function tintFill(tint, strong) { return ctl.itemFill }
      function tintBorder(tint, strong) { return ctl.itemStroke }
    }
    property int undoCount: 0
    property int saveCount: 0
    property int flushCount: 0
    property var pointerEdit: null
    property int cancels: 0
    function beginPointerEdit() { pointerEdit = {}; pushUndo() }
    function finishPointerEdit(cancel) {
      if (pointerEdit) { if (cancel) cancels++; else save() }
      pointerEdit = null
    }
    function isMarked(id) { return false }
    // The camera a node culls itself against. Off by default: these tests are
    // about what one node draws, and a node outside the viewport draws itself
    // plain on purpose, which would make every appearance check here pass for
    // the wrong reason. The culling itself is checked in its own test below.
    property bool culling: false
    property DrawBudget drawing: DrawBudget {}
    property real zoom: 1
    property real camX: 0
    property real camY: 0
    property real viewW: 800
    property real viewH: 600
    property bool findDimming: false
    property string findNeedle: ""
    function matchesFind(text) {
      return findDimming && findNeedle !== "" && text.toLowerCase().indexOf(findNeedle) >= 0
    }
    // A two-pixel red PNG, inline: a real decode with no file to create, clean
    // up, or have the runner refuse to read.
    readonly property string redPixels: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg=="
    // Stands in for the workspace's check of the file behind a picture: ""
    // draws it, "waiting" is being checked, anything else is why not.
    property var pictureStates: ({})
    function pictureState(name) { return pictureStates[name] !== undefined ? pictureStates[name] : "" }
    function imagePath(name) {
      if (name === "" || pictureState(name) !== "") return ""
      return name === "gone.png" ? "file:///nonexistent/gone.png" : redPixels
    }
    function newBoard() {}
    function repaintLinks() {}
    function pointerSelect(index, additive) { selectedIndex = index; editIndex = -1 }
    function moveTargets(dx, dy) { model.setProperty(0, "ix", model.get(0).ix + dx); model.setProperty(0, "iy", model.get(0).iy + dy) }
    function resizeTargets(dx, dy) { model.setProperty(0, "iw", Math.max(60, model.get(0).iw + dx)); model.setProperty(0, "ih", Math.max(60, model.get(0).ih + dy)) }
    function pushUndo() { undoCount++ }
    function save() { saveCount++ }
    function scheduleSave() { saveCount++ }
    function flushSave() { flushCount++ }
    function saveNow() { flushCount++ }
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
    function stopEditing() { editIndex = -1 }
    property string flashed: ""
    function flash(text) { flashed = text }
    function removeItem(index) { model.remove(index) }
    ListModel {
      id: model
      ListElement { lax: 0.08; lay: 0.5; lbx: 0.92; lby: 0.5; aon: 0; aonx: 0.5; aony: 0.5; bon: 0; bonx: 0.5; bony: 0.5; ix: 100; iy: 100; iw: 180; ih: 140; itext: ""; itexture: "plain" }
    }
  }
  property int backgroundDoubleClicks: 0
  property int backgroundMiddlePresses: 0
  // Stands in for whatever is under an item on the real board — where the
  // middle button is the camera's. It accepts that button so this suite can
  // say the item let it through rather than only that the item did nothing
  // with it: an item that swallows the press is an item a pan dies on.
  MouseArea {
    anchors.fill: parent
    acceptedButtons: Qt.LeftButton | Qt.MiddleButton
    onDoubleClicked: test.backgroundDoubleClicks++
    onPressed: function (mouse) {
      if (mouse.button === Qt.MiddleButton) test.backgroundMiddlePresses++
    }
  }
  Node {
    id: subject
    ctl: ctl
    index: 0
    iid: 1
    ipinned: false
    kind: "note"
    ix: model.get(0).ix
    iy: model.get(0).iy
    iw: model.get(0).iw
    ih: model.get(0).ih
    itint: "foreground"
    itexture: model.get(0).itexture
    itext: model.get(0).itext
    isrc: ""
  }
  // Puts text on this platform's clipboard the way a person does, selected and
  // copied; and a plain editor beside the board, which pastes it the way Qt
  // pastes, so a test can show the clipboard holds something Qt would paste.
  TextEdit { id: clipSource; visible: false; textFormat: TextEdit.PlainText }
  TextEdit { id: plainEditor; x: 400; y: 400; width: 200; height: 30; textFormat: TextEdit.PlainText }
  function putOnClipboard(text) {
    clipSource.text = text
    clipSource.selectAll()
    clipSource.copy()
  }
  function init() {
    backgroundDoubleClicks = 0
    subject.kind = "note"
    subject.isrc = ""
    subject.ipinned = false
    ctl.showPinned = false
    ctl.findDimming = false
    ctl.findNeedle = ""
    ctl.culling = false
    ctl.camX = 0
    ctl.camY = 0
    ctl.zoom = 1
    ctl.itemFill = "#222222"
    ctl.itemStroke = "#999999"
    ctl.canEdit = true
    ctl.selectedIndex = -1
    ctl.editIndex = -1
    ctl.linkingFrom = -1
    ctl.undoCount = 0
    ctl.saveCount = 0
    ctl.flushCount = 0
    ctl.pointerEdit = null
    ctl.cancels = 0
    backgroundMiddlePresses = 0
    model.set(0, {ix:100, iy:100, iw:180, ih:140, itext:"", itexture:"plain"})
  }
  // An arrow is one filled outline: its head is solid, and a translucent
  // colour is laid down once over shaft and head alike. The bright knot the
  // old tip showed came from the GPU blending overlapping strokes, which this
  // software renderer never does; tests/suite.js holds the arrow to a single
  // closed outline for that.
  function test_arrowHeadIsSolidAndPaintedOnce() {
    subject.kind = "arrow"
    ctl.itemStroke = Qt.rgba(0.6, 0.6, 0.6, 0.5)
    model.setProperty(0, "lax", 0.08)
    model.setProperty(0, "lay", 0.5)
    model.setProperty(0, "lbx", 0.92)
    model.setProperty(0, "lby", 0.5)
    verify(waitForRendering(subject))
    var shot = grabImage(subject), head = Store.arrowHead(ctl.theme.borderWidth)
    // Half-strength grey over the white window is 0.8 laid once, 0.7 twice.
    var twice = 0
    for (var x = 0; x < subject.width; x++)
      for (var y = 0; y < subject.height; y++)
        if (shot.pixel(x, y).r < 0.78) twice++
    compare(twice, 0)
    // A third of the way from the head's base, beside the shaft: inside a
    // filled head, and in the empty middle of a stroked chevron.
    var along = 0.92 * subject.width - head.length * 2 / 3
    var across = (head.stroke / 2 + head.wing * 2 / 3) / 2
    fuzzyCompare(shot.pixel(Math.floor(along), Math.floor(0.5 * subject.height + across)).r, 0.8, 0.02)
  }
  // A selected line shows a handle at each end and no box or band: nothing
  // in accent beside the line, only at its two ends.
  function test_selectedLineHasHandlesAndNoBox() {
    subject.kind = "line"
    model.setProperty(0, "lax", 0.1)
    model.setProperty(0, "lay", 0.9)
    model.setProperty(0, "lbx", 0.9)
    model.setProperty(0, "lby", 0.1)
    ctl.selectedIndex = 0
    verify(waitForRendering(test))
    var shot = grabImage(test), at = subject.mapToItem(test, 0, 0)
    function accent(x, y) {
      var c = shot.pixel(Math.floor(at.x + x), Math.floor(at.y + y))
      return c.r < 0.3 && c.g > 0.8 && c.b > 0.8
    }
    verify(!accent(-3, subject.height / 2), "no box edge beside the line's box")
    verify(!accent(subject.width / 2, -3), "no box edge above the line's box")
    var dx = 0.8 * subject.width, dy = -0.8 * subject.height, length = Math.sqrt(dx * dx + dy * dy)
    var hits = 0
    for (var d = 2; d < 20; d += 0.5) {
      if (accent(subject.width / 2 - dy / length * d, subject.height / 2 + dx / length * d)) hits++
      if (accent(subject.width / 2 + dy / length * d, subject.height / 2 - dx / length * d)) hits++
    }
    compare(hits, 0, "no band runs beside the line")
    verify(findChild(subject, "line-end-0") !== null && findChild(subject, "line-end-1") !== null, "a handle at each end")
  }
  function test_lineStylesRenderDifferentlyWithoutABox() {
    model.setProperty(0, "lax", 0.08)
    model.setProperty(0, "lay", 0.5)
    model.setProperty(0, "lbx", 0.92)
    model.setProperty(0, "lby", 0.5)
    var pictures = []
    for (var i = 0; i < Store.LINE_KINDS.length; i++) {
      subject.kind = Store.LINE_KINDS[i]
      verify(waitForRendering(subject))
      var picture = grabImage(subject)
      for (var j = 0; j < pictures.length; j++) verify(!picture.equals(pictures[j]))
      pictures.push(picture)
    }
  }
  function test_invalidatedLineGestureCannotWrite() {
    subject.kind = "line"
    ctl.selectedIndex = 0
    wait(10)
    var end = findChild(subject, "line-end-1")
    mousePress(end, 9, 9, Qt.LeftButton)
    ctl.pointerEdit = null
    var before = model.get(0).iw
    mouseMove(end, 39, 39, 20, Qt.LeftButton)
    mouseRelease(end, 9, 9, Qt.LeftButton)
    compare(model.get(0).iw, before)
    compare(ctl.saveCount, 0)
  }
  function test_lineEndpointAndStyleStayLive() {
    subject.kind = "arrow"
    model.setProperty(0, "lax", 0.08)
    model.setProperty(0, "lay", 0.5)
    model.setProperty(0, "lbx", 0.92)
    model.setProperty(0, "lby", 0.5)
    ctl.selectedIndex = 0
    wait(10)
    var end = findChild(subject, "line-end-1")
    verify(end !== null)
    verify(findChild(subject, "line-shape").active)
    var oldX = model.get(0).ix + subject.lineEnds.ax * model.get(0).iw
    mousePress(end, 9, 9, Qt.LeftButton)
    mouseMove(end, 39, 39, 20, Qt.LeftButton)
    mouseRelease(end, 9, 9, Qt.LeftButton)
    verify(subject.lineEnds.by > subject.lineEnds.ay)
    fuzzyCompare(model.get(0).ix + subject.lineEnds.ax * model.get(0).iw, oldX, 0.01)
    compare(ctl.saveCount, 1)
    subject.kind = "double-arrow"
    verify(findChild(subject, "line-shape").active)
    subject.kind = "dashed-line"
    verify(findChild(subject, "line-shape").active)
  }
  // The head's handle sits past the tip, not on it, and taking it without
  // moving leaves the end where it was rather than snapping it to the pointer.
  function test_lineHandleClearsTheTipAndDoesNotJump() {
    subject.kind = "arrow"
    model.setProperty(0, "lax", 0.08)
    model.setProperty(0, "lay", 0.5)
    model.setProperty(0, "lbx", 0.92)
    model.setProperty(0, "lby", 0.5)
    ctl.selectedIndex = 0
    wait(10)
    var end = findChild(subject, "line-end-1")
    var tip = 0.92 * subject.width
    verify(end.x + end.width / 2 > tip + 5, "the handle is beyond the tip")
    var before = model.get(0).ix + subject.lineEnds.bx * model.get(0).iw
    mousePress(end, 4, 9, Qt.LeftButton)
    mouseMove(end, 5, 9, 20, Qt.LeftButton)
    mouseRelease(end, 5, 9, Qt.LeftButton)
    fuzzyCompare(model.get(0).ix + subject.lineEnds.bx * model.get(0).iw, before + 1, 0.5)
  }
  // Dragged nearly level, an arrow lies exactly level; with shift held, it
  // keeps the slight slope it was given.
  function test_lineEndSnapsLevelUnlessShifted() {
    subject.kind = "arrow"
    model.setProperty(0, "lax", 0.08)
    model.setProperty(0, "lay", 0.5)
    model.setProperty(0, "lbx", 0.92)
    model.setProperty(0, "lby", 0.5)
    ctl.selectedIndex = 0
    wait(10)
    var end = findChild(subject, "line-end-1")
    function world() {
      var n = model.get(0), e = subject.lineEnds
      return { ay: n.iy + e.ay * n.ih, by: n.iy + e.by * n.ih }
    }
    mousePress(end, 9, 9, Qt.LeftButton)
    mouseMove(end, 40, 15, 20, Qt.LeftButton)
    mouseRelease(end, 40, 15, Qt.LeftButton)
    fuzzyCompare(world().by, world().ay, 0.01)
    end = findChild(subject, "line-end-1")
    mousePress(end, 9, 9, Qt.LeftButton, Qt.ShiftModifier)
    // Qt 6.4's mouseMove (CI's Qt) takes no modifiers, so shift could not
    // be held through the move; there the move goes through the handle's
    // own aim, with the button really held.
    if (mouseMove.length >= 6) mouseMove(end, 40, 15, 20, Qt.LeftButton, Qt.ShiftModifier)
    else { verify(end.pressed, "the handle is held"); end.aim(40, 15, true) }
    mouseRelease(end, 40, 15, Qt.LeftButton, Qt.ShiftModifier)
    verify(world().by - world().ay > 4, "shift keeps the slope")
  }
  // Choosing the far end of a connector: a click picks the item, and neither
  // drags it nor starts typing in it.
  function test_linkTargetDoesNotDragOrEdit() {
    ctl.linkingFrom = 2
    mousePress(test, 140, 140, Qt.LeftButton)
    mouseMove(test, 200, 160, -1, Qt.LeftButton)
    mouseRelease(test, 200, 160, Qt.LeftButton)
    compare(model.get(0).ix, 100)
    compare(ctl.undoCount, 0)
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, -1)
  }
  function test_textureChangesLiveAndCulls() {
    var layer = findChild(subject, "item-texture")
    compare(layer.active, false)
    model.setProperty(0, "itexture", "grid")
    tryCompare(subject, "textureStyle", "grid")
    tryCompare(layer, "active", true)
    tryCompare(layer, "status", Loader.Ready)
    verify(layer.item !== null, "the texture component actually instantiated")
    verify(waitForRendering(subject))
    var textured = grabImage(subject)
    model.setProperty(0, "itexture", "plain")
    tryCompare(layer, "active", false)
    verify(waitForRendering(subject))
    verify(!textured.equals(grabImage(subject)))
    model.setProperty(0, "itexture", "hatch")
    ctl.culling = true
    ctl.camX = -2000
    tryCompare(layer, "active", false)
    ctl.camX = 0
    tryCompare(layer, "active", true)
    subject.kind = "image"
    tryCompare(layer, "active", false)
  }
  function test_imageDoesNotStartAnInvisibleEditor() {
    subject.kind = "image"
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, -1)
    compare(ctl.undoCount, 0)
    test_drag()
  }
  function test_drag() {
    mousePress(test, 140, 140, Qt.LeftButton)
    mouseMove(test, 200, 160, -1, Qt.LeftButton)
    mouseRelease(test, 200, 160, Qt.LeftButton)
    compare(model.get(0).ix, 160)
    compare(model.get(0).iy, 120)
    compare(ctl.undoCount, 1)
    compare(ctl.saveCount, 1)
  }
  function test_resize() {
    // The grip appears on hover: a synthetic press alone can arrive before
    // HoverHandler makes it visible, depending on the preceding test.
    var grip = findChild(subject, "node-resize")
    mouseMove(test, 272, 232)
    tryCompare(grip, "visible", true)
    mousePress(test, 272, 232, Qt.LeftButton)
    compare(grip.pressed, true)
    mouseMove(test, 312, 252, -1, Qt.LeftButton)
    mouseRelease(test, 312, 252, Qt.LeftButton)
    compare(model.get(0).iw, 220)
    compare(model.get(0).ih, 160)
    compare(ctl.undoCount, 1)
    compare(ctl.saveCount, 1)
  }
  function test_canceledGesture_data() {
    return [{ tag: "drag", area: "node-drag", x: 140, y: 140 },
            { tag: "resize", area: "node-resize", x: 272, y: 232 }]
  }
  function test_canceledGesture(data) {
    ctl.selectedIndex = 0
    wait(1)
    mousePress(test, data.x, data.y, Qt.LeftButton)
    mouseMove(test, data.x + 40, data.y + 20, -1, Qt.LeftButton)
    var area = findChild(subject, data.area)
    verify(area !== null)
    // Exercise Qt's cancellation signal directly; disabling a MouseArea does
    // not itself revoke an existing grab on the offscreen platform.
    area.canceled()
    compare(ctl.cancels, 1, "the cancellation signal cancels the controller transaction")
    compare(ctl.saveCount, 0, "cancellation does not commit")
    mouseRelease(test, data.x + 40, data.y + 20, Qt.LeftButton)
  }
  function test_pinnedPointer() {
    subject.ipinned = true
    mousePress(test, 140, 140, Qt.LeftButton)
    mouseMove(test, 200, 160, -1, Qt.LeftButton)
    mouseRelease(test, 200, 160, Qt.LeftButton)
    compare(ctl.selectedIndex, -1)
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(backgroundDoubleClicks, 1)
    ctl.showPinned = true
    mouseClick(test, 140, 140, Qt.LeftButton)
    compare(ctl.selectedIndex, 0)
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, -1)
    compare(model.get(0).ix, 100)
    compare(ctl.undoCount, 0)
  }
  function test_readOnly() {
    ctl.canEdit = false
    mousePress(test, 140, 140, Qt.LeftButton)
    mouseMove(test, 200, 160, -1, Qt.LeftButton)
    mouseRelease(test, 200, 160, Qt.LeftButton)
    compare(model.get(0).ix, 100)
    compare(model.get(0).iy, 100)
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, -1)
    compare(ctl.undoCount, 0)
  }
  function test_image() {
    subject.kind = "image"
    subject.isrc = "ok.png"
    verify(waitForRendering(subject))
    // Inside the frame, and actually decoded rather than left as a tinted box.
    tryVerify(function () { return grabImage(subject).pixel(90, 70) === Qt.rgba(1, 0, 0, 1) })
  }

  function test_missingImage() {
    subject.kind = "image"
    subject.isrc = "gone.png"
    verify(waitForRendering(subject))
    // The frame stays, so a board that lost its pictures still reads as a
    // board rather than as a hole.
    tryVerify(function () { return grabImage(subject).pixel(90, 70) === Qt.rgba(34/255, 34/255, 34/255, 1) })
  }

  function test_pictureWaitsForItsCheck() {
    tryVerify(function () { return findChild(subject, "picture-note") === null }, 1000, "ordinary notes have no picture label")
    ctl.pictureStates = { "slow.png": "waiting", "bomb.png": "carries compressed text" }
    subject.kind = "image"
    subject.isrc = "slow.png"
    var note = findChild(subject, "picture-note")
    compare(subject.pictureState, "waiting")
    verify(subject.pictureLoading, "a picture being checked counts as loading, so an export waits for it")
    verify(!note.visible, "and says nothing yet")
    subject.isrc = "bomb.png"
    verify(!subject.pictureLoading, "one refused has finished")
    verify(note.visible, "and says why it is not drawn")
    compare(note.text, "picture not shown\nbomb.png\ncarries compressed text")
    ctl.pictureStates = { "slow.png": "" }
    subject.isrc = "slow.png"
    tryVerify(function () { return !subject.pictureLoading }, 2000, "checked, it loads")
    verify(!note.visible)
    ctl.pictureStates = {}
  }

  function test_findMatchStandsOut() {
    ctl.findDimming = true
    ctl.findNeedle = "keep"
    model.set(0, {ix:100, iy:100, iw:180, ih:140, itext:"keep this one"})
    verify(waitForRendering(subject))
    compare(subject.opacity, 1, "a match stays at full strength")
    verify(subject.foundMatch)

    // What does not match recedes rather than disappearing, so the shape of
    // the board is still readable while searching.
    model.set(0, {ix:100, iy:100, iw:180, ih:140, itext:"something else"})
    verify(waitForRendering(subject))
    verify(!subject.foundMatch)
    verify(subject.opacity < 0.5 && subject.opacity > 0)

    ctl.findDimming = false
    verify(waitForRendering(subject))
    compare(subject.opacity, 1, "and everything comes back when the search ends")
  }

  // An item off the edge of the screen draws itself plain, whatever the board
  // says about it: it is not there to be looked at, and asking every item on a
  // large board to restyle itself for a mark nobody can see was most of what
  // marking one cost. What it must not do is lie once it comes back into view.
  function test_offScreenItemsStayPlain() {
    ctl.culling = true
    ctl.findDimming = true
    ctl.findNeedle = "keep"
    model.set(0, {ix: 40, iy: 40, iw: 180, ih: 140, itext: "keep this one"})
    verify(waitForRendering(subject))
    verify(subject.onScreen, "an item inside the viewport is live")
    verify(subject.foundMatch, "and answers the search")

    // Well past the right-hand edge of an 800-wide viewport.
    model.set(0, {ix: 4000, iy: 40, iw: 180, ih: 140, itext: "keep this one"})
    verify(!subject.onScreen, "an item beyond the viewport is not live")
    verify(!subject.foundMatch, "and does not restyle itself for a search")
    compare(subject.opacity, 1, "nor dim itself where nobody can see it")

    // The camera catches up with it, and it tells the truth again.
    ctl.camX = -3900
    verify(waitForRendering(subject))
    verify(subject.onScreen, "panning to it brings it back")
    verify(subject.foundMatch, "and the match reads as a match again")

    ctl.camX = 0
    ctl.findDimming = false
    ctl.culling = false
    model.set(0, {ix: 100, iy: 100, iw: 180, ih: 140, itext: ""})
    verify(waitForRendering(subject))
  }

  // The edges of the rule, where an off-by-one would show as an item going
  // plain while half of it is still on the screen.
  //
  // Asserted on the property rather than after waitForRendering: culling an
  // item that was already drawing plain changes nothing on screen, so there is
  // no frame to wait for and waiting for one fails.
  function test_cullingEdges() {
    ctl.culling = true

    // Hanging off the right edge by all but a sliver: still live.
    model.set(0, {ix: ctl.viewW - 4, iy: 40, iw: 180, ih: 140, itext: ""})
    verify(subject.onScreen, "an item overlapping the right edge is live")

    // Its trailing edge exactly on the left edge: past it, and out.
    model.set(0, {ix: -180, iy: 40, iw: 180, ih: 140, itext: ""})
    verify(!subject.onScreen, "an item flush against the left edge is out")

    // Zoom counts: the same world position is off screen zoomed in.
    model.set(0, {ix: 700, iy: 40, iw: 180, ih: 140, itext: ""})
    verify(subject.onScreen, "on screen at 1:1")
    ctl.zoom = 4
    verify(!subject.onScreen, "and off it once zoomed in")

    // As does the camera, which is what a pan moves.
    ctl.camX = -2500
    verify(subject.onScreen, "panning to it brings it back")
  }

  function test_paintedShapeFollowsTheme() {
    subject.kind = "ellipse"
    verify(waitForRendering(subject))
    compare(grabImage(subject).pixel(70, 50), Qt.rgba(34/255, 34/255, 34/255, 1))
    ctl.itemFill = "#ff00ff"
    tryVerify(function() { return grabImage(subject).pixel(70, 50) === Qt.rgba(1, 0, 1, 1) })
  }
  // The middle button used to press here: it selected the item and deleted it
  // on release, so a drag meant to move the view destroyed whatever it began
  // on. The item takes no part in it now — it does not consume it either, or
  // the board's pan would stop at the edge of every note.
  function test_middleButtonPassesThroughToWhatIsBehind() {
    mousePress(test, 140, 140, Qt.MiddleButton)
    mouseMove(test, 200, 160, -1, Qt.MiddleButton)
    mouseRelease(test, 200, 160, Qt.MiddleButton)

    compare(backgroundMiddlePresses, 1, "the layer behind the item got the press")
    compare(model.count, 1, "the item is still there")
    compare(model.get(0).ix, 100, "and did not move")
    compare(model.get(0).iy, 100)
    compare(model.get(0).iw, 180, "or resize")
    compare(model.get(0).ih, 140)
    compare(ctl.selectedIndex, -1, "nothing was selected")
    compare(ctl.editIndex, -1, "nothing was typed into")
    compare(ctl.undoCount, 0, "and there is nothing to undo")
    compare(ctl.saveCount, 0)
  }

  // Selected first, because that is the gesture that used to destroy what it
  // landed on: press, release, gone.
  function test_middleClickOnASelectedItemDoesNotDeleteIt() {
    mouseClick(test, 140, 140, Qt.LeftButton)
    compare(ctl.selectedIndex, 0, "selected the ordinary way")

    mouseClick(test, 140, 140, Qt.MiddleButton)
    compare(model.count, 1, "still one item")
    compare(ctl.selectedIndex, 0, "still selected")
    compare(backgroundMiddlePresses, 1, "and the button went past it")
  }

  // The note shows what it says; the editor shows how it was said. They are two
  // items, swapped on the caret, because the text being edited and the text
  // being looked at have to be the same string for the caret to land right.
  function test_aNoteShowsAndEditsLiteralText() {
    model.set(0, {ix:100, iy:100, iw:180, ih:140, itext:"# Head\npress `n` for *this*"})
    verify(waitForRendering(subject))

    compare(ctl.editIndex, -1, "not being typed in")
    compare(subject.previewText, "# Head\npress `n` for *this*")
    compare(findChild(subject, "note-text").textFormat, Text.PlainText)

    // Editing shows the source, marks and all, so what is typed is what is there.
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, 0, "now being typed in")
    compare(model.get(0).itext.indexOf("# Head"), 0, "the source still carries the marks")
    keyClick(Qt.Key_Escape)
  }

  // A paste into the editor arrives the way typing does, without the clipboard
  // helper's limit. Past the longest a note can be, the change is not kept:
  // the text goes back to what it was and the board says why. Up to the limit
  // is an ordinary edit.
  function test_aNoteStopsAtItsLimit() {
    var start = Store.MAX_NOTE_LENGTH - 2
    model.setProperty(0, "itext", "word ".repeat(start / 2).slice(0, start))
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, 0)
    var editor = findChild(subject, "note-editor")
    ctl.flashed = ""
    var saves = ctl.saveCount
    editor.insert(editor.length, "abc")
    tryCompare(editor, "length", start, 5000, "the editor goes back to what fitted")
    compare(model.get(0).itext.length, start, "the board never held the longer text")
    compare(ctl.saveCount, saves, "and nothing asked to save it")
    compare(ctl.flashed, "A note holds up to 1 MB of text")

    editor.insert(editor.length, "ab")
    compare(model.get(0).itext.length, Store.MAX_NOTE_LENGTH, "reaching the limit exactly is kept")
    keyClick(Qt.Key_Escape)
  }

  // Qt's own paste reads everything the clipboard's owner sends before the
  // note's limit can count it, and an owner that never stops sending takes the
  // shell's memory with it. The paste keys are taken from the editor and handed
  // to the controller, which reads the clipboard through the helper's limit.
  function test_pasteKeysGoThroughTheBoundedHelper_data() {
    return [
      { tag: "ctrl+v", key: Qt.Key_V, modifiers: Qt.ControlModifier },
      { tag: "shift+insert", key: Qt.Key_Insert, modifiers: Qt.ShiftModifier }
    ]
  }
  function test_pasteKeysGoThroughTheBoundedHelper(row) {
    putOnClipboard("from the clipboard")
    plainEditor.text = ""
    plainEditor.forceActiveFocus()
    keyClick(row.key, row.modifiers)
    compare(plainEditor.text, "from the clipboard", "a plain editor here pastes it, so a paste would show")

    model.setProperty(0, "itext", "note")
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, 0)
    var editor = findChild(subject, "note-editor")
    ctl.pasteAsks = 0
    ctl.pastedInto = null
    keyClick(row.key, row.modifiers)
    compare(editor.text, "note", "the editor did not paste for itself")
    compare(model.get(0).itext, "note", "and nothing reached the board")
    compare(ctl.pasteAsks, 1, "it asked the controller instead")
    verify(ctl.pastedInto === editor, "on its own behalf")
    verify(editor.takesPaste, "while it is being typed in")
    verify(editor.pasteLines, "keeping line breaks")
    compare(editor.pasteLimit, Store.MAX_NOTE_LENGTH, "up to the longest a note can be")

    ctl.canEdit = false
    keyClick(row.key, row.modifiers)
    compare(ctl.pasteAsks, 1, "a read-only editor does not ask")
    compare(editor.text, "note", "or paste")
    ctl.canEdit = true
    keyClick(Qt.Key_Escape)
    verify(!editor || !editor.takesPaste, "and once the caret has left, an answer arriving late is not taken")
    tryVerify(function () { return findChild(subject, "note-editor") === null }, 1000, "the editor goes")
    // A paste held the field it was asked for in a property, the way
    // BoardExchange holds pasteField; with the editor gone it holds nothing, so
    // an answer meant for it cannot land in the editor the note opens next.
    compare(ctl.pastedInto, null, "the field the paste was asked for is gone")
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    verify(findChild(subject, "note-editor") !== null, "the note opened again has an editor of its own")
    compare(ctl.pastedInto, null, "which the old paste does not reach")
    keyClick(Qt.Key_Escape)
  }

  function test_emptyNoteLoadsTextOnlyWhenNeeded() {
    tryVerify(function () { return findChild(subject, "note-text") === null })
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    var editor = findChild(subject, "note-editor")
    verify(editor && editor.activeFocus)
    editor.text = "draft"
    compare(subject.previewText, "draft")
    editor.text = ""
    verify(editor.activeFocus, "deleting the last character keeps the editor")
    ctl.flushCount = 0
    keyClick(Qt.Key_Escape)
    tryVerify(function () { return findChild(subject, "note-text") === null })
    verify(ctl.flushCount >= 1, "clearing an existing note is saved")
    model.setProperty(0, "itext", "restored")
    compare(findChild(subject, "note-text").text, "restored")
  }

  function test_longPreviewFollowsTheViewAndCaret() {
    var text = "a line of text\n".repeat(300)
    ctl.culling = true
    ctl.camX = -2000
    model.setProperty(0, "itext", text)
    tryVerify(function () { return findChild(subject, "note-text") === null })
    ctl.camX = 0
    var shown = findChild(subject, "note-text")
    verify(shown.text !== "" && text.indexOf(shown.text) === 0 && shown.contentHeight > shown.height)
    var preview = shown.text
    ctl.editIndex = 0
    var editor = findChild(subject, "note-editor")
    compare(editor.text, text)
    function caretVisible() {
      var r = editor.cursorRectangle
      var y = editor.mapToItem(shown, 0, r.y).y
      return y >= -1 && y + r.height <= shown.height + 1
    }
    tryVerify(caretVisible)
    editor.cursorPosition = 0
    tryVerify(caretVisible)
    ctl.camX = -2000
    editor.cursorPosition = text.length
    tryVerify(caretVisible)
    verify(editor.activeFocus)
    ctl.editIndex = -1
    tryVerify(function () { return findChild(subject, "note-text") === null })
    ctl.culling = false
    compare(findChild(subject, "note-text").text, preview, "export includes the preview")
    compare(model.get(0).itext, text)
  }

  // Every item on screen counts towards what the pane draws, once, and past
  // the budget they all draw less. Nothing is left counted when they go.
  function test_drawingStaysWithinTheBudget() {
    var full = findChild(subject, "note-text")
    model.setProperty(0, "itext", "word ".repeat(2000))
    var one = ctl.drawing.letters
    verify(one > 0 && one <= Store.NOTE_PREVIEW_LIMIT, one)
    model.setProperty(0, "itexture", "dots")
    var strokes = ctl.drawing.strokes
    verify(strokes > 50, strokes)
    compare(ctl.drawing.strokeStep, 0)
    var before = findChild(subject, "note-text").text.length
    ctl.drawing.weigh(Store.STROKE_BUDGET * 3, Store.LETTER_BUDGET * 3)
    verify(ctl.drawing.strokeStep > 0 && ctl.drawing.letterStep > 0, "at once")
    var less = findChild(subject, "note-text").text.length
    verify(less < before && less > 0, before + " to " + less)
    ctl.drawing.weigh(-Store.STROKE_BUDGET * 3, -Store.LETTER_BUDGET * 3)
    verify(ctl.drawing.strokeStep > 0, "more waits for the change to finish")
    tryCompare(ctl.drawing, "strokeStep", 0)
    compare(findChild(subject, "note-text").text.length, before)
    // At the edge of the budget one note coming and going changes nothing.
    var edge = Store.STROKE_BUDGET - ctl.drawing.strokes
    ctl.drawing.weigh(edge + 100, 0)
    var step = ctl.drawing.strokeStep
    verify(step > 0)
    ctl.drawing.weigh(-200, 0)
    wait(20)
    compare(ctl.drawing.strokeStep, step)
    ctl.drawing.weigh(100 - edge, 0)
    tryCompare(ctl.drawing, "strokeStep", 0)
    ctl.culling = true
    ctl.camX = -5000
    compare([ctl.drawing.strokes, ctl.drawing.letters], [0, 0], "nothing is counted off screen")
    ctl.camX = 0
    ctl.culling = false
    compare([ctl.drawing.strokes, ctl.drawing.letters], [strokes, one])
    subject.kind = "dashed-line"
    compare([ctl.drawing.letters, ctl.drawing.strokes], [0, Store.strokeCount("dashed-line", "dots", 180, 140, 2)])
    subject.kind = "note"
  }

  // An editor that comes back after a reload has the caret where it was.
  function test_caretComesBack() {
    model.setProperty(0, "itext", "from the board")
    ctl.resumeCaret = 4
    ctl.editIndex = 0
    compare(findChild(subject, "note-editor").cursorPosition, 4)
    compare(ctl.caretAt, 4)
    ctl.editIndex = -1
    ctl.resumeCaret = 400
    ctl.editIndex = 0
    compare(findChild(subject, "note-editor").cursorPosition, 14, "or at the end of what is left")
    ctl.editIndex = -1
    ctl.resumeCaret = -1
  }

  // The editor gives a no-break space back as a space and a line separator as
  // a new line. Opening a note and leaving it changes neither, typing does.
  function test_openingANoteDoesNotRewriteIt() {
    var text = "20\u00a0000\u2028two\ttabs"
    model.setProperty(0, "itext", text)
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(findChild(subject, "note-editor").text, "20 000\ntwo\ttabs")
    keyClick(Qt.Key_Escape)
    compare(model.get(0).itext, text)
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    keyClick(Qt.Key_A)
    compare(model.get(0).itext, "20 000\ntwo\ttabsa")
    keyClick(Qt.Key_Backspace)
    compare(model.get(0).itext, "20 000\ntwo\ttabs", "back to what was handed over is still a change")
    keyClick(Qt.Key_Escape)
  }

  function test_aLineOfTabsIsNotOpenedInTheEditor() {
    model.setProperty(0, "itext", "\t".repeat(Store.MAX_PARAGRAPH_TABS + 1))
    ctl.flashed = ""
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, -1)
    compare(ctl.flashed, "Too many tabs on one line to edit here")
  }

  // A long stretch with no space in it is wrapped anywhere, by the note and by
  // its editor: looking for a word boundary in it took time growing with the
  // square of its length, long enough on the desktop for the compositor to
  // offer to kill the shell. Ordinary text still wraps at words.
  function test_aLongUnbrokenStretchWrapsAnywhere() {
    model.setProperty(0, "itext", "a few words")
    var shown = findChild(subject, "note-text")
    compare(shown.wrapMode, Text.Wrap)
    model.setProperty(0, "itext", "see " + "x".repeat(Store.LONG_RUN))
    compare(shown.wrapMode, Text.WrapAnywhere)
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, 0)
    compare(findChild(subject, "note-editor").wrapMode, TextEdit.WrapAnywhere, "and so does its editor")
    keyClick(Qt.Key_Escape)
  }

  // The editor exists while the caret is in the note and not otherwise, rather
  // than one per item on the board for a note nobody opened. Its going must
  // never read as an edit.
  function test_theEditorHoldsTheNoteOnlyWhileEditing() {
    model.setProperty(0, "itext", "from the board")
    compare(findChild(subject, "note-editor"), null, "a note nobody has opened has no editor")
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    var editor = findChild(subject, "note-editor")
    compare(editor.text, "from the board", "it is handed the note when the caret arrives")
    verify(editor.activeFocus, "with the caret in it")
    keyClick("!")
    compare(model.get(0).itext, "from the board!")
    var saves = ctl.saveCount
    keyClick(Qt.Key_Escape)
    tryVerify(function () { return findChild(subject, "note-editor") === null }, 1000, "and goes when the caret leaves")
    compare(model.get(0).itext, "from the board!", "without the note losing what was typed")
    compare(ctl.saveCount, saves, "or anything asking to save an empty note")
  }

  // Selecting another item ends editing without Escape and without the caret
  // leaving first; the editor goes, and what was typed is flushed.
  function test_editingEndedElsewhereSaves() {
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    keyClick(Qt.Key_A)
    ctl.flushCount = 0
    ctl.editIndex = -1
    tryVerify(function () { return findChild(subject, "note-editor") === null }, 1000, "the editor goes")
    compare(model.get(0).itext, "a")
    verify(ctl.flushCount >= 1, "what was typed is flushed")
  }

  // A delegate the model is taking down has index -1, the same as editIndex and
  // selectedIndex with nothing edited or selected. It is neither: taken for
  // the note being edited, every note on a board being reloaded handed its
  // whole text to the editor to lay out (56s for tests/hostile.js's
  // notes-newlines).
  function test_aNoteOnItsWayOutIsNotBeingEdited() {
    model.setProperty(0, "itext", "a long note")
    subject.index = -1
    try {
      verify(!subject.editing, "not the note being edited")
      verify(!subject.cursor, "nor the selected one")
      compare(findChild(subject, "note-editor"), null, "and it has no editor")
    } finally { subject.index = 0 }
  }

  // Typing replaces the binding that filled the editor, so what it holds and
  // what the board holds can part company. Undo changes the board; the note on
  // screen follows it, and the editor has to as well the next time it is opened.
  function test_theEditorTakesTheBoardsVersionBack() {
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    keyClick(Qt.Key_A)
    compare(model.get(0).itext, "a")
    keyClick(Qt.Key_Escape)

    // Something else changes the item — an undo does exactly this.
    model.setProperty(0, "itext", "from the board")
    verify(waitForRendering(subject))
    verify(subject.previewText.indexOf("from the board") >= 0, "the note shows it: " + subject.previewText)

    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, 0)
    compare(findChild(subject, "note-editor").text, "from the board",
            "and so does the editor, rather than what was typed before")
    keyClick(Qt.Key_Escape)
  }

  // Exercise the real Qt renderer: foreign tags and formatting stay literal.
  function test_maximumBoardPreviewsStayLiteral() {
    var text = "[accent]".repeat(500), rows = []
    for (var i = 0; i < Store.MAX_ITEMS; i++)
      rows.push({id: i + 1, kind: "note", text: text})
    var serialized = JSON.stringify({items: rows, links: []})
    verify(serialized.length < Store.MAX_BOARD_BYTES)
    compare(Store.boardLimit(Store.parseJson(serialized)), "")
    var start = Date.now(), total = 0
    for (var i = 0; i < rows.length; i++) {
      var preview = Store.notePreview(rows[i].text)
      compare(preview, text)
      total += preview.length
    }
    var elapsed = Date.now() - start
    compare(total, 20000000)
    console.log("5000 hostile plain-text previews:", elapsed, "ms")
    // Wide regression budget; this checks preview preparation, not scene layout.
    verify(elapsed < 3000, "preview preparation must not rescan malformed spans")
  }

  function test_aHostileNoteCannotTakeTheBoardDown_data() {
    return [
      { tag: "tags", text: "<b>x</b><img src='/etc/passwd'><a href='http://x'>y</a>" },
      { tag: "unclosed spans", text: "[accent]".repeat(500) },
      { tag: "entities", text: "&lt;b&gt;&amp;&#60;script&#62;" },
      { tag: "quotes in a span", text: '[accent]a" onload="x[/]' },
      { tag: "deep nesting", text: "DEEPNEST" },
      { tag: "a very long note", text: "LONGNOTE" },
      { tag: "lone marks", text: "* _ ` [accent] [/] # " }
    ]
  }

  function test_aHostileNoteCannotTakeTheBoardDown(row) {
    var text = row.text
    if (text === "DEEPNEST") {
      text = ""
      for (var d = 0; d < 2000; d++) text += "[accent]"
      text += "x"
      for (var e = 0; e < 2000; e++) text += "[/]"
    } else if (text === "LONGNOTE") {
      text = ""
      for (var n = 0; n < 4000; n++) text += "[urgent]word[/] *bold* `key` "
    }

    model.set(0, {ix:100, iy:100, iw:180, ih:140, itext:text})
    verify(waitForRendering(subject), row.tag + ": the board is still drawing")

    var drawn = findChild(subject, "note-text").text
    verify(typeof drawn === "string" && drawn.length > 0, row.tag + ": it rendered something")

    compare(drawn, Store.notePreview(text, Store.previewLimit(180, 140, ctl.theme.fontSubtitle)))
    if (drawn.length < text.length) verify(findChild(subject, "note-text").contentHeight > findChild(subject, "note-text").height,
      row.tag + ": what is left out would not have shown")
    compare(findChild(subject, "note-text").textFormat, Text.PlainText)
    compare(model.get(0).itext, text, "rendering preserves stored content")
    // And the board is still working afterwards, which is the whole claim.
    model.set(0, {ix:100, iy:100, iw:180, ih:140, itext:"after"})
    verify(waitForRendering(subject))
    compare(findChild(subject, "note-text").text, "after", row.tag + ": the next note draws normally")
  }

  function test_edit() {
    mouseDoubleClickSequence(test, 140, 140, Qt.LeftButton)
    compare(ctl.editIndex, 0)
    keyClick(Qt.Key_A)
    compare(model.get(0).itext, "a")
    ctl.flushCount = 0
    keyClick(Qt.Key_S, Qt.ControlModifier)
    compare(ctl.flushCount, 1)
    keyClick(Qt.Key_Escape)
    compare(ctl.editIndex, -1)
  }
}
