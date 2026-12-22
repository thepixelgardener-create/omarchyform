.pragma library

// Pure board logic: no QML, no side effects beyond the models handed in.
// Everything here is testable by reading it, which is the point of the split.

var MIN_SIZE = 60
// The largest an item may be, and the furthest from the middle of the board
// it may stand. A board can say anything, and past these the shell starts to
// lose: the scene graph draws in 32-bit floats, which hold a position to a
// sixteenth of a unit at a million and lose whole units past 2^24, and an
// ellipse 1e150 across drew Infinity into its texture. Nothing a person makes
// comes near them; a board's file, the command line and every edit are held
// to them (docs/security-review.md, Board values).
var MAX_SIZE = 100000
var MAX_COORD = 1000000

function clampSize(v) {
  return Math.max(MIN_SIZE, Math.min(MAX_SIZE, v))
}

function clampCoord(v) {
  return Math.max(-MAX_COORD, Math.min(MAX_COORD, v))
}

// How far a set of items can move by (dx, dy) and all stay within MAX_COORD:
// the move is cut short for the whole set, so it keeps its shape.
function boundedMove(items, indices, dx, dy) {
  var lowX = -Infinity, highX = Infinity, lowY = -Infinity, highY = Infinity
  for (var i = 0; i < indices.length; i++) {
    var n = items.get(indices[i])
    lowX = Math.max(lowX, -MAX_COORD - n.ix)
    highX = Math.min(highX, MAX_COORD - n.ix)
    lowY = Math.max(lowY, -MAX_COORD - n.iy)
    highY = Math.min(highY, MAX_COORD - n.iy)
  }
  return { dx: Math.max(lowX, Math.min(highX, dx)), dy: Math.max(lowY, Math.min(highY, dy)) }
}

var SHAPE_KINDS = ["note", "rect", "ellipse", "diamond"]
var LINE_KINDS = ["line", "arrow", "double-arrow", "dashed-line"]
var KINDS = SHAPE_KINDS.concat(LINE_KINDS)
function isLine(kind) { return LINE_KINDS.indexOf(kind) >= 0 }
function lineUnit(value, fallback) { return Math.max(0, Math.min(1, num(value, fallback))) }

// A line's ends as fractions of its box, tail (a) and head (b). Without them
// it is a level line across its box.
function unitEnds(ax, ay, bx, by) {
  return { ax: lineUnit(ax, 0.08), ay: lineUnit(ay, 0.5), bx: lineUnit(bx, 0.92), by: lineUnit(by, 0.5) }
}
// From a file row's ax, ay, bx, by, and from the model's lax, lay, lbx, lby.
// lineEnds is asked for every line on each pointer move of a drag (alignBox),
// so neither builds anything on the way.
function rowEnds(row) {
  row = row || {}
  return unitEnds(row.ax, row.ay, row.bx, row.by)
}
function lineEnds(n) {
  n = n || {}
  return unitEnds(n.lax, n.lay, n.lbx, n.lby)
}
// The model's roles for a row's ends.
function lineEndRoles(row) {
  var e = rowEnds(row)
  return { lax: e.ax, lay: e.ay, lbx: e.bx, lby: e.by }
}
// Where a line's ends are on the board.
function linePoints(n) {
  var e = lineEnds(n)
  return { ax: n.ix + e.ax * n.iw, ay: n.iy + e.ay * n.ih, bx: n.ix + e.bx * n.iw, by: n.iy + e.by * n.ih }
}
// Where end 0 (the tail) or 1 (the head, where an arrow points) is: { x, y }.
function lineEndPoint(n, end) {
  var p = linePoints(n)
  return end === 0 ? { x: p.ax, y: p.ay } : { x: p.bx, y: p.by }
}
// A line's box reaches this far past its ends, room for an arrowhead.
var LINE_PAD = 24

// An arrowhead grows with the stroke, so a theme with heavier borders keeps
// the same shape: about six and a half strokes long, opening at about 46°.
function arrowHead(strokeWidth) {
  var stroke = Math.max(2, num(strokeWidth, 2)), length = Math.max(13, stroke * 6.5)
  return { stroke: stroke, length: length, wing: length * 0.42 }
}

// A plain line is one stroked segment. An arrow is one filled outline, shaft
// and heads together. Drawn as separate strokes, the GPU blended a translucent
// colour twice where they overlapped, which showed as a bright knot at the
// tip, and the chevron ended in a blunt join when zoomed in.
// Whether (x, y), in a line's own box of w by h, is within `reach` of the
// line itself. A line takes the pointer there and nowhere else in its box: a
// slanting arrow's box covers whatever it joins, and taking presses across all
// of it meant a note under it could not be dragged, and the drag took the
// arrow instead and pulled it off both ends.
function nearLine(ends, w, h, x, y, reach) {
  var ax = ends.ax * w, ay = ends.ay * h, bx = ends.bx * w, by = ends.by * h
  var dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy
  var t = length2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2))
  var px = ax + t * dx - x, py = ay + t * dy - y
  return px * px + py * py <= reach * reach
}

function linePath(kind, w, h, ends, strokeWidth) {
  var ax = ends.ax * w, ay = ends.ay * h, bx = ends.bx * w, by = ends.by * h
  var dx = bx - ax, dy = by - ay, length = Math.sqrt(dx * dx + dy * dy)
  if (kind === "line" || kind === "dashed-line")
    return "M " + ax + " " + ay + " L " + bx + " " + by
  if (length < 0.01) return ""
  var ux = dx / length, uy = dy / length
  var spec = arrowHead(strokeWidth), half = spec.stroke / 2
  var doubleHead = kind === "double-arrow"
  // A short arrow keeps some shaft between its heads.
  var head = Math.min(spec.length, length / (doubleHead ? 3 : 2))
  var wing = Math.max(half, spec.wing * head / spec.length)
  var start = doubleHead ? head : 0, stop = length - head
  function point(along, across) {
    return (ax + ux * along - uy * across) + " " + (ay + uy * along + ux * across)
  }
  var path = "M " + point(start, -half)
    + " L " + point(stop, -half) + " L " + point(stop, -wing)
    + " L " + point(length, 0) + " L " + point(stop, wing)
    + " L " + point(stop, half) + " L " + point(start, half)
  if (doubleHead) path += " L " + point(start, wing) + " L " + point(0, 0) + " L " + point(start, -wing)
  // The tail is round, like both ends of a plain line.
  else path += " A " + half + " " + half + " 0 0 1 " + point(0, -half)
  return path + " Z"
}

// What another item lines up by: its left, centre and right, and its top,
// middle and bottom. A line's are its ends', not its padded box's.
function alignBox(n) {
  if (!isLine(n.kind)) return { left: n.ix, top: n.iy, right: n.ix + n.iw, bottom: n.iy + n.ih }
  // Written out rather than through linePoints and spanBox: this is asked of
  // every item on each pointer move, and at MAX_ITEMS lines the calls cost a
  // tenth of the move.
  var e = lineEnds(n), ax = n.ix + e.ax * n.iw, ay = n.iy + e.ay * n.ih
  var bx = n.ix + e.bx * n.iw, by = n.iy + e.by * n.ih
  return { left: Math.min(ax, bx), top: Math.min(ay, by), right: Math.max(ax, bx), bottom: Math.max(ay, by) }
}
// What the items at `indices` line up by together: the box round all of theirs.
function groupAlignBox(items, indices) {
  var box = null
  for (var i = 0; i < indices.length; i++) {
    var b = alignBox(items.get(indices[i]))
    box = box ? { left: Math.min(box.left, b.left), top: Math.min(box.top, b.top),
                  right: Math.max(box.right, b.right), bottom: Math.max(box.bottom, b.bottom) } : b
  }
  return box
}
// The box two points span, and a box moved by (dx, dy).
function spanBox(ax, ay, bx, by) {
  return { left: Math.min(ax, bx), top: Math.min(ay, by), right: Math.max(ax, bx), bottom: Math.max(ay, by) }
}
function shiftBox(b, dx, dy) {
  return { left: b.left + dx, top: b.top + dy, right: b.right + dx, bottom: b.bottom + dy }
}
function alignXs(b) { return [b.left, (b.left + b.right) / 2, b.right] }
function alignYs(b) { return [b.top, (b.top + b.bottom) / 2, b.bottom] }

// The nearest pairing of one of `mine` with one of `theirs`, within `tolerance`:
// { shift, at, box } or null. Every other item is a candidate; a board holds at
// most MAX_ITEMS, nine comparisons each, once per pointer move.
function nearestAlignment(items, skip, mine, axis, tolerance) {
  var best = null
  for (var i = 0; i < items.count; i++) {
    if (skip[i]) continue
    var box = alignBox(items.get(i)), theirs = axis === "x" ? alignXs(box) : alignYs(box)
    for (var m = 0; m < mine.length; m++)
      for (var t = 0; t < theirs.length; t++) {
        var shift = theirs[t] - mine[m]
        if (Math.abs(shift) <= tolerance && (!best || Math.abs(shift) < Math.abs(best.shift)))
          best = { shift: shift, at: theirs[t], box: box }
      }
  }
  return best
}

// A guide from the moved thing to what it lined up with, across both.
function alignGuide(axis, at, a, b) {
  return axis === "x"
    ? { x1: at, y1: Math.min(a.top, b.top), x2: at, y2: Math.max(a.bottom, b.bottom) }
    : { x1: Math.min(a.left, b.left), y1: at, x2: Math.max(a.right, b.right), y2: at }
}

// Magnetic alignment for a drag: the items at `targets`, which together lay
// over `start` (an alignBox) when the drag began, are to move by (dx, dy).
// Where an edge or centre of theirs comes within `tolerance` of another
// item's, the move is adjusted so the two line up exactly. Returns the move
// and the guides to draw for it.
function magneticMove(items, targets, start, dx, dy, tolerance) {
  var skip = {}
  for (var i = 0; i < targets.length; i++) skip[targets[i]] = true
  var t = Math.max(0, num(tolerance, 0))
  var moved = shiftBox(start, dx, dy)
  var bx = nearestAlignment(items, skip, alignXs(moved), "x", t)
  var by = nearestAlignment(items, skip, alignYs(moved), "y", t)
  var out = { dx: dx + (bx ? bx.shift : 0), dy: dy + (by ? by.shift : 0), guides: [] }
  var final = shiftBox(start, out.dx, out.dy)
  if (bx) out.guides.push(alignGuide("x", bx.at, final, bx.box))
  if (by) out.guides.push(alignGuide("y", by.at, final, by.box))
  return out
}

// While an end is dragged it is drawn the same way: level or upright with the
// line's other end, and in line with the edges and centres of other items, so
// an arrow lands square on a box's side or middle. `items` and `self` (the
// line's own index) are optional; without them only the line itself counts.
function snappedLineEnd(n, end, x, y, tolerance, items, self) {
  var other = lineEndPoint(n, end === 0 ? 1 : 0), ox = other.x, oy = other.y
  var t = Math.max(0, num(tolerance, 0))
  var dx = Math.abs(x - ox), dy = Math.abs(y - oy)
  var guides = []
  var own = spanBox(x, y, ox, oy)
  // Its own other end first: the nearer of level and upright wins, so a short
  // line snaps the way it leans.
  var sx = null, sy = null
  if (dy <= t && dy <= dx) sy = { shift: oy - y, at: oy, box: own }
  else if (dx <= t) sx = { shift: ox - x, at: ox, box: own }
  if (items) {
    var skip = {}
    if (self !== undefined) skip[self] = true
    var ax = nearestAlignment(items, skip, [x], "x", t), ay = nearestAlignment(items, skip, [y], "y", t)
    if (ax && (!sx || Math.abs(ax.shift) < Math.abs(sx.shift))) sx = ax
    if (ay && (!sy || Math.abs(ay.shift) < Math.abs(sy.shift))) sy = ay
  }
  if (sx) x += sx.shift
  if (sy) y += sy.shift
  var point = spanBox(x, y, x, y)
  if (sx && items) guides.push(alignGuide("x", sx.at, point, sx.box))
  if (sy && items) guides.push(alignGuide("y", sy.at, point, sy.box))
  return { x: x, y: y, guides: guides }
}

// The roles that move one end to (x, y), the other end holding still.
function movedLineEnd(n, end, x, y) {
  var p = linePoints(n)
  x = clampCoord(x); y = clampCoord(y)
  // No further from the other end than a box with its padding can reach.
  var span = MAX_SIZE - LINE_PAD
  function from(still, to) { return still + Math.max(-span, Math.min(span, to - still)) }
  if (end === 0) return lineFromPoints(from(p.bx, x), from(p.by, y), p.bx, p.by)
  return lineFromPoints(p.ax, p.ay, from(p.ax, x), from(p.ay, y))
}

// A line's box and ends, from where its two ends are on the board.
function lineFromPoints(ax, ay, bx, by) {
  var w = clampSize(Math.abs(bx - ax) + LINE_PAD), h = clampSize(Math.abs(by - ay) + LINE_PAD)
  var left = clampCoord((ax + bx - w) / 2), top = clampCoord((ay + by - h) / 2)
  return { ix: left, iy: top, iw: w, ih: h,
    lax: lineUnit((ax - left) / w, 0), lay: lineUnit((ay - top) / h, 0),
    lbx: lineUnit((bx - left) / w, 1), lby: lineUnit((by - top) / h, 1) }
}

// ------------------------------------------------------------------ glue
// Either end of a line can be glued to another item: the item's id, and the
// place on it as a fraction of its box, so the end keeps its spot on the
// item's outline as the item moves or is resized. In the model the ends are
// `aon`/`bon` (0 for none) with `aonx`, `aony`, `bonx`, `bony`; in the file,
// a line's `from` and `to` are { id, x, y }.
function noGlue() { return { aon: 0, aonx: 0.5, aony: 0.5, bon: 0, bonx: 0.5, bony: 0.5 } }

// A glue end read from a file or a row: { id, x, y } or null.
function glueEnd(v) {
  if (!v || typeof v !== "object") return null
  var id = num(v.id, 0)
  if (!isItemId(id)) return null
  return { id: id, x: lineUnit(v.x, 0.5), y: lineUnit(v.y, 0.5) }
}

// The model's glue roles for a row's `from` and `to`.
function glueRoles(row) {
  var out = noGlue()
  if (!row || !isLine(row.kind)) return out
  var a = glueEnd(row.from), b = glueEnd(row.to)
  if (a) { out.aon = a.id; out.aonx = a.x; out.aony = a.y }
  if (b) { out.bon = b.id; out.bonx = b.x; out.bony = b.y }
  return out
}

// A copy's glue, from its original's: to the copy of what that is glued to,
// `copyOf` mapping an original's id to its copy's, or to nothing. Glued to an
// original, a copied line would be pulled back over the line it came from.
function copiedGlue(n, copyOf) {
  var a = copyOf[n.aon], b = copyOf[n.bon]
  return { aon: a !== undefined ? a : 0, aonx: lineUnit(n.aonx, 0.5), aony: lineUnit(n.aony, 0.5),
           bon: b !== undefined ? b : 0, bonx: lineUnit(n.bonx, 0.5), bony: lineUnit(n.bony, 0.5) }
}

// What an end can be glued to: anything but a line or a background.
function canHoldGlue(n) { return !!n && !isLine(n.kind) && n.ipinned !== true }

// How far out from its middle a point is, in the item's own shape: 1 on its
// outline, less inside. A box's outline is its box; an ellipse's and a
// diamond's are their own.
function outlineReach(kind, dx, dy, hw, hh) {
  var u = Math.abs(dx) / Math.max(hw, 0.01), v = Math.abs(dy) / Math.max(hh, 0.01)
  if (kind === "ellipse") return Math.sqrt(u * u + v * v)
  if (kind === "diamond") return u + v
  return Math.max(u, v)
}

// What z does to the item it started on, `from`, and the one it ends on,
// `to` (indices). Two shapes are joined by a new arrow; a shape and a line,
// whichever came first, have one end of the line glued to the shape; a shape
// and itself get an arrow beside it, glued at the tail. Answers { outcome }
// with what it needs: "join" { a, b }, "attach" { line, shape, end },
// "beside" { shape }, "already" (that line has an end on that shape), or
// "none" (two lines, a background, something not there).
function gluePlan(items, from, to) {
  if (from < 0 || to < 0 || from >= items.count || to >= items.count) return { outcome: "none" }
  var f = items.get(from), g = items.get(to)
  if (f.ipinned === true || g.ipinned === true) return { outcome: "none" }
  var fLine = isLine(f.kind), gLine = isLine(g.kind)
  if (from === to) return fLine ? { outcome: "none" } : drawable({ outcome: "beside", shape: from, values: besideLine(items, from) })
  if (fLine && gLine) return { outcome: "none" }
  if (!fLine && !gLine) return drawable({ outcome: "join", a: from, b: to, values: joiningLine(items, from, to) })
  var line = fLine ? from : to, shape = fLine ? to : from
  var n = items.get(line), s = items.get(shape)
  if (n.aon === s.iid || n.bon === s.iid) return { outcome: "already", line: line, shape: shape }
  // A free end before one glued elsewhere; between two alike, the nearer.
  var cx = s.ix + s.iw / 2, cy = s.iy + s.ih / 2
  var a = lineEndPoint(n, 0), b = lineEndPoint(n, 1)
  var da = (a.x - cx) * (a.x - cx) + (a.y - cy) * (a.y - cy), db = (b.x - cx) * (b.x - cx) + (b.y - cy) * (b.y - cy)
  var end = !n.aon && n.bon ? 0 : n.aon && !n.bon ? 1 : da <= db ? 0 : 1
  var values = attachedLineEnd(items, line, end, shape)
  var moved = {}, roles = ["ix", "iy", "iw", "ih", "lax", "lay", "lbx", "lby"]
  for (var r = 0; r < roles.length; r++) moved[roles[r]] = values[roles[r]] !== undefined ? values[roles[r]] : n[roles[r]]
  return drawable({ outcome: "attach", line: line, shape: shape, end: end, values: values, row: moved })
}

// A plan whose arrow can be drawn as it says: both ends where the glue puts
// them, which a line longer than an item may be cannot reach ("far"), and
// apart, which two shapes that touch are not ("touching").
function drawable(plan) {
  var v = plan.row || plan.values
  var a = lineEndPoint(v, 0), b = lineEndPoint(v, 1)
  if (Math.abs(b.x - a.x) + Math.abs(b.y - a.y) < 8) return { outcome: "touching" }
  var wantA = plan.values.tailAt, wantB = plan.values.headAt
  if ((wantA && Math.abs(wantA.x - a.x) + Math.abs(wantA.y - a.y) > 0.5)
      || (wantB && Math.abs(wantB.x - b.x) + Math.abs(wantB.y - b.y) > 0.5)) return { outcome: "far" }
  return plan
}

// Where an end glued to the item at `index` goes when it comes from (x, y):
// the point on its outline facing that way.
function glueFacing(items, index, x, y) {
  var n = items.get(index)
  return glueOnto(n, index, n.ix + n.iw / 2, n.iy + n.ih / 2, 0, { x: x, y: y })
}

// The roles that glue end `end` of the line at `line` to the item at `shape`,
// on the side facing the line's other end.
function attachedLineEnd(items, line, end, shape) {
  var n = items.get(line), other = lineEndPoint(n, end === 0 ? 1 : 0)
  var glue = glueFacing(items, shape, other.x, other.y)
  var values = movedLineEnd(n, end, glue.px, glue.py)
  var on = end === 0 ? "aon" : "bon"
  values[on] = glue.id; values[on + "x"] = glue.x; values[on + "y"] = glue.y
  values[end === 0 ? "tailAt" : "headAt"] = { x: glue.px, y: glue.py }
  return values
}

// The roles of an arrow beside the item at `index`, its tail glued to the
// item's side facing the head, the head 200 out to its right.
function besideLine(items, index) {
  var n = items.get(index)
  var hx = n.ix + n.iw + 200, hy = n.iy + n.ih / 2
  var tail = glueFacing(items, index, hx, hy)
  var values = lineFromPoints(tail.px, tail.py, hx, hy)
  values.aon = tail.id; values.aonx = tail.x; values.aony = tail.y
  values.tailAt = { x: tail.px, y: tail.py }
  return values
}

// A plan's roles as the model takes them, without what it was checked by.
function planRoles(plan) {
  var out = {}
  for (var role in plan.values) if (role !== "tailAt" && role !== "headAt") out[role] = plan.values[role]
  return out
}

// The roles of an arrow joining the items at `a` and `b`, glued to each on
// the side facing the other.
function joiningLine(items, a, b) {
  var na = items.get(a), nb = items.get(b)
  var tail = glueFacing(items, a, nb.ix + nb.iw / 2, nb.iy + nb.ih / 2)
  var head = glueFacing(items, b, na.ix + na.iw / 2, na.iy + na.ih / 2)
  var values = lineFromPoints(tail.px, tail.py, head.px, head.py)
  values.aon = tail.id; values.aonx = tail.x; values.aony = tail.y
  values.bon = head.id; values.bonx = head.x; values.bony = head.y
  values.tailAt = { x: tail.px, y: tail.py }; values.headAt = { x: head.px, y: head.py }
  return values
}

// Where the line from (ox, oy), outside a shape, to (ix, iy), inside it,
// crosses the shape's outline; all relative to the shape's middle. Null when
// the first is not outside or the second not inside. The shapes are convex,
// so there is one crossing, found by halving.
function outlineEntry(kind, ox, oy, ix, iy, hw, hh) {
  if (outlineReach(kind, ix, iy, hw, hh) > 1 || outlineReach(kind, ox, oy, hw, hh) <= 1) return null
  var lo = 0, hi = 1
  for (var k = 0; k < 40; k++) {
    var mid = (lo + hi) / 2
    if (outlineReach(kind, ox + (ix - ox) * mid, oy + (iy - oy) * mid, hw, hh) > 1) lo = mid
    else hi = mid
  }
  var x = ox + (ix - ox) * hi, y = oy + (iy - oy) * hi
  // Exactly on the outline: on a box's side, or scaled onto the curve or slant.
  if (kind === "ellipse" || kind === "diamond") {
    var reach = outlineReach(kind, x, y, hw, hh)
    return { x: x / reach, y: y / reach }
  }
  if (Math.abs(x) / Math.max(hw, 0.01) >= Math.abs(y) / Math.max(hh, 0.01)) x = x < 0 ? -hw : hw
  else y = y < 0 ? -hh : hh
  return { x: x, y: y }
}

// Where an end put down at (x, y) would be glued: the topmost item it is on or
// within `tolerance` of, and the nearest point on that item's outline, so an
// arrow stops at the edge rather than in the middle: a box's nearest side, or
// out from an ellipse's or a diamond's middle onto its curve or slant.
// `toward` is the line's other end, the way out from a point dropped dead
// centre. Returns { id, at, x, y, px, py } (its index, the fractions and the
// point) or null.
function glueAt(items, x, y, self, tolerance, toward) {
  var t = Math.max(0, num(tolerance, 0))
  for (var i = items.count - 1; i >= 0; i--) {
    if (i === self) continue
    var n = items.get(i)
    if (!canHoldGlue(n)) continue
    var glue = glueOnto(n, i, x, y, t, toward)
    if (glue) return glue
  }
  return null
}

