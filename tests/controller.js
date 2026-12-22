// Exercise the real controller functions with delayed I/O completions. The
// harness that builds the workspace, its panes and documents is shared with
// tests/split.js.
const assert = require('assert/strict')
const { loadStore } = require('./harness')
const { controller } = require('./workspace-harness')
{
  const c = controller()
  c.session.loadBoard('{broken', false)
  c.root.addItem('note', 0, 0)
  c.root.addLink(1, 2)
  c.root.save(true)
  assert.equal(c.items.count, 0)
  assert.equal(c.links.count, 0)
  assert.equal(c.writes.length, 0)
  assert.equal(c.root.canEdit, false)
}
{
  // A note longer than a note can be is opened the way an unreadable board is:
  // empty, so nothing waits on laying it out, and read-only, so nothing is
  // written over it. The banner says which of the two it was.
  const c = controller()
  const note = (id, text) => ({ id, kind: 'note', x: 0, y: 0, w: 100, h: 100, text })
  c.session.loadBoard(JSON.stringify({ version: 5, nextId: 3, links: [],
    items: [note(1, 'fine'), note(2, 'x'.repeat(c.store.MAX_NOTE_LENGTH + 1))] }), false)
  assert.equal(c.items.count, 0, 'none of it is laid out')
  assert.equal(c.session.damaged, true)
  assert.equal(c.session.damageReason, 'has a note longer than 1 MB')
  assert.equal(c.root.canEdit, false)
  c.root.addItem('note', 0, 0)
  c.root.save(true)
  assert.equal(c.writes.length, 0, 'and nothing is written over it')
  c.session.loadBoard(JSON.stringify({ version: 5, nextId: 2, links: [],
    items: [note(1, 'x'.repeat(c.store.MAX_NOTE_LENGTH))] }), false)
  assert.ok(c.doc.opening && !c.root.canEdit, 'yield between reading a large file and building the model')
  c.session.fillMore()
  assert.equal(c.session.damaged, false, 'a note exactly at the limit opens')
  assert.equal(c.session.damageReason, '')
  assert.equal(c.items.count, 1)
  assert.equal(c.items.get(0).itext.length, c.store.MAX_NOTE_LENGTH)
}
{
  // More items or connectors than a board holds is opened the same way, and
  // says which. Every item is a delegate built on the shell's thread.
  const c = controller()
  const S = c.store
  const rows = n => Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'rect', x: i, y: 0, w: 60, h: 60 }))
  const board = (items, links) => JSON.stringify({ version: 5, nextId: items.length + 1, items, links })
  c.session.loadBoard(board(rows(S.MAX_ITEMS + 1), []), false)
  assert.equal(c.items.count, 0, 'none of it is built')
  assert.equal(c.session.damaged, true)
  assert.equal(c.session.damageReason, 'has more than 5,000 items')
  assert.equal(c.root.canEdit, false)
  c.root.save(true)
  assert.equal(c.writes.length, 0, 'and nothing is written over it')
  c.session.loadBoard(board(rows(2), Array.from({ length: S.MAX_LINKS + 1 }, () => ({ from: 1, to: 2 }))), false)
  assert.equal(c.session.damageReason, 'has more than 20,000 connectors')
  assert.equal(c.links.count, 0)

  // At the limit it opens, and it is full: nothing more is added.
  c.session.loadBoard(board(rows(S.MAX_ITEMS), []), false)
  assert.equal(c.session.damaged, false, 'exactly the limit opens')
  assert.equal(c.items.count, S.MAX_ITEMS)
  c.root.statusText = ''
  c.root.addItem('note', 0, 0)
  assert.equal(c.items.count, S.MAX_ITEMS, 'a board at the limit takes no more')
  assert.match(c.root.statusText, /at most 5,000 items/, 'and says why')
}
{
  // A duplicate that would go past the limit is refused whole; one that fits
  // is not.
  const c = controller()
  const S = c.store
  const rows = Array.from({ length: S.MAX_ITEMS - 1 }, (_, i) => ({ id: i + 1, kind: 'rect', x: i, y: 0, w: 60, h: 60 }))
  c.session.loadBoard(JSON.stringify({ version: 5, nextId: rows.length + 1, items: rows, links: [] }), false)
  c.root.selectedIndex = 0
  c.root.markedIds = [1, 2]
  c.root.statusText = ''
  c.root.duplicateTargets()
  assert.equal(c.items.count, S.MAX_ITEMS - 1, 'two would not fit, so neither is copied')
  assert.match(c.root.statusText, /at most 5,000 items/)
  assert.equal(c.root.doc.undoStack.length, 0, 'and nothing was done to undo')
  c.root.markedIds = [1]
  c.root.duplicateTargets()
  assert.equal(c.items.count, S.MAX_ITEMS, 'one fits')
}
{
  // Connectors the same way: none added past the limit, though one can still
  // be turned round or taken away. Duplicating copies connectors too, so it
  // counts them first.
  const c = controller()
  const S = c.store
  const n = 202
  const items = Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'rect', x: i * 80, y: 0, w: 60, h: 60 }))
  const links = []
  for (let a = 1; a <= n && links.length < S.MAX_LINKS; a++)
    for (let b = a + 1; b <= n && links.length < S.MAX_LINKS; b++) links.push({ from: a, to: b })
  c.session.loadBoard(JSON.stringify({ version: 5, nextId: n + 1, items, links }), false)
  assert.equal(c.links.count, S.MAX_LINKS)
  const joined = (a, b) => { for (let i = 0; i < c.links.count; i++) { const l = c.links.get(i); if ((l.lfrom === a && l.lto === b) || (l.lfrom === b && l.lto === a)) return l } return null }
  const missing = [n - 1, n]
  assert.equal(joined(...missing), null, 'one pair is not joined yet')
  c.root.statusText = ''
  c.root.addLink(...missing)
  assert.equal(c.links.count, S.MAX_LINKS, 'a board at the limit takes no more connectors')
  assert.match(c.root.statusText, /at most 20,000 connectors/)
  c.root.addLink(2, 1)
  assert.equal(joined(1, 2).lfrom, 2, 'one can still be turned round')
  c.root.addLink(2, 1)
  assert.equal(c.links.count, S.MAX_LINKS - 1, 'or taken away')
  c.root.addLink(...missing)
  assert.ok(joined(...missing), 'which makes room for another')
  assert.equal(c.links.count, S.MAX_LINKS)
  c.root.selectedIndex = 0
  c.root.markedIds = [3, 4]
  c.root.statusText = ''
  c.root.duplicateTargets()
  assert.equal(c.items.count, n, 'a duplicate that would copy one connector too many copies nothing')
  assert.match(c.root.statusText, /at most 20,000 connectors/)
  // Only the connector between the two is copied, so with room for one
  // more, it fits.
  c.root.addLink(...missing)
  assert.equal(c.links.count, S.MAX_LINKS - 1)
  c.root.selectedIndex = 0
  c.root.markedIds = [3, 4]
  c.root.duplicateTargets()
  assert.equal(c.items.count, n + 2, 'a duplicate that fits exactly is made')
  assert.equal(c.links.count, S.MAX_LINKS)
}
{
  // A board on disk larger than a board may be is not read to find out whose
  // it is, whether the watcher noticed it or a save was refused for it.
  const disk = text => JSON.stringify({ version: 5, nextId: 2, items: [{ id: 1, kind: 'note', x: 0, y: 0, w: 180, h: 140, text }], links: [] })
  const watched = (unsaved) => {
    const c = controller()
    c.session.loadBoard(disk('mine'), false)
    if (unsaved) c.items.setProperty(0, 'itext', 'mine, unsaved')
    let reads = 0
    const readDisk = c.session.readDisk
    c.session.readDisk = () => { reads++; return readDisk() }
    c.session.diskText = disk('theirs')
    c.session.diskBytes = c.store.MAX_BOARD_BYTES + 1
    c.root.statusText = ''
    c.session.externalWrite()
    return { c, reads }
  }
  for (const unsaved of [false, true]) {
    const { c, reads } = watched(unsaved)
    assert.equal(reads, 0, 'not read')
    assert.equal(c.session.conflict, true, 'kept as a choice to make')
    assert.match(c.root.statusText, /larger than 32 MB/)
    assert.equal(c.items.get(0).itext, unsaved ? 'mine, unsaved' : 'mine', 'with what is on screen left alone')
  }
  {
    // At the limit, it is read as before.
    const c = controller()
    c.session.loadBoard(disk('mine'), false)
    c.session.diskText = disk('theirs')
    c.session.diskBytes = c.store.MAX_BOARD_BYTES
    c.session.externalWrite()
    assert.equal(c.items.get(0).itext, 'theirs')
  }
  {
    const c = controller()
    c.session.loadBoard(disk('mine'), false)
    c.items.setProperty(0, 'itext', 'mine, changed')
    c.root.save()
    let reads = 0
    c.session.readDisk = () => { reads++; return disk('theirs') }
    const write = c.writes[c.writes.length - 1]
    c.persistence.busy = false
    c.session.staleSave(write.path, (c.store.MAX_BOARD_BYTES + 1) + '|42|2026-10-11 12:00:00')
    assert.equal(reads, 0, 'a refused save does not read it either')
    assert.equal(c.session.conflict, true)
  }
  {
    // A list longer than Qt's JSON.parse can hold at once would take the
    // shell down while it was read. It is not read, and says so.
    const c = controller()
    const long = '{"version":5,"nextId":1,"items":[],"links":[' + '0,'.repeat(c.store.MAX_JSON_OPEN) + '0]}'
    c.session.loadBoard(long, false)
    assert.equal(c.session.damaged, true)
    assert.equal(c.session.damageReason, 'is built in a way that is not safe to read')
    c.session.loadBoard('not a board', false)
    assert.equal(c.session.damageReason, '', 'text that is simply not a board says nothing more')
  }
  {
    // Opened, it is refused before a byte of it is read.
    const c = controller()
    c.session.refuseLarge()
    assert.equal(c.session.damaged, true)
    assert.equal(c.session.damageReason, 'is larger than 32 MB')
    assert.equal(c.items.count, 0)
  }
}
{
  const c = controller()
  c.root.addItem('note', 0, 0)
  c.root.addItem('note', 100, 100)
  c.root.openBoard('b.json')
  assert.equal(c.root.currentBoard, 'a.json')
  assert.equal(c.root.canEdit, false)
  assert.equal(c.writes.length, 1)
  c.complete()
  assert.equal(c.writes.length, 2)
  assert.equal(JSON.parse(c.writes[1].text).items.length, 2)
  assert.equal(c.writes[1].path, '/boards/a.json')
  assert.equal(c.root.currentBoard, 'a.json')
  c.complete()
  assert.equal(c.root.currentBoard, 'b.json')
  assert.equal(c.root.boardLoaded, false)
}
{
  const c = controller()
  c.root.addItem('note', 0, 0)
  c.root.openBoard('b.json')
  c.persistence.busy = false
  c.session.failedSave('disk full')
  assert.equal(c.root.currentBoard, 'a.json')
  assert.equal(c.root.pendingBoard, null)
  assert.equal(c.session.lastSavedCount, 0)
  assert.match(c.root.saveError, /disk full/)
  c.root.save()
  c.complete()
  assert.equal(c.session.lastSavedCount, 1)
  assert.equal(c.root.saveError, '')
}
{
  // Closing on a write that failed keeps the edits in the session, as it
  // always has, but with the window gone nothing would say so. The first ask
  // says it on the line instead; the second closes. The shell's hide calls
  // close() again, so the first ask must not reach it.
  const c = controller()
  const hidden = []
  c.workspace.shell = { hide(id) { hidden.push(id); c.workspace.close() } }
  c.workspace.opened = true
  c.root.addItem('note', 0, 0)
  c.persistence.busy = false
  c.session.failedSave('disk full')
  // Asked from the bar with the browser over the header and help up, where
  // nothing would show the line saying so.
  c.library.showing = true
  c.root.helpVisible = true
  c.root.finding = true
  c.workspace.dismiss()
  assert.equal(c.workspace.opened, true, 'the first ask to close leaves it open')
  assert.equal(c.workspace.leaveWarned, true, 'and the line says the next one closes')
  assert.equal(c.library.showing, false, 'where it can be seen: the browser is put away')
  assert.equal(c.root.helpVisible, false, 'and so is help')
  assert.equal(c.root.finding, false, 'and the find query standing in for the line')
  assert.deepEqual(hidden, [], 'without asking the shell, whose hide would close it')
  c.workspace.dismiss()
  assert.equal(c.workspace.opened, false, 'the second closes')
  assert.equal(hidden.length, 1)
  assert.equal(c.workspace.leaveWarned, false, 'and the next failure warns again')
  // Closing retried the write; it failed again.
  c.persistence.busy = false
  c.session.failedSave('disk full')
  c.workspace.opened = true
  assert.equal(c.workspace.close(true), true, 'a window the compositor already closed is not asked')
  assert.equal(c.workspace.opened, false)
}
{
  // A board already closed is not asked again: there is no line to say it on.
  const c = controller()
  c.root.addItem('note', 0, 0)
  c.persistence.busy = false
  c.session.failedSave('disk full')
  c.workspace.opened = false
  assert.equal(c.workspace.close(), true)
  assert.equal(c.workspace.leaveWarned, false)
}
{
  // Nothing unsaved, nothing asked.
  const c = controller()
  c.workspace.opened = true
  c.root.addItem('note', 0, 0)
  c.complete()
  assert.equal(c.workspace.close(), true)
  assert.equal(c.workspace.opened, false)
}
{
  // A slow write is only a delay: the switch waits for it instead of vanishing.
  const c = controller()
  c.root.addItem('note', 0, 0)
  assert.equal(c.persistence.busy, true)
  c.session.saveError = 'Saving is taking longer than expected; waiting for disk'
  c.root.openBoard('b.json')
  assert.equal(c.root.pendingBoard.path, 'b.json')
  c.complete()
  assert.equal(c.root.currentBoard, 'b.json')
  assert.equal(c.root.saveError, '')
}
{
  // A broken trash index must not stop the browser opening folders or boards.
  const c = controller()
  Object.assign(c.library, { trashIndexLoading: false, inTrash: false, index: 0, message: '',
    trashIndexError: 'trash index is invalid', entries: [{ path: 'b.json', dir: false }] })
  const opened = []
  c.root.openBoard = path => opened.push(path)
  c.library.enter()
  assert.deepEqual(opened, ['b.json'])
  c.library.entries = [{ path: 'work', dir: true }]
  c.library.enter()
  assert.equal(c.library.dir, 'work')
}
{
  // What the library asks the controller for, now that it holds no controller:
  // a rename has the open board saved first and only then asks whether it is
  // settled; it is refused while two versions of the board are outstanding;
  // and the folder the open board lives in cannot go to the trash.
  const rename = () => {
    const c = controller()
    c.library.trashIndexLoading = false
    c.doc.currentBoard = 'work/a.json'
    c.library.entries = [{ path: 'work', dir: true }, { path: 'work/a.json', dir: false }]
    c.library.ask('rename', 'rename to:', 'work')
    c.library.input = 'play'
    return c
  }
  let c = rename()
  let flushed = 0
  c.root.flushSave = () => { flushed++ }
  c.library.commitPrompt()
  assert.equal(flushed, 1, 'the open board is saved before the rename goes ahead')
  assert.equal(c.library.busy, true, 'and the move is under way')
  assert.equal(c.library.message, '')
  c.library.trashIndexPath = '/trash/index.json'
  for (const op of ['moveProc', 'trashProc', 'restoreProc', 'purgeProc']) {
    c.libraryProcs[op].running = true
    c.library.show()
    c.library.toggleTrash()
    assert.equal(c.library.inTrash, false)
    assert.equal(c.libraryProcs.indexRead.running, false, 'no scan over an in-flight ' + op)
    c.libraryProcs[op].running = false
  }
  c.library.toggleTrash()
  assert.equal(c.libraryProcs.indexRead.running, true, 'refresh normally once the move is done')

  // What is renamed is what was asked about, whatever the list shows by the
  // time the name is typed.
  c = rename()
  c.library.entries = [{ path: 'arrived', dir: true }, { path: 'work', dir: true }, { path: 'work/a.json', dir: false }]
  c.root.flushSave = () => {}
  c.library.commitPrompt()
  assert.equal(c.libraryProcs.moveProc.renamedFrom, 'work')
  // A trash index that cannot be read stops nothing outside the trash.
  c = rename()
  c.library.trashIndexError = 'broken'
  c.root.flushSave = () => {}
  c.library.commitPrompt()
  assert.equal(c.libraryProcs.moveProc.running, true)

  c = rename()
  c.session.conflict = true
  c.library.commitPrompt()
  assert.match(c.library.message, /two versions/)
  assert.equal(c.library.busy, false, 'nothing was moved')

  c = rename()
  c.library.cancelPrompt()
  c.library.deleteCurrent()
  assert.match(c.library.message, /board you have open/)
  assert.equal(c.library.pendingDelete, '', 'and no delete was armed')
}
{
  const c = controller()
  c.session.loadBoard('{"items":[null]}', false)
  assert.equal(c.root.damaged, true)
  c.session.loadBoard('', true)
  assert.equal(c.root.canEdit, true)
  assert.equal(c.root.nextId, 1)
  // While the disk version is being read, the board on screen takes nothing:
  // that read is about to replace it.
  c.session.diskReading = true
  assert.equal(c.root.canEdit, false, 'reading the disk version holds edits')
  c.root.addItem('note', 0, 0)
  assert.equal(c.items.count, 0, 'so a new note waits')
  c.session.diskReading = false
  c.root.addItem('note', 0, 0)
  assert.equal(c.items.count, 1, 'and arrives once the read is done')
}

