// When an edit reaches the file: a pointer gesture that can still be
// cancelled, a held key, typing that never pauses, a paste; what a board an
// older Omarchyform wrote with its history becomes; and the ids new items get
// on a board that came with the largest one. The workspace, panes and
// documents run from their QML sources, as in tests/controller.js.
const assert = require('assert/strict')
const { controller } = require('./workspace-harness')

// The last file written.
const written = c => JSON.parse(c.writes[c.writes.length - 1].text)

// A board opened from a file, the way the shell opens one, with every write
// completing as soon as it is made.
function opened(text) {
  const c = controller()
  c.session.loadBoard(text, false)
  const land = () => { while (c.persistence.busy) c.complete() }
  return Object.assign(c, { land })
}
const note = (id, x) => ({ id, kind: 'note', x, y: 0, w: 220, h: 160, tint: 'foreground',
  text: 'note ' + id, pinned: false, src: '' })
const plain = (n) => JSON.stringify({ kind: 'omarchyform.board', version: 5, nextId: n + 1, links: [],
  items: Array.from({ length: n }, (_, i) => note(i + 1, i * 300)) }, null, 2) + '\n'

{
  for (const kind of ['Move', 'Resize']) {
    const c = opened(plain(2)), a = c.root
    a.selectOnly(0)
    a.recolorItem(); c.land()
    a.undo(); c.land()
    a.markAll()
    const before = a.snapshot(), undo = c.doc.undoStack, redo = c.doc.redoStack
    const writes = c.writes.length
    a.beginPointerEdit()
    if (kind === 'Move') a.moveTargets(15, 25)
    else a.resizeTargets(15, 25)
    c.doc.save(true)
    assert.equal(c.writes.length, writes, 'a save during a gesture must wait for its outcome')
    a.finishPointerEdit(true); c.land()
    assert.deepEqual(a.snapshot(), before, kind + ': cancellation restores all marked items')
    assert.equal(c.doc.undoStack, undo)
    assert.equal(c.doc.redoStack, redo, 'cancellation preserves the redo branch')
    assert.equal(c.writes.length, writes, 'cancellation writes no intermediate board')

    a.beginPointerEdit()
    if (kind === 'Move') a.moveTargets(30, 40)
    else a.resizeTargets(30, 40)
    a.finishPointerEdit(false); c.land()
    assert.equal(c.writes.length, writes + 1, kind + ': release writes the whole gesture, once')
    assert.deepEqual(written(c).items, a.snapshot().items)
    assert.equal(c.doc.undoStack.length, undo.length + 1, 'and it is one step to undo')
  }

  // A held key moves a note a step at a time and is written when the autosave
  // settles, or when anything else writes: whole either way.
  const c = opened(plain(1)), a = c.root
  a.selectOnly(0)
  for (let i = 0; i < 5; i++) a.nudgeSelected(1, 0)
  assert.equal(c.writes.length, 0, 'a held key writes nothing while it is held')
  c.session.flushSave(); c.land()
  assert.equal(written(c).items[0].x, 5 * 40, 'and the move is written whole')

  // Completing a preceding save while a drag is held cannot publish its
  // intermediate position; a reload discards the gesture without saving over it.
  a.recolorItem()
  const before = a.snapshot(), pendingWrites = c.writes.length
  a.beginPointerEdit(); a.moveTargets(50, 60)
  c.land()
  assert.equal(c.writes.length, pendingWrites)
  a.finishPointerEdit(true)
  assert.deepEqual(a.snapshot(), before)
  a.beginPointerEdit(); a.moveTargets(70, 80)
  c.session.loadBoard(plain(2), false)
  a.finishPointerEdit(false)
  assert.equal(c.items.count, 2, 'a late pointer release cannot restore the previous board')
  assert.equal(c.writes.length, pendingWrites, 'reload cancellation writes nothing')

  // Opening another board in the pane ends a gesture the same way.
  a.selectOnly(0)
  a.beginPointerEdit(); a.moveTargets(10, 10)
  const switching = c.doc.loadSerial
  a.openBoard('b.json')
  assert.equal(c.doc.currentBoard, 'b.json')
  assert.notEqual(c.doc.loadSerial, switching, 'leaving the board is a new reading')
  a.finishPointerEdit(false)
  assert.equal(c.writes.length, pendingWrites, 'so the gesture from the board before writes nothing to it')

  const pending = opened(plain(1)), p = pending.root
  p.selectOnly(0)
  p.recolorItem() // first write starts
  p.recolorItem() // second accepted change waits behind it
  const accepted = p.snapshot()
  p.beginPointerEdit(); p.moveTargets(90, 100)
  pending.land() // completion cannot save while the pointer gesture is active
  assert.equal(pending.writes.length, 1)
  p.finishPointerEdit(true); pending.land()
  assert.deepEqual(p.snapshot(), accepted)
  assert.equal(pending.writes.length, 2, 'cancellation resumes the earlier accepted change')
  assert.equal(written(pending).items[0].tint, accepted.items[0].tint)
  console.log('ok — editing: canceled pointer gestures restore state; released ones and held keys write once')
}

