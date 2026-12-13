import QtQuick
import QtTest
import "../.."
import "../../BoardStore.js" as Store

// The real canvas, header field and mouse grab chain. The live Omarchy
// round trip covers writing the change through a real pane and document.
TestCase {
  id: test
  name: "ConnectorInput"
  when: windowShown
  visible: true
  width: 800
  height: 600

  PaneStub { id: ctl; viewW: surface.width; viewH: surface.height }
  Board { id: surface; ctl: ctl; width: test.width; height: test.height }

  function note(id, x, text) {
    return { id: id, kind: "note", x: x, y: 240, w: 160, h: 120, text: text }
  }
  function init() {
    surface.width = test.width
    ctl.cancelLinkEdit()
    ctl.selectOnly(-1)
    ctl.showGrid = false
    ctl.boardLoaded = true
    ctl.canEdit = true
    ctl.showPinned = false
    ctl.linkingFrom = -1
    ctl.gluingFrom = -1
    ctl.markedRect = null
    ctl.actionsOpened = 0
    ctl.pasteAsks = 0
    ctl.camX = 0
    ctl.camY = 0
    ctl.zoom = 1
    Store.fillItems(ctl.items, [note(1, 40, "Ready?"), note(2, 600, "Ship")])
    Store.fillLinks(ctl.links, ctl.items, [{ from: 1, to: 2, label: "yes" }])
    surface.focusKeys()
    wait(30)
  }

  function test_editor() {
    mouseDoubleClickSequence(surface, 400, 300, Qt.LeftButton)
    compare(ctl.items.count, 2, "double-clicking the label cannot make a note")
    var field = findChild(surface, "connector-label")
    tryCompare(field, "activeFocus", true)
    compare(field.selectedText, "yes")
    keyClick(Qt.Key_V, Qt.ControlModifier)
    compare(ctl.pasteAsks, 1)
    compare(ctl.pastedInto, field)
    compare(field.pasteLimit, 64)
    keyClick(Qt.Key_N)
    keyClick(Qt.Key_O)
    compare(field.text, "no")
    keyClick(Qt.Key_Escape)
    compare(ctl.editingLink, false)
    compare(field.takesPaste, false)
    compare(ctl.selectedLink.label, "yes")
    verify(findChild(surface, "board-keys").activeFocus)
    keyClick(Qt.Key_I)
    tryCompare(field, "activeFocus", true)
    field.text = "  <yes>\tplease  "
    keyClick(Qt.Key_Return)
    compare(ctl.selectedLink.label, "<yes> please")
    compare(findChild(surface, "board-keys").Accessible.description,
            "Connector from Ready? to Ship, labeled <yes> please")
    keyClick(Qt.Key_Return)
    field.text = "keep while panning"
    mouseClick(surface, 500, 450, Qt.MiddleButton)
    compare(ctl.editingLink, true, "middle-click leaves the label draft open")
    compare(field.text, "keep while panning")
    mousePress(surface, 500, 450, Qt.MiddleButton)
    mouseMove(surface, 560, 480, -1, Qt.MiddleButton)
    mouseRelease(surface, 560, 480, Qt.MiddleButton)
    compare(ctl.camX, 60, "middle-drag still pans while editing a label")
    compare(ctl.camY, 30)
    compare(ctl.editingLink, true)
    compare(field.text, "keep while panning")
    verify(field.activeFocus)
    field.text = "discard this"
    mouseClick(surface, 500, 450)
    compare(ctl.editingLink, false)
    compare(ctl.selectedLink, null)
  }

  function test_doubleClickIgnoredWhileFinding() {
    ctl.finding = true
    mouseDoubleClickSequence(surface, 400, 300, Qt.LeftButton)
    compare(ctl.items.count, 2, "double-clicking while finding does not add a note")
    compare(ctl.selectedLink, null)
    ctl.finding = false
  }

  function test_decisionFollowsTheBoxes() {
    ctl.items.setProperty(1, "iy", 140)
    ctl.items.append(Store.itemModelRows([note(3, 600, "Revise")])[0])
    ctl.items.setProperty(2, "iy", 340)
    ctl.links.append({ lfrom: 1, lto: 3, llabel: "no" })
    ctl.zoom = 0.2
    ctl.camY = 150
    ctl.selectLink(1, 2)
    surface.repaintLinks()
    var labels = surface.linkDetails(surface.currentLines()).labels
    compare(labels.length, 2)
    compare(labels[0].link.label, "yes")
    compare(labels[1].link.label, "no")
    verify(labels[0].top + labels[0].h <= labels[1].top)

    // Move and resize Ship. At high zoom the two endpoints can be outside
    // the window. The label still sits on the midpoint of the visible line.
    ctl.items.setProperty(1, "iy", 40)
    ctl.items.setProperty(1, "iw", 300)
    ctl.items.setProperty(1, "ih", 150)
    ctl.zoom = 4
    var line = Store.connectorGeometry(ctl.items.get(0), ctl.items.get(1), 9, 2 / ctl.zoom)
    ctl.camX = 400 - (line.fromX + line.toX) * ctl.zoom / 2
    ctl.camY = 300 - (line.fromY + line.toY) * ctl.zoom / 2
    surface.repaintLinks()
    var box = surface.linkDetails(surface.currentLines()).labels[0]
    verify(Math.abs(box.left + box.w / 2 - 400) <= 0.5)
    verify(Math.abs(box.top + box.h / 2 - 300) <= 0.5)
    compare(box.link.label, "yes")
    mouseClick(surface, 400, 300)
    compare(ctl.selectedLink.to, 2)
  }

  function test_buttonsInANarrowPane() {
    surface.width = 320
    ctl.selectLink(1, 2)
    ctl.beginLinkEdit()
    var field = findChild(surface, "connector-label")
    tryCompare(field, "activeFocus", true)
    field.text = "x".repeat(65)
    compare(field.text.length, 64)
    var save = findChild(surface, "save-label")
    var at = save.mapToItem(surface, save.width, save.height)
    verify(at.x <= surface.width && at.y <= surface.canvasTop)
    mouseClick(save)
    compare(ctl.selectedLink.label, "x".repeat(64))
    verify(!ctl.editingLink)
    keyClick(Qt.Key_Return)
    field.text = ""
    mouseClick(findChild(surface, "cancel-label"))
    verify(!ctl.editingLink)
    compare(ctl.selectedLink.label, "x".repeat(64))
  }

  function test_pressesDoNotStealOtherGestures() {
    ctl.selectedIndex = 0
    mousePress(surface, 310, 300, Qt.LeftButton)
    compare(ctl.selectedIndex, 0)
    mouseMove(surface, 450, 365, 10, Qt.LeftButton)
    mouseRelease(surface, 450, 365, Qt.LeftButton)
    verify(ctl.markedRect !== null)
    compare(ctl.selectedLink, null)
    mousePress(surface, 310, 300, Qt.RightButton)
    mouseMove(surface, 360, 300, 10, Qt.RightButton)
    mouseRelease(surface, 360, 300, Qt.RightButton)
    compare(ctl.camX, 50)
    compare(ctl.actionsOpened, 0)
    ctl.linkingFrom = 1
    mouseClick(surface, 350, 300)
    compare(ctl.linkingFrom, 1)
    compare(ctl.selectedLink, null)
    ctl.linkingFrom = -1
    ctl.gluingFrom = 1
    mouseClick(surface, 350, 300)
    compare(ctl.gluingFrom, 1)
    compare(ctl.selectedLink, null)
    ctl.gluingFrom = -1
    mousePress(surface, 350, 300, Qt.LeftButton)
    ctl.docSerial++
    mouseRelease(surface, 350, 300, Qt.LeftButton)
    compare(ctl.selectedLink, null, "release after a reload")
    mouseClick(surface, 350, 300, Qt.LeftButton, Qt.ShiftModifier)
    compare(ctl.selectedLink.to, 2)
    compare(ctl.selectedIndex, -1)
  }

  function test_occlusion() {
    ctl.items.append(Store.itemModelRows([note(3, 250, "Cover")])[0])
    mouseClick(surface, 310, 300, Qt.RightButton)
    compare(ctl.selectedLink, null, "a foreground item covers the connector")
    mouseClick(surface, 310, 300)
    compare(ctl.selectedIndex, 2)
    ctl.items.setProperty(2, "kind", "line")
    mouseClick(surface, 310, 300, Qt.RightButton)
    compare(ctl.selectedLink, null, "a standalone line takes precedence")
    ctl.items.setProperty(2, "lay", 0.1)
    ctl.items.setProperty(2, "lby", 0.1)
    mouseClick(surface, 310, 300, Qt.RightButton)
    compare(ctl.selectedLink.from, 1, "the empty part of its box passes the click through")
    compare(ctl.actionsOpened, 3)
  }

  function test_readOnly() {
    ctl.canEdit = false
    mouseDoubleClickSequence(surface, 300, 300, Qt.LeftButton)
    compare(ctl.selectedLink.label, "yes")
    compare(ctl.editingLink, false)
    compare(ctl.items.count, 2)
  }
}