// glueAt for one item, `n` at index `i`: where on its outline an end put down
// at (x, y) would be glued, or null when that is not on it or within `t`.
function glueOnto(n, i, x, y, t, toward) {
  if (x < n.ix - t || x > n.ix + n.iw + t || y < n.iy - t || y > n.iy + n.ih + t) return null
  var hw = n.iw / 2, hh = n.ih / 2, cx = n.ix + hw, cy = n.iy + hh
  var dx = x - cx, dy = y - cy
  // Dropped inside, with the other end outside: the end stops where the
  // line from the other end first meets the outline, so an arrow ends at
  // the side it arrives at rather than crossing the item to the side
  // nearest where it was let go.
  var entry = toward ? outlineEntry(n.kind, toward.x - cx, toward.y - cy, dx, dy, hw, hh) : null
  if (entry) {
    var ex = cx + entry.x, ey = cy + entry.y
    return { id: n.iid, at: i, x: lineUnit((ex - n.ix) / n.iw, 0.5), y: lineUnit((ey - n.iy) / n.ih, 0.5), px: ex, py: ey }
  }
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01 && toward) { dx = toward.x - cx; dy = toward.y - cy }
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) { dx = 1; dy = 0 }
  var px, py, reach
  if (n.kind === "ellipse" || n.kind === "diamond") {
    // Out from the middle onto the curve or the slant.
    reach = outlineReach(n.kind, dx, dy, hw, hh)
    px = cx + dx / reach; py = cy + dy / reach
  } else {
    // A box's nearest side, keeping the place along it where it was put.
    px = Math.max(n.ix, Math.min(n.ix + n.iw, x)); py = Math.max(n.iy, Math.min(n.iy + n.ih, y))
    reach = (px === x && py === y) ? 0 : 2
    if (reach === 0) {
      var sides = [x - n.ix, n.ix + n.iw - x, y - n.iy, n.iy + n.ih - y]
      var near = sides.indexOf(Math.min.apply(null, sides))
      if (near === 0) px = n.ix
      else if (near === 1) px = n.ix + n.iw
      else if (near === 2) py = n.iy
      else py = n.iy + n.ih
    }
  }
  // Outside the shape (a corner of an ellipse's box) and not near its edge.
  if (reach > 1 && Math.sqrt((px - x) * (px - x) + (py - y) * (py - y)) > t) return null
  return { id: n.iid, at: i, x: lineUnit((px - n.ix) / n.iw, 0.5), y: lineUnit((py - n.iy) / n.ih, 0.5), px: px, py: py }
}

// The roles that put end `end` of the line at `index` down at (x, y), by the
// mouse or by a key. On or within `pull` of another item, the end glues to its
// outline (glueAt) and lands there; a null `pull` puts it down free. Answers
// { values, glued, onto }: onto is the index of the item it is glued to, or -1.
function placeLineEnd(items, index, end, x, y, pull) {
  var n = items.get(index)
  var glue = pull === null ? null : glueAt(items, x, y, index, pull, lineEndPoint(n, end === 0 ? 1 : 0))
  var values = movedLineEnd(n, end, glue ? glue.px : x, glue ? glue.py : y)
  var on = end === 0 ? "aon" : "bon"
  values[on] = glue ? glue.id : 0
  if (glue) { values[on + "x"] = glue.x; values[on + "y"] = glue.y }
  return { values: values, glued: glue !== null, onto: glue ? glue.at : -1 }
}

// Where a dragged end goes: onto an item when it is on or near one, and
// otherwise lined up as snappedLineEnd would. The item comes first, so being
// lined up with a third item's side never pulls an end off the shape it was
// dropped on. `free` puts it down where it is, glued to nothing. Answers
// placeLineEnd's answer and the guides to draw: around the item it will be
// glued to, marked `glue`, or the alignment hairlines.
function draggedLineEnd(items, index, end, x, y, pull, free) {
  if (free) return { placed: placeLineEnd(items, index, end, x, y, null), guides: [] }
  var placed = placeLineEnd(items, index, end, x, y, pull)
  var guides = []
  if (!placed.glued) {
    var at = snappedLineEnd(items.get(index), end, x, y, pull, items, index)
    placed = placeLineEnd(items, index, end, at.x, at.y, pull)
    guides = at.guides
  }
  if (placed.glued) {
    var n = items.get(placed.onto)
    guides = [{ glue: true, x1: n.ix, y1: n.iy, x2: n.ix + n.iw, y2: n.iy + n.ih }]
  }
  return { placed: placed, guides: guides }
}

// Where a glued end is now: on its item, or null when it is not glued or its
// item is gone. `byId` is idIndex(items).
function gluedPoint(items, byId, id, fx, fy) {
  if (!id) return null
  var at = byId[id]
  if (at === undefined) return null
  var n = items.get(at)
  if (!canHoldGlue(n)) return null
  return { x: n.ix + fx * n.iw, y: n.iy + fy * n.ih }
}

// Brings every glued line back onto the items it is glued to, after they have
// moved or changed size. Answers how many lines moved.
function followGlue(items) {
  var byId = null, moved = 0
  for (var i = 0; i < items.count; i++) {
    var n = items.get(i)
    if (!isLine(n.kind) || (!n.aon && !n.bon)) continue
    if (!byId) byId = idIndex(items)
    var p = linePoints(n)
    var a = gluedPoint(items, byId, n.aon, n.aonx, n.aony) || { x: p.ax, y: p.ay }
    var b = gluedPoint(items, byId, n.bon, n.bonx, n.bony) || { x: p.bx, y: p.by }
    if (Math.abs(a.x - p.ax) + Math.abs(a.y - p.ay) + Math.abs(b.x - p.bx) + Math.abs(b.y - p.by) < 1e-6) continue
    var values = lineFromPoints(a.x, a.y, b.x, b.y)
    for (var role in values) if (n[role] !== values[role]) items.setProperty(i, role, values[role])
    moved++
  }
  return moved
}

// The ids of the items at `indices`, as a lookup.
function idsAt(items, indices) {
  var lookup = numberMap()
  for (var i = 0; i < indices.length; i++) lookup[items.get(indices[i]).iid] = true
  return lookup
}

// Lets go of each end of the line at `i` whose item `release` answers true for.
function releaseGlue(items, i, release) {
  var n = items.get(i)
  if (!isLine(n.kind)) return
  if (n.aon && release(n.aon)) items.setProperty(i, "aon", 0)
  if (n.bon && release(n.bon)) items.setProperty(i, "bon", 0)
}

// The indices among `indices` whose place is their own to change: all but a
// line glued at either end, which goes where what it is glued to goes. Lined
// up or spread with the boxes it joins, such a line would be counted as one
// more item to place and then pulled back onto them, leaving the boxes
// unevenly spaced.
function placedByHand(items, indices) {
  var out = []
  for (var i = 0; i < indices.length; i++) {
    var n = items.get(indices[i])
    if (isLine(n.kind) && (n.aon || n.bon)) continue
    out.push(indices[i])
  }
  return out
}

// Lets go of whatever the lines among `indices` are glued to, unless that is
// moving with them too: a line dragged on its own comes away from its items.
// `together`, when given, is the indices of everything moved as one, some of
// which may not have had to move: aligned with the two boxes it joins, a line
// keeps both ends even when one box was in line already.
function unglueMoved(items, indices, together) {
  var moving = idsAt(items, together || indices)
  function staying(id) { return !moving[id] }
  for (var i = 0; i < indices.length; i++) releaseGlue(items, indices[i], staying)
}

// What Z lets go of for the items at `indices`: every end of a line among
// them, and every end glued to a shape among them. The lines stay where they
// are. Answers how many ends would be let go of, and with `apply` lets go.
function unglueAll(items, indices, apply) {
  var shapes = numberMap(), lines = {}, ends = 0
  for (var k = 0; k < indices.length; k++) {
    var m = items.get(indices[k])
    if (isLine(m.kind)) lines[indices[k]] = true
    else shapes[m.iid] = true
  }
  for (var i = 0; i < items.count; i++) {
    var n = items.get(i)
    if (!isLine(n.kind)) continue
    var whole = lines[i] === true
    var a = n.aon && (whole || shapes[n.aon] === true), b = n.bon && (whole || shapes[n.bon] === true)
    if (a) { ends++; if (apply) items.setProperty(i, "aon", 0) }
    if (b) { ends++; if (apply) items.setProperty(i, "bon", 0) }
  }
  return ends
}

// Lets go of the items at `indices`: they are being removed.
function unglueFrom(items, indices) {
  var gone = idsAt(items, indices)
  function going(id) { return gone[id] === true }
  for (var i = 0; i < items.count; i++) releaseGlue(items, i, going)
}

var CANVAS_PATTERNS = ["Dots", "Grid", "Ruled"]

// The canvas's colour, a setting like its pattern rather than part of a board.
// Theme is the desktop's background, and Lighter and Darker shade it, leaving
// every other colour on the board the theme's. Paper and Ink are the PNG
// export's white and black palettes: under them the notes, shapes and
// connectors change too, as they do in a picture "on white", because the
// theme's text would not read on a canvas the theme did not choose.
var CANVAS_COLOURS = ["Theme", "Lighter", "Darker", "Paper", "Ink"]

function canvasPalette(colour) {
  return colour === "Paper" ? EXPORT_PALETTES.light : colour === "Ink" ? EXPORT_PALETTES.dark : null
}

// A shade of the theme's background, as 0–1 channels. A little toward the
// theme's text, and further away from it: a shade has to be told from the
// theme's own background without costing the text on it its contrast, and on
// a dark theme lighter is toward the text.
function canvasShade(r, g, b, colour, light) {
  var to = colour === "Lighter" ? 1 : colour === "Darker" ? 0 : -1
  if (to < 0) return { r: r, g: g, b: b }
  var k = (to === 1) !== light ? 0.08 : 0.4
  return { r: r + (to - r) * k, g: g + (to - g) * k, b: b + (to - b) * k }
}

// Items carry a theme role, not a hex colour, so a board follows the desktop
// theme instead of fighting it. The shell exposes these four.
var TINTS = ["foreground", "accent", "urgent", "muted"]
var TEXTURES = ["plain", "ruled", "grid", "dots", "hatch"]
function normalizeTexture(value) { return TEXTURES.indexOf(value) >= 0 ? value : "plain" }

// Clip vector strokes to an inset shape. Limit density so huge backgrounds
// cannot allocate millions of dots. Called only for visible textured items.
// `thin` steps coarser, each half the strokes (DrawBudget.qml).
function textureStep(texture, w, h, thin) {
  return Math.max(16, Math.max(w, h) / 100, Math.sqrt(w * h / 900))
    * Math.pow(2, texture === "dots" ? (thin || 0) / 2 : (thin || 0))
}
function texturePath(kind, texture, w, h, radius, thin) {
  if (normalizeTexture(texture) === "plain" || kind === "image" || w <= 0 || h <= 0) return ""
  var inset = Math.min(w / 4, h / 4, Math.max(6, radius || 0))
  var rx = w / 2 - inset, ry = h / 2 - inset
  var step = textureStep(texture, w, h, thin)
  var paths = []
  function inside(x, y) {
    return kind === "ellipse" ? x * x / (rx * rx) + y * y / (ry * ry) < 0.96
      : kind === "diamond" ? Math.abs(x) / rx + Math.abs(y) / ry < 0.96 : true
  }
  function line(x, y, dx, dy) {
    var lo = 0, hi = 1
    if (kind === "ellipse") {
      var a = dx * dx / (rx * rx) + dy * dy / (ry * ry)
      var b = 2 * (x * dx / (rx * rx) + y * dy / (ry * ry))
      var c = x * x / (rx * rx) + y * y / (ry * ry) - 1
      var disc = b * b - 4 * a * c
      if (disc <= 0) return
      lo = Math.max(lo, (-b - Math.sqrt(disc)) / (2 * a))
      hi = Math.min(hi, (-b + Math.sqrt(disc)) / (2 * a))
    } else {
      var planes = kind === "diamond" ? [[1 / rx, 1 / ry], [1 / rx, -1 / ry], [-1 / rx, 1 / ry], [-1 / rx, -1 / ry]]
        : [[1 / rx, 0], [-1 / rx, 0], [0, 1 / ry], [0, -1 / ry]]
      for (var p = 0; p < planes.length; p++) {
        var n = planes[p], denom = n[0] * dx + n[1] * dy
        var remaining = 1 - n[0] * x - n[1] * y
        if (Math.abs(denom) < 0.000001) { if (remaining < 0) return }
        else if (denom > 0) hi = Math.min(hi, remaining / denom)
        else lo = Math.max(lo, remaining / denom)
      }
    }
    if (hi <= lo) return
    paths.push("M " + (w / 2 + x + dx * lo) + "," + (h / 2 + y + dy * lo)
      + " L " + (w / 2 + x + dx * hi) + "," + (h / 2 + y + dy * hi))
  }
  if (texture === "dots") {
    for (var y = -ry + step / 2; y < ry; y += step)
      for (var x = -rx + step / 2; x < rx; x += step)
        if (inside(x, y)) paths.push("M " + (w / 2 + x) + "," + (h / 2 + y) + " l 0.1,0")
  } else if (texture === "hatch") {
    for (var start = -rx - 2 * ry; start < rx; start += step) line(start, ry, 2 * ry, -2 * ry)
  } else {
    for (var row = -ry + step / 2; row < ry; row += step) line(-rx, row, 2 * rx, 0)
    if (texture === "grid")
      for (var col = -rx + step / 2; col < rx; col += step) line(col, -ry, 0, 2 * ry)
  }
  return paths.join(" ")
}

// A dashed line's pattern, in strokes. Every dash is geometry of its own, and
// a line can be 141,000 long: 200 of them, 29 KB of board, took more than a
// gigabyte. So a line has at most MAX_DASHES of them, and longer dashes past
// that, as it has when the board as a whole is over its budget.
var MAX_DASHES = 500
function dashCount(length, stroke) { return Math.min(MAX_DASHES, length / (7 * Math.max(1, stroke))) }
function dashes(length, stroke, thin) {
  var scale = Math.max(1, length / (7 * Math.max(1, stroke) * MAX_DASHES)) * Math.pow(2, thin || 0)
  return [4 * scale, 3 * scale]
}

// How many strokes an item is drawn with at full detail: near enough, since it
// is only added up.
function strokeCount(kind, texture, w, h, stroke) {
  if (kind === "dashed-line") return Math.ceil(dashCount(Math.sqrt(w * w + h * h), stroke))
  if (kind === "image" || isLine(kind) || normalizeTexture(texture) === "plain" || !(w > 0 && h > 0)) return 0
  var step = textureStep(texture, w, h)
  return Math.ceil(texture === "dots" ? w * h / (step * step)
    : texture === "ruled" ? h / step : texture === "grid" ? (w + h) / step : (w + 2 * h) / step)
}

// What one pane draws at full detail: strokes, at about 6 us and 1 KB each,
// and letters of text, at about 1 us and 300 bytes. Five hundred dotted notes
// are below it, and 5,000 notes of 120 letters. Past it detail goes a quarter
// at a time: everything on screen is made again at each step.
var STROKE_BUDGET = 50000
var LETTER_BUDGET = 600000
function thinning(demand, budget) {
  return demand > budget ? 2 * Math.ceil(Math.log(demand / budget) / Math.LN2 / 2) : 0
}

// An image lives beside the board rather than inside it: a screenshot in
// base64 would be megabytes rewritten on every autosave. The item keeps only
// the file name, and a name out of a board file is never trusted — boards are
// hand-editable and shareable, so only a plain name in the images folder is
// ever loaded.
function imageIsValid(name) {
  return typeof name === "string" && name.length > 0 && name.length <= 128
    && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && name.indexOf("..") < 0
}

// A plain name is not the whole of it: the file behind it is read by Qt in the
// shell, so it is held to what a picture is held to as it lands before it is
// drawn, however it came to be in the folder (BoardFiles.sh checkimages). What
// the helper answers, by name: "" for a picture that may be drawn, or why not,
// and the revision it was found fit at.
// What the bar's two numeric settings are held to, wherever they arrive from:
// the bar, or a state.json that a hand or a half-finished write can leave
// saying anything. The manifest gives the bar the same ranges
// (tests/controller.js holds them equal). A value that is not a number is
// null: left as it is.
var SETTING_RANGES = { autosaveMs: [100, 5000], step: [5, 200] }
function settingValue(key, value) {
  var range = Object.prototype.hasOwnProperty.call(SETTING_RANGES, key) ? SETTING_RANGES[key] : null
  if (!range || typeof value !== "number" || value !== value) return null
  return Math.max(range[0], Math.min(range[1], value))
}

var PICTURE_REFUSALS = {
  "missing": "missing",
  "3": "is a link, which a board does not follow",
  "4": "is not a picture a board can show",
  "5": "is larger than 32 MB",
  "7": "has too many pixels",
  "10": "does not say how large it is",
  "9": "carries compressed text",
  "11": "carries a compressed colour profile",
  "14": "would take too long to draw"
}
function pictureAnswers(text) {
  var found = Object.create(null)
  var lines = String(text).split("\n")
  for (var i = 0; i < lines.length; i++) {
    var parts = lines[i].split("\t")
    if (parts.length !== 3 || !imageIsValid(parts[0])) continue
    var fit = parts[1] === "ok"
    found[parts[0]] = {
      refused: fit ? "" : Object.prototype.hasOwnProperty.call(PICTURE_REFUSALS, parts[1]) ? PICTURE_REFUSALS[parts[1]] : "could not be checked",
      revision: fit ? parts[2] : ""
    }
  }
  return found
}

// The pictures a board's rows draw, each named once.
function pictureNames(rows) {
  var seen = Object.create(null), names = []
  for (var i = 0; rows && i < rows.length; i++) {
    var row = rows[i]
    if (!row || row.kind !== "image" || !imageIsValid(row.src) || seen[row.src]) continue
    seen[row.src] = true
    names.push(row.src)
  }
  return names
}

// Far enough that the copy is visibly its own item, near enough that it is
// obviously related to the one it came from.
var DUPLICATE_OFFSET = 24

// v2 boards stored fixed pastels. Map them onto tints by position so an old
// board keeps its variety instead of going flat.
var LEGACY_SWATCHES = ["#F7D794", "#F3A0A0", "#A8D8B9", "#A3C4E8", "#D4B5E8", "#F0C9A0"]

function normalizeTint(value) {
  if (!value) return TINTS[0]
  if (TINTS.indexOf(value) >= 0) return value
  var legacy = LEGACY_SWATCHES.indexOf(value)
  if (legacy >= 0) return TINTS[legacy % TINTS.length]
  return TINTS[0]
}

// Each entry owns its label and action, so reordering the menu cannot change
// what a click or keyboard choice runs. Navigation entries keep the menu open.
var MENU_COMMANDS = [
  { id: "new", label: "New", run: "newBoard" },
  { id: "boards", label: "Boards", run: "openBrowser" },
  { id: "import", label: "Import", run: "importBoard" },
  { id: "save-copy", label: "Save copy", run: "exportBoard" },
  { id: "export-png", label: "Export PNG", run: "choosePng" },
  { id: "help", label: "Help", run: "showHelp" },
  { id: "commands", label: "Commands", run: "beginPalette" },
  { id: "background", label: "Background", run: "chooseCanvasBackground" },
  { id: "fit", label: "Fit", run: "fitToItems" },
  { id: "zoom", label: "Zoom", run: "openZoomMenu", keepOpen: true }
]

var ZOOM_LEVELS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
var ZOOM_COMMANDS = [{ id: "back", label: "Back", run: "backToMenu", keepOpen: true }]
  .concat(ZOOM_LEVELS.map(function(level) {
    return { id: "zoom-" + level, label: Math.round(level * 100) + "%", run: "setZoom", arg: level }
  }))

function menuEntries(zoomMenu) { return zoomMenu ? ZOOM_COMMANDS : MENU_COMMANDS }
function menuIndex(id) {
  for (var i = 0; i < MENU_COMMANDS.length; i++)
    if (MENU_COMMANDS[i].id === id) return i
  return -1
}

// The outline of a painted shape, as SVG path data for a ShapePath.
//
// Arithmetic rather than drawing commands, so it can be checked without a
// scene: a diamond that misses its own corners, or an ellipse that is a
// pixel out on one side, is not something a screenshot makes obvious.
//
// Inset by a pixel the way the canvas that came before it was, so the stroke
// sits inside the item's own bounds rather than straddling them.
function shapePath(kind, w, h) {
  var cx = w / 2
  var cy = h / 2
  if (kind === "ellipse") {
    // Two half-arcs: SVG cannot draw a full ellipse in one, because a start
    // and end at the same point describe no sweep at all.
    var rx = Math.max(0.5, (w - 2) / 2)
    var ry = Math.max(0.5, (h - 2) / 2)
    return "M " + (cx - rx) + "," + cy
      + " A " + rx + "," + ry + " 0 1 0 " + (cx + rx) + "," + cy
      + " A " + rx + "," + ry + " 0 1 0 " + (cx - rx) + "," + cy + " Z"
  }
  var right = Math.max(1, w - 1)
  var bottom = Math.max(1, h - 1)
  return "M " + cx + ",1 L " + right + "," + cy + " L " + cx + "," + bottom
    + " L 1," + cy + " Z"
}

// ------------------------------------------------------------------- hints
// btop's way with a menu: the key a command answers to is coloured inside the
// word that names it, so the word carries the key rather than saying it twice.
// Where the key is not in the word — esc, /, a two-key chord — it is named in
// front instead, because a colour cannot point at a letter that is not there.
//
// The key has to be the letter the word starts with. btop colours a shortcut
// wherever it falls, and `a` for a new board did light the middle of `board` —
// which on screen read as a rendering fault rather than as a cue, so it is not
// worth the letter it saves. A key that does not lead its word is named in
// front of it.
//
// An uppercase key means shift, so it only matches an uppercase letter: the
// `A` that makes a folder must not light the `a` that starts a word, which
// would promise a key that does something else. A lowercase key matches
// either, so `f` lights the `F` of `Fit`.
function keyLeads(key, label) {
  if (typeof key !== "string" || typeof label !== "string" || key.length !== 1) return false
  if (key >= "A" && key <= "Z") return label.charAt(0) === key
  return label.charAt(0).toLowerCase() === key.toLowerCase()
}

// These lines are drawn as markup so one word in them can be a different
// colour, which means anything reaching them from a board file, a file name or
// something somebody typed has to arrive as text rather than as tags.
function escapeMarkup(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function hex2(value) {
  var byte = Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16)
  return byte.length === 1 ? "0" + byte : byte
}

// A colour as markup understands it. StyledText wants a string, and a QML
// colour prints its alpha first, which it then reads as red.
function hexColor(color) {
  return color ? "#" + hex2(color.r) + hex2(color.g) + hex2(color.b) : "#000000"
}

