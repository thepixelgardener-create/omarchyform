// The workspace, its panes and their documents, run from their QML sources
// with delayed I/O completions. The controller every view reads is a pane,
// BoardPane.qml; what is on a board is its document, BoardDocument.qml, with
// a BoardSession each; settings, files and the layout are the workspace's,
// Omarchyform.qml. Each object's functions are compiled where its own id names
// it, and the members one forwards from another are getters here, as they are
// bindings there.
const assert = require('assert/strict')
const fs = require('fs')
const vm = require('vm')
const path = require('path')
const { loadStore, FakeModel } = require('./harness')

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
const sources = {
  pane: read('BoardPane.qml'), workspace: read('Omarchyform.qml'), document: read('BoardDocument.qml'),
  session: read('BoardSession.qml'), library: read('BoardLibrary.qml'), exchange: read('BoardExchange.qml')
}

function loadFunctions(target, qml, context) {
  for (const match of qml.matchAll(/^  function (\w+)\((.*?)\) \{\n([\s\S]*?)^  }/gm))
    target[match[1]] = vm.runInContext(`(function(${match[2]}) {${match[3]}})`, context)
  for (const match of qml.matchAll(/^  function (\w+)\((.*?)\) \{ (.*?) }$/gm))
    target[match[1]] = vm.runInContext(`(function(${match[2]}) {${match[3]}})`, context)
}

const forward = (target, from, keys) => {
  for (const key of keys) Object.defineProperty(target, key, { get: () => from()[key] })
}