{
  for (const kind of ['text', 'image', 'drop']) {
    const c = opened(plain(0))
    if (kind === 'text') c.root.pasteText('A complete pasted note')
    else {
      if (kind === 'drop') c.root.imageQueue = [{ name: 'test.png', x: 100, y: 200,
        atPoint: true, board: c.root.currentBoard, shown: c.root.docSerial }]
      c.root.pasteImage('test.png', 1200, 600)
    }
    c.land()
    const w = written(c)
    const item = w.items[0]
    assert.equal(item.text, kind === 'text' ? 'A complete pasted note' : '')
    assert.equal(item.src, kind === 'text' ? '' : 'test.png')
    assert.deepEqual([item.w, item.h], kind === 'text' ? [300, 200] : [360, 180])
    if (kind === 'drop') assert.deepEqual([item.x, item.y], [-80, 110])
    else assert.deepEqual([item.x + item.w / 2, item.y + item.h / 2],
      [c.root.toWorldX(c.root.viewW / 2), c.root.toWorldY(c.root.viewH / 2)], 'paste centers the final size')
    for (const write of c.writes)
      assert.deepEqual(JSON.parse(write.text).items, w.items, kind + ': no empty placeholder reaches disk')
    c.root.undo(); c.land()
    assert.equal(c.items.count, 0, kind + ': one undo removes the paste')
    c.root.redo(); c.land()
    assert.deepEqual(written(c).items, w.items, kind + ': redo restores the complete item')
  }
  console.log('ok — editing: text, image and dropped image each save one complete item')
}

{
  // Typing waits for a pause before it is written, but never more than five
  // seconds: the delay restarts with every key.
  const c = opened(plain(2))
  c.root.selectOnly(0)
  c.root.editSelected()
  c.root.items.setProperty(0, 'itext', 'and on')
  c.root.scheduleSave()
  assert.equal(c.writes.length, 0, 'typing waits for a pause')
  c.session.waitingSince -= 6000             // the first of these keys was six seconds ago
  c.root.items.setProperty(0, 'itext', 'and on and on')
  c.root.scheduleSave()
  assert.equal(c.writes.length, 1, 'written without waiting for a pause')
  assert.equal(written(c).items[0].text, 'and on and on')
  c.land()
  c.root.items.setProperty(0, 'itext', 'and on and on and on')
  c.root.scheduleSave()
  assert.equal(c.writes.length, 1, 'and the five seconds start again from that write')
  c.root.stopEditing(); c.land()
  assert.equal(written(c).items[0].text, 'and on and on and on')
  console.log('ok — editing: never more than five seconds of typing unwritten')
}

