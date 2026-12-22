#!/usr/bin/env python3
"""Whatever a write, a move or a start takes the place of is still somewhere."""
import contextlib
import datetime
import errno
import importlib.util
import io
import os
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

HELPER = Path(__file__).resolve().parent.parent / 'BoardFiles.py'
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('board_files', HELPER)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


def run(op, args, body=None):
    out = io.StringIO()
    out.buffer = io.BytesIO()
    with contextlib.redirect_stdout(out):
        try:
            helper.run(op, list(map(str, args)), io.BytesIO(b'' if body is None else body + b'\0'))
        except SystemExit as stop:
            return stop.code, out.getvalue()
    return 0, out.getvalue() or out.buffer.getvalue().decode()


def stamp(seconds):
    when = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc) + datetime.timedelta(seconds=seconds)
    return when.strftime(helper.VERSION_STAMP) + '.json'


with tempfile.TemporaryDirectory(prefix='omarchyform-keeping-') as folder:
    root = Path(folder)
    data = root / 'data'
    boards, trash, versions, backups, images = (data / n for n in ('boards', 'trash', 'versions', 'backups', 'images'))
    for path in (boards, trash, versions, backups, images):
        path.mkdir(parents=True)
    v1 = versions / 'v1'

    def commit(name, body, expected='-', how='spaced'):
        return run('commit', [boards / name, backups / (name + '.bak'), root / 'lock', expected, boards, backups,
                              v1 / name, versions, how], body)

    def history(name):
        place = v1 / name
        return [p.read_bytes() for p in sorted(place.iterdir())] if place.is_dir() else []

    # History under the name of a board that is new was another board's. It is
    # out of the way of the new one, and not gone: by a save, an import, a move.
    def stale(name):
        (v1 / name).mkdir(parents=True)
        (v1 / name / stamp(0)).write_bytes(name.encode())

    def aside(name):
        found = list((versions / 'replaced').glob('*~' + name + '/' + stamp(0)))
        return [p.read_bytes() for p in found] == [name.encode()]

    stale('saved.json')
    assert commit('saved.json', b'{}', '', 'fresh')[0] == 0
    assert history('saved.json') == [] and aside('saved.json')
    stale('imported.json')
    (root / 'staged').write_bytes(b'{}')
    assert run('publish', [boards, 'imported', root / 'staged', versions]) == (0, 'imported.json')
    assert history('imported.json') == [] and aside('imported.json')
    stale('moved.json')
    (boards / 'here.json').write_bytes(b'{}')
    (v1 / 'here.json').mkdir()
    (v1 / 'here.json' / stamp(5)).write_bytes(b'its own')
    assert run('move', [boards, 'here.json', boards, 'moved.json', v1 / 'here.json', v1 / 'moved.json', versions])[0] == 0
    assert history('moved.json') == [b'its own'] and aside('moved.json')
    # Twice in one second, and under a name as long as a file name can be.
    longest = 'n' * 250 + '.json'
    for _ in range(3):
        stale(longest)
        helper.set_history_aside(str(v1 / longest), str(versions))
        assert not (v1 / longest).exists()
    assert len(list((versions / 'replaced').glob('*~nnnn*'))) == 3

    # An empty file is what a crash or a full disk leaves of a board. Writing
    # over it does not push out the last good copy.
    assert commit('crashed.json', b'one')[0] == 0 and commit('crashed.json', b'two')[0] == 0
    (boards / 'crashed.json').write_bytes(b'')
    kept = history('crashed.json')
    assert commit('crashed.json', b'three', how='always')[0] == 0
    assert (backups / 'crashed.json.bak').read_bytes() == b'one' and history('crashed.json') == kept

    # A file too large to be a board is refused by every copy of it, so
    # replacing it moves the file itself out of the way and says where.
    with (boards / 'large.json').open('wb') as large:
        large.write(b'only copy')
        large.truncate(helper.MAX_BOARD_BYTES + 1)
    code, out = commit('large.json', b'{}', how='always')
    revision, where = out.split('\n')
    assert code == 0 and revision == helper.revision(str(boards / 'large.json'))
    assert Path(where).parent == backups and Path(where).stat().st_size == helper.MAX_BOARD_BYTES + 1
    assert Path(where).open('rb').read(9) == b'only copy' and (boards / 'large.json').read_bytes() == b'{}'

    # Versions kept in a burst, by a script or by going back and forth, are
    # thinned out before the oldest one is dropped.
    busy = v1 / 'busy.json'
    busy.mkdir()
    old = [stamp(-86400 * day) for day in range(5, 0, -1)]
    burst = [stamp(second) for second in range(helper.MAX_VERSIONS)]
    for name in old + burst:
        (busy / name).write_bytes(b'x')
    helper.prune_versions(str(busy))
    left = sorted(p.name for p in busy.iterdir())
    assert len(left) <= helper.MAX_VERSIONS and left[:5] == old and left[-1] == burst[-1], left[:6]

    # Anything further apart is somebody's work, maybe the only copy of it: what
    # was on screen before going back twice, soon after an autosave.
    worked = v1 / 'worked.json'
    worked.mkdir()
    spaced = [stamp(-900 * count) for count in range(helper.MAX_VERSIONS + 1, 1, -1)]
    after = [stamp(-1800 + 300), stamp(-1800 + 400), stamp(-1800 + 500)]
    for name in spaced + after:
        (worked / name).write_bytes(b'x')
    helper.prune_versions(str(worked))
    left = sorted(p.name for p in worked.iterdir())
    assert left == (spaced + after)[-helper.MAX_VERSIONS:], 'the oldest go'
    many = v1 / 'many.json'
    many.mkdir()
    for second in range(3000):
        (many / stamp(second * 700)).write_bytes(b'x')
    began = time.monotonic()
    helper.prune_versions(str(many))
    assert len(list(many.iterdir())) == helper.MAX_VERSIONS and time.monotonic() - began < 10

    # The settings may be a link to where they are kept. Whatever cannot be read
    # is an answer of its own, so nothing is written over it.
    mine = v1.parent / 'dotfiles.json'
    mine.write_bytes(b'{"step":80}')
    settings = v1.parent / 'state.json'
    settings.symlink_to(mine)
    code, out = run('state', [settings])
    assert code == 0 and out.split('\n', 1)[1] == '{"step":80}'
    with mine.open('wb') as big:
        big.truncate(helper.MAX_BOARD_BYTES + 1)
    assert run('state', [settings])[0] == 5
    mine.unlink()
    assert run('state', [settings]) == (0, ''), 'none yet'
    mine.mkdir()
    assert run('state', [settings])[0] == 3

    # Purge: versions first. If they cannot go, the board is still in the trash.
    (trash / 'gone.json').write_bytes(b'{}')
    (versions / 'trash' / 'gone.json').mkdir(parents=True)
    (versions / 'trash' / 'gone.json' / stamp(0)).write_bytes(b'text')
    purge = ['purge', [trash, 'gone.json', versions / 'trash' / 'gone.json', versions]]
    native = helper.os.unlink
    def failing(path, *args, **kwargs):
        if str(path).endswith(stamp(0)):
            raise OSError(helper.errno.EIO, 'injected')
        return native(path, *args, **kwargs)
    with patch.object(helper.os, 'unlink', failing), contextlib.suppress(OSError):
        run(*purge)
    assert (trash / 'gone.json').exists() and (versions / 'trash' / 'gone.json' / stamp(0)).exists()
    assert run(*purge)[0] == 0 and not (trash / 'gone.json').exists() and not (versions / 'trash' / 'gone.json').exists()
    # One already gone, by hand or by another window, takes its versions too.
    (versions / 'trash' / 'gone.json').mkdir(parents=True)
    (versions / 'trash' / 'gone.json' / stamp(0)).write_bytes(b'text')
    assert run(*purge)[0] == 0 and not (versions / 'trash' / 'gone.json').exists()
    (trash / 'index.json').write_bytes(b'[]')
    assert run('purge', [trash, 'index.json', '', versions])[0] == 3 and (trash / 'index.json').exists()

    # The trash is listed past a name nothing can ask for, and with one that
    # only looks like a path.
    (trash / '20260101-000000~~a\\b.json').write_bytes(b'{}')
    with open(os.fsencode(trash) + b'/20260101-000000~~\xff.json', 'wb'):
        pass
    assert run('trashscan', [trash]) == (0, 'f\t20260101-000000~~a\\b.json\n')
    os.unlink(os.fsencode(trash) + b'/20260101-000000~~\xff.json')

    # What a move to another disk would copy is measured before any of it is.
    whole = boards / 'whole'
    whole.mkdir()
    (whole / 'a.json').write_bytes(b'{}')
    with (whole / 'holes').open('wb') as holes:
        holes.truncate(helper.MAX_COPY_BYTES + 1)
    crossing = patch.object(helper, 'move_new', side_effect=OSError(helper.errno.EXDEV, 'cross-device'))
    with crossing:
        assert run('move', [boards, 'whole', trash, 'whole'])[0] == 5
    assert (whole / 'a.json').exists() and not list(boards.glob('.omarchyform-*')) and not list(trash.glob('.omarchyform-*'))
    (whole / 'holes').unlink()
    with crossing, patch.object(helper, 'MAX_COPY_ENTRIES', 0):
        assert run('move', [boards, 'whole', trash, 'whole'])[0] == 5
    # A filesystem that does not say how much room it has is tried.
    quiet = os.statvfs_result((4096, 4096, 0, 0, 0, 0, 0, 0, 0, 255))
    with patch.object(helper.os, 'statvfs', return_value=quiet):
        helper.refuse_unfit(str(whole), str(trash))

    # What is on screen can be filed as an earlier version.
    assert run('keep', [v1 / 'screen.json', versions], b'on screen')[0] == 0
    assert history('screen.json') == [b'on screen']
    assert (v1 / 'screen.json').stat().st_mode & 0o777 == 0o700
    assert run('keep', [root / 'elsewhere', versions], b'x')[0] != 0 and not (root / 'elsewhere').exists()

    # The start: a board from before there were folders comes in once, and does
    # not come back when it is renamed. Another board of that name stays.
    adopt = ['adopt', [data, boards, backups, versions]]
    (data / 'board.json').write_bytes(b'first')
    assert run(*adopt) == (0, '')
    assert (boards / 'board.json').read_bytes() == b'first' and not (data / 'board.json').exists()
    (boards / 'board.json').rename(boards / 'renamed.json')
    assert run(*adopt) == (0, '') and not (boards / 'board.json').exists()
    (boards / 'board.json').write_bytes(b'another')
    (data / 'board.json').write_bytes(b'again')
    assert run(*adopt)[0] == 0 and (boards / 'board.json').read_bytes() == b'another'
    assert sorted(p.read_bytes() for p in backups.glob('board.json.first*')) == [b'again', b'first']
    (data / 'board.json').symlink_to(root / 'staged')
    assert run(*adopt)[0] == 0 and (boards / 'board.json').read_bytes() == b'another'
    (data / 'board.json').unlink()

    # With the backups on another disk it still gets out of the way.
    real = helper.move_staged
    def apart(source, destination):
        if str(destination).startswith(str(backups)):
            raise OSError(errno.EXDEV, 'another disk')
        return real(source, destination)
    (data / 'board.json').write_bytes(b'far')
    with patch.object(helper, 'move_staged', apart):
        assert run(*adopt)[0] == 0
    assert not (data / 'board.json').exists() and (data / 'board.json.first').read_bytes() == b'far'

    # A version filed in the same second as a save's does not stop the save.
    assert commit('second.json', b'one')[0] == 0
    raced = []
    def beaten(source, destination):
        if not raced and '/second.json/' in str(destination):
            raced.append(destination)
            Path(destination).write_bytes(b'screen')
            raise FileExistsError(errno.EEXIST, 'taken')
        return real(source, destination)
    with patch.object(helper, 'move_staged', beaten):
        assert commit('second.json', b'two', how='always')[0] == 0
    assert raced and history('second.json') == [b'screen', b'one']

    # What was on screen when the shell went down is an earlier version of its
    # board, once, unless it had been saved after all. A name out of such a file
    # goes nowhere but the library.
    (boards / 'work.json').write_bytes(b'saved')
    (backups / 'unsaved-1-0.txt').write_bytes(b'work.json\ntyped\nlast')
    (backups / 'unsaved-2-0.txt').write_bytes(b'work.json\nsaved')
    (backups / 'unsaved-3-0.txt').write_bytes(b'../../escape.json\nx')
    (backups / 'unsaved-4-0.txt').write_bytes(b'no line')
    assert run(*adopt) == (0, 'work.json\n')
    assert history('work.json') == [b'typed\nlast']
    assert sorted(p.name for p in backups.glob('unsaved-*')) == ['unsaved-3-0.txt', 'unsaved-4-0.txt']
    assert run(*adopt) == (0, ''), 'and is told once'
    assert not list(root.rglob('escape.json'))

    # Copies of whole boards left by a shell that went down are cleared a day
    # later, by their own names only.
    day = time.time() - 90000
    for path, age in ((data / '.export-1.json', day), (data / '.shared-1-2.b64', day), (images / '.omarchyform-drop-aB3xYz', day),
                      (data / '.export-2.json', None), (data / '.exported', day), (images / 'picture.png', day), (data / 'state.json', day)):
        path.write_bytes(b'x')
        if age:
            os.utime(path, (age, age))
    (data / '.export-3.json').symlink_to(root / 'staged')
    assert run(*adopt)[0] == 0
    assert not any(p.exists() for p in (data / '.export-1.json', data / '.shared-1-2.b64', images / '.omarchyform-drop-aB3xYz'))
    assert all(os.path.lexists(p) for p in (data / '.export-2.json', data / '.exported', images / 'picture.png', data / 'state.json', data / '.export-3.json'))

    # Half a picture does not take the place of a whole one.
    destination = root / 'out.png'
    destination.write_bytes(b'whole')
    png = b'\x89PNG\r\n\x1a\n' + b'x' * 40 + b'\0\0\0\0IEND\xaeB`\x82'
    (data / '.image-export.png').write_bytes(png[:-5])
    assert run('export', [data / '.image-export.png', destination, data])[0] == 4 and destination.read_bytes() == b'whole'
    assert not (data / '.image-export.png').exists(), 'the staged copy goes either way'
    (data / '.image-export.png').write_bytes(png)
    assert run('export', [data / '.image-export.png', destination, data])[0] == 0 and destination.read_bytes() == png

print('ok — what is replaced, moved, purged or left behind is kept or said')
