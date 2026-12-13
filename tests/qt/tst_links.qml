import QtQuick
import QtTest
import "../.."
import "../../BoardStore.js" as Store

// What the board's connector canvas draws, and what drawing it costs.
//
// Mounted on the real Board against the stand-in controller, as tst_pan is,
// with the pattern off so nothing but the connector is on the canvas.
TestCase {
  id: test
  name: "Connectors"
  when: windowShown
  visible: true
  width: 800
  height: 600

  PaneStub {
    id: ctl
    viewW: test.width
    viewH: test.height
  }

  Board {
    id: surface
    ctl: ctl
    width: test.width
    height: test.height
  }

  // A second board on the same items, as a split shows one document twice.
  Board {
    id: twin
    ctl: ctl
    width: test.width
    height: test.height
    visible: false
  }

  // Where paths are built to be timed, and never shown.
  Canvas { id: scratch; width: test.width; height: test.height; visible: false }

  function note(id, x, y) {
    return { iid: id, kind: "note", ix: x, iy: y, iw: 120, ih: 80, itint: "foreground",
             itexture: "plain", itext: "", ipinned: false, isrc: "" }
  }

  function init() {
    surface.width = test.width
    ctl.items.clear()
    ctl.links.clear()
    ctl.camX = 0
    ctl.camY = 0
    ctl.zoom = 1
    ctl.showGrid = false
    ctl.selectedIndex = -1
    ctl.selectedLink = null
    ctl.linkingFrom = -1
  }

  // The canvas once it has drawn what it was last asked to.
  function drawn() {
    var canvas = findChild(surface, "connectors")
    var painted = signalSpy.createObject(test, { target: canvas, signalName: "painted" })
    surface.repaintLinks(true)
    painted.wait(5000)
    painted.destroy()
    return grabImage(surface)
  }
  property Component signalSpy: SignalSpy {}

  // A screen reader on the canvas hears the board and the item the keyboard
  // is on, from the one item holding focus; the delegates carry nothing, and
  // every grabImage in this file still produces a picture.
  function test_theCanvasSaysWhatIsSelected() {
    var keys = findChild(surface, "board-keys")
    verify(keys)
    compare(keys.Accessible.name, "Board notes")
    compare(keys.Accessible.description, "Empty")
    ctl.items.append(note(1, 0, 0))
    ctl.items.append(note(2, 200, 0))
    ctl.items.setProperty(1, "itext", "Second thought")
    compare(keys.Accessible.description, "2 items, none selected")
    ctl.selectedIndex = 1
    compare(keys.Accessible.description, "Note 2 of 2: Second thought")
    ctl.items.setProperty(1, "itext", "x".repeat(300))
    compare(keys.Accessible.description, "Note 2 of 2: " + "x".repeat(200) + "…", "a long note is cut short")
    ctl.linkingFrom = 1
    ctl.items.setProperty(1, "kind", "diamond")
    compare(keys.Accessible.description, "Diamond 2 of 2, connecting: " + "x".repeat(200) + "…")
  }

  // A head is a filled triangle at the far end, and the line stops at its base.
  function test_aConnectorEndsInAFilledHead() {
    ctl.items.append(note(1, 100, 250))
    ctl.items.append(note(2, 500, 250))
    ctl.links.append({ lfrom: 1, lto: 2 })
    var shot = drawn()
    var g = Store.connectorGeometry(ctl.items.get(0), ctl.items.get(1), 9, 2)
    var background = shot.pixel(400, 100)
    var inside = shot.pixel(Math.round((g.toX + g.leftX + g.rightX) / 3), Math.round((g.toY + g.leftY + g.rightY) / 3))
    verify(inside !== background, "the middle of the head is filled")
    verify(shot.pixel(300, 289) !== background || shot.pixel(300, 290) !== background, "the line is drawn")
    compare(shot.pixel(Math.round(g.toX) - 4, Math.round(g.toY) + 12), background, "nothing beside the head")
  }

  // What a board would draw at 100%, the whole window in view, against what
  // the models hold now.
  function shown(board) {
    board.indexConnectors()
    return board.connectorsInView(0, 0, test.width, test.height, 9, 1, -1).normal
  }
  function expected() {
    var byId = Store.idIndex(ctl.items), all = []
    for (var i = 0; i < ctl.links.count; i++) {
      var l = ctl.links.get(i)
      if (byId[l.lfrom] === undefined || byId[l.lto] === undefined) continue
      var g = Store.connectorGeometry(ctl.items.get(byId[l.lfrom]), ctl.items.get(byId[l.lto]), 9, 2)
      if (g.visible) all.push(g)
    }
    return all
  }
  function headMiddle(shot, g) {
    return shot.pixel(Math.round((g.toX + g.leftX + g.rightX) / 3), Math.round((g.toY + g.leftY + g.rightY) / 3))
  }

  function test_labelHitMovesWithTheBoard() {
    ctl.items.append(note(1, 100, 250))
    ctl.items.append(note(2, 500, 250))
    ctl.links.append({ lfrom: 1, lto: 2, llabel: "approved" })
    var before = drawn()
    var link = { from: 1, to: 2 }
    var labels = surface.linkDetails(surface.currentLines()).labels
    compare(labels.length, 1)
    var box = labels[0]
    verify(box.w > 40)
    var background = before.pixel(400, 100)
    var ink = 0
    for (var x = box.left; x < box.left + box.w; x++)
      for (var y = box.top + 1; y < box.top + box.h - 1; y++)
        if (Math.abs(y - 290) > 2 && before.pixel(x, y) !== background) ink++
    verify(ink > 20, "letters rather than a line, " + ink + " pixels")
    compare(surface.pickConnector(360, box.top + 1), link, "the label itself, outside stroke reach")
    compare(surface.pickConnector(260, 298), link)
    compare(surface.pickConnector(260, 299), null)
    compare(paintsDuring(function () { ctl.camY += 60; surface.panned() }), 0, "a complete label can pan")
    compare(surface.pickConnector(360, box.top + 61), link)
    compare(surface.pickConnector(360, box.top + 1), null)
    ctl.links.setProperty(0, "llabel", "")
    compare(surface.pickConnector(360, box.top + 61), null, "cleared before the next paint")
    drawn()
    ctl.links.clear()
    compare(surface.pickConnector(360, 350), null, "no stale pick after deletion")
  }

  function test_aSelectedConnectorWinsTheCrossing() {
    ctl.items.append(note(1, 50, 180))
    ctl.items.append(note(2, 550, 420))
    ctl.items.append(note(3, 550, 180))
    ctl.items.append(note(4, 50, 420))
    ctl.links.append({ lfrom: 1, lto: 2, llabel: "yes" })
    ctl.links.append({ lfrom: 3, lto: 4, llabel: "no" })
    drawn()
    compare(surface.pickConnector(360, 340), { from: 3, to: 4 }, "last painted wins")
    compare(surface.linkDetails(surface.currentLines()).labels.length, 1, "one label at the crossing")
    compare(paintsDuring(function () { ctl.selectedLink = { from: 1, to: 2, label: "yes" } }), 0,
            "selecting leaves the normal strokes intact")
    compare(surface.pickConnector(360, 340), { from: 1, to: 2 })
    var details = surface.linkDetails(surface.currentLines())
    compare(details.labels[0].link.label, "yes")
    compare(details.marked.length, 1)
    ctl.links.setProperty(0, "llabel", "")
    ctl.links.setProperty(1, "llabel", "")
    compare(surface.pickConnector(360, 340), { from: 1, to: 2 }, "same priority for strokes")
    ctl.selectedLink = null
    compare(surface.pickConnector(360, 340), { from: 3, to: 4 })
    compare(surface.pickConnector(380, 350), { from: 1, to: 2 }, "nearest stroke")
  }

  function test_aClippedCaptionCanPanIntoView() {
    // Both endpoints and the shaft are outside the left edge. Only the
    // caption crosses it, and translating a clipped bitmap would lose text.
    ctl.items.append(note(1, -90, 100))
    ctl.items.append(note(2, -90, 420))
    ctl.links.append({ lfrom: 1, lto: 2, llabel: "approved for release" })
    drawn()
    compare(surface.pickConnector(5, 300), { from: 1, to: 2 })
    verify(!surface.currentLines().inside)
    verify(paintsDuring(function () { ctl.camX += 330; surface.panned() }) > 0)
    compare(surface.pickConnector(265, 300), { from: 1, to: 2 }, "the part formerly clipped")
    compare(surface.pickConnector(5, 300), null)
  }

  function test_crossingStrokeWithOffscreenCaption() {
    ctl.items.append(note(1, 0, 180))
    ctl.items.append(note(2, 6000, 180))
    ctl.links.append({ lfrom: 1, lto: 2, llabel: "yes" })
    drawn()
    var lines = surface.currentLines()
    compare(surface.linkDetails(lines).labels.length, 0, "skip text layout beyond the window")
    compare(surface.pickConnector(500, 220), { from: 1, to: 2 }, "the visible stroke is still selectable")
    ctl.camX -= 2600
    surface.panned()
    var box = surface.linkDetails(surface.currentLines()).labels[0]
    compare(box.link.label, "yes", "the midpoint has come into view")
  }

  function test_compactBranchesKeepBothOutcomes() {
    ctl.zoom = 0.2
    ctl.camX = 120
    ctl.camY = 100
    for (let i = 0; i < 2; i++) {
      ctl.items.append(note(1 + i * 2, 0, i * 100))
      ctl.items.append(note(2 + i * 2, 700, i * 100))
      ctl.links.append({ lfrom: 1 + i * 2, lto: 2 + i * 2, llabel: i ? "no" : "yes" })
    }
    drawn()
    var labels = surface.linkDetails(surface.currentLines()).labels
    compare(labels.length, 2)
    compare(surface.pickConnector(202, 108), { from: 1, to: 2 })
    compare(surface.pickConnector(202, 128), { from: 3, to: 4 })
  }

  function test_labelMeasurementFollowsPaintPriority() {
    var measured = []
    var metrics = { height: 14, advanceWidth: function (text) { measured.push(text); return 100 } }
    function link(x, text) { return { fromX: x - 10, toX: x + 10, fromY: 40, toY: 40, label: text } }
    var selected = link(120, "__proto__"), repeated = link(300, "__proto__")
    // Both midpoints are in different cells from the selected label.
    // The covered one would still hide the next label in its own cell.
    var behind = link(168, "behind"), sameCell = link(178, "same cell")
    var lines = [sameCell, behind, repeated, selected]
    var labels = Store.connectorLabels(lines, [selected], metrics, 1, 0, 0, 1, 800, 600)
    compare(measured, ["__proto__"], "skip hidden text and reuse a measured width")
    compare(labels.length, 2)
    compare(labels[0].link, selected)
    verify(labels[0].highlight)
    compare(labels[1].link, repeated)
    verify(!labels[1].highlight)
    metrics.advanceWidth = function () { return 50 }
    labels = Store.connectorLabels(lines, [selected], metrics, 1, 0, 0, 1, 800, 600)
    compare(labels[0].w, 62, "measure again when the font changes")
  }

  function test_pickReachIsInScreenPixels_data() {
    return [{tag:"overview", zoom:0.2}, {tag:"detail", zoom:4}]
  }
  function test_pickReachIsInScreenPixels(row) {
    ctl.zoom = row.zoom
    ctl.camX = 400 - 360 * ctl.zoom
    ctl.camY = 300 - 290 * ctl.zoom
    ctl.items.append(note(1, 100, 250))
    ctl.items.append(note(2, 500, 250))
    ctl.links.append({ lfrom: 1, lto: 2, llabel: "" })
    drawn()
    compare(surface.pickConnector(400, 308), { from: 1, to: 2 })
    compare(surface.pickConnector(400, 309), null)
    var g = surface.currentLines().lines[0]
    compare(surface.pickConnector(g.leftX * ctl.zoom + ctl.camX, g.leftY * ctl.zoom + ctl.camY),
      { from: 1, to: 2 }, "the wing, including beyond the stroke's reach")
    ctl.items.setProperty(1, "ix", 140)
    compare(surface.pickConnector(400, 300), null, "overlap has no stroke")
  }

  // The board keeps a copy of where items are; a move, a resize and a new
  // shape each reach it, and the head is drawn where the item now is.
  function test_aConnectorFollowsItsItems() {
    ctl.items.append(note(1, 100, 250))
    ctl.items.append(note(2, 500, 250))
    ctl.links.append({ lfrom: 1, lto: 2 })
    var before = drawn()
    var background = before.pixel(400, 100)
    var was = expected()[0]
    ctl.items.setProperty(1, "iy", 420)
    var after = drawn()
    compare(shown(surface), expected(), "moved")
    var now = expected()[0]
    verify(headMiddle(after, now) !== background, "the head is drawn where the item went")
    compare(headMiddle(after, was), background, "and not where it was")
    ctl.items.setProperty(1, "iw", 260)
    ctl.items.setProperty(1, "ih", 40)
    drawn()
    compare(shown(surface), expected(), "resized")
    ctl.items.setProperty(1, "kind", "ellipse")
    drawn()
    compare(shown(surface), expected(), "an ellipse, met at its outline")
    compare(shown(twin), expected(), "a second board on the same items follows them too")
  }

  function test_aConnectorComesAndGoesWithItsItems() {
    ctl.items.append(note(1, 100, 250))
    ctl.items.append(note(2, 500, 250))
    ctl.items.append(note(3, 300, 450))
    ctl.links.append({ lfrom: 1, lto: 2 })
    ctl.links.append({ lfrom: 2, lto: 3 })
    drawn()
    compare(shown(surface).length, 2)
    ctl.items.move(0, 2, 1)
    ctl.items.setProperty(0, "ix", 40)
    drawn()
    compare(shown(surface), expected(), "rows moved, then one of them moved on the board")
    ctl.items.remove(2)
    drawn()
    compare(shown(surface), expected(), "an end removed")
    compare(shown(surface).length, 1)
    ctl.items.append(note(1, 100, 100))
    drawn()
    compare(shown(surface), expected(), "and put back")
    ctl.items.clear()
    ctl.items.append(note(1, 600, 100))
    ctl.items.append(note(2, 100, 500))
    ctl.items.append(note(3, 600, 500))
    drawn()
    compare(shown(surface), expected(), "a board of the same ids, somewhere else")
  }

  function test_itemSlicesWaitForTheFirstPreview() {
    drawn()
    compare(paintsDuring(function () {
      ctl.items.append(note(1, 100, 250))
      ctl.items.append(note(2, 500, 250))
    }), 0, "an empty connector layer needs no new paint")
    verify(surface.linkIndexDirty)
    ctl.linkingFrom = 1
    ctl.selectedIndex = 1
    tryVerify(function () { return !surface.linkIndexDirty })
    compare(surface.linkIndex[1], 0)
    compare(surface.linkIndex[2], 1)
  }

  // A board opens its items before its connectors. An explicit paint
  // builds only the index until there is a connector to draw.
  function test_connectorsArriveAfterTheirItems() {
    ctl.items.append(note(1, 100, 250))
    ctl.items.append(note(2, 500, 250))
    drawn()
    compare(surface.itemRows, null, "no copy of the items while there is nothing to walk")
    compare(surface.linkIndex[2], 1, "but the index is kept")
    ctl.items.setProperty(1, "iy", 420)
    drawn()
    ctl.links.append({ lfrom: 1, lto: 2 })
    drawn()
    compare(shown(surface), expected(), "drawn to where the item had moved")
    ctl.links.clear()
    drawn()
    compare(surface.itemRows, null)
    ctl.items.setProperty(0, "ix", 20)
    ctl.links.append({ lfrom: 2, lto: 1 })
    drawn()
    compare(shown(surface), expected(), "and again once the last connector had gone")
  }

  function paintsDuring(step) {
    var canvas = findChild(surface, "connectors")
    var spy = signalSpy.createObject(test, { target: canvas, signalName: "painted" })
    step()
    wait(150)
    var count = spy.count
    spy.destroy()
    return count
  }
  function moved(g, dx, dy) {
    return { toX: g.toX + dx, toY: g.toY + dy, leftX: g.leftX + dx, leftY: g.leftY + dy,
             rightX: g.rightX + dx, rightY: g.rightY + dy }
  }

  // A pan moves a drawing that holds every connector rather than drawing it
  // again, and it is where the camera put it.
  function test_aPanMovesTheConnectorsItHasDrawn() {
    ctl.items.append(note(1, 100, 250))
    ctl.items.append(note(2, 500, 250))
    ctl.links.append({ lfrom: 1, lto: 2 })
    var before = drawn()
    var background = before.pixel(400, 100)
    var g = expected()[0]
    compare(paintsDuring(function () { ctl.camX += 60; ctl.camY += 40; surface.panned() }), 0,
            "nothing drawn again")
    var after = grabImage(surface)
    verify(headMiddle(after, moved(g, 60, 40)) !== background, "the head went with the camera")
    compare(headMiddle(after, g), background, "and is not left where it was")
    ctl.zoom = 1.5
    verify(paintsDuring(function () { surface.panned() }) > 0, "a zoom draws them again")
  }

  // A drawing that left a connector out cannot be moved: what comes into view
  // is drawn.
  function test_aPanDrawsAConnectorComingIntoView() {
    ctl.items.append(note(1, 100, 250))
    ctl.items.append(note(2, 1000, 250))
    ctl.links.append({ lfrom: 1, lto: 2 })
    drawn()
    verify(paintsDuring(function () { ctl.camX -= 400; surface.panned() }) > 0, "drawn again")
    var shot = grabImage(surface)
    var g = Store.connectorGeometry(ctl.items.get(0), ctl.items.get(1), 9, 2)
    verify(headMiddle(shot, moved(g, -400, 0)) !== shot.pixel(400, 100), "the head that came into view")
  }

  // What a pan moves stays on the board: beside it is another pane in a split.
  function test_aMovedDrawingStaysOnTheBoard() {
    surface.width = 400
    ctl.items.append(note(1, 20, 250))
    ctl.items.append(note(2, 240, 250))
    ctl.links.append({ lfrom: 1, lto: 2 })
    drawn()
    var g = expected()[0]
    var past = moved(g, 200, 0)
    verify(past.toX > 410, "the head is moved past the board's edge")
    var beside = grabImage(test).pixel(Math.round((past.toX + past.leftX + past.rightX) / 3) , 100)
    compare(paintsDuring(function () { ctl.camX += 200; surface.panned() }), 0)
    var shot = grabImage(test)
    compare(shot.pixel(Math.round((past.toX + past.leftX + past.rightX) / 3), Math.round((past.toY + past.leftY + past.rightY) / 3)),
            beside, "nothing drawn past the board")
  }

  // A connector turned round, as connecting the same two the other way does.
  function test_aConnectorTurnedRound() {
    ctl.items.append(note(1, 100, 250))
    ctl.items.append(note(2, 500, 250))
    ctl.links.append({ lfrom: 1, lto: 2 })
    drawn()
    ctl.links.setProperty(0, "lfrom", 2)
    ctl.links.setProperty(0, "lto", 1)
    drawn()
    compare(shown(surface), expected(), "its head is at the other end")
    verify(shown(surface)[0].toX < 300)
    ctl.links.remove(0)
    drawn()
    compare(shown(surface).length, 0, "and gone once removed")
  }

  // Context2D's closePath measures the bounds of the whole path it is given,
  // so closing each head in the one path every head shares made the paint
  // quadratic: 16,000 heads took 1.2 seconds to hand over, against 3 ms for
  // the same heads left for fill() to close, which it does anyway.
  function test_manyHeadsAreQuickToBuild() {
    var heads = []
    for (var i = 0; i < 16000; i++) {
      var x = (i * 37) % 760 + 20, y = (i * 53) % 560 + 20
      heads.push({ visible: true, fromX: x - 60, fromY: y, toX: x, toY: y,
                   leftX: x - 9, leftY: y - 4, rightX: x - 9, rightY: y + 4 })
    }
    var ctx = scratch.getContext("2d")
    ctx.reset()
    var started = Date.now()
    Store.paintConnectors(ctx, heads, 1, 0, 0)
    var took = Date.now() - started
    ctx.reset()
    verify(took < 250, "16,000 connectors handed to the canvas in " + took + " ms")
  }
}