function keyMarkup(key, color) {
  return '<font color="' + color + '">' + escapeMarkup(key) + "</font>"
}

// `say` puts a label into the person's language (a controller's tv); without
// one it is said as written. A key lights the first letter of its word only
// where the word, in whatever language, still starts with it.
function asWritten(text) { return text }
function hintMarkup(key, label, color, say) {
  var word = (say || asWritten)(label)
  if (!keyLeads(key, word)) return keyMarkup(key, color) + ": " + escapeMarkup(word)
  return keyMarkup(word.slice(0, 1), color) + escapeMarkup(word.slice(1))
}

// The separator is drawn as markup, where a run of spaces collapses to one —
// so a line separated by spaces alone arrives with its hints run together.
// Every caller passes something visible.
function hintLine(hints, color, separator, say) {
  var out = []
  for (var i = 0; i < hints.length; i++) out.push(hintMarkup(hints[i][0], hints[i][1], color, say))
  return out.join(separator === undefined || separator === null ? " · " : separator)
}

// What each surface offers, as data: the view joins and colours them, and the
// help panel below stays the one long list.
//
// The board's own line is an icon and a key per hint, the way the bar draws
// its other controls; the word is what a screen reader hears (hintWords) and
// what the help list says. With no word after the key, `:` no longer reads as
// ":: commands", so the line teaches the key worth learning, not the chord.
var BOARD_HINTS = [["q", "note"], ["w", "box"], ["e", "ellipse"], ["r", "diamond"],
                   ["t", "line"], ["z", "arrow"], ["x", "connect"],
                   [":", "commands"], ["/", "find"], ["?", "keys"], ["esc", "close"]]
// What ctrl does, shown in the bar while ctrl is held on its own: the chords
// are the keys a person is least likely to remember. With a single line in
// hand, ctrl+hjkl aims it rather than resizing.
function ctrlHints(lineInHand) {
  return [["z", "undo"], ["r", "redo"], ["c", "copy"], ["v", "paste"], ["d", "duplicate"],
          ["s", "save"], ["e", "png"], ["n", "new board"], ["o", "import"], ["p", "commands"],
          ["hjkl", lineInHand ? "aim head" : "resize"]]
}
// The icon for each hint above, board's then ctrl's: Nerd Font Material
// Design glyphs, the family SAVE_GLYPHS comes from.
var HINT_GLYPHS = {
  note: String.fromCodePoint(0xF039B), box: String.fromCodePoint(0xF0E5F),
  ellipse: String.fromCodePoint(0xF0EA1), diamond: String.fromCodePoint(0xF070C),
  line: String.fromCodePoint(0xF055E), arrow: String.fromCodePoint(0xF005C),
  connect: String.fromCodePoint(0xF0D3D),
  commands: String.fromCodePoint(0xF07B7), find: String.fromCodePoint(0xF0349),
  keys: String.fromCodePoint(0xF097B), close: String.fromCodePoint(0xF0156),
  undo: String.fromCodePoint(0xF054C), redo: String.fromCodePoint(0xF044E),
  copy: String.fromCodePoint(0xF018F), paste: String.fromCodePoint(0xF0192),
  duplicate: String.fromCodePoint(0xF0191), save: String.fromCodePoint(0xF0193),
  png: String.fromCodePoint(0xF02E9), "new board": String.fromCodePoint(0xF0214),
  import: String.fromCodePoint(0xF0770), resize: String.fromCodePoint(0xF0A68),
  "aim head": String.fromCodePoint(0xF0615)
}

// What a click on a hint in the header does: the command its key runs, by
// name, so a click and the key cannot come to do different things. "close" is
// escape, which steps back one thing at a time and closes the board last;
// what ctrl+hjkl does is a key held down, so it has no click.
var HINT_COMMANDS = {
  note: "New note", box: "New box", ellipse: "New ellipse", diamond: "New diamond",
  line: "New line", arrow: "Glue with an arrow", connect: "Connect to another",
  commands: "Run a command", find: "Find in this board", keys: "Keys",
  undo: "Undo", redo: "Redo", copy: "Copy out", paste: "Paste in", duplicate: "Duplicate",
  save: "Save now", png: "Export a PNG", "new board": "New board", import: "Import a board",
  "the other pane": "The other pane"
}
function hintCommand(word) {
  return Object.prototype.hasOwnProperty.call(HINT_COMMANDS, word) ? HINT_COMMANDS[word] : ""
}
// What a hint's tooltip says: its command's name, or for escape what it does.
var CLOSE_TIP = "Close, or step back"
function hintTip(word, say) {
  var name = word === "close" ? CLOSE_TIP : hintCommand(word)
  return name === "" ? "" : (say || asWritten)(name)
}
function hintWords(hints, say) {
  return hints.map(function (h) { return h[0] + " " + (say || asWritten)(h[1]) }).join(", ")
}
var FIND_HINTS = [["enter", "next"], ["esc", "done"]]
var ARRANGE_HINTS = [["hjkl", "edges"], ["c/m", "centres"], ["HJKL", "spread evenly"],
                     ["esc", "cancel"]]
var PINNED_HINTS = [["tab/hjkl or click", "select"], ["p", "unpin"], ["esc", "done"]]
// `add board` rather than `board`, so the key leads the word and does not have
// to be said in front of it. The capital on `Add folder` is the shift the key
// wants, which is the one place capitalisation here is load-bearing.
var BROWSER_HINTS = [["jk", "move"], ["l/enter", "open"], ["h", "up"], ["/", "search"],
                     ["a", "add board"], ["A", "Add folder"], ["r", "rename"],
                     ["x", "trash"], ["t", "the trash"]]
var TRASH_HINTS = [["jk", "move"], ["l/enter", "put it back"], ["x", "destroy it"],
                   ["t or esc", "back to the boards"]]
var PALETTE_HINTS = [["tab", "next"], ["enter", "run"], ["esc", "close"]]
// Leaving is a real answer here, so it says what leaving means rather than
// calling itself "close": the two versions are both still there afterwards.
var CONFLICT_HINTS = [["1 2 3 or tab", "choose"], ["enter", "do it"],
                      ["esc", "decide later; nothing is lost either way"]]
var PROMPT_HINTS = [["enter", "confirm"], ["esc", "cancel"]]
var EMPTY_HINTS = [["a", "add a board"], ["A", "Add a folder"]]
var START_HINTS = [["q", "New note"], ["Ctrl+V", "Paste text"]]

// ------------------------------------------------------------- failures
// What an operation that can fail on its own time belongs to. A subprocess
// answers whenever it answers — a clipboard that never replied, a file the
// helper would not read — and by then the person is somewhere else on the
// board, so the line has to hold the answer rather than flash it past them.
//
// The kind is what tells a later success from an unrelated one: copying
// something out after a failed copy means the clipboard is working again;
// saving a PNG after a failed copy means nothing about the clipboard. Only a
// success of the same kind takes the failure down.
//
// Severity is not read out of the message. Every producer says which of these
// it is at the point it knows, because "Could not" is a phrase, not a type,
// and a line that guesses from the words is one translation away from lying.
// Copying out and pasting in are two operations, not one resource. A clipboard
// that took a copy says nothing about whether there is anything in it to paste,
// and treating them as one meant a successful copy took down "clipboard has no
// available text" as though it had answered it.
var FAILURE_KINDS = ["copy", "paste", "board", "picture", "png"]

function isFailureKind(kind) { return FAILURE_KINDS.indexOf(kind) >= 0 }

// -------------------------------------------------------------- exporting
// What an exported picture is drawn in. The board wears whatever theme the
// desktop is wearing, which is usually dark, and a dark picture is the wrong
// thing to put in a document, a slide or something meant to be printed. These
// are the answers to "the same board, but light".
//
// Written out rather than computed. A theme's fills and borders are its tint
// colour blended into its background, which is right for a board that has to
// sit on the desktop it belongs to — but an exported picture has no desktop to
// match, and a blend of colours chosen for a dark canvas makes mud on a white
// one. Each of these is picked to read on its own background, with the four
// tint roles still told apart at a glance. What an item says is at least 13:1
// against the fill behind it, and every border and connector clears 3:1
// against its own background — muted sits closest to that line, because being
// recessive is the whole of its job, and tests/suite.js holds it there.
//
// `theme` is not here: it means the board's own colours, and is the absence of
// an override rather than a palette of its own.
var EXPORT_PALETTES = {
  light: {
    label: "on white",
    background: "#ffffff",
    foreground: "#1b1f24",
    connector: "#57606a",
    fills: { foreground: "#f4f5f7", accent: "#e8f1fc", urgent: "#fdecec", muted: "#f1f2f4" },
    borders: { foreground: "#6e7781", accent: "#1f6feb", urgent: "#b42318", muted: "#878e97" }
  },
  dark: {
    label: "on black",
    background: "#0d1117",
    foreground: "#e6edf3",
    connector: "#8b949e",
    fills: { foreground: "#161b22", accent: "#12233c", urgent: "#2d1416", muted: "#15191f" },
    borders: { foreground: "#8b949e", accent: "#58a6ff", urgent: "#f85149", muted: "#6e7681" }
  },
  // For printing, and for anywhere colour is not going to survive the journey.
  // Nothing here carries meaning by hue: the roles differ in weight instead, so
  // the board still reads in one ink.
  mono: {
    label: "in black and white",
    background: "#ffffff",
    foreground: "#000000",
    connector: "#000000",
    fills: { foreground: "#ffffff", accent: "#ebebeb", urgent: "#d6d6d6", muted: "#f7f7f7" },
    borders: { foreground: "#000000", accent: "#000000", urgent: "#000000", muted: "#767676" }
  }
}

// What a picture of part of a board is of. Marking three notes and asking for
// a picture means those three: everything else drawn and then cut off at the
// frame reads as a rendering fault rather than as a choice, whatever a crop
// means to a photograph.
//
// Backgrounds are the exception, because they are scenery rather than content.
// A cluster lifted off a board keeps the panel it was sitting on — so they are
// drawn, and the frame is not put round them: a background is usually most of
// the board, and framing to it would undo the crop.
//
// Connectors need no filtering of their own. fillLinks already drops any whose
// ends are not both on the board it is given, so one leaving the crop leaves
// with it.
function cropRows(rows, indices) {
  if (!indices || indices.length === 0) return { draw: rows, frame: rows }
  var wanted = {}
  for (var i = 0; i < indices.length; i++) wanted[indices[i]] = true
  var draw = [], frame = []
  for (var j = 0; j < rows.length; j++) {
    if (wanted[j] === true) { draw.push(rows[j]); frame.push(rows[j]) }
    else if (rows[j].pinned === true) draw.push(rows[j])
  }
  // Nothing but scenery is nothing worth framing: fall back to the whole board
  // rather than to a picture of an empty panel.
  return frame.length === 0 ? { draw: rows, frame: rows } : { draw: draw, frame: frame }
}

// The same rectangle bounds() finds, over rows as they come out of a board
// file rather than over a model the scene has been filled with.
function boundsOfRows(rows) {
  if (!rows || rows.length === 0) return null
  var b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (var i = 0; i < rows.length; i++) {
    var n = rows[i]
    b.minX = Math.min(b.minX, n.x)
    b.minY = Math.min(b.minY, n.y)
    b.maxX = Math.max(b.maxX, n.x + n.w)
    b.maxY = Math.max(b.maxY, n.y + n.h)
  }
  return b
}

// The board's own colours are named too, so the four read as one choice rather
// than a default and three exceptions. Anything else asked for is the theme.
var EXPORT_PALETTE_NAMES = ["theme", "light", "dark", "mono"]

function exportPalette(name) {
  return Object.prototype.hasOwnProperty.call(EXPORT_PALETTES, name) ? EXPORT_PALETTES[name] : null
}

// What the board says after a picture is written. The two things that can vary
// are the two worth confirming: what it was of, and what it was drawn in.
function exportNote(name, cropped) {
  var what = cropped ? "what was marked" : "full board"
  var p = exportPalette(name)
  return what + ", without controls" + (p ? ", " + p.label : "")
}

// Which tint role a colour is asked for, with anything unrecognised drawn the
// way an untinted item is. Board files are hand-editable and come from other
// machines, so a tint this version has never heard of must still draw.
function paletteTint(palette, group, tint) {
  var table = palette[group]
  return table[tint] === undefined ? table.foreground : table[tint]
}

// ----------------------------------------------------------- the status line
// One line in the header, and every tier listed below wanting it. Which one gets
// it is decided here, once, because it used to be decided twice — the view drew
// the line and the controller worked out separately whether a failure was on
// screen, so that it could stop timing one that was not. The two disagreed
// about `opened`, and a failure reported while the board was closed spent its
// six seconds where nobody could see it. Two copies of a precedence is one
// copy too many.
//
// The tiers, in order:
//
//   none            the line is not on screen at all
//   linkEdit        the connector label editor occupies the line.
//   saveError       the board is not being saved, and here is why. These are
//   trashIndexError conditions rather than events: none of them fades, and each
//   conflict        names something to be done before edits reach the disk.
//   damaged
//   failure         something asked for did not happen. A subprocess answers on
//                   its own time, and by then the person is elsewhere, so it
//                   outranks whatever they have started since.
//   palette         what the next keystroke means, narrowest claim first.
//   arrange         Typing comes before connecting because both can be true at
//   backgrounds     once — x holds a source, i starts a caret — and while there
//   editing         is a caret in a note, x is the letter x.
//   linking         x and z hold a first end the same way, and cannot both.
//   gluing
//   flash           what just happened, and goes away by itself.
//   switching       what it is busy with.
//   recovery        where to find retained files in the browser.
//   link            what the keys do for the selected connector.
//   hints           nothing in particular: the keys.
//
// A write on its way is not on the list: the disk beside the name says it.
// The line said "saving…" for the moment each write took, and every edit made
// the keys blink out of the header and back.
var STATUS_TIERS = ["none", "linkEdit", "saveError", "trashIndexError", "conflict", "damaged", "failure",
                    "palette", "arrange", "backgrounds", "editing", "linking", "gluing",
                    "flash", "switching", "recovery", "link", "hints"]

function statusTier(s) {
  if (!s) return "none"
  // Not on screen: no board, or something covering the line. The find query
  // stands in the same place while it is being typed.
  if (!s.opened || s.helpVisible || s.browserVisible || s.finding) return "none"
  if (s.editingLink) return "linkEdit"
  if (s.saveError !== "") return "saveError"
  if (s.trashIndexError !== "") return "trashIndexError"
  if (s.diskChanged) return "conflict"
  if (s.damaged) return "damaged"
  if (s.failureText !== "") return "failure"
  if (s.paletteVisible) return "palette"
  if (s.arranging) return "arrange"
  if (s.showPinned) return "backgrounds"
  if (s.editing) return "editing"
  if (s.linking) return "linking"
  if (s.gluing) return "gluing"
  if (s.statusText !== "") return "flash"
  if (s.switching) return "switching"
  if (s.recovery && s.active !== false) return "recovery"
  // The keys are for the pane the keyboard is in. Beside it, a pane that is
  // only being looked at says nothing until it has something to say.
  return s.active === false ? "none" : s.selectedLink ? "link" : "hints"
}

// The mark beside a board's name: a disk when what is on screen is in the
// file, the disk being written when it is not there yet, a warning when it
// cannot get there, a lock when it is not to be written at all. Opening has
// no mark; the header says how far it has got instead.
function saveMark(s) {
  if (s.opening) return "opening"
  if (s.damaged) return "readonly"
  if (s.saveError !== "" || s.diskChanged) return "failed"
  if (s.waiting || s.saving) return "unsaved"
  return "saved"
}

// Nerd Font glyphs. The shell draws its own icons from the same font, so a
// glyph that is missing here is missing from the bar as well.
var SAVE_GLYPHS = {
  saved: String.fromCodePoint(0xF0193), unsaved: String.fromCodePoint(0xF0CFB),
  failed: String.fromCodePoint(0xF0F42), readonly: String.fromCodePoint(0xF033E)
}
var FIT_GLYPH = String.fromCodePoint(0xF18F4)
// What a row of the board browser is, at a glance: a folder, or a board.
var BROWSER_GLYPHS = { folder: String.fromCodePoint(0xF024B), board: String.fromCodePoint(0xF0219) }
var MENU_GLYPH = String.fromCodePoint(0xF035C)

// ------------------------------------------------------------ connectors
// Only one connector runs between any pair, so drawing one is three different
// operations depending on what is already there. Which one it will be is
// asked here — once, by the line that promises it while the second end is
// being chosen, and again by the mutation that carries it out. Two decision
// trees is how a hint starts lying.
//
// `at` is the row it lands on, or -1 when there is nothing to land on. An end
// that cannot take a connector at all — nothing chosen, the same item twice —
// is "none", so the hint has something honest to say about it.
function linkAt(links, a, b) {
  if (a === undefined || b === undefined || a === null || b === null
      || a < 0 || b < 0 || a === b) return { at: -1, outcome: "none" }
  for (var i = 0; i < links.count; i++) {
    var l = links.get(i)
    // The same way round again takes it away; the other way round turns it.
    if (l.lfrom === a && l.lto === b) return { at: i, outcome: "remove" }
    if (l.lfrom === b && l.lto === a) return { at: i, outcome: "reverse" }
  }
  return { at: -1, outcome: "create" }
}

// What the board says while the far end is being chosen. Written from the
// outcome rather than beside it, so the words and the mutation move together.
// Every string in it is ours, so there is nothing here to escape.
var LINK_HINTS = { remove: "%1 removes this connector", reverse: "%1 turns this connector round",
                   create: "%1 connects these two", none: "pick the other end, then %1" }
// What z will do while its second item is being chosen (gluePlan).
var GLUE_HINTS = { join: "%1 joins these two with an arrow", attach: "%1 glues the arrow to this",
                   beside: "%1 puts a glued arrow beside it", already: "this arrow is glued here already",
                   far: "too far apart for one arrow", touching: "these two touch: there is no room for an arrow",
                   none: "pick a shape or an arrow, then %1" }
function glueHint(outcome, color, say) {
  var words = (say || asWritten)(GLUE_HINTS.hasOwnProperty(outcome) ? GLUE_HINTS[outcome] : GLUE_HINTS.none)
  return fillText(escapeMarkup(words), [keyMarkup("z", color)]) + " \u00b7 " + hintMarkup("esc", "cancel", color, say)
}
function linkHint(outcome, color, say) {
  var words = (say || asWritten)(LINK_HINTS.hasOwnProperty(outcome) ? LINK_HINTS[outcome] : LINK_HINTS.none)
  // The words are a catalog's, the key is ours: the one is escaped, and the
  // other put in after.
  return fillText(escapeMarkup(words), [keyMarkup("x", color)]) + " \u00b7 " + hintMarkup("esc", "cancel", color, say)
}

// Canvas text is untrusted, including notes in local/synced boards. Keep the
// preview bounded and literal; never interpret it as markup. Saved/editor text
// remains intact. At most MAX_ITEMS * NOTE_PREVIEW_LIMIT characters reach the
// inactive note renderers; slicing does not search for delimiters.
//
// Nor is more laid out than can show in the note's box, given its size and
// that of its letters: as many lines as it has room for and two more, of
// letters a tenth as wide as they are high. That is far narrower than any,
// which leaves room for the marks that take no width of their own.
var NOTE_PREVIEW_LIMIT = 4000
function previewLimit(w, h, size) {
  if (!(size > 0)) return NOTE_PREVIEW_LIMIT
  return Math.min(NOTE_PREVIEW_LIMIT, Math.ceil(Math.max(1, w) * 10 / size) * (Math.ceil(Math.max(0, h) / size) + 2))
}
function notePreview(text, limit) {
  if (typeof text !== "string") return ""
  if (limit === undefined || limit >= NOTE_PREVIEW_LIMIT) return text.slice(0, NOTE_PREVIEW_LIMIT)
  // Not between the two halves of one character.
  var last = text.charCodeAt(limit - 1)
  return text.slice(0, last >= 0xd800 && last < 0xdc00 ? limit - 1 : limit)
}