// One open board: its models, its session and the writer under it. A write is
// held until the test completes or refuses it, the way a slow disk would.
function makeDocument(workspace, board, Store) {
  const items = new FakeModel(), links = new FakeModel()
  const doc = { workspace, items, links, nextId: 1, nextColor: 0, undoStack: [], redoStack: [],
    currentBoard: board, destroyed: false, editedBy: [],
    // The gesture state the QML declares, at the values it starts with.
    pointerOwner: null, loadSerial: 0,
    // No view builds anything here, so a board goes in as one slice.
    fillSliceMs: Infinity,
    // Connections in the QML: every pane on this board but the one that
    // edited follows the edit.
    edited(by) {
      doc.editedBy.push(by)
      for (const pane of workspace.panes) if (pane.doc === doc && pane !== by) pane.followEdit()
    },
    destroy() { doc.destroyed = true } }
  const session = { ctl: doc, boardLoaded: true, damaged: false, pendingBoard: null,
    lastSavedCount: 0, lastSavedText: '', loadedText: '', saveError: '', damageReason: '',
    // The conflict state the QML declares, mirrored here: an undeclared
    // property reads as undefined, which is not what a string property does.
    conflict: false, resolving: '', createWhenLoaded: false, freshBoard: false, emptyAllowed: false,
    revision: '', forceNextSave: false, saveSerial: 0, waitingSince: 0,
    filling: null, openedShare: 0, changedWhileOpening: false,
    versions: [], pendingRestore: '', restoredTo: '' }
  Object.defineProperty(session, 'opening', { get: () => session.filling !== null })
  // Mirror the ListModel and nextId signals that expire the untouched
  // document's snapshot. The Qt suite checks the real signals.
  for (const model of [items, links]) {
    for (const method of ['append', 'clear', 'remove', 'move', 'setProperty']) {
      const change = model[method].bind(model)
      model[method] = (...args) => { session.unchangedSinceLoad = false; return change(...args) }
    }
  }
  let nextId = doc.nextId
  Object.defineProperty(doc, 'nextId', {
    get: () => nextId,
    set(value) { if (nextId !== value) session.unchangedSinceLoad = false; nextId = value }
  })
  // The binding BoardSession.qml declares, term for term.
  Object.defineProperty(session, 'canEdit', {
    get: () => session.boardLoaded && !session.damaged && session.pendingBoard === null && !session.diskReading
  })
  const writes = []
  const persistence = { busy: false, contents: '',
    save(path, text, backup, root, backupRoot, lock, expected, versions, versionsRoot, keepAlways, freshCreate) {
      this.busy = true
      this.contents = text
      writes.push({ path, text, expected, versions, versionsRoot, keepAlways, freshCreate: freshCreate === true })
    } }
  // The two helper processes behind a board's earlier versions. A test
  // answers one by calling its onExited the way the QML's handler does.
  const screenKeep = { running: false, board: '', contents: '', command: null }
  const versionList = { running: false, again: false, board: '', command: null }
  const versionSwap = { running: false, board: '', label: '', command: null }
  Object.defineProperty(session, 'versionsLoading', { get: () => versionList.running })
  // The session's binding of the same name.
  Object.defineProperty(session, 'busy', { get: () => persistence.busy || session.diskReading })
  // What the document reads off its session, and off the workspace for it.
  forward(doc, () => session, ['boardLoaded', 'damaged', 'damageReason', 'saveError', 'pendingBoard',
    'opening', 'openedShare'])
  // The binding BoardDocument.qml declares.
  Object.defineProperty(doc, 'canEdit', { get: () => session.canEdit })
  Object.defineProperty(doc, 'diskChanged', { get: () => session.conflict })
  Object.defineProperty(doc, 'saving', { get: () => session.busy })
  Object.defineProperty(doc, 'waiting', { get: () => session.waitingSince !== 0 })
  Object.defineProperty(doc, 'boardPath', { get: () => '/boards/' + doc.currentBoard })
  Object.defineProperty(doc, 'boardTitle', { get: () => Store.displayName({ path: doc.currentBoard, dir: false }) })
  forward(doc, () => workspace, ['autosaveMs', 'stateReady', 'boardsDir', 'backupsDir', 'versionsDir', 'library'])
  forward(doc, () => session, ['versions', 'versionsLoading', 'diskLost', 'absent'])
  // Keep the real requestDisk, including the snapshot it takes before the
  // read. Only the helper's reply is supplied by the test.
  const diskRead = {
    get running() { return false },
    set running(start) {
      if (start) session.acceptDisk(this.board, this.localText, this.resolve, 'rev-fresh\n' + session.diskText)
    }
  }
  const diskPeek = { running: false, board: '', stale: false, path: '',
    peekSaveSerial: 0, retries: 0, again: false, againStale: '', command: null }
  const diskPeekBytes = { text: '' }
  let forcedDiskReading = false
  Object.defineProperty(session, 'diskReading', {
    get: () => forcedDiskReading || screenKeep.running || versionSwap.running || diskRead.running || (diskPeek.running && diskPeek.stale) || diskPeek.againStale !== '',
    set: value => { forcedDiskReading = value === true }
  })
  const context = vm.createContext({ doc, session, persistence, Store, versionList, versionSwap, screenKeep,
    diskRead, diskPeek, diskPeekBytes,
    itemModel: items, linkModel: links, Date, Qt: { callLater(f) { f() } },
    saveTimer: { running: false, stop() {}, restart() {} },
    // A slice left over waits here until a test runs it (session.fillMore).
    fillTimer: { running: false, stop() { this.running = false }, restart() { this.running = true } } })
  loadFunctions(doc, sources.document, context)
  // A signal is a function to call in QML; the harness's own stands in for it.
  doc.edited = doc.edited.bind(doc)
  loadFunctions(session, sources.session, context)
  const peekExitedMatch = sources.session.match(/id: diskPeek\n[\s\S]*?onExited: function\s*\(code\) \{\n([\s\S]*?)^    }$/m)
  const runPeekExited = vm.runInContext(`(function(code) {${peekExitedMatch[1]}})`, context)
  // Two of the session's functions reach for Processes. What they fetch is
  // what matters here, so they fetch it from the test instead.
  session.diskText = ''
  session.diskRevision = null
  session.readDisk = () => session.diskText
  // How big the helper says the file is (or a non-zero exit code to simulate a
  // helper failure or non-regular file): the text's length by default.
  session.diskBytes = null
  session.diskCode = null
  session.deferPeek = false
  session.diskPeek = diskPeek
  const realPeekDisk = session.peekDisk
  function answerPeek(code, payload) {
    diskPeek.running = false
    diskPeekBytes.text = payload === undefined ? '' : payload
    runPeekExited(code)
  }
  function formatPeek(raw, revision) {
    const rev = revision !== undefined && revision !== null ? revision : (raw === '' ? '' : 'rev-peek')
    return rev === '' && raw === '' ? '' : `${rev}\n${raw}`
  }
  session.finishPeek = (code, raw, revision) => {
    assert.equal(diskPeek.running, true, 'a peek is in flight')
    if (code === undefined) {
      if (session.diskCode !== null && session.diskCode !== 0) { answerPeek(session.diskCode, ''); return }
      const bytes = session.diskBytes === null ? session.diskText.length : session.diskBytes
      if (bytes > Store.MAX_BOARD_BYTES) { answerPeek(5, ''); return }
      const body = session.readDisk()
      answerPeek(0, formatPeek(body, session.diskRevision))
      return
    }
    answerPeek(code, code === 0 ? formatPeek(raw === undefined ? '' : raw, revision) : '')
  }
  session.peekDisk = (stale, path) => {
    realPeekDisk(stale, path)
    if (!session.deferPeek && diskPeek.running) session.finishPeek()
  }
  let revisions = 0
  return { doc, session, persistence, items, links, writes, versionList, versionSwap,
    // The helper filing what is on screen with the earlier versions, or not.
    keep(code) {
      assert.equal(screenKeep.running, true, 'the screen is being kept')
      assert.deepEqual(Array.from(screenKeep.command).slice(2), ['keep', '/versions/v1/' + doc.currentBoard, '/versions'])
      screenKeep.running = false
      session.keptScreen(screenKeep.board, screenKeep.contents, code)
    },
    complete() {
      const write = writes[writes.length - 1]
      persistence.busy = false
      session.savedBoard(write.path, write.text, 'rev-' + (++revisions))
    },
    // The helper refused the write: the file is no longer what this session
    // last saw. `disk` is what is there instead.
    refuse(disk) {
      const write = writes[writes.length - 1]
      persistence.busy = false
      session.diskText = disk
      session.staleSave(write.path, 'rev-external')
    } }
}