{
  // A board Omarchyform 0.4.7 to 0.4.10 wrote, its history last: it opens
  // ready to edit, opening and leaving it writes nothing, and its first save
  // leaves the history out. A board with textures stays the format for them.
  const records = Array.from({ length: 50 }, (_, i) => `{"i":${i + 1},"t":0,"a":"Move","p":{}}`).join(',')
  const history = '{"v":1,"lineage":"x","start":0,"base":{"items":[],"links":[],"nextId":1},"records":[' + records + ']}'
  for (const textured of [false, true]) {
    const board = JSON.parse(plain(2))
    board.version = textured ? 7 : 6
    if (textured) board.items[1].texture = 'grid'
    const text = JSON.stringify(board, null, 2).slice(0, -2) + ',\n  "history": ' + history + '\n}\n'
    const c = opened(text)
    assert.equal(c.root.canEdit, true, 'editable at once')
    assert.equal(c.root.boardState, 'Saved locally')
    assert.equal(c.items.count, 2)
    c.session.flushSave(); c.land()
    assert.equal(c.writes.length, 0, 'opening it writes nothing')
    c.root.selectOnly(0)
    c.root.recolorItem(); c.land()
    const w = written(c)
    assert.equal(w.history, undefined, 'the first save leaves the history out')
    assert.equal(w.version, textured ? 7 : 5)
    assert.equal(w.items[0].tint, c.items.get(0).itint)
    assert.equal(w.items[1].texture, textured ? 'grid' : undefined)
    assert.equal(c.writes[0].text.indexOf('"history"'), -1)
  }
  console.log('ok — editing: a board with an old history opens editable and is saved without it')

  // A key after the history is the file's, even on the history's own line. A
  // newer version there keeps the board read-only, with or without a version
  // in front, and nothing asked of it writes over it; the canvas after it is
  // what opens.
  const future = require('../bin/store').loadStore().FORMAT_VERSION + 1
  for (const front of ['versioned', 'unversioned']) {
    const board = JSON.parse(plain(2))
    if (front === 'unversioned') delete board.version
    const c = opened(JSON.stringify(board, null, 2).slice(0, -2) + ',\n  "history": ' + history + ', "version": ' + future + '\n}\n')
    assert.equal(c.root.canEdit, false, front + ': a newer version after the history is read-only')
    assert.equal(c.root.boardState, 'Read only')
    c.root.addItem('note', 0, 0)
    c.root.selectOnly(0)
    c.root.recolorItem()
    c.doc.save(true)
    c.session.flushSave(); c.land()
    assert.equal(c.writes.length, 0, front + ': and nothing writes over it')
  }
  const later = opened(plain(2).slice(0, -3) + ',\n  "history": ' + history
    + ', "items": [{"id": 9, "kind": "note", "text": "after"}], "nextId": 12\n}\n')
  assert.deepEqual([later.items.count, later.items.get(0).itext, later.doc.nextId], [1, 'after', 12],
    'the items after the history are the ones that open')
  console.log('ok — editing: a key after an old history counts, on any line')
}

{
  const labeled = label => JSON.stringify({ version: 9, nextId: 3, items: [note(1, 0), note(2, 400)],
    links: [{ from: 1, to: 2, label }] })
  const c = opened(labeled('yes'))
  c.root.selectOnly(0)
  c.root.toggleLinking()
  assert.equal(c.root.linkingFrom, 1)
  c.session.diskText = labeled('approved')
  c.session.externalWrite()
  c.root.selectOnly(1)
  c.root.toggleLinking()
  assert.equal(c.root.linkingFrom, 2, 'the first x after reload starts a fresh gesture')
  assert.equal(c.writes.length, 0, 'a stale gesture cannot delete the replacement connector')
  c.root.back()
  assert.equal(c.links.get(0).llabel, 'approved', 'the replacement label is read from disk')
  c.root.addLink(2, 1)
  c.land()
  assert.equal(written(c).version, 9)
  assert.deepEqual(written(c).links, [{ from: 2, to: 1, label: 'approved' }])
  c.root.addLink(2, 1)
  c.land()
  assert.equal(written(c).version, 5, 'removing the last label restores the plain format')
  c.root.undo()
  c.land()
  assert.deepEqual(written(c).links, [{ from: 2, to: 1, label: 'approved' }])
  const damaged = opened(labeled(' '.repeat(65)))
  assert.equal(damaged.root.canEdit, false)
  damaged.doc.save(true)
  assert.equal(damaged.writes.length, 0)
}