// ---------------------------------------------------------------- commands
// Every command the board has, as data. The keys were the only way in: a board
// you have not used for a month is a list of letters you have to remember, and
// a board you have never used is worse. This is what `:` searches, so a command
// can be found by what it does rather than by the letter it answers to.
//
// `run` names a function on the controller and `arg` is what it takes, so the
// palette dispatches exactly what a keystroke dispatches rather than a second
// copy of it. `needs` is what has to be true for it to do anything: the
// functions all guard themselves, but a palette that runs something and shows
// nothing is worse than one that says why. `key` is the label shown beside the
// name — tests/contract.js checks the single-character ones against the key
// table in Board.qml, so the two cannot disagree about which letter does what.
// An empty key means there is no keystroke for it: it is reached by name, or
// from the panel that offers it.
//
// `also` is what else someone might type looking for it. The names here say
// what a command does in the board's own words — "Type in it", "Mark
// everything" — and the word most people reach for first is the one every
// other program uses: edit, select all, rename, rectangle. Those go here
// rather than into the name, because the name is what the palette shows and
// what the help teaches, and a list that says "Type in it (edit)" is teaching
// two things at once. Nothing dispatches by an alias: it is only a way in.
var COMMANDS = [
  { name: "New note", key: "q", run: "addRelative", arg: "note", needs: "edit" },
  { name: "New box", key: "w", run: "addRelative", arg: "rect", needs: "edit", also: ["rectangle"] },
  { name: "New ellipse", key: "e", run: "addRelative", arg: "ellipse", needs: "edit" },
  { name: "New diamond", key: "r", run: "addRelative", arg: "diamond", needs: "edit", also: ["rhombus"] },
  { name: "New line", key: "t", run: "addRelative", arg: "line", needs: "edit" },
  { name: "Glue with an arrow", key: "z", run: "glueKey", needs: "edit", also: ["new arrow", "connect", "attach"] },
  { name: "Type in it", key: "i", run: "editSelected", needs: "target", also: ["edit", "edit text"] },
  { name: "Change shape", key: "s", run: "cycleKind", needs: "target", also: ["line style", "arrow style"] },
  { name: "Change colour", key: "c", run: "recolorItem", needs: "target" },
  { name: "Item texture…", key: "", run: "openGroup", arg: "texture", opens: "texture", needs: "texture", also: ["background", "fill"] },
  { name: "Texture: Plain", key: "", run: "setTexture", arg: "plain", needs: "texture", group: "texture", also: ["background", "fill"] },
  { name: "Texture: Ruled", key: "", run: "setTexture", arg: "ruled", needs: "texture", group: "texture", also: ["background", "fill"] },
  { name: "Texture: Grid", key: "", run: "setTexture", arg: "grid", needs: "texture", group: "texture", also: ["background", "fill"] },
  { name: "Texture: Dots", key: "", run: "setTexture", arg: "dots", needs: "texture", group: "texture", also: ["background", "fill"] },
  { name: "Texture: Hatch", key: "", run: "setTexture", arg: "hatch", needs: "texture", group: "texture", also: ["background", "fill"] },
  { name: "Connect to another", key: "x", run: "toggleLinking", needs: "target", also: ["link"] },
  { name: "Connections…", key: "", run: "openGroup", arg: "connections", needs: "connections",
    opens: "connections", dynamic: true, also: ["label"] },
  { name: "Edit label…", key: "enter", run: "beginLinkEdit", needs: "link" },
  { name: "Reverse connector", key: "", run: "reverseLink", needs: "link" },
  { name: "Remove connector", key: "del", run: "removeLink", needs: "link" },
  { name: "Remove its connectors", key: "X", run: "unlinkSelected", needs: "target", also: ["disconnect", "unlink"] },
  { name: "Unglue", key: "Z", run: "unglueTargets", needs: "target", also: ["detach", "let go"] },
  { name: "Duplicate", key: "ctrl+d", run: "duplicateTargets", needs: "target" },
  { name: "Delete", key: "del", run: "removeTargets", needs: "target" },
  // The chord's own entry is its family's: in the list it opens the six
  // answers by name, and `g` still waits for the second key.
  { name: "Align and spread", key: "g", run: "beginArrange", needs: "group", opens: "align" },
  // The chord's six answers, each with a name, so the second key is something
  // to learn rather than something to know already.
  { name: "Align left edges", key: "g h", run: "alignTargets", arg: "left", needs: "group", group: "align" },
  { name: "Align right edges", key: "g l", run: "alignTargets", arg: "right", needs: "group", group: "align" },
  { name: "Align top edges", key: "g k", run: "alignTargets", arg: "top", needs: "group", group: "align" },
  { name: "Align bottom edges", key: "g j", run: "alignTargets", arg: "bottom", needs: "group", group: "align" },
  { name: "Align centres across", key: "g c", run: "alignTargets", arg: "centreX", needs: "group", group: "align" },
  { name: "Align centres down", key: "g m", run: "alignTargets", arg: "centreY", needs: "group", group: "align" },
  { name: "Spread evenly across", key: "g H", run: "spreadTargets", arg: "x", needs: "group", group: "align" },
  { name: "Spread evenly down", key: "g J", run: "spreadTargets", arg: "y", needs: "group", group: "align" },
  { name: "Bring forward or send back…", key: "", run: "openGroup", arg: "layer", needs: "item", opens: "layer",
    also: ["layer", "order", "front"] },
  { name: "Bring forward", key: "]", run: "layerTargets", arg: "forward", needs: "item", group: "layer" },
  { name: "Send backward", key: "[", run: "layerTargets", arg: "backward", needs: "item", group: "layer" },
  { name: "Bring to front", key: "}", run: "layerTargets", arg: "front", needs: "item", group: "layer" },
  { name: "Send to back", key: "{", run: "layerTargets", arg: "back", needs: "item", group: "layer" },
  { name: "Pin or unpin as background", key: "p", run: "togglePin", needs: "item" },
  { name: "Select backgrounds", key: "P", run: "togglePinnedSelection", needs: "" },
  { name: "Mark this one as well", key: "space", run: "toggleMark", needs: "", also: ["add to selection"] },
  { name: "Mark everything", key: "a", run: "markAll", needs: "", also: ["select all"] },
  { name: "Undo", key: "u", run: "undo", needs: "edit" },
  { name: "Redo", key: "ctrl+r", run: "redo", needs: "edit" },
  { name: "Copy out", key: "super+c", run: "copySelection", needs: "" },
  { name: "Paste in", key: "super+v", run: "pasteClipboard", needs: "edit" },
  { name: "Find in this board", key: "/", run: "beginFind", needs: "" },
  { name: "Fit the board on screen", key: "f", run: "fitToItems", needs: "" },
  { name: "Reset the view", key: "0", run: "resetView", needs: "" },
  // The canvas behind every board: its pattern and its colour, one entry.
  { name: "Canvas background…", key: "", run: "openGroup", arg: "canvas", needs: "", opens: "canvas",
    also: ["pattern", "colour", "color"] },
  { name: "Canvas pattern: Dots", key: "", run: "setCanvasBackground", arg: "Dots", needs: "", group: "canvas",
    also: ["background", "texture"] },
  { name: "Canvas pattern: Grid", key: "", run: "setCanvasBackground", arg: "Grid", needs: "", group: "canvas",
    also: ["background", "texture", "squares"] },
  { name: "Canvas pattern: Ruled", key: "", run: "setCanvasBackground", arg: "Ruled", needs: "", group: "canvas",
    also: ["background", "texture", "lines"] },
  { name: "Canvas pattern: Plain", key: "", run: "setCanvasBackground", arg: "Plain", needs: "", group: "canvas",
    also: ["background", "texture", "none"] },
  { name: "Canvas colour: Theme", key: "", run: "setCanvasColour", arg: "Theme", needs: "", group: "canvas",
    also: ["background", "color"] },
  { name: "Canvas colour: Lighter", key: "", run: "setCanvasColour", arg: "Lighter", needs: "", group: "canvas",
    also: ["background", "color"] },
  { name: "Canvas colour: Darker", key: "", run: "setCanvasColour", arg: "Darker", needs: "", group: "canvas",
    also: ["background", "color"] },
  { name: "Canvas colour: Paper", key: "", run: "setCanvasColour", arg: "Paper", needs: "", group: "canvas",
    also: ["background", "color", "white"] },
  { name: "Canvas colour: Ink", key: "", run: "setCanvasColour", arg: "Ink", needs: "", group: "canvas",
    also: ["background", "color", "black"] },
  { name: "Zoom in", key: "+", run: "zoomCentre", arg: 1.2, needs: "" },
  { name: "Zoom out", key: "-", run: "zoomCentre", arg: 1 / 1.2, needs: "" },
  { name: "Fullscreen or windowed", key: "F11", run: "toggleWindowMode", needs: "" },
  // Two views, of one board or of two. The key that made a layout takes it
  // away again, so there is nothing to learn for closing.
  { name: "Split side by side", key: "v", run: "toggleSplit", arg: "side-by-side", needs: "",
    also: ["two boards", "vertical split", "panes"] },
  { name: "Split stacked", key: "V", run: "toggleSplit", arg: "stacked", needs: "",
    also: ["two boards", "horizontal split", "panes"] },
  { name: "The other pane", key: "o", run: "otherPane", needs: "", also: ["switch pane", "focus"] },
  { name: "Even out the split", key: "", run: "evenSplit", needs: "", also: ["reset split", "half"] },
  { name: "Boards", key: "b", run: "openBrowser", needs: "" },
  { name: "New board", key: "ctrl+n", run: "newBoard", needs: "" },
  { name: "Name this board", key: "F2", run: "renameBoard", needs: "", also: ["rename"] },
  { name: "Import a board", key: "ctrl+o", run: "importBoard", needs: "" },
  { name: "Save a copy to share", key: "ctrl+shift+s", run: "exportBoard", needs: "" },
  { name: "Save a copy without its pictures", key: "", run: "exportBoardPlain", needs: "" },
  // One command per palette rather than a mode to be in: the list is reached
  // by typing, so "white" finds the one that matters without anything new on
  // the board to look at. `ctrl+e` keeps its meaning — the board as it looks.
  { name: "Export a PNG…", key: "", run: "openGroup", arg: "png", needs: "", opens: "png",
    also: ["image", "picture", "screenshot"] },
  { name: "Export a PNG", key: "ctrl+e", run: "choosePng", arg: "theme", needs: "", group: "png",
    also: ["image", "picture", "screenshot"] },
  { name: "Export a PNG on white", key: "", run: "choosePng", arg: "light", needs: "", group: "png",
    also: ["png light", "light png", "white background"] },
  { name: "Export a PNG on black", key: "", run: "choosePng", arg: "dark", needs: "", group: "png",
    also: ["png dark", "dark png", "black background"] },
  { name: "Export a PNG in black and white", key: "", run: "choosePng", arg: "mono", needs: "", group: "png",
    also: ["png mono", "monochrome", "greyscale", "grayscale", "print"] },
  { name: "Save now", key: "ctrl+s", run: "saveNow", needs: "" },
  // The board as it stood at earlier saves. A family whose members are not in
  // this table: they are the versions the board has, listed when it is opened
  // (versionChoices).
  { name: "Earlier versions…", key: "", run: "openGroup", arg: "versions", needs: "", opens: "versions", dynamic: true,
    also: ["history", "restore", "go back", "backup", "revert"] },
  // Only offered while two versions of the open board exist. They have no keys
  // of their own: the panel that appears with the conflict numbers them, and
  // this is how they are found by name.
  { name: "Two versions of this board…", key: "", run: "openGroup", arg: "conflict", needs: "conflict", opens: "conflict",
    also: ["conflict", "disk"] },
  { name: "Keep the version from disk", key: "", run: "conflictUseDisk", needs: "conflict", group: "conflict" },
  { name: "Save my changes as a copy", key: "", run: "conflictSaveCopy", needs: "conflict", group: "conflict" },
  { name: "Replace the version on disk", key: "", run: "conflictReplaceDisk", needs: "conflict", group: "conflict" },
  { name: "Menu in the header", key: "m", run: "toggleMenu", needs: "" },
  { name: "Keys", key: "?", run: "toggleHelp", needs: "" },
  // The two ways in do not list themselves.
  { name: "Run a command", key: ":", run: "beginPalette", needs: "", listed: false },
  { name: "Actions for the selection", key: ".", run: "beginSelectionActions", needs: "", listed: false }
]

// What a command needs before it can do anything, and which of those are
// about the thing that is selected — the set a menu of actions for a selection
// offers, as opposed to everything the board can do.
var SELECTION_NEEDS = ["target", "item", "group", "texture", "connections"]

// An alias is a way in, not a name: it is matched from its start, the way a
// name is, so `select all` answers "sel" and `rectangle` does not answer "a".
// A substring rule here would put New box in the list for half the alphabet.
function aliasLeads(command, needle) {
  var also = command.also
  if (!also) return false
  for (var i = 0; i < also.length; i++) if (also[i].indexOf(needle) === 0) return true
  return false
}

// What to offer for what has been typed. A name that starts with the query is
// what was meant more often than one that merely contains it, and the order is
// otherwise the table's own, which groups by what the commands are for.
//
// Variants come in families: a command with a `group` is one of them, and the
// command that `opens` that group stands for them. Browsing, with nothing
// typed, shows the family's one entry; typing finds any of them by name; and
// inside a family, `group`, the list is that family and nothing else.
//
// `say` is the person's language: a command answers to its name there, and to
// its English name and aliases as well, which is what every guide and every
// other machine calls it.
function matchCommands(query, scope, group, say, linkSelected) {
  var typed = String(query === undefined ? "" : query).trim()
  var needle = typed.toLowerCase()
  var keyed = []
  var leading = []
  var rest = []
  // What only an alias found. Behind the names, because a command whose own
  // name answers the query is the better guess — and in table order, so the
  // tail of the list is as stable as the rest of it.
  var aliased = []
  for (var i = 0; i < COMMANDS.length; i++) {
    if (COMMANDS[i].listed === false) continue
    // A family's members all need the same thing, so inside one the scope
    // has already been answered by the entry that opened it.
    if (group) { if (COMMANDS[i].group !== group) continue }
    else {
      if (needle === "" && COMMANDS[i].group) continue
      // The item and connector menus use the same keys for different
      // actions. Only offer the right set for the current cursor.
      if (scope === "link" && COMMANDS[i].needs !== "link") continue
      if (scope !== "link" && !linkSelected && COMMANDS[i].needs === "link") continue
      if (linkSelected && SELECTION_NEEDS.indexOf(COMMANDS[i].needs) >= 0) continue
      if (scope === "selection" && SELECTION_NEEDS.indexOf(COMMANDS[i].needs) < 0) continue
    }
    if (needle === "") { rest.push(COMMANDS[i]); continue }
    var name = COMMANDS[i].name.toLowerCase()
    var at = name.indexOf(needle)
    if (say) {
      var said = String(say(COMMANDS[i].name)).toLowerCase()
      var there = said.indexOf(needle)
      if (there >= 0 && (at < 0 || there < at)) at = there
    }
    // The key is worth searching as well as the name: someone who half
    // remembers the letter should be able to type it and see what it does.
    // Tested before the substring, or a command whose name happens to contain
    // that letter — align, chan(g)e — buries the one the letter belongs to.
    //
    // One bucket each, so a command that matches by name and by alias both is
    // still offered once.
    // The key's own command first, then the names that start with it.
    // Case counts there: z and Z are two keys.
    if (COMMANDS[i].key === typed) keyed.push(COMMANDS[i])
    else if (at === 0 || COMMANDS[i].key.toLowerCase() === needle) leading.push(COMMANDS[i])
    else if (at > 0) rest.push(COMMANDS[i])
    else if (aliasLeads(COMMANDS[i], needle)) aliased.push(COMMANDS[i])
  }
  return keyed.concat(leading, rest, aliased)
}

// What a family is called, for the line the list shows it under.
function groupTitle(group, say) {
  for (var i = 0; i < COMMANDS.length; i++)
    if (COMMANDS[i].opens === group) return String((say || asWritten)(COMMANDS[i].name)).replace(/…$/, "")
  return ""
}

var ITEM_NAMES = { note: "Note", rect: "Box", ellipse: "Ellipse", diamond: "Diamond", image: "Picture",
                   line: "Line", arrow: "Arrow", "double-arrow": "Double-headed arrow", "dashed-line": "Dashed line" }
function itemKindName(kind, say) {
  return (say || asWritten)(Object.prototype.hasOwnProperty.call(ITEM_NAMES, kind) ? ITEM_NAMES[kind] : "Item")
}

// Build the list just when it is opened. One pass over the connectors, no
// search through the item model for each far end. Long notes are clipped
// before flattening whitespace or comparing the query. The entire label
// stays searchable even in a narrow pane where only part of the row fits.
var CONNECTION_WORDS = { to: "To %1", from: "From %1", labeled: "%1 · %2" }
function connectionChoices(items, links, id, say) {
  if (id < 0 || !links.count) return []
  say = say || asWritten
  var byId = idIndex(items), rows = []
  var to = say(CONNECTION_WORDS.to), from = say(CONNECTION_WORDS.from), labeled = say(CONNECTION_WORDS.labeled)
  for (var i = 0; i < links.count; i++) {
    var link = links.get(i)
    if (link.lfrom !== id && link.lto !== id) continue
    var outward = link.lfrom === id
    var at = byId[outward ? link.lto : link.lfrom]
    if (at === undefined) continue
    var item = items.get(at)
    var text = notePreview(item.itext).slice(0, 40).replace(/\s+/g, " ").trim()
    var peer = text || (itemKindName(item.kind, say) + " #" + item.iid)
    var name = fillText(outward ? to : from, [peer])
    if (link.llabel) name = fillText(labeled, [name, link.llabel])
    rows.push({ name: name, key: "", needs: "", run: "selectLink", from: link.lfrom,
                to: link.lto, literal: true })
  }
  return rows
}

function filterConnections(rows, query) {
  var needle = query.trim().toLowerCase()
  return needle === "" ? rows : rows.filter(function (row) { return row.name.toLowerCase().indexOf(needle) >= 0 })
}

// ------------------------------------------------------- earlier versions
// The helper keeps the file a save replaces, at most one every ten minutes,
// in a folder of the board's own, and names each by when it was kept, in UTC
// (BoardFiles.py, keep_version). What it lists comes back as lines of a name
// and a size.
var VERSION_NAME = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.json$/
// More than the helper keeps, so the list is bounded by this side as well.
var MAX_VERSIONS_LISTED = 64

// When a version was kept, in milliseconds, or NaN for a name that is not one.
function versionTime(name) {
  var m = VERSION_NAME.exec(String(name))
  if (!m) return NaN
  var at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
  // Date.UTC rolls a thirteenth month over into the next year; a name that
  // does not read back as itself was never a time.
  var back = new Date(at)
  return back.getUTCMonth() === Number(m[2]) - 1 && back.getUTCDate() === Number(m[3])
    && back.getUTCHours() === Number(m[4]) ? at : NaN
}

// The helper's listing as rows, newest first, as it lists them.
function versionRows(text) {
  var rows = []
  var lines = String(text).split("\n")
  for (var i = 0; i < lines.length && rows.length < MAX_VERSIONS_LISTED; i++) {
    var parts = lines[i].split("\t")
    var at = parts.length === 2 ? versionTime(parts[0]) : NaN
    if (isNaN(at) || !/^[0-9]{1,12}$/.test(parts[1])) continue
    rows.push({ name: parts[0], bytes: Number(parts[1]), at: at })
  }
  return rows
}

var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
function twoDigits(n) { return (n < 10 ? "0" : "") + n }

// When a version is from, the way a person says it: the day by name while it
// is near, by date once it is not, and the year only when it is another one.
//
// The four shapes are catalog entries like any other, so a language orders a
// date its own way: a weekday, day, month and time; or a day, month, year and
// time, which in English takes a comma the other does not.
var VERSION_SHAPES = { today: "Today %1", yesterday: "Yesterday %1", near: "%1 %2 %3 %4", far: "%1 %2 %3, %4" }
function versionLabel(at, now, say) {
  say = say || asWritten
  var then = new Date(at), today = new Date(now)
  var clock = twoDigits(then.getHours()) + ":" + twoDigits(then.getMinutes())
  var days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
    - new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()) / 86400000)
  if (days === 0) return fillText(say(VERSION_SHAPES.today), [clock])
  if (days === 1) return fillText(say(VERSION_SHAPES.yesterday), [clock])
  var month = say(MONTHS[then.getMonth()])
  if (then.getFullYear() !== today.getFullYear())
    return fillText(say(VERSION_SHAPES.far), [then.getDate(), month, then.getFullYear(), clock])
  return fillText(say(VERSION_SHAPES.near), [say(WEEKDAYS[then.getDay()]), then.getDate(), month, clock])
}

// A board's versions as the rows the command list draws: shaped like the
// commands in the table, so the one panel lists them, and found by typing
// part of when they are from. A row is its date and nothing beside it: how
// long ago that was, where a command has its key, took the room the date
// needed in a narrow panel.
function versionChoices(rows, query, now, say) {
  var typed = String(query === undefined ? "" : query).trim()
  var needle = typed.toLowerCase()
  var found = []
  for (var i = 0; rows && i < rows.length; i++) {
    var label = versionLabel(rows[i].at, now, say)
    if (needle !== "" && label.toLowerCase().indexOf(needle) < 0) continue
    found.push({ name: label, key: "", run: "restoreVersion", arg: rows[i].name,
                 needs: "edit", group: "versions" })
  }
  return found
}

// ------------------------------------------------------------- languages
// The board speaks the language Omarchy is set to. A catalog is one JSON
// object for a language, from the English text to its translation, with %1,
// %2 where something is put in; a counted string is an object of the forms
// its language has ("one", "few", "other"…), found under its English plural.
// English is the text in the source and has no catalog to load: whatever a
// catalog does not have is said in English, string by string.

// The language a line of ~/.config/omarchy/language names, or English.
function languageCode(raw) {
  var code = String(raw === undefined || raw === null ? "" : raw).trim()
  return /^[a-z]{2,3}(-[A-Za-z]{2})?$/.test(code) ? code : "en"
}

// The catalogs to try for a language, most particular first: pt-BR, then pt.
function languageChain(code) {
  if (code === "en") return []
  var dash = code.indexOf("-")
  return dash > 0 ? [code, code.slice(0, dash)] : [code]
}

// CLDR's plural category for a whole count, by Omarchy language code: the
// rules the shell's own Commons/Plural.js has, so a count here takes the
// form it takes in the menu beside it.
function pluralCategory(code, count) {
  var n = Math.abs(Math.trunc(Number(count) || 0))
  var n10 = n % 10
  var n100 = n % 100
  var millions = n !== 0 && n % 1000000 === 0
  function within(value, low, high) { return value >= low && value <= high }
  switch (String(code || "")) {
  case "ja": case "ko": case "zh-CN": case "zh-TW": case "th": case "vi": case "id": case "ms":
    return "other"
  case "hi": case "bn": case "fa": case "si":
    return n <= 1 ? "one" : "other"
  case "fr": case "pt-BR":
    return n <= 1 ? "one" : millions ? "many" : "other"
  case "ca": case "es-MX": case "it": case "pt":
    return n === 1 ? "one" : millions ? "many" : "other"
  case "fil":
    return (n10 === 4 || n10 === 6 || n10 === 9) ? "other" : "one"
  case "is":
    return n10 === 1 && n100 !== 11 ? "one" : "other"
  case "cs": case "sk":
    return n === 1 ? "one" : within(n, 2, 4) ? "few" : "other"
  case "pl":
    if (n === 1) return "one"
    return within(n10, 2, 4) && !within(n100, 12, 14) ? "few" : "many"
  case "ru": case "uk":
    if (n10 === 1 && n100 !== 11) return "one"
    return within(n10, 2, 4) && !within(n100, 12, 14) ? "few" : "many"
  case "hr": case "sr":
    if (n10 === 1 && n100 !== 11) return "one"
    return within(n10, 2, 4) && !within(n100, 12, 14) ? "few" : "other"
  case "sl":
    if (n100 === 1) return "one"
    if (n100 === 2) return "two"
    return within(n100, 3, 4) ? "few" : "other"
  case "lt":
    if (within(n100, 11, 19)) return "other"
    return n10 === 1 ? "one" : n10 >= 2 ? "few" : "other"
  case "lv":
    if (n10 === 0 || within(n100, 11, 19)) return "zero"
    return n10 === 1 ? "one" : "other"
  case "ro":
    if (n === 1) return "one"
    return n === 0 || within(n100, 1, 19) ? "few" : "other"
  case "ar":
    if (n <= 2) return ["zero", "one", "two"][n]
    return within(n100, 3, 10) ? "few" : within(n100, 11, 99) ? "many" : "other"
  case "he":
    return n === 1 ? "one" : n === 2 ? "two" : "other"
  case "ga":
    if (n <= 2) return n === 0 ? "other" : n === 1 ? "one" : "two"
    return within(n, 3, 6) ? "few" : within(n, 7, 10) ? "many" : "other"
  default:
    return n === 1 ? "one" : "other"
  }
}

// %1, %2… put in. In one pass, so something put in that itself reads "%2"
// is left as it is; a hole with nothing for it stays a hole.
function fillText(template, args) {
  return String(template).replace(/%([1-9])/g, function (hole, digit) {
    var value = args ? args[Number(digit) - 1] : undefined
    return value === undefined || value === null ? hole : String(value)
  })
}

// A catalog's own entry for `text`, or undefined: only a property of the
// catalog itself, so "constructor" is a word like any other.
function catalogEntry(catalog, text) {
  return catalog && Object.prototype.hasOwnProperty.call(catalog, text) ? catalog[text] : undefined
}

// `text` in the catalog's language, with `args` put in; English when the
// catalog does not have it.
function translated(catalog, text, args) {
  var found = catalogEntry(catalog, text)
  return fillText(typeof found === "string" && found !== "" ? found : text, args)
}