{
  // A completion carries the board it belongs to. Adopting it as the baseline
  // for a different board suppresses that board's first write whenever the two
  // serialise the same — and two empty boards always do.
  const c = controller()
  c.session.loadBoard('{"version":3,"items":[],"links":[]}', false)
  c.root.addItem('note', 0, 0)
  assert.equal(c.writes.length, 1, 'the first board is written')
  const stale = c.writes[c.writes.length - 1]

  // Switch away before that write reports back, the way openBoard does.
  c.session.boardLoaded = false
  c.doc.currentBoard = 'b.json'
  c.session.loadBoard('', true)          // a board that does not exist yet
  const beforeBaseline = c.session.lastSavedText

  // The late completion names the board it was for, not the one now open.
  c.persistence.busy = false
  c.session.savedBoard(stale.path, stale.text)
  assert.equal(c.session.lastSavedText, beforeBaseline,
    'a completion for another board must not become this board\'s baseline')

  // With the baseline intact, the new board can still write itself.
  c.root.addItem('note', 0, 0)
  const last = c.writes[c.writes.length - 1]
  assert.equal(last.path, '/boards/b.json', 'the new board is written')
}
{
  // Saves, board switches and completions interleave, and the bug that
  // reached main was an ordering one: a completion landing after a switch.
  // Rather than hope a hand-written sequence finds the next one, drive random
  // orders and assert what must hold however they land.
  let seed = 20260924
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const boards = ['a.json', 'b.json', 'c.json']

  let totalWrites = 0, totalSwitches = 0
  for (let run = 0; run < 200; run++) {
    const c = controller()
    const disk = {}
    // Remember the board each write was serialised for, to catch a write
    // landing on a path it was not meant for.
    c.persistence.save = function (path, text) {
      this.busy = true
      c.writes.push({ path, text, forBoard: c.root.currentBoard })
    }
    c.session.loadBoard('{"version":3,"items":[],"links":[]}', false)

    for (let step = 0; step < 24; step++) {
      const pick = rnd()
      if (pick < 0.45) {
        c.root.addItem('note', rnd() * 100, rnd() * 100)
      } else if (pick < 0.7) {
        const next = boards[Math.floor(rnd() * boards.length)]
        totalSwitches++
        c.session.openBoard(next, disk[next] === undefined)
        if (!c.session.pendingBoard && !c.session.boardLoaded)
          c.session.loadBoard(disk[c.root.currentBoard] === undefined
            ? '' : disk[c.root.currentBoard],
            disk[c.root.currentBoard] === undefined)
      } else if (c.persistence.busy) {
        const w = c.writes[c.writes.length - 1]
        assert.equal(w.path, '/boards/' + w.forBoard,
          'a write must land on the board it was serialised for')
        disk[w.forBoard] = w.text
        c.persistence.busy = false
        c.session.savedBoard(w.path, w.text)
        if (!c.session.boardLoaded)
          c.session.loadBoard(disk[c.root.currentBoard] === undefined
            ? '' : disk[c.root.currentBoard],
            disk[c.root.currentBoard] === undefined)
      }
    }

    // Drain: deliver every outstanding completion.
    for (let guard = 0; guard < 50 && c.persistence.busy; guard++) {
      const w = c.writes[c.writes.length - 1]
      disk[w.forBoard] = w.text
      c.persistence.busy = false
      c.session.savedBoard(w.path, w.text)
      if (!c.session.boardLoaded)
        c.session.loadBoard(disk[c.root.currentBoard] === undefined
          ? '' : disk[c.root.currentBoard],
          disk[c.root.currentBoard] === undefined)
    }
    totalWrites += c.writes.length
    assert.equal(c.persistence.busy, false, `run ${run}: the writer must not stay busy`)

    // Whatever the model holds now must be what a final save puts on disk.
    c.session.save(true)
    if (c.persistence.busy) {
      const w = c.writes[c.writes.length - 1]
      disk[w.forBoard] = w.text
      c.persistence.busy = false
      c.session.savedBoard(w.path, w.text)
    }
    assert.equal(disk[c.root.currentBoard] !== undefined || c.items.count === 0, true,
      `run ${run}: the open board must have reached disk`)
  }
  console.log('   stress: ' + totalWrites + ' writes, ' + totalSwitches + ' board switches across 200 runs')
}
console.log('ok — controller: damaged boards, delayed saves, switching, failure and retry')

{
  const c = controller()
  c.root.markedIds = [1]
  c.root.showPinned = true
  c.session.loadBoard('{"version":3,"items":[{"id":1,"text":"other board"}]}', false)
  assert.deepEqual(Array.from(c.root.markedIds), [])
  assert.equal(c.root.showPinned, false)
  assert.deepEqual(Array.from(c.root.targets()), [])
  assert.notEqual(c.workspace.backupPathFor('work/a.json'), c.workspace.backupPathFor('work__a.json'))
  c.workspace.applyState('{"lastBoard":"../outside.json"}')
  assert.equal(c.root.currentBoard, 'a.json')
}
{
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[{"id":1,"kind":"image","src":"photo.png"}]}', false)
  c.root.selectedIndex = 0
  c.root.editSelected()
  assert.equal(c.root.editIndex, -1, 'a picture has no text editor')
  assert.equal(c.doc.undoStack.length, 0)
}
{
  const c = controller()
  c.session.loadBoard('{"version":3,"items":[{"id":1},{"id":2}]}', false)
  c.root.selectedIndex = 0
  c.root.togglePin()
  assert.equal(c.items.get(0).ipinned, true)
  assert.equal(c.root.selectedIndex, -1)
  c.root.markAll()
  assert.deepEqual(Array.from(c.root.markedIds), [2])
  c.root.selectedIndex = 0
  c.root.markedIds = []
  c.root.nudgeSelected(1,0)
  c.root.resizeSelected(1,0)
  c.root.removeItem(0)
  c.root.editSelected()
  assert.equal(c.items.count, 2)
  assert.equal(c.items.get(0).ix, 0)
  assert.equal(c.items.get(0).iw, 180)
  assert.equal(c.root.editIndex, -1)
  c.root.selectNext(1)
  assert.equal(c.root.selectedIndex, 1)
  c.root.togglePinnedSelection()
  assert.equal(c.root.selectedIndex, 0)
  c.root.togglePin()
  assert.equal(c.items.get(0).ipinned, false)
  c.root.undo()
  assert.equal(c.items.get(0).ipinned, true)
  c.root.redo()
  assert.equal(c.items.get(0).ipinned, false)
  for (let i=0;i<130;i++) c.root.pushUndo()
  assert.equal(c.doc.undoStack.length, 100)
}
console.log('ok — controller: board-local marks, pinning, backup names and history cap')

{
  const c = controller()
  c.session.loadBoard('{"items":[{"id":1},{"id":2},{"id":3,"pinned":true}]}', false)
  c.root.pointerSelect(0, false)
  c.root.pointerSelect(1, true)
  assert.deepEqual(Array.from(c.root.markedIds), [1,2])
  c.root.pointerSelect(0, false)
  c.root.moveTargets(20,30)
  c.root.resizeTargets(10,20)
  assert.equal(c.items.get(0).ix,20)
  assert.equal(c.items.get(1).ix,20)
  assert.equal(c.items.get(2).ix,0)
  assert.equal(c.items.get(0).iw,190)
  assert.equal(c.items.get(1).iw,190)
  assert.equal(c.items.get(2).iw,180)
}

