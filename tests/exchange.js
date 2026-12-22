// Exercise production import stages and completion handlers with immediate QML-
// style idle notifications. A focus change must not steal an operation's result.
const assert = require('assert/strict')
const fs = require('fs')
const vm = require('vm')
const path = require('path')
const { loadStore } = require('../bin/store')
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
const source = read('BoardExchange.qml')
const workspace = read('Omarchyform.qml')

function fixture() {
  // What a pane says goes through its language; here that is English, as written.
  const S = loadStore()
  const words = { t: (text, x, y, z) => S.translated(null, text, [x, y, z]), tv: text => text,
    tn: (one, other, count, x, y) => S.translatedCount(null, 'en', one, other, count, [x, y]) }
  const a = { name: 'a', dataDir: '/a', boardsDir: '/a/boards', imagesDir: '/a/images', versionsDir: '/a/versions',
      fileCommand: (op, args) => [op, ...args], ...words },
    b = { name: 'b', dataDir: '/b', boardsDir: '/b/boards', imagesDir: '/b/images', versionsDir: '/b/versions', ...words }
  const root = { activePane: a, exchangePane: a, exchangeDocSerial: 0 }
  let busy = false
  const signals = [], staged = []
  const exchange = { root, dialogOpen: false, error: '', operation: '', firstNote: false,
    exportNote: '', exportSeq: 0, snapshot: null, sharing: null, pendingLanded: [], discardQueue: [], discardDir: '',
    imageBudget: {}, exportBudget: { running: false, command: null, forExport: 0, images: null, input: '' },
    discardImages: { running: false, command: null }, publish: { running: false, command: null },
    collect: { running: false, command: null, forExport: 0 }, collected: { text: '' },
    Store: loadStore(), Date, Qt: { callLater(f) { f() } },
    output: { path: '', setText(text) { staged.push({ path: this.path, text }) } },
    // What the helper's bounded read handed back, and the file it was asked for.
    importBytes: { text: '' }, reading: { source: '/outside.json' }, published: { text: 'new.json' } }
  exchange.exchange = exchange
  Object.defineProperty(exchange, 'ctl', { get: () => root.exchangePane })
  Object.defineProperty(root, 'exchangeIdle', { get: () => !busy && !exchange.dialogOpen })
  const context = vm.createContext(exchange)
  const handler = name => vm.runInContext(`(function() {${workspace.match(new RegExp('  ' + name + ': ([^\\n]+)'))[1]}})`, context)
  const idleChanged = handler('onExchangeIdleChanged'), focusChanged = handler('onActivePaneChanged')
  Object.defineProperty(exchange, 'busy', { get: () => busy, set(value) { busy = value; idleChanged() } })
  for (const match of source.matchAll(/^  function (\w+)\((.*?)\) \{\n([\s\S]*?)^  }/gm))
    exchange[match[1]] = vm.runInContext(`(function(${match[2]}) {${match[3]}})`, context)
  for (const name of ['created', 'copied', 'finished', 'failed'])
    exchange[name] = (...args) => signals.push({ name, pane: exchange.ctl, args })
  function exited(id, code) {
    const match = source.match(new RegExp('id: ' + id + '\\n[\\s\\S]*?onExited: function\\s*\\(code\\) \\{\\n([\\s\\S]*?)^    }$', 'm'))
    assert.ok(match, id)
    vm.runInContext(`(function(code) {${match[1]}})`, context)(code)
  }
  exchange.busy = true
  root.activePane = b; focusChanged()
  assert.equal(exchange.ctl, a)
  return { exchange, a, b, signals, staged, exited }
}