// A counted string: `one` and `other` are the English forms, the catalog has
// the language's under the English plural, and %1 is the count.
function translatedCount(catalog, language, one, other, count, args) {
  var found = catalogEntry(catalog, other)
  var form = ""
  if (found && typeof found === "object") {
    var category = found[pluralCategory(language, count)]
    form = typeof category === "string" && category !== "" ? category
      : typeof found.other === "string" ? found.other : ""
  }
  if (form === "") form = Number(count) === 1 ? one : other
  return fillText(form, [count].concat(args || []))
}

// Every string that reaches the screen out of a table here rather than out
// of a t("…") written where it is shown: what a controller's tv is handed.
// tests/i18n.js holds the English catalog to these and to the t() calls, so
// a string added to a table has a catalog entry before it is ever shown.
function displayStrings() {
  var found = []
  function add(text) { if (typeof text === "string" && text !== "" && found.indexOf(text) < 0) found.push(text) }
  function hints(table) { for (var i = 0; i < table.length; i++) add(table[i][1]) }
  var i, j
  for (i = 0; i < COMMANDS.length; i++) add(COMMANDS[i].name)
  for (i = 0; i < MENU_COMMANDS.length; i++) add(MENU_COMMANDS[i].label)
  add(ZOOM_COMMANDS[0].label)
  add(CLOSE_TIP)
  var tables = [BOARD_HINTS, ctrlHints(false), ctrlHints(true), FIND_HINTS, ARRANGE_HINTS, PINNED_HINTS, BROWSER_HINTS,
                TRASH_HINTS, PALETTE_HINTS, CONFLICT_HINTS, PROMPT_HINTS, EMPTY_HINTS, START_HINTS]
  for (i = 0; i < tables.length; i++) hints(tables[i])
  for (var outcome in LINK_HINTS) add(LINK_HINTS[outcome])
  for (var glueOutcome in GLUE_HINTS) add(GLUE_HINTS[glueOutcome])
  // The help list: what each key does, and the keys themselves where they
  // are said in words rather than as keys.
  for (i = 0; i < KEY_HELP_SECTIONS.length; i++) {
    add(KEY_HELP_SECTIONS[i].title)
    for (j = 0; j < KEY_HELP_SECTIONS[i].rows.length; j++) {
      var row = KEY_HELP_SECTIONS[i].rows[j]
      if (keysInWords(row[0])) add(row[0])
      add(row[1])
    }
  }
  for (var shape in VERSION_SHAPES) add(VERSION_SHAPES[shape])
  for (var kind in ITEM_NAMES) add(ITEM_NAMES[kind])
  add("Item")
  for (var word in CONNECTION_WORDS) add(CONNECTION_WORDS[word])
  for (i = 0; i < WEEKDAYS.length; i++) add(WEEKDAYS[i])
  for (i = 0; i < MONTHS.length; i++) add(MONTHS[i])
  for (i = 0; i < EXPORT_PALETTE_NAMES.length; i++) {
    add(exportNote(EXPORT_PALETTE_NAMES[i], false))
    add(exportNote(EXPORT_PALETTE_NAMES[i], true))
  }
  for (i = 0; i < CANVAS_PATTERNS.length; i++) add(CANVAS_PATTERNS[i])
  add("Plain")
  for (i = 0; i < CANVAS_COLOURS.length; i++) add(CANVAS_COLOURS[i])
  for (i = 0; i < TEXTURES.length; i++) add(TEXTURES[i])
  for (var refusal in PICTURE_REFUSALS) add(PICTURE_REFUSALS[refusal])
  add(UNCHECKED_PICTURE)
  add(FULL_ITEMS)
  add(FULL_LINKS)
  add(TOO_LONG_LINK_LABEL)
  add(TOO_MANY_LABEL_BYTES)
  add(TOO_LARGE)
  add(TOO_LONG_LIST)
  add("has a note longer than 1 MB")
  add(tooManyRows({ items: { length: MAX_ITEMS + 1 } }))
  add(tooManyRows({ links: { length: MAX_LINKS + 1 } }))
  add(DAMAGE_SYMLINK)
  add(DAMAGE_LARGE)
  add(DAMAGE_UNCHECKED)
  return found
}

// Whether a help row's key column says something in words: "drag on canvas",
// "hold ctrl", as against "ctrl+d" or "h j k l", which read the same anywhere.
var KEY_WORDS = /^(ctrl|shift|super|alt|tab|esc|del|enter|space|backspace|wheel|png|hjkl|HJKL|[a-z]|[A-Z]|F[0-9]+)$/
function keysInWords(keys) {
  var parts = String(keys).split(/[^A-Za-z0-9]+/)
  for (var i = 0; i < parts.length; i++) if (parts[i] !== "" && !/^[0-9]+$/.test(parts[i]) && !KEY_WORDS.test(parts[i])) return true
  return false
}

function commandByName(name) {
  for (var i = 0; i < COMMANDS.length; i++) if (COMMANDS[i].name === name) return COMMANDS[i]
  return null
}

// The glyph a command wears in the list, as the shell's menu gives every row
// one. Font Awesome's codepoints, which Nerd Fonts keep where Font Awesome put
// them; the theme's font need not carry them, and Qt falls back to one that
// does, as it does for the menu. Keyed by what a command runs, then by its
// argument, so a new command in a family already here has one already.
var COMMAND_ICONS = {
  addRelative: { line: "\uf068", arrow: "\uf178", note: "\uf249", rect: "\uf096", ellipse: "\uf10c", diamond: "\uf29f" },
  glueKey: "\uf178",
  setTexture: "\uf00a",
  editSelected: "\uf040",
  cycleKind: "\uf1b2",
  recolorItem: "\uf1fc",
  toggleLinking: "\uf0c1",
  selectLink: "\uf0c1",
  beginLinkEdit: "\uf040",
  reverseLink: "\uf0ec",
  removeLink: "\uf127",
  unlinkSelected: "\uf127",
  unglueTargets: "\uf127",
  duplicateTargets: "\uf24d",
  removeTargets: "\uf1f8",
  beginArrange: "\uf037",
  alignTargets: { left: "\uf036", right: "\uf038", top: "\uf062", bottom: "\uf063",
                  centreX: "\uf037", centreY: "\uf039" },
  spreadTargets: { x: "\uf07e", y: "\uf07d" },
  layerTargets: { forward: "\uf106", backward: "\uf107", front: "\uf102", back: "\uf103" },
  togglePin: "\uf08d",
  togglePinnedSelection: "\uf08d",
  toggleMark: "\uf046",
  markAll: "\uf14a",
  undo: "\uf0e2",
  redo: "\uf01e",
  copySelection: "\uf0c5",
  pasteClipboard: "\uf0ea",
  beginFind: "\uf002",
  fitToItems: "\uf065",
  resetView: "\uf015",
  setCanvasBackground: "\uf03e",
  setCanvasColour: "\uf042",
  // A family's entry wears the glyph its members do.
  openGroup: { texture: "\uf00a", layer: "\uf0dc", canvas: "\uf03e", png: "\uf03e", conflict: "\uf0a0",
               versions: "\uf1da", connections: "\uf0c1" },
  restoreVersion: "\uf1da",
  toggleWindowMode: "\uf2d0",
  // Columns for side by side, a stack of boxes for stacked.
  toggleSplit: { "side-by-side": "\uf0db", stacked: "\uf233" },
  otherPane: "\uf0ec",
  evenSplit: "\uf0b2",
  openBrowser: "\uf07c",
  newBoard: "\uf016",
  renameBoard: "\uf044",
  importBoard: "\uf019",
  exportBoard: "\uf045",
  exportBoardPlain: "\uf045",
  choosePng: "\uf03e",
  saveNow: "\uf0c7",
  conflictUseDisk: "\uf0a0",
  conflictSaveCopy: "\uf0c5",
  conflictReplaceDisk: "\uf0c7",
  toggleMenu: "\uf0c9",
  toggleHelp: "\uf11c",
  beginPalette: "\uf120",
  beginSelectionActions: "\uf0ca"
}
function commandIcon(command) {
  if (!command) return ""
  // Zooming is the one family told apart by a number rather than a name.
  if (command.run === "zoomCentre") return command.arg > 1 ? "\uf00e" : "\uf010"
  var icon = COMMAND_ICONS[command.run]
  if (icon && typeof icon === "object") icon = icon[command.arg]
  return typeof icon === "string" ? icon : ""
}

// The shortcut list, in the groups a person looks for a key by, most used
// first: making and moving things, then the view, then files. The shell's own
// panels break a long list with small labels and a rule between sections, and
// forty rows with nothing between them read as a wall.
var KEY_HELP_SECTIONS = [
  { title: "Make and change", rows: [
    ["q w e r t", "new note, box, ellipse, diamond, line"],
    ["z, move, z", "join two shapes with a glued arrow, or glue an arrow to a shape"],
    ["z z", "a glued arrow beside the shape; with nothing selected, a new arrow"],
    ["Z", "unglue: an arrow lets go of both ends, a shape of every arrow on it"],
    ["s", "cycle shape or line style"],
    ["end dropped on a shape", "a line's end glues to its edge and follows it"],
    ["enter / i", "write in it, as plain text"],
    ["c", "change its colour"],
    [". then Item texture", "plain, ruled, grid, dots or hatch background"],
    ["p / shift+p", "pin as background / select backgrounds"],
    ["ctrl+d", "duplicate it, connectors between the copies included"],
    ["del / backspace", "delete what is marked, or the one under the cursor"],
    ["u / ctrl+r", "undo / redo"]
  ] },
  { title: "Move and arrange", rows: [
    ["h j k l", "move the selection around"],
    ["tab", "cycle through everything"],
    ["H J K L", "push the selected item"],
    ["ctrl+hjkl", "resize it, from the bottom-right"],
    ["ctrl / ctrl+shift + hjkl", "on a line: move its head / its tail"],
    ["space", "mark this one as well"],
    ["a", "mark everything"],
    ["g then h j k l", "align the marked items on that edge"],
    ["g then c / m", "align their centres on one line"],
    ["g then H J K L", "spread them evenly, outermost two staying put"],
    ["] / [", "bring forward / send backward, where they overlap"],
    ["} / {", "bring right to the front / send right to the back"]
  ] },
  { title: "Connect", rows: [
    ["x", "connect for a labeled diagram · x on one, click or tab to the other, x again"],
    [". then Connections", "select a connector on this item, or click the connector itself"],
    ["enter / i on a connector", "edit the connector label · enter saves, esc cancels"],
    [".", "reverse or remove the selected connector"],
    // Which of the two it will be is said on the line in the header while the
    // far end is being chosen, so this row says that there is a choice rather
    // than asking anyone to work out which side of it they are on.
    ["x on a connected pair", "turn that connector round, or remove it — the line says which"],
    ["X", "remove every connector on this item at once"]
  ] },
  { title: "View", rows: [
    ["f", "fit the whole board on screen"],
    ["0", "reset the view"],
    ["+ / -", "zoom"],
    ["F11", "fullscreen or windowed"],
    ["v / V", "split side by side / stacked; the same key again for one pane"],
    ["o", "the other pane; b there opens another board in it"],
    ["/", "find: type to search the notes, enter steps through matches"]
  ] },
  { title: "Find your way", rows: [
    ["? / F1", "this list"],
    ["hold ctrl", "the bar shows what ctrl does, until you let go"],
    [": / ctrl+p", "run any command by name, without knowing its key"],
    [". or right-click", "what can be done with what is selected"],
    ["m", "show or hide the menu in the header"],
    ["m then h l / tab", "walk the menu; enter picks, esc closes"],
    ["esc", "back out, then close the board"]
  ] },
  { title: "Boards and files", rows: [
    ["b", "boards: browse, open, create"],
    ["ctrl+n / F2", "new board / name the current board"],
    ["ctrl+o", "import a native board"],
    ["ctrl+s", "save now; retry a failed save, or settle a conflict"],
    ["ctrl+shift+s / ctrl+e", "export editable copy / PNG of the board"],
    ["mark, then ctrl+e", "a PNG of just what is marked, backgrounds included"],
    [": png", "the same picture on white, on black, or in black and white"],
    ["super+v", "paste a picture or text (also ctrl+v)"],
    ["super+c", "copy a picture or text (also ctrl+c)"]
  ] },
  { title: "Pointer", rows: [
    ["shift+click", "mark items together"],
    ["drag on canvas", "sweep a rectangle to mark everything it touches"],
    ["shift+drag", "sweep, keeping what was already marked"],
    ["drag an item", "move it, and everything marked with it; it lines up with what it nears"],
    ["shift while dragging", "no magnet: place it, or a line end, anywhere"],
    ["middle/right drag", "pan the canvas"],
    ["drag the line between panes", "resize them; double-click it to even them out"],
    ["wheel", "zoom at the pointer"]
  ] }
]

// Every row, in order, for what wants the whole list at once: the key column is
// measured over all of them, so it lines up from one section to the next.
var KEY_HELP = (function () {
  var rows = []
  for (var i = 0; i < KEY_HELP_SECTIONS.length; i++) rows = rows.concat(KEY_HELP_SECTIONS[i].rows)
  return rows
})()

// A help label as the keys to press and the words between them, so the keys
// can be drawn as key caps: "g then h j k l" is g, "then", h, j, k, l. It reads
// the label as shown, translated or not, because a translation moves the words
// and keeps the keys ("Strg halten").
//
// A key is a single character, a function key, a named key, or a run of the
// letters hjkl standing for all four; a token holding a + is a chord, its keys
// drawn and anything else in it kept as words ("shift+click"). A slash or a
// comma between keys is a word, so "p / shift+p" reads as two choices; the
// slash alone is the find key. The one single letter that is a word is "a"
// after a word, as in "x on a connected pair".
var KEY_NAMES = ["ctrl", "shift", "alt", "super", "tab", "esc", "enter", "del", "backspace",
  "space", "strg", "umschalt", "entf", "eingabe", "leertaste", "rücktaste"]
function isKeyName(word) {
  if (word.length === 1) return true
  if (/^F\d{1,2}$/.test(word)) return true
  if (/^[hjklHJKL]{4}$/.test(word)) return true
  return KEY_NAMES.indexOf(word.toLowerCase()) >= 0
}
function keyLabelParts(label) {
  var text = String(label === undefined || label === null ? "" : label)
  var tokens = text.split(/\s+/).filter(function (t) { return t !== "" })
  var out = []
  function word(w) {
    var last = out.length ? out[out.length - 1] : null
    if (last && last.text !== undefined) last.text += (/^[,]/.test(w) ? "" : " ") + w
    else out.push({ text: w })
  }
  function key(k) { out.push({ key: k }) }
  var lastWasWord = false
  for (var i = 0; i < tokens.length; i++) {
    var t = tokens[i]
    if (tokens.length === 1 && t.length === 1) { key(t); break }
    if (t === "/" && i > 0 && i < tokens.length - 1) { word("/"); lastWasWord = false; continue }
    // A + standing between two chords joins them; at the start it is the key.
    if (t === "+" && i > 0 && tokens[i - 1] !== "/") { word("+"); lastWasWord = false; continue }
    var trail = ""
    if (t.length > 1 && /,$/.test(t)) { trail = ","; t = t.slice(0, -1) }
    if (t === "a" && lastWasWord) { word(t + trail); continue }
    if (t.length > 1 && t.indexOf("+") > 0 && t.indexOf("+") < t.length - 1) {
      var parts = t.split("+")
      var anyKey = false
      for (var p = 0; p < parts.length; p++) {
        if (isKeyName(parts[p])) { key(parts[p]); anyKey = true }
        else word((p > 0 ? "+" : "") + parts[p])
      }
      if (trail) word(trail)
      lastWasWord = !anyKey
      continue
    }
    if (isKeyName(t)) {
      key(t)
      if (trail) word(trail)
      lastWasWord = false
    } else {
      word(t + trail)
      lastWasWord = true
    }
  }
  return out
}

// ---------------------------------------------------------------- marshalling
// One shape in, one shape out. The file, the undo stack and the models all
// speak this, so there is a single definition of what an item is.

function itemRows(items) {
  var out = [], byId = null
  for (var i = 0; i < items.count; i++) {
    var n = items.get(i)
    var row = { id: n.iid, kind: n.kind, x: n.ix, y: n.iy, w: n.iw, h: n.ih, tint: n.itint, text: n.itext, pinned: n.ipinned === true, src: n.isrc }
    if (isLine(n.kind)) {
      var ends = lineEnds(n)
      row.ax = ends.ax; row.ay = ends.ay; row.bx = ends.bx; row.by = ends.by
      // Glue only to an item that is on the board and can hold it.
      if (n.aon || n.bon) {
        if (!byId) byId = idIndex(items)
        if (n.aon && gluedPoint(items, byId, n.aon, 0, 0)) row.from = { id: n.aon, x: lineUnit(n.aonx, 0.5), y: lineUnit(n.aony, 0.5) }
        if (n.bon && gluedPoint(items, byId, n.bon, 0, 0)) row.to = { id: n.bon, x: lineUnit(n.bonx, 0.5), y: lineUnit(n.bony, 0.5) }
      }
    }
    if (n.kind !== "image" && normalizeTexture(n.itexture) !== "plain") row.texture = n.itexture
    out.push(row)
  }
  return out
}

function linkRows(links) {
  var out = []
  for (var i = 0; i < links.count; i++) {
    var link = links.get(i)
    var row = { from: link.lfrom, to: link.lto }
    var label = link.llabel
    if (label) row.label = label
    out.push(row)
  }
  return out
}

// A board file can be hand-edited, copied between machines or half-written by
// something else. Everything coming in is coerced to something the canvas can
// actually draw: a string where a number belongs would otherwise become NaN
// geometry and be written straight back out.
function num(value, fallback) {
  var n = typeof value === "number" ? value : typeof value === "string" ? parseFloat(value) : NaN
  return isFinite(n) ? n : fallback
}

// Makes a model hold these rows, changing as little as it can: rows that are
// still where they were have only their changed roles set, so the items a
// pane already draws stay drawn. Everything after the first row that is not
// where it was is taken out and put back. Rows are read as written by itemRows;
// nothing here is checked the way fillItems checks a file, because these come
// from a snapshot this board took.
function syncItems(items, rows) {
  var same = 0
  while (same < rows.length && same < items.count && items.get(same).iid === rows[same].id) same++
  for (var i = 0; i < same; i++) {
    var have = items.get(i), want = rows[i]
    var ends = lineEndRoles(want)
    for (var role in ends) if (have[role] !== ends[role]) items.setProperty(i, role, ends[role])
    var glue = glueRoles(want)
    for (var g in glue) if (have[g] !== glue[g]) items.setProperty(i, g, glue[g])
    if (have.kind !== want.kind) items.setProperty(i, "kind", want.kind)
    if (have.ix !== want.x) items.setProperty(i, "ix", want.x)
    if (have.iy !== want.y) items.setProperty(i, "iy", want.y)
    if (have.iw !== want.w) items.setProperty(i, "iw", want.w)
    if (have.ih !== want.h) items.setProperty(i, "ih", want.h)
    if (have.itint !== want.tint) items.setProperty(i, "itint", want.tint)
    if (have.itexture !== normalizeTexture(want.texture)) items.setProperty(i, "itexture", normalizeTexture(want.texture))
    if (have.itext !== want.text) items.setProperty(i, "itext", want.text)
    if (have.ipinned !== (want.pinned === true)) items.setProperty(i, "ipinned", want.pinned === true)
    if (have.isrc !== want.src) items.setProperty(i, "isrc", want.src)
  }
  for (var r = items.count - 1; r >= same; r--) items.remove(r)
  for (var a = same; a < rows.length; a++) {
    var n = rows[a]
    items.append(Object.assign({ iid: n.id, kind: n.kind, ix: n.x, iy: n.y, iw: n.w, ih: n.h, itint: n.tint },
                               lineEndRoles(n),
                               { itext: n.text, ipinned: n.pinned === true, isrc: n.src, itexture: normalizeTexture(n.texture) },
                               glueRoles(n)))
  }
}

// The largest id an item can have. Ids are whole numbers from 1, and a board
// keeps its next one in a 32-bit int: one past this is the most it can hold,
// and it is the next id of a board that has run out of new ones (newIds).
var MAX_ID = 2147483646

// A lookup by id. Not `{}`: Qt keeps an object's whole-number keys in a flat
// array whenever each new one is no more than about a quarter past the last,
// so sixty chosen ids (4095, 5119, 6399…) ask for 16 GB and end the shell, and
// ended it again at every start, on the board it opened with. One key far out
// makes the object keep its keys one by one from the beginning, and it goes on
// doing so once that key is gone. A Map would do as well and is 30 times
// slower here.
function numberMap() {
  var sparse = {}
  sparse[4294967294] = 0
  delete sparse[4294967294]
  return sparse
}

function isItemId(id) {
  return id >= 1 && id <= MAX_ID && Math.floor(id) === id
}

function fillItems(items, rows) {
  items.clear()
  appendRows(items, itemModelRows(rows), 0, Infinity)
}

// A board's rows as the model holds them, every one with an id of its own.
// Worked out for all of them before any is added, so a board can be added a
// few at a time (appendRows) and still get the ids it would all at once.
function itemModelRows(rows) {
  var made = []
  if (!rows) return made
  var used = numberMap()
  var reserved = numberMap()
  for (var r = 0; r < rows.length; r++) {
    var existing = num(rows[r].id, 0)
    if (isItemId(existing)) reserved[existing] = true
  }
  var nextId = 1
  for (var i = 0; i < rows.length; i++) {
    var n = rows[i]
    // Ids have to be unique: connectors reference them, so a duplicate would
    // silently join the wrong things.
    var id = num(n.id, 0)
    id = (isItemId(id) && !used[id]) ? id : 0
    while (id === 0) {
      if (!used[nextId] && !reserved[nextId]) id = nextId
      nextId++
    }
    used[id] = true
    var kind = KINDS.indexOf(n.kind) >= 0 ? n.kind
      : (n.kind === "image" && imageIsValid(n.src) ? "image" : "note")
    made.push(Object.assign({ iid: id }, lineEndRoles(n), {
      kind: kind,
      ix: clampCoord(num(n.x, 0)),
      iy: clampCoord(num(n.y, 0)),
      iw: clampSize(num(n.w, 180)),
      ih: clampSize(num(n.h, 140)),
      itint: normalizeTint(n.tint || n.color),
      itexture: kind === "image" ? "plain" : normalizeTexture(n.texture),
      itext: typeof n.text === "string" ? wholeText(n.text) : "",
      ipinned: n.pinned === true,
      isrc: kind === "image" ? n.src : ""
    }, glueRoles({ kind: kind, from: n.from, to: n.to })))
  }
  // Glue holds only to an item on this board that can take it, and never to
  // the line itself; anything else is let go of as the board is read.
  var holds = numberMap()
  for (var h = 0; h < made.length; h++) if (canHoldGlue(made[h])) holds[made[h].iid] = true
  for (var m = 0; m < made.length; m++) {
    if (!holds[made[m].aon] || made[m].aon === made[m].iid) made[m].aon = 0
    if (!holds[made[m].bon] || made[m].bon === made[m].iid) made[m].bon = 0
  }
  return made
}