{
  const c = controller()
  c.library.trashIndexSaving = false
  c.library.trashIndexError = ''
  c.library.trashIndexNeedsRead = true
  c.library.acceptTrashIndex('{"version":1,"entries":[{"file":"saved","path":"work/a.json"}]}')
  assert.equal(c.library.trashEntries.length,1)
  c.library.acceptTrashIndex('{broken')
  assert.equal(c.library.trashEntries.length,1,'invalid metadata must not replace remembered entries')
  assert.match(c.library.trashIndexError,/invalid/)
  c.library.acceptTrashIndex('{"entries":[{"file":"../boards","path":"a.json"}]}')
  assert.match(c.library.trashIndexError,/invalid/)
  c.library.acceptTrashIndex('{"version":1,"entries":[]}')
  assert.equal(c.library.trashIndexError,'')
  c.workspace.opened = true
  c.library.trashIndexNeedsRead = false
  c.library.pendingTrash = { entry: { file: 'later', path: 'a.json', dir: false, at: '' }, add: true }
  c.library.trashIndexError = 'trash index could not be saved'
  assert.equal(c.workspace.close(), false, 'first close warns about unsaved trash entries')
  assert.equal(c.workspace.opened, true)
  assert.equal(c.workspace.close(), true)
  assert.equal(c.library.trashIndexSaving, true, 'closing retries the index once')
}
{
  const c = controller()
  const entry = { file: 'later', path: 'a.json', dir: false, at: '' }
  c.library.pendingTrash = { entry, add: true }
  c.library.indexSyncNeeded = true
  const writes = []
  c.libraryProcs.indexWrite.save = (...args) => writes.push(args)
  c.library.acceptTrashIndex(JSON.stringify({version: 1, entries: [entry]}), 'visible')
  assert.equal(writes.length, 1, 'visible bytes after a failed sync still need a confirmed write')
  assert.equal(writes[0][6], 'visible')
  assert.ok(c.library.pendingTrash)
  c.library.indexSaved()
  assert.equal(c.library.pendingTrash, null)
  assert.equal(c.library.indexSyncNeeded, false)
}
{
  // The marquee: what it catches, what it leaves, and the cursor it hands to
  // the keyboard afterwards.
  const c = controller()
  c.session.loadBoard('{"items":[{"id":1,"x":0,"y":0},{"id":2,"x":400,"y":0},{"id":3,"x":0,"y":400,"pinned":true}]}', false)
  c.root.markInRect(-10, -10, 10, 10, false)
  assert.deepEqual(Array.from(c.root.markedIds), [1])
  assert.equal(c.root.selectedIndex, 0, 'a sweep leaves a cursor inside what it marked')
  c.root.markInRect(410, 10, 390, -10, true)
  assert.deepEqual(Array.from(c.root.markedIds), [1, 2], 'dragging up and left marks the same items')
  assert.equal(c.root.selectedIndex, 0, 'an additive sweep keeps a cursor that is still marked')
  c.root.markInRect(390, -10, 410, 10, false)
  assert.deepEqual(Array.from(c.root.markedIds), [2], 'without shift the previous marks go')
  assert.equal(c.root.selectedIndex, 1, 'the cursor follows into the new set')
  c.root.markInRect(2000, 2000, 2100, 2100, false)
  assert.deepEqual(Array.from(c.root.markedIds), [])
  assert.equal(c.root.selectedIndex, -1, 'an empty sweep is a deselect')
  c.root.markInRect(-2000, -2000, 2000, 2000, false)
  assert.deepEqual(Array.from(c.root.markedIds), [1, 2], 'the background is never swept up')
  assert.deepEqual(Array.from(c.root.targets()), [1, 0], 'and the marks drive the next operation')
}
console.log('ok — controller: marquee selection, order and cursor handover')
{
  // Pasted pictures: what lands, how big, and what the shape cycle does to it.
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  c.root.pasteImage('../escape.png', 100, 100)
  assert.equal(c.items.count, 0, 'a name that is not a plain file name never becomes an item')
  c.root.pasteImage('paste-1.png', 1600, 900)
  assert.equal(c.items.count, 1)
  assert.equal(c.items.get(0).kind, 'image')
  assert.equal(c.items.get(0).isrc, 'paste-1.png')
  assert.equal(c.items.get(0).iw, 360, 'the long side sets the size')
  assert.equal(c.items.get(0).ih, 203, 'and the short side keeps the proportions')
  c.root.pasteImage('paste-2.png', 0, 0)
  assert.equal(c.items.get(1).iw, 320, 'an image that could not be measured still lands')
  assert.equal(c.items.get(1).ih, 240)
  c.root.selectedIndex = 0
  c.root.markedIds = []
  c.root.cycleKind()
  assert.equal(c.items.get(0).kind, 'image', 'there is nowhere for an image to cycle to')
  c.root.addItem('note', 0, 0)
  const note = c.items.count - 1
  c.root.selectedIndex = note
  c.root.markedIds = [c.items.get(0).iid, c.items.get(note).iid]
  c.root.cycleKind()
  assert.equal(c.items.get(note).kind, 'rect', 'a shape marked beside an image still cycles')
  assert.equal(c.items.get(0).kind, 'image', 'and the image is left out of it')
}
console.log('ok — controller: pasted images, sizing and the shape cycle')
{
  // Duplicating: what comes along, what does not, and what is selected after.
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  c.root.addItem('note', 0, 0)
  c.root.addItem('rect', 300, 0)
  c.root.addItem('note', 600, 0)
  const [a, b, outside] = [c.items.get(0).iid, c.items.get(1).iid, c.items.get(2).iid]
  c.root.addLink(a, b)
  c.root.addLink(b, outside)

  c.root.selectedIndex = 0
  c.root.markedIds = [a, b]
  c.root.duplicateTargets()
  assert.equal(c.items.count, 5, 'two copies landed')
  const copies = [c.items.get(3), c.items.get(4)]
  assert.deepEqual(copies.map(n => n.kind), ['note', 'rect'], 'copied in board order, not mark order')
  assert.equal(copies[0].ix, c.items.get(0).ix + 24, 'offset from the original rather than on top of it')
  assert.equal(copies[0].iy, c.items.get(0).iy + 24)
  assert.equal(copies[1].iw, c.items.get(1).iw, 'size comes along')
  assert.equal(copies[1].itint, c.items.get(1).itint, 'so does the colour')
  assert.equal(new Set([a, b, outside, ...copies.map(n => n.iid)]).size, 5, 'every id is distinct')

  assert.equal(c.links.count, 3, 'the connector between the two copies came along')
  const added = c.links.get(2)
  assert.deepEqual([added.lfrom, added.lto], copies.map(n => n.iid),
    'and it joins the copies, not the originals')

  assert.deepEqual(Array.from(c.root.markedIds), copies.map(n => n.iid),
    'the copies are what the next command acts on')
  assert.equal(c.root.selectedIndex, 4, 'with the cursor on the last of them')

  // One item: no marks to inherit, just the cursor on the copy.
  c.root.markedIds = []
  c.root.selectedIndex = 0
  c.root.duplicateTargets()
  assert.equal(c.items.count, 6)
  assert.deepEqual(Array.from(c.root.markedIds), [], 'a single copy does not leave a mark behind')
  assert.equal(c.root.selectedIndex, 5)

  // An image copy shares the file rather than duplicating it.
  c.root.pasteImage('paste-1.png', 100, 100)
  c.root.markedIds = []
  c.root.duplicateTargets()
  assert.equal(c.items.get(c.items.count - 1).isrc, 'paste-1.png')

  // Undo puts the board back, including the connector.
  const before = c.items.count
  c.root.undo()
  assert.equal(c.items.count, before - 1)

  // A pinned item is not a target, so it is not duplicated.
  c.root.selectedIndex = 0
  c.root.markedIds = []
  c.root.togglePin()
  const pinnedCount = c.items.count
  c.root.selectedIndex = 0
  c.root.duplicateTargets()
  assert.equal(c.items.count, pinnedCount, 'a background is left out of it')
}
console.log('ok — controller: duplicating items, their connectors and their pictures')
{
  // The arrange mode: what it refuses, what it does, and what it says.
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  // Staggered, so there is something to line up and something to even out.
  c.root.addItem('note', 0, 0)
  c.root.addItem('note', 300, 120)
  c.root.addItem('note', 700, 260)
  const ids = [0, 1, 2].map(i => c.items.get(i).iid)

  // One item is not an arrangement.
  c.root.markedIds = []
  c.root.selectedIndex = 0
  c.root.beginArrange()
  assert.equal(c.root.arranging, false, 'one item has nothing to line up with')

  c.root.markedIds = ids.slice(0, 2)
  c.root.beginArrange()
  assert.equal(c.root.arranging, true)

  // Aligning leaves the mode, moves only what needs moving, and is undoable.
  const before = [0, 1].map(i => c.items.get(i).iy)
  c.root.alignTargets('top')
  assert.equal(c.root.arranging, false, 'the mode ends with the command')
  assert.equal(c.items.get(0).iy, c.items.get(1).iy, 'the two share a top edge')
  c.root.undo()
  assert.deepEqual([0, 1].map(i => c.items.get(i).iy), before, 'and undo puts them back')

  // Aligning twice: the second time there is nothing to do and no undo entry.
  c.root.markedIds = ids.slice(0, 2)
  c.root.alignTargets('top')
  const depth = c.doc.undoStack.length
  c.root.alignTargets('top')
  assert.equal(c.doc.undoStack.length, depth, 'an alignment that changes nothing is not history')

  // Spreading needs three.
  c.root.markedIds = ids.slice(0, 2)
  c.root.spreadTargets('x')
  assert.equal(c.root.arranging, false)
  c.root.markedIds = ids
  c.root.spreadTargets('x')
  const gaps = [
    c.items.get(1).ix - (c.items.get(0).ix + c.items.get(0).iw),
    c.items.get(2).ix - (c.items.get(1).ix + c.items.get(1).iw)
  ]
  assert.ok(Math.abs(gaps[0] - gaps[1]) < 1e-9, 'evenly spaced: ' + gaps)

  // A read-only board arranges nothing.
  const ro = controller()
  ro.session.loadBoard('{broken', false)
  ro.root.beginArrange()
  assert.equal(ro.root.arranging, false, 'a board that cannot be edited cannot be arranged')
}
console.log('ok — controller: the arrange mode, aligning and spreading')
{
  // Each alignment lands every marked item exactly on the edge or middle it
  // names, and an arrow glued between them goes with them, still glued.
  const box = (id, x, y, w, h) => ({ id, kind: 'rect', x, y, w, h, tint: 'foreground', text: '', pinned: false, src: '' })
  const board = JSON.stringify({ kind: 'omarchyform.board', version: 8, nextId: 5, links: [], items: [
    box(1, 0, 0, 200, 100), box(2, 330, 170, 120, 60), box(3, 610, 40, 160, 140),
    { id: 4, kind: 'arrow', x: 200, y: 50, w: 130, h: 150, ax: 0, ay: 0, bx: 1, by: 1, tint: 'foreground', text: '',
      pinned: false, src: '', from: { id: 1, x: 1, y: 0.5 }, to: { id: 2, x: 0, y: 0.5 } }] })
  const want = {
    left: b => b.ix, right: b => b.ix + b.iw, top: b => b.iy, bottom: b => b.iy + b.ih,
    centreX: b => b.ix + b.iw / 2, centreY: b => b.iy + b.ih / 2 }
  for (const edge of Object.keys(want)) {
    const c = controller()
    c.session.loadBoard(board, false)
    c.root.markedIds = [1, 2, 3]
    c.root.alignTargets(edge)
    const at = [0, 1, 2].map(i => want[edge](c.items.get(i)))
    assert.ok(at.every(v => Math.abs(v - at[0]) < 1e-9), edge + ': all on one line, not ' + at)
    const arrow = c.items.get(3), S = loadStore()
    assert.deepEqual([arrow.aon, arrow.bon], [1, 2], edge + ': the arrow is still glued to both')
    const tail = S.lineEndPoint(arrow, 0), head = S.lineEndPoint(arrow, 1)
    const one = c.items.get(0), two = c.items.get(1)
    assert.ok(Math.abs(tail.x - (one.ix + one.iw)) < 1e-6 && Math.abs(tail.y - (one.iy + one.ih / 2)) < 1e-6, edge + ': its tail went with box one')
    assert.ok(Math.abs(head.x - two.ix) < 1e-6 && Math.abs(head.y - (two.iy + two.ih / 2)) < 1e-6, edge + ': its head went with box two')
  }
  // The arrow marked along with what it joins moves with them and keeps both.
  const c = controller()
  c.session.loadBoard(board, false)
  c.root.markedIds = [1, 2, 4]
  c.root.alignTargets('top')
  assert.deepEqual([c.items.get(3).aon, c.items.get(3).bon], [1, 2], 'aligned with its boxes, the arrow keeps both ends')
  // Nudged from the keyboard, a box moves by exactly the step, and its arrow
  // follows; nothing pulls it onto a neighbour.
  c.root.markedIds = []
  c.root.selectOnly(1)
  const x0 = c.items.get(1).ix
  c.root.nudgeSelected(1, 0)
  assert.equal(c.items.get(1).ix, x0 + c.root.worldStep, 'one step, exactly')
  assert.equal(c.items.get(3).bon, 2, 'and the arrow is still glued')
}
console.log('ok — controller: every alignment lands on its line, and glued arrows go with it')
{
  // Finding: navigation that works on a board you cannot write to.
  const c = controller()
  c.session.loadBoard(JSON.stringify({ version: 5, items: [
    { id: 1, kind: 'note', x: 0, y: 0, w: 100, h: 100, text: 'ship the notes' },
    { id: 2, kind: 'note', x: 900, y: 0, w: 100, h: 100, text: 'unrelated' },
    { id: 3, kind: 'note', x: 0, y: 900, w: 100, h: 100, text: 'shipping' }
  ] }), false)

  c.root.beginFind()
  assert.equal(c.root.finding, true)
  assert.equal(c.root.findDimming, false, 'an empty query dims nothing')

  // What the field on the board calls as it is typed into.
  c.root.setFindQuery('s')
  c.root.setFindQuery('sh')
  assert.equal(c.root.findQuery, 'sh')
  assert.equal(c.root.findCount, 2)
  assert.equal(c.root.selectedIndex, 0, 'the board follows the typing to the first match')
  assert.equal(c.root.findDimming, true)
  assert.equal(c.root.matchesFind('SHIPPED'), true, 'case is not part of the question')
  assert.equal(c.root.matchesFind('unrelated'), false)

  // Enter steps through matches and wraps.
  c.root.nextMatch()
  assert.equal(c.root.selectedIndex, 2)
  c.root.nextMatch()
  assert.equal(c.root.selectedIndex, 0, 'and comes back round')

  // Taking a letter back widens the query again.
  c.root.setFindQuery('s')
  assert.equal(c.root.findQuery, 's')
  assert.equal(c.root.findCount, 2)

  // A query that matches nothing leaves the selection where it was.
  c.root.setFindQuery('szz')
  assert.equal(c.root.findCount, 0)
  assert.equal(c.root.selectedIndex, 0, 'no match does not throw the cursor away')

  c.root.endFind()
  assert.equal(c.root.finding, false)
  assert.equal(c.root.findQuery, '')
  assert.equal(c.root.findDimming, false)

  // Nothing to search is said rather than entering a mode with no exit sign.
  const empty = controller()
  empty.session.loadBoard('{"version":5,"items":[]}', false)
  empty.root.beginFind()
  assert.equal(empty.root.finding, false)

  // A damaged board is read-only, but finding is not a write.
  const ro = controller()
  ro.session.loadBoard('{broken', false)
  assert.equal(ro.root.canEdit, false)
  ro.items.append({ iid: 1, kind: 'note', ix: 0, iy: 0, iw: 100, ih: 100,
    itint: 'foreground', itext: 'still findable', ipinned: false, isrc: '' })
  ro.root.beginFind()
  ro.root.setFindQuery('find')
  assert.equal(ro.root.finding, true, 'a board that cannot be edited can still be searched')
  assert.equal(ro.root.findCount, 1)
  assert.equal(ro.writes.length, 0, 'and searching never writes')
}
console.log('ok — controller: finding, stepping through matches and dimming the rest')
{
  // Dropping files in: which paths get through, where they land, and what
  // happens when several arrive at once.
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)

  // Only local files are passed on, and a drop of nothing usable says so.
  c.root.dropFiles(['https://example.com/a.png', 'data:image/png;base64,AA'], 100, 200)
  assert.equal(c.exchange.imported.length, 0, 'a download is not a file to copy')

  c.root.dropFiles(['file:///shots/a.png', 'https://example.com/b.png', 'file:///shots/b.png'], 100, 200)
  assert.deepEqual(c.exchange.imported.map(e => e.path), ['/shots/a.png', '/shots/b.png'],
    'the usable ones go through in order')
  assert.deepEqual(c.exchange.imported.map(e => [e.x, e.y]), [[100, 200], [124, 224]],
    'staggered, so two dropped together do not land in one stack')

  // A read-only board takes nothing.
  const ro = controller()
  ro.session.loadBoard('{broken', false)
  ro.root.dropFiles(['file:///shots/a.png'], 0, 0)
  assert.equal(ro.exchange.imported.length, 0)

  // With a scene, measuring is asynchronous: one probe runs and the rest wait.
  // The stub stands in for an open board, recording what it was asked to measure.
  const probes = []
  c.root.activeBoard = { probeImage(name) { probes.push(name) }, repaintLinks() {}, focusKeys() {} }
  c.root.imageDropped('drop-1.png', 500, 600)
  c.root.imagePasted('paste-1.png')
  assert.equal(c.root.imageQueue.length, 2, 'both wait their turn')
  assert.deepEqual(probes, ['drop-1.png'], 'and only the first is being measured')

  c.root.pasteImage('drop-1.png', 200, 100)
  assert.deepEqual(probes, ['drop-1.png', 'paste-1.png'], 'finishing one starts the next')
  assert.equal(c.items.count, 1)
  assert.equal(c.items.get(0).isrc, 'drop-1.png')
  assert.equal(c.items.get(0).ix, 500 - c.items.get(0).iw / 2, 'centred on the point it was dropped')
  assert.equal(c.items.get(0).iy, 600 - c.items.get(0).ih / 2)

  c.root.pasteImage('paste-1.png', 200, 100)
  assert.equal(c.items.count, 2)
  assert.equal(c.root.imageQueue.length, 0, 'and the queue drains')
  // viewW/viewH are 1000x700 in this harness, so the middle is 500,350.
  assert.equal(c.items.get(1).iy, 350 - c.items.get(1).ih / 2, 'a paste goes to the middle of the view')

  // A name that never entered the queue still places, in the middle. This is
  // the no-scene path, so nothing is waiting behind it.
  c.root.activeBoard = null
  c.root.pasteImage('stray.png', 100, 100)
  assert.equal(c.items.count, 3)
  assert.equal(c.root.imageQueue.length, 0)

  // A name the queue rejects does not strand the ones behind it.
  c.root.activeBoard = { probeImage(name) { probes.push(name) }, repaintLinks() {}, focusKeys() {} }
  c.root.imageDropped('../escape.png', 0, 0)
  c.root.imageDropped('after.png', 10, 20)
  const before = c.items.count
  c.root.pasteImage('../escape.png', 10, 10)
  assert.equal(c.items.count, before, 'the bad name is refused')
  assert.equal(c.root.imageQueue.length, 1, 'and the one behind it is still waiting')
  assert.equal(probes[probes.length - 1], 'after.png', 'which is now the one being measured')

  // A measurement that comes back after a board switch answers for a board that
  // is no longer open. Placing it would put the picture on whatever is open now,
  // at a point that was never on this board.
  const switched = controller()
  switched.root.activeBoard = { probeImage() {}, repaintLinks() {}, focusKeys() {} }
  switched.root.imageDropped('late.png', 40, 50)
  switched.doc.currentBoard = 'b.json'
  switched.root.pasteImage('late.png', 200, 100)
  assert.equal(switched.items.count, 0, 'the late picture does not land on the board that is open now')
  assert.equal(switched.root.imageQueue.length, 0, 'and it stops waiting')

  // The rest of the queue is sorted the same way: everything still waiting for
  // the board that closed is dropped, and the next one meant for this board is
  // measured instead of being stuck behind them.
  const mixed = controller()
  const seen = []
  mixed.root.activeBoard = { probeImage(name) { seen.push(name) }, repaintLinks() {}, focusKeys() {} }
  mixed.root.imageDropped('a-1.png', 0, 0)
  mixed.root.imageDropped('a-2.png', 0, 0)
  mixed.doc.currentBoard = 'b.json'
  mixed.root.imageDropped('b-1.png', 0, 0)
  mixed.root.pasteImage('a-1.png', 100, 100)
  assert.equal(mixed.items.count, 0, 'nothing meant for the closed board is placed')
  assert.deepEqual(seen, ['a-1.png', 'b-1.png'], 'the queue skips to the picture meant for this board')
  assert.equal(mixed.root.imageQueue.length, 1, 'which is the only one left')
}
console.log('ok — controller: dropped files, their paths and where they land')
{
  // Copying out: what the controller decides to hand over.
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)

  c.root.selectedIndex = -1
  c.root.copySelection()
  assert.equal(c.exchange.copied.length, 0, 'nothing selected is nothing to copy')

  c.root.addItem('note', 0, 0)
  c.root.addItem('note', 200, 0)
  c.root.selectedIndex = 0
  c.root.markedIds = []
  c.root.copySelection()
  assert.deepEqual(c.exchange.copied[0], [0], 'the item under the cursor')

  c.root.markedIds = [c.items.get(0).iid, c.items.get(1).iid]
  c.root.copySelection()
  assert.deepEqual(c.exchange.copied[1].slice().sort(), [0, 1], 'or everything marked')

  // A background is not a target, so it is not copied either.
  const pinned = controller()
  pinned.session.loadBoard('{"version":5,"items":[]}', false)
  pinned.root.addItem('note', 0, 0)
  pinned.root.selectedIndex = 0
  pinned.root.togglePin()
  pinned.root.selectedIndex = 0
  pinned.root.markedIds = []
  pinned.root.copySelection()
  assert.equal(pinned.exchange.copied.length, 0)
}
console.log('ok — controller: copying the selection out')
{
  // Walking the menu, and one dispatch for both the keyboard and the pointer.
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  const menu = require('./harness').loadStore().MENU_COMMANDS
  assert.ok(menu.some(entry => entry.id === 'background'), 'background choices are reachable from the header')

  c.root.toggleMenu()
  assert.equal(c.root.menuVisible, true)
  assert.equal(c.root.menuIndex, 0, 'opens on the first item, ready to walk')

  c.root.moveMenu(1)
  assert.equal(c.root.menuIndex, 1)
  c.root.moveMenu(-1)
  assert.equal(c.root.menuIndex, 0)
  // Wrapping both ways, so neither end is a dead stop.
  c.root.moveMenu(-1)
  assert.equal(c.root.menuIndex, menu.length - 1, 'back from the first is the last')
  c.root.moveMenu(1)
  assert.equal(c.root.menuIndex, 0, 'and on from the last is the first')

  // Running the highlighted item closes the menu and resets the walk.
  c.root.menuIndex = 5
  c.root.runMenu(c.root.menuIndex)
  assert.equal(c.root.helpVisible, true, 'the sixth item is Help')
  assert.equal(c.root.menuVisible, false)
  assert.equal(c.root.menuIndex, 0)

  // The palette lets a pointer reach the commands the keys
  // reach without knowing that `:` opens it.
  c.root.helpVisible = false
  c.root.toggleMenu()
  c.root.runMenu(6)
  assert.equal(c.root.paletteVisible, true, 'Commands opens the palette')
  c.root.endPalette()

  c.root.toggleMenu()
  c.root.runMenu(menu.findIndex(entry => entry.id === 'zoom'))
  assert.equal(c.root.zoomMenuVisible, true)
  const zoomMenu = require('./harness').loadStore().ZOOM_COMMANDS
  assert.equal(zoomMenu[c.root.menuIndex].arg, 1)
  c.root.moveMenu(1)
  c.root.runMenu(c.root.menuIndex)
  assert.equal(c.root.zoom, 1.25)
  assert.equal(c.root.menuVisible, false)
  assert.equal(c.root.toWorldX(c.root.viewW / 2), 500, 'preset keeps the canvas centre fixed')
  c.root.toggleMenu()
  c.root.runMenu(menu.findIndex(entry => entry.id === 'zoom'))
  c.root.runMenu(0)
  assert.equal(c.root.zoomMenuVisible, false)
  assert.equal(c.root.menuIndex, menu.findIndex(entry => entry.id === 'zoom'))

  // Dispatch follows the entry, even when the list is reordered or renamed.
  const reordered = controller()
  const entries = reordered.store.MENU_COMMANDS
  const helpIndex = entries.findIndex(entry => entry.id === 'help')
  ;[entries[0], entries[helpIndex]] = [entries[helpIndex], entries[0]]
  entries[0].label = 'Keyboard help'
  reordered.root.toggleMenu()
  reordered.root.runMenu(0)
  assert.equal(reordered.root.helpVisible, true)
  reordered.root.toggleMenu()
  reordered.root.runMenu(-1)
  assert.equal(reordered.root.menuVisible, true, 'invalid entry leaves navigation intact')

  // Boards is the browser, and it is the same call a click makes.
  c.root.helpVisible = false
  c.root.toggleMenu()
  c.root.runMenu(1)
  assert.equal(c.library.showing, true)
  assert.equal(c.root.menuVisible, false, 'picking always closes it')

  // Toggling shut resets the highlight rather than leaving it where it was.
  c.library.hide()
  c.root.toggleMenu()
  c.root.moveMenu(3)
  c.root.toggleMenu()
  assert.equal(c.root.menuVisible, false)
  assert.equal(c.root.menuIndex, 0)
}
console.log('ok — controller: walking the header menu and running its commands')
{
  // The palette: every command by name, and one dispatch for it and the keys.
  const S = loadStore()
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)

  c.root.beginPalette()
  assert.equal(c.root.paletteVisible, true)
  assert.equal(c.root.paletteQuery, '')
  assert.equal(c.root.paletteIndex, 0, 'opens on the first, ready to run')
  assert.equal(c.root.paletteMatches.length,
    S.COMMANDS.filter(x => x.listed !== false && !x.group && x.needs !== 'link').length,
    'the main list includes each family once and hides connector actions without a connector')

  // Typing narrows it, and the cursor goes back to the top rather than staying
  // on a row that now means something else.
  c.root.movePalette(2)
  assert.equal(c.root.paletteIndex, 2)
  c.root.setPaletteQuery('col')
  assert.equal(c.root.paletteIndex, 0)
  assert.equal(c.root.paletteMatches[0].name, 'Change colour')
  c.root.setPaletteQuery('')
  assert.equal(c.root.paletteQuery, '')

  // Wrapping both ways, so neither end of the list is a dead stop.
  c.root.movePalette(-1)
  assert.equal(c.root.paletteIndex, c.root.paletteMatches.length - 1)
  c.root.movePalette(1)
  assert.equal(c.root.paletteIndex, 0)

  // Running one closes the palette and does the thing.
  c.root.paletteQuery = 'new note'
  c.root.runPaletteChoice()
  assert.equal(c.root.paletteVisible, false, 'running closes it')
  assert.equal(c.root.paletteQuery, '', 'and forgets what was typed')
  assert.equal(c.items.count, 1, 'and the note is on the board')

  // A command with an argument carries it: two names, one function.
  const before = c.root.zoom
  c.root.runCommand('Zoom in')
  assert.ok(c.root.zoom > before)
  c.root.runCommand('Zoom out')
  assert.equal(Math.round(c.root.zoom * 1000), Math.round(before * 1000))

  // A command that cannot do anything now says so rather than appearing to run.
  c.root.selectedIndex = -1
  c.root.markedIds = []
  c.root.statusText = ''
  c.root.runCommand('Change colour')
  assert.match(c.root.statusText, /nothing is selected/)

  // A read-only board refuses the ones that would write to it, by the same
  // rule, and still allows the ones that only look.
  const ro = controller()
  ro.session.loadBoard('{broken', false)
  ro.root.runCommand('New note')
  assert.equal(ro.items.count, 0)
  assert.match(ro.root.statusText, /read-only/)
  ro.root.runCommand('Fit the board on screen')
  assert.equal(ro.root.statusText.indexOf('Fit') , -1, 'looking is not refused')

  // The actions for what is selected: the same panel, opened on the commands
  // that act on a selection, and closed again by running one.
  c.root.endPalette()
  c.root.selectedIndex = -1
  c.root.markedIds = []
  c.root.statusText = ''
  c.root.beginSelectionActions()
  assert.equal(c.root.paletteVisible, false, 'with nothing selected there is nothing to offer')
  assert.match(c.root.statusText, /nothing selected/)

  c.root.addItem('note', 0, 0)
  c.root.beginSelectionActions()
  assert.equal(c.root.paletteVisible, true)
  assert.equal(c.root.paletteScope, 'selection')
  assert.ok(c.root.paletteMatches.length > 0)
  assert.ok(c.root.paletteMatches.every(m => ['target', 'item', 'group', 'texture', 'connections'].includes(m.needs)),
    'only what acts on the selection')
  // Alignment is offered by name, so the second key of the chord is something
  // to learn rather than something to know already: the chord's entry opens
  // its six answers, and backspace goes back.
  c.root.paletteIndex = c.root.paletteMatches.findIndex(m => m.name === 'Align and spread')
  c.root.runPaletteChoice()
  assert.equal(c.root.paletteVisible, true, 'a family is opened, not run')
  assert.equal(c.root.paletteGroup, 'align')
  assert.ok(c.root.paletteMatches.some(m => m.name === 'Align left edges'))
  assert.ok(c.root.paletteMatches.every(m => m.group === 'align'))
  assert.equal(c.root.arranging, false, 'and the chord is not waiting for a key')
  c.root.leaveGroup()
  assert.equal(c.root.paletteGroup, '')
  assert.ok(c.root.paletteMatches.some(m => m.name === 'Align and spread'))
  c.root.endPalette()
  assert.equal(c.root.paletteScope, 'selection', 'the scope belongs to the opening, not the closing')
  c.root.beginPalette()
  assert.equal(c.root.paletteScope, 'all', 'and opening it plainly is everything again')
  c.root.endPalette()

  // A name the table does not have runs nothing at all.
  c.root.statusText = ''
  c.root.runCommand('Delete everything forever')
  assert.equal(c.root.statusText, '')

  // An alias is a way into the list, never a way to dispatch: the one lookup
  // is by name, so the word someone typed cannot become the thing that runs.
  for (const alias of ['edit', 'select all', 'rename', 'rectangle', 'unlink']) {
    assert.equal(S.commandByName(alias), null, alias + ' is not a command name')
    c.root.statusText = ''
    c.root.runCommand(alias)
    assert.equal(c.root.statusText, '', 'running ' + alias + ' by that word does nothing')
  }

  // Found by an alias, run by its name, and still refused when the board is
  // not in a state for it: the availability check is where it always was.
  c.root.selectedIndex = -1
  c.root.markedIds = []
  c.root.beginPalette()
  c.root.setPaletteQuery('edit')
  assert.deepEqual(c.root.paletteMatches.map(m => m.name), ['Type in it'],
    'the ordinary word finds it')
  c.root.paletteIndex = 0
  c.root.statusText = ''
  c.root.runPaletteChoice()
  assert.equal(c.root.editIndex, -1, 'with nothing selected it does not start typing')
  assert.match(c.root.statusText, /Type in it · nothing is selected/,
    'and says so under its own name, not the word that found it')

  // Every command names a function the controller actually has, and every
  // single-key one agrees with the key table the board dispatches through.
  for (const command of S.COMMANDS)
    assert.equal(typeof c.root[command.run], 'function', `${command.name} runs ${command.run}`)
}
console.log('ok — controller: the command palette and one dispatch for every command')
{
  // Two versions of one board. Nothing here may lose either of them, and
  // nothing but a choice may resolve it.
  const S = loadStore()
  const disk = (texts) => JSON.stringify({ version: 5, nextId: texts.length + 1,
    items: texts.map((t, i) => ({ id: i + 1, kind: 'note', x: i * 200, y: 0, w: 180, h: 140,
                                  tint: 'foreground', text: t, pinned: false })), links: [] }) + '\n'

  function conflicted() {
    const c = controller()
    c.session.loadBoard(disk(['theirs']), false)
    c.session.revision = 'rev-1'
    // An edit on screen that has not been written, and a different version
    // underneath it. The write is refused because the file moved.
    c.root.addItem('note', 40, 40)
    c.items.setProperty(c.root.selectedIndex, 'itext', 'mine')
    c.root.save()
    c.session.diskText = disk(['theirs', 'and more of theirs'])
    c.refuse(c.session.diskText)
    return c
  }

  {
    const c = conflicted()
    assert.equal(c.session.conflict, true, 'a refused write raises the question')
    assert.equal(c.items.count, 2, 'and the edits are still on screen')
    assert.equal(c.session.revision, 'rev-1', 'unadopted external revision is not recorded as our baseline')
    assert.equal(c.root.diskChanged, true, 'which the board says out loud')

    // Everything that is not a choice leaves both versions alone.
    const wrote = c.writes.length
    c.root.save()
    c.session.scheduleSave()
    c.session.flushSave()
    assert.equal(c.writes.length, wrote, 'autosave and flushing write nothing')
    assert.equal(c.session.conflict, true, 'and resolve nothing')

    c.root.openBoard('b.json')
    assert.equal(c.root.currentBoard, 'a.json', 'leaving waits for the choice')
    assert.equal(c.items.count, 2, 'with the edits still there')
    assert.equal(c.root.conflictVisible, true, 'and the choices on screen')

    // ctrl+s is no longer a save while this is outstanding: it is the moment
    // someone asked about it.
    c.root.endConflictChoice()
    c.root.flushSave()
    assert.equal(c.root.conflictVisible, true, 'ctrl+s asks the question again')

    // And closing the board is not an answer: the edits stay in the session,
    // so the question is still there when it comes back.
    c.root.endConflictChoice()
    const closed = c.writes.length
    c.workspace.opened = true
    assert.equal(c.workspace.close(), false, 'the first ask to close says so instead')
    assert.equal(c.workspace.close(), true, 'and the second closes')
    assert.equal(c.writes.length, closed, 'closing writes nothing over the other version')
    assert.equal(c.session.conflict, true, 'and leaves the question standing')
    assert.equal(c.items.count, 2, 'with the edits still in hand')
  }

  {
    // Choice one: what is on disk wins, whole.
    const c = conflicted()
    c.root.conflictUseDisk()
    assert.equal(c.session.conflict, true, 'not before what is on screen has been kept')
    c.keep(1)
    assert.equal(c.items.get(1).itext, 'mine', 'and not at all when it could not be')
    assert.equal(c.session.conflict, true)
    c.root.conflictUseDisk()
    c.keep(0)
    assert.equal(c.session.conflict, false)
    assert.equal(c.items.count, 2, 'the board is what was on disk')
    assert.equal(c.items.get(1).itext, 'and more of theirs')
    assert.equal(c.session.revision, 'rev-fresh', 'and the revision is read again')
  }

  {
    // Choice two: the edits are written somewhere of their own first, and only
    // then does the board take the version from disk.
    const c = conflicted()
    c.root.conflictSaveCopy()
    assert.equal(c.exchange.copies.length, 1, 'the copy is handed to the publisher')
    assert.match(c.exchange.copies[0].name, /-mine$/)
    assert.match(c.exchange.copies[0].text, /mine/, 'and it holds what was on screen')
    assert.equal(c.session.conflict, true, 'which is not resolved until it lands')
    assert.equal(c.items.count, 2, 'and the edits are still on screen')

    c.session.keptAsCopy('a-mine.json')
    assert.equal(c.session.conflict, false)
    assert.equal(c.items.get(1).itext, 'and more of theirs', 'now the board takes the disk version')
    assert.match(c.root.statusText, /a-mine\.json/, 'and says where the other one went')
  }

  {
    // Both files contain the same pair. The copy keeps the local label and
    // direction, while the original takes the changes from disk only once
    // the publisher acknowledges the copy.
    const c = controller()
    const original = JSON.parse(disk(['start', 'finish']))
    original.links = [{ from: 1, to: 2 }]
    c.session.loadBoard(JSON.stringify(original), false)
    c.session.revision = 'rev-1'
    c.root.selectLink(1, 2)
    c.root.beginLinkEdit()
    c.root.commitLinkEdit('local ✓')
    const theirs = { ...original, version: 9, links: [{ from: 2, to: 1, label: 'external' }] }
    c.refuse(JSON.stringify(theirs))
    assert.equal(c.session.conflict, true)
    c.root.conflictSaveCopy()
    const copy = JSON.parse(c.exchange.copies[0].text)
    assert.equal(copy.version, 9)
    assert.deepEqual(copy.links, [{ from: 1, to: 2, label: 'local ✓' }])
    assert.equal(c.root.selectedLink.label, 'local ✓')
    c.session.keptAsCopy('a-mine.json')
    assert.equal(c.session.conflict, false)
    assert.deepEqual(S.linkRows(c.links), theirs.links)
    assert.equal(c.root.selectedLink, null, 'the previous selection does not survive replacement')
    assert.equal(c.doc.undoStack.length, 0)
  }

  {
    // Choice three: this version wins, and the write says so explicitly rather
    // than pretending it is still updating what it read.
    const c = conflicted()
    c.root.conflictReplaceDisk()
    assert.equal(c.session.conflict, false)
    const write = c.writes[c.writes.length - 1]
    assert.equal(write.expected, '-', 'the write is an overwrite, and says so')
    assert.match(write.text, /mine/)

    // And a resolution that fails is not a resolution: the question comes back
    // with the edits still in hand.
    c.session.failedSave('disk full')
    assert.equal(c.session.conflict, true, 'the choice is put back')
    assert.equal(c.items.count, 2, 'with nothing lost')
  }

  {
    // A refusal that turns out to be our own write after all is not a question
    // for anyone: it retries against what is actually there.
    const c = controller()
    c.session.loadBoard(disk(['one']), false)
    c.session.revision = 'rev-1'
    c.root.addItem('note', 0, 0)
    c.root.save()
    const sent = c.writes[c.writes.length - 1].text
    c.session.diskText = sent
    c.refuse(sent)
    assert.equal(c.session.conflict, false, 'the disk already says what we sent')
    assert.equal(c.session.lastSavedText, sent)
  }
}
{
  // What the watcher does when the open board's file changes. Nearly always it
  // is the save that just landed, recognised from the text already in hand
  // rather than by writing the whole board out again to compare: that cost as
  // much as the save itself, after every save. A version nobody here wrote is
  // read in when nothing is unsaved, and asked about when something is.
  const disk = text => JSON.stringify({version: 5, nextId: 2, items: [
    {id: 1, kind: 'note', x: 0, y: 0, w: 180, h: 140, text}], links: []})
  const c = controller()
  c.session.loadBoard(disk('one'), false)
  c.items.setProperty(0, 'itext', 'two')
  c.root.save()
  c.complete()
  const writeFile = c.store.writeFile
  let written = 0
  c.store.writeFile = (...args) => { written++; return writeFile(...args) }
  c.session.diskText = c.session.lastSavedText
  c.session.externalWrite()
  assert.equal(written, 0, 'our own save is recognised without writing the board out again')
  assert.equal(c.session.conflict, false)
  c.store.writeFile = writeFile

  c.session.diskText = disk('theirs')
  c.session.externalWrite()
  assert.equal(c.items.get(0).itext, 'theirs', 'with nothing unsaved, their version is read in')
  assert.equal(c.session.conflict, false)

  c.items.setProperty(0, 'itext', 'mine, unsaved')
  c.session.diskText = disk('theirs again')
  c.session.externalWrite()
  assert.equal(c.session.conflict, true, 'with something unsaved, it asks')
  assert.equal(c.items.get(0).itext, 'mine, unsaved', 'and keeps what is on screen')
}
{
  const disk = text => JSON.stringify({version: 5, nextId: 2, items: [
    {id: 1, kind: 'note', x: 0, y: 0, w: 180, h: 140, text}], links: []})
  function dirty() {
    const c = controller()
    c.session.loadBoard(disk('baseline'), false)
    c.items.setProperty(0, 'itext', 'local')
    c.session.diskText = disk('external')
    return c
  }
  {
    const c = dirty()
    c.session.raiseConflict()
    c.session.replaceDisk()
    c.persistence.busy = false
    c.session.failedSave('disk full')
    // What a failed replacement has to keep is the choice and the edits it
    // was about; the disk version is read again whichever way it goes.
    assert.equal(c.session.conflict, true, 'a failed replacement leaves the choice standing')
    assert.equal(c.items.get(0).itext, 'local', 'and the local edits on screen')
    c.session.useDisk()
    c.keep(0)
    assert.equal(c.items.get(0).itext, 'external', 'use disk works after failed replacement')
    assert.equal(c.session.damaged, false)
  }
  {
    const c = dirty()
    c.root.openBoard('b.json')
    c.refuse(c.session.diskText)
    c.session.useDisk()
    c.keep(0)
    assert.equal(c.session.pendingBoard, null, 'a rejected switch is cancelled')
    assert.equal(c.session.canEdit, true, 'resolution restores editing')
    assert.equal(c.root.currentBoard, 'a.json')
  }
  {
    const c = dirty()
    c.session.raiseConflict()
    c.session.diskText = disk('external updated again')
    c.session.useDisk()
    c.keep(0)
    assert.equal(c.items.get(0).itext, 'external updated again', 'resolution reads the latest disk content')
  }
}
{
  const c = controller()
  const S = loadStore()
  c.session.loadBoard(JSON.stringify({version:5, items:[], links:[]}), false)
  const baseline = S.writeFile(c.items, c.links, c.root.nextId)
  c.session.revision = 'original'
  c.session.acceptDisk('other.json', baseline, true, 'wrong\n' + baseline)
  assert.equal(c.session.revision, 'original', 'late reply cannot change another board revision')
  c.session.raiseConflict()
  c.session.acceptDisk('a.json', baseline, true, 'bad\n{broken')
  assert.equal(c.session.conflict, true, 'invalid read keeps the conflict unresolved')
  assert.equal(c.session.damaged, false, 'invalid read does not replace local content')
  c.items.append({iid:1, kind:'note', ix:0, iy:0, iw:180, ih:140, itext:'new local edit', itint:'accent', ipinned:false, isrc:''})
  c.session.acceptDisk('a.json', baseline, true, 'new\n' + baseline)
  assert.equal(c.items.count, 1, 'edits made after read began are retained')
  assert.equal(c.session.conflict, true)
}
console.log('ok — controller: two versions of a board, and the three ways out')
{
  // Which item is drawn over which: rows move, and nothing else does.
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  const S = loadStore()
  const named = (n) => {
    c.root.addItem('note', 0, 0)
    c.items.setProperty(c.root.selectedIndex, 'itext', n)
    return c.items.get(c.root.selectedIndex).iid
  }
  const order = () => S.itemRows(c.items).map(r => r.text).join('')
  const first = named('a'), second = named('b'), third = named('c')
  assert.equal(order(), 'abc')

  // The cursor is on c; sending it back takes it with it.
  c.root.selectOnly(2)
  c.root.layerTargets('back')
  assert.equal(order(), 'cab')
  assert.equal(c.items.get(c.root.selectedIndex).itext, 'c', 'the cursor follows its item, not its place')
  assert.equal(c.items.get(c.root.selectedIndex).iid, third, 'which keeps the id it always had')

  // Undo puts the order back, and redo takes it forward again.
  c.root.undo()
  assert.equal(order(), 'abc', 'undo restores the order')
  c.root.redo()
  assert.equal(order(), 'cab', 'and redo puts it back')

  // Connectors are between ids, so reordering cannot touch them.
  c.root.addLink(first, third)
  const links = S.linkRows(c.links).map(l => l.from + '>' + l.to).join(',')
  c.root.selectOnly(0)
  c.root.layerTargets('front')
  assert.equal(S.linkRows(c.links).map(l => l.from + '>' + l.to).join(','), links,
    'the connectors are unchanged')

  // Several at once keep their order relative to each other, and marks are by
  // id so they survive the move.
  assert.equal(order(), 'abc')
  c.root.markedIds = [first, second]
  c.root.selectedIndex = -1
  c.root.layerTargets('front')
  assert.equal(order(), 'cab', 'both came forward, in the order they were in')
  assert.deepEqual(c.root.markedIds.slice().sort(), [first, second].sort(), 'the marks are still on them')

  // Nothing to do says so rather than writing the board again.
  const writes = c.writes.length
  c.root.statusText = ''
  c.root.layerTargets('front')
  assert.equal(c.writes.length, writes, 'no move, no write')
  assert.equal(order(), 'cab')
  assert.match(c.root.statusText, /already at the front/)

  // The order is what the file says, so it comes back the way it went in.
  c.root.markedIds = []
  c.root.selectOnly(0)
  c.root.layerTargets('front')
  const saved = S.writeFile(c.items, c.links, c.root.nextId)
  const reopened = controller()
  reopened.session.loadBoard(saved, false)
  assert.equal(S.itemRows(reopened.items).map(r => r.text).join(''), order(),
    'saving and opening again keeps the order')

  // A background can be reordered among the backgrounds, and comes out of it
  // still a background: which layer an item is in is not what this changes.
  c.root.selectOnly(0)
  const backgroundId = c.items.get(0).iid
  c.root.togglePin()
  assert.equal(S.itemRows(c.items).filter(r => r.pinned).length, 1)
  c.root.togglePinnedSelection()
  assert.equal(c.items.get(c.root.selectedIndex).iid, backgroundId, 'the backgrounds mode selects it')
  c.root.layerTargets('front')
  assert.equal(c.items.get(c.items.count - 1).iid, backgroundId, 'it moved')
  assert.equal(c.items.get(c.items.count - 1).ipinned, true, 'and is still a background')
  assert.equal(S.itemRows(c.items).filter(r => r.pinned).length, 1, 'with nothing else pinned or unpinned')

  // A board that cannot be written to cannot be reordered either.
  const ro = controller()
  ro.session.loadBoard('{broken', false)
  ro.root.layerTargets('front')
  assert.equal(ro.items.count, 0)
}
console.log('ok — controller: bringing things forward and sending them back')
{
  // Everything a first board needs, done only by the names in the list — no
  // keys, no chords. If this can be done here it can be done by someone who
  // has never seen the keyboard shortcuts.
  const S = loadStore()
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  const offered = (name) => {
    const found = S.matchCommands(name).filter(m => m.name === name)
    assert.equal(found.length, 1, name + ' is offered by name')
    c.root.runCommand(name)
  }

  offered('New note')
  offered('New box')
  assert.equal(c.items.count, 2, 'two things on the board')

  // Connecting is two steps, the way it is with the key: the first says which
  // end, the second says the other. The cursor moves between them the way it
  // moves on the board — selecting afresh is what cancels a half-made link.
  c.root.selectOnly(0)
  offered('Connect to another')
  assert.equal(c.root.linkingFrom, c.items.get(0).iid, 'one end is held')
  c.root.selectedIndex = 1
  offered('Connect to another')
  assert.equal(c.links.count, 1, 'connected')

  const wasTint = c.items.get(1).itint
  offered('Change colour')
  assert.notEqual(c.items.get(1).itint, wasTint, 'recoloured')

  // Aligning needs two, and the list says so rather than doing nothing.
  c.root.statusText = ''
  offered('Align left edges')
  assert.match(c.root.statusText, /mark two or more/, 'with one selected it says what it needs')
  c.root.markedIds = [c.items.get(0).iid, c.items.get(1).iid]
  c.items.setProperty(1, 'ix', 400)
  offered('Align left edges')
  assert.equal(c.items.get(1).ix, c.items.get(0).ix, 'aligned')

  const before = c.items.count
  offered('Duplicate')
  assert.equal(c.items.count, before + 2, 'both copies, since both were marked')
  assert.equal(c.links.count, 2, 'and the connector between them was copied too')

  // And the same list, narrowed to what can be done with what is selected, is
  // where all of those came from: each family by its entry, and inside it.
  const actions = S.matchCommands('', 'selection').map(m => m.name)
  for (const name of ['Connect to another', 'Change colour', 'Change shape', 'Duplicate',
                      'Align and spread', 'Bring forward or send back…', 'Pin or unpin as background', 'Delete'])
    assert.ok(actions.includes(name), name + ' is in the actions for a selection')
  assert.ok(S.matchCommands('', 'selection', 'align').some(m => m.name === 'Align left edges'))
  assert.ok(S.matchCommands('', 'selection', 'layer').some(m => m.name === 'Bring to front'))
}
console.log('ok — controller: a first board built only from names in the list')
{
  // What the board says the second x will do, against what it then does. The
  // hint and the change ask the same question of the same table, so this is
  // as much about them not drifting apart as about either one being right.
  const S = loadStore()
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  c.root.addItem('note', 0, 0)
  c.root.addItem('note', 200, 0)
  c.root.addItem('note', 400, 0)
  const [a, b, third] = [0, 1, 2].map(i => c.items.get(i).iid)
  const hint = () => S.linkHint(c.root.linkOutcome, '#00ffff').replace(/<[^>]*>/g, '')

  // Nothing chosen: nothing promised.
  assert.equal(c.root.linkOutcome, 'none', 'not linking')

  c.root.selectOnly(0)
  c.root.toggleLinking()
  assert.equal(c.root.linkingFrom, a, 'one end is held')
  assert.equal(c.root.linkOutcome, 'none', 'and the cursor is still on it, which is not a far end')
  assert.match(hint(), /pick the other end/, 'so the line asks for one')

  c.root.selectedIndex = 1
  assert.equal(c.root.linkOutcome, 'create', 'a fresh pair')
  assert.match(hint(), /connects these two/)
  c.root.toggleLinking()
  assert.equal(c.links.count, 1, 'and that is what it did')
  assert.deepEqual([c.links.get(0).lfrom, c.links.get(0).lto], [a, b], 'pointing the way it was drawn')

  // Drawn the other way round, the same connector turns rather than doubling.
  c.root.selectOnly(1)
  c.root.toggleLinking()
  c.root.selectedIndex = 0
  assert.equal(c.root.linkOutcome, 'reverse', 'an arrow already runs the other way')
  assert.match(hint(), /turns this connector round/)
  c.root.toggleLinking()
  assert.equal(c.links.count, 1, 'still one connector')
  assert.deepEqual([c.links.get(0).lfrom, c.links.get(0).lto], [b, a], 'turned round')

  // Drawn the same way again, it goes.
  c.root.selectOnly(1)
  c.root.toggleLinking()
  c.root.selectedIndex = 0
  assert.equal(c.root.linkOutcome, 'remove', 'an arrow already runs exactly this way')
  assert.match(hint(), /removes this connector/)
  c.root.toggleLinking()
  assert.equal(c.links.count, 0, 'and it is gone')
  assert.match(c.root.statusText, /u to undo/, 'and says how to get it back')
  c.root.undo()
  assert.equal(c.links.count, 1, 'which works')

  // The far end can be walked to or clicked: either way the near end is held
  // until x answers or escape lets go.
  c.root.selectOnly(0)
  c.root.toggleLinking()
  assert.equal(c.root.linkingFrom, a, 'one end is held')
  c.root.selectNext(1)
  assert.equal(c.root.linkingFrom, a, 'tab keeps hold of it')
  c.root.move(1, 0, false)
  assert.equal(c.root.linkingFrom, a, 'and so does moving the cursor')
  c.root.pointerSelect(1, false)
  assert.equal(c.root.linkingFrom, a, 'a click keeps the near end')
  assert.equal(c.root.linkOutcome, 'reverse', 'and the line says what x will do with the one clicked')
  c.root.back()

  // Escape while choosing changes nothing and leaves nothing half-made.
  const before = JSON.stringify(S.linkRows(c.links))
  const undos = c.doc.undoStack.length
  c.root.selectOnly(2)
  c.root.toggleLinking()
  c.root.selectedIndex = 0
  assert.equal(c.root.linkOutcome, 'create', 'it was going to connect them')
  c.root.back()
  assert.equal(c.root.linkingFrom, -1, 'escape ends the gesture')
  assert.equal(c.root.linkOutcome, 'none', 'and promises nothing')
  assert.equal(JSON.stringify(S.linkRows(c.links)), before, 'the board is untouched')
  assert.equal(c.doc.undoStack.length, undos, 'and nothing was pushed to undo')

  // An end that cannot take one promises nothing, and pressing x there is not
  // taken as an answer to a question that was never asked.
  c.root.selectOnly(0)
  c.root.toggleLinking()
  c.items.setProperty(2, 'ipinned', true)
  c.root.selectedIndex = 2
  assert.equal(c.root.linkOutcome, 'none', 'a background is not a far end')
  assert.match(hint(), /pick the other end/)
  c.items.setProperty(2, 'ipinned', false)
  c.root.back()

  // And a read-only board offers nothing at all.
  c.root.selectOnly(0)
  c.root.toggleLinking()
  c.root.selectedIndex = 1
  // The connector undone above runs the other way, so this pair would turn.
  assert.equal(c.root.linkOutcome, 'reverse', 'while it can be edited')
  c.session.damaged = true
  assert.equal(c.root.linkOutcome, 'none', 'and nothing once it cannot')
  c.session.damaged = false
  c.root.back()

  // X is the bulk answer, and it is a different one: every connector on the
  // item, in one undo step, without choosing a far end at all.
  c.root.addLink(a, third)
  assert.equal(c.links.count, 2, 'two connectors on this one')
  c.root.selectOnly(0)
  c.root.unlinkSelected()
  assert.equal(c.links.count, 0, 'X takes them all')
  c.root.undo()
  assert.equal(c.links.count, 2, 'in one step')

  // A message about the last thing that finished does not survive the start of
  // the next gesture. The line under the header already ranks the outcome above
  // it while the gesture runs; this is so it cannot reappear underneath once the
  // gesture ends, still inside the two and a half seconds it was given.
  c.root.selectOnly(0)
  c.root.flash('Duplicated')
  assert.equal(c.root.statusText, 'Duplicated')
  c.root.toggleLinking()
  assert.equal(c.root.statusText, '', 'starting a connector drops it')
  assert.equal(c.root.linkingFrom, a, 'and the gesture is under way')
  c.root.selectedIndex = 1
  const outcome = c.root.linkOutcome
  c.root.toggleLinking()
  assert.equal(c.root.linkingFrom, -1, 'which finishes')
  // Removing one has something to say; the other two outcomes do not, and
  // either way what the line holds afterwards is about this gesture.
  if (outcome === 'remove') assert.match(c.root.statusText, /connector removed/,
    'the completion still speaks')
  else assert.equal(c.root.statusText, '', 'and nothing stale is left behind')
}
console.log('ok — controller: what a connector gesture promises, and what it then does')
{
  const c = controller(), pane = c.root
  const text = JSON.stringify({ version: 9, nextId: 5,
    items: ['Start', '<b>Ship</b>\n%2\t' + 'x'.repeat(5000), '', 'Last'].map((text, i) =>
      ({ id: i + 1, kind: 'note', text, x: i * 200, y: 0, w: 100, h: 100 })),
    links: [{ from: 1, to: 2, label: '%1 <i>yes</i>' }, { from: 3, to: 1 }, { from: 3, to: 4 }] })
  c.session.loadBoard(text, false)
  const before = c.doc.editedBy.length
  pane.selectOnly(0)
  pane.markedIds = [1, 2]
  pane.toggleLinking()
  pane.beginSelectionActions()
  pane.setPaletteQuery('connections')
  pane.runPaletteChoice()
  assert.equal(pane.paletteGroup, 'connections')
  assert.equal(pane.paletteMatches.length, 2, 'only incident pairs')
  const outgoing = pane.paletteMatches[0]
  assert.ok(outgoing.literal && outgoing.name.length < 80, 'a bounded preview, never a translation key')
  assert.match(outgoing.name, /^To <b>Ship<\/b> %2 x+ · %1 <i>yes<\/i>$/)
  assert.equal(pane.paletteMatches[1].name, 'From Note #3')
  pane.setPaletteQuery('last')
  assert.equal(pane.paletteMatches.length, 0)
  pane.setPaletteQuery(' YES ')
  assert.equal(pane.paletteMatches.length, 1)
  pane.runPaletteChoice()
  assert.deepEqual({ ...pane.selectedLink }, { from: 1, to: 2, label: '%1 <i>yes</i>' })
  assert.equal(pane.selectedIndex, -1)
  assert.equal(pane.markedIds.length, 0)
  assert.equal(pane.linkingFrom, -1)
  assert.equal(c.store.statusTier(pane.statusState()), 'link')
  pane.copySelection()
  assert.deepEqual(c.exchange.copied, ['%1 <i>yes</i>'])
  pane.move(1, 0, true)
  pane.resizeSelected(1, 0)
  pane.toggleLinking()
  pane.unlinkSelected()
  assert.equal(pane.linkingFrom, -1)
  assert.equal(c.links.count, 3)
  pane.failureText = 'still here'
  pane.back()
  assert.equal(pane.selectedIndex, 0)
  assert.equal(pane.failureText, 'still here', 'escape leaves the connector before dismissing a failure')
  pane.back()

  pane.selectLink(1, 3)
  pane.copySelection()
  assert.equal(c.exchange.copied.length, 1, 'no clipboard write for an empty label')
  pane.selectNext(1)
  assert.equal(pane.selectedLink, null)
  assert.equal(pane.selectedIndex, 1, 'Tab started on the previous item')
  pane.selectOnly(-1)
  pane.selectLink(1, 3)
  pane.move(1, 0, false)
  assert.equal(pane.selectedIndex, 3, 'with no previous item move from the actual source')
  pane.selectLink(1, 2)
  pane.pointerSelect(2, true)
  assert.equal(pane.selectedLink, null, 'even an additive click leaves the connector')

  pane.selectOnly(0)
  c.session.damaged = true
  pane.beginPalette()
  pane.runCommand('Connections…')
  pane.movePalette(-1)
  pane.runPaletteChoice()
  assert.equal(pane.selectedLink.from, 3)
  pane.beginSelectionActions()
  assert.ok(pane.paletteMatches.every(row => row.needs === 'link' && !pane.commandReady(row.needs)))
  pane.runPaletteChoice()
  pane.editSelected()
  pane.reverseLink()
  pane.removeLink()
  pane.removeTargets()
  assert.equal(pane.editingLink, false)
  assert.equal(c.links.get(1).lfrom, 3)
  assert.equal(c.links.count, 3)
  assert.equal(c.doc.undoStack.length, 0)
  assert.equal(c.doc.editedBy.length, before, 'inspection and refused edits never notify the other pane')
  assert.equal(c.writes.length, 0)

  c.session.damaged = false
  pane.menuVisible = true
  pane.beginSelectionActions()
  pane.runPaletteChoice()
  assert.equal(pane.menuVisible, false)
  assert.equal(c.store.statusTier(pane.statusState()), 'linkEdit')
  pane.commitLinkEdit('  go\r\nnow\t')
  assert.equal(c.links.get(1).llabel, 'go now')
  assert.equal(pane.selectedLink.label, 'go now')
  assert.equal(c.doc.undoStack.length, 1)
  c.complete()
  pane.menuVisible = true
  pane.beginLinkEdit()
  assert.equal(pane.menuVisible, false, 'opening label edit closes the header menu')
  pane.cancelLinkEdit()
  pane.runCommand('Reverse connector')
  assert.deepEqual({ ...pane.selectedLink }, { from: 1, to: 3, label: 'go now' })
  assert.equal(c.doc.undoStack.length, 2)
  c.complete()
  pane.undo()
  assert.equal(pane.selectedLink, null)
  c.complete()
  const edits = c.doc.editedBy.length
  pane.selectLink(1, 3)
  pane.editSelected()
  pane.back()
  assert.equal(pane.editingLink, false)
  assert.equal(pane.selectedLink.label, 'go now')
  pane.commitLinkEdit('late')
  for (const draft of ['  go now  ', 'a'.repeat(65)]) {
    pane.editSelected()
    pane.commitLinkEdit(draft)
  }
  assert.equal(c.doc.editedBy.length, edits)
  assert.equal(c.doc.undoStack.length, 1)
  assert.equal(c.doc.redoStack.length, 1, 'cancelled, unchanged and over-limit drafts leave redo intact')
  pane.redo()
  c.complete()
  pane.selectLink(3, 1)
  pane.editSelected()
  pane.commitLinkEdit(' \t ')
  assert.equal(c.links.get(1).llabel, '')
  c.complete()
  pane.removeTargets()
  assert.equal(c.links.count, 2)
  assert.equal(c.items.count, 4)
  assert.equal(c.doc.undoStack.length, 4)
  assert.equal(pane.selectedLink, null)
  c.complete()
  pane.undo()
  c.complete()
  assert.deepEqual(c.store.linkRows(c.links)[1], { from: 1, to: 3 })
  pane.selectOnly(1)
  pane.toggleLinking()
  pane.pointerSelect(0, false)
  pane.toggleLinking()
  c.complete()
  assert.equal(c.links.get(0).llabel, '%1 <i>yes</i>', 'reversing with x carries the label too')
  pane.markedIds = [1, 2]
  pane.duplicateTargets()
  assert.deepEqual(c.store.linkRows(c.links).slice(3), [{ from: 6, to: 5, label: '%1 <i>yes</i>' }])
  c.complete()
  for (const close of [() => pane.resetSelection(false), () => pane.closeView(),
                        () => c.session.loadBoard(text, false)]) {
    pane.selectLink(2, 1)
    pane.beginLinkEdit()
    close()
    assert.equal(pane.editingLink, false)
    assert.equal(pane.selectedLink, null)
  }
}
console.log('ok — controller: selecting, editing and undoing one connector, including literal and read-only lists')
{
  const c = controller(), pane = c.root
  const fixture = require('./hostile-fixtures').fixtures.find(f => f.name === 'max-links-labeled')
  const full = fixture.text()
  c.session.loadBoard(full, false)
  while (c.doc.opening) c.session.fillMore()
  pane.selectLink(1, 2)
  pane.beginLinkEdit()
  const previous = pane.selectedLink.label
  pane.commitLinkEdit('é' + previous.slice(1))
  assert.equal(pane.selectedLink.label, previous, 'a single byte over the aggregate limit')
  assert.match(pane.statusText, /shorten a label/)
  assert.equal(c.doc.undoStack.length, 0)
  assert.equal(c.writes.length, 0)

  const board = JSON.parse(full)
  board.links.pop()
  board.links[1].label = 'é' + board.links[1].label.slice(1)
  c.session.loadBoard(JSON.stringify(board), false)
  while (c.doc.opening) c.session.fillMore()
  pane.markedIds = [1, 2]
  pane.duplicateTargets()
  assert.match(pane.statusText, /shorten a label/)
  assert.equal(c.items.count, board.items.length)
  assert.equal(c.links.count, board.links.length)
  assert.equal(c.doc.undoStack.length, 0)
  assert.equal(c.writes.length, 0, 'duplication checks the new labels before making the first copy')
  pane.selectLink(1, 2)
  pane.beginLinkEdit()
  pane.commitLinkEdit(previous.slice(1))
  c.complete()
  for (let i = 0; i < 7; i++) { pane.reverseLink(); c.complete() }
  const retained = () => [...c.doc.undoStack, ...c.doc.redoStack].reduce((n, step) => n + step.labelBytes, 0)
  assert.equal(c.doc.undoStack.length, 6, 'bounded even for the graph with just 201 items')
  assert.ok(retained() <= 8 * 1024 * 1024)
  for (let i = 0; i < 4; i++) { pane.undo(); c.complete() }
  assert.equal(c.doc.redoStack.length, 4)
  assert.ok(retained() <= 8 * 1024 * 1024)
}
console.log('ok — controller: dense connector label limits, duplication and shared history budget')
{
  // All other items are neighbors. Account for model.get, expensive in Qt,
  // both when the list opens and as each new key narrows it.
  const c = controller(), S = c.store
  const items = Array.from({ length: S.MAX_ITEMS }, (_, i) =>
    ({ id: i + 1, kind: 'note', text: 'peer ' + i, x: 0, y: 0, w: 100, h: 100 }))
  const links = items.slice(1).map(n => ({ from: 1, to: n.id, label: 'branch ' + n.id }))
  c.session.loadBoard(JSON.stringify({ version: 9, nextId: items.length + 1, items, links }), false)
  let reads = 0
  const measured = model => ({ count: model.count, get(i) { reads++; return model.get(i) } })
  const choices = S.connectionChoices(measured(c.items), measured(c.links), 1)
  assert.equal(choices.length, 4999)
  const opened = reads
  assert.ok(reads <= c.items.count + c.links.count * 2, 'one index, one pass and at most one peer per row')
  assert.equal(S.filterConnections(choices, 'BRANCH').length, 4999)
  assert.equal(S.filterConnections(choices, 'branch 5000')[0].to, 5000)
  assert.equal(reads, opened, 'typing needs no model access')
}
console.log('ok — controller: bounded list of 4,999 neighboring items')
{
  // A subprocess answers whenever it answers. By then the person has started
  // something else, and the line they were not looking at is a failure they
  // never learn about — so a failure outranks the gesture and waits.
  const S = loadStore()
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  c.root.addItem('note', 0, 0)
  c.root.addItem('note', 200, 0)

  // Severity comes from the producer, not from the words.
  c.root.report('Could not reach the clipboard', 'copy')
  assert.equal(c.root.failureText, 'Could not reach the clipboard')
  assert.equal(c.root.failureKind, 'copy')
  assert.ok(c.root.failureVisible, 'and the line is showing it')

  // A gesture started afterwards does not take it down, and does not cover it.
  c.root.selectOnly(0)
  c.root.toggleLinking()
  assert.equal(c.root.statusText, '', 'the last acknowledgement goes')
  assert.equal(c.root.failureText, 'Could not reach the clipboard', 'the failure stays')
  c.root.back()
  assert.equal(c.root.linkingFrom, -1, 'escape ends the gesture')
  assert.equal(c.root.failureText, 'Could not reach the clipboard', 'and still leaves it')

  // An acknowledgement of something else is not a recovery.
  c.root.flash('Duplicated')
  assert.equal(c.root.failureText, 'Could not reach the clipboard', 'no kind, nothing recovered')
  c.root.flash('PNG saved · full board, without controls', 'png')
  assert.equal(c.root.failureText, 'Could not reach the clipboard',
    'another operation working says nothing about this one')

  // The same operation working does mean it recovered.
  // Copying out and pasting in are two operations: a copy that worked says
  // nothing about there being anything to paste, so only the one that failed
  // takes its own failure down.
  c.root.flash('Text pasted · enter to edit', 'paste')
  assert.equal(c.root.failureText, 'Could not reach the clipboard',
    'pasting working says nothing about copying')
  c.root.flash('Copied', 'copy')
  assert.equal(c.root.failureText, '', 'the copy answered, so the line lets go')
  assert.equal(c.root.failureKind, '')

  // One failure at a time: a newer one replaces the one before it.
  c.root.report('Could not save PNG; choose a location outside the app data folder', 'png')
  c.root.report('That is not an image this can read', 'picture')
  assert.equal(c.root.failureText, 'That is not an image this can read')
  assert.equal(c.root.failureKind, 'picture')

  // Escape takes it down — last, after every mode, so the keystroke that
  // dismisses an answer is never the one that closes the board.
  c.root.selectOnly(0)
  c.root.toggleLinking()
  c.root.back()
  assert.equal(c.root.failureText, 'That is not an image this can read', 'the gesture went first')
  c.root.back()
  assert.equal(c.root.failureText, '', 'and then the failure')
  assert.equal(c.root.dismissed, undefined, 'without closing the board')

  // A kind the table does not have is not a kind. It is still reported —
  // losing the message would be worse — but nothing can claim to recover it.
  c.root.report('something went wrong somewhere', 'nonsense')
  assert.equal(c.root.failureText, 'something went wrong somewhere')
  assert.equal(c.root.failureKind, '', 'not a kind any success can match')
  for (const kind of S.FAILURE_KINDS) {
    c.root.flash('fine', kind)
    assert.equal(c.root.failureText, 'something went wrong somewhere',
      kind + ' cannot recover a failure that belongs to nothing')
  }
  c.root.clearFailure()

  // The timer runs on whether it is on screen, so a failure cannot expire in
  // the time it spent where nobody could read it.
  c.root.report('Could not read the clipboard image', 'paste')
  assert.ok(c.root.failureVisible)
  for (const [set, unset] of [
    [() => { c.workspace.opened = false }, () => { c.workspace.opened = true }],
    [() => { c.session.saveError = 'notes.json could not be written' }, () => { c.session.saveError = '' }],
    [() => { c.library.trashIndexError = 'x' }, () => { c.library.trashIndexError = '' }],
    [() => { c.session.conflict = true }, () => { c.session.conflict = false }],
    [() => { c.session.damaged = true }, () => { c.session.damaged = false }],
    [() => { c.root.helpVisible = true }, () => { c.root.helpVisible = false }],
    [() => { c.library.showing = true }, () => { c.library.showing = false }],
    [() => { c.root.finding = true }, () => { c.root.finding = false }]
  ]) {
    set()
    assert.equal(c.root.failureVisible, false, 'covered, so its time is not running')
    assert.equal(c.root.failureText, 'Could not read the clipboard image', 'and it is still there')
    unset()
    assert.ok(c.root.failureVisible, 'and comes back when the cover goes')
  }
}
console.log('ok — controller: a failure that arrives while you are somewhere else')
{
  // A picture of a board is usually going somewhere that is not this desktop,
  // and is often of part of the board rather than all of it. Both choices are
  // made before the file dialog opens, because where to put a picture and what
  // it should look like are two questions.
  const S = loadStore()
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  c.root.addItem('note', 0, 0)
  c.root.addItem('note', 400, 0)

  c.root.choosePng('light')
  assert.equal(c.root.pngPalette, 'light', 'the command carries which palette')
  assert.deepEqual(c.exchange.chosen, ['png'], 'and still asks where to put it')
  c.root.choosePng('theme')
  assert.equal(c.root.pngPalette, 'theme')

  // A name nothing recognises draws the board as it looks rather than refusing
  // to draw it: a picture in the wrong colours beats no picture.
  for (const nonsense of [undefined, '', 'chartreuse', 'Light', 'constructor'])
    { c.root.choosePng(nonsense); assert.equal(c.root.pngPalette, 'theme', String(nonsense)) }
  for (const name of S.EXPORT_PALETTE_NAMES)
    { c.root.choosePng(name); assert.equal(c.root.pngPalette, name, name) }

  // What the picture is framed around is whatever a command would act on, so
  // marking is the only thing to learn.
  // Shaped like the board the controller talks to: exporting is the only thing
  // asked of it here, but selecting reaches for the rest.
  c.root.activeBoard = { exported: [], exportPng(path) { this.exported.push(path) },
                         repaintLinks() {}, repaintGrid() {}, focusKeys() {} }
  c.root.selectOnly(-1)
  c.root.markedIds = []
  c.root.exportPng('/tmp/whole.png')
  assert.equal(c.root.pngCropped, false, 'nothing marked is the whole board')
  c.root.selectOnly(0)
  c.root.exportPng('/tmp/part.png')
  assert.equal(c.root.pngCropped, true, 'and a selection is a crop')
  assert.deepEqual(c.root.activeBoard.exported, ['/tmp/whole.png', '/tmp/part.png'],
    'and the board was asked for both pictures')

  // The line afterwards says both, because both could have been otherwise.
  assert.equal(S.exportNote('theme', false), 'full board, without controls')
  assert.equal(S.exportNote('light', true), 'what was marked, without controls, on white')
  assert.equal(S.exportNote('mono', false), 'full board, without controls, in black and white')
  for (const name of S.EXPORT_PALETTE_NAMES)
    assert.ok(S.exportNote(name, false).indexOf('full board') === 0, name + ' says what it was of')
}
console.log('ok — controller: what a picture is of, and what it is drawn in')

