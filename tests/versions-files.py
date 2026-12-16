#!/usr/bin/env python3
"""A board's earlier versions, in the helper that keeps them.

Which saves are kept, how many, what going back does to the board and to
what was there, and that none of it can stop a save. Time is in the names,
so a version is aged here by renaming it rather than by waiting.
"""
import fcntl
import os
import socket
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

HELPER = Path(__file__).resolve().parent.parent / 'BoardFiles.py'


def run(op, args, body=b''):
    request = ('\0'.join([op, str(len(args)), *map(str, args)]) + '\0').encode() + body
    if op == 'commit':
        request += b'\0'
    return subprocess.run(['python3', str(HELPER)], input=request, capture_output=True, timeout=30)


def names(folder):
    return sorted(p.name for p in folder.iterdir()) if folder.is_dir() else []


def aged(folder, name, to):
    # A version kept long ago: the name is the time, and nothing else is read.
    (folder / name).rename(folder / to)
    return to


with tempfile.TemporaryDirectory(prefix='omarchyform-versions-') as directory:
    root = Path(directory)
    boards, backups, versions = root / 'boards', root / 'backups', root / 'versions'
    for folder in (boards, backups, versions):
        folder.mkdir(mode=0o700)
    title = 'Plans for "next" year €'
    board, backup, lock = boards / (title + '.json'), backups / (title + '.bak'), root / 'lock'
    kept = versions / 'v1' / (title + '.json')

    def commit(body, mode='spaced', expected='-'):
        return run('commit', [board, backup, lock, expected, boards, backups, kept, versions, mode], body)

    # A stale folder under a new board's name is another board's, and goes.
    kept.mkdir(parents=True)
    (kept / '20200101-000000.json').write_bytes(b'somebody else')
    # Written over whatever is there — or recreated against expected='' with
    # mode='spaced' after its file went missing under an open board — it is the
    # same board, and its versions stay.
    assert commit(b'one', expected='-').returncode == 0
    assert names(kept) == ['20200101-000000.json'], 'a board written back after it went missing keeps its versions'
    board.unlink()
    assert commit(b'one', mode='spaced', expected='').returncode == 0
    assert names(kept) == ['20200101-000000.json'], 'recreating a missing open board with expected="" keeps its versions'
    board.unlink()
    # Explicitly created as a fresh board: stale versions under that name go.
    assert commit(b'one', mode='fresh', expected='').returncode == 0
    assert not kept.exists(), 'a new board does not inherit versions left under its name'

    # The first save over a board keeps what it replaced.
    assert commit(b'two').returncode == 0
    assert len(names(kept)) == 1 and (kept / names(kept)[0]).read_bytes() == b'one'
    assert stat.S_IMODE(kept.stat().st_mode) == 0o700 and stat.S_IMODE((kept / names(kept)[0]).stat().st_mode) == 0o600
    assert not [n for n in names(kept) if n.startswith('.')], 'nothing staged is left'

    # A board is saved every time typing pauses: within ten minutes of the
    # last version, another is not kept.
    assert commit(b'three').returncode == 0 and commit(b'four').returncode == 0
    assert len(names(kept)) == 1
    # Ten minutes on, the next save keeps what it replaces.
    first = aged(kept, names(kept)[0], '20200101-000000.json')
    assert commit(b'five').returncode == 0
    assert len(names(kept)) == 2 and (kept / names(kept)[-1]).read_bytes() == b'four'

    # Asked to keep one whatever the time, it does, but not the same bytes twice.
    assert commit(b'six', 'always').returncode == 0
    assert len(names(kept)) == 3 and (kept / names(kept)[-1]).read_bytes() == b'five'
    board.write_bytes(b'five')
    assert commit(b'seven', 'always').returncode == 0
    assert len(names(kept)) == 3, 'what the newest version already holds is not kept again'

    # Names sort by time even when the clock has been put back.
    future = aged(kept, names(kept)[-1], '29990101-000000.json')
    assert commit(b'eight', 'always').returncode == 0
    assert names(kept)[-1] == '29990101-000001.json' and (kept / names(kept)[-1]).read_bytes() == b'seven'
    # A clock change must not let rapid autosaves flush older versions.
    before = names(kept)
    assert commit(b'typing').returncode == 0 and commit(b'eight').returncode == 0
    assert names(kept) == before
    (kept / '29990101-000001.json').unlink()
    aged(kept, future, '20200102-000000.json')

    # Listed newest first, each with its size; anything else in the folder,
    # and a link named like a version, is not one.
    (kept / 'notes.txt').write_bytes(b'mine')
    (kept / '20200103-000000.json').symlink_to(board)
    listed = run('versions', [kept, versions])
    assert listed.returncode == 0
    lines = listed.stdout.decode().split('\n')
    assert len(lines) == 4 and lines[0].endswith('\t4') and lines[1:] == ['20200102-000000.json\t4', '20200101-000000.json\t3', ''], listed.stdout
    assert run('versions', [versions / 'v1' / 'none.json', versions]).stdout == b'', 'a board with none has none'
    (kept / '20200103-000000.json').unlink()

    # Going back puts the version in the board's place, keeps the board as it
    # was as a version of its own, and leaves the version gone back to.
    revision = run('revision', [board]).stdout.decode()
    back = run('restore', [board, kept, '20200101-000000.json', backup, lock, revision, boards, backups, versions])
    assert back.returncode == 0, back.stderr
    assert board.read_bytes() == b'one' and backup.read_bytes() == b'eight'
    assert back.stdout == run('revision', [board]).stdout, 'the answer is the revision now there'
    assert (kept / '20200101-000000.json').read_bytes() == b'one'
    newest = [n for n in names(kept) if n.endswith('.json')][-1]
    assert (kept / newest).read_bytes() == b'eight', 'what was there can be gone back to in turn'

    # Only onto the revision the caller read; a version that is not there, a
    # name that is not a version's, and a link are each refused, with the
    # board as it was.
    def refused(name, expected, code):
        result = run('restore', [board, kept, name, backup, lock, expected, boards, backups, versions])
        assert result.returncode == code, (name, result.returncode, result.stderr)
        assert board.read_bytes() == b'one'
    refused('20200102-000000.json', revision, 7)
    refused('20190101-000000.json', '-', 8)
    refused('../../boards/x.json', '-', 2)
    (kept / '20200104-000000.json').symlink_to(backup)
    refused('20200104-000000.json', '-', 3)
    (kept / '20200104-000000.json').unlink()

    # Forty a board: the oldest go first, and the one being gone back to is
    # read before keeping the board can push it out.
    for name in list(names(kept)):
        (kept / name).unlink()
    for day in range(1, 41):
        (kept / ('201901%02d-000000.json' % day if day <= 31 else '201902%02d-000000.json' % (day - 31))).write_bytes(b'v%d' % day)
    assert len(names(kept)) == 40
    back = run('restore', [board, kept, '20190101-000000.json', backup, lock, '-', boards, backups, versions])
    assert back.returncode == 0 and board.read_bytes() == b'v1'
    assert len(names(kept)) == 40 and '20190101-000000.json' not in names(kept) and (kept / names(kept)[-1]).read_bytes() == b'one'

    # And no more than two boards' worth of bytes, however few that is.
    for name in list(names(kept)):
        (kept / name).unlink()
    big = b'x' * (24 * 1024 * 1024)
    for stamp in ('20190101-000000.json', '20190102-000000.json'):
        (kept / stamp).write_bytes(big)
    board.write_bytes(big[:-1])
    assert commit(b'small').returncode == 0
    assert names(kept)[0] == '20190102-000000.json' and len(names(kept)) == 2

    # Ordinary autosaves tolerate unavailable history. Explicit replacement
    # and restore promise a version, so they must leave the board intact.
    for name in list(names(kept)):
        (kept / name).unlink()
    kept.rmdir()
    assert run('commit', [board, backup, lock, '-', boards, backups], b'plain').returncode == 0
    kept.write_bytes(b'in the way')
    saved = backup.read_bytes()
    assert commit(b'must not replace', 'always').returncode == 11
    assert board.read_bytes() == b'plain' and backup.read_bytes() == saved
    assert commit(b'saved anyway').returncode == 0 and board.read_bytes() == b'saved anyway'
    kept.unlink()
    elsewhere = root / 'elsewhere'
    elsewhere.mkdir()
    kept.symlink_to(elsewhere)
    assert commit(b'and again').returncode == 0 and board.read_bytes() == b'and again' and names(elsewhere) == []
    kept.unlink()
    outside = run('commit', [board, backup, lock, '-', boards, backups, elsewhere / 'x.json', versions, 'always'], b'once more')
    assert outside.returncode == 11 and board.read_bytes() == b'and again' and names(elsewhere) == []
    assert run('commit', [board, backup, lock, '-', boards, backups, elsewhere / 'x.json', versions, 'spaced'],
               b'once more').returncode == 0 and names(elsewhere) == []

    # A save that says nothing about versions keeps none, as before.
    assert run('commit', [board, backup, lock, '-', boards, backups], b'plain').returncode == 0
    assert not kept.exists()

    # Invalid timestamps and datetime.max never break autosaves or version listing,
    # and versions output is bounded at MAX_VERSIONS_LISTED on the helper side.
    kept.mkdir(parents=True, exist_ok=True)
    (kept / '99999999-999999.json').write_bytes(b'bogus')
    assert commit(b'past-bogus', 'always').returncode == 0 and board.read_bytes() == b'past-bogus'
    listed_valid = run('versions', [kept, versions]).stdout.decode()
    assert '99999999-999999.json' not in listed_valid
    (kept / '99991231-235959.json').write_bytes(b'maxdate')
    assert commit(b'past-maxdate', 'always').returncode == 11 and board.read_bytes() == b'past-bogus'
    assert commit(b'past-maxdate').returncode == 0 and board.read_bytes() == b'past-maxdate'
    for name in list(names(kept)):
        (kept / name).unlink()
    for i in range(215):
        day = 1 + (i // 24)
        hour = i % 24
        (kept / f'202101{day:02d}-{hour:02d}0000.json').write_bytes(b'v')
    capped = [line for line in run('versions', [kept, versions]).stdout.decode().splitlines() if line]
    assert len(capped) == 200, len(capped)
    for name in list(names(kept)):
        (kept / name).unlink()
    kept.rmdir()
    assert run('commit', [board, backup, lock, '-', boards, backups], b'plain').returncode == 0

    # A board's versions go where it goes: renamed, into the trash, back out,
    # and gone for good with it. Whatever was left at the new name by a board
    # no longer there gives way.
    assert commit(b'moving', 'always').returncode == 0 and len(names(kept)) == 1
    trash = root / 'trash'
    trash.mkdir()
    renamed = versions / 'v1' / 'renamed.json'
    renamed.mkdir()
    (renamed / '20180101-000000.json').write_bytes(b'left by another')
    assert run('move', [boards, board.name, boards, 'renamed.json', kept, renamed, versions]).returncode == 0
    assert not kept.exists()
    assert len(names(renamed)) == 1 and (renamed / names(renamed)[0]).read_bytes() == b'plain'
    binned = versions / 'trash' / '20260101-000000-renamed.json'
    assert run('move', [boards, 'renamed.json', trash, binned.name, renamed, binned, versions]).returncode == 0
    assert not renamed.exists() and len(names(binned)) == 1
    assert run('move', [trash, binned.name, boards, 'renamed.json', binned, renamed, versions]).returncode == 0
    assert len(names(renamed)) == 1 and not binned.exists()
    # A crash can land after the board reaches trash but before its versions
    # follow. Restoring it then must leave the original history in place.
    (boards / 'renamed.json').rename(trash / binned.name)
    assert run('move', [trash, binned.name, boards, 'renamed.json', binned, renamed, versions]).returncode == 0
    assert (boards / 'renamed.json').read_bytes() == b'moving'
    assert len(names(renamed)) == 1 and (renamed / names(renamed)[0]).read_bytes() == b'plain'
    assert run('move', [boards, 'renamed.json', trash, binned.name, renamed, binned, versions]).returncode == 0
    assert run('purge', [trash, binned.name, binned, versions]).returncode == 0
    assert not (trash / binned.name).exists() and not binned.exists()
    # A board with no versions moves as it always did, and a move that names
    # somewhere outside the versions folder moves the board and nothing else.
    (boards / 'bare.json').write_bytes(b'{}')
    assert run('move', [boards, 'bare.json', boards, 'bare2.json', versions / 'v1' / 'bare.json', versions / 'v1' / 'bare2.json', versions]).returncode == 0
    (elsewhere / 'keep').write_bytes(b'not a version')
    assert run('move', [boards, 'bare2.json', boards, 'bare3.json', elsewhere, root / 'stolen', versions]).returncode == 0
    assert (boards / 'bare3.json').exists() and (elsewhere / 'keep').exists() and not (root / 'stolen').exists()
    assert run('purge', [boards, 'bare3.json', elsewhere, versions]).returncode == 0
    assert (elsewhere / 'keep').exists(), 'nothing outside the versions folder is destroyed'

    # Restore rejects non-regular and oversized existing boards under the lock,
    # as well as non-regular or oversized version entries, without blocking.
    def assert_lock_free(lock_path):
        with lock_path.open('a+b') as handle:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(handle, fcntl.LOCK_UN)

    guard_versions = versions / 'v1' / 'guard.json'
    guard_versions.mkdir(parents=True, mode=0o700)
    (guard_versions / '20200101-000000.json').write_bytes(b'good-version')
    os.mkfifo(guard_versions / '20200102-000000.json')
    oversized_ver = guard_versions / '20200103-000000.json'
    oversized_ver.write_bytes(b'')
    os.truncate(oversized_ver, 33554433)
    guard_board = boards / 'guard.json'
    guard_backup = backups / 'guard.bak'
    guard_lock = root / 'guard.lock'
    guard_board.write_bytes(b'current')
    guard_backup.write_bytes(b'prev-bak')

    listed_guard = run('versions', [guard_versions, versions])
    assert listed_guard.returncode == 0
    listed_names = [line.split('\t')[0] for line in listed_guard.stdout.decode().splitlines()]
    assert '20200102-000000.json' not in listed_names, 'FIFO inside versions is not listed'

    # Restoring a FIFO version or oversized version refuses without touching board/backup.
    assert run('restore', [guard_board, guard_versions, '20200102-000000.json', guard_backup, guard_lock, '-', boards, backups, versions]).returncode == 8
    assert run('restore', [guard_board, guard_versions, '20200103-000000.json', guard_backup, guard_lock, '-', boards, backups, versions]).returncode == 5
    assert guard_board.read_bytes() == b'current' and guard_backup.read_bytes() == b'prev-bak'

    # Committing over a regular board when a FIFO sits in versions still succeeds.
    assert run('commit', [guard_board, guard_backup, guard_lock, '-', boards, backups, guard_versions, versions, 'always'], b'updated').returncode == 0
    assert guard_board.read_bytes() == b'updated'

    # Going back over a board larger than a board may be puts the version in
    # place without copying the large one aside, as a backup or a version.
    os.truncate(guard_board, 33554433)
    guard_backup.write_bytes(b'keep-bak')
    kept_before = sorted(os.listdir(guard_versions))
    res_heavy = run('restore', [guard_board, guard_versions, '20200101-000000.json', guard_backup, guard_lock, '-', boards, backups, versions])
    assert res_heavy.returncode == 0, res_heavy.stderr
    assert guard_board.read_bytes() == b'good-version' and guard_backup.read_bytes() == b'keep-bak'
    assert sorted(os.listdir(guard_versions)) == kept_before, 'no version is kept of it'
    assert not list(boards.glob('.omarchyform-*')) and not list(backups.glob('.omarchyform-*'))
    assert_lock_free(guard_lock)

    # Restoring over a FIFO, directory, or socket refuses with 3 immediately.
    guard_board.unlink()
    os.mkfifo(guard_board)
    res_fifo = run('restore', [guard_board, guard_versions, '20200101-000000.json', guard_backup, guard_lock, '-', boards, backups, versions])
    assert res_fifo.returncode == 3, res_fifo.stderr
    assert stat.S_ISFIFO(os.lstat(guard_board).st_mode) and guard_backup.read_bytes() == b'keep-bak'
    assert_lock_free(guard_lock)

    guard_board.unlink()
    guard_board.mkdir(mode=0o700)
    assert run('restore', [guard_board, guard_versions, '20200101-000000.json', guard_backup, guard_lock, '-', boards, backups, versions]).returncode == 3
    assert guard_board.is_dir() and guard_backup.read_bytes() == b'keep-bak'
    assert_lock_free(guard_lock)

    guard_board.rmdir()
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        # Bind by relative name so long TMPDIR paths stay under UNIX_PATH_MAX.
        previous_cwd = os.getcwd()
        os.chdir(boards)
        try:
            sock.bind(guard_board.name)
        finally:
            os.chdir(previous_cwd)
        assert run('restore', [guard_board, guard_versions, '20200101-000000.json', guard_backup, guard_lock, '-', boards, backups, versions]).returncode == 3
        assert stat.S_ISSOCK(os.lstat(guard_board).st_mode) and guard_backup.read_bytes() == b'keep-bak'
        assert_lock_free(guard_lock)
    finally:
        sock.close()

print('ok — earlier versions: which saves are kept, how many, going back, and following a board that moves')