// Half of a surrogate pair is not a character and no file can hold it: saved,
// it becomes U+FFFD, and the board then looked like one somebody else had
// written. It becomes that as it is read instead.
var LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/
function wholeText(text) {
  if (!LONE_SURROGATE.test(text)) return text
  return text.replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g,
    function (found) { return found.length === 2 ? found : "\ufffd" })
}

// Adds made rows to the model from `from` on, until they are all in or `ms`
// have passed, and answers where it stopped. Each row added to a board on
// screen is an item built on the shell's thread, about a millisecond each, so
// a large board is added a slice at a time with frames drawn in between
// rather than in one stall of seconds (tests/hostile.js). At least one row is
// added each time, so it always finishes. Qt can defer expensive text
// layout until after append returns. Also yield after half a million
// code units so several near-limit notes don't all reach the same frame.
// An unsliced fill (Infinity) still appends every row in one call.
var FILL_SLICE_MS = 30
function appendRows(items, made, from, ms) {
  var start = Date.now()
  var at = from, units = 0
  if (at >= made.length) return at
  do {
    var row = made[at++]
    items.append(row)
    units += row.itext.length
    if (ms !== Infinity && units >= MAX_NOTE_LENGTH / 2) break
  } while (at < made.length && Date.now() - start < ms)
  return at
}

// Connectors reference ids, so one whose ends did not survive is dropped
// rather than left dangling.
function fillLinks(links, items, rows) {
  links.clear()
  if (!rows || !rows.length) return
  var seen = numberMap(), made = []
  // One index of the items, rather than a scan of them per endpoint: loading a
  // board was costing time proportional to items times connectors.
  var byId = idIndex(items), count = items.count
  for (var i = 0; i < rows.length; i++) {
    var l = rows[i]
    // Ends are item ids, which are numbers, so they are read as numbers: the
    // index is a plain object, and a name like "toString" is one every plain
    // object answers to. An id written as "3" still means item 3.
    var from = typeof l.from === "number" ? l.from : num(l.from, 0)
    var to = typeof l.to === "number" ? l.to : num(l.to, 0)
    // Both ends must exist, an item cannot be joined to itself, and the same
    // pair cannot appear twice; from/to retain its direction.
    if (from === to) continue
    var a = byId[from], b = byId[to]
    if (a === undefined || b === undefined) continue
    // Pair row numbers in either direction without allocating a string
    // per link. Both are below count, even for ids near MAX_ID. Only the
    // pairs actually present have entries in this plain object.
    var key = a < b ? a * count + b : b * count + a
    if (seen[key]) continue
    seen[key] = true
    // Only the CLI can open a board over the limit for repair. Leave such
    // text untouched until replaced, including a label padded with spaces.
    var label = l.label && l.label.length > MAX_LINK_LABEL_LENGTH ? l.label : linkLabel(l.label)
    made.push({ lfrom: from, lto: to, llabel: label })
  }
  // A single ListModel insertion tells each pane to rebuild its connector
  // cache once, even when a board opens with 20,000 connectors.
  if (made.length) links.append(made)
}

function indexOfId(items, id) {
  for (var i = 0; i < items.count; i++) if (items.get(i).iid === id) return i
  return -1
}

// An id -> index map, which the canvas keeps until rows come, go or move.
function idIndex(items) {
  var map = numberMap()
  for (var i = 0; i < items.count; i++) map[items.get(i).iid] = i
  return map
}

// One past every id on the board, and never less than the one it stored. A
// board with an item at MAX_ID answers one past MAX_ID: it has run out.
function nextFreeId(items, stored) {
  var id = num(stored, 1)
  if (!isItemId(id)) id = 1
  for (var i = 0; i < items.count; i++) id = Math.max(id, items.get(i).iid + 1)
  return id
}

// Ids for `count` new items on a board whose next id is `next`, and its next
// id after them. They follow on from `next`, as they always have. A board
// that came with an id near MAX_ID runs out of those, and then gets the
// smallest ids no item has: an id past MAX_ID is not one, and opening the
// board again would give that item another and drop its connectors.
function newIds(items, next, count) {
  var ids = []
  if (isItemId(next) && next + count - 1 <= MAX_ID) {
    for (var i = 0; i < count; i++) ids.push(next + i)
    return { ids: ids, next: next + count }
  }
  var used = numberMap()
  for (var r = 0; r < items.count; r++) used[items.get(r).iid] = true
  for (var id = 1; ids.length < count; id++) if (!used[id]) ids.push(id)
  return { ids: ids, next: MAX_ID + 1 }
}

// The newest format this reads. Every version from 1 up to it still loads:
// older boards are migrated on the way in rather than refused. The command
// line asks this too, to tell a board from a newer Omarchyform apart from one
// that is broken.
//
// Version 6 was a board with its edit history, which Omarchyform 0.4.7 to
// 0.4.10 kept in the file. Older readers open newer boards read-only, so keep
// writing the oldest format that can carry everything on the board.
var LABEL_VERSION = 9
var FORMAT_VERSION = LABEL_VERSION
var LINE_VERSION = 8
var TEXTURE_VERSION = 7
var PLAIN_VERSION = 5

function boardVersion(rows, links) {
  if (links.some(function (link) { return !!link.label })) return LABEL_VERSION
  if (rows.some(function (row) { return isLine(row.kind) })) return LINE_VERSION
  return rows.some(function (row) { return row.texture !== undefined }) ? TEXTURE_VERSION : PLAIN_VERSION
}

// A whole number from 1 to FORMAT_VERSION. "5" and 4.5 are not versions.
function knownVersion(version) {
  return typeof version === "number" && version >= 1 && version <= FORMAT_VERSION && Math.floor(version) === version
}

// The longest a note can be. Text is laid out, marked up and written out on
// the shell's own thread, so the bar and everything else in the shell wait
// while it is, for a time that grows with the length: measured on 2026-10-04,
// a 1 MB note held the shell for 47ms when its board loaded and 41ms on every
// edit, and a shared board can carry thirty times that. A board is a file
// anyone can write, so this is checked where text arrives rather than trusted
// to have been checked where it was written. The same as the largest paste
// (cliptext in BoardFiles.sh), so whatever can be pasted fits in a note.
var MAX_NOTE_LENGTH = 1048576

// What a paste into a field being typed in inserts, given how much of the
// field's text stays: the clipboard's text, with its line breaks folded into
// spaces in a field that holds one line, or null when the field would end up
// longer than `limit`. Nothing is cut short — a paste that does not fit is
// refused whole, the way the clipboard helper refuses one over 1 MiB.
function fitPaste(text, kept, limit, lines) {
  var insert = lines ? String(text) : String(text).replace(/\r\n|\r|\n/g, " ")
  return kept + insert.length > limit ? null : insert
}

// How long a stretch of text with no space in it can be before a note stops
// looking for a word boundary to break it at. Qt's ordinary wrap searches a
// run for one before breaking it anywhere, and the search grows with the
// square of the run: an unbroken 256 KB line — a pasted base64 blob, a
// minified file — held a note's first frame for 9.5s offscreen, and 64 KB of
// it froze the shell long enough on the desktop for the compositor to offer to
// kill it. Wrapped anywhere it takes 53ms. A run this long already breaks
// mid-word, so only the rest of such a note looks any different for it.
//
// A no-break space is not somewhere to break, though \s in a pattern takes it
// for a space: 256 KB of them held every keystroke for 11 seconds. Each run
// is looked at from where it would end, so most of the text is not read.
var LONG_RUN = 256
function breaksLine(code) {
  return code === 32 || (code >= 9 && code <= 13) || (code >= 0x2000 && code <= 0x200a && code !== 0x2007)
    || code === 0x2028 || code === 0x2029 || code === 0x3000 || code === 0x1680 || code === 0x205f
}
function hasLongRun(text) {
  if (typeof text !== "string") return false
  for (var end = LONG_RUN - 1; end < text.length;) {
    var at = end
    while (at > end - LONG_RUN && !breaksLine(text.charCodeAt(at))) at--
    if (at === end - LONG_RUN) return true
    end = at + LONG_RUN
  }
  return false
}

// The editor draws a paragraph in a time that grows with the square of its
// lines and tabs: 512 KB of tabs took 47 seconds to open. Lines a character of
// its own breaks (U+2028) are handed to it as paragraphs, which is what it
// gives back, and a paragraph with more tabs than this is not edited here.
var MAX_PARAGRAPH_TABS = 32768
function editorText(text) { return text.replace(/[\u000b\u000c\u2028\u2029]/g, "\n") }
function tooManyTabs(text) {
  function tabs(s) { return (s.match(/\t/g) || []).length }
  return text.length > MAX_PARAGRAPH_TABS && tabs(text) > MAX_PARAGRAPH_TABS
    && text.split("\n").some(function (line) { return line.length > MAX_PARAGRAPH_TABS && tabs(line) > MAX_PARAGRAPH_TABS })
}

// Where in a board's rows the first item is whose text is longer than a note
// can be, or -1. An index rather than an id: a version 1 board has no ids.
function overlongNote(rows) {
  if (!rows) return -1
  for (var i = 0; i < rows.length; i++) {
    var n = rows[i]
    if (n && typeof n.text === "string" && n.text.length > MAX_NOTE_LENGTH) return i
  }
  return -1
}

// The most a board holds. Every item is a delegate the shell builds on its own
// thread, and the bar and everything else wait while it does: measured on
// 2026-10-11 on Qt 6.12.0, offscreen with the real board, 1,000 items took
// 2.1s and 138 MB to open, 5,000 took 12.3s and 675 MB, and 20,000 took 92s
// and 2.7 GB, from a file under 1 MB. The largest board benchmarked is 3,000
// (docs/performance.md), and pan and zoom are already over the frame budget
// there. A board is a file anyone can write, so this is checked where a board
// arrives and wherever one grows, not trusted to have been kept elsewhere.
var MAX_ITEMS = 5000
var MAX_LINKS = 20000
// The field counts UTF-16 code units. The whole board can carry that many
// ASCII letters on every connector, or fewer letters in a multi-byte script.
var MAX_LINK_LABEL_LENGTH = 64
var MAX_LINK_LABEL_BYTES = 1280000
// What a board's file may weigh: the most an import reads, and the most a
// board in the library is read at, whoever put it there. BoardFiles.sh holds
// max_board_bytes to the same.
var MAX_BOARD_BYTES = 33554432

function thousands(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
}
var FULL_ITEMS = "A board holds at most " + thousands(MAX_ITEMS) + " items"
var FULL_LINKS = "A board holds at most " + thousands(MAX_LINKS) + " connectors"
var TOO_LONG_LINK_LABEL = "has a connector label longer than " + MAX_LINK_LABEL_LENGTH + " characters"
var TOO_MANY_LABEL_BYTES = "has more than " + thousands(MAX_LINK_LABEL_BYTES) + " bytes of connector labels"
// What a board past MAX_BOARD_BYTES is, wherever it is turned away.
var TOO_LARGE = "larger than " + MAX_BOARD_BYTES / 1048576 + " MB"
// Why a board is read-only when its file was never read: said after the
// board's name, as boardLimit's reasons are.
var DAMAGE_SYMLINK = "goes through a symlink"
var DAMAGE_LARGE = "is " + TOO_LARGE
var DAMAGE_UNCHECKED = "could not be checked"
// What a picture the helper gave no answer about is said to be.
var UNCHECKED_PICTURE = "could not be checked"

// Qt's JSON.parse keeps every element of an array it is still reading on the
// engine's own stack, and nothing checks that stack as it grows: past about
// 557,000 at once (4 MiB of 8-byte values, and the margin kept past it) the
// shell segfaults. Measured on 2026-10-12 on Qt 6.12.0: an array of 540,000
// zeros parsed in 70ms, and one of 560,000, a 1.1 MB file, took the process
// down, as did 300,000 held inside another 300,000. Arrays side by side are
// each let go of, and an object keeps nothing. So what is counted is what is
// open at once on the way in; anything this writes holds at most 20,000 at
// once, a board's connectors.
var MAX_JSON_OPEN = 100000

// Whether JSON.parse can read this without holding more than MAX_JSON_OPEN.
// A text with fewer commas and brackets than that in all is settled by
// counting them; anything else is walked, strings stepped over. The walk refuses
// anything nested deeper than the parser goes, rather than keep every level:
// the parser stops there.
//
// Three more things cost far more than their bytes. A whole number for a key
// is the 16 GB of numberMap above, inside the parser where nothing can be done
// about it: nothing this writes has one. Keys of many different names, in one
// object or in many, take time that grows with the square of them: 39 seconds
// for 50,000 in 750 KB, where a board has some thirty. And every object and
// list closed again has still been made: a board from before 0.4.11 with a full
// history in it, 16 MB of moves, has over a million, and takes a second to read.
var MAX_JSON_NAMES = 4000
var MAX_JSON_MADE = 1250000
var NUMBER_KEY = /"(?:[0-9]|\\u003[0-9])+"[ \t\r\n]*:/

// Whether keys have more than MAX_JSON_NAMES different names. A quote with a
// colon after it ends a key, unless it is an escaped one inside a string.
function manyNames(text) {
  var colons = 0, at = -1
  while (colons <= MAX_JSON_NAMES && (at = text.indexOf(":", at + 1)) >= 0) colons++
  if (colons <= MAX_JSON_NAMES) return false
  var seen = Object.create(null), names = 0
  function escaped(quote) {
    var from = quote
    while (from > 0 && text.charCodeAt(from - 1) === 92) from--
    return (quote - from) % 2 === 1
  }
  function more(end) {
    if (text.charCodeAt(end - 1) === 92 && escaped(end)) return false
    var start = text.lastIndexOf('"', end - 1)
    var name = text.slice(start + 1, end)
    // The rest of a name with an escaped quote in it: counted each time.
    if (seen[name] === true && text.charCodeAt(start - 1) !== 92) return false
    seen[name] = true
    return ++names > MAX_JSON_NAMES
  }
  for (at = text.indexOf('":'); at >= 0; at = text.indexOf('":', at + 2)) if (more(at)) return true
  // The same with room before the colon, which no writer here leaves.
  var spaced = /"[ \t\r\n]+:/g, found
  while ((found = spaced.exec(text)) !== null) if (more(found.index)) return true
  return false
}