// A board opens at 100% with the top-left of what is on it just inside the
// window, clear of the header and the line under it. It used to put the world's
// origin at the window's corner, and the first row of a board sat under the
// header — which is what anyone saw who opened one of the example boards.
{
  const c = controller()
  const board = '{"version":5,"items":[{"id":1,"kind":"note","x":300,"y":-100,"w":220,"h":160,"text":"a"}],"links":[]}'
  // Loaded before any surface exists, as the last board is when the shell starts.
  c.session.frameWhenLoaded = true
  c.session.loadBoard(board, false)
  assert.equal(c.root.zoom, 1)
  assert.equal(c.root.camX, 24 - 300, 'its left edge just inside the window')
  assert.equal(c.root.camY, 24 + 100, 'and its top, with no header to measure yet')
  assert.equal(c.root.framePending, true, 'so it is framed again when a surface arrives')

  // The surface arrives and says where its chrome ends.
  c.root.activeBoard = { canvasTop: 120, repaintGrid() {}, repaintLinks() {}, focusKeys() {}, probeImage() {} }
  c.root.resetView()
  assert.equal(c.root.camY, 120 + 24 + 100, 'below the header and the line under it')
  assert.equal(c.root.framePending, false, 'and only the once')

  // A reload because the file changed under the open board leaves the view be.
  c.root.camX = 5
  c.root.camY = 7
  c.session.loadBoard(board, false)
  assert.deepEqual([c.root.camX, c.root.camY], [5, 7], 'a reload does not move the view')

  // A board with nothing on it: its origin, just inside.
  c.session.frameWhenLoaded = true
  c.session.loadBoard('{"version":5,"items":[],"links":[]}', false)
  assert.deepEqual([c.root.camX, c.root.camY], [24, 120 + 24])
}
console.log('ok — controller: a board opens clear of the header, and a reload stays put')