{
  // A file whose bytes are what this session read but not what it would write
  // (an old history, a layout by hand), touched or written again unchanged, is
  // still this session's: a refused save is taken again, a notification is
  // nothing. Other bytes are someone else's, and so are the old ones once this
  // session has written the board.
  const history = '{"v":1,"lineage":"x","start":0,"base":{"items":[],"links":[],"nextId":1},"records":[]}'
  const other = plain(3)
  for (const [what, raw] of [['an old history', plain(2).slice(0, -3) + ',\n  "history": ' + history + '\n}\n'],
                             ['a layout by hand', JSON.stringify(JSON.parse(plain(2)))]]) {
    const c = opened(raw)
    c.root.selectOnly(0); c.root.recolorItem()
    c.refuse(raw)
    assert.equal(c.session.conflict, false, what + ': the same bytes are not someone else\'s')
    c.land()
    assert.equal(written(c).items[0].tint, c.items.get(0).itint, what + ': and the edit is written')

    const d = opened(raw)
    d.session.diskText = raw; d.session.externalWrite()
    assert.equal(d.session.conflict, false)
    assert.doesNotMatch(d.root.statusText, /reloaded/, what + ': not read again for a touch')

    const e = opened(raw)
    e.root.selectOnly(0); e.root.recolorItem()
    e.refuse(other)
    assert.equal(e.session.conflict, true, what + ': other bytes with an edit on screen are two versions')
    const f = opened(raw)
    f.session.diskText = other; f.session.externalWrite()
    assert.equal(f.items.count, 3, what + ': and with nothing unsaved, the other board is read')

    const g = opened(raw)
    g.root.selectOnly(0); g.root.recolorItem(); g.land()
    g.session.diskText = raw; g.session.externalWrite()
    assert.match(g.root.statusText, /reloaded/, what + ': once written, the old bytes are someone else\'s')
  }
  console.log('ok — editing: the same bytes on disk are still this session\'s until it writes')
}

{
  // A board's numbers are held to the board's size and extent, from its file
  // and from every edit: a move stops at the edge, keeping the selection's
  // shape; a resize stops at the largest size; neither records a step that
  // changes nothing; copies and new items beside one at the edge stay on.
  const S = controller().store
  const huge = JSON.stringify({ kind: 'omarchyform.board', version: 5, nextId: 3, links: [],
    items: [Object.assign(note(1, 0), { x: 1.7e308, y: -1e300, w: 1e300, h: 1e9 }), note(2, 0)] }, null, 2) + '\n'
  const c = opened(huge), a = c.root
  const at = i => { const n = c.items.get(i); return [n.ix, n.iy, n.iw, n.ih] }
  assert.deepEqual(at(0), [S.MAX_COORD, -S.MAX_COORD, S.MAX_SIZE, S.MAX_SIZE], 'opened within the board')
  a.selectOnly(0); a.recolorItem(); c.land()
  const w = written(c).items[0]
  assert.deepEqual([w.x, w.y, w.w, w.h], [S.MAX_COORD, -S.MAX_COORD, S.MAX_SIZE, S.MAX_SIZE], 'and written so')

  const steps = c.doc.undoStack.length
  a.selectOnly(0)
  a.nudgeSelected(1, -1)
  a.resizeSelected(1, 1)
  assert.deepEqual(at(0), [S.MAX_COORD, -S.MAX_COORD, S.MAX_SIZE, S.MAX_SIZE])
  assert.equal(c.doc.undoStack.length, steps, 'no step for a move or a resize that cannot happen')
  a.duplicateTargets(); c.land()
  assert.deepEqual(at(2).slice(0, 2), [S.MAX_COORD, 24 - S.MAX_COORD], 'a copy of one at the edge stays on the board')

  a.markAll()
  a.beginPointerEdit(); a.moveTargets(500, 0); a.finishPointerEdit(false); c.land()
  assert.deepEqual([at(0)[0], at(1)[0]], [S.MAX_COORD, 0], 'a selection at the edge does not come apart')
  a.beginPointerEdit(); a.moveTargets(-500, 40); a.finishPointerEdit(false); c.land()
  assert.deepEqual([at(0)[0], at(0)[1], at(1)[0], at(1)[1]], [S.MAX_COORD - 500, 40 - S.MAX_COORD, -500, 40])

  a.selectOnly(1)
  for (let i = 0; i < 3; i++) a.resizeTargets(S.MAX_SIZE, S.MAX_SIZE)
  assert.deepEqual(at(1).slice(2), [S.MAX_SIZE, S.MAX_SIZE], 'a resize stops at the largest size')

  a.selectOnly(0); a.addRelative('note'); c.land()
  for (let i = 0; i < c.items.count; i++)
    for (const v of at(i).slice(0, 2)) assert.ok(Math.abs(v) <= S.MAX_COORD, 'item ' + i + ' stays on the board')
  console.log('ok — editing: positions and sizes stay within the board, from the file and every edit')
}

