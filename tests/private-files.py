#!/usr/bin/env python3
"""Exercise the native private transport and its process metadata on Linux."""
import errno
import fcntl
import importlib.util
import io
import os
import socket
import stat
from pathlib import Path
import subprocess
import sys
import tempfile
import time

HELPER = Path(__file__).resolve().parent.parent / 'BoardFiles.py'


def message(op, args, body=b''):
    return ('\0'.join([op, str(len(args)), *map(str, args)]) + '\0').encode() + body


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
    helper.run('move', [str(boards), 'cross.json', str(backups), 'cross.json'], None)
    assert (backups / 'cross.json').read_bytes() == b'across'
    assert not (boards / 'cross.json').exists()
    (boards / 'cross.json').write_bytes(b'preserved')
    try:
        helper.run('move', [str(boards), 'cross.json', str(backups), 'cross.json'], None)
        raise AssertionError('collision must fail')
    except FileExistsError:
        pass
    assert (boards / 'cross.json').read_bytes() == b'preserved'
    assert (backups / 'cross.json').read_bytes() == b'across'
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
    staged_export.unlink()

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

print('ok — private filesystem transport: titles absent from argv/environment, no children, commit/backup/conflict/collision semantics')