{
  // state.json is the plugin's own, but a hand or a half-finished write can
  // leave it saying anything. Its numbers are held to the ranges the bar's
  // are, and those are the manifest's: an autosave of 0 wrote the whole board
  // on every keystroke, and a step of 0 moved nothing.
  const c = controller()
  const w = c.workspace
  w.applyState(JSON.stringify({ autosaveMs: 0, step: 100000 }))
  assert.deepEqual([w.autosaveMs, w.step], [100, 200], 'held to the bottom and the top')
  w.applyState(JSON.stringify({ autosaveMs: -5, step: -1 }))
  assert.deepEqual([w.autosaveMs, w.step], [100, 5])
  w.applyState(JSON.stringify({ autosaveMs: 900, step: 25 }))
  assert.deepEqual([w.autosaveMs, w.step], [900, 25], 'and taken as they are inside them')
  w.applyState('{"autosaveMs":"fast","step":null}')
  assert.deepEqual([w.autosaveMs, w.step], [900, 25], 'what is not a number leaves them alone')
  w.applyPayload(JSON.stringify({ settings: { autosaveMs: 1e9, step: 3 } }))
  assert.deepEqual([w.autosaveMs, w.step], [5000, 5], 'the bar the same way')
  const schema = require('../manifest.json').barWidget.schema
  for (const key of ['autosaveMs', 'step']) {
    const field = schema.find(f => f.key === key)
    assert.deepEqual(c.store.SETTING_RANGES[key], [field.min, field.max], key + ': the ranges the manifest gives the bar')
  }
  console.log('ok — controller: settings from state.json are held to the bar\'s ranges')
}

