pragma ComponentBehavior: Bound

import QtQuick
import "BoardStore.js" as Store
import "kit/Theme" as Kit
import "kit/Ui" as O

// The canvas surface. Hosted by either the fullscreen overlay or the windowed
// toplevel; both share one controller, so switching never loses your place.
FocusScope {
  id: board

  required property var ctl
  readonly property var theme: board.ctl.sceneTheme

  focus: true
  readonly property real headerHeight: toolbar.y + toolbar.height
  // Where the canvas comes clear of everything laid over its top: the header,
  // with the line of hints or the find query in it, and the backgrounds banner
  // under it. The line wraps in a narrow window and the header grows to hold
  // it; framing the board from a fixed header put its top row under the hints.
  readonly property real canvasTop: Math.max(headerHeight,
    banner.visible ? banner.y + banner.height : 0,
    status.visible ? status.y + status.height : 0,
    findLine.visible ? findLine.y + findLine.height : 0,
    linkLine.visible ? linkLine.y + linkLine.height : 0)

  property string exportDestination: ""

  function exportPng(path) {
    if (board.ctl.imageBusy) return
    if (board.ctl.items.count === 0) { board.ctl.flash(board.ctl.t("Add a note before exporting an image")); return }
    board.ctl.imageBusy = true
    exportDestination = path
    picture.exportColors = board.ctl.pngPalette
    // What is marked is what the picture is framed around; with nothing marked
    // it is the whole board, which is what exporting has always meant.
    picture.crop = board.ctl.targets()
    picture.save(board.ctl.dataDir + "/.image-export.png")
  }
  BoardImage {
    id: picture
    ctl: board.ctl
    onFinished: function(success, reason) {
      if (success) board.ctl.finishPng(board.exportDestination)
      else { board.ctl.imageBusy = false; board.ctl.flash(reason !== "" ? reason : board.ctl.t("Could not render PNG")) }
    }
    onStillLoading: board.ctl.flash(board.ctl.t("Waiting for pictures to load…"))
  }

  function repaintGrid() { grid.requestPaint() }
  function repaintLinks(force) {
    var drawing = board.linkDrawing
    var moved = !drawing || drawing.camX !== board.ctl.camX || drawing.camY !== board.ctl.camY
    var canSlide = drawing && drawing.inside && drawing.zoom === board.ctl.zoom && board.ctl.linkingFrom < 0
    if (force || board.linksDirty || board.linkIndexDirty || !drawing || drawing.zoom !== board.ctl.zoom
        || board.indexedItems !== board.ctl.items || board.indexedLinks !== board.ctl.links
        || (moved && !canSlide)) {
      board.linksDirty = true
      linkCanvas.requestPaint()
    }
    // Its visibility handler requests the first paint when needed.
    if (linkOverlay.visible) linkOverlay.requestPaint()
  }
  property bool linksDirty: true
  property var linkDrawing: null

  // Which row each item id is on, for the connectors. Built again only when
  // rows come or go or move, or the pane shows other items: an item's id never
  // changes in place, and a drag only changes where it is.
  //
  // Beside it, a plain copy of what the connectors read: each item's place,
  // size and kind, and each connector's ends and label. Reading a ListModel row
  // costs more than the arithmetic done with it, and every paint read three
  // for every connector: on a board of 5,000 items and 20,000 connectors the
  // walk took 78 ms through the models and 17 through the copies
  // (npm run bench:connectors). The copy is built with the index; a row whose
  // values change is only marked, and read again once on the next paint
  // however many of its values changed, so a drag of the whole board reads
  // each row once a frame rather than once for each value written.
  //
  // A board's items arrive a slice at a time, before any of its connectors.
  // Leave the index dirty across those slices. The first connector, preview
  // or explicit repaint will build it once from the rows then present.
  // The connectors arrive in one insertion after the last item.
  property var indexedItems: null
  property var linkIndex: ({})
  property bool linkIndexDirty: false
  property var itemRows: null
  property var staleRows: ({})
  property var indexedLinks: null
  property var linkEnds: []
  property var linkLabels: []
  property var linkPairs: null
  property bool linkEndsDirty: false
  function invalidateLinkIndex() {
    if (board.linkIndexDirty) return
    board.linkIndexDirty = true
    if (!board.ctl.links.count && !board.linkEnds.length && board.ctl.linkingFrom < 0) return
    board.repaintLinks(true)
  }
  function invalidateLinkEnds() {
    if (board.linkEndsDirty) return
    board.linkEndsDirty = true
    board.repaintLinks(true)
  }
  Connections {
    target: board.ctl.items
    function onRowsInserted() { board.invalidateLinkIndex() }
    function onRowsRemoved() { board.invalidateLinkIndex() }
    function onRowsMoved() { board.invalidateLinkIndex() }
    function onModelReset() { board.invalidateLinkIndex() }
    function onDataChanged(topLeft, bottomRight) {
      if (board.itemRows === null) {
        if (board.ctl.linkingFrom >= 0) linkOverlay.requestPaint()
        return
      }
      if (!board.linksDirty) board.repaintLinks(true)
      for (var r = topLeft.row; r <= bottomRight.row; r++) board.staleRows[r] = true
    }
  }
  Connections {
    target: board.ctl.links
    function onRowsInserted() { board.invalidateLinkEnds() }
    function onRowsRemoved() { board.invalidateLinkEnds() }
    function onRowsMoved() { board.invalidateLinkEnds() }
    function onModelReset() { board.invalidateLinkEnds() }
    function onDataChanged() { board.invalidateLinkEnds() }
  }
  function itemRow(it) {
    var hw = it.iw * 0.5, hh = it.ih * 0.5
    return { iid: it.iid, kind: it.kind, ix: it.ix, iy: it.iy, iw: it.iw, ih: it.ih,
             hw: hw, hh: hh, cx: it.ix + hw, cy: it.iy + hh }
  }
  // Brings the index and the copies up to the models, before a paint walks them.
  function indexConnectors() {
    var items = board.ctl.items, links = board.ctl.links
    var endsChanged = board.indexedLinks !== links || board.linkEndsDirty
    if (endsChanged) {
      const ends = [], labels = []
      for (let k = 0; k < links.count; k++) {
        const l = links.get(k)
        ends.push(l.lfrom, l.lto)
        // A sparse list by row, never by id. Leave it empty for a board
        // with no captions so it needs no text layout or overlay when idle.
        const label = l.llabel
        if (label) labels[k] = label
      }
      board.linkEnds = ends
      board.linkLabels = labels
      board.indexedLinks = links
      board.linkEndsDirty = false
    }
    var copying = board.linkEnds.length > 0
    var rebuild = board.indexedItems !== items || board.linkIndexDirty
      || (copying && board.itemRows === null)
    if (!rebuild && copying) {
      var stale = board.staleRows, copy = board.itemRows
      for (var key in stale) {
        var r = Number(key)
        if (r >= items.count) continue
        var fresh = board.itemRow(items.get(r))
        // Nothing renumbers an item in place, or adds a row without saying
        // so, but the index would be wrong if anything did.
        if (!copy[r] || fresh.iid !== copy[r].iid) { rebuild = true; break }
        copy[r] = fresh
      }
    }
    board.staleRows = {}
    if (rebuild) {
      var index = Store.numberMap(), rows = copying ? [] : null
      for (var i = 0; i < items.count; i++) {
        var it = items.get(i)
        if (copying) {
          var row = board.itemRow(it)
          index[row.iid] = i
          rows.push(row)
        } else index[it.iid] = i
      }
      board.linkIndex = index
      board.itemRows = rows
      board.indexedItems = items
      board.linkIndexDirty = false
    } else if (!copying) board.itemRows = null
    if (!copying) {
      board.linkPairs = null
    } else if (endsChanged || rebuild || !board.linkPairs) {
      const endsNow = board.linkEnds, byId = board.linkIndex
      const pairs = new Array(endsNow.length)
      for (let p = 0; p < endsNow.length; p++) {
        const at = byId[endsNow[p]]
        pairs[p] = at === undefined ? -1 : at
      }
      board.linkPairs = pairs
    }
  }
  // The geometry of every connector that can touch the given part of the
  // board, in board units, the selected item's apart: what a paint draws.
  function connectorsInView(left, top, right, bottom, head, zoom, selectedId) {
    return Store.connectorsInView(board.linkIndex, board.itemRows, board.linkEnds,
      left, top, right, bottom, head, 2 / zoom, selectedId,
      board.linkLabels.length ? board.linkLabels : null, labelMetrics.font.pixelSize / zoom,
      board.linkPairs)
  }

  FontMetrics {
    id: labelMetrics
    font.family: board.theme.fontFamily
    font.pixelSize: Math.round(board.theme.fontBody * Math.max(1, board.ctl.zoom))
    onFontChanged: board.repaintLinks(true)
  }

  // Cache the very geometry to which a click is compared. The two canvases
  // can paint in either order. The first builds it, the second reuses it.
  function currentLines() {
    if (!board.linksDirty && !board.linkIndexDirty && board.linkDrawing && board.indexedItems === board.ctl.items
        && board.indexedLinks === board.ctl.links) return board.linkDrawing
    board.indexConnectors()
    var zoom = board.ctl.zoom, camX = board.ctl.camX, camY = board.ctl.camY
    var head = Math.max(8, 9 * zoom) / zoom
    var shown = board.connectorsInView(-camX / zoom, -camY / zoom,
      (board.width - camX) / zoom, (board.height - camY) / zoom, head, zoom, -1)
    board.linkDrawing = { lines: shown.normal, total: board.ctl.links.count, inside: shown.inside,
      camX: camX, camY: camY, zoom: zoom, head: head }
    board.linksDirty = false
    return board.linkDrawing
  }

  function linkDetails(drawing) {
    var selected = board.ctl.selectedLink
    var items = board.ctl.items, index = board.ctl.selectedIndex
    var id = index >= 0 && index < items.count ? items.get(index).iid : -1
    var last = drawing.details
    if (last && last.selected === selected && last.itemId === id) return last
    var lines = drawing.lines, marked = []
    if (selected) {
      const sf = selected.from, st = selected.to
      for (let i = 0; i < lines.length; i++)
        if (lines[i].from === sf && lines[i].to === st) { marked.push(lines[i]); break }
    } else if (id >= 0) {
      for (let i = 0; i < lines.length; i++)
        if (lines[i].from === id || lines[i].to === id) marked.push(lines[i])
    }
    var labels = board.linkLabels.length
      ? Store.connectorLabels(lines, marked, labelMetrics, drawing.zoom, drawing.camX, drawing.camY,
                              1, board.width, board.height) : []
    drawing.details = { selected: selected, itemId: id, marked: marked, labels: labels }
    return drawing.details
  }

  function pickConnector(x, y) {
    var drawing = board.currentLines(), details = board.linkDetails(drawing)
    // A cached pan translates both canvases to the nearest device pixel.
    return Store.pickConnector(drawing.lines, details.labels,
      x - linkLayer.x, y - linkLayer.y, drawing.zoom, drawing.camX, drawing.camY,
      details.itemId, details.selected)
  }

  Connections {
    target: board.ctl
    function onDocSerialChanged() { board.repaintLinks(true) }
    function onSelectedIndexChanged() { linkOverlay.requestPaint() }
    function onSelectedLinkChanged() { linkOverlay.requestPaint() }
    function onLinkingFromChanged() { linkOverlay.requestPaint() }
  }

  function probeImage(name) {
    sizeProbe.pending = name
    sizeProbe.source = ""
    sizeProbe.load()
  }

  function focusKeys() { keys.forceActiveFocus() }

  // Both canvases paint with colours rather than bind to them, so a theme
  // change has to be told to them.
  Connections {
    target: board.theme
    function onDotColorChanged() { board.repaintGrid() }
    function onConnectorChanged() { board.repaintLinks(true) }
    function onConnectorAlphaChanged() { board.repaintLinks(true) }
    function onForegroundChanged() { linkOverlay.requestPaint() }
    function onCanvasBackgroundChanged() { linkOverlay.requestPaint() }
    function onCornerRadiusChanged() { linkOverlay.requestPaint() }
    function onBorderWidthChanged() { linkOverlay.requestPaint() }
    function onAccentChanged() { board.repaintLinks() }
  }

  // A real window hands focus to its content item, not to whatever is nested
  // inside it, so claim it explicitly on both surfaces.
  // With two panes, only the one the keyboard is in takes it. Later rather
  // than now, and only if this board is still here by then: a window resized
  // across the room for two panes builds and drops boards in one turn.
  Component.onCompleted: {
    board.ctl.activeBoard = board
    Qt.callLater(function () {
      if (typeof board.focusKeys === "function" && board.ctl && board.ctl.active) board.focusKeys()
    })
  }
  Component.onDestruction: {
    // The renderer goes with this surface, and nobody else can end its export.
    if (picture.area !== null) {
      board.ctl.imageBusy = false
      board.ctl.report(board.ctl.t("Could not render PNG"), "png")
    }
    if (board.ctl.activeBoard === board) board.ctl.activeBoard = null
  }

  Rectangle {
    anchors.fill: parent
    color: board.theme.canvasBackground
  }

  // Patterns and connectors are drawn in screen space so they keep their weight
  // however far you zoom out, rather than scaling into mush.
  //
  // Each is a canvas the size of the board, and drawing one again costs its
  // pixels, not what is on it: filling a 1920×1080 window at scale 2, a pan of
  // a board of four items took 54 to 60 ms a step against 23 for the items
  // alone, the rest the two canvases (npm run bench:connectors -- --pan). So a pan
  // moves their drawings instead where it can, to the device pixel so a line
  // stays as crisp as it was drawn, and the clip keeps what moves from showing
  // past the board, beside the other pane in a split.
  function toPixel(v) {
    var ratio = Screen.devicePixelRatio || 1
    return Math.round(v * ratio) / ratio
  }
  // What a pan asks of the board (BoardPane.panBy): the camera has moved and
  // nothing else has changed.
  function panned() {
    var drawing = board.linkDrawing
    if (!drawing || !drawing.inside || drawing.zoom !== board.ctl.zoom || board.ctl.linkingFrom >= 0)
      board.repaintLinks(true)
  }

  // A pattern repeats every step, so it is never drawn again for a pan: the
  // canvas is a step wider and taller than the board, drawn from its own
  // corner, and held where the camera puts the pattern. The origin stays
  // attached to the world, including when the camera crosses zero.
  Item {
    anchors.fill: parent
    clip: true
    visible: board.ctl.showGrid
    Canvas {
      id: grid
      objectName: "pattern"
      readonly property string pattern: board.ctl.canvasPattern
      readonly property real step: 40 * board.ctl.zoom
      x: board.toPixel(((board.ctl.camX % grid.step) + grid.step) % grid.step) - grid.step
      y: board.toPixel(((board.ctl.camY % grid.step) + grid.step) % grid.step) - grid.step
      width: parent.width + grid.step
      height: parent.height + grid.step
      onPatternChanged: requestPaint()
      onStepChanged: requestPaint()
      onVisibleChanged: if (visible) requestPaint()
      onPaint: {
        // A hidden canvas still paints when asked, and every zoom asks: with
        // the pattern off, zooming out to 25% drew 7,700 dots a step that
        // nobody saw, 33 ms of a 54 ms frame. It is drawn when it is shown.
        if (!grid.visible) return
        var ctx = getContext("2d")
        ctx.reset()
        var step = grid.step
        if (step < 8) return
        // Lines use one path and one stroke per repaint.
        if (grid.pattern === "Grid" || grid.pattern === "Ruled") {
          ctx.strokeStyle = board.theme.dotColor
          ctx.lineWidth = 1
          // A continuous line carries more ink than a dot; keep it behind the
          // notes. Snap to pixels so a stationary line stays crisp.
          ctx.globalAlpha = 0.65
          ctx.beginPath()
          if (grid.pattern === "Grid") {
            for (var gx = 0; gx < width; gx += step) {
              var px = Math.floor(gx) + 0.5
              ctx.moveTo(px, 0)
              ctx.lineTo(px, height)
            }
          }
          for (var gy = 0; gy < height; gy += step) {
            var py = Math.floor(gy) + 0.5
            ctx.moveTo(0, py)
            ctx.lineTo(width, py)
          }
          ctx.stroke()
          return
        }
        ctx.fillStyle = board.theme.dotColor
        var r = Math.max(1, 1.2 * board.ctl.zoom)
        // On a single-density screen an integer-aligned unit circle
        // covers exactly a quarter of its area in each of four pixels.
        // Stamp those pixels directly instead of tracing 12,000 arcs
        // at overview zoom. Keep the curves for subpixel and HiDPI dots.
        if (r === 1 && Number.isInteger(step) && Screen.devicePixelRatio === 1) {
          ctx.globalAlpha = Math.PI / 4
          for (var dx = 0; dx < width; dx += step)
            for (var dy = 0; dy < height; dy += step)
              ctx.fillRect(dx - 1, dy - 1, 2, 2)
          return
        }
        for (var x = 0; x < width; x += step)
          for (var y = 0; y < height; y += step) {
            ctx.beginPath()
            ctx.arc(x, y, r, 0, Math.PI * 2)
            ctx.fill()
          }
      }
      onWidthChanged: requestPaint()
      onHeightChanged: requestPaint()
    }
  }

  // Nodes take only the left button. A right click can reach the background
  // through a note, or through the empty part of a diagonal line's box.
  // Match the stroke reach of Node.qml without walking delegates on hover.
  function overForeground(x, y) {
    let wx = board.ctl.toWorldX(x), wy = board.ctl.toWorldY(y)
    for (let i = foregroundNodes.count - 1; i >= 0; i--) {
      const n = foregroundNodes.itemAt(i) as Node
      if (!n || !n.visible || n.ipinned) continue
      let dx = wx - n.x, dy = wy - n.y
      if (dx < 0 || dy < 0 || dx > n.width || dy > n.height) continue
      if (!n.isLine || Store.nearLine(n.lineEnds, n.width, n.height, dx, dy, 8 / board.ctl.zoom)) return true
    }
    return false
  }

  function selectConnectorAt(x, y, right) {
    if (!board.ctl.boardLoaded || !board.ctl.links.count || board.ctl.showPinned
        || board.ctl.linkingFrom >= 0 || board.ctl.gluingFrom >= 0 || board.ctl.finding) return false
    var hit = board.pickConnector(x, y)
    if (!hit || (right && board.overForeground(x, y))) return false
    board.ctl.selectLink(hit.from, hit.to)
    return true
  }

  // Background: left drag draws a marquee, right drag pans, wheel zooms,
  // double-click leaves a note. The middle button is not listed because it
  // never reaches here: the pan surface further down owns it for the whole
  // canvas, so a middle drag pans the same way whether it starts on bare
  // canvas or on top of something.
  MouseArea {
    anchors.fill: parent
    acceptedButtons: Qt.LeftButton | Qt.RightButton
    property real lastX: 0
    property real lastY: 0
    property bool panning: false
    property bool additive: false
    property int pressedOn: -1
    // A right button that never moved is a click, not a pan: the one gesture
    // that asks what can be done with what is selected.
    property bool dragged: false

    onPressed: function (mouse) {
      pressedOn = board.ctl.docSerial
      lastX = mouse.x
      lastY = mouse.y
      dragged = false
      additive = (mouse.modifiers & Qt.ShiftModifier) !== 0
      // Backgrounds answer to the camera rather than the marquee: marks never
      // reach them, so a rectangle there would cost the pan and buy nothing.
      panning = mouse.button !== Qt.LeftButton || board.ctl.showPinned
      if (!panning) {
        marquee.fromX = board.ctl.toWorldX(mouse.x)
        marquee.fromY = board.ctl.toWorldY(mouse.y)
        marquee.toX = marquee.fromX
        marquee.toY = marquee.fromY
        marquee.dragging = true
      }
      board.focusKeys()
    }
    onReleased: function (mouse) {
      panning = false
      if (pressedOn !== board.ctl.docSerial) { marquee.dragging = false; return }
      if (mouse.button === Qt.RightButton && !dragged) {
        board.selectConnectorAt(mouse.x, mouse.y, true)
        board.ctl.beginSelectionActions()
        return
      }
      if (!marquee.dragging) return
      var caught = marquee.wide
      marquee.dragging = false
      if (caught) {
        if (!additive) board.ctl.selectOnly(-1)
        board.ctl.markInRect(marquee.fromX, marquee.fromY, marquee.toX, marquee.toY, additive)
      } else if (!board.selectConnectorAt(mouse.x, mouse.y, false) && !additive
                 && board.ctl.linkingFrom < 0 && board.ctl.gluingFrom < 0) board.ctl.selectOnly(-1)
    }
    onCanceled: {
      panning = false
      marquee.dragging = false
    }
    onPositionChanged: function (mouse) {
      if (marquee.dragging) {
        marquee.toX = board.ctl.toWorldX(mouse.x)
        marquee.toY = board.ctl.toWorldY(mouse.y)
        return
      }
      if (!panning) return
      if (Math.abs(mouse.x - lastX) + Math.abs(mouse.y - lastY) > 0) dragged = true
      board.ctl.panBy(mouse.x - lastX, mouse.y - lastY)
      lastX = mouse.x
      lastY = mouse.y
    }
    onDoubleClicked: function (mouse) {
      if (mouse.button !== Qt.LeftButton) return
      marquee.dragging = false
      if (board.ctl.linkingFrom >= 0 || board.ctl.gluingFrom >= 0 || board.ctl.showPinned || board.ctl.finding) return
      if (board.selectConnectorAt(mouse.x, mouse.y, false)) { board.ctl.beginLinkEdit(); return }
      board.ctl.addItem("note", board.ctl.toWorldX(mouse.x), board.ctl.toWorldY(mouse.y))
    }
    onWheel: function (wheel) {
      if (wheel.angleDelta.y === 0) return
      board.ctl.zoomAt(wheel.x, wheel.y, wheel.angleDelta.y > 0 ? 1.12 : 1 / 1.12)
    }
  }

  Item {
    id: backgroundWorld
    objectName: "background-world"
    anchors.fill: parent
    transform: [
      Scale { xScale: board.ctl.zoom; yScale: board.ctl.zoom },
      Translate { x: board.ctl.camX; y: board.ctl.camY }
    ]
  }

  // Keep the normal strokes intact while browsing items or connectors.
  // A pan moves both layers together if the entire drawing was in view.
  Item {
    anchors.fill: parent
    clip: true
    Item {
      id: linkLayer
      width: parent.width
      height: parent.height
      x: board.linkDrawing ? board.toPixel(board.ctl.camX - board.linkDrawing.camX) : 0
      y: board.linkDrawing ? board.toPixel(board.ctl.camY - board.linkDrawing.camY) : 0
      onWidthChanged: board.repaintLinks(true)
      onHeightChanged: board.repaintLinks(true)
      Canvas {
        id: linkCanvas
        objectName: "connectors"
        anchors.fill: parent
        // A single-pixel, unfiltered stroke is much cheaper on the CPU in
        // dense views. Keep translucency at crossings and always smooth the
        // highlighted overlay. Qt sets up antialiasing before onPaint, so
        // handle the first frame of a newly loaded dense board here too.
        readonly property bool dense: board.ctl.links.count > 2000
          && (!board.linkDrawing || board.linkDrawing.total !== board.ctl.links.count
              || board.linkDrawing.lines.length > 2000)
        antialiasing: !dense
        onDenseChanged: if (board.linkDrawing) requestPaint()
        onPaint: {
          var ctx = getContext("2d")
          ctx.reset()
          var drawing = board.currentLines()
          ctx.strokeStyle = board.theme.connector
          ctx.fillStyle = board.theme.connector
          ctx.lineWidth = linkCanvas.dense ? 1 : Math.max(1, 1.5 * drawing.zoom)
          ctx.lineCap = "butt"
          ctx.lineJoin = "round"
          ctx.globalAlpha = board.theme.connectorAlpha
          Store.paintConnectors(ctx, drawing.lines, drawing.zoom, drawing.camX, drawing.camY)
        }
      }
      Canvas {
        id: linkOverlay
        objectName: "connector-overlay"
        anchors.fill: parent
        visible: board.linkLabels.length > 0 || board.ctl.linkingFrom >= 0
          || (board.ctl.links.count > 0 && (board.ctl.selectedIndex >= 0 || !!board.ctl.selectedLink))
        onVisibleChanged: if (visible) requestPaint()
        onPaint: {
          // Qt also calls onPaint on a hidden canvas after requestPaint().
          if (!linkOverlay.visible) return
          var ctx = getContext("2d")
          ctx.reset()
          var drawing = board.currentLines(), details = board.linkDetails(drawing)
          var zoom = drawing.zoom, camX = drawing.camX, camY = drawing.camY
          ctx.strokeStyle = board.theme.accent
          ctx.fillStyle = board.theme.accent
          ctx.globalAlpha = 0.95
          ctx.lineCap = "butt"
          ctx.lineJoin = "round"
          ctx.lineWidth = details.selected ? Math.max(2.5, 2.4 * zoom) : Math.max(1.75, 1.8 * zoom)
          Store.paintConnectors(ctx, details.marked, zoom, camX, camY)
          var si = board.linkIndex[board.ctl.linkingFrom], index = board.ctl.selectedIndex
          var items = board.ctl.items
          if (si !== undefined && index >= 0 && index < items.count && si !== index) {
            const preview = Store.connectorGeometry(items.get(si), items.get(index), drawing.head, 2 / zoom)
            if (preview.visible) {
              ctx.globalAlpha = 0.9
              ctx.setLineDash([6, 5])
              Store.paintConnectors(ctx, [preview], zoom, camX, camY)
              ctx.setLineDash([])
            }
          }
          Store.paintConnectorLabels(ctx, details.labels, board.theme, labelMetrics.font.pixelSize)
        }
      }
    }
  }

  // Read through the controller once for the board. Every delegate
  // compares the typed row number when the cursor moves.
  readonly property int cursorIndex: board.ctl.selectedIndex

  // Foreground items are above backgrounds and connectors.
  Item {
    id: foregroundWorld
    objectName: "foreground-world"
    anchors.fill: parent
    transform: [
      Scale { xScale: board.ctl.zoom; yScale: board.ctl.zoom },
      Translate { x: board.ctl.camX; y: board.ctl.camY }
    ]

    Repeater {
      id: foregroundNodes
      model: board.ctl.items
      delegate: Node {
        ctl: board.ctl
        cursor: index >= 0 && board.cursorIndex === index
        parent: ipinned ? backgroundWorld : foregroundWorld
        // Stacked by place on the board rather than left to the repeater: it
        // stands each item after the one before it, and cannot once that one
        // is a background living in the other layer — so an item brought
        // forward over a board that starts with one stayed where it was.
        // The line under the cursor comes to the top while it is there: an
        // end glued to a shape has its handle on the shape, and under the
        // shape it could be neither seen nor taken.
        z: index + (cursor && isLine ? Store.MAX_ITEMS : 0)
      }
    }
  }

  // Alignment guides while a drag is lined up with another item: hairlines
  // in screen space, so they stay one pixel wide at any zoom. A guide marked
  // `glue` is the item a dragged line end will be glued to, ringed a few
  // pixels outside its box.
  Repeater {
    objectName: "align-guides"
    model: board.ctl.guides
    delegate: Rectangle {
      required property var modelData
      readonly property bool ring: modelData.glue === true
      readonly property real pad: ring ? 4 : 0
      readonly property real sx1: modelData.x1 * board.ctl.zoom + board.ctl.camX
      readonly property real sy1: modelData.y1 * board.ctl.zoom + board.ctl.camY
      readonly property real sx2: modelData.x2 * board.ctl.zoom + board.ctl.camX
      readonly property real sy2: modelData.y2 * board.ctl.zoom + board.ctl.camY
      x: Math.round(Math.min(sx1, sx2) - pad)
      y: Math.round(Math.min(sy1, sy2) - pad)
      width: Math.max(1, Math.abs(sx2 - sx1) + 2 * pad)
      height: Math.max(1, Math.abs(sy2 - sy1) + 2 * pad)
      color: ring ? "transparent" : board.theme.accent
      border.color: board.theme.accent
      border.width: ring ? 2 : 0
      opacity: 0.8
    }
  }

  // Held in world coordinates, so a zoom part-way through a drag keeps the
  // rectangle over the items it started on; only the drawing comes back to
  // the screen. Below the keyboard owner, above everything it selects.
  Rectangle {
    id: marquee
    property bool dragging: false
    property real fromX: 0
    property real fromY: 0
    property real toX: 0
    property real toY: 0
    // Not "left" and "top": those are final on Item, and shadowing them stops
    // Board.qml loading at all under the shell's Qt.
    readonly property real screenLeft: Math.min(board.ctl.toScreenX(fromX), board.ctl.toScreenX(toX))
    readonly property real screenTop: Math.min(board.ctl.toScreenY(fromY), board.ctl.toScreenY(toY))
    // A few pixels of slack, so a plain click on the canvas stays a click.
    readonly property bool wide: Math.abs(board.ctl.toScreenX(toX) - board.ctl.toScreenX(fromX)) > 4
                                 || Math.abs(board.ctl.toScreenY(toY) - board.ctl.toScreenY(fromY)) > 4
    visible: dragging && wide
    x: screenLeft
    y: screenTop
    width: Math.abs(board.ctl.toScreenX(toX) - board.ctl.toScreenX(fromX))
    height: Math.abs(board.ctl.toScreenY(toY) - board.ctl.toScreenY(fromY))
    color: Qt.rgba(board.theme.accent.r, board.theme.accent.g, board.theme.accent.b, 0.12)
    border.width: board.theme.borderWidth
    border.color: board.theme.accent
    radius: board.theme.cornerRadius
  }

  // A pasted picture is measured before it is placed, so it lands at its own
  // proportions rather than in a box that squashes it. Never shown: only an
  // open board has a scene that will load an image at all, which is why this
  // lives here rather than on the controller.
  Image {
    id: sizeProbe
    visible: false
    cache: false
    asynchronous: true
    property string pending: ""
    // Loaded only once the file has been checked, like every picture
    // (ctl.pictureState); one refused is finished as one that could not be
    // read is.
    readonly property string checked: pending !== "" ? board.ctl.pictureState(pending) : ""
    // On the next turn: finishing clears pending, which this is bound to.
    onCheckedChanged: Qt.callLater(sizeProbe.load)
    function load() {
      if (pending === "" || checked === "waiting") return
      if (checked !== "") { finish(0, 0); return }
      var url = board.ctl.imagePath(pending)
      if (String(source) !== url) source = url
    }
    function finish(w, h) {
      var name = pending
      pending = ""
      source = ""
      board.ctl.pasteImage(name, w, h)
    }
    onStatusChanged: {
      if (pending === "" || (sizeProbe.status !== Image.Ready && sizeProbe.status !== Image.Error)) return
      // Read off before the source is cleared: clearing it takes the natural
      // size with it.
      finish(sizeProbe.status === Image.Ready ? sizeProbe.implicitWidth : 0,
             sizeProbe.status === Image.Ready ? sizeProbe.implicitHeight : 0)
    }
  }

  // Reject external offers before reading any payload. Qt's Wayland reader
  // has no total byte limit, so checking URLs after access is already too late.
  // Images can still be pasted through the bounded clipboard helper.
  DropArea {
    objectName: "external-drop-guard"
    anchors.fill: parent
    onEntered: function (drag) { drag.accepted = false }
    onDropped: function (drop) { drop.accepted = false }
  }

  // Keyboard owner. Lives above the canvas so Escape always lands here.
  Item {
    id: keys
    objectName: "board-keys"
    anchors.fill: parent
    // Focus moves between the canvas and the browser declaratively. Leaving
    // both claiming it strands the keyboard on whichever hid last.
    focus: !board.ctl.browsing

    // What a screen reader hears on the canvas: the board, and the item the
    // keyboard is on. It lives here, on the one thing that holds focus, rather
    // than on each item: Accessible on the delegates broke grabToImage, which
    // the PNG export and the screenshot harness both go through (Node.qml).
    // The text is cut short; a note may hold a megabyte of it.
    Accessible.role: Accessible.Pane
    Accessible.name: board.ctl.t("Board %1", board.ctl.boardTitle)
    Accessible.description: keys.describeSelection()
    function describeSelection() {
      var link = board.ctl.selectedLink
      if (link) {
        const from = keys.endpoint(link.from), to = keys.endpoint(link.to)
        return link.label ? board.ctl.t("Connector from %1 to %2, labeled %3", from, to, link.label)
                          : board.ctl.t("Connector from %1 to %2", from, to)
      }
      var at = board.ctl.selectedIndex, count = board.ctl.items.count
      if (at < 0 || at >= count)
        return count === 0 ? board.ctl.t("Empty") : board.ctl.tn("%1 item, none selected", "%1 items, none selected", count)
      var item = board.ctl.items.get(at)
      var kind = Store.itemKindName(item.kind, board.ctl.tv)
      var text = item.itext.length > 200 ? item.itext.slice(0, 200) + "…" : item.itext
      return board.ctl.t("%1 %2 of %3", kind, at + 1, count) + (item.ipinned ? board.ctl.t(", in the background") : "")
        + (board.ctl.linkingFrom >= 0 || board.ctl.gluingFrom >= 0 ? board.ctl.t(", connecting") : "") + (text !== "" ? ": " + text : "")
    }

    function endpoint(id) {
      var at = Store.indexOfId(board.ctl.items, id)
      if (at < 0) return String(id)
      var item = board.ctl.items.get(at)
      return item.itext.slice(0, 48).replace(/\s+/g, " ").trim()
        || board.ctl.t("%1 %2", Store.itemKindName(item.kind, board.ctl.tv), id)
    }

    // Printable keys are a table rather than a ladder of else-ifs: adding a
    // command is one line, and the cheat sheet is the only other place to
    // touch.
    readonly property var commands: ({
      // The top letter row makes things, left to right as a drawing app's
      // toolbar reads: q w e r t z on the QWERTZ keyboard this was laid out on.
      // Matched on the character typed, so each layout keeps its own row
      // letters.
      "q": function () { board.ctl.addRelative("note") },
      "w": function () { board.ctl.addRelative("rect") },
      "e": function () { board.ctl.addRelative("ellipse") },
      "r": function () { board.ctl.addRelative("diamond") },
      "t": function () { board.ctl.addRelative("line") },
      // z glues rather than only making: on a shape, then on another shape
      // or an arrow, it joins or attaches them (BoardPane.glueKey).
      "z": function () { board.ctl.glueKey() },
      "Z": function () { board.ctl.unglueTargets() },
      "p": function () { board.ctl.togglePin() },
      "P": function () { board.ctl.togglePinnedSelection() },
      "s": function () { board.ctl.cycleKind() },
      "c": function () { board.ctl.recolorItem() },
      " ": function () { board.ctl.toggleMark() },
      "a": function () { board.ctl.markAll() },
      "u": function () { board.ctl.undo() },
      "i": function () { board.ctl.editSelected() },
      "x": function () { board.ctl.toggleLinking() },
      "X": function () { board.ctl.unlinkSelected() },
      "v": function () { board.ctl.toggleSplit("side-by-side") },
      "V": function () { board.ctl.toggleSplit("stacked") },
      "o": function () { board.ctl.otherPane() },
      "g": function () { board.ctl.beginArrange() },
      "/": function () { board.ctl.beginFind() },
      "m": function () { board.ctl.toggleMenu() },
      "f": function () { board.ctl.fitToItems() },
      "b": function () { board.ctl.openBrowser() },
      "0": function () { board.ctl.resetView() },
      "+": function () { board.ctl.zoomCentre(1.2) },
      "=": function () { board.ctl.zoomCentre(1.2) },
      "-": function () { board.ctl.zoomCentre(1 / 1.2) },
      "?": function () { board.ctl.toggleHelp() },
      ":": function () { board.ctl.beginPalette() },
      ".": function () { board.ctl.beginSelectionActions() },
      "]": function () { board.ctl.layerTargets("forward") },
      "[": function () { board.ctl.layerTargets("backward") },
      "}": function () { board.ctl.layerTargets("front") },
      "{": function () { board.ctl.layerTargets("back") }
    })

    // Matched on key codes as well as text: holding Ctrl turns the letter in
    // event.text into a control character, so text alone would miss.
    function direction(key, text) {
      if (key === Qt.Key_Left || key === Qt.Key_H || text === "h" || text === "H") return [-1, 0]
      if (key === Qt.Key_Right || key === Qt.Key_L || text === "l" || text === "L") return [1, 0]
      if (key === Qt.Key_Up || key === Qt.Key_K || text === "k" || text === "K") return [0, -1]
      if (key === Qt.Key_Down || key === Qt.Key_J || text === "j" || text === "J") return [0, 1]
      return null
    }

    // Held, ctrl turns the bar's hints into what ctrl does: they stay while it
    // is down, through any chords made with it, and go when it is let go of.
    property bool ctrlHeld: false
    onActiveFocusChanged: if (!activeFocus) keys.ctrlHeld = false
    Keys.onReleased: function (event) { if (event.key === Qt.Key_Control) keys.ctrlHeld = false }

    Keys.onPressed: function (event) {
      if (board.ctl.editingLink) {
        board.linkEditKey(event)
        event.accepted = true
        return
      }
      if (event.key === Qt.Key_Control) { keys.ctrlHeld = true; return }
      if (event.key !== Qt.Key_Escape && (event.modifiers & (Qt.ControlModifier | Qt.MetaModifier)) === 0
          && board.ctl.strayKey()) { event.accepted = true; return }
      // A key without ctrl means it was let go of where this could not see.
      if ((event.modifiers & Qt.ControlModifier) === 0) keys.ctrlHeld = false
      if (board.ctl.pointerEdit) {
        board.ctl.finishPointerEdit(true)
        // Escape cancels this gesture only; it must not also dismiss the board.
        if (event.key === Qt.Key_Escape) { event.accepted = true; return }
      }
      if (board.ctl.helpVisible) {
        if (event.key === Qt.Key_Escape || event.key === Qt.Key_F1 || event.text === "?") board.ctl.helpVisible = false
        else if (event.key === Qt.Key_Down || event.text === "j") help.scroll(board.theme.fontBody * 2)
        else if (event.key === Qt.Key_Up || event.text === "k") help.scroll(-board.theme.fontBody * 2)
        else if (event.key === Qt.Key_PageDown) help.scroll(help.height * 0.8)
        else if (event.key === Qt.Key_PageUp) help.scroll(-help.height * 0.8)
        event.accepted = true
        return
      }
      var ctrl = (event.modifiers & Qt.ControlModifier) !== 0
      var shift = (event.modifiers & Qt.ShiftModifier) !== 0

      // The menu is open: the keyboard walks it. Anything that is not one of
      // these closes it without running its usual command, the same rule the
      // arrange mode follows.
      if (board.ctl.menuVisible) {
        var md = keys.direction(event.key, event.text)
        if (event.key === Qt.Key_Escape || event.text === "m") board.ctl.toggleMenu()
        else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) board.ctl.runMenu(board.ctl.menuIndex)
        else if (event.key === Qt.Key_Tab) board.ctl.moveMenu(shift ? -1 : 1)
        else if (event.key === Qt.Key_Backtab) board.ctl.moveMenu(-1)
        else if (md) board.ctl.moveMenu(md[0] !== 0 ? md[0] : md[1])
        else board.ctl.menuVisible = false
        event.accepted = true
        return
      }

      // Two versions of the board, and a question that does not go away. It
      // takes the keyboard while it is up, but closing it decides nothing.
      if (board.ctl.conflictVisible) {
        var cd = keys.direction(event.key, event.text)
        // A key still held from before the question came up answers nothing.
        if (event.isAutoRepeat && !cd) { event.accepted = true; return }
        if (event.key === Qt.Key_Escape) board.ctl.endConflictChoice()
        else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) board.ctl.runConflictChoice()
        else if (event.text === "1") { board.ctl.conflictIndex = 0; board.ctl.runConflictChoice() }
        else if (event.text === "2") { board.ctl.conflictIndex = 1; board.ctl.runConflictChoice() }
        else if (event.text === "3") { board.ctl.conflictIndex = 2; board.ctl.runConflictChoice() }
        else if (event.key === Qt.Key_Tab) board.ctl.moveConflict(shift ? -1 : 1)
        else if (event.key === Qt.Key_Backtab) board.ctl.moveConflict(-1)
        else if (cd) board.ctl.moveConflict(cd[1] !== 0 ? cd[1] : cd[0])
        event.accepted = true
        return
      }

      // The palette is open: the query is a text field with the keyboard in
      // it, so what reaches here is what the field does not want. The list is
      // walked with the arrows or tab rather than j and k — here those are
      // letters, the same way they are while finding.
      if (board.ctl.paletteVisible) {
        board.paletteKey(event)
        // Nothing else on the board runs while the palette is up, whether or
        // not the field has the keyboard: a letter typed at it is a letter.
        event.accepted = true
        return
      }

      // The query is a text field with the keyboard in it, so what reaches
      // here while finding is what the field does not want. Enter steps to the
      // next match rather than ending, because stepping is the common case.
      if (board.ctl.finding) {
        board.findKey(event)
        return
      }

      // Waiting for the second key of g. Anything that is not one of the
      // choices cancels, rather than being taken as the command it usually is:
      // a mistyped arrange should do nothing, not delete something.
      if (board.ctl.arranging) {
        var ad = keys.direction(event.key, event.text)
        if (ad && shift) board.ctl.spreadTargets(ad[0] !== 0 ? "x" : "y")
        else if (ad) board.ctl.alignTargets(ad[0] < 0 ? "left" : ad[0] > 0 ? "right"
                                           : ad[1] < 0 ? "top" : "bottom")
        else if (event.text === "c") board.ctl.alignTargets("centreX")
        else if (event.text === "m") board.ctl.alignTargets("centreY")
        else board.ctl.cancelArrange()
        event.accepted = true
        return
      }

      // Omarchy normally forwards Super+C/V as Ctrl+C/V. Handle Meta
      // directly too when the compositor leaves those chords to the app.
      if ((event.modifiers & Qt.MetaModifier) !== 0) {
        if (event.key === Qt.Key_C) board.ctl.copySelection()
        else if (event.key === Qt.Key_V) board.ctl.pasteClipboard()
        else return
        event.accepted = true
        return
      }

      if (ctrl) {
        // Ctrl plus a movement key resizes, the same way Shift plus one moves.
        // A line has no size to pull, so it aims instead: ctrl moves the
        // head, ctrl+shift the tail.
        var rd = keys.direction(event.key, "")
        if (rd && board.ctl.selectedLink) { event.accepted = true; return }
        if (rd && board.ctl.lineInHand() >= 0) board.ctl.moveLineEnd(shift ? 0 : 1, rd[0], rd[1])
        else if (rd) board.ctl.resizeSelected(rd[0], rd[1])
        else if (event.key === Qt.Key_R) board.ctl.redo()
        else if (event.key === Qt.Key_Z) shift ? board.ctl.redo() : board.ctl.undo()
        else if (event.key === Qt.Key_S && shift) board.ctl.exportBoard()
        else if (event.key === Qt.Key_S) board.ctl.saveNow()
        else if (event.key === Qt.Key_N) board.ctl.newBoard()
        else if (event.key === Qt.Key_C) board.ctl.copySelection()
        else if (event.key === Qt.Key_D) board.ctl.duplicateTargets()
        else if (event.key === Qt.Key_V) board.ctl.pasteClipboard()
        else if (event.key === Qt.Key_O) board.ctl.importBoard()
        else if (event.key === Qt.Key_E) board.ctl.choosePng("theme")
        else if (event.key === Qt.Key_P) board.ctl.beginPalette()
        else return
        event.accepted = true
        return
      }

      // Movement does double duty: bare keys move the selection, shifted keys
      // carry the selected item along with them.
      var d = keys.direction(event.key, event.text)
      if (d) {
        if (!shift || !board.ctl.selectedLink) board.ctl.move(d[0], d[1], shift)
        event.accepted = true
        return
      }

      if (event.key === Qt.Key_Escape) board.ctl.back()
      else if (event.key === Qt.Key_F2) board.ctl.renameBoard()
      // Off w, which the top row of making keys took; F11 is fullscreen elsewhere.
      else if (event.key === Qt.Key_F11) board.ctl.toggleWindowMode()
      else if (event.key === Qt.Key_F1) board.ctl.toggleHelp()
      else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) board.ctl.editSelected()
      else if (event.key === Qt.Key_Tab) board.ctl.selectNext(1)
      else if (event.key === Qt.Key_Backtab) board.ctl.selectNext(-1)
      // Delete and Backspace, and nothing shorter. `d` sat in the table beside
      // s, c and e, so a finger one key out destroyed what it was aiming at;
      // the two keys that mean delete everywhere else say so themselves.
      else if (event.key === Qt.Key_Delete || event.key === Qt.Key_Backspace) board.ctl.removeTargets()
      else if (event.key === Qt.Key_Space) board.ctl.toggleMark()
      else {
        var run = keys.commands[event.text]
        if (!run) return
        run()
      }
      event.accepted = true
    }
  }

  // Middle drag pans, wherever it starts. It sits above the canvas and
  // everything drawn on it, and below the header, the panels and the browser,
  // which own their own input.
  //
  // Above the items on purpose. A middle press used to land on whatever was
  // under it: on an item it selected and then deleted it, and on a note being
  // typed in it reached the editor underneath, where the middle button pastes
  // the primary selection. Taking the button away from each of those in turn
  // leaves the next one to find. Taking it here means none of them are ever
  // offered it, so a pan cannot select, move, resize, type into, paste over or
  // delete what it crosses — and a middle press that never moves does nothing
  // at all.
  //
  // The displacement is read in screen pixels and handed to the camera
  // unchanged, so the board keeps up with the pointer at any zoom. Measuring
  // it inside an item would give world units instead, which is a pan that
  // runs four times too fast at 400%.
  //
  // Only the middle button is accepted, so a left press, a right press, a
  // hover and the wheel all fall straight through to what is underneath. It
  // sets no cursor shape for the same reason: an item's own cursor still wins.
  MouseArea {
    id: panSurface
    objectName: "pan-surface"
    anchors.fill: parent
    acceptedButtons: Qt.MiddleButton
    property real lastX: 0
    property real lastY: 0
    onPressed: function (mouse) {
      panSurface.lastX = mouse.x
      panSurface.lastY = mouse.y
    }
    onPositionChanged: function (mouse) {
      board.ctl.panBy(mouse.x - panSurface.lastX, mouse.y - panSurface.lastY)
      panSurface.lastX = mouse.x
      panSurface.lastY = mouse.y
    }
  }

  // The board steps back while a panel is asking for attention, as the desktop
  // does behind the shell's own menu. Over the canvas and under the header,
  // whose line goes on saying what the keys do in that panel.
  // The browser dims everything itself, header and all, as it covers it.
  Rectangle {
    objectName: "panel-scrim"
    anchors.fill: parent
    visible: board.ctl.paletteVisible || board.ctl.conflictVisible || board.ctl.helpVisible
    // The kit's scrim behind the menu, as the browser's is.
    color: Kit.Color.menu.scrim
  }

  BoardToolbar {
    id: toolbar
    objectName: "board-toolbar"
    ctl: board.ctl
    anchors { top: parent.top; left: parent.left; right: parent.right; margins: board.theme.sp(16) }
    height: implicitHeight
    visible: !board.ctl.browsing && !board.ctl.helpVisible
    lineWidth: linkLine.visible ? linkLine.implicitWidth : findLine.visible ? findLine.implicitWidth : hintLine.visible ? hintLine.natural
      : status.visible ? status.implicitWidth : 0
    lineHeight: linkLine.visible ? linkLine.height : findLine.visible ? findLine.height : hintLine.visible ? hintLine.height
      : status.visible ? status.height : 0
  }

  Column {
    width: parent.width - board.theme.sp(64)
    anchors.horizontalCenter: parent.horizontalCenter
    y: toolbar.y + toolbar.height + Math.max(24, (board.height-toolbar.height-height)/2 - 32)
    spacing: board.theme.sp(12)
    visible: board.ctl.boardLoaded && board.ctl.items.count === 0 && !board.ctl.browsing && !board.ctl.helpVisible
    Text {
      textFormat: Text.PlainText
      anchors.horizontalCenter: parent.horizontalCenter
      text: board.ctl.t("Start with a thought.")
      color: board.theme.foreground
      font.family: board.theme.fontFamily
      font.pixelSize: board.theme.fontHeading
    }
    Text {
      anchors.horizontalCenter: parent.horizontalCenter
      textFormat: Text.StyledText
      text: Store.hintLine(Store.START_HINTS, board.ctl.accentMarkup, null, board.ctl.tv)
      width: parent.width
      wrapMode: Text.Wrap
      horizontalAlignment: Text.AlignHCenter
      color: board.theme.foreground
      font.family: board.theme.fontFamily
      font.pixelSize: board.theme.fontBody
    }
  }

  Rectangle {
    id: banner
    objectName: "backgrounds-banner"
    anchors { left: parent.left; right: parent.right; top: toolbar.bottom; topMargin: board.theme.sp(8); margins: board.theme.sp(16) }
    height: board.theme.sp(36)
    visible: board.ctl.showPinned
    color: board.theme.accent
    Text {
      textFormat: Text.PlainText
      anchors.centerIn: parent
      // Names the mode only: the keys live on the line below, where they live
      // for every other mode. Saying them twice, differently, was worse than
      // saying them once.
      text: board.ctl.t("BACKGROUNDS")
      color: board.theme.canvasBackground
      font.family: board.theme.fontFamily
      font.pixelSize: board.theme.fontBody
    }
  }

  // Where the palette goes, for the same reason, and never both at once.
  Conflict {
    id: conflictPanel
    objectName: "conflict-panel"
    ctl: board.ctl
    anchors.horizontalCenter: parent.horizontalCenter
    // Below the header as tall as it is, not a fixed distance below its top:
    // its line wraps in a narrow window, and a second row of it drew over the
    // top of the panel.
    y: board.canvasTop + board.theme.sp(8)
  }

  // Under the header, where the eye already is when a command is wanted, and
  // above the canvas because it is a mode rather than part of the board.
  Commands {
    id: commandPalette
    objectName: "command-palette"
    ctl: board.ctl
    board: board
    anchors.horizontalCenter: parent.horizontalCenter
    y: board.canvasTop + board.theme.sp(8)
  }

  // The board browser sits above the canvas and takes the keyboard while open.
  Browser {
    anchors.fill: parent
    ctl: board.ctl
    library: board.ctl.library
    shown: board.ctl.browsing
  }

  // Help consumes input so browsing shortcuts cannot edit the board behind it,
  // and every button of it: the pan surface is underneath, and the canvas is
  // not something to be moved around behind a panel covering it.
  MouseArea {
    anchors.fill: parent
    visible: board.ctl.helpVisible
    acceptedButtons: Qt.AllButtons
    onClicked: function (mouse) { if (mouse.button === Qt.LeftButton) board.ctl.helpVisible = false }
  }
  Help {
    id: help
    objectName: "help-panel"
    anchors.centerIn: parent
    ctl: board.ctl
  }

  // What the palette's query field does not own. Two callers: the field, which
  // has the keyboard while the palette is up, and the board's handler behind
  // it, so a field that has somehow not been given the keyboard cannot leave
  // the board running commands under the panel.
  function paletteKey(event) {
    var ctrl = (event.modifiers & Qt.ControlModifier) !== 0
    if (event.key === Qt.Key_Escape) board.ctl.endPalette()
    else if (event.key === Qt.Key_Backspace && board.ctl.paletteQuery === "" && board.ctl.paletteGroup !== "")
      board.ctl.leaveGroup()
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) board.ctl.runPaletteChoice()
    else if (event.key === Qt.Key_Down || event.key === Qt.Key_Tab) board.ctl.movePalette(1)
    else if (event.key === Qt.Key_Up || event.key === Qt.Key_Backtab) board.ctl.movePalette(-1)
    else if (ctrl && event.key === Qt.Key_N) board.ctl.movePalette(1)
    else if (ctrl && event.key === Qt.Key_P) board.ctl.movePalette(-1)
    else return
    event.accepted = true
  }

  // What the query field does not own. The field has the keyboard while
  // finding, so this is what it hands back; the board's own handler calls the
  // same function, because a field that has somehow not been given the
  // keyboard must not leave escape meaning "close the board".
  function findKey(event) {
    if (event.key === Qt.Key_Escape) board.ctl.endFind()
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) board.ctl.nextMatch()
    else return
    event.accepted = true
  }

  function linkEditKey(event) {
    if (event.key === Qt.Key_Escape) board.ctl.cancelLinkEdit()
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) board.ctl.commitLinkEdit(linkField.text)
    else return
    event.accepted = true
  }

  // An outside press abandons the draft, then goes to the item or button
  // under the pointer. Leave the middle button for panning, as note editing
  // does. The two buttons in the editor work without a keyboard.
  MouseArea {
    anchors.fill: parent
    enabled: linkLine.visible
    acceptedButtons: Qt.LeftButton | Qt.RightButton
    onPressed: function (mouse) {
      if (!linkLine.contains(linkLine.mapFromItem(board, mouse.x, mouse.y))) board.ctl.cancelLinkEdit()
      mouse.accepted = false
    }
  }

  // The editor always has a home in the header, even when the line itself
  // is offscreen, behind another item, or shorter than the label.
  Item {
    id: linkLine
    visible: status.tier === "linkEdit"
    x: toolbar.x + toolbar.lineX
    y: toolbar.y + toolbar.lineY
    implicitWidth: Kit.Style.space(390)
    width: toolbar.lineSpan
    height: labelActions.height + (labelNotice.visible ? labelNotice.height + Kit.Style.spacing.xs : 0)
    Text {
      id: prompt
      anchors.verticalCenter: labelActions.verticalCenter
      color: Kit.Color.bar.text
      font.family: Kit.Style.font.family
      font.pixelSize: Kit.Style.font.body
      textFormat: Text.PlainText
      text: board.ctl.t("Label")
      visible: linkLine.width > implicitWidth + labelActions.width + Kit.Style.space(96)
    }
    Rectangle {
      anchors.left: parent.left
      anchors.leftMargin: prompt.visible ? prompt.width + Kit.Style.spacing.sm : 0
      anchors.right: labelActions.left
      anchors.rightMargin: Kit.Style.spacing.xs
      height: labelActions.height
      radius: Kit.Style.cornerRadius
      color: Kit.Color.menu.background
      border.color: Kit.Color.accent
      border.width: Kit.Style.normalBorderWidth
      Item {
        anchors { left: parent.left; right: parent.right; margins: Kit.Style.spacing.sm; verticalCenter: parent.verticalCenter }
        height: linkField.implicitHeight
        clip: true
        Text {
          textFormat: Text.PlainText
          anchors.verticalCenter: parent.verticalCenter
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.leftMargin: linkField.cursorRectangle.x + linkField.cursorRectangle.width + board.theme.sp(4)
          elide: Text.ElideRight
          visible: linkField.text === ""
          text: board.ctl.t("Connector label")
          color: Kit.Color.textFaint
          font.family: Kit.Style.font.family
          font.pixelSize: Kit.Style.font.body
        }
        LineField {
          id: linkField
          objectName: "connector-label"
          color: Kit.Color.menu.text
          selectionColor: Kit.Color.accent
          selectedTextColor: Kit.Color.menu.background
          font.family: Kit.Style.font.family
          font.pixelSize: Kit.Style.font.body
          maximumLength: Store.MAX_LINK_LABEL_LENGTH
          Accessible.role: Accessible.EditableText
          Accessible.name: board.ctl.t("Connector label")
          Accessible.description: board.ctl.t("Enter to save, Esc to cancel")
          takesPaste: board.ctl.editingLink && board.ctl.active && board.ctl.canEdit
          onPasteRequested: board.ctl.pasteInto(linkField)
          onKeyPressed: function (event) { board.linkEditKey(event) }
          readonly property bool wanted: board.ctl.editingLink
          onWantedChanged: {
            if (!wanted) {
              if (activeFocus && board.ctl.active) board.ctl.focusKeys()
              text = ""
              return
            }
            text = board.ctl.selectedLink ? board.ctl.selectedLink.label : ""
            forceActiveFocus()
            selectAll()
          }
          onActiveFocusChanged: if (!activeFocus && wanted) board.ctl.cancelLinkEdit()
        }
      }
    }
    Row {
      id: labelActions
      anchors.right: parent.right
      spacing: Kit.Style.spacing.xxs
      O.PanelActionButton {
        objectName: "save-label"
        iconText: "\uf00c"
        foreground: Kit.Color.bar.text
        hoverColor: Kit.Color.accent
        tooltipText: board.ctl.t("Save label (Enter)")
        Accessible.role: Accessible.Button
        Accessible.name: tooltipText
        Accessible.onPressAction: board.ctl.commitLinkEdit(linkField.text)
        onClicked: board.ctl.commitLinkEdit(linkField.text)
      }
      O.PanelActionButton {
        objectName: "cancel-label"
        iconText: "\uf00d"
        foreground: Kit.Color.bar.text
        hoverColor: Kit.Color.urgent
        tooltipText: board.ctl.t("Cancel (Esc)")
        Accessible.role: Accessible.Button
        Accessible.name: tooltipText
        Accessible.onPressAction: board.ctl.cancelLinkEdit()
        onClicked: board.ctl.cancelLinkEdit()
      }
    }
    Text {
      id: labelNotice
      anchors.top: labelActions.bottom
      anchors.topMargin: Kit.Style.spacing.xs
      width: linkLine.width
      visible: text !== ""
      elide: Text.ElideRight
      textFormat: Text.PlainText
      text: board.ctl.failureText
      color: Kit.Color.urgent
      font.family: Kit.Style.font.family
      font.pixelSize: Kit.Style.font.bodySmall
    }
  }

  // The find query, in the status line's place while it is being typed. A
  // drawn cursor after a string that only ever grew at the end could not be
  // moved through, selected, pasted into, or composed in a language that needs
  // an input method — and the board it searches can be written in one.
  Row {
    id: findLine
    visible: board.ctl.finding && !board.ctl.helpVisible && !board.ctl.browsing
    x: toolbar.x + toolbar.lineX + (toolbar.lineSpan - width) / 2
    y: toolbar.y + toolbar.lineY
    width: Math.min(toolbar.lineSpan, implicitWidth)
    height: implicitHeight

    Text {
      textFormat: Text.PlainText
      id: findLabel
      text: board.ctl.t("find: ")
      color: Kit.Color.bar.text
      opacity: 0.85
      font.family: Kit.Style.font.family
      font.pixelSize: Kit.Style.font.body
    }

    // Wide enough to see the caret in an empty query, and it grows with what
    // is typed rather than reserving a box the board has to look at. Past a
    // third of the board, the query scrolls inside it.
    Item {
      id: findView
      width: Math.max(board.theme.sp(24), Math.min(findField.implicitWidth + board.theme.sp(2), board.width / 3))
      height: findField.implicitHeight
      clip: true

      LineField {
        id: findField
        objectName: "find-field"
        color: Kit.Color.bar.text
        selectionColor: Kit.Color.accent
        selectedTextColor: Kit.Color.bar.background
        font.family: Kit.Style.font.family
        font.pixelSize: Kit.Style.font.body

        // Typed into, it is the query. Set from anywhere else — a test, the
        // screenshot harness, a find reopened on the query it had — it follows,
        // so the two cannot show different things. Both sides check before
        // writing, so neither can chase the other.
        Accessible.role: Accessible.EditableText
        Accessible.name: board.ctl.t("Find on this board")
        Accessible.description: board.ctl.tn("%1 match", "%1 matches", board.ctl.findCount)

        onTextChanged: board.ctl.setFindQuery(text)
        readonly property string query: board.ctl.findQuery
        onQueryChanged: if (findField.query !== findField.text) findField.text = findField.query

        // Deferred for the same reason the browser's field defers: whatever
        // else is being set as finding begins lands here on its own, and
        // selecting has to be the last thing that happens.
        readonly property bool wanted: board.ctl.finding
        onWantedChanged: {
          if (!wanted) { board.ctl.focusKeys(); return }
          Qt.callLater(function () {
            if (!board.ctl.finding) return
            findField.text = board.ctl.findQuery
            findField.forceActiveFocus()
            findField.selectAll()
          })
        }

        // Pasted text is read through the clipboard helper's limit rather than
        // by Qt, which reads all of it first: see BoardExchange.pasteInto.
        takesPaste: board.ctl.finding
        onPasteRequested: board.ctl.pasteInto(findField)

        // The board decides what these two mean; everything else is typing.
        onKeyPressed: function (event) { board.findKey(event) }
      }
    }

    Text {
      textFormat: Text.StyledText
      // As wide as it needs, and no wider: a Row is as wide as its children,
      // and one child claiming the rest of the window pushes the line it is
      // centred in over to the left. A theme with large text in a small window
      // wraps it instead, the way the status line it stands in for wrapped.
      width: Math.min(implicitWidth,
                      Math.max(0, toolbar.width - board.theme.sp(16) - findLabel.width - findView.width))
      wrapMode: Text.Wrap
      color: Kit.Color.bar.text
      opacity: 0.85
      font.family: Kit.Style.font.family
      font.pixelSize: Kit.Style.font.body
      text: (board.ctl.findQuery === "" ? ""
             : " · " + Store.escapeMarkup(board.ctl.findCount === 0 ? board.ctl.t("no match")
                        : board.ctl.tn("%1 match", "%1 matches", board.ctl.findCount)))
            + " · " + Store.hintLine(Store.FIND_HINTS, board.ctl.accentMarkup, null, board.ctl.tv)
    }
  }

  // In the header rather than at the far edge: the name, the commands and
  // whatever the board is saying are one block to look at, and the bottom of
  // the canvas is left to the board. The header says where: beside the name,
  // or under it when the line is too long for that.
  Text {
    id: status
    objectName: "board-status"
    x: toolbar.x + toolbar.lineX
    y: toolbar.y + toolbar.lineY
    width: toolbar.lineSpan
    horizontalAlignment: Text.AlignHCenter
    wrapMode: Text.Wrap
    // The bar's text, held back as its other secondary text is.
    color: Kit.Color.bar.text
    opacity: 0.85
    font.family: Kit.Style.font.family
    font.pixelSize: Kit.Style.font.body
    visible: status.tier !== "none" && status.tier !== "hints" && status.tier !== "linkEdit"
    // Markup, so a key can be a different colour from the word it sits in.
    // Everything reaching this line from a board file, a file name or the
    // keyboard is escaped on the way: this is the one place on the board that
    // renders tags, and a board is a file other people can send you.
    textFormat: Text.StyledText
    Accessible.role: Accessible.StaticText
    Accessible.name: status.text
    // The bar's hints, or ctrl's while it is held.
    readonly property var hints: keys.ctrlHeld
      ? Store.ctrlHints(keys.ctrlHeld && board.ctl.lineInHand() >= 0) : Store.BOARD_HINTS
    // Which of the things wanting this line gets it is decided in BoardStore,
    // by the same call the controller makes to know whether a failure is on
    // screen and its time is running. Here it is only joined and coloured.
    readonly property string tier: Store.statusTier(board.ctl.statusState())
    // Asked to close with either of the first and third unresolved, the line
    // says the next ask closes all the same.
    readonly property string closeAnyway: board.ctl.leaveWarned
      ? " · " + Store.hintMarkup("esc", board.ctl.t("close anyway"), board.ctl.accentMarkup) : ""
    readonly property string recoveryHint: Store.hintMarkup("b", board.ctl.t("review recovery files"), board.ctl.accentMarkup)
    text:
      status.tier === "saveError" ? Store.escapeMarkup(board.ctl.saveError) + status.closeAnyway
      : status.tier === "recovery" ? status.recoveryHint
      : status.tier === "trashIndexError" ? Store.escapeMarkup(board.ctl.library.trashIndexError) + status.closeAnyway
      : status.tier === "conflict"
      ? Store.escapeMarkup(board.ctl.t("%1 changed on disk", board.ctl.boardTitle)) + " · "
        + Store.hintMarkup("ctrl+s", board.ctl.t("choose which version to keep"), board.ctl.accentMarkup)
        + (board.ctl.library.recoveryMessage ? " · " + status.recoveryHint : "")
        + status.closeAnyway
      : status.tier === "damaged"
      ? Store.escapeMarkup(board.ctl.damageReason !== ""
          ? board.ctl.t("%1 %2 — not opening it", board.ctl.boardTitle, board.ctl.tv(board.ctl.damageReason))
          : board.ctl.t("%1 could not be read — not saving over it", board.ctl.boardTitle))
      // Escaped like any other text that has been through a file name or a
      // helper's output: this is the one place on the board that renders tags.
      : status.tier === "failure" ? Store.escapeMarkup(board.ctl.failureText)
      : status.tier === "palette"
      ? Store.escapeMarkup(board.ctl.t("commands")) + " · " + Store.hintLine(Store.PALETTE_HINTS, board.ctl.accentMarkup, null, board.ctl.tv)
      : status.tier === "arrange"
      ? Store.escapeMarkup(board.ctl.t("arrange")) + " · " + Store.hintLine(Store.ARRANGE_HINTS, board.ctl.accentMarkup, null, board.ctl.tv)
      : status.tier === "backgrounds"
      ? Store.escapeMarkup(board.ctl.t("backgrounds")) + " · " + Store.hintLine(Store.PINNED_HINTS, board.ctl.accentMarkup, null, board.ctl.tv)
      : status.tier === "editing"
      ? Store.hintMarkup("esc", board.ctl.t("done typing"), board.ctl.accentMarkup)
      : status.tier === "link"
      ? (board.ctl.canEdit ? Store.hintMarkup("enter", board.ctl.t("edit label"), board.ctl.accentMarkup) + " · " : "")
        + Store.hintMarkup(".", board.ctl.t("connector actions"), board.ctl.accentMarkup) + " · "
        + Store.hintMarkup("esc", board.ctl.t("back to item"), board.ctl.accentMarkup)
      // While the far end is being chosen, the line says what x will do to
      // this pair rather than what x is for: connect them, turn the one that
      // is already there round, or take it away. The controller works that out
      // from the same table addLink changes, so the line cannot promise one
      // thing and the board do another.
      : status.tier === "linking"
      ? Store.linkHint(board.ctl.linkOutcome, board.ctl.accentMarkup, board.ctl.tv)
      // The same for z: join, attach, or what to pick first.
      : status.tier === "gluing"
      ? Store.glueHint(board.ctl.glueOutcome, board.ctl.accentMarkup, board.ctl.tv)
      : status.tier === "flash" ? Store.escapeMarkup(board.ctl.statusText)
      : status.tier === "switching" ? Store.escapeMarkup(board.ctl.t("saving before switching boards…"))
      // The keys themselves are buttons, in hintLine below.
      : ""
  }

  // With nothing else to say, the line is the board's keys, or ctrl's while it
  // is held: a button each, so the icons can be clicked as well as read. A
  // click runs what the key runs. Centred where the line goes, and wrapping
  // into rows under the name where it does not fit beside it.
  Flow {
    id: hintLine
    objectName: "board-hints"
    visible: status.tier === "hints"
    // How wide it is on one row: what the header decides by, before the line
    // is laid out beside the name or under it. The Repeater counts as nothing.
    readonly property real natural: {
      var w = 0, n = 0
      for (var i = 0; i < hintLine.children.length; i++) {
        var c = hintLine.children[i]
        if (!(c.shown === undefined ? c.visible : c.shown) || c.implicitWidth <= 0) continue
        w += c.implicitWidth
        n += 1
      }
      return w + Math.max(0, n - 1) * hintLine.spacing
    }
    width: Math.min(Math.ceil(natural), toolbar.lineSpan)
    x: toolbar.x + toolbar.lineX + (toolbar.lineSpan - width) / 2
    y: toolbar.y + toolbar.lineY
    spacing: Kit.Style.spacing.md
    opacity: 0.85
    Accessible.role: Accessible.ToolBar
    Accessible.name: Store.hintWords(status.hints, board.ctl.tv)
    // The other pane is still there when the window is too small to show it,
    // and the line says how to reach it rather than leave it forgotten.
    HintButton {
      objectName: "hint-the other pane"
      readonly property bool shown: board.ctl.squeezed
      visible: shown
      key: "o"
      label: board.ctl.t("the other pane")
      tip: board.ctl.tv("The other pane")
      keyColor: board.ctl.accentMarkup
      onActivated: board.ctl.runHint("the other pane")
    }
    // While ctrl is held, the keys after it are ctrl's.
    Row {
      objectName: "hint-ctrl"
      readonly property bool shown: keys.ctrlHeld
      visible: shown
      height: hintLine.children.length > 3 ? hintLine.children[3].height : implicitHeight
      spacing: Kit.Style.spacing.xxs
      Text {
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: "ctrl"
        color: board.ctl.accentMarkup
        font.family: Kit.Style.font.family
        font.pixelSize: Kit.Style.font.body
      }
      Text {
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: "+"
        color: Kit.Color.bar.text
        font.family: Kit.Style.font.family
        font.pixelSize: Kit.Style.font.body
      }
    }
    Repeater {
      model: status.hints
      HintButton {
        required property var modelData
        readonly property bool shown: true
        objectName: "hint-" + modelData[1]
        glyph: Store.HINT_GLYPHS[modelData[1]] || ""
        key: modelData[0]
        tip: Store.hintTip(modelData[1], board.ctl.tv)
        keyColor: board.ctl.accentMarkup
        clickable: Store.hintCommand(modelData[1]) !== "" || modelData[1] === "close"
        onActivated: board.ctl.runHint(modelData[1])
      }
    }
  }

  // Which of two panes the keys go to: the accent round its edge, the way the
  // desktop marks the focused window. Nothing at all with one pane.
  Rectangle {
    objectName: "active-pane"
    anchors.fill: parent
    visible: board.ctl.split && board.ctl.active
    color: "transparent"
    border.width: board.theme.borderWidth * 2
    border.color: board.theme.accent
  }

  // A press on the pane that is only being looked at moves the keyboard here,
  // then carries on to whatever is under it, so the click that chooses a pane
  // can also be the one that selects, drags or pans in it. It takes no
  // buttons once the pane is active, and none at all with one pane.
  MouseArea {
    objectName: "pane-activation"
    anchors.fill: parent
    enabled: board.ctl.split && !board.ctl.active
    acceptedButtons: Qt.AllButtons
    onPressed: function (mouse) {
      board.ctl.activate()
      mouse.accepted = false
    }
  }
}