// One view, with the camera, selection and modes the QML pane starts with.
function makePane(workspace, exchange, Store) {
  const root = { workspace, doc: null, selectedIndex: -1, editIndex: -1, linkingFrom: -1, gluingFrom: -1, cursorId: -1,
    selectedLink: null, returnItemId: -1, editingLink: false,
    camX: 0, camY: 0, zoom: 1, activeBoard: null, markedIds: [], guides: [], showPinned: false, arranging: false,
    finding: false, findQuery: '', findCount: 0, imageQueue: [], leaving: false,
    menuVisible: false, zoomMenuVisible: false, menuIndex: 0, helpVisible: false,
    paletteVisible: false, paletteQuery: '', paletteIndex: 0, paletteRows: 9, paletteGroup: '',
    conflictVisible: false, conflictIndex: 0, paletteScope: 'all', imageBusy: false,
    statusText: '', failureText: '', failureKind: '', pendingFirstNote: '', pointerEdit: null, docSerial: 0, resumeId: -1, caretAt: 0, resumeCaret: -1, strayUntil: 0, strayMs: 700,
    worldStep: 40, minItemSize: 60, viewW: 1000, viewH: 700 }
  const empty = new FakeModel()
  // What the header says the board is: a binding in the QML, term for term.
  Object.defineProperty(root, 'boardState', { get: () => root.damaged ? 'Read only'
    : root.saveError !== '' ? 'Save failed'
    : root.diskChanged ? 'Changed on disk' : root.saving ? 'Saving…'
    : root.waiting ? 'Not saved yet' : 'Saved locally' })
  // What the pane reads off its document and the workspace.
  Object.defineProperty(root, 'items', { get: () => root.doc ? root.doc.items : empty })
  Object.defineProperty(root, 'links', { get: () => root.doc ? root.doc.links : empty })
  // onDocChanged in the QML.
  let shown = null
  Object.defineProperty(root, 'doc', {
    get: () => shown,
    set: value => {
      if (value === shown) return
      shown = value
      root.docSerial += 1
      root.clearLink()
    }
  })
  Object.defineProperty(root, 'nextId', { get: () => root.doc ? root.doc.nextId : 1 })
  for (const key of ['boardLoaded', 'damaged', 'diskChanged', 'saving', 'waiting'])
    Object.defineProperty(root, key, { get: () => !!root.doc && root.doc[key] })
  for (const key of ['damageReason', 'saveError', 'currentBoard', 'boardTitle'])
    Object.defineProperty(root, key, { get: () => root.doc ? root.doc[key] : '' })
  Object.defineProperty(root, 'pendingBoard', { get: () => root.doc ? root.doc.pendingBoard : null })
  Object.defineProperty(root, 'boardPath', { get: () => root.doc ? root.doc.boardPath : '' })
  // The harness has always read canEdit as the session's own answer: the
  // library and an export pausing it are tested where they happen.
  Object.defineProperty(root, 'canEdit', { get: () => !!root.doc && root.doc.canEdit && !root.leaving })
  // BoardPane.qml's binding of the same name.
  Object.defineProperty(root, 'opening', { get: () => root.doc !== null && root.doc.opening })
  forward(root, () => workspace, ['opened', 'stateReady', 'step', 'showGrid', 'canvasPattern', 'library',
    'dataDir', 'boardsDir', 'imagesDir', 'versionsDir', 'split'])
  Object.defineProperty(root, 'active', { get: () => workspace.activePane === root })
  Object.defineProperty(root, 'browsing', { get: () => root.active && workspace.library.showing })
  // Mirrors the QML binding of the same name: the harness loads functions, not
  // bindings, so a derived property has to be declared here.
  Object.defineProperty(root, 'findDimming', { get: () => root.finding && root.findQuery !== '' })
  Object.defineProperty(root, 'findNeedle', { get: () => root.findQuery.toLowerCase() })
  Object.defineProperty(root, 'paletteMatches', { get: () => !root.paletteVisible ? []
    : root.paletteGroup === 'versions' ? Store.versionChoices(root.doc.versions, root.paletteQuery, Date.now())
    : root.paletteGroup === 'connections' ? Store.filterConnections(
        Store.connectionChoices(root.items, root.links, root.idAt(root.selectedIndex), root.tv), root.paletteQuery)
    : Store.matchCommands(root.paletteQuery, root.paletteScope, root.paletteGroup, root.tv, root.selectedLink) })
  Object.defineProperty(root, 'exchangeBusy', { get: () => !!exchange.busy })
  // The binding the failure timer runs on, which the QML declares and this
  // harness would otherwise not have. Same shape as the original, so a change
  // to one shows up as a difference from the other.
  Object.defineProperty(root, 'failureVisible', { get: () =>
    Store.statusTier(root.statusState()) === 'failure' })
  // The binding the status line reads while a connector is being drawn.
  // The binding BoardPane.qml declares for glueOutcome, term for term.
  Object.defineProperty(root, 'glueOutcome', { get: () => {
    if (root.gluingFrom < 0 || !root.canEdit) return 'none'
    return Store.gluePlan(root.items, Store.indexOfId(root.items, root.gluingFrom), root.selectedIndex).outcome
  } })
  Object.defineProperty(root, 'linkOutcome', { get: () => {
    if (root.linkingFrom < 0 || !root.canEdit) return 'none'
    if (root.selectedIndex < 0 || root.selectedIndex >= root.items.count) return 'none'
    const n = root.items.get(root.selectedIndex)
    if (!n || n.ipinned) return 'none'
    return Store.linkAt(root.links, root.linkingFrom, n.iid).outcome
  } })
  Object.defineProperty(root, 'markedLookup', { get: () => {
    const lookup = {}
    for (const id of root.markedIds) lookup[id] = true
    return lookup
  } })
  // onSelectedIndexChanged, which the QML has and a plain field does not.
  let selected = -1
  Object.defineProperty(root, 'selectedIndex', {
    get: () => selected,
    set: value => { if (value === selected) return; selected = value; root.cursorId = root.idAt(value) }
  })
  const context = vm.createContext({ root, Store, Date,
    statusTimer: { restart() {} }, failureTimer: { restart() {} } })
  loadFunctions(root, sources.pane, context)
  return root
}