function jsonFits(text) {
  text = String(text)
  if (NUMBER_KEY.test(text) || manyNames(text)) return false
  var seen = 0, at = -1
  while (seen < MAX_JSON_OPEN && (at = text.indexOf(",", at + 1)) >= 0) seen++
  at = -1
  while (seen < MAX_JSON_OPEN && (at = text.indexOf("[", at + 1)) >= 0) seen++
  if (seen < MAX_JSON_OPEN) return true
  // Inside an object, commas cost nothing. Step over a few complete strings
  // and the text between them in one go. The sticky match starts exactly
  // where we are and stops before any container or string with an escape.
  var fields = /(?:[^"\\[\]{}]*"[^"\\]*"){1,16}/y
  // Inside a string, consume ordinary characters or whole escape pairs.
  // Bound the match below: a regexp over all 32 MiB can exhaust V8's stack.
  var stringPart = /^(?:[^"\\]|\\[\s\S])+/g
  var open = [], held = 0, made = 0, n = text.length
  for (var i = 0; i < n; i++) {
    var c = text.charCodeAt(i)
    if (c === 34) {
      var end = text.indexOf('"', i + 1)
      if (end < 0) return true
      if (text.charCodeAt(end - 1) === 92) {
        // The first quote might be escaped. A backslash at the edge of
        // a chunk stays for the next chunk, together with what it escapes.
        end = i + 1
        while (end < n && text.charCodeAt(end) !== 34) {
          // Avoid copying a whole chunk for each short string.
          if (end - i > 16) {
            stringPart.lastIndex = 0
            if (stringPart.test(text.slice(end, end + 1024))) {
              end += stringPart.lastIndex
              continue
            }
          }
          end += text.charCodeAt(end) === 92 ? 2 : 1
        }
      }
      i = end
      continue
    }
    if (c === 91) { if (open.length >= 1024) return false; open.push(1); held++; made++ }
    else if (c === 123) {
      if (open.length >= 1024) return false
      open.push(0)
      made++
      fields.lastIndex = i + 1
      if (fields.test(text)) i = fields.lastIndex - 1
    }
    else if (c === 44) { if (open.length > 0 && open[open.length - 1] > 0) { open[open.length - 1]++; held++ } }
    else if (c === 93 || c === 125) held -= open.length > 0 ? open.pop() : 0
    else continue
    if (held > MAX_JSON_OPEN || made > MAX_JSON_MADE) return false
  }
  return true
}

// JSON.parse, for text from anywhere but this script: one that would hold too
// much at once throws the way unreadable text does.
// Whether the last text was refused before it was read: asking jsonFits again
// for the reason held the shell twice as long.
var jsonRefused = false
function parseJson(text) {
  jsonRefused = !jsonFits(text)
  if (jsonRefused) throw new SyntaxError("JSON holds more at once than can be read")
  return JSON.parse(text)
}

// What a board that jsonFits turns away is said to have.
var TOO_LONG_LIST = "is built in a way that is not safe to read"

// Why a board's rows are more than a board holds, or "". Counted as they are in
// the file, before anything is dropped as unusable: they all cost reading.
function tooManyRows(data) {
  if (!data) return ""
  if (data.items && data.items.length > MAX_ITEMS) return "has more than " + thousands(MAX_ITEMS) + " items"
  if (data.links && data.links.length > MAX_LINKS) return "has more than " + thousands(MAX_LINKS) + " connectors"
  return ""
}

// Most short labels are ASCII. Qt can check that in one native scan, saving
// a JS loop over up to 1.28 million code units on every edit and snapshot.
var NON_ASCII = /[^\x00-\x7f]/

// Count bytes without building an encoded copy. An unpaired surrogate is
// replaced by U+FFFD in UTF-8. Stop as soon as the caller's budget is gone.
function utf8Bytes(text, stopAfter) {
  if (!NON_ASCII.test(text)) return text.length
  var bytes = 0
  for (var at = 0; at < text.length; at++) {
    var c = text.charCodeAt(at)
    if (c < 128) bytes++
    else if (c < 2048) bytes += 2
    else if (c >= 0xd800 && c <= 0xdbff && at + 1 < text.length
             && text.charCodeAt(at + 1) >= 0xdc00 && text.charCodeAt(at + 1) <= 0xdfff) { bytes += 4; at++ }
    else bytes += 3
    if (bytes > stopAfter) break
  }
  return bytes
}

function fitsBoardBytes(text) {
  if (text.length > MAX_BOARD_BYTES) return false
  if (text.length * 3 <= MAX_BOARD_BYTES) return true
  return utf8Bytes(text, MAX_BOARD_BYTES) <= MAX_BOARD_BYTES
}

// Count the raw text, including spaces, repeated pairs and dangling links,
// before fillLinks drops unusable rows or folds a label onto a single line.
function linkLabelLimit(rows) {
  var bytes = 0
  if (!rows) return ""
  for (var i = 0; i < rows.length; i++) {
    var text = rows[i].label
    if (!text) continue
    if (text.length > MAX_LINK_LABEL_LENGTH) return TOO_LONG_LINK_LABEL
    bytes += utf8Bytes(text)
    if (bytes > MAX_LINK_LABEL_BYTES) return TOO_MANY_LABEL_BYTES
  }
  return ""
}

// Most files already have one line per label. Test once before asking Qt
// to build a replacement string for each of up to 20,000 connectors.
var LINK_BREAK = /[\r\n\t\u2028\u2029]/
function linkLabel(text) {
  if (!text) return ""
  if (LINK_BREAK.test(text)) text = text.replace(/\r\n|[\r\n\t\u2028\u2029]/g, " ")
  return wholeText(text.trim())
}

// Why a board cannot be opened as it is, said after its name, or "". Such a
// board is shown the way an unreadable one is: empty, read-only, and its file
// left alone for the command line to read and cut down.
// What opening a board's text gives: the board, or null and why it was turned
// away ("" when it is not a board at all, or there is none). What the shell
// opens (BoardSession.loadBoard) and what tests/hostile.js times.
function admitBoard(raw) {
  var data = readFile(raw)
  if (data !== null) return admitRead(data)
  return { data: null, refused: jsonRefused ? TOO_LONG_LIST : "" }
}

// The same for a board readFile has already made of a text, so that a text
// read once to check it is not parsed again to open it (BoardSession.acceptDisk).
function admitRead(data) {
  var refused = boardLimit(data)
  return { data: refused === "" ? data : null, refused: refused }
}

function boardLimit(data) {
  if (!data) return ""
  if (overlongNote(data.items) >= 0) return "has a note longer than 1 MB"
  return tooManyRows(data) || linkLabelLimit(data.links)
}

// The size at the front of a revision, as BoardFiles.sh writes one
// ("size|inode|modified"), or -1 when it does not say.
function revisionBytes(revision) {
  var at = String(revision).indexOf("|")
  var bytes = at > 0 ? Number(String(revision).slice(0, at)) : NaN
  return isFinite(bytes) && bytes >= 0 ? bytes : -1
}

// A v1 board stored a flat notes[] with no ids or kinds. A board Omarchyform
// 0.4.7 to 0.4.10 wrote can end with its edit history, up to 16 MiB of it.
// It is parsed with the rest, as any JSON reader would parse it, and boardOf
// keeps none of it: a key after it is the file's as much as one before, a
// newer version included, on whatever line it stands. Reading only the board
// in front of it let a version after it on the same line be saved over as an
// older board. Measured on Qt 6.12.0, a full history costs about 0.2 s, once,
// until the board is next saved; one that holds more at once than parseJson
// allows makes the file unreadable rather than half read.
function readFile(raw) {
  var parsed
  try { parsed = parseJson(raw) } catch (e) { return null }
  return boardOf(parsed)
}

// A parsed file as a board, or null when it is not one this reads.
function boardOf(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
  if (parsed.version !== undefined && !knownVersion(parsed.version)) return null
  var fields = ["items", "notes", "links"]
  for (var f = 0; f < fields.length; f++) {
    var rows = parsed[fields[f]]
    if (rows === undefined) continue
    if (!Array.isArray(rows)) return null
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i] || typeof rows[i] !== "object" || Array.isArray(rows[i])) return null
      if (fields[f] === "links" && rows[i].label !== undefined) {
        // A field with that name on an older board was never a label.
        if (parsed.version === undefined || parsed.version < LABEL_VERSION) delete rows[i].label
        else if (typeof rows[i].label !== "string") return null
      }
    }
  }
  return {
    items: parsed.items ? parsed.items : (parsed.notes ? parsed.notes : []),
    links: parsed.links ? parsed.links : [],
    nextId: parsed.nextId ? parsed.nextId : 1
  }
}

// windowMode deliberately absent: which surface the board opens on is a
// property of this machine, not of the board, and lives in state.json. A board
// written before that split still carries the key; it is ignored on the way in.
// The marker goes first so a file manager can tell a board from any other
// JSON without opening it: shared-mime-info matches a string near the front of
// the file, and `{"version": 5` describes half the configuration on the disk.
//
// Deliberately not a format bump. A key an older Omarchyform does not know is
// a key it ignores, so a board written here still opens there; bumping the
// version would make it refuse to save over one, which is the opposite of what
// adding a name to the format should cost. Boards written before this pick the
// marker up the next time they are saved.
var FORMAT_MARKER = "omarchyform.board"

function writeFile(items, links, nextId) {
  var rows = itemRows(items)
  var edges = linkRows(links)
  return JSON.stringify({
    kind: FORMAT_MARKER,
    version: boardVersion(rows, edges),
    nextId: nextId,
    items: rows,
    links: edges
  }, null, 2) + "\n"
}

// --------------------------------------------------------------- layer order
// Which item is drawn over which. The model's order is the paint order, so
// moving an item within it is what "bring forward" means — nothing else about
// the item changes, including whether it is pinned, which is a layer of its
// own and stays one.
//
// Answers in moves rather than a new order, because a ListModel moves rows and
// rebuilding it would tear down every delegate on the board. Applied in the
// order they come back.
//
// Several items keep their order relative to each other: sending three items
// to the back puts them at the back in the order they were already in, which
// is what makes this usable on a group of things that overlap each other.
function layerMoves(count, indices, where) {
  var moves = []
  if (!indices || indices.length === 0 || count <= 1) return moves
  var picked = indices.slice().sort(function (a, b) { return a - b })
  var i
  // Already where it is being asked to go. Worth answering with nothing rather
  // than a set of moves that cancel out: the board would be written again, and
  // the person would be told something happened when it did not.
  var settled = true
  for (i = 0; i < picked.length; i++) {
    var want = where === "front" ? count - picked.length + i : i
    if ((where === "front" || where === "back") && picked[i] !== want) { settled = false; break }
  }
  if ((where === "front" || where === "back") && settled) return moves
  if (where === "front") {
    // Each one to the end, earliest first; every move shifts the ones after it
    // down by one, which is what `moved` counts.
    for (i = 0; i < picked.length; i++) {
      var fromFront = picked[i] - i
      if (fromFront !== count - 1) moves.push({ from: fromFront, to: count - 1 })
    }
  } else if (where === "back") {
    // Each one to the start, latest first, so the earliest ends up first.
    for (i = picked.length - 1; i >= 0; i--) {
      var fromBack = picked[i] + (picked.length - 1 - i)
      if (fromBack !== 0) moves.push({ from: fromBack, to: 0 })
    }
  } else if (where === "forward") {
    // One step each, from the top down, and never past another of the picked
    // ones: a group moving up keeps its shape.
    var ceiling = count
    for (i = picked.length - 1; i >= 0; i--) {
      if (picked[i] + 1 >= ceiling) { ceiling = picked[i]; continue }
      moves.push({ from: picked[i], to: picked[i] + 1 })
      ceiling = picked[i] + 1
    }
  } else if (where === "backward") {
    var floor = -1
    for (i = 0; i < picked.length; i++) {
      if (picked[i] - 1 <= floor) { floor = picked[i]; continue }
      moves.push({ from: picked[i], to: picked[i] - 1 })
      floor = picked[i] - 1
    }
  }
  return moves
}

// ------------------------------------------------------------------- sharing
// A board in the library keeps only the file name of a picture; the bytes live
// once in images/, so the same screenshot on four boards is stored once. That is
// the right shape for one machine with one library and the wrong shape for a
// copy someone is sent, where the name means nothing — a shared board of
// screenshots arrived as a board of holes.
//
// So a copy saved to share carries its pictures inside it, base64 in an `images`
// object beside the items. One file, which is the whole point of being able to
// send someone a board.
//
// Deliberately not a format bump, for the same reason the marker was not: a key
// an older Omarchyform does not know is a key it ignores, so a copy saved here
// still opens there, with its pictures missing exactly as they are missing
// today.
function imageNames(items) {
  var seen = Object.create(null)
  var names = []
  for (var i = 0; i < items.count; i++) {
    var row = items.get(i)
    if (row.kind !== "image" || !imageIsValid(row.isrc) || seen[row.isrc]) continue
    seen[row.isrc] = true
    names.push(row.isrc)
  }
  return names
}

// Takes the board as text rather than as models, because a copy being saved is
// a picture of one moment and the models move on while its pictures are being
// read out of the library.
function withEmbeddedImages(raw, images) {
  var parsed
  try { parsed = parseJson(raw) } catch (e) { return raw }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return raw
  if (images && Object.keys(images).length > 0) parsed.images = images
  return JSON.stringify(parsed, null, 2) + "\n"
}

// What a shared copy brought with it. Every byte here was written by someone
// else, and a name decides a path on disk, so anything that is not a name this
// would write itself is dropped rather than repaired.
var BASE64_BODY = /^[A-Za-z0-9+/\r\n]+={0,2}$/

// What a board is allowed to carry. The same ceiling a dropped picture has for
// one image, and a total that keeps the encoded copy something a process can
// hand over in one piece. Checked from the length of the base64 rather than by
// decoding it: four characters are three bytes, and a file that is too big to
// accept should be refused before it is turned into bytes.
var MAX_IMAGE_BYTES = 33554432
var MAX_BUNDLE_BYTES = 16777216
var MAX_BUNDLE_IMAGES = 128

function decodedSize(base64) {
  var padding = base64.length > 1 && base64.charAt(base64.length - 1) === "="
    ? (base64.charAt(base64.length - 2) === "=" ? 2 : 1) : 0
  return Math.floor(base64.length * 3 / 4) - padding
}

function parsedObject(raw) {
  if (typeof raw !== "string") return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null
  var parsed
  try { parsed = parseJson(raw) } catch (e) { return null }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null
}

// How many pictures the file says it carries, whether or not they survive
// being looked at. The difference between this and what sharedImages returns
// is how much of the board did not arrive.
function declaredImageCount(raw) {
  var parsed = parsedObject(raw)
  if (!parsed) return 0
  var images = parsed.images
  if (!images || typeof images !== "object" || Array.isArray(images)) return 0
  return Object.keys(images).length
}

function sharedImages(raw) {
  var parsed = parsedObject(raw)
  if (!parsed) return Object.create(null)
  var images = parsed.images
  if (!images || typeof images !== "object" || Array.isArray(images)) return Object.create(null)
  var out = Object.create(null)
  var total = 0, count = 0
  var names = Object.keys(images)
  for (var i = 0; i < names.length; i++) {
    var body = images[names[i]]
    if (!imageIsValid(names[i]) || typeof body !== "string" || body === "") continue
    if (!BASE64_BODY.test(body)) continue
    var size = decodedSize(body)
    if (size <= 0 || size > MAX_IMAGE_BYTES) continue
    total += size
    if (total > MAX_BUNDLE_BYTES || count >= MAX_BUNDLE_IMAGES) break
    out[names[i]] = body
    count++
  }
  return out
}

// The pictures landed under names this machine chose, because the ones they
// arrived with may already be taken here. Point the items at where the bytes
// actually are and drop the bytes themselves: they are in images/ now.
//
// A name that did not land is cleared rather than left alone. A shared copy is
// self-contained by construction, so a picture it did not carry is not one this
// machine has — and a name from someone else's board must never end up
// addressing a file in this one's library. Cleared, the item loads as an empty
// note, because "image" is not one of KINDS without a picture to be.
//
// Every import comes through here, including a board that carries no pictures
// at all: leaving the `images` key out must not be a way to keep the names.
function importBoard(raw) {
  var parsed = typeof raw === "string" ? parseJson(raw) : raw
  var data = boardOf(parsed)
  if (!data || boardLimit(data) !== "") throw new Error("Unsupported board")
  // Never reserialize arbitrary foreign trees: pretty-printing deeply nested
  // extra fields can amplify a small input into gigabytes on the shell thread.
  // Only the flat schema the canvas consumes survives, with primitive types.
  function field(row, out, key, numeric) {
    var value = row[key]
    if (value === undefined) return
    if (numeric) {
      if (typeof value !== "number" && typeof value !== "string") throw new Error("Invalid board field")
      out[key] = num(value, 0)
    } else {
      if (typeof value !== "string") throw new Error("Invalid board field")
      out[key] = value
    }
  }
  var clean = { kind: FORMAT_MARKER, version: parsed.version === undefined ? 1 : parsed.version }
  field(parsed, clean, "nextId", true)
  var rows = []
  for (var i = 0; i < data.items.length; i++) {
    var row = data.items[i], out = {}
    var numeric = ["id", "x", "y", "w", "h", "ax", "ay", "bx", "by"]
    var strings = ["kind", "text", "tint", "color", "texture", "src"]
    for (var j = 0; j < numeric.length; j++) field(row, out, numeric[j], true)
    for (var k = 0; k < strings.length; k++) field(row, out, strings[k], false)
    if (row.pinned !== undefined) {
      if (typeof row.pinned !== "boolean") throw new Error("Invalid board field")
      out.pinned = row.pinned
    }
    // A line's glue is one level deep, three numbers, and nothing else.
    var ends = ["from", "to"]
    for (var e = 0; e < ends.length; e++) {
      var glue = row[ends[e]]
      if (glue === undefined) continue
      if (glue === null || typeof glue !== "object" || Array.isArray(glue)) throw new Error("Invalid board field")
      var kept = {}
      field(glue, kept, "id", true)
      field(glue, kept, "x", true)
      field(glue, kept, "y", true)
      out[ends[e]] = kept
    }
    rows.push(out)
  }
  if (Array.isArray(parsed.items)) clean.items = rows
  else clean.notes = rows
  clean.links = []
  for (var l = 0; l < data.links.length; l++) {
    var link = {}
    field(data.links[l], link, "from", true)
    field(data.links[l], link, "to", true)
    var label = linkLabel(data.links[l].label)
    if (label) link.label = label
    clean.links.push(link)
  }
  if (clean.version === LABEL_VERSION) clean.version = boardVersion(rows, clean.links)
  return clean
}

function withSharedImages(raw, landed) {
  // importBoard also removes foreign history, including deleted image names.
  var parsed = importBoard(raw)
  var rows = parsed.items || parsed.notes
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].src === undefined || rows[i].src === "") continue
    var name = rows[i].src
    rows[i].src = Object.prototype.hasOwnProperty.call(landed, name) && imageIsValid(landed[name]) ? landed[name] : ""
  }
  var text = JSON.stringify(parsed) + "\n"
  // The normalized tree has bounded depth, so serialization itself cannot
  // amplify it. Still enforce the on-disk UTF-8 limit before staging.
  if (utf8Bytes(text, MAX_BOARD_BYTES) > MAX_BOARD_BYTES) throw new Error("Imported board is too large")
  return text
}

// ------------------------------------------------------------------- library
// Boards live in a real directory tree under the data dir. Paths here are
// always relative to that root, use "/" and never start or end with one.

function joinPath(a, b) {
  if (!a) return b || ""
  if (!b) return a
  return a + "/" + b
}

function parentOf(path) {
  var i = path.lastIndexOf("/")
  return i < 0 ? "" : path.slice(0, i)
}

function baseName(path) {
  var i = path.lastIndexOf("/")
  return i < 0 ? path : path.slice(i + 1)
}

// What the browser shows: a board without its extension, a folder as it is.
function displayName(entry) {
  var b = baseName(entry.path)
  if (entry.dir) return b
  return b.slice(-5) === ".json" ? b.slice(0, -5) : b
}

// The browser works through all of it at every letter searched for, so it holds
// this many and says so past that. The rest are still on disk.
var MAX_LISTED = 20000

// Output of: find <root> -mindepth 1 -printf "%y\t%P\n"
// Anything that is neither a directory nor a .json board is ignored, so a
// stray file in the tree cannot become a broken entry.
function parseListing(out) {
  var rows = []
  if (!out) return rows
  var lines = out.split("\n")
  for (var i = 0; i < lines.length && rows.length < MAX_LISTED; i++) {
    var tab = lines[i].indexOf("\t")
    if (tab < 0) continue
    var type = lines[i].slice(0, tab)
    var path = lines[i].slice(tab + 1)
    if (!path) continue
    // A move's private staging tree can be incomplete. A recovery folder
    // can look empty even when its extensionless entry is the only board.
    if (/(^|\/)\.omarchyform-(park|move)-[a-z0-9_]{8}(\/|$)/.test(path)) continue
    if (type === "d") rows.push({ path: path, dir: true })
    else if (type === "f" && path.slice(-5) === ".json") rows.push({ path: path, dir: false })
  }
  return rows
}

// Directories first, then boards, each alphabetically — the order `ls` would
// give you with --group-directories-first.
function childrenOf(entries, dir) {
  var out = []
  for (var i = 0; i < entries.length; i++)
    if (parentOf(entries[i].path) === dir) out.push(entries[i])
  out.sort(function (a, b) {
    if (a.dir !== b.dir) return a.dir ? -1 : 1
    // Case only orders names that are otherwise the same: "Notes" and
    // "notes" can both be in one directory, and a comparator that answered
    // 1 for both orders left the sort free to put them either way round.
    var an = baseName(a.path), bn = baseName(b.path)
    var al = an.toLowerCase(), bl = bn.toLowerCase()
    if (al !== bl) return al < bl ? -1 : 1
    return an < bn ? -1 : (an > bn ? 1 : 0)
  })
  return out
}

// Subsequence match over the whole path, so "wpa" finds work/project-a.
// Lower is better; -1 means no match.
function fuzzyScore(text, query) {
  if (!query) return 0
  var t = text.toLowerCase()
  var q = query.toLowerCase()
  var ti = 0
  var score = 0
  for (var qi = 0; qi < q.length; qi++) {
    var found = -1
    while (ti < t.length) {
      if (t.charAt(ti) === q.charAt(qi)) { found = ti; break }
      ti++
    }
    if (found < 0) return -1
    score += found
    ti++
  }
  return score
}

// With no query this is just the current directory. With one it searches the
// whole tree, which is the point of holding it all in memory.
function filterEntries(entries, dir, query) {
  if (!query) return childrenOf(entries, dir)
  var scored = []
  for (var i = 0; i < entries.length; i++) {
    var s = fuzzyScore(entries[i].path, query)
    if (s >= 0) scored.push({ entry: entries[i], score: s })
  }
  scored.sort(function (a, b) {
    if (a.score !== b.score) return a.score - b.score
    return a.entry.path < b.entry.path ? -1 : 1
  })
  var out = []
  for (var j = 0; j < scored.length; j++) out.push(scored[j].entry)
  return out
}

// A name typed by a person, on its way to becoming a path segment.
function nameIsValid(name) {
  if (!name) return false
  // A backslash is part of a name here, if not one a person would type.
  return segmentIsValid(name) && name.indexOf("\\") < 0
}

// A name that is already a path segment on disk: what the helper takes for
// one (BoardFiles.py, confined). The two have to agree. A board the helper put
// in the trash and this could not name left an index neither would touch.
function segmentIsValid(name) {
  return !!name && name !== "." && name !== ".." && !/[\/\x00-\x1f\x7f]/.test(name) && wholeText(name) === name
}

// The name of the lock for a board, from the board's path.
//
// It lives here because both writers have to arrive at the same string: a lock
// only serialises anything if the plugin and `bin/omarchyform` pick the same
// file for the same board, and two implementations of that rule is one more
// than can be kept in step. The plugin passes a path relative to the library,
// the command line passes the same for a board inside it and the full path for
// one outside; each of those is a different key here, which is the point.
//
// Percent-encoding rather than flattening separators: `work/a.json` and a board
// actually called `work__a.json` used to map to one lock, so two unrelated
// boards waited on each other. Encoding is reversible, so no two paths share a
// key, and a lock file can still be read back to the board it belongs to.
//
// Unless it would not fit: a file name holds 255 bytes, and a Cyrillic letter
// costs six of them encoded and a CJK one nine, so a board with an ordinary
// long name could be made, renamed and opened but never saved. A key that long
// keeps its start and ends in a hash of the whole path. "+" is never in an
// encoded path, so it is no other board's own key; two long ones that did
// share a hash would only wait on each other.
var MAX_LOCK_KEY = 240

function lockKey(path) {
  var key = encodeURIComponent(path)
  if (key.length <= MAX_LOCK_KEY) return key
  // Two 32-bit FNV-1a hashes from different starts. Multiplied in halves:
  // Math.imul is not in every engine this runs in.
  function hash(value) {
    for (var i = 0; i < key.length; i++) {
      value ^= key.charCodeAt(i)
      value = ((value & 0xffff) * 0x01000193 + ((((value >>> 16) * 0x01000193) & 0xffff) << 16)) >>> 0
    }
    return ("0000000" + value.toString(16)).slice(-8)
  }
  return key.slice(0, 200).replace(/%[0-9A-F]?$/, "") + "+" + hash(0x811c9dc5) + hash(0x01234567)
}

// Relative paths in state/trash may have been edited outside the application.
function safeRelative(path) {
  if (typeof path !== "string" || !path) return false
  var parts = path.split("/")
  for (var i = 0; i < parts.length; i++) if (!segmentIsValid(parts[i])) return false
  return true
}

// "notes", "notes-2", "notes-3", ...
function uniquePath(entries, dir, base, isDir) {
  // No prototype: a folder may be called "constructor" or "toString", and an
  // ordinary object already holds something under those names.
  var taken = Object.create(null)
  for (var i = 0; i < entries.length; i++) taken[entries[i].path] = true
  var suffix = isDir ? "" : ".json"
  var candidate = joinPath(dir, base + suffix)
  var n = 2
  while (taken[candidate]) {
    candidate = joinPath(dir, base + "-" + n + suffix)
    n++
  }
  return candidate
}

// ------------------------------------------------------------------- trash
// A deleted board is moved aside rather than destroyed. The index remembers
// where each one came from, so putting it back is exact rather than a guess
// from a flattened filename.

// Entries from an already-parsed trash index: the library parses it once to
// check its version and reads its entries from that.
function trashEntriesOf(parsed) {
  if (!parsed || !Array.isArray(parsed.entries)) return []
  var out = []
  for (var i = 0; i < parsed.entries.length; i++) {
    var e = parsed.entries[i]
    if (!e || typeof e !== "object") continue
    if (typeof e.file !== "string" || !segmentIsValid(e.file)) continue
    // A hand-edited index must never offer itself or a retained original
    // for restore or permanent deletion.
    if (e.file === "index.json" || /^\.omarchyform-(?:(?:park|move)-)?[a-z0-9_]{8}$/.test(e.file)) continue
    if (!safeRelative(e.path)) continue
    out.push({ file: e.file, path: e.path, dir: e.dir === true, at: typeof e.at === "string" ? e.at : "" })
  }
  return out
}

function writeTrash(entries) {
  return JSON.stringify({ version: 1, entries: entries }, null, 2) + "\n"
}

