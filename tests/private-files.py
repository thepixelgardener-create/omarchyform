#!/usr/bin/env python3
"""Exercise the native private transport and its process metadata on Linux."""
import errno
import fcntl
import importlib.util
import io
import mmap
import os
import shutil
import socket
import stat
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from unittest.mock import patch

HELPER = Path(__file__).resolve().parent.parent / 'BoardFiles.py'


def payload(op, body):
    return body + b'\0' if op == 'commit' else body


def message(op, args, body=b''):
    return ('\0'.join([op, str(len(args)), *map(str, args)]) + '\0').encode() + payload(op, body)


def run(op, args, body=b''):
    return subprocess.run(['python3', str(HELPER)], input=message(op, args, body), capture_output=True, timeout=8)


with tempfile.TemporaryDirectory(prefix='omarchyform-private-') as directory:
    root = Path(directory)
    canary = 'PRIVATE_TITLE_CANARY_€_"_$(not-shell)'
    boards, backups = root / 'boards', root / 'backups'
    boards.mkdir(mode=0o700)
    backups.mkdir(mode=0o700)
    board, backup, lock = boards / (canary + '.json'), backups / (canary + '.bak'), root / 'lock'
    body = b'{"items":[],"links":[]}'
    args = [board, backup, lock, '-', boards, backups]
    with lock.open('wb') as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        child = subprocess.Popen(['python3', str(HELPER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            child.stdin.write(message('commit', args, body))
            child.stdin.close()
            # The staged file proves the request was read; the held lock keeps
            # the real operation alive long enough to inspect metadata.
            deadline = time.monotonic() + 5
            while not list(boards.glob('.omarchyform-*')):
                assert child.poll() is None, 'helper exited before taking request'
                assert time.monotonic() < deadline, 'request did not arrive'
                time.sleep(.01)
            for _ in range(10):
                assert canary.encode() not in Path(f'/proc/{child.pid}/cmdline').read_bytes()
                assert canary.encode() not in Path(f'/proc/{child.pid}/environ').read_bytes()
                assert not Path(f'/proc/{child.pid}/task/{child.pid}/children').read_text().strip(), 'no downstream utility may receive titles'
                time.sleep(.01)
        finally:
            fcntl.flock(held, fcntl.LOCK_UN)
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        assert child.returncode == 0, child.stderr.read()
    assert board.read_bytes() == body
    assert board.stat().st_mode & 0o777 == 0o600
    old_revision = run('revision', [board]).stdout
    assert run('commit', args, b'new').returncode == 0
    assert backup.read_bytes() == body
    stale = run('commit', [board, backup, lock, old_revision.decode(), boards, backups], b'wrong')
    assert stale.returncode == 7 and board.read_bytes() == b'new' and backup.read_bytes() == body

    # EOF can mean the producer died after sending the header or a prefix
    # of the board. Even a parseable prefix needs the explicit end marker.
    history = root / 'framed-versions'
    kept = history / 'v1' / board.name
    kept.mkdir(parents=True)
    earlier = kept / '20200101-000000.json'
    earlier.write_bytes(b'earlier')
    header = message('commit', [*args, kept, history, 'always'])[:-1]
    with lock.open('rb') as held:
        history_fd = os.open(history, os.O_RDONLY | os.O_DIRECTORY)
        try:
            # A stalled producer must not own either lock. A malformed
            # frame must therefore fail even while both locks are held.
            fcntl.flock(held, fcntl.LOCK_EX)
            fcntl.flock(history_fd, fcntl.LOCK_EX)
            for partial in (b'', b'\0', b'{"items":[', b'{}', b'{}\0more\0', b'{}\0\0',
                            b' ' * 65535 + b'\0x\0'):
                failed = subprocess.run(['python3', str(HELPER)], input=header + partial,
                                        capture_output=True, timeout=5)
                assert failed.returncode == 2 and not failed.stdout
                assert board.read_bytes() == b'new' and backup.read_bytes() == body
                assert list(kept.iterdir()) == [earlier] and earlier.read_bytes() == b'earlier'
                assert not list(boards.glob('.omarchyform-*')) and not list(backups.glob('.omarchyform-*'))
        finally:
            os.close(history_fd)

    renamed = canary + '-renamed.json'
    assert run('move', [boards, board.name, boards, renamed]).returncode == 0
    collision = boards / 'taken.json'
    collision.write_bytes(b'keep')
    assert run('move', [boards, renamed, boards, collision.name]).returncode != 0
    assert collision.read_bytes() == b'keep' and (boards / renamed).read_bytes() == b'new'
    staged = root / 'staged'
    staged.write_bytes(b'imported')
    assert run('publish', [boards, canary, staged]).returncode == 0
    assert board.read_bytes() == b'imported'
    assert run('purge', [boards, renamed]).returncode == 0
    assert not (boards / renamed).exists()
    # Exercise cross-filesystem fallback deterministically, including a
    # collision appearing at publication. Real filesystem copies/renames run;
    # only the initial EXDEV result is injected.
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location('private_helper', HELPER)
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    native_move = helper.move_new
    def crossing(old, new):
        if old == str(boards / 'cross.json'):
            raise OSError(errno.EXDEV, 'cross-device fixture')
        native_move(old, new)
    helper.move_new = crossing
    (boards / 'cross.json').write_bytes(b'across')
    with (boards / 'cross.json').open('ab', buffering=0) as writer, patch.object(sys, 'stdout', io.StringIO()) as reply:
        helper.run('move', [str(boards), 'cross.json', str(backups), 'cross.json'], None)
        # A writer may finish even after the helper returns. Only retaining
        # the actual source, not a second snapshot, can preserve this write.
        writer.write(b'-late')
        recovery = Path(reply.getvalue())
        assert recovery.name == 'entry' and recovery.parent.parent == boards, 'missing recovery path'
        assert os.path.samefile(writer.fileno(), recovery)
    assert recovery.read_bytes() == b'across-late'
    assert stat.S_IMODE(recovery.parent.stat().st_mode) == 0o700
    assert (backups / 'cross.json').read_bytes() == b'across'
    assert not (boards / 'cross.json').exists()
    assert not list(backups.glob('.omarchyform-move-*'))
    (boards / 'cross.json').write_bytes(b'preserved')
    try:
        helper.run('move', [str(boards), 'cross.json', str(backups), 'cross.json'], None)
        raise AssertionError('collision must fail')
    except FileExistsError:
        pass
    finally:
        helper.move_new = native_move
    assert (boards / 'cross.json').read_bytes() == b'preserved'
    assert (backups / 'cross.json').read_bytes() == b'across'
    assert list(boards.glob('.omarchyform-park-*')) == [recovery.parent]
    assert recovery.read_bytes() == b'across-late'
    shutil.rmtree(recovery.parent)
    assert not list(backups.glob('.omarchyform-move-*'))
    for malformed in [b'commit\0', b'commit\0' + b'9999\0', b'commit\0' + b'1\0' + b'x' * 65536]:
        result = subprocess.run(['python3', str(HELPER)], input=malformed, capture_output=True, timeout=5)
        assert result.returncode != 0
    # The folder check's two refusals. A folder that cannot be private is 3;
    # private folders holding something of another user's are 4, with the
    # rest still made private. Another owner needs root to create, so one is
    # injected through lstat.
    def exit_code(folders):
        try:
            helper.make_private([str(f) for f in folders])
        except SystemExit as stop:
            return stop.code
        return 0
    held = root / 'held'
    (held / 'inner').mkdir(parents=True)
    (held / 'mine.json').write_bytes(b'{}')
    (held / 'theirs.json').write_bytes(b'{}')
    os.chmod(held / 'mine.json', 0o644)
    os.chmod(held / 'inner', 0o755)
    native_lstat = os.lstat
    def foreign_lstat(path, *rest, **named):
        info = native_lstat(path, *rest, **named)
        if str(path).endswith('theirs.json'):
            fields = list(info)
            fields[stat.ST_UID] = os.getuid() + 1
            return os.stat_result(fields)
        return info
    helper.os.lstat = foreign_lstat
    try:
        assert exit_code([held]) == 4
        assert stat.S_IMODE(os.stat(held).st_mode) == 0o700
        assert stat.S_IMODE(os.stat(held / 'inner').st_mode) == 0o700
        assert stat.S_IMODE(os.stat(held / 'mine.json').st_mode) == 0o600, 'the rest is still made private'
        blocker = root / 'blocker'
        blocker.write_bytes(b'not a folder')
        assert exit_code([blocker]) == 3
        assert exit_code([held, blocker]) == 3, 'a folder that cannot be private outranks a foreign file'
    finally:
        helper.os.lstat = native_lstat
    assert exit_code([held]) == 0

    # Non-regular targets and oversized existing boards must be rejected under
    # the board lock without blocking or copying past MAX_BOARD_BYTES.
    def assert_lock_free(lock_path):
        with lock_path.open('a+b') as handle:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(handle, fcntl.LOCK_UN)

    fifo_board = boards / 'pipe.json'
    fifo_backup = backups / 'pipe.bak'
    fifo_lock = root / 'pipe.lock'
    fifo_versions = root / 'versions' / 'pipe.json'
    fifo_versions.mkdir(parents=True, mode=0o700)
    (fifo_versions / '20200101-000000.json').write_bytes(b'kept')
    os.mkfifo(fifo_board)
    fifo_backup.write_bytes(b'previous-backup')
    for expected in ('-', '', '1|1|2026-01-0100:00:00.000000000+0000'):
        res = run('commit', [fifo_board, fifo_backup, fifo_lock, expected, boards, backups, fifo_versions, root / 'versions', 'always'], b'new')
        assert res.returncode == 3, (expected, res.returncode, res.stderr)
        assert stat.S_ISFIFO(os.lstat(fifo_board).st_mode), 'FIFO board untouched'
        assert fifo_backup.read_bytes() == b'previous-backup', 'existing backup untouched'
        assert (fifo_versions / '20200101-000000.json').read_bytes() == b'kept', 'versions untouched even when fresh'
        assert_lock_free(fifo_lock)
    assert run('check', [boards, 'pipe.json']).returncode == 3
    assert run('snapshot', [fifo_board, fifo_lock, boards]).returncode == 3
    assert run('export', [fifo_board, root / 'out.json', boards]).returncode == 3
    assert not (root / 'out.json').exists()

    dir_board = boards / 'dir.json'
    dir_backup = backups / 'dir.bak'
    dir_board.mkdir(mode=0o700)
    assert run('commit', [dir_board, dir_backup, fifo_lock, '-', boards, backups], b'new').returncode == 3
    assert dir_board.is_dir() and not dir_backup.exists()
    assert run('check', [boards, 'dir.json']).returncode == 3
    assert_lock_free(fifo_lock)

    sock_board = boards / 'sock.json'
    sock_backup = backups / 'sock.bak'
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        # Bind by relative name so long TMPDIR paths stay under UNIX_PATH_MAX.
        previous_cwd = os.getcwd()
        os.chdir(boards)
        try:
            sock.bind(sock_board.name)
        finally:
            os.chdir(previous_cwd)
        assert run('commit', [sock_board, sock_backup, fifo_lock, '-', boards, backups], b'new').returncode == 3
        assert stat.S_ISSOCK(os.lstat(sock_board).st_mode) and not sock_backup.exists()
        assert run('check', [boards, 'sock.json']).returncode == 3
        assert run('snapshot', [sock_board, fifo_lock, boards]).returncode == 3
        assert_lock_free(fifo_lock)
    finally:
        sock.close()

    link_board = boards / 'link.json'
    link_backup = backups / 'link.bak'
    link_board.symlink_to(board)
    assert run('commit', [link_board, link_backup, fifo_lock, '-', boards, backups], b'new').returncode == 3
    assert link_board.is_symlink() and not link_backup.exists()
    assert run('export', [link_board, root / 'out.json', boards]).returncode == 3
    assert not (root / 'out.json').exists()

    # A backup failure (directory at the backup path) must leave versions untouched.
    blocked_board = boards / 'blocked-ver.json'
    blocked_backup = backups / 'blocked-ver.bak'
    blocked_versions = root / 'versions' / 'blocked-ver.json'
    blocked_board.write_bytes(b'original')
    blocked_backup.mkdir(mode=0o700)
    assert run('commit', [blocked_board, blocked_backup, fifo_lock, '-', boards, backups, blocked_versions, root / 'versions', 'always'], b'new').returncode != 0
    assert blocked_board.read_bytes() == b'original' and not blocked_versions.exists()
    assert_lock_free(fifo_lock)

    # A board that grows past the cap while it is copied aside is not kept:
    # the backup stays the one before, and nothing is left behind.
    class GrowingStream(io.RawIOBase):
        def __init__(self, total):
            self.left = total
        def seek(self, offset, whence=0):
            return 0
        def read(self, size=-1):
            if self.left <= 0:
                return b''
            take = self.left if size < 0 else min(size, self.left)
            self.left -= take
            return b'a' * take

    growing_backup = backups / 'growing.bak'
    growing_backup.write_bytes(b'intact')
    small = os.stat(board)
    helper.keep_backup(GrowingStream(helper.MAX_BOARD_BYTES + 1), small, str(growing_backup))
    assert growing_backup.read_bytes() == b'intact'
    assert not list(backups.glob('.omarchyform-*')), 'failed bounded backup leaves no temporary file'

    # An existing board larger than a board may be: a stale commit still
    # reports 7, and writing over it, which the user is offered when it opens
    # as too large, replaces it without copying any of it aside.
    heavy_board = boards / 'heavy.json'
    heavy_backup = backups / 'heavy.bak'
    heavy_lock = root / 'heavy.lock'
    heavy_board.write_bytes(b'')
    os.truncate(heavy_board, helper.MAX_BOARD_BYTES + 1)
    heavy_backup.write_bytes(b'old-backup')
    stale_heavy = run('commit', [heavy_board, heavy_backup, heavy_lock, '0|0|stale', boards, backups], b'small')
    assert stale_heavy.returncode == 7 and stale_heavy.stdout.startswith(f'{helper.MAX_BOARD_BYTES + 1}|'.encode())
    forced_heavy = run('commit', [heavy_board, heavy_backup, heavy_lock, '-', boards, backups], b'small')
    assert forced_heavy.returncode == 0, forced_heavy.stderr
    assert heavy_board.read_bytes() == b'small'
    assert heavy_backup.read_bytes() == b'old-backup', 'the backup stays the one before'
    assert not list(boards.glob('.omarchyform-*')) and not list(backups.glob('.omarchyform-*'))
    assert_lock_free(heavy_lock)

    # Exactly MAX_BOARD_BYTES still backs up and commits cleanly.
    heavy_board.write_bytes(b'')
    os.truncate(heavy_board, helper.MAX_BOARD_BYTES)
    at_limit = run('commit', [heavy_board, heavy_backup, heavy_lock, '-', boards, backups], b'replaced')
    assert at_limit.returncode == 0, at_limit.stderr
    assert heavy_board.read_bytes() == b'replaced'
    assert heavy_backup.stat().st_size == helper.MAX_BOARD_BYTES

    # filesize and peek refuse non-regular files (FIFO/symlink/dir) and peek
    # bounds bytes on a single non-blocking descriptor.
    fifo = boards / 'peek-pipe.json'
    os.mkfifo(fifo)
    link_board = boards / 'peek-sym.json'
    link_board.symlink_to(board)
    assert run('filesize', [fifo]).returncode == 3
    assert run('filesize', [link_board]).returncode == 3
    assert run('filesize', [boards / 'missing.json']).stdout == b'0'
    assert run('peek', [fifo, boards]).returncode == 3
    assert run('peek', [link_board, boards]).returncode == 3
    assert run('peek', [boards / 'missing.json', boards]).stdout == b''
    peek_ok = run('peek', [board, boards])
    assert peek_ok.returncode == 0
    peek_rev, sep, peek_body = peek_ok.stdout.partition(b'\n')
    assert sep == b'\n' and peek_rev == run('revision', [board]).stdout and peek_body == board.read_bytes()
    over_peek = boards / 'over-peek.json'
    over_peek.write_bytes(b'')
    os.truncate(over_peek, helper.MAX_BOARD_BYTES + 1)
    peek_big = run('peek', [over_peek, boards])
    assert peek_big.returncode == 5 and peek_big.stdout == b''
    over_peek.unlink()
    fifo.unlink()
    link_board.unlink()

    # Non-regular lock targets (FIFO/symlink) are refused without blocking.
    fifo_lock = root / 'peek-pipe.lock'
    os.mkfifo(fifo_lock)
    assert run('commit', [board, backup, fifo_lock, '-', boards, backups], b'nope').returncode == 3
    fifo_lock.unlink()
    sym_lock = root / 'peek-sym.lock'
    sym_lock.symlink_to(backup)
    assert run('commit', [board, backup, sym_lock, '-', boards, backups], b'nope').returncode == 3
    sym_lock.unlink()

    # export refuses writing into a separately symlinked boards root outside dataDir.
    linked_data = root / 'linked-data'
    linked_data.mkdir()
    external_boards = root / 'external-boards'
    external_boards.mkdir()
    (linked_data / 'boards').symlink_to(external_boards)
    staged_export = linked_data / '.staged.json'
    staged_export.write_bytes(b'{}')
    assert run('export', [staged_export, external_boards / 'victim.json', linked_data]).returncode == 3
    assert not (external_boards / 'victim.json').exists()
    assert not staged_export.exists(), 'a refused export leaves no copy behind'

    # publish refuses oversized staged files, clears stale versions when given versions_root,
    # and discardimages handles >32 files while unlinking only confined plain files.
    big_stage = root / '.big-stage.json'
    big_stage.write_bytes(b'')
    os.truncate(big_stage, helper.MAX_BOARD_BYTES + 1)
    assert run('publish', [boards, 'big', big_stage]).returncode == 5
    big_stage.unlink()
    versions_root = root / 'versions'
    stale_ver = versions_root / 'v1' / 'reused.json'
    stale_ver.mkdir(parents=True)
    (stale_ver / '20200101-000000.json').write_bytes(b'old-board-history')
    reused_stage = root / '.reused.json'
    reused_stage.write_bytes(b'{}')
    pub = run('publish', [boards, 'reused', reused_stage, versions_root])
    assert pub.returncode == 0 and pub.stdout == b'reused.json'
    assert not stale_ver.exists(), 'publish clears stale versions under a reused name'
    # If unlinking the staged file fails after target is durably linked, publish still succeeds.
    ro_stage_dir = root / 'ro-stage'
    ro_stage_dir.mkdir(mode=0o700)
    ro_stage = ro_stage_dir / '.stage.json'
    ro_stage.write_bytes(b'{}')
    os.chmod(ro_stage_dir, 0o500)
    try:
        pub_ro = run('publish', [boards, 'durable', ro_stage, versions_root])
        assert pub_ro.returncode == 0 and pub_ro.stdout == b'durable.json', 'post-publish unlink error never misreports failure'
        assert (boards / 'durable.json').read_bytes() == b'{}'
    finally:
        os.chmod(ro_stage_dir, 0o700)
    imgs = root / 'imgs'
    imgs.mkdir()
    outside_img = root / 'outside.png'
    outside_img.write_bytes(b'keep')
    many_imgs = [f'drop-{i}.png' for i in range(40)]
    for name in many_imgs:
        (imgs / name).write_bytes(b'gone')
    (imgs / 'sym.png').symlink_to(outside_img)
    assert run('discardimages', [imgs, *many_imgs, 'sym.png', '../outside.png']).returncode == 0
    for name in many_imgs:
        assert not (imgs / name).exists(), f'{name} removed even past 32 args'
    assert outside_img.read_bytes() == b'keep' and (imgs / 'sym.png').is_symlink()

    # Concurrent external edits during backup/version copies must never be
    # silently overwritten: replace_board re-verifies the path before replacing
    # it and aborts with 7 (or 3 if replaced by a non-regular file), leaving
    # the newer board, previous backup and versions untouched.
    race_board = boards / 'race.json'
    race_backup = backups / 'race.bak'
    race_lock = root / 'race.lock'
    race_versions = versions_root / 'v1' / 'race.json'

    def run_in_process(op, op_args, body=b'', on_copy=None, on_after_check=None):
        native_bounded = helper.bounded
        native_ensure = helper.ensure_unchanged
        copy_calls = [0]
        ensure_calls = [0]
        def hooked_bounded(src, sink):
            native_bounded(src, sink)
            copy_calls[0] += 1
            if on_copy is not None:
                on_copy(copy_calls[0])
        def hooked_ensure(target, info):
            native_ensure(target, info)
            ensure_calls[0] += 1
            if on_after_check is not None:
                on_after_check(ensure_calls[0])
        captured = io.StringIO()
        captured_bytes = io.BytesIO()
        captured.buffer = captured_bytes
        saved_stdout = helper.sys.stdout
        helper.bounded = hooked_bounded
        helper.ensure_unchanged = hooked_ensure
        helper.sys.stdout = captured
        code = 0
        try:
            helper.run(op, [str(a) for a in op_args], io.BytesIO(payload(op, body)))
        except SystemExit as stop:
            code = stop.code
        finally:
            helper.bounded = native_bounded
            helper.ensure_unchanged = native_ensure
            helper.sys.stdout = saved_stdout
        return code, captured.getvalue(), captured_bytes.getvalue()

    def atomic_replace(target, payload):
        tmp = target.parent / '.external-edit'
        tmp.write_bytes(payload)
        os.replace(tmp, target)

    # 1. Atomic external replace during backup copy (matching expected AND expected='-').
    for expected_mode in ('match', '-'):
        race_board.write_bytes(b'initial')
        race_backup.write_bytes(b'older-backup')
        if race_versions.exists():
            for child in list(race_versions.iterdir()):
                child.unlink()
        else:
            race_versions.mkdir(parents=True, mode=0o700)
        (race_versions / '20200101-000000.json').write_bytes(b'ancient')
        exp = helper.revision(str(race_board)) if expected_mode == 'match' else '-'
        code, out, _ = run_in_process(
            'commit',
            [race_board, race_backup, race_lock, exp, boards, backups, race_versions, versions_root, 'always'],
            b'stale-save',
            on_copy=lambda n: atomic_replace(race_board, b'newer-external-edit') if n == 1 else None,
        )
        assert code == 7, (expected_mode, code, out)
        assert out == helper.revision(str(race_board)), 'aborted commit prints the newer revision'
        assert race_board.read_bytes() == b'newer-external-edit', 'external edit preserved'
        assert race_backup.read_bytes() == b'older-backup', 'previous backup untouched on abort'
        assert sorted(p.name for p in race_versions.iterdir()) == ['20200101-000000.json'], 'versions untouched on abort'
        assert not list(boards.glob('.omarchyform-*')) and not list(backups.glob('.omarchyform-*'))
        assert_lock_free(race_lock)

    # 2. In-place external edit during version copy (second bounded copy).
    race_board.write_bytes(b'before-inplace')
    race_backup.write_bytes(b'keep-bak')
    exp = helper.revision(str(race_board))
    def inplace_edit(n):
        if n == 2:
            with race_board.open('wb') as handle:
                handle.write(b'edited-in-place-during-version-copy')
    code, out, _ = run_in_process(
        'commit',
        [race_board, race_backup, race_lock, exp, boards, backups, race_versions, versions_root, 'always'],
        b'stale-save',
        on_copy=inplace_edit,
    )
    assert code == 7 and out == helper.revision(str(race_board))
    assert race_board.read_bytes() == b'edited-in-place-during-version-copy'
    assert race_backup.read_bytes() == b'keep-bak'
    assert sorted(p.name for p in race_versions.iterdir()) == ['20200101-000000.json']

    # 3. External swap to FIFO or symlink during backup copy fails closed with 3.
    for swap_kind in ('fifo', 'symlink'):
        race_board.write_bytes(b'before-swap')
        race_backup.write_bytes(b'keep-bak')
        exp = helper.revision(str(race_board))
        def swap_board(n, kind=swap_kind):
            if n == 1:
                race_board.unlink()
                if kind == 'fifo':
                    os.mkfifo(race_board)
                else:
                    race_board.symlink_to(board)
        code, _, _ = run_in_process(
            'commit',
            [race_board, race_backup, race_lock, exp, boards, backups, race_versions, versions_root, 'always'],
            b'stale-save',
            on_copy=swap_board,
        )
        assert code == 3, (swap_kind, code)
        assert race_backup.read_bytes() == b'keep-bak'
        assert sorted(p.name for p in race_versions.iterdir()) == ['20200101-000000.json']
        race_board.unlink()

    # 4. External deletion during backup copy aborts with 7 and empty revision.
    race_board.write_bytes(b'before-delete')
    race_backup.write_bytes(b'keep-bak')
    exp = helper.revision(str(race_board))
    code, out, _ = run_in_process(
        'commit',
        [race_board, race_backup, race_lock, exp, boards, backups, race_versions, versions_root, 'always'],
        b'stale-save',
        on_copy=lambda n: race_board.unlink() if n == 1 else None,
    )
    assert code == 7 and out == ''
    assert not race_board.exists() and race_backup.read_bytes() == b'keep-bak'
    assert sorted(p.name for p in race_versions.iterdir()) == ['20200101-000000.json']

    # 5. External creation of a fresh board right before move_new (RENAME_NOREPLACE)
    # aborts with 7 and preserves both the created file and stale versions folder.
    fresh_board = boards / 'fresh-race.json'
    fresh_backup = backups / 'fresh-race.bak'
    fresh_versions = versions_root / 'v1' / 'fresh-race.json'
    fresh_versions.mkdir(parents=True, mode=0o700)
    (fresh_versions / '20200101-000000.json').write_bytes(b'must-stay')
    code, out, _ = run_in_process(
        'commit',
        [fresh_board, fresh_backup, race_lock, '', boards, backups, fresh_versions, versions_root, 'fresh'],
        b'new-board',
        on_after_check=lambda n: fresh_board.write_bytes(b'created-concurrently') if n == 1 else None,
    )
    assert code == 7 and out == helper.revision(str(fresh_board))
    assert fresh_board.read_bytes() == b'created-concurrently'
    assert (fresh_versions / '20200101-000000.json').read_bytes() == b'must-stay'

    # 6. restore aborts with 7 when another tool edits the board during its backup copy.
    race_board.write_bytes(b'before-restore')
    race_backup.write_bytes(b'keep-bak')
    exp = helper.revision(str(race_board))
    # First bounded copy in restore stages the chosen version; second copies the backup.
    code, out, _ = run_in_process(
        'restore',
        [race_board, race_versions, '20200101-000000.json', race_backup, race_lock, exp, boards, backups, versions_root],
        on_copy=lambda n: atomic_replace(race_board, b'concurrent-during-restore') if n == 2 else None,
    )
    assert code == 7 and out == helper.revision(str(race_board))
    assert race_board.read_bytes() == b'concurrent-during-restore'
    assert race_backup.read_bytes() == b'keep-bak'
    assert sorted(p.name for p in race_versions.iterdir()) == ['20200101-000000.json']

    # An external writer can keep its descriptor past a successful swap.
    # Refuse even a forced replacement before changing anything on disk.
    for action, expected in [('commit', 'match'), ('commit', '-'), ('restore', 'match')]:
        race_board.write_bytes(b'current')
        exp = helper.revision(str(race_board)) if expected == 'match' else '-'
        request = ([race_board, race_backup, race_lock, exp, boards, backups, race_versions, versions_root, 'always']
                   if action == 'commit' else
                   [race_board, race_versions, '20200101-000000.json', race_backup, race_lock, exp,
                    boards, backups, versions_root])
        with race_board.open('ab', buffering=0) as writer:
            result = run(action, request, b'new')
            writer.write(b'-late')
        assert race_board.read_bytes() == b'current-late', 'a writer lost its open board'
        assert result.returncode == 6 and not result.stdout
        assert race_backup.read_bytes() == b'keep-bak'
        assert sorted(p.name for p in race_versions.iterdir()) == ['20200101-000000.json']
        assert not list(boards.glob('.omarchyform-*')) and not list(backups.glob('.omarchyform-*'))
        assert_lock_free(race_lock)

    # A writable mapping can outlive the stream that created it.
    with race_board.open('r+b') as handle:
        mapped = mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_WRITE)
    with mapped:
        result = run('commit', [race_board, race_backup, race_lock, '-', boards, backups], b'new')
        mapped[0:1] = b'C'
    assert result.returncode == 6 and race_board.read_bytes() == b'Current-late'
    race_board.write_bytes(b'current-late')

    # Unsupported leases must not revert to a metadata-only check.
    with patch.object(fcntl, 'fcntl', side_effect=OSError(errno.EINVAL, 'no leases')):
        code, _, _ = run_in_process('commit', [race_board, race_backup, race_lock, '-', boards, backups], b'new')
    assert code == 10 and race_board.read_bytes() == b'current-late' and race_backup.read_bytes() == b'keep-bak'

    # The required version must be staged before touching the board.
    native_mkstemp = tempfile.mkstemp
    def full_history(*args, **kwargs):
        if Path(kwargs['dir']) == race_versions:
            raise OSError(errno.ENOSPC, 'version staging failed')
        return native_mkstemp(*args, **kwargs)

    with patch.object(tempfile, 'mkstemp', full_history):
        code, _, _ = run_in_process('commit', [
            race_board, race_backup, race_lock, '-', boards, backups, race_versions, versions_root, 'always'], b'new')
    assert code == 11 and race_board.read_bytes() == b'current-late' and race_backup.read_bytes() == b'keep-bak'

    # If publishing the promised version fails after the swap, restore the
    # original board and keep both the existing backup and older versions.
    def reject_version(old, new):
        if Path(new).parent == race_versions:
            raise OSError(errno.ENOSPC, 'version publication failed')
        native_move(old, new)
    with patch.object(helper, 'move_new', reject_version):
        code, _, _ = run_in_process('restore', [
            race_board, race_versions, '20200101-000000.json', race_backup, race_lock,
            helper.revision(str(race_board)), boards, backups, versions_root])
    assert code == 11 and race_board.read_bytes() == b'current-late'
    assert race_backup.read_bytes() == b'keep-bak'
    assert [p.name for p in race_versions.iterdir()] == ['20200101-000000.json']

    # 7. peek aborts with 7 if the file is modified in-place mid-read,
    #    but succeeds with untorn bytes if atomically replaced (only ctime bumps).
    race_board.write_bytes(b'before-peek')
    def mutate_during_peek(n):
        if n == 1:
            with race_board.open('wb') as handle:
                handle.write(b'mutated-mid-peek-read')
    code, _, raw_out = run_in_process('peek', [race_board, boards], on_copy=mutate_during_peek)
    assert code == 7 and raw_out == b''

    race_board.write_bytes(b'untorn-original')
    expected_peek_rev = helper.revision(str(race_board)).encode('utf-8')
    code, _, raw_out = run_in_process(
        'peek', [race_board, boards],
        on_copy=lambda n: atomic_replace(race_board, b'replaced-while-peeking') if n == 1 else None,
    )
    assert code == 0 and raw_out == expected_peek_rev + b'\nuntorn-original'

    # 8. Post-replace external edit during version publication must NEVER be
    #    returned as our commit's revision (otherwise the next save overwrites it).
    race_board.write_bytes(b'base-v1')
    race_backup.write_bytes(b'base-bak')
    exp = helper.revision(str(race_board))
    native_exchange = helper.exchange_files
    # A writer trying to open the board during the swap breaks the lease.
    # The helper must survive SIGIO, roll back and leave the backup alone.
    def break_lease(src, dst):
        helper.exchange_files = native_exchange  # Let the rollback run normally.
        try:
            fd = os.open(dst, os.O_WRONLY | os.O_NONBLOCK)
        except BlockingIOError:
            pass
        else:
            os.close(fd)
            raise AssertionError('open for writing was not excluded')
        native_exchange(src, dst)
    with patch.object(helper, 'exchange_files', break_lease):
        code, _, _ = run_in_process('commit', [race_board, race_backup, race_lock, exp, boards, backups], b'new')
    assert code == 6 and race_board.read_bytes() == b'base-v1' and race_backup.read_bytes() == b'base-bak'
    assert not list(boards.glob('.omarchyform-*'))

    post_replace_done = [False]
    def edit_after_exchange(src, dst):
        native_exchange(src, dst)
        if not post_replace_done[0] and dst == str(race_board):
            post_replace_done[0] = True
            atomic_replace(race_board, b'external-right-after-replace')
    helper.exchange_files = edit_after_exchange
    try:
        code, out, _ = run_in_process(
            'commit',
            [race_board, race_backup, race_lock, exp, boards, backups, race_versions, versions_root, 'always'],
            b'our-commit-body',
        )
    finally:
        helper.exchange_files = native_exchange
    assert code == 0 and post_replace_done[0]
    external_rev = helper.revision(str(race_board))
    assert out != external_rev, 'commit must return staged revision, never a subsequent external edit'
    # Next commit using the returned revision therefore detects the external edit as stale (7).
    stale_next = run('commit', [race_board, race_backup, race_lock, out, boards, backups], b'must-not-clobber')
    assert stale_next.returncode == 7 and race_board.read_bytes() == b'external-right-after-replace'

    # 9. External edit landing in the final window AFTER ensure_unchanged and
    #    BEFORE RENAME_EXCHANGE is detected on the evicted file and swapped back.
    race_board.write_bytes(b'pre-exchange')
    race_backup.write_bytes(b'untouched-bak')
    for child in list(race_versions.iterdir()):
        child.unlink()
    (race_versions / '20200101-000000.json').write_bytes(b'v0')
    exp = helper.revision(str(race_board))
    code, out, _ = run_in_process(
        'commit',
        [race_board, race_backup, race_lock, exp, boards, backups, race_versions, versions_root, 'always'],
        b'loses-exchange-race',
        on_after_check=lambda n: atomic_replace(race_board, b'won-last-nanosecond') if n == 1 else None,
    )
    assert code == 7 and out == helper.revision(str(race_board))
    assert race_board.read_bytes() == b'won-last-nanosecond', 'RENAME_EXCHANGE swapped the newer edit back'
    assert race_backup.read_bytes() == b'untouched-bak', 'backup untouched when exchange detects race'
    assert sorted(p.name for p in race_versions.iterdir()) == ['20200101-000000.json']

    # 10. Filesystems rejecting renameat2 flags (EINVAL, e.g. NFS/eCryptfs/FUSE):
    #     new-board creation falls back only to kernel-atomic os.link (failing closed
    #     if os.link is also unsupported), and existing-board replacement fails closed
    #     rather than falling back to non-atomic check-then-replace.
    native_renameat2 = helper.renameat2
    native_link = helper.os.link
    def einval_renameat2(src, dst, flags):
        raise OSError(errno.EINVAL, 'renameat2 unsupported fixture')
    helper.renameat2 = einval_renameat2
    try:
        fallback_board = boards / 'fallback.json'
        fallback_backup = backups / 'fallback.bak'
        code, out, _ = run_in_process('commit', [fallback_board, fallback_backup, race_lock, '', boards, backups], b'v1-via-link')
        assert code == 0 and fallback_board.read_bytes() == b'v1-via-link' and out == helper.revision(str(fallback_board))
        # Concurrent creation still collides atomically under os.link fallback.
        code, out, _ = run_in_process('commit', [fallback_board, fallback_backup, race_lock, '', boards, backups], b'collision')
        assert code == 7 and fallback_board.read_bytes() == b'v1-via-link'
        # Updating an existing board MUST fail closed when RENAME_EXCHANGE gives EINVAL.
        failed_closed = False
        try:
            run_in_process('commit', [fallback_board, fallback_backup, race_lock, helper.revision(str(fallback_board)), boards, backups], b'must-not-replace')
        except OSError as err:
            failed_closed = err.errno == errno.EINVAL
        assert failed_closed, 'existing-board commit must fail closed without RENAME_EXCHANGE'
        assert fallback_board.read_bytes() == b'v1-via-link' and not fallback_backup.exists()
        assert not list(boards.glob('.omarchyform-*')) and not list(backups.glob('.omarchyform-*'))

        # A writer can reclaim the source name as soon as the hard link
        # publishes the destination. Move cleanup must never unlink that edit.
        moving, moved = boards / 'before.json', boards / 'after.json'
        moving.write_bytes(b'original')
        def link_then_replace(old, new, **kwargs):
            native_link(old, new, **kwargs)
            if new == str(moved):
                atomic_replace(moving, b'new writer')
        helper.os.link = link_then_replace
        code, _, _ = run_in_process('move', [boards, moving.name, boards, moved.name])
        assert code == 0 and moved.read_bytes() == b'original'
        assert moving.is_file() and moving.read_bytes() == b'new writer', 'move unlinked a later edit'
        assert not list(boards.glob('.omarchyform-park-*'))

        # New-board creation also fails closed if neither renameat2 nor os.link is supported.
        def eopnotsupp_link(*args, **kwargs):
            raise OSError(errno.EOPNOTSUPP, 'os.link unsupported fixture')
        helper.os.link = eopnotsupp_link
        fresh_no_link = boards / 'no-link.json'
        link_failed_closed = False
        try:
            run_in_process('commit', [fresh_no_link, backups / 'no-link.bak', race_lock, '', boards, backups], b'nope')
        except OSError as err:
            link_failed_closed = err.errno == errno.EOPNOTSUPP
        assert link_failed_closed and not fresh_no_link.exists()
        try:
            run_in_process('move', [boards, moved.name, boards, fresh_no_link.name])
            raise AssertionError('move requires no-clobber publication')
        except OSError as err:
            assert err.errno == errno.EOPNOTSUPP
        assert moved.read_bytes() == b'original' and not fresh_no_link.exists()
        assert not list(boards.glob('.omarchyform-park-*'))
    finally:
        helper.renameat2 = native_renameat2
        helper.os.link = native_link

    # 11. snapshot releases the board lock before streaming bytes to stdout.
    snap_board = boards / 'snap-lock.json'
    snap_lock = root / 'snap-lock.lock'
    snap_board.write_bytes(b'snapshot-payload')
    lock_free_during_stream = [False]
    class LockCheckBuffer(io.BytesIO):
        def write(self, data):
            assert_lock_free(snap_lock)
            lock_free_during_stream[0] = True
            return super().write(data)
    saved_stdout = helper.sys.stdout
    buf = LockCheckBuffer()
    wrapper = io.StringIO()
    wrapper.buffer = buf
    helper.sys.stdout = wrapper
    try:
        helper.run('snapshot', [str(snap_board), str(snap_lock), str(boards)], io.BytesIO(b''))
    finally:
        helper.sys.stdout = saved_stdout
    assert lock_free_during_stream[0] and buf.getvalue().endswith(b'\nsnapshot-payload')

    # 12. Conflict after RENAME_EXCHANGE when rollback itself fails: the evicted
    #     competing board is preserved in backups/*.conflict-* (never discarded)
    #     and the helper fails closed with exit 9 (distinct from exit 1, because
    #     our write remains installed at `board`).
    rb_board = boards / 'rollback-fail.json'
    rb_backup = backups / 'rollback-fail.bak'
    rb_board.write_bytes(b'initial-rb')
    rb_backup.write_bytes(b'keep-rb-bak')
    exp = helper.revision(str(rb_board))
    exchange_count = [0]
    def fail_second_exchange(src, dst):
        exchange_count[0] += 1
        if exchange_count[0] == 1:
            return native_exchange(src, dst)
        raise OSError(errno.EIO, 'injected rollback failure')
    helper.exchange_files = fail_second_exchange
    try:
        code, _, _ = run_in_process(
            'commit',
            [rb_board, rb_backup, race_lock, exp, boards, backups, race_versions, versions_root, 'always'],
            b'our-write-rb',
            on_after_check=lambda n: atomic_replace(rb_board, b'evicted-must-survive') if n == 1 else None,
        )
    finally:
        helper.exchange_files = native_exchange
    assert code == 9, f'rollback failure must fail closed with 9, got {code}'
    assert rb_board.read_bytes() == b'our-write-rb'
    assert rb_backup.read_bytes() == b'keep-rb-bak'
    conflicts = sorted(backups.glob('rollback-fail.bak.conflict-*'))
    assert len(conflicts) == 1 and conflicts[0].read_bytes() == b'evicted-must-survive'
    assert not list(boards.glob('.omarchyform-*'))

    # A conflict backup on another filesystem is only a snapshot. The
    # competing editor may still hold the original after rollback fails.
    remote_backup = backups / 'remote.bak'
    remote_board = boards / 'remote.json'
    remote_board.write_bytes(b'initial')
    competing = boards / 'competing.json'
    competing.write_bytes(b'other writer')
    exchange_count[0] = 0
    def cross_backup(old, new):
        if Path(old).parent == boards and Path(new).parent == backups:
            raise OSError(errno.EXDEV, 'cross-device backup')
        native_move(old, new)
    with competing.open('ab', buffering=0) as writer, patch.object(helper, 'move_new', cross_backup), \
            patch.object(helper, 'exchange_files', fail_second_exchange):
        code, reply, _ = run_in_process(
            'commit', [remote_board, remote_backup, race_lock, '-', boards, backups], b'published',
            on_after_check=lambda n: competing.rename(remote_board))
        assert code == 9 and remote_board.read_bytes() == b'published'
        writer.write(b'-late')
    snapshot, = backups.glob('remote.bak.conflict-*')
    assert snapshot.read_bytes() == b'other writer'
    recovered, = boards.glob('.omarchyform-*')
    assert Path(reply) == recovered and recovered.read_bytes() == b'other writer-late'
    recovered.unlink()

    # 13. When rollback fails AND backups/ is unwritable, the evicted competing
    #     board stays detached on disk rather than being unlinked by temp cleanup.
    ro_backups = root / 'ro-backups'
    ro_backups.mkdir(mode=0o700)
    ro_board = boards / 'rollback-ro.json'
    ro_backup = ro_backups / 'rollback-ro.bak'
    ro_board.write_bytes(b'initial-ro')
    exp = helper.revision(str(ro_board))
    exchange_count = [0]
    def fail_rollback_and_freeze_backups(src, dst):
        exchange_count[0] += 1
        if exchange_count[0] == 1:
            native_exchange(src, dst)
            os.chmod(ro_backups, 0o500)
            return
        raise OSError(errno.EIO, 'injected rollback failure')
    helper.exchange_files = fail_rollback_and_freeze_backups
    try:
        code, _, _ = run_in_process(
            'commit',
            [ro_board, ro_backup, race_lock, exp, boards, ro_backups],
            b'our-write-ro',
            on_after_check=lambda n: atomic_replace(ro_board, b'detached-evicted-bytes') if n == 1 else None,
        )
    finally:
        helper.exchange_files = native_exchange
        os.chmod(ro_backups, 0o700)
    assert code == 9, f'rollback failure with ro backups must fail closed with 9, got {code}'
    assert ro_board.read_bytes() == b'our-write-ro'
    detached = list(boards.glob('.omarchyform-*'))
    assert len(detached) == 1 and detached[0].read_bytes() == b'detached-evicted-bytes'
    detached[0].unlink()

    # 14. Conflict after RENAME_EXCHANGE when a third writer already replaced
    #     `board` before rollback: third writer stays at `board`, second writer's
    #     evicted edit is preserved in backups/*.conflict-*, exits 7 with 3rd rev.
    w3_board = boards / 'third-writer.json'
    w3_backup = backups / 'third-writer.bak'
    w3_board.write_bytes(b'v1')
    w3_backup.write_bytes(b'v0-bak')
    exp = helper.revision(str(w3_board))
    w3_step = [0]
    def third_writer_after_first_exchange(src, dst):
        w3_step[0] += 1
        native_exchange(src, dst)
        if w3_step[0] == 1:
            atomic_replace(w3_board, b'third-writer-edit')
    helper.exchange_files = third_writer_after_first_exchange
    try:
        code, out, _ = run_in_process(
            'commit',
            [w3_board, w3_backup, race_lock, exp, boards, backups],
            b'our-write-w3',
            on_after_check=lambda n: atomic_replace(w3_board, b'second-writer-edit') if n == 1 else None,
        )
    finally:
        helper.exchange_files = native_exchange
    assert code == 7 and out.split('\n')[0] == helper.revision(str(w3_board))
    assert w3_board.read_bytes() == b'third-writer-edit'
    assert w3_backup.read_bytes() == b'v0-bak'
    w3_conflicts = sorted(backups.glob('third-writer.bak.conflict-*'))
    assert len(w3_conflicts) == 1 and w3_conflicts[0].read_bytes() == b'second-writer-edit'
    assert out.split('\n')[1] == str(w3_conflicts[0])

    # 15. Third writer replaces `board` in the nanosecond right BEFORE the
    #     rollback RENAME_EXCHANGE: rollback restores 2nd writer to `board` and
    #     preserves 3rd writer (which landed in `staged`) in backups/*.conflict-*.
    rb3_board = boards / 'rollback-third.json'
    rb3_backup = backups / 'rollback-third.bak'
    rb3_board.write_bytes(b'v1')
    rb3_backup.write_bytes(b'v0-bak')
    exp = helper.revision(str(rb3_board))
    rb3_step = [0]
    def third_writer_before_rollback_exchange(src, dst):
        rb3_step[0] += 1
        if rb3_step[0] == 2:
            atomic_replace(rb3_board, b'third-writer-during-rollback')
        native_exchange(src, dst)
    helper.exchange_files = third_writer_before_rollback_exchange
    try:
        code, out, _ = run_in_process(
            'commit',
            [rb3_board, rb3_backup, race_lock, exp, boards, backups],
            b'our-write-rb3',
            on_after_check=lambda n: atomic_replace(rb3_board, b'second-writer-restored') if n == 1 else None,
        )
    finally:
        helper.exchange_files = native_exchange
    assert code == 7 and out.split('\n')[0] == helper.revision(str(rb3_board))
    assert rb3_board.read_bytes() == b'second-writer-restored'
    assert rb3_backup.read_bytes() == b'v0-bak'
    rb3_conflicts = sorted(backups.glob('rollback-third.bak.conflict-*'))
    assert len(rb3_conflicts) == 1 and rb3_conflicts[0].read_bytes() == b'third-writer-during-rollback'
    assert out.split('\n')[1] == str(rb3_conflicts[0])

    # A writer can open our short-lived replacement just before it is
    # swapped back. The recovered board must follow that file descriptor.
    opened = []
    def open_after_swap(src, dst):
        native_exchange(src, dst)
        if not opened:
            opened.append(open(dst, 'ab', buffering=0))
    with patch.object(helper, 'exchange_files', open_after_swap):
        code, _, _ = run_in_process(
            'commit', [rb3_board, rb3_backup, race_lock, '-', boards, backups], b'short-lived',
            on_after_check=lambda n: atomic_replace(rb3_board, b'restored'))
    with opened[0] as writer:
        writer.write(b'-late')
    assert code == 7 and rb3_board.read_bytes() == b'restored'
    assert any(p.read_bytes() == b'short-lived-late' for p in backups.glob('rollback-third.bak.conflict-*'))

    # 16. EIO on lstat(board) inside rollback_exchange fails closed with exit 9
    #     (never exit 7 with empty revision) and preserves the evicted board.
    eio_board = boards / 'rollback-eio.json'
    eio_backup = backups / 'rollback-eio.bak'
    eio_board.write_bytes(b'initial-eio')
    exp = helper.revision(str(eio_board))
    native_lstat = helper.os.lstat
    swapped_eio = [False]
    def exchange_then_mark(src, dst):
        native_exchange(src, dst)
        swapped_eio[0] = True
    def eio_on_board_lstat(path, *args, **kwargs):
        if swapped_eio[0] and str(path) == str(eio_board):
            raise OSError(errno.EIO, 'injected lstat EIO')
        return native_lstat(path, *args, **kwargs)
    helper.exchange_files = exchange_then_mark
    helper.os.lstat = eio_on_board_lstat
    try:
        code, out, _ = run_in_process(
            'commit',
            [eio_board, eio_backup, race_lock, exp, boards, backups],
            b'our-write-eio',
            on_after_check=lambda n: atomic_replace(eio_board, b'evicted-on-eio') if n == 1 else None,
        )
    finally:
        helper.exchange_files = native_exchange
        helper.os.lstat = native_lstat
    assert code == 9, f'lstat EIO must exit 9, got {code} {out!r}'
    assert eio_board.read_bytes() == b'our-write-eio'
    eio_conflicts = sorted(backups.glob('rollback-eio.bak.conflict-*'))
    assert len(eio_conflicts) == 1 and eio_conflicts[0].read_bytes() == b'evicted-on-eio'
    assert Path(out) == eio_conflicts[0]

    # 17. KeyboardInterrupt arriving right after exchange_files swaps does NOT
    #     let temporary-file cleanup unlink the evicted competing board.
    ki_board = boards / 'interrupt-after-swap.json'
    ki_backup = backups / 'interrupt-after-swap.bak'
    ki_board.write_bytes(b'initial-ki')
    exp = helper.revision(str(ki_board))
    def interrupt_after_swap(src, dst):
        native_exchange(src, dst)
        raise KeyboardInterrupt()
    helper.exchange_files = interrupt_after_swap
    interrupted = False
    try:
        run_in_process(
            'commit',
            [ki_board, ki_backup, race_lock, exp, boards, backups],
            b'our-write-ki',
            on_after_check=lambda n: atomic_replace(ki_board, b'evicted-must-survive-sigint') if n == 1 else None,
        )
    except KeyboardInterrupt:
        interrupted = True
    finally:
        helper.exchange_files = native_exchange
    assert interrupted, 'KeyboardInterrupt should propagate'
    assert ki_board.read_bytes() == b'our-write-ki'
    ki_detached = list(boards.glob('.omarchyform-*'))
    assert len(ki_detached) == 1 and ki_detached[0].read_bytes() == b'evicted-must-survive-sigint'
    ki_detached[0].unlink()

    # 18. A failed cross-filesystem move whose rollback also fails must
    # report where the original can be recovered, with versions untouched.
    trash = root / 'trash'
    trash.mkdir()
    histories = {boards: versions_root / 'v1', trash: versions_root / 'trash'}
    def failed_move(source, target, on_rollback):
        before = histories[source.parent] / source.name
        after = histories[target.parent] / target.name
        before.mkdir(parents=True)
        version = before / '20200101-000000.json'
        version.write_bytes(b'earlier')
        def move(old, new):
            if old == str(source):
                raise OSError(errno.EXDEV, 'cross-device fixture')
            if new == str(source):
                on_rollback()
            native_move(old, new)
        helper.move_new = move
        try:
            code, out, _ = run_in_process('move', [source.parent, source.name, target.parent, target.name,
                                                   before, after, versions_root])
        finally:
            helper.move_new = native_move
        park, = source.parent.glob('.omarchyform-park-*')
        assert stat.S_IMODE(park.stat().st_mode) == 0o700
        assert code == 9 and out == str(park / 'entry')
        assert version.read_bytes() == b'earlier' and not after.exists()
        assert not list(target.parent.glob('.omarchyform-move-*'))
        return Path(out)

    # A collision at publication, then a different writer takes the old name.
    original, taken = boards / 'moving.json', trash / 'taken.json'
    original.write_bytes(b'only copy')
    taken.write_bytes(b'already in trash')
    kept = failed_move(original, taken, lambda: original.write_bytes(b'new owner'))
    assert kept.read_bytes() == b'only copy'
    assert original.read_bytes() == b'new owner' and taken.read_bytes() == b'already in trash'

    # Restoring a folder runs out of space mid-copy, then
    # the filesystem refuses to put the folder back even with its name free.
    folder, restored = trash / 'folder', boards / 'restored'
    folder.mkdir()
    (folder / 'nested.json').write_bytes(b'only nested copy')
    def short_copy(copy):
        raise OSError(errno.ENOSPC, 'injected copy failure')
    def fail_put_back():
        raise OSError(errno.EIO, 'injected rollback failure')
    with patch.object(helper, 'sync_file', short_copy):
        kept = failed_move(folder, restored, fail_put_back)
    assert (kept / 'nested.json').read_bytes() == b'only nested copy'
    assert not folder.exists() and not restored.exists()

    # 19. Parking a board does not stop a writer with an open descriptor.
    # Edit the first file while copying its sibling. No folder timestamp
    # changes, but publishing this copy would discard the edit.
    tree = boards / 'work'
    tree.mkdir()
    for name in ('one.json', 'two.json'):
        (tree / name).write_bytes(b'current')
    native_sync = helper.sync_file
    copied = []
    def copy_then_edit(new):
        native_sync(new)
        copied.append(Path(new.name).name)
        if len(copied) == 2:
            writers[copied[0]].write(b'-edited')
    def cross_tree(old, new):
        if old == str(tree):
            raise OSError(errno.EXDEV, 'cross-device fixture')
        native_move(old, new)
    with (tree / 'one.json').open('ab', buffering=0) as one, (tree / 'two.json').open('ab', buffering=0) as two:
        writers = {'one.json': one, 'two.json': two}
        with patch.object(helper, 'move_new', cross_tree), patch.object(helper, 'sync_file', copy_then_edit):
            code, _, _ = run_in_process('move', [boards, 'work', trash, 'work'])
    assert code == 7 and (tree / copied[0]).read_bytes() == b'current-edited'
    assert not (trash / 'work').exists() and not list(trash.glob('.omarchyform-move-*'))

    # An edit during publication is too late to cancel the move. Keep
    # both the published board and the edit, and tell the library where.
    source = boards / 'cross.json'
    source.write_bytes(b'published')
    with source.open('ab', buffering=0) as writer:
        def publish_then_edit(old, new):
            crossing(old, new)
            writer.write(b'-then-edited')
        with patch.object(helper, 'move_new', publish_then_edit):
            code, out, _ = run_in_process('move', [boards, source.name, trash, 'late.json'])
    assert code == 0 and not source.exists() and (trash / 'late.json').read_bytes() == b'published'
    assert Path(out).read_bytes() == b'published-then-edited'

    # Even a clean folder copy must retain every original. Its versions
    # follow the published folder, including when a later write lands.
    history = histories[boards] / 'work' / 'one.json'
    history.mkdir(parents=True)
    (history / '20200101-000000.json').write_bytes(b'earlier')
    destination = histories[trash] / 'work'
    initial = (tree / 'one.json').read_bytes()
    with (tree / 'one.json').open('ab', buffering=0) as writer, patch.object(helper, 'move_new', cross_tree):
        code, out, _ = run_in_process('move', [boards, 'work', trash, 'work',
                                                history.parent, destination, versions_root])
        assert code == 0 and out and not tree.exists()
        writer.write(b'-later')
    assert (Path(out) / 'one.json').read_bytes() == initial + b'-later'
    assert (trash / 'work' / 'one.json').read_bytes() == initial
    assert (destination / 'one.json' / '20200101-000000.json').read_bytes() == b'earlier'
    assert not history.parent.exists() and not list(trash.glob('.omarchyform-move-*'))

    # A later rename, trash and purge of the containing folder cannot take
    # the recovery file with it. An unsupported rename can also lead to a
    # cross-device copy when the attempted hard link returns EXDEV.
    parent = boards / 'parent'
    parent.mkdir()
    nested = parent / 'nested.json'
    nested.write_bytes(b'original')
    def unsupported_nested(old, new):
        if old == str(nested):
            raise OSError(errno.EINVAL, 'rename flags unavailable')
        native_move(old, new)
    def cross_link(old, new, **kwargs):
        if new == str(trash / 'nested.json'):
            raise OSError(errno.EXDEV, 'cross-device link')
        native_link(old, new, **kwargs)
    with patch.object(helper, 'move_new', unsupported_nested), patch.object(os, 'link', cross_link):
        code, out, _ = run_in_process('move', [boards, 'parent/nested.json', trash, 'nested.json'])
    assert code == 0 and out and not nested.exists()
    assert run('move', [boards, 'parent', trash, 'parent']).returncode == 0
    assert run('purge', [trash, 'parent']).returncode == 0
    assert Path(out).read_bytes() == b'original'

    # Recovery folders left by older versions or on a nested mount stay
    # protected even when the trash entry is a parent of the hidden folder.
    older = trash / 'earlier' / 'nested' / '.omarchyform-park-abc123_4'
    older.mkdir(parents=True)
    (older / 'entry').write_bytes(b'only copy')
    (trash / 'earlier' / 'other.json').write_bytes(b'other')
    result = run('purge', [trash, 'earlier'])
    assert result.returncode == 9 and result.stdout.decode() == str(older)
    assert (older / 'entry').read_bytes() == b'only copy'
    assert (trash / 'earlier' / 'other.json').read_bytes() == b'other'

    # 20. An interrupt just after the source rename can arrive before the
    # copy even starts. Cleanup must leave the original somewhere recoverable.
    (boards / 'cross.json').write_bytes(b'before-interrupt')
    native_rename = os.rename
    def interrupt_park(old, new):
        native_rename(old, new)
        if old == str(boards / 'cross.json'):
            raise KeyboardInterrupt()
    helper.move_new = crossing
    helper.os.rename = interrupt_park
    try:
        run_in_process('move', [boards, 'cross.json', trash, 'interrupted.json'])
        raise AssertionError('interrupt must propagate')
    except KeyboardInterrupt:
        pass
    finally:
        helper.os.rename = native_rename
        helper.move_new = native_move
    survivors = [boards / 'cross.json', *boards.glob('.omarchyform-park-*/entry')]
    assert any(p.is_file() and p.read_bytes() == b'before-interrupt' for p in survivors)
    assert not (trash / 'interrupted.json').exists()

    # Once the new board is visible, a second helper must not be able to
    # save a version until the previous occupant's history is out of the way.
    # Probe from a separate open description at the actual rename.
    shared = versions_root / 'v1' / 'history-lock.json'
    reused = boards / 'history-lock.json'
    checked = []
    def assert_excluded(mode):
        fd = os.open(versions_root, os.O_RDONLY | os.O_DIRECTORY)
        try:
            fcntl.flock(fd, mode | fcntl.LOCK_NB)
            raise AssertionError('history cleanup and save could run together')
        except BlockingIOError:
            checked.append(mode)
        finally:
            os.close(fd)

    native_aside = helper.set_history_aside
    def clear_history(path, root):
        if Path(path) == shared:
            assert reused.read_bytes() == b'arrived'
            assert_excluded(fcntl.LOCK_SH)
        native_aside(path, root)

    for action in ('move', 'publish'):
        source = (boards if action == 'move' else trash) / 'arriving.json'
        source.write_bytes(b'arrived')
        shared.mkdir(parents=True, exist_ok=True)
        (shared / '20200101-000000.json').write_bytes(b'stale')
        request = ([boards, source.name, boards, reused.name, versions_root / 'v1' / source.name,
                    shared, versions_root] if action == 'move' else [boards, 'history-lock', source, versions_root])
        with patch.object(helper, 'set_history_aside', clear_history):
            assert run_in_process(action, request)[0] == 0
        assert not shared.exists()
        aside = sorted((versions_root / 'replaced').glob('*~history-lock.json'))[-1]
        assert (aside / '20200101-000000.json').read_bytes() == b'stale', 'set aside, not deleted'
        def guarded_swap(src, dst):
            assert_excluded(fcntl.LOCK_EX)
            native_exchange(src, dst)
        with patch.object(helper, 'exchange_files', guarded_swap):
            assert run_in_process('commit', [reused, backups / 'reused.bak', race_lock, '-', boards, backups,
                                             shared, versions_root, 'spaced'], b'next')[0] == 0
        assert [f.read_bytes() for f in shared.iterdir()] == [b'arrived']
        reused.unlink()
    assert checked == [fcntl.LOCK_SH, fcntl.LOCK_EX] * 2

print('ok — private filesystem transport: titles absent from argv/environment, no children, commit/backup/conflict/collision semantics')