function controller() {
  // One copy of BoardStore for everything, so a test that changes a table in
  // it changes it for every object reading it, as the one import does in QML.
  const Store = loadStore()
  const workspace = { opened: true, stateReady: true, storageReady: true, storageNotice: '', adoptedNotice: '', startupError: '', windowMode: true, autosaveMs: 700, step: 40,
    showGrid: true, canvasPattern: 'Dots', canvasBackgroundChosen: false, canvasColour: 'Theme', startWindowed: true,
    boardsDir: '/boards', backupsDir: '/backups', versionsDir: '/versions', dataDir: '/data', imagesDir: '/data/images',
    locksDir: '/data/locks', helperScript: '/BoardFiles.sh', launchNewBoard: false, launchOpenPath: '',
    keepQueue: [], rescues: 0, copyingFor: null, documents: [], panes: [], layout: 'single', splitRatio: 0.5, pendingLeave: null,
    // The picture checks' properties, as Omarchyform.qml declares them.
    pictures: {}, pictureQueue: { names: [], revisions: {}, queued: false }, pictureBatch: 32 }
  Object.defineProperty(workspace, 'split', { get: () => workspace.layout !== 'single' })
  Object.defineProperty(workspace, 'imageBusy', { get: () => workspace.paneSlots.some(p => p.imageBusy) })
  const states = []
  // Stands in for BoardExchange, but for dropped files, which run from its
  // source: which board a picture lands on is decided in its queue. What the
  // controller hands it is kept as well, and the helper's copy of each file
  // waits until the test finishes it.
  const exchange = { imported: [], copied: [], copies: [], chosen: [], busy: false, dialogOpen: false,
    dropQueue: [], dropSeq: 0,
    // The file dialog belongs to the desktop; what the controller does with it
    // is ask for one, which is the part worth watching here.
    choose(action) { exchange.chosen.push(action) },
    copyItems(pane, indices) { exchange.copied.push(Array.from(indices)) },
    copyLabel(pane, text) { exchange.copied.push(text) },
    saveCopy(text, name) { exchange.copies.push({ text, name }); return true },
    // Its signals, as Omarchyform.qml answers them.
    finished(message, kind) { workspace.activePane.flash(message, kind) },
    failed(message, kind) { workspace.activePane.report(message, kind) } }
  // `ctl: root.exchangePane`, which is the pane the keyboard is in whenever
  // nothing else is under way: no drop sets it.
  Object.defineProperty(exchange, 'ctl', { get: () => workspace.activePane })
  workspace.exchange = exchange
  const imageImport = { running: false, command: [] }, importedName = { text: '' }
  const exchangeContext = vm.createContext({ exchange, imageImport, importedName, Store, Date })
  const exchangeSource = {}
  loadFunctions(exchangeSource, sources.exchange, exchangeContext)
  for (const name of Object.keys(exchangeSource)) if (/drop/i.test(name)) exchange[name] = exchangeSource[name]
  const queueDrops = exchange.importDropped
  exchange.importDropped = function (entries, ...rest) {
    exchange.imported.push(...entries)
    return queueDrops.call(exchange, entries, ...rest)
  }
  // imageImport's onExited, the handler a finished copy runs.
  const exited = sources.exchange.match(/id: imageImport\n[\s\S]*?onExited: function \(code\) \{\n([\s\S]*?)^    }$/m)
  const importExited = vm.runInContext(`(function(code) {${exited[1]}})`, exchangeContext)
  const first = makePane(workspace, exchange, Store), second = makePane(workspace, exchange, Store)
  workspace.paneSlots = [first, second]
  workspace.panes = [first, second]
  workspace.activePane = first
  workspace.exchangePane = first
  workspace.exchangeDocSerial = 0
  Object.defineProperty(workspace, 'exchangeIdle', { get: () => !exchange.busy && !exchange.dialogOpen })
  // Every document the workspace makes, with the handles a test drives it by.
  const made = new Map()
  const documentComponent = { createObject(parent, props) {
    const d = makeDocument(workspace, props.currentBoard, Store)
    // Component.onCompleted, which the harness does not run.
    if (props.fresh) d.session.createWhenLoaded = true
    d.doc.fresh = props.fresh === true
    made.set(d.doc, d)
    return d.doc
  } }
  const opened = makeDocument(workspace, 'a.json', Store)
  made.set(opened.doc, opened)
  first.doc = opened.doc
  workspace.documents = [opened.doc]
  // The library, run from BoardLibrary.qml and wired to the workspace the way
  // Omarchyform.qml wires it. What it is told and its bindings are mirrored.
  const library = { boardsDir: '/boards', trashDir: '/trash', versionsDir: '/versions', trashIndexPath: '/trash/index.json',
    helperScript: '/BoardFiles.sh', showing: false, dir: '', query: '', index: 0, entries: [],
    searching: false, promptLabel: '', input: '', action: '', pendingDelete: '', message: '', inTrash: false,
    trashEntries: [], trashIndexSaving: false, trashIndexLoading: true, trashIndexNeedsRead: true, trashIndexError: '' }
  Object.defineProperty(library, 'currentBoard', { get: () => workspace.activePane.currentBoard })
  Object.defineProperty(library, 'openBoards', { get: () => workspace.documents.map(d => d.currentBoard) })
  Object.defineProperty(library, 'boardConflicted', { get: () => workspace.documents.some(d => d.diskChanged) })
  Object.defineProperty(library, 'boardSettled', { get: () =>
    workspace.documents.every(d => !d.saving && !d.opening && !d.pointerOwner && d.saveError === '') })
  // The listing, the trash index and the helper's runs; none of them is the
  // subject of these tests, so each is present and inert.
  const indexRead = { running: false }, indexWrite = { save() {} }, trashScan = { running: false }
  const inert = () => ({ running: false, command: [] })
  const scanProc = inert(), mkdirProc = inert(), moveProc = inert()
  const trashProc = inert(), restoreProc = inert(), purgeProc = inert()
  Object.defineProperty(library, 'changingFiles', { get: () => mkdirProc.running || moveProc.running || trashProc.running
    || restoreProc.running || purgeProc.running })
  Object.defineProperty(library, 'busy', { get: () => library.changingFiles || library.trashIndexSaving || library.trashIndexLoading })
  Object.defineProperty(library, 'rows', { get: () => library.inTrash
    ? Store.sortedTrash(library.trashEntries) : Store.filterEntries(library.entries, library.dir, library.query) })
  library.openRequested = (path, fresh) => workspace.activePane.openBoard(path, fresh)
  library.openBoardMoved = (from, to) => {
    const doc = workspace.documentAt(from)
    if (doc) { doc.loadSerial++; doc.currentBoard = to }
    workspace.writeState()
  }
  library.notice = message => workspace.activePane.flash(message)
  library.closed = () => workspace.activePane.focusKeys()
  workspace.library = library
  loadFunctions(library, sources.library, vm.createContext({ library, Store, indexRead, indexWrite, trashScan,
    scanProc, mkdirProc, moveProc, trashProc, restoreProc, purgeProc,
    // The one thing the library asks of Qt: the stamp a deleted board is
    // filed under, here always the same moment.
    Qt: { formatDateTime: () => '20261113-120000' } }))
  // The picture check runs when the test says: what Qt.callLater was handed
  // waits in `later`, and the helper's answer is played back through the
  // workspace's own onExited.
  const later = []
  const pictureCheck = { running: false, asked: [], input: '', command: null, stdinEnabled: false }
  const pictureVerdicts = { text: '' }
  // The helper filing text left behind with a board whose file has gone.
  const keepProc = { running: false, command: null }
  // The language the workspace speaks through: English, as written, with what
  // goes in put in. A test of another language hands it a catalog.
  const boardLanguage = { catalog: {}, code: 'en',
    t(text, a, b, c) { return Store.translated(this.catalog, text, [a, b, c]) },
    tn(one, other, count, a, b) { return Store.translatedCount(this.catalog, this.code, one, other, count, [a, b]) } }
  const workspaceContext = vm.createContext({ root: workspace, Store, boardExchange: exchange, boardLanguage,
    documentComponent, stateFile: { setText(text) { states.push(text) } },
    Qt: { callLater(f) { later.push(f) } }, pictureCheck, pictureVerdicts,
    // The folder check's answer starts the move of an old single board.
    migrateProc: { running: false }, keepProc, initProc: { running: false } })
  loadFunctions(workspace, sources.workspace, workspaceContext)
  const checked = sources.workspace.match(/id: pictureCheck\n[\s\S]*?onExited: function \(code\) \{ (.*) \}$/m)
  const pictureExited = vm.runInContext(`(function(code) {${checked[1]}})`, workspaceContext)
  const renameMatch = sources.workspace.match(/^    onAboutToRename: \{\n([\s\S]*?)^    }$/m)
  library.aboutToRename = vm.runInContext(`(function() {${renameMatch[1]}})`, workspaceContext)
  const createdMatch = sources.workspace.match(/id: boardExchange\n[\s\S]*?onCreated: function\(path, editFirst\) \{\n([\s\S]*?)^    }$/m)
  const exchangeCreated = vm.runInContext(`(function(path, editFirst) {${createdMatch[1]}})`, workspaceContext)
  exchange.createdNote = ''
  exchange.emitCreated = (path, editFirst) => exchangeCreated(path, editFirst)
  return { root: first, second, doc: opened.doc, workspace, session: opened.session, library, keep: opened.keep, keepProc,
    // The library's helper processes, for what it asks of them.
    libraryProcs: { moveProc, trashProc, restoreProc, purgeProc, indexRead, indexWrite, trashScan },
    language: boardLanguage,
    items: opened.items, links: opened.links, writes: opened.writes, states, persistence: opened.persistence,
    exchange, store: Store, complete: opened.complete, refuse: opened.refuse,
    // The helper finishing the dropped file it is copying: its exit code, and
    // the name it printed for the copy.
    imageImport,
    pictureCheck,
    // Runs whatever was handed to Qt.callLater, as the next turn of the loop.
    runLater() { while (later.length) later.shift()() },
    // The helper answering the pictures it was asked about.
    finishPictures(code, text) {
      assert.equal(pictureCheck.running, true, 'pictures are being checked')
      pictureCheck.running = false
      pictureVerdicts.text = text
      pictureExited(code)
    },
    finishDrop(code, name) {
      assert.equal(imageImport.running, true, 'a dropped file is being copied')
      imageImport.running = false
      importedName.text = name || ''
      importExited(code)
    },
    // The handles for any document the workspace has made since.
    of: doc => made.get(doc) }
}

module.exports = { controller }