{
  // Arranging works from the selection's bounds, which reach MAX_SIZE past
  // the last position. Aligning to that edge, or butting up items that take
  // more room than they sit in, stops at the board, and what is saved is what
  // opening the board again shows.
  const S = controller().store
  const wide = (id, x) => Object.assign(note(id, x), { w: S.MAX_SIZE })
  const board = items => JSON.stringify({ kind: 'omarchyform.board', version: 5,
    nextId: items.length + 1, links: [], items }, null, 2) + '\n'
  const cases = [
    ['right', [wide(1, S.MAX_COORD), note(2, 0)], a => a.alignTargets('right')],
    ['centreX', [wide(1, S.MAX_COORD), note(2, S.MAX_COORD - 500)], a => a.alignTargets('centreX')],
    ['spread', [wide(1, S.MAX_COORD - 1000), wide(2, S.MAX_COORD - 500), note(3, S.MAX_COORD)],
      a => a.spreadTargets('x')]
  ]
  for (const [what, items, arrange] of cases) {
    const c = opened(board(items))
    c.root.markAll(); arrange(c.root); c.land()
    const saved = written(c).items
    for (const n of saved) assert.ok(Math.abs(n.x) <= S.MAX_COORD, what + ': item ' + n.id + ' stays on the board')
    const again = opened(c.writes[c.writes.length - 1].text)
    assert.deepEqual(saved.map(n => n.x), Array.from({ length: again.items.count }, (_, i) => again.items.get(i).ix),
      what + ': opens again where it was saved')
  }
  console.log('ok — editing: arranging stays within the board and reopens as saved')
}

{
  // A board that came with an item at the largest id there is. New notes and
  // copies get ids it keeps, so they, and the connectors drawn to them,
  // survive the board being opened again.
  const S = controller().store
  const text = JSON.stringify({ kind: 'omarchyform.board', version: 5, nextId: 7,
    items: [note(2, 0), note(S.MAX_ID, 300)], links: [{ from: 2, to: S.MAX_ID }] }, null, 2) + '\n'
  const c = opened(text), a = c.root
  assert.equal(c.doc.nextId, S.MAX_ID + 1, 'it has run out of new ids')
  a.selectOnly(1)
  a.addRelative('note'); c.land()
  a.addRelative('note'); c.land()
  const added = [c.items.get(2).iid, c.items.get(3).iid]
  assert.deepEqual(added, [1, 3], 'so new notes get the smallest ids no item has')
  a.addLink(2, added[0]); c.land()
  a.addLink(added[1], S.MAX_ID); c.land()
  a.markAll(); a.duplicateTargets(); c.land()
  const w = written(c)
  const ids = w.items.map(r => r.id)
  assert.equal(ids.length, 8)
  assert.equal(new Set(ids).size, 8, 'every id once')
  for (const id of ids) assert.ok(S.isItemId(id), id + ' is an id a board keeps')
  assert.ok(c.doc.nextId <= 2147483647, 'and the next one fits the int it is kept in')

  const again = opened(c.writes[c.writes.length - 1].text)
  assert.deepEqual(S.itemRows(again.items).map(r => r.id), ids, 'opened again, every item keeps its id')
  assert.deepEqual(S.linkRows(again.links), w.links, 'and every connector is still there')
  assert.equal(w.links.length, 6, 'the three drawn and their copies')
  console.log('ok — editing: a board at the largest id still gets ids it keeps')
}