{
  const c = controller()
  c.workspace.applyState('{"showGrid":false}')
  assert.equal(c.root.showGrid, false, 'an existing plain background stays plain')
  assert.equal(c.root.canvasPattern, 'Dots', 'old state keeps the default pattern')
  for (const canvasPattern of ['Dots', 'Grid', 'Ruled']) {
    c.workspace.applyPayload(JSON.stringify({settings: {showGrid: true, canvasPattern}}))
    c.workspace.writeState()
    const saved = c.states.at(-1)
    assert.equal(JSON.parse(saved).canvasPattern, canvasPattern)
    const reopened = controller()
    reopened.workspace.applyState(saved)
    assert.equal(reopened.root.canvasPattern, canvasPattern, 'keyboard opening retains the bar preference')
    assert.equal(reopened.root.showGrid, true)
  }
  for (const canvasPattern of ['unknown', '', null, 42, {}]) {
    c.workspace.applyPayload(JSON.stringify({settings: {canvasPattern}}))
    c.workspace.applyState(JSON.stringify({canvasPattern}))
    assert.equal(c.root.canvasPattern, 'Ruled', 'invalid settings preserve the last valid pattern')
  }
}
console.log('ok — controller: canvas pattern settings, old state and persistence')

{
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  c.root.toggleMenu()
  c.root.runMenu(c.store.menuIndex('background'))
  assert.equal(c.root.menuVisible, false)
  assert.equal(c.root.paletteVisible, true)
  assert.equal(c.root.paletteGroup, 'canvas', 'the canvas family, pattern and colour')
  assert.deepEqual(Array.from(c.root.paletteMatches, entry => entry.arg),
    ['Dots', 'Grid', 'Ruled', 'Plain', 'Theme', 'Lighter', 'Darker', 'Paper', 'Ink'])
  for (const pattern of ['Grid', 'Ruled', 'Plain', 'Dots']) {
    c.root.chooseCanvasBackground()
    c.root.paletteIndex = c.root.paletteMatches.findIndex(entry => entry.arg === pattern)
    c.root.runPaletteChoice()
    assert.equal(c.root.paletteVisible, false)
    const reopened = controller()
    reopened.workspace.applyState(c.states.at(-1))
    // Bar opening used to silently undo a choice by sending its defaults.
    reopened.workspace.applyPayload('{"settings":{"showGrid":true,"canvasPattern":"Dots"}}')
    assert.equal(reopened.root.showGrid, pattern !== 'Plain')
    if (pattern !== 'Plain') assert.equal(reopened.root.canvasPattern, pattern)
    reopened.root.chooseCanvasBackground()
    assert.equal(reopened.root.paletteMatches[reopened.root.paletteIndex].arg, pattern)
  }
  c.session.damaged = true
  c.root.runCommand('Canvas pattern: Plain')
  assert.equal(c.root.showGrid, false, 'appearance works on read-only boards')
  assert.equal(c.writes.length, 0, 'appearance never writes the board')
  assert.equal(c.doc.undoStack.length, 0, 'appearance never consumes board undo')
  const savedCount = c.states.length
  c.root.setCanvasBackground('invalid')
  assert.equal(c.states.length, savedCount)
}
console.log('ok — controller: in-board background choice survives bar opening and reload')

{
  // The canvas colour: a setting like the pattern, remembered, never part of
  // a board, and nothing a read-only board refuses.
  const c = controller()
  c.session.loadBoard('{"version":5,"items":[]}', false)
  assert.equal(c.workspace.canvasColour, 'Theme')
  c.root.chooseCanvasBackground()
  c.root.paletteIndex = c.root.paletteMatches.findIndex(entry => entry.name === 'Canvas colour: Paper')
  c.root.runPaletteChoice()
  assert.equal(c.root.paletteVisible, false)
  assert.equal(c.workspace.canvasColour, 'Paper')
  assert.match(c.root.statusText, /Canvas colour: Paper/)
  assert.equal(JSON.parse(c.states.at(-1)).canvasColour, 'Paper')
  const reopened = controller()
  reopened.workspace.applyState(c.states.at(-1))
  reopened.workspace.applyPayload('{"settings":{"showGrid":true,"canvasPattern":"Dots"}}')
  assert.equal(reopened.workspace.canvasColour, 'Paper', 'kept across a restart and the bar opening it')
  for (const colour of ['unknown', '', null, 42, 'paper']) {
    reopened.workspace.applyState(JSON.stringify({ canvasColour: colour }))
    assert.equal(reopened.workspace.canvasColour, 'Paper', 'a colour this does not know changes nothing')
  }
  const saved = c.states.length
  c.root.setCanvasColour('Purple')
  assert.equal(c.workspace.canvasColour, 'Paper')
  assert.equal(c.states.length, saved, 'and is not written down')
  c.session.damaged = true
  c.root.runCommand('Canvas colour: Ink')
  assert.equal(c.workspace.canvasColour, 'Ink', 'appearance works on read-only boards')
  assert.equal(c.writes.length, 0, 'and never writes the board')
  assert.equal(c.doc.undoStack.length, 0, 'or takes an undo step')
}
console.log('ok — controller: the canvas colour is a remembered setting, not part of a board')

{
  const c = controller()
  c.root.addItem('note', 0, 0)
  c.root.addItem('ellipse', 300, 0)
  c.root.markedIds = [c.items.get(0).iid, c.items.get(1).iid]
  c.root.beginSelectionActions()
  c.root.paletteIndex = c.root.paletteMatches.findIndex(m => m.opens === 'texture')
  assert.ok(c.root.paletteIndex >= 0)
  c.root.runPaletteChoice()
  assert.equal(c.root.paletteGroup, 'texture')
  assert.equal(c.root.paletteMatches.length, 5)
  c.root.paletteIndex = c.root.paletteMatches.findIndex(m => m.arg === 'grid')
  c.root.runPaletteChoice()
  assert.equal(c.items.get(0).itexture, 'grid')
  assert.equal(c.items.get(1).itexture, 'grid')
  const count = c.doc.undoStack.length
  c.root.setTexture('grid')
  assert.equal(c.doc.undoStack.length, count, 'no redundant undo')
  c.root.undo()
  assert.equal(c.items.get(0).itexture, 'plain')
  c.root.redo()
  c.root.duplicateTargets()
  assert.equal(c.items.get(c.items.count - 1).itexture, 'grid')
  c.root.selectedIndex = 0
  c.root.markedIds = []
  c.items.setProperty(0, 'kind', 'image')
  c.root.setTexture('dots')
  assert.equal(c.items.get(0).itexture, 'grid', 'image ignored')
  c.items.setProperty(0, 'kind', 'note')
  c.items.setProperty(0, 'ipinned', true)
  c.root.setTexture('hatch')
  assert.equal(c.items.get(0).itexture, 'hatch')
  c.session.damaged = true
  c.root.setTexture('dots')
  assert.equal(c.items.get(0).itexture, 'hatch', 'read-only board unchanged')
  console.log('ok — controller: texture group, multi-selection, undo, copy and read-only')
}
{
  // The writer's answer to the helper refusing a board too large to read back:
  // the real handler from BoardPersistence.qml, run against a stand-in. The
  // session then keeps the edits on screen and says why they are not saved.
  const fs = require('fs')
  const path = require('path')
  const vm = require('vm')
  const source = fs.readFileSync(path.join(__dirname, '..', 'BoardPersistence.qml'), 'utf8')
  const body = source.match(/id: commit\n[\s\S]*?onExited: function\s*\(code\) \{\n([\s\S]*?)^    }$/m)
  assert.ok(body, 'the commit handler is found')
  const said = []
  const persistence = { busy: true, target: '/boards/a.json', contents: 'x',
    t: (text, a) => loadStore().fillText(text, [a]),
    fail(message) { this.busy = false; said.push(['failed', message]) },
    stale() { said.push(['stale']) }, completed() { said.push(['completed']) } }
  const exited = vm.runInContext(`(function(code) {${body[1]}})`,
    vm.createContext({ persistence, committed: { text: '' }, Store: loadStore() }))
  exited(5)
  assert.deepEqual(said, [['failed', 'Board is larger than 32 MB, so it was not saved; shorten or remove a note']])
  assert.equal(persistence.busy, false)
  const c = controller()
  c.session.loadBoard(JSON.stringify({ version: 5, nextId: 2, items: [{ id: 1, kind: 'note', x: 0, y: 0, w: 100, h: 100, text: 'kept' }], links: [] }), false)
  c.session.failedSave(said[0][1])
  assert.match(c.session.saveError, /^Board is larger than 32 MB, so it was not saved; shorten or remove a note — ctrl\+s to retry$/)
  assert.equal(c.items.get(0).itext, 'kept', 'and what is on screen stays')
  // Less than one label's worth of room in the actual, pretty-printed file.
  // A double quote costs two bytes after JSON escaping. As for an oversized
  // note, the helper's refusal leaves the draft board intact for a retry.
  const near = controller()
  const items = Array.from({ length: 6 }, (_, i) =>
    ({ id: i + 1, kind: 'note', text: '', x: 0, y: 0, w: 100, h: 100 }))
  near.session.loadBoard(JSON.stringify({ version: 8, nextId: 7, items, links: [{ from: 1, to: 2 }] }), false)
  const limit = near.store.MAX_BOARD_BYTES
  const fill = '\u0001'.repeat(Math.floor((limit - Buffer.byteLength(near.doc.fileText()) - 90) / 6 / items.length))
  assert.ok(fill.length <= near.store.MAX_NOTE_LENGTH)
  for (let i = 0; i < items.length; i++) near.items.setProperty(i, 'itext', fill)
  near.session.lastSavedText = near.doc.fileText()
  assert.ok(Buffer.byteLength(near.session.lastSavedText) < limit)
  near.root.selectLink(1, 2)
  near.root.beginLinkEdit()
  near.root.commitLinkEdit('"'.repeat(64))
  assert.ok(Buffer.byteLength(near.writes.at(-1).text) > limit)
  near.persistence.busy = false
  near.session.failedSave(said[0][1])
  assert.ok(near.session.saveError.includes('32 MB'))
  assert.equal(near.root.selectedLink.label, '"'.repeat(64))
  near.root.beginLinkEdit()
  near.root.commitLinkEdit('ok')
  assert.ok(Buffer.byteLength(near.writes.at(-1).text) < limit)
  near.complete()
  assert.equal(near.session.saveError, '')
  assert.ok(near.session.lastSavedText.includes('"label": "ok"'))
  console.log('ok — controller: a board too large to read back is not written, and says so')
}
{
  // Qt reads every byte of a picture it draws, in the shell, so no picture is
  // drawn before the file behind it has been checked, however it came to be in
  // the folder: one copied or synced in, or one that landed before there was a
  // check, is held to what a picture landing now is held to.
  const c = controller()
  const ws = c.workspace
  assert.equal(c.root.imagePath('photo.png'), '', 'not before it is checked')
  assert.equal(c.root.pictureState('photo.png'), 'waiting')
  assert.equal(c.pictureCheck.running, false, 'asked in a binding, sent on the next turn')
  c.root.imagePath('photo.png')
  c.root.imagePath('bomb.png')
  c.runLater()
  assert.equal(c.pictureCheck.running, true)
  assert.deepEqual(Array.from(c.pictureCheck.command), ['bash', '/BoardFiles.sh', 'checkimages', '/data/images'])
  assert.equal(c.pictureCheck.input, 'photo.png\t\nbomb.png\t\n', 'each asked once, with nothing known of it yet')
  assert.equal(c.pictureCheck.stdinEnabled, true, 'down the pipe')
  c.finishPictures(0, 'photo.png\tok\t10|20|30\nbomb.png\t9\t40|50|60\n')
  assert.equal(c.root.imagePath('photo.png'), 'file:///data/images/photo.png', 'found fit, it is drawn')
  assert.equal(c.root.pictureState('photo.png'), '')
  assert.equal(c.root.imagePath('bomb.png'), '', 'refused, it is not')
  assert.equal(c.root.pictureState('bomb.png'), 'carries compressed text', 'and says why')
  assert.equal(c.root.imagePath('../escape.png'), '', 'a name no board would write is never even asked about')
  assert.equal(c.root.pictureState('../escape.png'), 'missing')

  // A board read from disk has what it draws checked again, with the
  // revision each was found fit at, so one unchanged costs a stat; until it
  // is answered, nothing of it is drawn.
  const board = JSON.stringify({ version: 5, nextId: 3, links: [], items: [
    { id: 1, kind: 'image', x: 0, y: 0, w: 100, h: 100, src: 'photo.png' },
    { id: 2, kind: 'image', x: 0, y: 0, w: 100, h: 100, src: 'photo.png' }] })
  c.session.loadBoard(board, false)
  assert.equal(c.root.imagePath('photo.png'), '', 'not while it is checked again')
  c.runLater()
  assert.equal(c.pictureCheck.input, 'photo.png\t10|20|30\n', 'once, with the revision it was found fit at')
  c.finishPictures(0, 'photo.png\t9\t11|20|31\n')
  assert.equal(c.root.pictureState('photo.png'), 'carries compressed text', 'a file changed under its name is refused')
  c.session.loadBoard(board, false)
  c.runLater()
  assert.equal(c.pictureCheck.input, 'photo.png\t\n', 'and one refused is checked from the start')

  // An answer that did not come is not a picture to draw, and nor is one from
  // a check that failed part way, whatever it printed first.
  c.finishPictures(1, 'photo.png\tok\t1|1|1|1\n')
  assert.equal(c.root.pictureState('photo.png'), 'could not be checked')
  c.root.imagePath('a.png'); c.root.imagePath('b.png')
  c.runLater()
  c.finishPictures(0, 'a.png\tok\t1|1|1\n')
  assert.equal(c.root.pictureState('a.png'), '')
  assert.equal(c.root.pictureState('b.png'), 'could not be checked', 'nor is one the helper left out')

  // A few at a time, so a board full of pictures fills in rather than waits;
  // what is asked while a check runs goes with the next.
  for (let i = 0; i < 40; i++) c.root.imagePath(`p${i}.png`)
  c.runLater()
  assert.equal(c.pictureCheck.input.split('\n').length - 1, ws.pictureBatch)
  c.root.imagePath('late.png')
  c.runLater()
  assert.equal(c.pictureCheck.input.split('\n').length - 1, ws.pictureBatch, 'one check at a time')
  c.finishPictures(0, Array.from({ length: 32 }, (_, i) => `p${i}.png\tok\t${i}|0|0\n`).join(''))
  assert.equal(c.pictureCheck.running, true, 'the rest go as soon as it is done')
  assert.equal(c.pictureCheck.input, Array.from({ length: 8 }, (_, i) => `p${i + 32}.png\t\n`).join('') + 'late.png\t\n')
  assert.equal(c.root.imagePath('p3.png'), 'file:///data/images/p3.png')
  assert.equal(c.root.pictureState('p35.png'), 'waiting')
  console.log('ok — controller: no picture is drawn before the file behind it is checked')
}

