import QtQuick
import QtTest
import "../../kit/Theme" as Kit
import "../.."
import "../../BoardStore.js" as Store

// The middle button, on the whole canvas rather than on one component.
//
// The Node suite next door can say what a single item does with a press. It
// cannot say what happens to one the item does not take, and that is the whole
// question here: a middle drag has to reach the camera whatever it starts on,
// and a middle press has to reach nothing else on the way. So this mounts the
// real Board — grid, items, marquee, panels, header and all — against a stand
// in controller, and drives it with a pointer.
//
// The stub is written out rather than instantiated for the reason tst_layout
// gives: Theme.qml reads Omarchy's own singletons, and this suite runs where
// there is only Qt.
TestCase {
  id: test
  name: "CanvasPointer"
  when: windowShown
  visible: true
  width: 800
  height: 600

  PaneStub {
    id: ctl
    viewW: test.width
    viewH: test.height
  }

  // Sized rather than anchored, so a test can shrink it to the window a small
  // screen gives the board.
  Board {
    id: surface
    ctl: ctl
    width: test.width
    height: test.height
  }

  function test_escapeCancelsOnlyThePointerGesture() {
    surface.focusKeys()
    ctl.beginPointerEdit()
    var before = ctl.backs
    keyClick(Qt.Key_Escape)
    compare(ctl.pointerEdit, null, "Escape cancels the active gesture")
    compare(ctl.backs, before, "the same Escape does not dismiss the board")
    keyClick(Qt.Key_Escape)
    compare(ctl.backs, before + 1, "a subsequent Escape resumes normal navigation")
  }

  // A note, a shape pinned as a background and a picture, and a camera at rest.
  // They sit well below the header, so a press on one is a press on the canvas
  // rather than on the chrome.
  function init() {
    ctl.items.clear()
    ctl.links.clear()
    ctl.items.append({ iid: 1, kind: "note", ix: 100, iy: 200, iw: 200, ih: 150,
                       itint: "foreground", itexture: "plain", itext: "hello", ipinned: false, isrc: "" })
    ctl.items.append({ iid: 2, kind: "rect", ix: 420, iy: 200, iw: 200, ih: 150,
                       itint: "foreground", itexture: "plain", itext: "", ipinned: true, isrc: "" })
    ctl.items.append({ iid: 3, kind: "image", ix: 100, iy: 400, iw: 160, ih: 120,
                       itint: "foreground", itexture: "plain", itext: "", ipinned: false, isrc: "red.png" })
    ctl.camX = 0
    ctl.camY = 0
    ctl.zoom = 1
    ctl.canvasPattern = "Dots"
    ctl.showGrid = true
    ctl.theme.dotColor = "#202020"
    ctl.selectedIndex = -1
    ctl.editIndex = -1
    ctl.showPinned = false
    ctl.helpVisible = false
    ctl.paletteVisible = false
    ctl.paletteGroup = ""
    ctl.paletteQuery = ""
    ctl.library.showing = false
    ctl.menuVisible = false
    ctl.undoCount = 0
    ctl.saveCount = 0
    ctl.removeCount = 0
    ctl.actionsOpened = 0
    ctl.markedRect = null
    ctl.statusText = ""
    ctl.failureText = ""
    ctl.linkingFrom = -1
    ctl.linkOutcome = "none"
    ctl.conflictVisible = false
    ctl.saveError = ""
    ctl.library.trashIndexError = ""
    ctl.diskChanged = false
    ctl.damaged = false
    ctl.arranging = false
    ctl.leaveWarned = false
    ctl.saveMark = "saved"
    ctl.theme.fontBody = 12
    // The header and its line are the kit's, so they take their size from it.
    Kit.ThemeSource.apply({ shellText: "" })
    surface.width = test.width
    surface.height = test.height
    wait(0)
  }

  // A point inside the first item, in screen coordinates.
  function onTheNote() {
    return [ctl.toScreenX(ctl.items.get(0).ix + 60), ctl.toScreenY(ctl.items.get(0).iy + 60)]
  }

  function drag(button, x, y, dx, dy) {
    mousePress(surface, x, y, button)
    // Two steps rather than one: a single move is enough to pan, and a gesture
    // that arrives in pieces is the one a hand actually makes.
    mouseMove(surface, x + dx / 2, y + dy / 2, -1, button)
    mouseMove(surface, x + dx, y + dy, -1, button)
    mouseRelease(surface, x + dx, y + dy, button)
  }

  function geometry() {
    var out = []
    for (var i = 0; i < ctl.items.count; i++) {
      var n = ctl.items.get(i)
      out.push([n.ix, n.iy, n.iw, n.ih, n.itext])
    }
    return JSON.stringify(out)
  }

  // ------------------------------------------------------------------ panning

  // The connectors' id index is kept between paints, and rebuilt when rows
  // move, go or arrive.
  function test_groupBackspaceKeepsTypingAndReturnsWhenEmpty() {
    ctl.paletteGroup = "canvas"
    ctl.paletteVisible = true
    var field = findChild(surface, "command-query")
    tryCompare(field, "activeFocus", true)
    keyClick("I")
    keyClick("n")
    keyClick("k")
    compare(ctl.paletteQuery, "Ink")
    keyClick(Qt.Key_Backspace)
    compare(ctl.paletteQuery, "In")
    compare(ctl.paletteGroup, "canvas")
    keyClick(Qt.Key_Backspace)
    keyClick(Qt.Key_Backspace)
    compare(ctl.paletteQuery, "")
    keyClick(Qt.Key_Backspace)
    compare(ctl.paletteGroup, "")
    verify(ctl.paletteVisible)
    keyClick(Qt.Key_Escape)
    verify(!ctl.paletteVisible)
  }

  function test_connectorIndexFollowsModelRows() {
    // Keep an actual connector on screen. An empty layer defers its index
    // until the first connector or preview (covered in tst_links).
    ctl.links.append({ lfrom: 1, lto: 3, llabel: "" })
    surface.repaintLinks()
    tryCompare(surface, "linkIndexDirty", false)
    compare(surface.linkIndex[1], 0)
    ctl.items.move(0, 2, 1)
    tryCompare(surface, "linkIndexDirty", false)
    compare(surface.linkIndex[1], 2)
    ctl.items.remove(0)
    tryCompare(surface, "linkIndexDirty", false)
    compare(surface.linkIndex[1], 1)
    compare(surface.linkIndex[2], undefined)
    ctl.items.append({ iid: 9, kind: "rect", ix: 600, iy: 200, iw: 100, ih: 100,
      itint: "foreground", itexture: "plain", itext: "", ipinned: false, isrc: "" })
    tryCompare(surface, "linkIndexDirty", false)
    compare(surface.linkIndex[9], 2)
    compare(surface.pickConnector(190, 375), { from: 1, to: 3 })
  }

  // The displacement is the pointer's, in screen pixels, wherever it started.
  function test_middleDragPansFromAnywhere_data() {
    return [
      { tag: "bare canvas", where: "canvas" },
      { tag: "a note", where: "item" },
      { tag: "a picture", where: "image" },
      { tag: "a pinned background", where: "pinned" },
      // And the same background while backgrounds are the thing being worked
      // on, where its own pointer handling is live rather than stepped aside.
      { tag: "a background in backgrounds mode", where: "pinnedMode" },
      { tag: "the resize grip", where: "grip" }
    ]
  }

  function test_middleDragPansFromAnywhere(row) {
    // The grip only exists on an item that is selected or hovered, so that row
    // selects one first — which is also when a hand would be near it.
    if (row.where === "grip") ctl.selectOnly(0)
    if (row.where === "pinnedMode") { ctl.showPinned = true; wait(0) }
    var was = ctl.selectedIndex
    var at = row.where === "canvas" ? [700, 520]
      : row.where === "item" ? onTheNote()
      : row.where === "image" ? [ctl.toScreenX(180), ctl.toScreenY(460)]
      : row.where === "pinned" || row.where === "pinnedMode"
        ? [ctl.toScreenX(480), ctl.toScreenY(260)]
      : [ctl.toScreenX(ctl.items.get(0).ix + ctl.items.get(0).iw - 8),
         ctl.toScreenY(ctl.items.get(0).iy + ctl.items.get(0).ih - 8)]
    var before = geometry()

    drag(Qt.MiddleButton, at[0], at[1], 60, -40)

    compare(ctl.camX, 60, "the camera followed the pointer across")
    compare(ctl.camY, -40, "and down")
    compare(geometry(), before, "and nothing on the board moved or resized")
    compare(ctl.selectedIndex, was, "nor did the selection change on the way")
    compare(ctl.editIndex, -1, "nor typed into")
    compare(ctl.undoCount, 0, "a pan is not a board edit")
    compare(ctl.saveCount, 0, "so there is nothing to save")
    compare(ctl.removeCount, 0, "and nothing was deleted")
  }

  // Screen pixels, not world units. Measured inside an item this would be
  // divided by the zoom, which is a board that runs away from the pointer.
  function test_panFollowsTheScreenAtAnyZoom_data() {
    return [{ tag: "25%", zoom: 0.25 }, { tag: "100%", zoom: 1 },
            { tag: "200%", zoom: 2 }, { tag: "400%", zoom: 4 }]
  }

  function test_panFollowsTheScreenAtAnyZoom(row) {
    // The camera is put where the note's corner lands at a fixed spot on the
    // screen, so the same press is on the note at 25% as at 400%. A note is
    // 200x150, which is 50x37 on screen at the smallest of these.
    ctl.zoom = row.zoom
    ctl.camX = 250 - ctl.items.get(0).ix * row.zoom
    ctl.camY = 300 - ctl.items.get(0).iy * row.zoom
    wait(0)
    var at = [270, 320]
    verify(at[1] > surface.headerHeight, "clear of the header at " + row.tag)
    var fromX = ctl.camX, fromY = ctl.camY

    drag(Qt.MiddleButton, at[0], at[1], 48, 32)

    compare(ctl.camX - fromX, 48, "the same screen displacement at " + row.tag)
    compare(ctl.camY - fromY, 32, "in both directions")
    compare(ctl.zoom, row.zoom, "and the zoom is not what a pan changes")
  }

  // The gesture that used to delete what it landed on. It now does nothing at
  // all, on an item or off one.
  function test_middleClickWithoutMovementDoesNothing_data() {
    return [{ tag: "on a note", where: "item" }, { tag: "on bare canvas", where: "canvas" }]
  }

  function test_middleClickWithoutMovementDoesNothing(row) {
    ctl.selectOnly(1)
    var at = row.where === "item" ? onTheNote() : [700, 520]
    var before = geometry()

    mouseClick(surface, at[0], at[1], Qt.MiddleButton)

    compare(ctl.items.count, 3, "the item is still there")
    compare(geometry(), before, "unchanged")
    compare(ctl.camX, 0, "the camera did not move either")
    compare(ctl.camY, 0)
    compare(ctl.selectedIndex, 1, "the selection is where it was")
    compare(ctl.editIndex, -1, "nothing is being typed in")
    compare(ctl.undoCount, 0, "and there is nothing to undo")
    compare(ctl.saveCount, 0)
    compare(ctl.removeCount, 0)
  }

  // A note being typed in has an editor under the pointer, and on this
  // platform the middle button pastes the primary selection into one. The
  // press never reaches it: the pan takes it first, which is visible here as
  // the camera moving while the text stays as it was.
  function test_middleDragOverAnEditorPansInsteadOfPasting() {
    ctl.selectOnly(0)
    ctl.editSelected()
    wait(0)
    compare(ctl.editIndex, 0, "the note is being typed in")
    var at = onTheNote()

    drag(Qt.MiddleButton, at[0], at[1], 35, 25)

    compare(ctl.camX, 35, "the board moved")
    compare(ctl.camY, 25)
    compare(ctl.items.get(0).itext, "hello", "and nothing was pasted into the note")
    compare(ctl.editIndex, 0, "which is still being typed in")
    compare(ctl.saveCount, 0, "and was not written to")
  }

  // ------------------------------------------------------- what still works

  function test_leftDragStillMovesAnItem() {
    var at = onTheNote()
    drag(Qt.LeftButton, at[0], at[1], 40, 20)
    compare(ctl.selectedIndex, 0, "pressing on it selects it")
    compare(ctl.items.get(0).ix, 140, "and dragging moves it")
    compare(ctl.items.get(0).iy, 220)
    compare(ctl.undoCount, 1, "once, for the whole drag")
    compare(ctl.camX, 0, "and the camera stayed put")
    compare(ctl.camY, 0)
  }

  function test_leftDragOnCanvasStillSweeps() {
    drag(Qt.LeftButton, 660, 450, 80, 60)
    verify(ctl.markedRect !== null, "a rectangle was swept")
    compare(ctl.camX, 0, "and the camera did not move")
  }

  function test_resizeGripStillResizes() {
    ctl.selectOnly(0)
    wait(0)
    var n = ctl.items.get(0)
    drag(Qt.LeftButton, ctl.toScreenX(n.ix + n.iw - 8), ctl.toScreenY(n.iy + n.ih - 8), 40, 30)
    compare(ctl.items.get(0).iw, 240, "wider")
    compare(ctl.items.get(0).ih, 180, "and taller")
    compare(ctl.camX, 0, "without moving the camera")
  }

  function test_rightButtonIsUnchanged() {
    drag(Qt.RightButton, 700, 520, 50, 50)
    compare(ctl.camX, 50, "a right drag still pans")
    compare(ctl.camY, 50)
    compare(ctl.actionsOpened, 0, "and a drag is not a click")

    ctl.camX = 0
    ctl.camY = 0
    mouseClick(surface, 700, 520, Qt.RightButton)
    compare(ctl.actionsOpened, 1, "a right click still asks what can be done")
    compare(ctl.camX, 0, "without panning")
  }

  function test_wheelStillZoomsAtThePointer() {
    var at = onTheNote()
    var worldX = ctl.toWorldX(at[0])
    mouseWheel(surface, at[0], at[1], 120, 0)
    compare(ctl.zoom, 1, "a horizontal-only wheel event does not zoom out")
    mouseWheel(surface, at[0], at[1], 0, 120)
    verify(ctl.zoom > 1, "the wheel still zooms over an item")
    fuzzyCompare(ctl.toWorldX(at[0]), worldX, 0.5, "and keeps the point under the pointer")
  }

  function test_doubleClickOnCanvasStillLeavesANote() {
    mouseDoubleClickSequence(surface, 700, 520, Qt.LeftButton)
    compare(ctl.items.count, 4, "a new note")
  }

  // Two middle clicks in the same place, inside the interval that makes a
  // double click. A hand checking that a middle click does nothing does this
  // by accident, and on bare canvas a double click is how a note is made —
  // so the two together are the way the middle button could still reach
  // something it has no business reaching.
  function test_aMiddleDoubleClickLeavesNothingBehind_data() {
    return [
      { tag: "on bare canvas", x: 700, y: 520 },
      { tag: "on a note", x: -1, y: -1 }
    ]
  }

  function test_aMiddleDoubleClickLeavesNothingBehind(row) {
    var at = row.x < 0 ? onTheNote() : [row.x, row.y]
    var before = geometry()
    mouseDoubleClickSequence(surface, at[0], at[1], Qt.MiddleButton)
    compare(ctl.items.count, 3, "nothing was added " + row.tag)
    compare(geometry(), before, "and nothing already there changed")
    compare(ctl.editIndex, -1, "nothing was opened for typing")
    compare(ctl.undoCount, 0, "and there is nothing to undo")
  }

  // The gesture leaves the caret where it was: panning past a note being typed
  // in must not end the editing it crossed, or take the keyboard with it.
  function test_typingStillWorksAfterPanningOverTheEditor() {
    ctl.selectOnly(0)
    ctl.editSelected()
    wait(0)
    var at = onTheNote()
    drag(Qt.MiddleButton, at[0], at[1], 40, 30)
    compare(ctl.camX, 40, "the board moved")
    compare(ctl.editIndex, 0, "and the note is still being typed in")

    keyClick(Qt.Key_Z)
    compare(ctl.items.get(0).itext, "helloz", "and the keyboard still reaches it")
  }

  // The windowed mode is a smaller surface, not a different one. This is the
  // size, not the window: what the compositor does with a real toplevel is
  // checked by hand, and docs/usability-checklist.md says how.
  function test_theSameGesturesAtAWindowedSize() {
    surface.width = 520
    surface.height = 380
    wait(0)
    var at = onTheNote()
    verify(at[1] > surface.headerHeight && at[1] < surface.height, "the note is on screen")

    drag(Qt.MiddleButton, at[0], at[1], 40, 25)
    compare(ctl.camX, 40, "a middle drag still pans")
    compare(ctl.camY, 25)
    compare(ctl.selectedIndex, -1, "without touching the selection")

    var was = ctl.items.get(0).ix
    at = onTheNote()
    drag(Qt.LeftButton, at[0], at[1], 30, 0)
    compare(ctl.items.get(0).ix, was + 30, "and a left drag still moves an item")

    at = onTheNote()
    mouseWheel(surface, at[0], at[1], 0, 120)
    verify(ctl.zoom > 1, "and the wheel still zooms")
  }

  // ------------------------------------------------- the chrome owns itself

  // The pan surface is below the header and the panels. They are not the
  // canvas, and dragging on one should not slide the board about behind it.
  function test_chromeDoesNotPanTheBoard_data() {
    return [
      { tag: "the header", open: "", x: 400, y: 30 },
      { tag: "the command panel", open: "palette", x: 400, y: 120 },
      { tag: "the conflict panel", open: "conflict", x: 400, y: 120 },
      { tag: "the browser", open: "browser", x: 400, y: 300 },
      { tag: "the help panel", open: "help", x: 400, y: 300 }
    ]
  }

  // ------------------------------------------------ what the line says

  // The line under the header is where the connector gesture explains itself,
  // and it is written from the controller's reading of the board rather than
  // from a second guess at it.
  function test_theStatusLineSaysWhatTheGestureWillDo_data() {
    return [
      { tag: "nothing chosen yet", outcome: "none", says: "pick the other end" },
      { tag: "a fresh pair", outcome: "create", says: "connects these two" },
      { tag: "one runs the other way", outcome: "reverse", says: "turns this connector round" },
      { tag: "one runs this way", outcome: "remove", says: "removes this connector" }
    ]
  }

  function test_theStatusLineSaysWhatTheGestureWillDo(row) {
    ctl.linkingFrom = 1
    ctl.linkOutcome = row.outcome
    wait(0)
    var line = findChild(surface, "board-status")
    verify(line !== null, "the board says things somewhere")
    verify(line.visible, "and is saying one now")
    var plain = line.text.replace(/<[^>]*>/g, "")
    verify(plain.indexOf(row.says) >= 0, "it says '" + row.says + "', not: " + plain)
    verify(plain.indexOf("esc") >= 0, "and how to get out of it")
  }

  function test_theLineSaysWhatZWillDo_data() {
    return [
      { tag: "nothing chosen yet", outcome: "none", says: "pick a shape or an arrow" },
      { tag: "two shapes", outcome: "join", says: "joins these two with an arrow" },
      { tag: "a shape and an arrow", outcome: "attach", says: "glues the arrow to this" },
      { tag: "the same shape", outcome: "beside", says: "puts a glued arrow beside it" },
      { tag: "glued there already", outcome: "already", says: "glued here already" }
    ]
  }

  function test_theLineSaysWhatZWillDo(row) {
    ctl.gluingFrom = 1
    ctl.glueOutcome = row.outcome
    wait(0)
    var plain = findChild(surface, "board-status").text.replace(/<[^>]*>/g, "")
    verify(plain.indexOf(row.says) >= 0, "it says '" + row.says + "', not: " + plain)
    verify(plain.indexOf("esc") >= 0, "and how to get out of it")
    ctl.gluingFrom = -1
    ctl.glueOutcome = "none"
  }

  // Holding ctrl puts ctrl's chords in the bar, and letting go puts the
  // board's own keys back. (A chord while it is held cannot be tested here:
  // QtTest presses and lets go of the modifier itself around the key.)
  function test_holdingCtrlShowsWhatCtrlDoes() {
    surface.focusKeys()
    wait(0)
    var line = findChild(surface, "board-hints")
    verify(line.Accessible.name.indexOf("q note") === 0, "the board's keys first: " + line.Accessible.name)
    keyPress(Qt.Key_Control, Qt.ControlModifier)
    verify(line.Accessible.name.indexOf("z undo") === 0, "ctrl's while it is held: " + line.Accessible.name)
    verify(findChild(surface, "hint-ctrl").visible, "and says they are ctrl's")
    keyRelease(Qt.Key_Control, Qt.NoModifier)
    verify(line.Accessible.name.indexOf("q note") === 0, "and the board's again once it is let go")
  }

  // The icons in the header are buttons: a click does what the key does, and
  // the pointer resting on one says what that is.
  function test_aHintIconIsClickable() {
    surface.width = 1400
    wait(0)
    ctl.hintsRun = []
    for (const word of ["note", "find", "keys", "close"]) {
      const button = findChild(surface, "hint-" + word)
      verify(button && button.visible, word + " is on the line")
      verify(button.clickable, word + " takes a click")
      verify(button.tip !== "", word + " says what it does")
      button.tooltip.delay = 0
      button.tooltip.open()
      tryVerify(function () { return button.tooltip.visible }, 500, word + " tooltip opens")
      verify(button.tooltip.y >= button.height, word + " tooltip opens below the header bar")
      button.tooltip.close()
      button.tooltip.delay = 400
      mouseClick(button)
    }
    compare(ctl.hintsRun, ["note", "find", "keys", "close"], "each click ran its own key's command")
  }

  // A flash says what just happened; the connector line says what is about to.
  // They shared one line and the flash won, so removing a connector and then
  // starting another gesture inside the two and a half seconds the message
  // lasts left "connector removed" on screen where the next outcome belonged —
  // the line promising the wrong thing, which is the one failure the outcome
  // line exists to prevent.
  function test_anActiveConnectorOutranksAStaleMessage_data() {
    return [
      { tag: "after a duplicate", said: "Duplicated", outcome: "create", says: "connects these two" },
      { tag: "after a removal", said: "connector removed · u to undo", outcome: "reverse",
        says: "turns this connector round" },
      { tag: "after a delete", said: "deleted · u to undo", outcome: "remove",
        says: "removes this connector" },
      { tag: "with no far end yet", said: "3 marked", outcome: "none", says: "pick the other end" }
    ]
  }

  function test_anActiveConnectorOutranksAStaleMessage(row) {
    // statusText only: what arrives here is an acknowledgement. A failure that
    // reached the same property would be covered by this very rule, which is
    // what test_aFailureIsVisibleThroughWhateverIsBeingDone is about.
    ctl.statusText = row.said
    ctl.linkingFrom = 1
    ctl.linkOutcome = row.outcome
    wait(0)

    var plain = findChild(surface, "board-status").text.replace(/<[^>]*>/g, "")
    verify(plain.indexOf(row.says) >= 0, "says '" + row.says + "', not: " + plain)
    verify(plain.indexOf(row.said) < 0, "and not the message that had just faded in: " + plain)
  }

  // And the message is still there to read once the gesture is over, rather
  // than being thrown away to make room — until its own timer clears it.
  function test_finishingTheGestureGivesTheMessageTheLineBack() {
    ctl.statusText = "connector removed · u to undo"
    ctl.linkingFrom = 1
    ctl.linkOutcome = "remove"
    wait(0)
    var line = findChild(surface, "board-status")
    verify(line.text.indexOf("removes this connector") >= 0, "the outcome while it is being chosen")

    ctl.linkingFrom = -1
    wait(0)
    verify(line.text.indexOf("connector removed") >= 0, "and what happened once it is done")

    // What the flash timer does. Nothing the line has been holding back comes
    // out of hiding when it fires.
    ctl.statusText = ""
    wait(0)
    verify(line.text.indexOf("connector removed") < 0, "an expired message stays expired")
    verify(line.text.indexOf("removes this connector") < 0, "and nothing takes its place")
  }

  // A board that is not being saved says so, over anything else on the line.
  // These are not messages that fade: each one names something the person has
  // to do before their edits reach the disk, and a connector gesture is a few
  // seconds of edits that would go nowhere.
  function test_aBoardThatCannotSaveSaysSoAboveEverything_data() {
    return [
      { tag: "a failed write", set: "saveError", says: "could not be written" },
      { tag: "a trash index that will not save", set: "trashIndexError", says: "trash index" },
      { tag: "two versions of the board", set: "diskChanged", says: "changed on disk" },
      { tag: "a board that could not be read", set: "damaged", says: "not saving over it" }
    ]
  }

  function test_aBoardThatCannotSaveSaysSoAboveEverything(row) {
    // Everything that competes for the line, all at once, with the connector
    // gesture running: the one that must win is the one that blocks a save.
    ctl.statusText = "Duplicated"
    ctl.linkingFrom = 1
    ctl.linkOutcome = "create"
    ctl.editIndex = 0
    ctl.arranging = true
    ctl.showPinned = true
    if (row.set === "saveError") ctl.saveError = "notes.json could not be written"
    else if (row.set === "trashIndexError") ctl.library.trashIndexError = "the trash index could not be saved"
    else if (row.set === "diskChanged") ctl.diskChanged = true
    else ctl.damaged = true
    wait(0)

    var line = findChild(surface, "board-status")
    var plain = line.text.replace(/<[^>]*>/g, "")
    verify(plain.toLowerCase().indexOf(row.says) >= 0, "says '" + row.says + "', not: " + plain)
    verify(plain.indexOf("connects these two") < 0, "not the connector outcome: " + plain)
    verify(plain.indexOf("Duplicated") < 0, "and not a message that is about to fade")
    verify(line.visible, "and it is on screen to be acted on")

    ctl.saveError = ""
    ctl.library.trashIndexError = ""
    ctl.diskChanged = false
    ctl.damaged = false
    ctl.arranging = false
    ctl.showPinned = false
    ctl.editIndex = -1
  }

  // Typing is the narrower claim on the keyboard: while a caret is in a note,
  // x is the letter x, so the line must not offer to connect anything.
  function test_typingStillOwnsTheLineOverAHeldConnector() {
    ctl.statusText = "Text pasted · enter to edit"
    ctl.linkingFrom = 1
    ctl.linkOutcome = "create"
    ctl.editIndex = 0
    wait(0)

    var plain = findChild(surface, "board-status").text.replace(/<[^>]*>/g, "")
    verify(plain.indexOf("done typing") >= 0, "says how to stop typing, not: " + plain)
    verify(plain.indexOf("connects these two") < 0, "and does not promise x will connect anything")
    ctl.editIndex = -1
  }

  // The other half of the same problem. Ranking the connector outcome above a
  // flash fixed a stale "Duplicated" covering it — and would have buried a
  // clipboard that never answered under the same rule, because both arrive on
  // statusText. A failure is its own rank: under the things that stop the
  // board saving, over everything the person has started since.
  function test_aFailureIsVisibleThroughWhateverIsBeingDone_data() {
    return [
      { tag: "while connecting", mode: "linking", said: "Could not reach the clipboard" },
      { tag: "while typing", mode: "editing", said: "Could not save PNG; choose a location outside the app data folder" },
      { tag: "while arranging", mode: "arranging", said: "That is not an image this can read" },
      { tag: "in backgrounds", mode: "pinned", said: "A picture in that board could not be read; nothing was imported" },
      { tag: "with the command list open", mode: "palette", said: "Clipboard has no available text" },
      { tag: "with nothing else going on", mode: "", said: "Could not copy that picture" }
    ]
  }

  function test_aFailureIsVisibleThroughWhateverIsBeingDone(row) {
    // And a stale acknowledgement underneath it, which is what it has to beat.
    ctl.statusText = "Duplicated"
    if (row.mode === "linking") { ctl.linkingFrom = 1; ctl.linkOutcome = "create" }
    else if (row.mode === "editing") ctl.editIndex = 0
    else if (row.mode === "arranging") ctl.arranging = true
    else if (row.mode === "pinned") ctl.showPinned = true
    else if (row.mode === "palette") ctl.paletteVisible = true
    ctl.failureText = row.said
    wait(0)

    var line = findChild(surface, "board-status")
    var plain = line.text.replace(/<[^>]*>/g, "")
    compare(plain, row.said, "the failure has the line " + row.tag)
    verify(line.visible, "and is on screen to be read")
  }

  // Under the four that do not go away on their own. Those are conditions, not
  // events: each one is a reason the board is not saving at all, and a failed
  // copy is not a reason to stop saying so.
  function test_aBlockedSaveStillOutranksAFailure_data() {
    return [
      { tag: "a failed write", set: "saveError", says: "could not be written" },
      { tag: "a trash index that will not save", set: "trashIndexError", says: "trash index" },
      { tag: "two versions of the board", set: "diskChanged", says: "changed on disk" },
      { tag: "a board that could not be read", set: "damaged", says: "not saving over it" }
    ]
  }

  function test_aBlockedSaveStillOutranksAFailure(row) {
    ctl.failureText = "Could not reach the clipboard"
    if (row.set === "saveError") ctl.saveError = "notes.json could not be written"
    else if (row.set === "trashIndexError") ctl.library.trashIndexError = "the trash index could not be saved"
    else if (row.set === "diskChanged") ctl.diskChanged = true
    else ctl.damaged = true
    wait(0)

    var plain = findChild(surface, "board-status").text.replace(/<[^>]*>/g, "")
    verify(plain.toLowerCase().indexOf(row.says) >= 0, "says '" + row.says + "', not: " + plain)
    verify(plain.indexOf("clipboard") < 0, "and not the failure underneath it: " + plain)

    ctl.saveError = ""
    ctl.library.trashIndexError = ""
    ctl.diskChanged = false
    ctl.damaged = false
  }

  // The line renders markup, and a failure has been through a file name, a
  // helper's output or a board somebody else wrote. This is the one place on
  // the board that reads tags, so what arrives here is escaped like everything
  // else that reaches it from outside.
  function test_aFailureCannotPutMarkupOnTheLine() {
    ctl.failureText = "Could not read <b>bold</b> & <font color=\"red\">red</font>.png"
    wait(0)
    var line = findChild(surface, "board-status")
    verify(line.text.indexOf("&lt;b&gt;") >= 0, "the tags arrive as text: " + line.text)
    verify(line.text.indexOf("&amp;") >= 0, "and so does the ampersand")
    verify(line.text.indexOf("<b>") < 0, "nothing in it is a tag the line obeys")
    verify(line.text.indexOf("<font color=\"red\">") < 0, "including one that would recolour it")
  }

  // A panel opens below the line under the header however many rows that line
  // took. It was placed a fixed distance below the header, and in a narrow
  // window the second row of hints drew over the top of it.
  function test_aPanelOpensBelowTheWrappedLine() {
    surface.width = 380
    surface.height = 320
    ctl.theme.fontBody = 24
    Kit.ThemeSource.apply({ shellText: "[font]\nbase-size = 24\n" })
    for (const [flag, name] of [["conflictVisible", "conflict-panel"], ["paletteVisible", "command-palette"]]) {
      ctl[flag] = true
      wait(0)
      const line = findChild(surface, "board-status").visible ? findChild(surface, "board-status") : findChild(surface, "board-hints")
      const rows = line.lineCount !== undefined ? line.lineCount : Math.round(line.height / findChild(surface, "hint-note").height)
      verify(rows > 1, "the line wrapped for " + name)
      const panel = findChild(surface, name)
      verify(panel.y >= line.y + line.height, name + " starts below it")
      ctl[flag] = false
    }
  }

  // The board steps back while a panel is up, as the desktop does behind the
  // shell's own menu, and comes back when it goes.
  function test_theBoardDimsBehindAPanel() {
    const scrim = findChild(surface, "panel-scrim")
    verify(!scrim.visible, "nothing asked for, nothing dimmed")
    for (const flag of ["paletteVisible", "conflictVisible", "helpVisible"]) {
      ctl[flag] = true
      verify(scrim.visible, flag + " dims the board")
      compare(scrim.color, Kit.Color.menu.scrim)
      ctl[flag] = false
    }
    verify(!scrim.visible, "and it comes back")
  }

  // A theme with large text in a small window is where a hint stops fitting.
  // It has to wrap into the line rather than run off the side of the board or
  // climb over the header, whichever of the four things it is saying.
  // The line of keys is in the header: beside the name where it fits between
  // the name and the buttons, and on a row of its own under them where not.
  function test_theLineSitsInTheHeader() {
    var line = findChild(surface, "board-hints")
    var toolbar = findChild(surface, "board-toolbar")
    var title = findChild(surface, "board-title")
    var mark = findChild(surface, "save-mark")
    var fit = findChild(surface, "fit-button")
    surface.width = 1400
    wait(0)
    verify(line.visible)
    var after = mark.mapToItem(surface, mark.width, 0).x
    verify(line.x >= after, "after the name and its mark")
    verify(line.x + line.width <= fit.mapToItem(surface, 0, 0).x, "before the buttons")
    verify(line.y < title.mapToItem(surface, 0, title.height).y, "on the name's row")
    verify(line.y >= toolbar.y && line.y + line.height <= toolbar.y + toolbar.height, "inside the header")
    compare(line.height, findChild(surface, "hint-note").height, "on one row")
    var slim = toolbar.height

    surface.width = 500
    wait(0)
    verify(line.y >= title.mapToItem(surface, 0, title.height).y, "too long for that, a row under the name")
    verify(line.y + line.height <= toolbar.y + toolbar.height, "still inside the header")
    verify(toolbar.height > slim, "which grows to hold it")
    verify(surface.canvasTop >= toolbar.y + toolbar.height, "and the board is framed below it")
  }

  // The words the header used to say are a mark now, and asking to close a
  // board that is not in its file says the next ask closes all the same.
  function test_theMarkSaysWhetherTheBoardIsInItsFile() {
    var mark = findChild(surface, "save-mark")
    mark.tooltip.delay = 0
    mark.tooltip.open()
    tryVerify(function () { return mark.tooltip.visible }, 500, "save mark tooltip opens")
    compare(mark.tooltip.text, ctl.boardState)
    verify(mark.tooltip.y >= mark.height, "the save mark's tooltip opens below the header bar")
    mark.tooltip.close()
    mark.tooltip.delay = 400
    compare(mark.text, Store.SAVE_GLYPHS.saved)
    ctl.saveMark = "unsaved"
    compare(mark.text, Store.SAVE_GLYPHS.unsaved)
    compare(mark.color, Kit.Color.accent)
    ctl.saveMark = "failed"
    compare(mark.color, Kit.Color.urgent)

    var line = findChild(surface, "board-status")
    ctl.saveError = "notes.json could not be written — ctrl+s to retry"
    verify(line.text.indexOf("close anyway") < 0, "nothing about closing until it is asked for")
    ctl.leaveWarned = true
    verify(line.text.replace(/<[^>]*>/g, "").indexOf("esc: close anyway") > 0, "then the line says it")
    ctl.saveError = ""
    ctl.diskChanged = true
    verify(line.text.replace(/<[^>]*>/g, "").indexOf("esc: close anyway") > 0, "and for two versions too")
  }

  function test_theLineWrapsInASmallWindowAtALargeSize_data() {
    return test_theStatusLineSaysWhatTheGestureWillDo_data()
  }

  function test_theLineWrapsInASmallWindowAtALargeSize(row) {
    surface.width = 380
    surface.height = 320
    ctl.theme.fontBody = 24
    Kit.ThemeSource.apply({ shellText: "[font]\nbase-size = 24\n" })
    ctl.linkingFrom = 1
    ctl.linkOutcome = row.outcome
    wait(0)

    var line = findChild(surface, "board-status")
    verify(line.width <= surface.width, "the line stays inside the board")
    verify(line.x >= 0, "and starts inside it")
    verify(line.contentWidth <= line.width + 1, "it wrapped rather than running off the side")
    var title = findChild(surface, "board-title")
    verify(line.y >= title.mapToItem(surface, 0, title.height).y, "and has a row of its own under the name")
    verify(line.y + line.height <= surface.headerHeight, "inside the header, which grows to hold it")
    verify(line.y + line.height < surface.height, "with the canvas still showing below it")
    verify(surface.canvasTop >= line.y + line.height, "and the board is framed below it, however many lines it took")
  }

  function test_chromeDoesNotPanTheBoard(row) {
    if (row.open === "palette") ctl.paletteVisible = true
    else if (row.open === "conflict") ctl.conflictVisible = true
    else if (row.open === "browser") ctl.library.showing = true
    else if (row.open === "help") ctl.helpVisible = true
    wait(0)
    // The panel has to actually be under the point the drag starts at, or this
    // passes by pressing on bare canvas that happens not to pan either.
    if (row.open !== "") {
      var panel = findChild(surface, row.open === "palette" ? "command-palette"
        : row.open === "conflict" ? "conflict-panel"
        : row.open === "browser" ? "browser-panel" : "help-panel")
      verify(panel !== null && panel.visible, row.tag + " is on screen")
      // Waited for, not read at once: the header's keys are a Flow, laid out
      // a frame later, and a panel is placed under the header.
      tryVerify(function () {
        var at = panel.mapFromItem(surface, row.x, row.y)
        return at.x >= 0 && at.y >= 0 && at.x <= panel.width && at.y <= panel.height
      }, 1000, row.tag + " is under the press at " + row.x + "," + row.y)
    }

    drag(Qt.MiddleButton, row.x, row.y, 70, 50)

    compare(ctl.camX, 0, "the board stayed where it was under " + row.tag)
    compare(ctl.camY, 0)
  }

  // Pattern marks remain attached to world coordinates as the camera moves.
  // Sampling between intersections distinguishes ruled lines from a grid and
  // dots, so the test also waits until the requested pattern is really painted.
  function test_canvasPatterns_data() {
    var rows = []
    for (var pattern of ["Dots", "Grid", "Ruled"])
      for (var zoom of [0.5, 1, 2])
        rows.push({ tag: pattern + "-" + zoom, pattern: pattern, zoom: zoom })
    rows.push({ tag: "Dots-overview", pattern: "Dots", zoom: 0.2 })
    return rows
  }

  function test_canvasPatterns(row) {
    ctl.items.clear()
    ctl.canvasPattern = row.pattern
    ctl.zoom = row.zoom
    var step = 40 * row.zoom
    for (var camera of [-17, 13]) {
      ctl.camX = camera
      ctl.camY = camera + 5
      surface.repaintGrid()
      var x = ((ctl.camX % step) + step) % step
      var y = ((ctl.camY % step) + step) % step
      // Left of the middle, where an empty board says how to start.
      x += Math.ceil((120 - x) / step) * step
      y += Math.ceil((420 - y) / step) * step
      var background = ctl.theme.canvasBackground
      tryVerify(function () {
        var img = grabImage(surface)
        return img.pixel(x, y) !== background
          && (img.pixel(x + step / 2, y) !== background) === (row.pattern !== "Dots")
          && (img.pixel(x, y + step / 2) !== background) === (row.pattern === "Grid")
          && img.pixel(x + step / 2, y + step / 2) === background
      }, 2000, "the pattern follows the camera at " + row.zoom + "x")
    }
  }

  // A pan moves the pattern it has drawn rather than drawing it again, and
  // what it moves stays on the board.
  function test_aPanMovesThePatternItHasDrawn_data() {
    return [{ tag: "Dots", pattern: "Dots" }, { tag: "Grid", pattern: "Grid" }]
  }
  function test_aPanMovesThePatternItHasDrawn(row) {
    ctl.items.clear()
    ctl.canvasPattern = row.pattern
    ctl.zoom = 1
    surface.width = 500
    surface.repaintGrid()
    wait(100)
    var pattern = findChild(surface, "pattern")
    var spy = Qt.createQmlObject('import QtTest; SignalSpy { signalName: "painted" }', test)
    spy.target = pattern
    var outside = grabImage(test).pixel(560, 330)
    var step = 40
    for (var move of [[-17, 13], [31, -6]]) {
      ctl.panBy(move[0], move[1])
      var x = ((ctl.camX % step) + step) % step
      var y = ((ctl.camY % step) + step) % step
      x += Math.ceil((340 - x) / step) * step
      y += Math.ceil((320 - y) / step) * step
      var background = ctl.theme.canvasBackground
      tryVerify(function () {
        var img = grabImage(surface)
        return img.pixel(x, y) !== background
          && (img.pixel(x + step / 2, y) !== background) === (row.pattern !== "Dots")
          && img.pixel(x + step / 2, y + step / 2) === background
      }, 2000, "the pattern followed the camera")
      // The canvas is a step wider than the board: any of it showing is here.
      var shot = grabImage(test), drawnPast = 0
      for (var px = 500; px < 500 + step; px++)
        for (var py = 0; py < test.height; py++)
          if (shot.pixel(px, py) !== outside) drawnPast++
      compare(drawnPast, 0, "nothing drawn past the board")
    }
    compare(spy.count, 0, "and was not drawn again")
    spy.destroy()
  }

  // A hidden canvas still paints when asked, and every zoom asks.
  function test_aHiddenPatternIsNotDrawn() {
    ctl.items.clear()
    ctl.canvasPattern = "Dots"
    ctl.showGrid = false
    wait(50)
    var spy = Qt.createQmlObject('import QtTest; SignalSpy { signalName: "painted" }', test)
    spy.target = findChild(surface, "pattern")
    ctl.zoom = 0.3
    surface.repaintGrid()
    wait(150)
    compare(spy.count, 0, "not drawn while the pattern is off")
    ctl.showGrid = true
    spy.wait(2000)
    ctl.zoom = 1
    spy.destroy()
  }

  function test_patternVisibilityAndTheme() {
    ctl.items.clear()
    ctl.showGrid = false
    ctl.canvasPattern = "Grid"
    tryVerify(function () { return grabImage(surface).pixel(360, 340) === ctl.theme.canvasBackground })
    ctl.showGrid = true
    tryVerify(function () { return grabImage(surface).pixel(360, 340) !== ctl.theme.canvasBackground })
    var before = grabImage(surface).pixel(360, 340)
    ctl.theme.dotColor = "#cccccc"
    tryVerify(function () { return grabImage(surface).pixel(360, 340) !== before }, 2000,
              "a theme change repaints the pattern")
  }

  // ------------------------------------------------------------------- layers

  // What is drawn on top is what the board says is on top, beside a background
  // too. The repeater stacks each item after the one before it in the model,
  // and a pinned one has been moved to the layer underneath, where it cannot
  // be stacked after. So on a board that starts with a background — which is
  // how one is usually built — `]` changed the file and left the screen as it
  // was. A picture and a note overlap here; the pixel they share says which is
  // drawn on top, since the stand-in draws every picture red and every note in
  // the same dark fill.
  function test_theItemOnTopIsTheOneTheBoardSaysIsOnTop() {
    ctl.items.clear()
    ctl.items.append({ iid: 1, kind: "rect", ix: 60, iy: 180, iw: 420, ih: 300,
                       itint: "foreground", itexture: "plain", itext: "", ipinned: true, isrc: "" })
    ctl.items.append({ iid: 2, kind: "image", ix: 100, iy: 220, iw: 200, ih: 150,
                       itint: "foreground", itexture: "plain", itext: "", ipinned: false, isrc: "red.png" })
    ctl.items.append({ iid: 3, kind: "note", ix: 200, iy: 280, iw: 200, ih: 150,
                       itint: "foreground", itexture: "plain", itext: "", ipinned: false, isrc: "" })
    var red = Qt.rgba(1, 0, 0, 1)
    // Where only the picture is, so the wait is for the picture and nothing else.
    tryVerify(function () { return grabImage(surface).pixel(150, 300) === red }, 2000, "the picture arrived")
    function pictureOnTop() { return grabImage(surface).pixel(240, 330) === red }

    verify(!pictureOnTop(), "the note, last on the board, is drawn over the picture")
    ctl.items.move(2, 1, 1)
    wait(0)
    verify(pictureOnTop(), "sent back one, the note goes under the picture")
    ctl.items.move(1, 2, 1)
    wait(0)
    verify(!pictureOnTop(), "brought forward again, it comes back over it")
  }

  // A background lives in the layer under the connectors and everything else
  // in the layer over them, and within each the order is the board's: z is the
  // item's place in the model. The repeater cannot stand an item after one in
  // the other layer and says so — a QQuickItem::stackAfter warning — but that
  // changes nothing drawn, which is what this holds it to. Making the warning
  // go away cost a quarter more time switching a 3000-item board (Instantiator)
  // or over twice as much (a holder item per node), so it stays.
  function test_eachItemSitsInItsLayerInBoardOrder_data() {
    return [
      { tag: "a background first", pins: [true, false, false, false] },
      { tag: "a background in the middle", pins: [false, true, false, false] },
      { tag: "two backgrounds apart", pins: [false, true, false, true] },
      { tag: "no backgrounds", pins: [false, false, false, false] }
    ]
  }
  function test_eachItemSitsInItsLayerInBoardOrder(row) {
    function check(when) {
      for (var i = 0; i < ctl.items.count; i++) {
        var item = ctl.items.get(i)
        var node = findChild(surface, "board-item-" + item.iid)
        verify(node, when + ": item " + item.iid + " is drawn")
        compare(node.parent.objectName, item.ipinned ? "background-world" : "foreground-world",
                when + ": item " + item.iid + " is in its layer")
        compare(node.z, i, when + ": item " + item.iid + " stands where the board puts it")
      }
    }
    ctl.items.clear()
    for (var i = 0; i < row.pins.length; i++)
      ctl.items.append({ iid: i + 1, kind: "rect", ix: 60 + i * 30, iy: 200, iw: 100, ih: 100,
                         itint: "foreground", itexture: "plain", itext: "", ipinned: row.pins[i], isrc: "" })
    wait(0)
    check("loaded")
    ctl.items.setProperty(2, "ipinned", !ctl.items.get(2).ipinned)
    wait(0)
    check("after item 3 changed layer")
    ctl.items.move(0, 3, 1)
    wait(0)
    check("after the first moved to the top")
  }

  // ------------------------------------------- pasting into the board's fields

  // Puts text on this platform's clipboard the way a person does: selected
  // and copied. A plain field beside the board pastes it the way Qt does, so a
  // test can show the clipboard holds something Qt would paste.
  TextEdit { id: clipSource; visible: false; textFormat: TextEdit.PlainText }
  TextInput { id: plainField; x: 0; y: 0; width: 200; height: 20; visible: false }
  function putOnClipboard(text) {
    clipSource.text = text
    clipSource.selectAll()
    clipSource.copy()
  }

  // Each line field the board types into: how to open it, what it is called,
  // and the guard that takes the middle button from it.
  function test_lineFieldsPasteThroughTheBoundedHelper_data() {
    return [
      { tag: "command list", open: function () { ctl.paletteVisible = true },
        close: function () { ctl.paletteVisible = false }, name: "command-query", guard: "command-query-middle" },
      { tag: "find", open: function () { ctl.finding = true },
        close: function () { ctl.finding = false }, name: "find-field", guard: "find-field-middle" },
      { tag: "browser search", open: function () { ctl.library.showing = true; ctl.library.searching = true },
        close: function () { ctl.library.searching = false; ctl.library.showing = false },
        name: "browser-field", guard: "browser-field-middle" }
    ]
  }
  // Qt's own paste reads everything the clipboard's owner sends before any
  // limit could count it, the primary selection on the middle button as much
  // as the clipboard on the paste keys. Both are taken from every line field:
  // the keys go to the controller, which reads through the helper's limit, and
  // the middle button stops at a guard over the field.
  function test_lineFieldsPasteThroughTheBoundedHelper(row) {
    putOnClipboard("from the\nclipboard")
    plainField.visible = true
    plainField.text = ""
    plainField.forceActiveFocus()
    keyClick(Qt.Key_V, Qt.ControlModifier)
    verify(plainField.text.indexOf("clipboard") >= 0, "a plain field here pastes it, so a paste would show")
    plainField.visible = false

    row.open()
    try {
      checkLineField(row)
    } finally {
      // Closed whatever happened, so a failure here cannot leave a field open
      // over the tests that follow.
      row.close()
      surface.focusKeys()
    }
  }
  function checkLineField(row) {
    var field = findChild(surface, row.name)
    verify(field !== null, row.name)
    tryVerify(function () { return field.activeFocus }, 2000, "the field takes the keyboard")
    var before = field.text
    ctl.pasteAsks = 0
    ctl.pastedInto = null
    keyClick(Qt.Key_V, Qt.ControlModifier)
    keyClick(Qt.Key_Insert, Qt.ShiftModifier)
    compare(field.text, before, "the field did not paste for itself")
    compare(ctl.pasteAsks, 2, "both keys asked the controller instead")
    verify(ctl.pastedInto === field, "on the field's behalf")
    verify(field.takesPaste, "which takes a paste while it is open")
    verify(!field.pasteLines, "on one line")
    compare(field.pasteLimit, 32767, "and no longer than these fields have always allowed")

    var guard = findChild(field, row.guard)
    verify(guard !== null, row.guard)
    mousePress(field, 4, field.height / 2, Qt.MiddleButton)
    verify(guard.pressed, "the middle button stops at the guard")
    mouseRelease(field, 4, field.height / 2, Qt.MiddleButton)
    compare(field.text, before, "and nothing was pasted")

    row.close()
    verify(!field.takesPaste, "a closed field does not take a paste that answers late")
  }
}