{
  // A board filled in a slice at a time (BoardSession.fillMore): part of it in
  // is not a board to save, a newer load drops the older one's rows, and a
  // board that is not one finishes at once.
  const c = controller()
  c.doc.fillSliceMs = 0
  const big = JSON.stringify({ kind: 'omarchyform.board', version: 5, nextId: 6,
    items: [1, 2, 3, 4, 5].map(id => note(id, id * 300)), links: [{ from: 1, to: 2 }] }) + '\n'
  c.session.loadBoard(big, false)
  assert.ok(c.doc.opening && !c.doc.boardLoaded && !c.doc.canEdit, 'a board still filling is read-only')
  assert.equal(c.items.count, 1, 'one row a slice')
  c.doc.save(true)
  assert.equal(c.writes.length, 0, 'and is never written')

  c.session.loadBoard(plain(2), false)
  while (c.doc.opening) c.session.fillMore()
  assert.equal(c.items.count, 2, 'a newer load leaves none of the older one: ' + c.items.count)
  assert.ok(c.doc.boardLoaded && c.doc.openedShare === 1)

  c.session.loadBoard(big, false)
  c.session.loadBoard('{broken', false)
  assert.ok(!c.doc.opening && c.doc.damaged && c.items.count === 0, 'one that is not a board finishes at once')
  c.session.fillMore()
  assert.equal(c.items.count, 0, 'and a slice left over from before does nothing')

  c.session.loadBoard(big, false)
  while (c.doc.opening) c.session.fillMore()
  assert.equal(c.items.count, 5)
  assert.equal(c.links.count, 1, 'connectors once every item is in')
  assert.equal(c.doc.nextId, 6)
  console.log('ok — editing: a board opened a slice at a time')
}

{
  // A large file yields before the first row, even when the board is
  // small enough to fit in a single model slice.
  const c = controller()
  const large = plain(1) + ' '.repeat(1024 * 1024)
  c.session.loadBoard(large, false)
  assert.ok(c.doc.opening && !c.doc.canEdit && c.items.count === 0)
  c.doc.save(true)
  assert.equal(c.writes.length, 0)
  c.session.loadBoard(plain(2), false)
  c.session.fillMore()
  assert.equal(c.items.count, 2, 'delayed work never lands on the replacement')
  c.session.loadBoard(large, false)
  assert.equal(c.doc.openedShare, 0, 'a deferred load starts at zero even after another board finished')
  c.session.fillMore()
  assert.equal(c.items.count, 1)
  assert.ok(c.doc.canEdit && !c.doc.opening)
  assert.equal(c.session.loadedText, large)
}

{
  // A write to the file while the board is still opening is asked about once
  // it is in: what went in was read before it. Without that the board showed
  // the old version, said nothing, and only a save found out.
  const c = controller()
  c.doc.fillSliceMs = 0
  const five = plain(5), three = plain(3)
  c.session.loadBoard(five, false)
  c.session.diskText = three
  c.session.externalWrite()
  assert.ok(c.doc.opening, 'still opening when the file changed')
  while (c.doc.opening) c.session.fillMore()
  assert.equal(c.items.count, 3, 'the version on disk once it is in: ' + c.items.count)
  assert.match(c.root.statusText, /reloaded/)

  // The same bytes again, a touch or a sync tool, are not someone else's.
  const d = controller()
  d.doc.fillSliceMs = 0
  d.session.loadBoard(five, false)
  d.session.diskText = five
  d.session.externalWrite()
  while (d.doc.opening) d.session.fillMore()
  assert.equal(d.items.count, 5)
  assert.doesNotMatch(d.root.statusText, /reloaded/, 'a touch while it opens is not read again')
  console.log('ok — editing: a write while a board opens reaches it once it is in')
}

{
  // A board changed on disk is parsed once on its way in: what acceptDisk
  // read to check it is what loadBoard opens. Parsed twice, a 32 MB board that
  // needs the full jsonFits walk held the shell for 2.4 to 3.3 seconds, where
  // opening it took 1.2 to 1.8 (tests/hostile.js, through a session).
  const c = opened(plain(2))
  const other = plain(3)
  const snapshots = [], fileText = c.doc.fileText
  c.doc.fileText = () => { snapshots.push(c.items.count); return fileText() }
  const parse = JSON.parse
  let parsed = 0
  JSON.parse = function (text, reviver) { if (text === other) parsed++; return parse.call(JSON, text, reviver) }
  try {
    c.session.diskText = other
    c.session.externalWrite()
  } finally { JSON.parse = parse }
  assert.equal(c.items.count, 3, 'the version on disk is in')
  assert.match(c.root.statusText, /reloaded/)
  assert.equal(parsed, 1, 'its text parsed once, not ' + parsed + ' times')
  assert.deepEqual(snapshots, [3], 'only the replacement board needs a new baseline')

  const changed = opened(plain(2))
  const accept = changed.session.acceptDisk
  changed.session.acceptDisk = (...args) => {
    changed.items.setProperty(0, 'itext', 'edited during the read')
    accept(...args)
  }
  changed.session.diskText = other
  changed.session.externalWrite()
  assert.ok(changed.session.conflict, 'a late reply still checks for unsaved edits')
  assert.equal(changed.items.get(0).itext, 'edited during the read')

  // Read once, and still held to all that opening holds a board to.
  const d = opened(plain(2))
  d.session.diskText = plain(d.store.MAX_ITEMS + 1)
  d.session.externalWrite()
  assert.ok(d.session.damaged && !d.doc.canEdit, 'more items than a board holds opens read-only')
  assert.match(d.session.damageReason, /more than 5,000 items/)
  assert.equal(d.items.count, 0)
  assert.equal(d.writes.length, 0, 'and nothing is written over it')

  const e = opened(plain(2))
  e.session.diskText = JSON.stringify({ kind: 'omarchyform.board', version: 5, nextId: 1, items: [], links: [],
    extra: Array(e.store.MAX_JSON_OPEN + 1).fill(0) })
  e.session.externalWrite()
  assert.equal(e.items.count, 2, 'a list too long to read is not read: the board stays')
  assert.match(e.session.saveError, /Could not read the disk version/)
  console.log('ok — editing: a board changed on disk is parsed once, and held to the same limits')
}