// The move and the index write can be separated by a crash. New names
// encode the original path reversibly, including literal "~" and "__".
// The collision count comes before the path so no suffix is ambiguous.
function trashFile(entries, relative, stamp) {
  var encoded = String(relative).replace(/~/g, "~0").replace(/\//g, "~1")
  var taken = Object.create(null)
  for (var i = 0; i < entries.length; i++) taken[entries[i].file] = true
  var candidate = stamp + "~~" + encoded
  var n = 2
  while (taken[candidate]) { candidate = stamp + "~" + n + "~" + encoded; n++ }
  return candidate
}

// Both formats can be checked for presence. An older flattened name
// needs its index entry because "__" could also be part of a board name.
function recoverTrash(entries, listing) {
  var pattern = /^(\d{8}-\d{6})~\d*~(.+)$/
  var present = Object.create(null)
  var legacy = Object.create(null)
  var lines = listing.split("\n")
  for (var i = 0; i < lines.length; i++) {
    var file = lines[i].slice(2)
    if (/^\d{8}-\d{6}-/.test(file)) { legacy[file] = true; continue }
    var match = pattern.exec(file)
    if (!match || !segmentIsValid(file) || /~(?![01])/.test(match[2])) continue
    var path = match[2].replace(/~1/g, "/").replace(/~0/g, "~")
    if (!safeRelative(path) || !/^[df]\t/.test(lines[i])) continue
    present[file] = { file: file, path: path, dir: lines[i][0] === "d", at: match[1] }
  }
  var out = []
  for (var j = 0; j < entries.length; j++) {
    var entry = entries[j]
    if (/^\d{8}-\d{6}-/.test(entry.file) ? legacy[entry.file] : !pattern.test(entry.file) || present[entry.file])
      out.push(entry)
    delete present[entry.file]
  }
  var remaining = Object.keys(present)
  for (var k = 0; k < remaining.length; k++) out.push(present[remaining[k]])
  return out
}

function withoutTrash(entries, file) {
  return entries.filter(function (e) { return e.file !== file })
}

// Newest first: what you just deleted is what you are most likely after.
function sortedTrash(entries) {
  return entries.slice().sort(function (a, b) { return a.at < b.at ? 1 : (a.at > b.at ? -1 : 0) })
}

// ----------------------------------------------------------------------- theme

// Omarchy themes declare their own mode in colors.toml ("mode = \"light\"").
// Every stock theme does; a third-party one might not, hence the fallback.
function parseThemeMode(toml) {
  if (!toml) return ""
  var m = /^[ \t]*mode[ \t]*=[ \t]*["']?(light|dark)["']?[ \t]*$/m.exec(toml)
  return m ? m[1] : ""
}

// Rec. 709 relative luminance, on 0..1 channels. Used only when a theme does
// not say which it is.
function isLightColor(r, g, b) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.5
}

// -------------------------------------------------------------------- geometry

// Nearest item in a direction, scored by distance along the axis plus a
// penalty for drifting off it. This is what makes hjkl feel like moving
// around a board rather than cycling a list.
//
// (dx, dy) is a unit axis vector: one of (1,0) (-1,0) (0,1) (0,-1). Because one
// component is always zero, the sign inside the off-axis term is unobservable
// — mutation testing reports it as an equivalent mutant, which it is.
function nearest(items, fromIndex, dx, dy, pinnedMode) {
  if (fromIndex < 0 || fromIndex >= items.count) return -1
  var from = items.get(fromIndex)
  var fx = from.ix + from.iw / 2
  var fy = from.iy + from.ih / 2
  var best = -1
  var bestScore = Infinity
  for (var i = 0; i < items.count; i++) {
    if (i === fromIndex || (items.get(i).ipinned === true) !== (pinnedMode === true)) continue
    var n = items.get(i)
    var ax = (n.ix + n.iw / 2) - fx
    var ay = (n.iy + n.ih / 2) - fy
    var along = ax * dx + ay * dy
    if (along <= 0) continue
    var score = along + Math.abs(ax * dy + ay * dx) * 2
    if (score < bestScore) { bestScore = score; best = i }
  }
  return best
}

function bounds(items) {
  return boundsOf(items, null)
}

// ------------------------------------------------------------------ arranging
// Edges a selection can be aligned on. centreX puts every centre on one
// vertical line, centreY on one horizontal line.
var ALIGN_EDGES = ["left", "right", "top", "bottom", "centreX", "centreY"]

function boundsOf(items, indices) {
  var count = indices ? indices.length : items.count
  if (!count) return null
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (var i = 0; i < count; i++) {
    var n = items.get(indices ? indices[i] : i)
    var x2 = n.ix + n.iw, y2 = n.iy + n.ih
    if (n.ix < minX) minX = n.ix
    if (n.iy < minY) minY = n.iy
    if (x2 > maxX) maxX = x2
    if (y2 > maxY) maxY = y2
  }
  return { minX: minX, minY: minY, maxX: maxX, maxY: maxY }
}

// Both of these return only the items that actually move, so the caller can
// tell "already arranged" from "nothing to arrange" and does not write a
// property to the value it already holds. The bounds reach MAX_SIZE past the
// last position, so a position worked out from them is held to the board here,
// as the file would hold it when the board opened again.
function alignMoves(items, indices, edge) {
  if (!indices || indices.length < 2 || ALIGN_EDGES.indexOf(edge) < 0) return []
  var b = boundsOf(items, indices)
  var moves = []
  for (var i = 0; i < indices.length; i++) {
    var n = items.get(indices[i])
    var x = n.ix, y = n.iy
    if (edge === "left") x = b.minX
    else if (edge === "right") x = b.maxX - n.iw
    else if (edge === "centreX") x = (b.minX + b.maxX) / 2 - n.iw / 2
    else if (edge === "top") y = b.minY
    else if (edge === "bottom") y = b.maxY - n.ih
    else y = (b.minY + b.maxY) / 2 - n.ih / 2
    x = clampCoord(x)
    y = clampCoord(y)
    if (x !== n.ix || y !== n.iy) moves.push({ index: indices[i], x: x, y: y })
  }
  return moves
}

// Equal gaps rather than equal centre spacing: a wide note beside two narrow
// ones looks evenly placed only when the space between them is what is even.
// The outermost two keep their positions, so the selection does not drift.
function spreadMoves(items, indices, axis) {
  if (!indices || indices.length < 3 || (axis !== "x" && axis !== "y")) return []
  var start = axis === "x" ? "ix" : "iy"
  var size = axis === "x" ? "iw" : "ih"
  var order = indices.slice().sort(function (a, b) {
    return items.get(a)[start] - items.get(b)[start]
  })
  var first = items.get(order[0])
  var last = items.get(order[order.length - 1])
  var span = (last[start] + last[size]) - first[start]
  var total = 0
  for (var i = 0; i < order.length; i++) total += items.get(order[i])[size]
  // Items that together take more room than they sit in cannot have gaps; butt
  // them up rather than dragging the outer two inwards.
  var gap = Math.max(0, (span - total) / (order.length - 1))
  var moves = []
  var at = first[start]
  for (var j = 0; j < order.length; j++) {
    var n = items.get(order[j])
    var to = clampCoord(at)
    if (to !== n[start])
      moves.push({
        index: order[j],
        x: axis === "x" ? to : n.ix,
        y: axis === "y" ? to : n.iy
      })
    at = at + n[size] + gap
  }
  return moves
}

// What lands on the clipboard when items are copied out: their text in board
// order, blank ones left out, separated by a blank line so several notes arrive
// as paragraphs rather than one run-on.
function copyText(items, indices) {
  var ordered = indices.slice().sort(function (a, b) { return a - b })
  var parts = []
  for (var i = 0; i < ordered.length; i++) {
    var n = items.get(ordered[i])
    if (typeof n.itext === "string" && n.itext !== "") parts.push(n.itext)
  }
  return parts.join("\n\n")
}

// A path as the URL Qt opens it by. A home folder may have a # in its name.
function fileUrl(path) {
  return "file://" + encodeURI(wholeText(path)).replace(/#/g, "%23").replace(/\?/g, "%3F")
}

// A dropped URL is untrusted text from another application. Only a plain local
// path comes back; anything with a scheme of its own, a host, or a control
// character in it is not something to go reading off disk.
function localPath(url) {
  if (typeof url !== "string" || url.indexOf("file:///") !== 0) return ""
  var path
  try { path = decodeURIComponent(url.slice(7)) } catch (e) { return "" }
  if (path.charAt(0) !== "/") return ""
  if (/[\x00-\x1f]/.test(path)) return ""
  return path
}

// Items whose text contains the query, in board order. Case-insensitive, and
// backgrounds are skipped the way every other bulk operation skips them.
function findMatches(items, query) {
  var out = []
  if (!query) return out
  var needle = query.toLowerCase()
  for (var i = 0; i < items.count; i++) {
    var n = items.get(i)
    if (n.ipinned === true) continue
    if (typeof n.itext === "string" && n.itext.toLowerCase().indexOf(needle) >= 0) out.push(i)
  }
  return out
}

// Items a marquee touches, in model order. Touching rather than enclosing: at
// low zoom a rectangle that has to swallow an item whole is fiddly, and every
// canvas worth copying picks touching. Backgrounds are skipped, the way every
// other bulk operation skips them.
function idsInRect(items, minX, minY, maxX, maxY) {
  var out = []
  for (var i = 0; i < items.count; i++) {
    var n = items.get(i)
    if (n.ipinned === true) continue
    if (n.ix > maxX || n.ix + n.iw < minX) continue
    if (n.iy > maxY || n.iy + n.ih < minY) continue
    out.push(n.iid)
  }
  return out
}

// Fraction along (dx, dy) from an item's centre to its outline.
function edgeScale(it, dx, dy) {
  var hw = it.hw !== undefined ? it.hw : it.iw * 0.5
  var hh = it.hh !== undefined ? it.hh : it.ih * 0.5
  if (it.kind === "ellipse") return 1 / Math.sqrt((dx * dx) / (hw * hw) + (dy * dy) / (hh * hh))
  if (it.kind === "diamond") return 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh)
  var sx = dx === 0 ? Infinity : hw / Math.abs(dx)
  var sy = dy === 0 ? Infinity : hh / Math.abs(dy)
  return sx < sy ? sx : sy
}

// Where a connector meets an item: walk from its centre toward the other end
// until we cross its outline.
function edgePoint(it, cx, cy, tx, ty) {
  var dx = tx - cx, dy = ty - cy
  if (dx === 0 && dy === 0) return { x: cx, y: cy }
  var scale = edgeScale(it, dx, dy)
  return { x: cx + dx * scale, y: cy + dy * scale }
}

// How far either side of its line a connector's head opens, in radians.
var ARROW_SPREAD = 0.42
var HEAD_ALONG = Math.cos(ARROW_SPREAD)
var HEAD_ACROSS = Math.sin(ARROW_SPREAD)

// How far a connector drawn in the theme's foreground is held back: at full
// strength it outweighs the items it joins. The board and a PNG export in the
// theme's own colours both use it, so a picture looks like the board it is of.
// A chosen export palette names a connector colour of its own instead.
var CONNECTOR_ALPHA = 0.55

// Where a connector from item a to item b runs, in board units: from the edge
// of one (fromX, fromY) to the edge of the other (toX, toY), along the line
// between their centres, with a filled head of length `head` whose back
// corners are (leftX, leftY) and (rightX, rightY). The board and PNG export
// share these points for drawing, hit testing and placing a midpoint label.
//
// `gap` keeps both ends a little off the items' edges, and the head shrinks to
// fit between two items that nearly touch. Two items that overlap have no line
// between them to draw: `visible` is false.
function connectorGeometry(a, b, head, gap, label) {
  var acx = a.cx !== undefined ? a.cx : a.ix + a.iw * 0.5
  var acy = a.cy !== undefined ? a.cy : a.iy + a.ih * 0.5
  var bcx = b.cx !== undefined ? b.cx : b.ix + b.iw * 0.5
  var bcy = b.cy !== undefined ? b.cy : b.iy + b.ih * 0.5
  var cdx = bcx - acx, cdy = bcy - acy
  var text = label || ""
  if (cdx === 0 && cdy === 0) {
    return {
      visible: false, from: a.iid, to: b.iid,
      fromX: acx, fromY: acy, toX: bcx, toY: bcy,
      leftX: bcx, leftY: bcy, rightX: bcx, rightY: bcy, label: text
    }
  }
  var sa = edgeScale(a, cdx, cdy)
  var sb = edgeScale(b, -cdx, -cdy)
  var span = 1 - sa - sb
  var fromX = acx + cdx * sa, fromY = acy + cdy * sa
  var toX = bcx - cdx * sb, toY = bcy - cdy * sb
  if (span <= 0) {
    return {
      visible: false, from: a.iid, to: b.iid,
      fromX: fromX, fromY: fromY, toX: toX, toY: toY,
      leftX: toX, leftY: toY, rightX: toX, rightY: toY, label: text
    }
  }
  var centerDist = Math.sqrt(cdx * cdx + cdy * cdy)
  var distance = centerDist * span
  var ux = cdx / centerDist, uy = cdy / centerDist
  var inset = gap ? (gap < distance * 0.25 ? gap : distance * 0.25) : 0
  fromX += inset * ux; fromY += inset * uy
  toX -= inset * ux; toY -= inset * uy
  var maxHead = (distance - 2 * inset) * 0.45
  if (head > maxHead) head = maxHead > 0 ? maxHead : 0
  var baseX = toX - head * HEAD_ALONG * ux, baseY = toY - head * HEAD_ALONG * uy
  var wing = head * HEAD_ACROSS
  return {
    visible: true, from: a.iid, to: b.iid,
    fromX: fromX, fromY: fromY, toX: toX, toY: toY,
    leftX: baseX - wing * uy, leftY: baseY + wing * ux,
    rightX: baseX + wing * uy, rightY: baseY - wing * ux,
    label: text
  }
}

// Whether a connector can touch the view, in board units. Its line runs
// between points on the segment joining the two centres, so the box round the
// centres holds it; `margin` is room for the head and the stroke. A connector
// crossing the view with both ends outside it is kept.
function connectorInView(a, b, left, top, right, bottom, margin) {
  var ax = a.cx !== undefined ? a.cx : a.ix + a.iw * 0.5
  var bx = b.cx !== undefined ? b.cx : b.ix + b.iw * 0.5
  if ((ax < left - margin && bx < left - margin) || (ax > right + margin && bx > right + margin)) return false
  var ay = a.cy !== undefined ? a.cy : a.iy + a.ih * 0.5
  var by = b.cy !== undefined ? b.cy : b.iy + b.ih * 0.5
  return !((ay < top - margin && by < top - margin) || (ay > bottom + margin && by > bottom + margin))
}

// The geometry of every connector that can touch the view, those at the
// selected item apart. `ends` holds each connector's two item ids in turn,
// `rows` plain copies of the items and `byId` which row holds each id: what
// Board.qml keeps beside its models, because reading a ListModel row costs
// more than the arithmetic. When `pairs` is provided, it carries the already
// resolved row indices so the hot paint loop skips hash lookups altogether.
//
// `inside` says whether every connector lies wholly within the view, its head
// and stroke included: a drawing of them that does can be moved with the
// camera, since nothing it leaves out could come into view.
function connectorsInView(byId, rows, ends, left, top, right, bottom, head, gap, selectedId, labels, size, pairs) {
  var normal = [], highlighted = [], inside = true
  var hasLabels = !!(labels && labels.length), hasPairs = !!pairs
  var baseLeft = left - head, baseRight = right + head, baseTop = top - head, baseBottom = bottom + head
  for (var i = 0; i < ends.length; i += 2) {
    var ai = hasPairs ? pairs[i] : byId[ends[i]]
    var bi = hasPairs ? pairs[i + 1] : byId[ends[i + 1]]
    if (ai === undefined || bi === undefined || ai < 0 || bi < 0) continue
    var a = rows[ai], b = rows[bi]
    var ax = a.cx !== undefined ? a.cx : a.ix + a.iw * 0.5
    var bx = b.cx !== undefined ? b.cx : b.ix + b.iw * 0.5
    var label = hasLabels ? (labels[i >> 1] || "") : ""
    var m = head, l = baseLeft, r = baseRight, t = baseTop, bt = baseBottom
    if (label) {
      var lm = (label.length + 2) * size
      if (lm > head) { m = lm; l = left - m; r = right + m; t = top - m; bt = bottom + m }
    }
    if ((ax < l && bx < l) || (ax > r && bx > r)) { inside = false; continue }
    var ay = a.cy !== undefined ? a.cy : a.iy + a.ih * 0.5
    var by = b.cy !== undefined ? b.cy : b.iy + b.ih * 0.5
    if ((ay < t && by < t) || (ay > bt && by > bt)) { inside = false; continue }
    if (inside && (ax - m < left || bx - m < left || ax + m > right || bx + m > right
        || ay - m < top || by - m < top || ay + m > bottom || by + m > bottom)) inside = false
    var g = connectorGeometry(a, b, head, gap, label)
    if (!g.visible) continue
    if (ends[i] === selectedId || ends[i + 1] === selectedId) highlighted.push(g)
    else normal.push(g)
  }
  return { normal: normal, highlighted: highlighted, inside: inside }
}

// Work in the drawing's pixel space. Export draws in board units, then scales
// the whole scene. Only measure one caption per cell, highest priority first.
// Each caption reserves the cells it covers. Check actual ink boxes there so
// two adjacent captions that share a cell at their edges can both be shown.
// A cell holds the corners of only a handful of nonintersecting boxes.
function connectorLabels(lines, marked, metrics, zoom, camX, camY, scale, width, viewHeight) {
  // On screen there are a few hundred cells. An export has all there are, and
  // where they lie is the board's to choose (numberMap).
  var cellMap = width === undefined ? numberMap : function () { return {} }
  var centers = cellMap(), cells = cellMap(), labels = [], widths = Object.create(null)
  // Keep the text at reading size when zoomed out. Tighten only its padding
  // so adjacent branches can still show both outcomes at the smallest zoom.
  var height = Math.ceil(metrics.height) + (zoom < 1 ? 3 : 6)
  var halfHeight = height * 0.5
  var halfZoom = zoom * 0.5
  var cell = Math.max(12 / scale, halfHeight)
  // Reserve the same midpoint cells as before, but look up occupied
  // rectangles in wider buckets. A long label spans fewer of them.
  var column = cell * 4
  function overlaps(list, left, top, w) {
    if (!list) return false
    for (var n = 0; n < list.length; n++) {
      var other = list[n]
      if (Math.abs(other.top - top) < height && left < other.left + other.w && other.left < left + w) return true
    }
    return false
  }
  function place(list, highlight) {
    for (var i = list.length - 1; i >= 0; i--) {
      var g = list[i]
      if (!g.label) continue
      var x = (g.fromX + g.toX) * halfZoom + camX
      var y = (g.fromY + g.toY) * halfZoom + camY
      // Thousands of strokes can start on one visible item and end far
      // away. Avoid shaping their offscreen text. Export needs the full
      // extent to size its frame, so it leaves the viewport unspecified.
      if (width !== undefined) {
        if (y + height < 0 || y - height > viewHeight) continue
        var margin = (g.label.length + 2) * height
        if (x + margin < 0 || x - margin > width) continue
      }
      var r = Math.floor(y / cell), c = Math.floor(x / cell)
      var used = centers[r] || (centers[r] = cellMap())
      if (used[c]) continue
      used[c] = true
      // If the midpoint is already covered, even the narrowest possible
      // caption would overlap. Avoid asking Qt to shape the text at all.
      var top = Math.round(y - halfHeight)
      if (cells[r] && overlaps(cells[r][Math.floor(x / column)], x, top, 0)) continue
      var w = widths[g.label]
      if (w === undefined) {
        w = Math.ceil(metrics.advanceWidth(g.label)) + 12
        widths[g.label] = w
      }
      var left = Math.round(x - w * 0.5)
      var x0 = Math.floor(left / column), x1 = Math.floor((left + w) / column)
      var y0 = Math.floor(top / cell), y1 = Math.floor((top + height) / cell)
      var taken = false
      for (r = y0; r <= y1 && !taken; r++) {
        if (!cells[r]) continue
        for (c = x0; c <= x1; c++)
          if (overlaps(cells[r][c], left, top, w)) { taken = true; break }
      }
      if (taken) continue
      var box = { link: g, left: left, top: top, w: w, h: height, highlight: highlight }
      for (var row = y0; row <= y1; row++) {
        var occupied = cells[row] || (cells[row] = cellMap())
        for (var col = x0; col <= x1; col++) {
          if (occupied[col]) occupied[col].push(box)
          else occupied[col] = [box]
        }
      }
      labels.push(box)
    }
  }
  place(marked, true)
  place(lines, false)
  return labels
}

// The canvas and PNG share the batch, including the open triangles: Qt's
// closePath walks every preceding head, whereas fill closes them all at once.
function paintConnectors(ctx, lines, zoom, camX, camY) {
  if (!lines.length) return
  var halfZoom = zoom * 0.5
  ctx.beginPath()
  for (var i = 0; i < lines.length; i++) {
    var g = lines[i]
    ctx.moveTo(g.fromX * zoom + camX, g.fromY * zoom + camY)
    ctx.lineTo((g.leftX + g.rightX) * halfZoom + camX, (g.leftY + g.rightY) * halfZoom + camY)
  }
  ctx.stroke()
  ctx.beginPath()
  for (var j = 0; j < lines.length; j++) {
    var arrow = lines[j]
    ctx.moveTo(arrow.toX * zoom + camX, arrow.toY * zoom + camY)
    ctx.lineTo(arrow.leftX * zoom + camX, arrow.leftY * zoom + camY)
    ctx.lineTo(arrow.rightX * zoom + camX, arrow.rightY * zoom + camY)
  }
  ctx.fill()
}

function labelChipPath(ctx, x, y, w, h, r) {
  var k = Math.min(r, w * 0.5, h * 0.5)
  ctx.beginPath()
  ctx.moveTo(x + k, y)
  ctx.lineTo(x + w - k, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + k)
  ctx.lineTo(x + w, y + h - k)
  ctx.quadraticCurveTo(x + w, y + h, x + w - k, y + h)
  ctx.lineTo(x + k, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - k)
  ctx.lineTo(x, y + k)
  ctx.quadraticCurveTo(x, y, x + k, y)
  ctx.closePath()
}

// Canvas fillText consumes literal text. Never send these strings to a rich
// text component. Keep the same font here and in the layout metrics.
function paintConnectorLabels(ctx, labels, palette, fontSize) {
  if (!labels.length) return
  var border = palette.borderWidth
  var radius = Math.max(0, Number(palette.cornerRadius) || 0)
  var hairline = palette.connector || palette.foreground
  function strokeBox(x, y, w, h, lw) {
    var ins = lw * 0.5, sw = Math.max(0, w - lw), sh = Math.max(0, h - lw)
    ctx.lineWidth = lw
    if (radius > 0) { labelChipPath(ctx, x + ins, y + ins, sw, sh, Math.max(0, radius - ins)); ctx.stroke() }
    else ctx.strokeRect(x + ins, y + ins, sw, sh)
  }
  ctx.font = fontSize + 'px "' + String(palette.fontFamily).replace(/["\\]/g, "") + '"'
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  for (var i = 0; i < labels.length; i++) {
    var box = labels[i]
    ctx.globalAlpha = 1
    ctx.fillStyle = palette.canvasBackground
    if (radius > 0) { labelChipPath(ctx, box.left, box.top, box.w, box.h, radius); ctx.fill() }
    else ctx.fillRect(box.left, box.top, box.w, box.h)
    if (box.highlight) {
      ctx.fillStyle = palette.accent
      ctx.globalAlpha = 0.14
      if (radius > 0) ctx.fill()
      else ctx.fillRect(box.left, box.top, box.w, box.h)
      ctx.globalAlpha = 1
      ctx.strokeStyle = palette.accent
      strokeBox(box.left, box.top, box.w, box.h, border)
    } else {
      ctx.globalAlpha = 0.28
      ctx.strokeStyle = hairline
      strokeBox(box.left, box.top, box.w, box.h, 1)
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = palette.foreground
    ctx.fillText(box.link.label, box.left + box.w * 0.5, box.top + box.h * 0.5)
  }
}

function segmentDistanceSquared(x, y, ax, ay, bx, by) {
  var dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy
  var t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2))
  var px = ax + t * dx - x, py = ay + t * dy - y
  return px * px + py * py
}

// A head can be wider than the pointer tolerance at high zoom. Include its
// triangular surface and the distance to each of its edges.
function connectorDistanceSquared(g, x, y) {
  var distance = segmentDistanceSquared(x, y, g.fromX, g.fromY, g.toX, g.toY)
  var lx = g.leftX - g.toX, ly = g.leftY - g.toY
  var rx = g.rightX - g.toX, ry = g.rightY - g.toY
  var dx = x - g.toX, dy = y - g.toY
  var a = dx * ry - dy * rx, b = lx * dy - ly * dx
  if (a >= 0 && b >= 0 && a + b <= lx * ry - ly * rx) return 0
  return Math.min(distance, segmentDistanceSquared(dx, dy, lx, ly, 0, 0),
    segmentDistanceSquared(dx, dy, rx, ry, 0, 0), segmentDistanceSquared(dx, dy, lx, ly, rx, ry))
}

function pickConnector(lines, labels, x, y, zoom, camX, camY, selectedId, selectedLink) {
  for (var j = 0; j < labels.length; j++) {
    var box = labels[j]
    if (x >= box.left && x <= box.left + box.w && y >= box.top && y <= box.top + box.h)
      return { from: box.link.from, to: box.link.to }
  }
  x = (x - camX) / zoom
  y = (y - camY) / zoom
  var reach = 8 / zoom, best = reach * reach, picked = null, onTop = false
  for (var i = 0; i < lines.length; i++) {
    var g = lines[i]
    if (x < Math.min(g.fromX, g.leftX, g.rightX, g.toX) - reach
        || x > Math.max(g.fromX, g.leftX, g.rightX, g.toX) + reach
        || y < Math.min(g.fromY, g.leftY, g.rightY, g.toY) - reach
        || y > Math.max(g.fromY, g.leftY, g.rightY, g.toY) + reach) continue
    var distance = connectorDistanceSquared(g, x, y)
    if (distance > best) continue
    var highlighted = connectorHighlighted(g, selectedId, selectedLink)
    if (distance === best && onTop && !highlighted) continue
    picked = g
    best = distance
    onTop = highlighted
  }
  return picked ? { from: picked.from, to: picked.to } : null
}

function connectorHighlighted(g, selectedId, selectedLink) {
  return selectedLink ? g.from === selectedLink.from && g.to === selectedLink.to
                      : g.from === selectedId || g.to === selectedId
}

// Whether a connector lies wholly within the view: the box round the centres
// holds its line, and `margin` its head and its stroke, as connectorInView
// takes them.
function connectorWithin(a, b, left, top, right, bottom, margin) {
  var ax = a.ix + a.iw / 2, ay = a.iy + a.ih / 2
  var bx = b.ix + b.iw / 2, by = b.iy + b.ih / 2
  return Math.min(ax, bx) - margin >= left && Math.max(ax, bx) + margin <= right
    && Math.min(ay, by) - margin >= top && Math.max(ay, by) + margin <= bottom
}

function cycle(list, current) {
  var i = list.indexOf(current)
  return list[(i + 1) % list.length]
}