for (const operation of ['publish', 'copy', 'export']) {
  for (const code of [0, 1, 12]) {
    const c = fixture()
    c.exchange.operation = operation
    if (code === 12) c.exchange.pendingLanded = ['referenced.png']
    c.exited('publish', code)
    if (code === 12) assert.equal(c.exchange.discardImages.running, false, 'a visible copy keeps its images on sync failure')
    assert.equal(c.signals.length, 1)
    assert.equal(c.signals[0].pane, c.a, operation + ': completion belongs to its original pane')
    assert.equal(c.exchange.busy, false)
    assert.equal(c.exchange.ctl, c.b, 'idle follows focus only after delivery')
  }
}
{
  const c = fixture()
  c.exchange.importBytes.text = JSON.stringify({ version: 5, nextId: 1, items: [], links: [] })
  c.exited('reading', 0)
  assert.equal(c.exchange.busy, true)
  assert.equal(c.exchange.ctl, c.a, 'measuring and reading do not release the import owner')
  assert.match(c.staged[0].path, /^\/a\//)
  c.exited('publish', 0)
  assert.equal(c.signals[0].pane, c.a)
}
{
  // The helper read it and stopped at the bound (5), or could not read it, or
  // read nothing: each is refused, says why, and lets go of the exchange.
  for (const [code, text, says] of [
    [5, '', 'That file is larger than 32 MB — too large for a board'],
    [1, '', 'Could not read that board'],
    [0, '', 'Could not read that board']]) {
    const c = fixture()
    c.exchange.importBytes.text = text
    c.exited('reading', code)
    assert.deepEqual(c.signals[0].args, [says, 'board'])
    assert.equal(c.staged.length, 0)
    assert.equal(c.exchange.busy, false)
  }
  // Asked of the helper as one bounded read, not a size and then a read.
  const c = fixture()
  c.exchange.busy = false
  c.b.fileCommand = c.a.fileCommand
  const asked = {}
  c.exchange.reading = asked
  c.exchange.importPath('/outside.json')
  assert.deepEqual(asked.command, ['read', '/outside.json'])
}
{
  // A board with more in it than a board holds is refused with the reason,
  // not imported to open read-only; one exactly full arrives.
  const rows = n => Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'rect', x: i, y: 0, w: 60, h: 60 }))
  for (const [items, links, says] of [
    [rows(5001), [], 'That board has more than 5,000 items'],
    [rows(2), Array.from({ length: 20001 }, () => ({ from: 1, to: 2 })), 'That board has more than 20,000 connectors']]) {
    const c = fixture()
    c.exchange.importBytes.text = JSON.stringify({ version: 5, nextId: items.length + 1, items, links })
    c.exited('reading', 0)
    assert.equal(c.signals.length, 1)
    assert.equal(c.signals[0].name, 'failed')
    assert.deepEqual(c.signals[0].args, [says, 'board'])
    assert.equal(c.staged.length, 0, 'nothing of it is staged')
  }
  for (const [raw, says] of [
    ['{"version":5,"items":[],"links":[' + '0,'.repeat(100000) + '0]}', 'That board is built in a way that is not safe to read'],
    ['not a board', 'That file is not a supported board']]) {
    const c = fixture()
    c.exchange.importBytes.text = raw
    c.exited('reading', 0)
    assert.deepEqual(c.signals[0].args, [says, 'board'])
  }
  const c = fixture()
  c.exchange.importBytes.text = JSON.stringify({ version: 5, nextId: 5001, items: rows(5000), links: [] })
  c.exited('reading', 0)
  assert.equal(c.staged.length, 1, 'a board exactly full is imported')
}
{
  const c = fixture()
  const raw = label => JSON.stringify({ version: 9, items: [{ id: 1 }, { id: 2 }],
    links: [{ from: 1, to: 2, label, extra: { unknown: [1, 2] } }] })
  for (const [invalid, reason] of [[{ nested: ['hidden'] }, 'That file is not a supported board'],
    [' '.repeat(65), 'That board has a connector label longer than 64 characters']]) {
    c.exchange.busy = true
    c.exchange.importBytes.text = raw(invalid)
    c.exited('reading', 0)
    assert.equal(c.exchange.busy, false, 'a malformed label releases the exchange')
    assert.deepEqual(c.signals.at(-1).args, [reason, 'board'])
    assert.equal(c.staged.length, 0)
  }
  c.exchange.busy = true
  c.exchange.importBytes.text = raw(' yes\n<ok> ')
  c.exited('reading', 0)
  assert.deepEqual(JSON.parse(c.staged[0].text).links, [{ from: 1, to: 2, label: 'yes <ok>' }])
}
{
  const c = fixture()
  c.exchange.sharing = { at: 1, names: ['old.png'], base: 'board', landed: { 'old.png': 'new.png' },
    raw: JSON.stringify({ version: 5, items: [{ id: 1, kind: 'image', src: 'old.png' }], links: [] }) }
  c.exchange.nextSharedImage()
  assert.equal(c.exchange.busy, true)
  assert.equal(c.exchange.ctl, c.a, 'unbundling and publication retain the import owner')
  assert.equal(c.staged.length, 0, 'no board is staged before the aggregate check')
  assert.equal(c.exchange.imageBudget.input, 'new.png\n')
  c.exited('imageBudget', 0)
  assert.equal(JSON.parse(c.staged[0].text).items[0].src, 'new.png')
  c.exited('publish', 0)
  assert.equal(c.signals[0].pane, c.a)
}