// Standalone line geometry belongs to the document, including undo and copies.
{
  const c = opened(plain(0)).root
  c.addItem('line', 200, 200)
  c.selectedIndex = 0
  c.cycleKind()
  assert.equal(c.items.get(0).kind, 'arrow')
  c.items.setProperty(0, 'lay', 0.1)
  c.items.setProperty(0, 'lby', 0.9)
  c.cycleKind()
  assert.equal(c.items.get(0).kind, 'double-arrow')
  c.undo()
  assert.equal(c.items.get(0).kind, 'arrow')
  assert.equal(c.items.get(0).lay, 0.1)
  c.duplicateTargets()
  assert.equal(c.items.count, 2)
  assert.equal(c.items.get(1).lby, 0.9)
  assert.equal(c.items.get(1).kind, 'arrow')
}
console.log('ok — standalone line styles and endpoints survive undo and duplication')

// A line is aimed from the keyboard: ctrl+hjkl moves its head, ctrl+shift its
// tail, each holding the other end where it was, as a drag does.
{
  const b = opened(plain(0)), c = b.root
  const world = i => {
    const n = c.items.get(i), e = b.store.lineEnds(n)
    return [n.ix + e.ax * n.iw, n.iy + e.ay * n.ih, n.ix + e.bx * n.iw, n.iy + e.by * n.ih].map(v => Math.round(v * 1000) / 1000)
  }
  c.addItem('arrow', 200, 200)
  c.selectOnly(0)
  assert.equal(c.lineInHand(), 0)
  const [ax, ay, bx, by] = world(0), step = c.worldStep
  c.moveLineEnd(1, 0, 3)
  assert.deepEqual(world(0), [ax, ay, bx, by + 3 * step].map(v => Math.round(v * 1000) / 1000), 'the head moves down, the tail stays')
  c.moveLineEnd(0, -2, 0)
  assert.deepEqual(world(0), [ax - 2 * step, ay, bx, by + 3 * step].map(v => Math.round(v * 1000) / 1000), 'then the tail moves, the head stays')
  const steps = b.doc.undoStack.length
  c.undo()
  assert.deepEqual(world(0), [ax, ay, bx, by + 3 * step].map(v => Math.round(v * 1000) / 1000), 'each step is one undo')
  assert.equal(b.doc.undoStack.length, steps - 1)
  c.addItem('note', 600, 200)
  c.selectOnly(1)
  assert.equal(c.lineInHand(), -1, 'a note is resized, not aimed')
  c.markAll()
  assert.equal(c.lineInHand(), -1, 'and with more than one in hand, ctrl+hjkl resizes them all')
}
console.log('ok — a line is aimed from the keyboard, one end at a time')

