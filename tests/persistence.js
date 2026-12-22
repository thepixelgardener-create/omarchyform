// Run the actual persistence and session components in isolated headless shells.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
for (const scenario of ['processfailure', 'persistence', 'library', 'session', 'timeout', 'exchange', 'imagebudget', 'clipboard', 'fieldpaste', 'legacy', 'ids', 'opening', 'versions', 'language']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omarchyform-persistence-'))
  try {
    fs.writeFileSync(path.join(dir, 'blocked.json'), 'original')
    fs.mkdirSync(path.join(dir, 'blocked.json.bak'))
    fs.writeFileSync(path.join(dir, 'damaged.json'), '{broken')
    if (scenario === 'session') fs.mkdirSync(path.join(dir, 'versions'), { mode: 0o700 })
    // A folder inside the boards folder that points back at it: a.json there
    // is readable, but saving through it would be refused.
    fs.symlinkSync(dir, path.join(dir, 'linked'))
    if (scenario === 'imagebudget') {
      const { solidPng, withChunk } = require('./image-fixtures')
      for (const d of ['data', 'data/boards', 'data/images']) fs.mkdirSync(path.join(dir, d))
      const large = solidPng(4000, 5000).toString('base64') // 20 MP, tiny on disk
      const tiny = solidPng(1, 1).toString('base64')
      const metadata = withChunk('tEXt', Buffer.concat([Buffer.from('Comment\0'), Buffer.alloc(65536, 65)])).toString('base64')
      const fixtures = [
        ['many', ['a.png', 'b.png', 'c.png'], { 'a.png': large, 'b.png': large, 'c.png': large }],
        ['repeated', ['a.png', 'a.png', 'a.png'], { 'a.png': large }],
        ['one-over', ['a.png', 'b.png', 'c.png'], { 'a.png': large, 'b.png': large, 'c.png': tiny }],
        ['boundary', ['a.png', 'a.png'], { 'a.png': large }],
        ['recovery', ['a.png'], { 'a.png': tiny }],
        ['metadata', Array(512).fill('a.png'), { 'a.png': metadata }],
        ['after-metadata', ['a.png'], { 'a.png': tiny }]
      ]
      for (const [name, names, images] of fixtures) {
        const raw = JSON.stringify({ version: 5, nextId: names.length + 1, links: [], images,
          items: names.map((src, i) => ({ id: i + 1, kind: 'image', src, x: i * 100000, y: 0, w: 100, h: 100 })) })
        if (raw.length >= 16777216) throw new Error('fixture must fit encoded budget')
        fs.writeFileSync(path.join(dir, name + '.omarchyform.json'), raw)
      }
      // An image item without src is one the loader opens as a note; it names
      // no picture, so it adds nothing to the budget and refuses nothing.
      fs.writeFileSync(path.join(dir, 'absent-src.omarchyform.json'), JSON.stringify({ version: 5, nextId: 3, links: [],
        images: { 'a.png': tiny }, items: [{ id: 1, kind: 'image', src: 'a.png', x: 0, y: 0, w: 100, h: 100 }, { id: 2, kind: 'image' }] }))
      fs.writeFileSync(path.join(dir, 'malformed.omarchyform.json'), JSON.stringify({version:5, items:[{kind:'image',src:{toString:null,valueOf:null}}],links:[]}))
      let extra = Array(10000).fill(0)
      for (let i = 0; i < 100; i++) extra = { a: extra }
      fs.writeFileSync(path.join(dir, 'nested.omarchyform.json'), JSON.stringify({version:5,items:[{id:1,text:'kept',extra}],links:[],extra}))
    }
    if (scenario === 'exchange') {
      // A library with one picture in it, and boards arriving from outside:
      // one whole, one carrying a picture that is not one, and one naming a
      // picture no board would ever write.
      for (const d of ['data', 'data/boards', 'data/images']) fs.mkdirSync(path.join(dir, d))
      const pixels = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==',
        'base64')
      // A second picture that is not the same bytes: anything after IEND is
      // still a PNG to everything that reads one.
      const other = Buffer.concat([pixels, Buffer.from('a second picture')])
      fs.writeFileSync(path.join(dir, 'data/images/pic.png'), pixels)
      fs.writeFileSync(path.join(dir, 'pixels.b64'), pixels.toString('base64'))
      fs.writeFileSync(path.join(dir, 'other.b64'), other.toString('base64'))
      // The bytes themselves, to compare a landed picture against.
      fs.writeFileSync(path.join(dir, 'raw-pixels'), pixels)
      fs.mkdirSync(path.join(dir, 'stubs'))
      fs.writeFileSync(path.join(dir, 'stubs/wl-paste'), '#!/bin/bash\nif [[ $1 == --list-types ]]; then echo image/png; else cat "$OMARCHYFORM_TEST_DIR/raw-pixels"; fi\n', {mode: 0o755})
      fs.writeFileSync(path.join(dir, 'raw-other'), other)
      const item = (id, x, src) => ({ id, kind: 'image', x, y: 0, w: 100, h: 100,
                                      tint: 'foreground', text: '', pinned: false, src })
      const board = (items, images) => JSON.stringify({
        kind: 'omarchyform.board', version: 5, nextId: items.length + 1, items, links: [], images
      }, null, 2) + '\n'

      // Whole: two pictures, one of them referred to twice, and one of them
      // under a name this library has already given to different bytes.
      fs.writeFileSync(path.join(dir, 'shared.omarchyform.json'), board(
        [item(1, 0, 'pic.png'), item(2, 200, 'pic.png'), item(3, 400, 'two.png')],
        { 'pic.png': other.toString('base64'), 'two.png': pixels.toString('base64') }))

      // Carrying something that decodes to text rather than a picture.
      fs.writeFileSync(path.join(dir, 'broken.omarchyform.json'), board(
        [item(1, 0, 'pic.png'), item(2, 200, 'text.png')],
        { 'pic.png': pixels.toString('base64'),
          'text.png': Buffer.from('not a picture at all').toString('base64') }))

      // Carrying no pictures at all, while naming one this library has. The
      // name must not survive the trip, or it addresses this library's picture.
      fs.writeFileSync(path.join(dir, 'foreign.omarchyform.json'), board(
        [item(1, 0, 'pic.png')], undefined))

      // Naming a picture no board would write: refused before anything is
      // decoded, because the name is what decides a path on disk.
      fs.writeFileSync(path.join(dir, 'rejected.omarchyform.json'), board(
        [item(1, 0, 'fine.png')],
        { 'fine.png': pixels.toString('base64'), '../escape.png': pixels.toString('base64') }))

      // Too large to read into memory at all.
      fs.writeFileSync(path.join(dir, 'enormous.omarchyform.json'), Buffer.alloc(33554433, 0x20))

      // Small enough to read, with a note longer than a note can be: the board
      // would only open it read-only, so it is not imported to be opened.
      fs.writeFileSync(path.join(dir, 'overlong.omarchyform.json'), board(
        [{ id: 1, kind: 'note', x: 0, y: 0, w: 220, h: 160, text: 'x'.repeat(1048577) }], undefined))

      const { fixtures } = require('./hostile-fixtures')
      for (const name of ['malformed-label', 'one-past-label-length', 'one-past-label-bytes', 'max-links-labeled'])
        fs.writeFileSync(path.join(dir, name + '.omarchyform.json'), fixtures.find(f => f.name === name).text())

      // Somewhere an export cannot be published, with something already there.
      fs.mkdirSync(path.join(dir, 'locked'))
      fs.writeFileSync(path.join(dir, 'locked/there.omarchyform.json'), 'not mine to replace')
      fs.chmodSync(path.join(dir, 'locked'), 0o500)
    }
    if (scenario === 'legacy') {
      // Boards as Omarchyform 0.4.7 to 0.4.10 wrote them, each history last on
      // one line: one this reads, one whose history is not even JSON, one that
      // names a newer version after its history on a line of its own, and one
      // whose only version is a newer one after it, on the history's line.
      const board = { kind: 'omarchyform.board', version: 6, nextId: 2, links: [],
        items: [{ id: 1, kind: 'note', x: 0, y: 0, w: 220, h: 160, tint: 'accent', text: 'one', pinned: false, src: '' }] }
      const history = '{"v":1,"lineage":"x","start":0,"base":{"items":[],"links":[],"nextId":1},"records":[]}'
      const old = (h, after, front) => JSON.stringify(front || board, null, 2).slice(0, -2)
        + ',\n  "history": ' + h + (after || '') + '\n}\n'
      fs.writeFileSync(path.join(dir, 'known.json'), old(history))
      fs.writeFileSync(path.join(dir, 'broken.json'), old('{"v":1,"records":['))
      const future = require('../bin/store').loadStore().FORMAT_VERSION + 1
      fs.writeFileSync(path.join(dir, 'future.json'), old(history, ',\n  "version": ' + future))
      const unversioned = Object.assign({}, board)
      delete unversioned.version
      fs.writeFileSync(path.join(dir, 'sameline.json'), old(history, ', "version": ' + future, unversioned))
    }
    if (scenario === 'language') {
      // Catalogs of its own rather than the real ones, so what it reads back
      // is known whatever the real ones say: German, Portuguese for pt-BR to
      // fall back to, and a Finnish one that is not JSON.
      fs.mkdirSync(path.join(dir, 'i18n'))
      fs.writeFileSync(path.join(dir, 'i18n/de.json'), JSON.stringify({ 'Saved as %1': 'Gespeichert als %1',
        '%1 items': { one: '%1 Element', other: '%1 Elemente' } }))
      fs.writeFileSync(path.join(dir, 'i18n/pt.json'), JSON.stringify({ 'Saved as %1': 'Salvo como %1' }))
      fs.writeFileSync(path.join(dir, 'i18n/fi.json'), '[1, 2')
      fs.copyFileSync(path.join(__dirname, '..', 'BoardLanguage.qml'), path.join(dir, 'BoardLanguage.qml'))
    }
    if (scenario === 'library') {
      for (const folder of ['linked-boards', 'trash']) fs.mkdirSync(path.join(dir, folder), { mode: 0o700 })
      fs.symlinkSync(path.join(dir, 'linked-boards'), path.join(dir, 'boards'))
      fs.symlinkSync(path.join(dir, 'trash'), path.join(dir, 'boards/skip-nested-link'))
      fs.writeFileSync(path.join(dir, 'boards/draft.json'), 'draft')
      fs.writeFileSync(path.join(dir, 'boards/late.json'), 'late')
      fs.writeFileSync(path.join(dir, 'boards/open.json'), 'open')
      fs.writeFileSync(path.join(dir, 'trash/old.json'), 'old')
      // The move reached disk just before the shell exited. No index
      // entry exists, and the original path includes both escapes.
      const unlisted = path.join(dir, 'trash/20261216-105100~~work__x~1my~01folder')
      fs.mkdirSync(unlisted)
      fs.writeFileSync(path.join(unlisted, 'nested.json'), 'after restart')
      fs.symlinkSync(unlisted, path.join(dir, 'trash/20261216-105100~~link'))
      const indexLimit = 32 * 1024 * 1024
      fs.writeFileSync(path.join(dir, 'trash/index.json'), JSON.stringify({
        version: 1, entries: [{ file: 'old.json', path: 'old.json', dir: false }]
      }).padEnd(indexLimit))
      fs.writeFileSync(path.join(dir, 'trash/too-large.json'), '{"entries":[]}'.padEnd(indexLimit + 1))
      // Exercise the real helper and its private reply. Force a cross-device
      // move, then fail publication and rollback. On the final request
      // write through an open descriptor after the successful move returns.
      fs.writeFileSync(path.join(dir, 'failed-move.py'), `import errno
import BoardFiles
errors = iter([errno.EXDEV, errno.ENOSPC, errno.EIO])
publish = BoardFiles.move_new
writer = None
def fail_move(source, target):
    global writer
    if source.endswith('my~01folder'):
        return publish(source, target)
    if source.endswith('/late.json'):
        writer = open(source, 'ab', buffering=0)
    elif writer:
        publish(source, target)
        return
    raise OSError(next(errors), 'injected move failure')
BoardFiles.move_new = fail_move
BoardFiles.main()
import json, pathlib
index = pathlib.Path(__file__).parent / 'trash' / 'index.json'
race = index.with_suffix('.race')
if writer:
    writer.write(b'-edit')
    writer.close()
    # A second instance updates the index while the move is in flight.
    data = json.loads(index.read_text())
    data['entries'].append(dict(file='concurrent.json', path='other.json'))
    index.write_text(json.dumps(data))
    race.touch()
elif race.exists():
    # The first peek has already read its revision. Win the race to commit.
    race.unlink()
    data = json.loads(index.read_text())
    data['entries'].append(dict(file='after-peek.json', path='third.json'))
    index.write_text(json.dumps(data))
`)
    }
    if (scenario === 'versions') {
      // The folders the plugin makes private as it starts, and one board.
      for (const folder of ['boards', 'backups', 'versions']) fs.mkdirSync(path.join(dir, folder), { mode: 0o700 })
      fs.writeFileSync(path.join(dir, 'boards/plan.json'), JSON.stringify({ kind: 'omarchyform.board', version: 5, nextId: 2, links: [],
        items: [{ id: 1, kind: 'note', x: 0, y: 0, w: 220, h: 160, tint: 'foreground', text: 'first', pinned: false, src: '' }] }, null, 2) + '\n')
    }
    if (scenario === 'ids') {
      // A board that came with an item at the largest id there is, and a
      // connector to it.
      const note = (id, x) => ({ id, kind: 'note', x, y: 0, w: 220, h: 160, tint: 'foreground', text: 'note ' + id,
                                 pinned: false, src: '' })
      fs.writeFileSync(path.join(dir, 'ceiling.json'), JSON.stringify({ kind: 'omarchyform.board', version: 5,
        nextId: 7, items: [note(2, 0), note(2147483646, 300)], links: [{ from: 2, to: 2147483646 }] }, null, 2) + '\n')
    }
    if (scenario === 'opening') {
      // Forty notes in a chain, and a small board to switch to midway.
      const note = (id, text) => ({ id, kind: 'note', x: id * 240, y: 0, w: 220, h: 160, tint: 'foreground',
                                    text, pinned: false, src: '' })
      const board = (items, links) => JSON.stringify({ kind: 'omarchyform.board', version: 5,
        nextId: items.length + 1, items, links }, null, 2) + '\n'
      fs.writeFileSync(path.join(dir, 'big.json'), board(Array.from({ length: 40 }, (_, i) => note(i + 1, 'note ' + (i + 1))),
        Array.from({ length: 39 }, (_, i) => ({ from: i + 1, to: i + 2 }))))
      fs.writeFileSync(path.join(dir, 'other.json'), board([note(1, 'first'), note(2, 'second')], [{ from: 1, to: 2 }]))
      // Long enough to take a second to fill, so a write from outside lands
      // while it is still opening.
      fs.writeFileSync(path.join(dir, 'long.json'), board(Array.from({ length: 1000 }, (_, i) => note(i + 1, 'long ' + (i + 1))), []))
    }
    if (scenario === 'clipboard') {
      fs.mkdirSync(path.join(dir, 'stubs'))
      fs.writeFileSync(path.join(dir, 'stubs/wl-copy'), `#!/bin/bash
printf '%s' "$#" > "$OMARCHYFORM_TEST_DIR/copy-argc"
cat /proc/$$/cmdline > "$OMARCHYFORM_TEST_DIR/copy-argv"
cat /proc/$PPID/cmdline >> "$OMARCHYFORM_TEST_DIR/copy-argv"
cat > "$OMARCHYFORM_TEST_DIR/copied"
[[ ! -e "$OMARCHYFORM_TEST_DIR/fail-copy" ]]
`, {mode: 0o755})
    }
    if (scenario === 'fieldpaste') {
      // Serves whatever the newest step wrote: text, nothing at all, or an owner
      // that never stops sending, which is what Qt's own paste would read forever.
      fs.mkdirSync(path.join(dir, 'stubs'))
      fs.writeFileSync(path.join(dir, 'stubs/wl-paste'), `#!/bin/bash
step=$(ls "$OMARCHYFORM_TEST_DIR" | grep '^clip-[0-9]*$' | sort | tail -n 1)
case "$(head -n 1 "$OMARCHYFORM_TEST_DIR/$step")" in
  endless) exec yes "an owner that never stops sending" ;;
  fail | failcopy) exit 1 ;;
  *) tail -n +2 "$OMARCHYFORM_TEST_DIR/$step" ;;
esac
`, {mode: 0o755})
      // Slow to take what it is given, which the next wl-paste then serves.
      fs.writeFileSync(path.join(dir, 'stubs/wl-copy'), `#!/bin/bash
step=$(ls "$OMARCHYFORM_TEST_DIR" | grep '^clip-[0-9]*$' | sort | tail -n 1)
[[ $(head -n 1 "$OMARCHYFORM_TEST_DIR/$step") != failcopy ]] || exit 1
sleep 0.2
{ echo text; cat; } > "$OMARCHYFORM_TEST_DIR/taken"
mv "$OMARCHYFORM_TEST_DIR/taken" "$OMARCHYFORM_TEST_DIR/$step"
`, {mode: 0o755})
    }
    if (scenario === 'persistence') {
      const fifo = spawnSync('mkfifo', [path.join(dir, 'fifo.json')])
      if (fifo.status !== 0) throw new Error('could not create fifo persistence fixture')
      fs.writeFileSync(path.join(dir, 'oversize.json'), '')
      fs.truncateSync(path.join(dir, 'oversize.json'), 33554433)
    }
    if (scenario === 'timeout') {
      fs.writeFileSync(path.join(dir, 'slow.json'), 'previous')
    }
    for (const file of ['LineField.qml', 'BoardPersistence.qml', 'BoardSession.qml', 'BoardExchange.qml', 'BoardStore.js', 'BoardFiles.sh', 'BoardFiles.py', 'BoardFileProcess.qml', 'BoardProcess.qml',
                        'BoardDocument.qml', 'BoardLibrary.qml'])
      fs.copyFileSync(path.join(__dirname, '..', file), path.join(dir, file))
    if (scenario === 'persistence') {
      fs.writeFileSync(path.join(dir, 'rollback.json'), 'before')
      // Only the isolated helper gets this fault. The new name is visible
      // but its parent directory cannot confirm the write.
      fs.renameSync(path.join(dir, 'BoardFiles.py'), path.join(dir, 'real_helper.py'))
      fs.writeFileSync(path.join(dir, 'BoardFiles.py'), `import os, errno, real_helper
sync = real_helper.sync_parent
def fail_visible(path):
    if path.endswith(('/late-sync.json', '/rollback.json')):
        raise OSError(errno.EIO, 'injected directory error')
    sync(path)
real_helper.sync_parent = fail_visible
swap = real_helper.exchange_files
def fail_rollback(src, dst):
    if dst.endswith('/rollback.json') and open(dst, 'rb').read() == b'visible':
        raise OSError(errno.EIO, 'injected rollback failure')
    swap(src, dst)
real_helper.exchange_files = fail_rollback
try:
    real_helper.main()
except OSError:
    raise SystemExit(1)
`)
    }
    // The scenarios import the repository from two folders up; here it is the
    // folder they run in.
    fs.writeFileSync(path.join(dir, 'shell.qml'), fs.readFileSync(path.join(__dirname, `qml/tst_${scenario}.qml`), 'utf8')
      .replace('import "../.."', '').replace(/"\.\.\/\.\.\/(\w+\.js)"/g, '"$1"'))
    if (scenario === 'processfailure') fs.mkdirSync(path.join(dir, 'stubs'), {recursive:true})
    const result = spawnSync('/usr/bin/qs', ['--no-color', '-p', path.join(dir, 'shell.qml')], {
      encoding: 'utf8', timeout: 15000,
      env: { ...process.env, QT_QPA_PLATFORM: 'offscreen', QT_QPA_PLATFORMTHEME: '',
        PATH: path.join(dir, 'stubs') + (scenario === 'processfailure' ? '' : ':' + process.env.PATH),
        QT_QUICK_CONTROLS_STYLE: 'Basic', XDG_RUNTIME_DIR: dir, OMARCHYFORM_TEST_DIR: dir,
        // A language file of the scenario's own: nothing here reads the machine's.
        OMARCHY_LANGUAGE_FILE: path.join(dir, 'language') }
    })
    const output = (result.stdout || '') + (result.stderr || '')
    if (result.error || result.status !== 0 || !output.includes(`${scenario.toUpperCase()}_TESTS_PASSED`) || output.includes('FAIL:')) {
      console.error(output, result.error || '')
      process.exitCode = 1
    } else console.log(`ok — QML ${scenario} regression tests`)
  } finally {
    // The read-only fixture has to be writable again before it can be removed.
    try { fs.chmodSync(path.join(dir, 'locked'), 0o700) } catch { /* not that scenario */ }
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