{
  // The folder check's three answers. 0 opens; 4 (private, but holding
  // something that is not this user's) opens too and says so once the board
  // is up; 3 and 127 open nothing and say what to repair.
  const opened = code => {
    const c = controller(), w = c.workspace
    w.storageReady = false; w.stateReady = false; w.startupError = ''
    const flashed = []
    w.activePane.flash = text => flashed.push(text)
    w.storageChecked(code)
    if (w.storageReady) w.applyState('')
    return { w, flashed }
  }
  const clean = opened(0)
  assert.equal(clean.w.storageReady, true)
  assert.deepEqual(clean.flashed, [], 'nothing to say when the folders are clean')
  const foreign = opened(4)
  assert.equal(foreign.w.storageReady, true, 'a file of another user does not lock the owner out')
  assert.equal(foreign.w.startupError, '')
  assert.equal(foreign.flashed.length, 1)
  assert.match(foreign.flashed[0], /another user.*still private/, 'and the board says so')
  for (const code of [3, 127]) {
    const blocked = opened(code)
    assert.equal(blocked.w.storageReady, false, code + ': folders that are not private open nothing')
    assert.notEqual(blocked.w.startupError, '', code + ': and say what to repair')
  }
  // Settings that could not be read are not replaced by the defaults.
  {
    const c = controller(), w = c.workspace, flashed = []
    w.activePane.flash = text => flashed.push(text)
    w.stateUnread = true
    w.applyState('')
    const before = c.states.length
    w.writeState()
    assert.equal(c.states.length, before)
    assert.match(flashed.join(), /state\.json.*left as it is/)
  }
  console.log('ok — controller: a foreign file warns, folders that cannot be private block')
}
{
  // A board's earlier versions. The helper keeps them and puts one back
  // (tests/versions-files.py); what is held here is what the board asks of it
  // and what it does with the answers.
  const c = controller()
  const h = c.of(c.doc)
  const here = c.doc.currentBoard
  const note = (id, text) => ({ id, kind: 'note', x: id * 10, y: 0, w: 220, h: 160, tint: 'foreground', text, pinned: false, src: '' })
  const board = texts => JSON.stringify({ kind: 'omarchyform.board', version: 5, nextId: texts.length + 1,
    items: texts.map((text, i) => note(i + 1, text)), links: [] })
  c.session.loadBoard(board(['as it is']), false)
  c.session.revision = 'rev-read'

  // Every save says where the board's versions are kept, and leaves it to the
  // helper whether this one is far enough from the last to keep.
  c.root.addItem('note', 300, 0)
  c.root.save(true)
  const write = c.writes[c.writes.length - 1]
  assert.equal(write.versions, '/versions/v1/' + here)
  assert.equal(write.versionsRoot, '/versions')
  assert.equal(write.keepAlways, false)
  c.complete()

  // Opening the family asks the helper, and until it answers the list is
  // empty and says it is looking.
  c.root.beginPalette('all')
  c.root.openGroup('versions')
  assert.equal(c.root.paletteGroup, 'versions')
  assert.deepEqual(Array.from(h.versionList.command.slice(-3)), ['versions', '/versions/v1/' + here, '/versions'])
  assert.equal(h.versionList.running, true)
  assert.deepEqual(Array.from(c.root.paletteMatches), [])
  const stamp = at => new Date(at).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15) + '.json'
  const recent = stamp(Date.now() - 30 * 60000), older = stamp(Date.now() - 26 * 3600000)
  h.versionList.running = false
  c.session.listedVersions(here, 0, `${recent}\t120\n${older}\t99\nnot-a-version\t5\n`)
  assert.deepEqual(Array.from(c.root.paletteMatches.map(m => m.arg)), [recent, older], 'newest first, and only what is a version')
  assert.match(c.root.paletteMatches[0].name, /^(Today|Yesterday) \d\d:\d\d$/)

  // Choosing one asks the helper to put it back, onto the revision in hand
  // and nothing else, with the board as it is kept first.
  c.root.paletteIndex = 1
  c.root.runPaletteChoice()
  assert.equal(c.root.paletteVisible, false)
  assert.equal(h.versionSwap.running, true)
  assert.equal(c.doc.canEdit, false)
  assert.equal(c.library.boardSettled, false, 'a version restore blocks rename')
  c.session.openBoard('too-soon.json')
  assert.equal(c.doc.currentBoard, here, 'a version restore keeps its document')
  assert.deepEqual(Array.from(h.versionSwap.command.slice(-10)), ['restore', '/boards/' + here, '/versions/v1/' + here, older,
    c.workspace.backupPathFor(here), c.workspace.lockPathFor(here), c.session.revision,
    '/boards', '/backups', '/versions'])
  assert.equal(c.writes.length, 1, 'nothing was unsaved, so nothing more was written first')

  // The helper has swapped the file. The board reads it the way it reads any
  // change on disk, and says where it went back to and that nothing is lost.
  h.versionSwap.running = false
  c.session.diskText = board(['as it was'])
  c.root.statusText = ''
  c.session.swappedVersion(here, h.versionSwap.label, 0)
  assert.equal(c.items.count, 1)
  assert.equal(c.items.get(0).itext, 'as it was')
  assert.match(c.root.statusText, /^Went back to (Today|Yesterday|\w{3} \d+ \w{3}) \d\d:\d\d · the board as it was is in Earlier versions too$/)
  assert.equal(c.session.restoredTo, '', 'said once')
  assert.equal(c.session.revision, 'rev-fresh')
  assert.equal(c.root.canEdit, true)
  c.session.diskText = c.session.lastSavedText
  c.session.diskRevision = 'new-inode'
  c.session.swappedVersion(here, 'Today 11:00', 0)
  assert.equal(c.session.revision, 'new-inode', 'an identical restore adopts its new revision')
  assert.equal(c.session.restoredTo, '', 'the next external edit cannot be labeled a restore')
  // A change on disk after that is only a change on disk.
  c.session.diskText = board(['from the command line'])
  c.session.externalWrite()
  assert.equal(c.root.statusText, 'Board changed on disk; reloaded')

  // Something typed and not yet written is written first, and going back
  // waits for that write rather than racing it.
  c.root.addItem('note', 300, 0)
  c.root.restoreVersion(recent)
  assert.equal(c.persistence.busy, true, 'what was on screen is being written')
  assert.equal(h.versionSwap.running, false)
  assert.equal(c.session.pendingRestore, recent)
  c.complete()
  assert.equal(c.session.pendingRestore, '')
  assert.equal(h.versionSwap.running, true, 'and then the helper is asked')
  assert.equal(h.versionSwap.command[h.versionSwap.command.length - 4], c.session.revision, 'onto the revision that write made')

  // Edits made while the helper was at it are not lost to the version it put
  // back: the two are a conflict, asked about like any other.
  h.versionSwap.running = false
  c.root.addItem('note', 600, 0)
  c.session.diskText = board(['as it was'])
  c.session.swappedVersion(here, h.versionSwap.label, 0)
  assert.equal(c.session.conflict, true)
  assert.equal(c.session.restoredTo, '', 'and the reload that follows the choice says nothing of going back')
  assert.equal(c.items.count, 3, 'what was typed is still on screen')

  // While two versions exist nothing more is put back.
  h.versionSwap.command = null
  c.root.restoreVersion(recent)
  assert.equal(h.versionSwap.command, null)
  assert.match(c.root.statusText, /Two versions of this board exist/)
  c.session.clearConflict()

  // A write that fails does not go on to replace the board.
  c.session.loadBoard(board(['clean again']), false)
  c.session.revision = 'rev-clean'
  c.root.addItem('note', 300, 0)
  c.root.restoreVersion(recent)
  assert.equal(c.session.pendingRestore, recent)
  c.persistence.busy = false
  c.session.failedSave('Could not replace the board; the version on disk is untouched')
  assert.equal(c.session.pendingRestore, '')
  assert.equal(h.versionSwap.command, null)
  c.root.restoreVersion(recent)
  assert.equal(h.versionSwap.command, null, 'nor while that failure stands')
  c.session.saveError = ''

  // What the helper refuses is said, and the board is as it was.
  c.session.loadBoard(board(['clean again']), false)
  for (const [code, said] of [[7, /changed on disk first/], [8, /no longer there/], [5, /is larger than 32 MB/],
    [6, /open for writing/], [10, /file lease/], [11, /keep an earlier version/], [3, /Could not go back/]]) {
    c.root.statusText = ''
    c.session.diskText = board(['clean again'])
    c.session.swappedVersion(here, 'Today 10:00', code)
    assert.match(c.root.statusText, said)
    assert.equal(c.items.get(0).itext, 'clean again')
  }
  c.session.swappedVersion(here, 'Today 10:00', 12, '/boards/.omarchyform-12345678')
  assert.equal(c.doc.diskChanged, true, 'a visible but unsynced restore cannot silently resume autosave')
  assert.match(c.library.recoveryMessage, /sync failed.*12345678/)
  c.session.clearConflict()
  c.session.swappedVersion(here, 'Today 10:00', 9, '/backups/board.conflict-42')
  assert.equal(c.doc.diskChanged, true, 'a failed rollback cannot silently resume autosave either')
  assert.match(c.library.recoveryMessage, /Restore interrupted.*conflict-42/)
  c.session.clearConflict()
  c.session.swappedVersion(here, 'Today 10:00', 7, 'revision\n/backups/board.conflict-43')
  assert.match(c.root.statusText, /Restore interrupted.*conflict-43/, 'do not overwrite the recovery notice')
  // A file that is not a board is what going back is most needed for. Nothing
  // of it is on screen, so nothing there is a second version of it.
  {
    const d = controller(), back = board(['whole again'])
    d.session.loadBoard('{broken', false)
    d.session.swappedVersion(d.doc.currentBoard, 'Today 10:00', 9, '/backups/board.conflict-44')
    assert.equal(d.doc.diskChanged, false, 'no choice to be stuck on')
    assert.match(d.library.recoveryMessage, /conflict-44/)
    assert.match(d.root.statusText, /conflict-44/)
    d.session.checkedPath = ''
    d.session.diskText = back
    d.session.swappedVersion(d.doc.currentBoard, 'Today 10:00', 0)
    assert.equal(d.doc.diskChanged, false)
    assert.equal(d.items.get(0).itext, 'whole again')
    assert.equal(d.root.canEdit, true)
    assert.equal(d.session.checkedPath, d.session.wantedPath, 'and it is watched from then on')
  }
  // Only a name the helper could have listed is ever sent back to it.
  h.versionSwap.command = null
  for (const name of ['../../boards/other.json', '20261301-000000.json', '', undefined]) c.root.restoreVersion(name)
  assert.equal(h.versionSwap.command, null)
  // A board that is read-only has versions to look at and none to go back to.
  c.session.loadBoard('{broken', false)
  c.root.beginPalette('all')
  c.root.openGroup('versions')
  h.versionList.running = false
  c.session.listedVersions(here, 0, `${recent}\t120\n`)
  c.root.runPaletteChoice()
  assert.equal(h.versionSwap.command, null)
  assert.match(c.root.statusText, /Earlier versions · this board is read-only/)

  // An answer for a board since left is not shown on the one arrived at: it
  // is asked for again.
  c.session.loadBoard(board(['here']), false)
  c.session.versions = [{ name: recent, bytes: 1, at: Date.now() }]
  c.doc.currentBoard = 'other.json'
  c.session.listedVersions(here, 0, `${recent}\t120\n`)
  assert.equal(h.versionList.running, true)
  assert.deepEqual(Array.from(h.versionList.command.slice(-2)), ['/versions/v1/other.json', '/versions'])
  assert.deepEqual(Array.from(c.session.versions), [])
  c.session.swappedVersion(here, 'Today 10:00', 0)
  assert.equal(c.session.restoredTo, '', 'nor is a swap that finished after leaving')
  console.log('ok — controller: earlier versions are listed, gone back to through the helper, and never over unsaved work')
}
{
  // A board's earlier versions go where the board goes: each move the library
  // asks of the helper says where they are and where they are to be, and
  // destroying a board for good names the versions that go with it.
  const tail = (proc, n) => Array.from(proc.command.slice(-n))
  let c = controller()
  c.library.trashIndexLoading = false
  c.library.entries = [{ path: 'work', dir: true }, { path: 'work/b.json', dir: false }]
  c.library.dir = 'work'
  c.library.index = 0
  c.root.flushSave = () => {}
  c.library.ask('rename', 'rename to:', 'b')
  c.library.input = 'plan'
  c.library.commitPrompt()
  assert.deepEqual(tail(c.libraryProcs.moveProc, 7), ['/boards', 'work/b.json', '/boards', 'work/plan.json',
    '/versions/v1/work/b.json', '/versions/v1/work/plan.json', '/versions'])

  // Into the trash, under the name the trash gives it, and back out again.
  c = controller()
  c.library.trashIndexLoading = false
  c.library.entries = [{ path: 'work', dir: true }, { path: 'work/b.json', dir: false }]
  c.library.dir = 'work'
  c.library.index = 0
  c.library.deleteCurrent()
  c.library.deleteCurrent()
  const binned = c.libraryProcs.trashProc.pendingEntry.file
  assert.deepEqual(tail(c.libraryProcs.trashProc, 7), ['/boards', 'work/b.json', '/trash', binned,
    '/versions/v1/work/b.json', '/versions/trash/' + binned, '/versions'])
  c = controller()
  c.library.trashIndexLoading = false
  c.library.trashEntries = [{ file: binned, path: 'work/b.json', dir: false, at: '20261113-120000' }]
  c.library.inTrash = true
  c.library.index = 0
  c.library.restoreCurrent()
  assert.deepEqual(tail(c.libraryProcs.restoreProc, 7), ['/trash', binned, '/boards', 'work/b.json',
    '/versions/trash/' + binned, '/versions/v1/work/b.json', '/versions'])
  c = controller()
  c.library.trashIndexLoading = false
  c.library.trashEntries = [{ file: binned, path: 'work/b.json', dir: false, at: '20261113-120000' }]
  c.library.inTrash = true
  c.library.index = 0
  c.library.deleteCurrent()
  c.library.deleteCurrent()
  assert.deepEqual(tail(c.libraryProcs.purgeProc, 4), ['/trash', binned, '/versions/trash/' + binned, '/versions'])

  // A library told of no versions folder moves boards as it always did.
  c = controller()
  c.library.versionsDir = ''
  c.library.trashIndexLoading = false
  c.library.entries = [{ path: 'b.json', dir: false }]
  c.library.index = 0
  c.root.flushSave = () => {}
  c.library.ask('rename', 'rename to:', 'b')
  c.library.input = 'plan'
  c.library.commitPrompt()
  assert.deepEqual(tail(c.libraryProcs.moveProc, 7), ['/boards', 'b.json', '/boards', 'plan.json', '', '', ''])
  console.log('ok — controller: a board\'s earlier versions are moved, binned, put back and destroyed with it')
}
{
  // Security sweep regressions: fail-closed peek, conflict-copy intervening
  // edits, reload clearing editIndex, and prototype-colliding picture names.
  const disk = text => JSON.stringify({ version: 5, nextId: 2, items: [{ id: 1, kind: 'note', x: 0, y: 0, w: 180, h: 140, text }], links: [] })
  for (const late of ['save', 'peek']) {
    const c = controller()
    c.session.loadBoard(disk('mine'), false)
    c.session.revision = 'rev-original'
    c.items.setProperty(0, 'itext', 'edited during rename')
    c.root.save()
    const old = c.writes[0]
    const from = c.doc.currentBoard
    c.library.openBoardMoved(from, 'renamed.json')
    c.persistence.busy = false
    if (late === 'save') c.session.staleSave(old.path, '')
    else c.session.diskPeeked(from, true, old.path, 0, '')
    assert.equal(c.writes.length, 2, 'retry the edit that raced the rename')
    assert.equal(c.writes[1].path, '/boards/renamed.json')
    assert.equal(c.writes[1].expected, 'rev-original')
    assert.match(c.writes[1].text, /edited during rename/)
  }
  // S-01 + red-team #1: helper failure on externalWrite or staleSave fails closed,
  // retains the previous revision so retries never overwrite unseen changes, and
  // keeps saving blocked across queued stale reconciliations.
  {
    const c = controller()
    c.session.loadBoard(disk('mine'), false)
    c.session.revision = 'rev-original'
    c.items.setProperty(0, 'itext', 'mine, unsaved')
    let reads = 0
    c.session.readDisk = () => { reads++; return disk('theirs') }
    c.session.diskCode = 3
    c.session.externalWrite()
    assert.equal(reads, 0, 'failed peek never falls back to reading')
    assert.equal(c.items.get(0).itext, 'mine, unsaved', 'local edits stay intact')
    assert.match(c.session.saveError, /local edits kept/)
    c.root.save()
    const write = c.writes[c.writes.length - 1]
    assert.equal(write.expected, 'rev-original')
    c.persistence.busy = false
    c.session.staleSave(write.path, 'rev-external')
    assert.equal(reads, 0, 'failed stale peek does not fall back either')
    assert.equal(c.items.get(0).itext, 'mine, unsaved')
    assert.equal(c.session.revision, 'rev-original', 'failed stale peek never adopts external revision')
    c.root.save()
    assert.equal(c.writes[c.writes.length - 1].expected, 'rev-original', 'retry still sends prior revision, not rev-external')
  }
  {
    // Queued stale peek behind an ordinary peek keeps saving blocked until reconciliation ends.
    const c = controller()
    c.session.loadBoard(disk('start'), false)
    c.session.revision = 'rev-original'
    c.session.deferPeek = true
    c.session.externalWrite()
    assert.equal(c.session.diskPeek.running, true)
    assert.equal(c.session.diskReading, false, 'ordinary watcher peek does not block edits')
    c.items.setProperty(0, 'itext', 'local')
    c.root.save()
    const w1 = c.writes[c.writes.length - 1]
    c.persistence.busy = false
    c.session.staleSave(w1.path, 'rev-external')
    assert.equal(c.session.diskReading, true, 'queued stale peek blocks saves immediately')
    assert.equal(c.session.canEdit, false)
    const countBefore = c.writes.length
    c.root.save()
    assert.equal(c.writes.length, countBefore, 'save refused while stale peek is queued')
    c.session.finishPeek(0, disk('start'))
    assert.equal(c.session.diskReading, true, 'stale peek is now active')
    c.session.finishPeek(0, disk('external other'))
    assert.equal(c.session.diskReading, false)
    assert.equal(c.session.conflict, true, 'queued stale peek detects unseen external edit')
    assert.equal(c.session.revision, 'rev-original')
  }
  // Red-team #2: missing board recreation preserves versions (freshCreate=false),
  // while a 0-byte file never matches empty sentinels.
  {
    const c = controller()
    c.session.loadBoard(disk('saved'), false)
    c.session.loadBoard(c.doc.fileText(), false)
    c.session.revision = 'rev-1'
    assert.equal(c.session.loadedText, '', 'normal load has empty loadedText sentinel')
    assert.equal(c.session.freshBoard, false)
    c.items.setProperty(0, 'itext', 'edited after delete')
    c.root.save()
    const w = c.writes[c.writes.length - 1]
    c.persistence.busy = false
    c.session.diskText = ''
    c.session.staleSave(w.path, '')
    const retry = c.writes[c.writes.length - 1]
    assert.equal(retry.expected, '', 'recreation expects nothing to have appeared meanwhile')
    assert.equal(retry.freshCreate, false, 'recreating an open board never requests fresh version wipe')
    assert.equal(c.session.conflict, false)

    // A 0-byte truncated file on disk has a non-empty revision and must raise conflict.
    const c2 = controller()
    c2.session.loadBoard(disk('saved'), false)
    c2.session.loadBoard(c2.doc.fileText(), false)
    assert.equal(c2.session.loadedText, '')
    c2.session.revision = 'rev-1'
    c2.items.setProperty(0, 'itext', 'edited')
    c2.root.save()
    const w2 = c2.writes[c2.writes.length - 1]
    c2.persistence.busy = false
    c2.session.diskText = ''
    c2.session.diskRevision = '0|42|2026-10-11 12:00:00'
    c2.session.staleSave(w2.path, '0|42|2026-10-11 12:00:00')
    assert.equal(c2.session.conflict, true, '0-byte file never matches empty loadedText sentinel')
    assert.equal(c2.session.revision, 'rev-1')
  }
  // Red-team sign-off #1: stale reconciliation adopts the revision peek actually read, not the rejected commit's revision.
  {
    const c = controller()
    c.session.loadBoard(disk('start'), false)
    const baseline = c.doc.fileText()
    c.session.loadBoard(baseline, false)
    c.session.revision = 'rev-orig'
    c.items.setProperty(0, 'itext', 'mine')
    c.root.save()
    const w = c.writes[c.writes.length - 1]
    c.persistence.busy = false
    c.session.diskText = baseline
    c.session.diskRevision = 'rev-B'
    c.session.staleSave(w.path, 'rev-A')
    assert.equal(c.session.conflict, false)
    assert.equal(c.session.revision, 'rev-B', 'adopted revision comes from peek descriptor, not rejected commit')
    assert.equal(c.writes[c.writes.length - 1].expected, 'rev-B', 'retry commit targets rev-B, never stale rev-A')
  }
  // Red-team sign-off #2: restoring back to a previously saved board is never ignored against stale persistence.contents.
  {
    const c = controller()
    c.session.loadBoard(disk('A'), false)
    const textA = c.doc.fileText()
    c.items.setProperty(0, 'itext', 'B')
    const textB = c.doc.fileText()
    c.root.save()
    c.complete() // saved B; persistence.contents holds B
    c.session.diskText = textA
    c.session.diskRevision = 'rev-A'
    c.session.externalWrite() // restored A on disk
    assert.equal(c.items.get(0).itext, 'A')
    c.session.diskText = textB
    c.session.diskRevision = 'rev-B'
    c.session.externalWrite() // restored B again without editing
    assert.equal(c.items.get(0).itext, 'B', 'restoring back to B is not masked by old persistence.contents')
  }
  // Red-team sign-off #6: deleting the last item and hitting a failed stale peek can still be retried with ctrl+s.
  {
    const c = controller()
    c.session.loadBoard(disk('only'), false)
    c.session.revision = 'rev-1'
    assert.equal(c.session.lastSavedCount, 1)
    c.root.selectedIndex = 0
    c.root.removeAt([0])
    assert.equal(c.items.count, 0)
    const w = c.writes[c.writes.length - 1]
    c.persistence.busy = false
    c.session.diskCode = 3
    c.session.staleSave(w.path, 'rev-ext')
    assert.match(c.session.saveError, /local edits kept/)
    assert.equal(c.session.lastSavedCount, 1)
    c.session.diskCode = null
    const beforeRetry = c.writes.length
    c.root.flushSave()
    assert.equal(c.writes.length, beforeRetry + 1, 'ctrl+s retries deliberate empty-board save after failure')
    assert.equal(JSON.parse(c.writes[c.writes.length - 1].text).items.length, 0)
  }
  // Red-team #3: async board switch during a pointer gesture settles the gesture and flushes accepted edits first.
  {
    const c = controller()
    c.session.loadBoard(disk('one'), false)
    c.root.addItem('note', 100, 0) // starts first save (2 items)
    c.root.addItem('note', 200, 0) // 3rd item queued while first save is busy
    c.root.beginPointerEdit()
    c.items.setProperty(0, 'ix', 999)
    c.complete() // first save completes while pointerOwner blocks follow-up write
    assert.equal(c.writes.length, 1, 'pointer gesture held off follow-up save')
    c.root.openBoard('b.json')
    assert.equal(c.root.currentBoard, 'a.json', 'switch waits for accepted edits to flush')
    assert.equal(c.doc.pointerOwner, null, 'pointer gesture was settled before flushing')
    assert.equal(c.writes.length, 2, 'follow-up save flushed all accepted edits')
    assert.equal(JSON.parse(c.writes[1].text).items.length, 3, 'all 3 accepted items persisted before switch')
    assert.equal(JSON.parse(c.writes[1].text).items[0].x, 0, 'uncommitted drag reverted cleanly')
    c.complete()
    assert.equal(c.root.currentBoard, 'b.json', 'switch completes after flush succeeds')
  }
  // Red-team #5: stale reconciliation with disk === mine drains pendingBoard,
  // and pendingRestore is cleared on conflict so it never replays on a later save.
  {
    const c = controller()
    c.session.loadBoard(disk('one'), false)
    c.session.revision = 'rev-1'
    c.items.setProperty(0, 'itext', 'two')
    c.root.save()
    c.root.openBoard('b.json')
    assert.ok(c.session.pendingBoard, 'switch waits on busy save')
    const w = c.writes[c.writes.length - 1]
    c.persistence.busy = false
    c.session.diskText = c.doc.fileText()
    c.session.staleSave(w.path, 'rev-already-landed')
    assert.equal(c.session.pendingBoard, null, 'no-op stale reconciliation drains pendingBoard')
    assert.equal(c.root.currentBoard, 'b.json', 'board switch completed instead of stranding canEdit')
    c.session.loadBoard('', true)
    assert.equal(c.session.canEdit, true)

    const c2 = controller()
    c2.session.loadBoard(disk('one'), false)
    c2.session.revision = 'rev-1'
    c2.items.setProperty(0, 'itext', 'two')
    c2.root.save()
    c2.session.restoreVersion('20261113-120000.json')
    assert.equal(c2.session.pendingRestore, '20261113-120000.json')
    const w2 = c2.writes[c2.writes.length - 1]
    c2.persistence.busy = false
    c2.session.diskText = disk('theirs')
    c2.session.staleSave(w2.path, 'rev-external')
    assert.equal(c2.session.conflict, true)
    assert.equal(c2.session.pendingRestore, '', 'conflict cancels queued restore')
    c2.root.conflictUseDisk()
    c2.keep(0)
    c2.items.setProperty(0, 'itext', 'unrelated edit')
    c2.root.save()
    c2.complete()
    assert.equal(c2.of(c2.doc).versionSwap.running, false, 'cancelled restore never replays on a later save')
  }
  // S-06: edits made while a conflict copy is publishing are never overwritten by disk.
  {
    const c = controller()
    c.session.loadBoard(disk('start'), false)
    c.items.setProperty(0, 'itext', 'copied version')
    c.session.conflict = true
    const captured = c.doc.fileText()
    c.session.diskText = disk('disk version')
    // User edits again before the copy publication completes.
    c.items.setProperty(0, 'itext', 'newer local edit')
    c.session.keptAsCopy('a-mine.json', captured, c.doc.currentBoard)
    assert.equal(c.items.get(0).itext, 'newer local edit', 'intervening edits survive copy completion')
    assert.equal(c.session.conflict, true, 'conflict stays raised rather than silently adopting disk')
  }
  // S-07: reload (resetSelection(false)) clears an active note editor index.
  {
    const c = controller()
    c.session.loadBoard(disk('editing'), false)
    c.root.selectedIndex = 0
    c.root.editIndex = 0
    c.root.resetSelection(false)
    assert.equal(c.root.editIndex, -1, 'reload clears stale editIndex')
  }
  // S-10: valid picture names colliding with Object.prototype keys go through picture checks cleanly.
  {
    const c = controller()
    const names = ['toString', 'constructor', 'hasOwnProperty']
    for (const name of names)
      assert.equal(c.root.pictureState(name), 'waiting', name + ' starts waiting, not inherited function')
    c.runLater()
    c.finishPictures(0, names.map(name => `${name}\tok\t12|34|t\n`).join(''))
    for (const name of names) {
      assert.equal(c.root.pictureState(name), '', name + ' clears once verified')
      assert.equal(c.root.imagePath(name), 'file:///data/images/' + name)
    }
  }
  // 0.7.1 audit regressions: replaceDisk keeps a version, transient peek 7 retries,
  // pre-save watcher peek re-peeks instead of false conflict, peek while opening defers.
  {
    const c = controller()
    c.session.loadBoard(disk('baseline'), false)
    c.items.setProperty(0, 'itext', 'local')
    c.session.raiseConflict()
    c.session.replaceDisk()
    assert.equal(c.writes[c.writes.length - 1].keepAlways, true, 'replaceDisk always keeps replaced disk version')
  }
  {
    const c = controller()
    c.session.loadBoard(disk('one'), false)
    c.session.deferPeek = true
    c.session.externalWrite()
    assert.equal(c.session.diskPeek.running, true)
    c.session.finishPeek(7)
    assert.equal(c.session.saveError, '', 'transient exit 7 retries without saveError')
    assert.equal(c.session.diskPeek.running, true, 'retry peek started automatically')
    c.session.finishPeek(0, c.doc.fileText(), 'rev-ok')
    assert.equal(c.session.saveError, '', 'subsequent clean peek succeeds')
  }
  {
    const c = controller()
    const v1 = disk('v1')
    c.session.loadBoard(v1, false)
    c.session.deferPeek = true
    c.session.externalWrite()
    assert.equal(c.session.diskPeek.running, true)
    c.items.setProperty(0, 'itext', 'v2')
    c.root.save(true)
    c.complete()
    // The peek that started before the save now returns v1; it must re-peek instead of reloading v1.
    c.session.finishPeek(0, v1, 'rev-old')
    assert.equal(c.items.get(0).itext, 'v2', 'pre-save peek never reloads older bytes')
    assert.equal(c.session.conflict, false, 'nor raises a false conflict')
    assert.equal(c.session.diskPeek.running, true, 'a fresh peek was queued instead')
  }
  {
    const c = controller()
    c.session.loadBoard(disk('base'), false)
    c.session.filling = { serial: c.doc.loadSerial, raw: '', data: null, rows: [], at: 0 }
    c.session.boardLoaded = false
    c.session.changedWhileOpening = false
    c.session.diskPeeked(c.doc.currentBoard, false, '', 0, 'rev-new\n' + disk('updated'))
    assert.equal(c.session.changedWhileOpening, true, 'peek finishing while opening is deferred, never dropped')
  }
  console.log('ok — controller: fail-closed peek, conflict-copy edit guard, reload editor reset, prototype-safe pictures')
}