for (const code of [7, 10, 12, 1]) {
  const c = fixture()
  c.exchange.sharing = { at: 1, names: ['old.png'], base: 'board', landed: { 'old.png': 'new.png' },
    raw: JSON.stringify({ version: 5, items: [1, 2, 3].map(id => ({ id, kind: 'image', src: 'old.png' })), links: [] }) }
  c.exchange.nextSharedImage()
  assert.equal(c.exchange.imageBudget.input, 'new.png\nnew.png\nnew.png\n', 'every retained decode is counted')
  c.exited('imageBudget', code)
  assert.equal(c.staged.length, 0, 'over-budget or unmeasurable imports are never published')
  assert.equal(c.exchange.sharing, null)
  assert.equal(c.signals[0].name, 'failed')
  assert.equal(c.signals[0].pane, c.a, 'a late refusal still belongs to the asking pane')
  assert.match(c.signals[0].args[0], /nothing was imported/)
  assert.equal(c.exchange.busy, false, 'another import is possible after refusal')
}

{
  const c = fixture()
  c.exchange.importBytes.text = JSON.stringify({ version: 5, items: [{ kind: 'image', src: { toString: null, valueOf: null } }], links: [] })
  c.exited('reading', 0)
  assert.equal(c.staged.length, 0)
  assert.equal(c.signals[0].name, 'failed')
  assert.equal(c.signals[0].pane, c.a, 'schema refusal belongs to the asking pane')
  assert.equal(c.exchange.busy, false, 'malformed imports do not strand exchange operations')
  assert.equal(c.exchange.sharing, null)
  c.exchange.busy = true
  c.exchange.importBytes.text = JSON.stringify({ version: 5, items: [{ text: 'recovered' }], links: [] })
  c.exited('reading', 0)
  assert.equal(JSON.parse(c.staged[0].text).items[0].text, 'recovered', 'a valid import still works')
}