// A drag is magnetic: near another item's edge or centre it lines up exactly,
// shows a guide, and lets go once the pointer is pulled past the pull. Shift
// (no magnet) and the keyboard move by exactly what they were asked.
{
  const b = opened(plain(2)), c = b.root
  // note 1 at x 0, note 2 at x 300, both 220 wide at y 0.
  c.selectOnly(1)
  c.beginPointerEdit()
  c.moveTargets(-77, 40, true)
  assert.equal(c.items.get(1).ix, 220, 'its left edge meets the other one\'s right')
  c.moveTargets(0, -37, true)
  assert.equal(c.items.get(1).iy, 0, 'tops meet when nearly level')
  assert.equal(c.guides.length, 2, 'guides for both axes')
  c.moveTargets(0, 30, true)
  assert.ok(c.items.get(1).iy > 20, 'and it lets go when pulled further')
  c.finishPointerEdit(false); b.land()
  assert.equal(c.guides.length, 0, 'guides go when the drag ends')
  const y = c.items.get(1).iy
  c.beginPointerEdit()
  c.moveTargets(0, -y + 3)
  assert.equal(c.items.get(1).iy, 3, 'without the magnet it goes where it is put')
  c.finishPointerEdit(false); b.land()
}
console.log('ok — a dragged item lines up with its neighbours and lets go again')

// An arrow's end stepped onto a box is glued to the box's edge: it follows the
// box as it moves or grows, is saved, copied and undone with it, and lets go
// when the arrow is moved on its own or the box is deleted.
{
  const b = opened(plain(0)), c = b.root, S = b.store
  const head = i => { const n = c.items.get(i), e = S.lineEnds(n); return [n.ix + e.bx * n.iw, n.iy + e.by * n.ih].map(v => Math.round(v * 100) / 100) }
  c.addItem('arrow', 200, 200)
  c.addItem('rect', 600, 200)
  const box = () => c.items.get(1)
  c.selectOnly(0)
  for (let i = 0; i < 40 && !c.items.get(0).bon; i++) c.moveLineEnd(1, 1, 0)
  assert.equal(c.items.get(0).bon, box().iid, 'the head is glued to the box')
  assert.deepEqual(head(0), [box().ix, box().iy + box().ih / 2], 'on the middle of its left side')

  c.selectOnly(1)
  c.nudgeSelected(2, 1)
  assert.deepEqual(head(0), [box().ix, box().iy + box().ih / 2], 'the box moved; the head went with it')
  c.resizeSelected(0, 2)
  assert.deepEqual(head(0), [box().ix, box().iy + box().ih / 2], 'and stays on the side as it grows')

  b.land()
  const file = written(b)
  assert.deepEqual(file.items[0].to, { id: box().iid, x: 0, y: 0.5 }, 'the glue is written with the line')
  const again = opened(JSON.stringify(file))
  assert.equal(again.items.get(0).bon, box().iid, 'and read back')

  c.markAll()
  c.duplicateTargets()
  const copyLine = c.items.get(2), copyBox = c.items.get(3)
  assert.equal(copyLine.bon, copyBox.iid, 'a copy of both is glued copy to copy')
  c.undo()
  assert.equal(c.items.count, 2)

  c.selectOnly(1)
  c.removeTargets()
  assert.equal(c.items.get(0).bon, 0, 'deleting the box lets go')
  c.undo()
  assert.equal(c.items.get(0).bon, box().iid, 'undo glues it back')

  c.selectOnly(0)
  c.nudgeSelected(0, 1)
  assert.equal(c.items.get(0).bon, 0, 'the arrow moved on its own comes away')
  c.selectOnly(1)
  c.nudgeSelected(1, 0)
  assert.equal(c.items.get(0).bon, 0, 'and no longer follows')

  // A glue to something that is not there, to a line or to itself is dropped.
  const odd = JSON.stringify({ kind: 'omarchyform.board', version: 8, nextId: 4, links: [], items: [
    { id: 1, kind: 'arrow', x: 0, y: 0, w: 100, h: 24, ax: 0, ay: 0.5, bx: 1, by: 0.5, from: { id: 1, x: 0, y: 0 }, to: { id: 9, x: 0, y: 0 } },
    { id: 2, kind: 'line', x: 0, y: 100, w: 100, h: 24, ax: 0, ay: 0.5, bx: 1, by: 0.5, to: { id: 1, x: 0, y: 0 } }] })
  const o = opened(odd)
  assert.deepEqual([o.items.get(0).aon, o.items.get(0).bon, o.items.get(1).bon], [0, 0, 0])
}
console.log('ok — an arrow glued to a box follows it, and lets go when it should')