{
  // The file goes, or is emptied, under an open board. What is on screen is the
  // only copy: nothing writes it back unasked, and nothing lets it go.
  const S = loadStore()
  const disk = text => JSON.stringify({ version: 5, nextId: 2, items: [{ id: 1, kind: 'note', x: 0, y: 0, w: 220, h: 160, text }], links: [] })
  const open = () => {
    const c = controller()
    c.session.loadBoard(disk('mine'), false)
    c.session.revision = 'rev-1'
    c.session.lastSavedText = c.doc.fileText()
    return c
  }
  for (const [gone, revision] of [['', ''], ['', 'rev-empty']]) {
    const c = open()
    c.session.diskText = gone
    c.session.diskRevision = revision
    c.session.externalWrite()
    assert.equal(c.session.diskLost, true, 'the board is not called saved')
    assert.equal(c.writes.length, 0, 'nor written back by itself')
    assert.equal(c.items.get(0).itext, 'mine')
    c.root.saveNow()
    assert.equal(c.writes.length, 1, 'ctrl+s writes it')
    c.complete()
    assert.equal(c.session.diskLost, false)
  }
  {
    const c = open()
    c.session.diskText = ''
    c.session.diskRevision = ''
    c.session.externalWrite()
    c.root.openBoard('b.json')
    assert.equal(c.keepProc.running, true, 'leaving it files what was on screen')
    assert.equal(c.workspace.keepQueue[0].board, 'a.json')
    assert.equal(S.parseJson(c.workspace.keepQueue[0].text).items[0].text, 'mine')
  }
  {
    // A board whose file is not there is not made by being looked at.
    const c = controller()
    c.session.loadBoard('', true)
    assert.equal(c.session.boardLoaded, true)
    c.root.flushSave()
    c.root.openBoard('b.json')
    assert.equal(c.writes.length, 0)
    const made = controller()
    made.session.createWhenLoaded = true
    made.session.loadBoard('', true)
    assert.equal(made.writes.length, 1, 'a new one is')
    assert.equal(made.writes[0].freshCreate, true)
    const edited = controller()
    edited.session.loadBoard('', true)
    edited.root.addItem('note', 0, 0)
    edited.root.save()
    assert.equal(edited.writes.length, 1, 'and so is one with something put on it')
    assert.equal(edited.writes[0].freshCreate, false, 'which keeps the versions under its name')
    // Asked for, it is made as it is: saving it, renaming it, and making a
    // board of that name.
    for (const ask of [d => d.root.saveNow(), d => d.root.openBoard(d.doc.currentBoard, true),
      d => { d.library.promptEntry = { path: d.doc.currentBoard, dir: false }; d.library.aboutToRename() }]) {
      const d = controller()
      d.session.loadBoard('', true)
      ask(d)
      assert.equal(d.writes.length, 1, String(ask))
    }
    const beside = controller()
    beside.session.loadBoard('', true)
    beside.library.promptEntry = { path: 'other.json', dir: false }
    beside.library.aboutToRename()
    assert.equal(beside.writes.length, 0, 'renaming another board does not make this one')
  }
  console.log('ok — controller: a board gone from disk is said, kept and written only when asked')
}

{
  // The board is read again while someone types in it. The typing goes on in
  // the same note, and never turns into commands: letters are keys here, and
  // one of them deletes.
  const disk = (...texts) => JSON.stringify({ version: 5, nextId: 9, links: [], items: texts.map(([id, text]) =>
    ({ id, kind: 'note', x: id * 300, y: 0, w: 220, h: 160, text })) })
  const c = controller()
  c.session.loadBoard(disk([1, 'one'], [2, 'two']), false)
  c.root.selectedIndex = 1
  c.root.editSelected()
  c.session.loadBoard(disk([2, 'theirs'], [1, 'one']), false)
  assert.equal(c.root.editIndex, 0, 'the note being typed in, wherever it is now')
  // The caret goes back to where it was; Node.qml reads this as it opens.
  let caret = null
  const edit = c.root.editSelected
  c.root.editSelected = () => { caret = c.root.resumeCaret; edit() }
  c.root.caretAt = 2
  c.session.loadBoard(disk([1, 'one'], [2, 'two']), false)
  assert.equal(caret, 2)
  assert.equal(c.root.resumeCaret, -1, 'only for the one that comes back')
  // Not over the browser, and not for a board that was put away.
  c.library.showing = true
  c.session.loadBoard(disk([1, 'one'], [2, 'two']), false)
  assert.equal(c.root.editIndex, -1, 'the browser keeps the keyboard')
  c.library.showing = false
  for (const leave of ['closeView', 'back']) {
    c.root.selectedIndex = 1
    c.root.editSelected()
    c.root.resetSelection(false)
    assert.equal(c.root.resumeId, 2)
    c.root[leave]()
    c.root.resumeEditing()
    assert.equal(c.root.editIndex, -1, leave + ' while it is being read again ends the edit')
  }
  c.root.strayUntil = 0
  c.root.selectedIndex = 1
  c.root.editSelected()
  c.session.loadBoard(disk([2, 'theirs'], [1, 'one']), false)
  assert.equal(c.root.idAt(c.root.selectedIndex), 2)
  assert.equal(c.root.strayKey(), false)
  c.session.loadBoard(disk([1, 'one']), false)
  assert.equal(c.root.editIndex, -1, 'the note is gone')
  assert.equal(c.root.strayKey(), true, 'so what is still being typed is dropped')
  c.root.strayUntil = 0
  assert.equal(c.root.strayKey(), false, 'until it stops')
  console.log('ok — controller: a reload does not turn typing into commands')
}