// A picture BoardFiles.sh refuses for the compressed text inside it (exit 9)
// says so, on each way a picture comes in, rather than reading as unreadable.
{
  const c = fixture()
  c.exchange.pasteBoard = 'x.json'
  c.exchange.pasteShown = 0
  // BoardPane's own test of whether an answer still belongs to this view.
  c.exchange.pastePane = { currentBoard: 'x.json', docSerial: 0,
    stillShows(board, shown) { return board === this.currentBoard && shown === this.docSerial } }
  c.exchange.grabbed = { text: '' }
  c.exchange.clipboard = { running: false }; c.exchange.pasteWaits = false
  c.exited('imageGrab', 9)
  const said = c.signals[c.signals.length - 1]
  assert.equal(said.name, 'failed')
  assert.match(said.args[0], /compressed text/, 'a paste says why')
  assert.equal(said.args[1], 'paste')
  assert.equal(c.exchange.clipboard.running, false, 'and does not fall back to pasting text')
}
{
  const c = fixture()
  const reports = []
  const pane = { doc: {}, report: (message, kind) => reports.push({ message, kind }) }
  c.exchange.dropQueue = [{ pane, board: 'x.json', x: 0, y: 0 }]
  c.exchange.importedName = { text: '' }
  c.exchange.nextDrop = () => {}
  c.exited('imageImport', 9)
  assert.match(reports[0].message, /compressed text/, 'an imported picture says why')
  assert.equal(reports[0].kind, 'picture')
}
for (const [code, says] of [[9, /carries compressed text.*nothing was imported/], [4, /^A picture in that board could not be read/]]) {
  const c = fixture()
  c.exchange.sharing = { at: 0, names: ['old.png'], base: 'board', landed: {}, raw: '{}' }
  c.exchange.unbundled = { text: '' }
  c.exited('unbundle', code)
  const said = c.signals[c.signals.length - 1]
  assert.equal(said.name, 'failed')
  assert.match(said.args[0], says, 'a board carrying the picture, exit ' + code)
  assert.equal(c.exchange.sharing, null, 'and nothing more of it is imported')
}
{
  // S-03: canvas paste binds its own pane even while another pane owns an active file op.
  const c = fixture()
  const paneBReports = []
  c.b.canEdit = true
  c.b.currentBoard = 'b.json'
  c.b.docSerial = 7
  c.b.imagesDir = '/b/images'
  c.b.fileCommand = (op, args) => [op, ...args]
  c.b.stillShows = (board, shown) => board === c.b.currentBoard && shown === c.b.docSerial
  c.b.report = (message, kind) => paneBReports.push({ message, kind })
  c.exchange.clipboard = { running: false }; c.exchange.pasteWaits = false
  c.exchange.imageGrab = { running: false, command: [] }
  c.exchange.grabbed = { text: '' }
  c.exchange.paste(c.b)
  assert.equal(c.exchange.pastePane, c.b, 'canvas paste targets the asking pane, not the file-op owner')
  c.exited('imageGrab', 9)
  assert.equal(paneBReports.length, 1, 'canvas paste failure routes to the asking pane')
  assert.match(paneBReports[0].message, /compressed text/)
  assert.equal(c.signals.length, 0, 'the other pane owning the file op receives no paste error')
}
{
  // S-04: embedded image count cap, unreferenced-image skip, and cleanup on budget failure.
  const c = fixture()
  const tooMany = {}
  for (let i = 0; i <= c.exchange.Store.MAX_BUNDLE_IMAGES; i++) tooMany[`p${i}.png`] = 'QUJD'
  c.exchange.importBytes.text = JSON.stringify({ version: 5, items: [{ id: 1, kind: 'image', src: 'p0.png' }], links: [], images: tooMany })
  c.exited('reading', 0)
  assert.equal(c.exchange.sharing, null, 'over MAX_BUNDLE_IMAGES refused before unbundling')
  assert.equal(c.signals.at(-1).name, 'failed')
  assert.match(c.signals.at(-1).args[0], /cannot accept/)

  const c2 = fixture()
  c2.exchange.importBytes.text = JSON.stringify({
    version: 5, items: [{ id: 1, kind: 'note', text: 'no images used' }], links: [],
    images: { 'unused1.png': 'QUJD', 'unused2.png': 'QUJD' }
  })
  c2.exited('reading', 0)
  assert.equal(c2.exchange.sharing, null, 'unreferenced embedded images are never unbundled')
  assert.equal(c2.staged.length, 1, 'board still imports cleanly without landing unused images')

  const c3 = fixture()
  c3.exchange.sharing = { at: 1, names: ['old.png'], base: 'board', landed: { 'old.png': 'shared-1-0.png' },
    landedFiles: ['shared-1-0.png'],
    raw: { version: 5, items: [{ id: 1, kind: 'image', src: 'old.png' }], links: [] } }
  c3.exited('imageBudget', 7)
  assert.deepEqual(c3.exchange.discardImages.command, ['discardimages', '/a/images', 'shared-1-0.png'],
    'aborted import cleans up images landed during that attempt')

  // Red-team #6: landed images stay owned through staging/publish and are cleaned up on publish failure.
  const c4 = fixture()
  const many = Array.from({ length: 40 }, (_, i) => `shared-1-${i}.png`)
  c4.exchange.sharing = { at: many.length, names: many, base: 'board',
    landed: Object.fromEntries(many.map(n => [n, n])), landedFiles: many.slice(),
    raw: { version: 5, items: many.map((n, i) => ({ id: i + 1, kind: 'image', src: n })), links: [] } }
  c4.exited('imageBudget', 0)
  assert.equal(c4.exchange.pendingLanded.length, 40, 'landed images retained after budget check')
  assert.equal(c4.exchange.discardImages.running, false, 'nothing discarded while publish is pending')
  c4.exited('publish', 1)
  assert.equal(c4.exchange.pendingLanded.length, 0)
  assert.deepEqual(c4.exchange.discardImages.command, ['discardimages', '/a/images', ...many],
    'publish failure cleans up all 40 landed images')

  // Red-team #7: publish passes versionsDir so stale versions under a reused name are cleared.
  const c5 = fixture()
  c5.exchange.operation = 'publish'
  c5.exchange.baseName = 'reused'
  c5.exchange.output.path = '/a/.import-1.json'
  const savedMatch = source.match(/id: output\n[\s\S]*?onSaved: \{\n([\s\S]*?)^    }$/m)
  vm.runInContext(`(function() {${savedMatch[1]}})`, vm.createContext(c5.exchange))()
  assert.deepEqual(c5.exchange.publish.command, ['publish', '/a/boards', 'reused', '/a/.import-1.json', '/a/versions'])

  // Red-team #8: editable export enforces MAX_BUNDLE_IMAGES and MAX_BOARD_BYTES before writing.
  const c6 = fixture()
  c6.exchange.busy = false
  c6.b.boardLoaded = true
  c6.b.currentBoard = 'many.json'
  const items = Array.from({ length: c6.exchange.Store.MAX_BUNDLE_IMAGES + 1 }, (_, i) => ({
    iid: i + 1, kind: 'image', ix: 0, iy: 0, iw: 100, ih: 100, itint: 'foreground', itext: '', ipinned: false, isrc: `pic-${i}.png`
  }))
  c6.b.items = { count: items.length, get: i => items[i] }
  c6.b.links = { count: 0, get: () => null }
  c6.b.nextId = items.length + 1
  c6.b.fileCommand = c6.a.fileCommand
  c6.exchange.omitPictures = false
  c6.exchange.exportJson('/tmp/out.omarchyform.json')
  assert.equal(c6.exchange.collect.running, false, 'over MAX_BUNDLE_IMAGES refused before bundleimages')
  assert.equal(c6.signals.at(-1).name, 'failed')
  assert.match(c6.signals.at(-1).args[0], /more than 128 pictures/)

  const c7 = fixture()
  c7.exchange.stageExport({ text: JSON.stringify({ version: 5, items: [], links: [] }) },
    { 'huge.png': 'A'.repeat(c7.exchange.Store.MAX_BOARD_BYTES) })
  assert.equal(c7.staged.length, 0, 'oversized serialized export is refused before writing')
  assert.equal(c7.signals.at(-1).name, 'failed')
  assert.match(c7.signals.at(-1).args[0], /too large to reimport/)

  // Red-team sign-off #4: editable export runs aggregate per-item imagebudget before staging.
  const c8 = fixture()
  c8.exchange.busy = false
  c8.b.boardLoaded = true
  c8.b.currentBoard = 'repeated.json'
  const repeated = Array.from({ length: 3 }, (_, i) => ({
    iid: i + 1, kind: 'image', ix: 0, iy: 0, iw: 100, ih: 100, itint: 'foreground', itext: '', ipinned: false, isrc: 'big.png'
  }))
  c8.b.items = { count: repeated.length, get: i => repeated[i] }
  c8.b.links = { count: 0, get: () => null }
  c8.b.nextId = 4
  c8.b.fileCommand = c8.a.fileCommand
  c8.exchange.omitPictures = false
  c8.exchange.exportJson('/tmp/repeated.omarchyform.json')
  c8.exchange.collected.text = 'big.png\tQUJD\n'
  c8.exited('collect', 0)
  assert.equal(c8.exchange.exportBudget.running, true, 'export checks per-item aggregate image budget')
  assert.equal(c8.exchange.exportBudget.input, 'big.png\nbig.png\nbig.png\n', 'repeated uses are all counted')
  assert.equal(c8.staged.length, 0, 'nothing staged until exportBudget passes')
  c8.exited('exportBudget', 7)
  assert.equal(c8.staged.length, 0, 'over 40 MP export refused before writing')
  assert.equal(c8.signals.at(-1).name, 'failed')
  assert.match(c8.signals.at(-1).args[0], /40 megapixels/)
}
console.log('ok — exchange: every import stage and completion retains its originating pane')
