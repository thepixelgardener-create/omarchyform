#!/usr/bin/env python3
"""Check the save and restore barriers on real files, including injected I/O errors."""
import errno
import io
import os
import stat
import sys
import tempfile
from contextlib import ExitStack, nullcontext, redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import BoardFiles as helper


def exercise(action, failure=None):
    with ExitStack() as stack:
        root = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix='omarchyform-sync-'))).resolve()
        boards, backups, versions = root / 'boards', root / 'backups', root / 'versions'
        for folder in (boards, backups, versions):
            folder.mkdir()
        board = boards / 'work/sub/plan.json'
        backup = backups / 'v2/work/sub/plan.json.bak'
        history = versions / 'v1/work/sub/plan.json'
        lock = root / 'lock'
        old, new = b'board before', b'board after'
        fresh = action == 'create'
        keep_version = action in ('commit', 'restore')
        if not fresh:
            board.parent.mkdir(parents=True)
            board.write_bytes(old)
            original = stack.enter_context(board.open('rb'))
        if failure and not fresh:
            backup.parent.mkdir(parents=True)
            backup.write_bytes(b'previous backup')
        expected = helper.revision(str(board))
        if action == 'restore':
            history.mkdir(parents=True)
            chosen = history / '20200101-000000.json'
            chosen.write_bytes(new)
            args = [board, history, chosen.name, backup, lock, expected, boards, backups, versions]
        else:
            args = [board, backup, lock, expected, boards, backups]
            if keep_version or fresh:
                args.extend([history, versions, 'fresh' if fresh else 'always'])

        # Observe which inodes and directory entries actually reach fsync,
        # regardless of staging names or extra barriers. A buffered write
        # whose bytes have not reached the descriptor cannot count.
        fsync = os.fsync
        data_synced = set()
        names_synced = set()
        # A newly made subdirectory also needs its name in its parent's
        # directory to survive. A sync before its creation cannot count.
        folders = [board.parent if fresh else backup.parent]
        if keep_version:
            folders.append(history)
        missing = {p for folder in folders for p in (folder, *folder.parents) if not p.exists()}
        requested = [failure] if failure else []
        if failure == 'rollback directory':
            requested.insert(0, 'board directory')  # Force the rollback first.
        injected = []

        def published():
            return board.is_file() and board.read_bytes() == new

        def sync(fd):
            fd = fd if isinstance(fd, int) else fd.fileno()
            info = os.fstat(fd)
            descriptor = Path(f'/proc/self/fd/{fd}')
            path = Path(os.readlink(descriptor))
            point = None
            if stat.S_ISREG(info.st_mode):
                contents = descriptor.read_bytes()
                if path.parent == board.parent and contents == new and not published():
                    point = 'board'
                elif path.parent == backup.parent and contents == old and not published():
                    point = 'backup'
                elif path.parent == history and contents == old:
                    point = 'version'
                if point:
                    data_synced.add((info.st_dev, info.st_ino))
            elif stat.S_ISDIR(info.st_mode):
                missing.difference_update({p for p in missing if p.parent == path and p.is_dir()})
                if path == board.parent and published():
                    point = 'board directory'
                elif path == board.parent and injected and not fresh:
                    point = 'rollback directory'
                elif path == backup.parent and backup.is_file() and backup.read_bytes() == old:
                    point = 'backup directory'
                elif path == backup.parent and not published() and any(
                        f.is_file() and f.read_bytes() == old for f in path.iterdir()):
                    point = 'pending backup'
                elif path == history and any(f.read_bytes() == old for f in history.glob('*.json')):
                    point = 'version directory'
                if point and point not in names_synced:
                    if not fresh and point != 'version directory':
                        assert os.fstat(original.fileno()).st_nlink, f'original lost before syncing {point}'
                    names_synced.add(point)
            if requested and requested[0] == point:
                injected.append(requested.pop(0))
                raise OSError(errno.EIO, 'injected sync failure')
            fsync(fd)

        reply = io.StringIO()
        code = 0
        with patch.object(os, 'fsync', sync), redirect_stdout(reply):
            try:
                op = 'restore' if action == 'restore' else 'commit'
                helper.run(op, list(map(str, args)), io.BytesIO(new + b'\0' if op == 'commit' else b''))
            except SystemExit as error:
                code = error.code
            except OSError as error:
                if not injected or error.errno != errno.EIO:
                    raise
                code = 1  # As in BoardFiles.py's command entry point.

        if failure:
            assert not requested, (action, requested, 'missing barrier')
            assert code != 0, (action, failure, 'reported success')
            if failure in ('board', 'backup', 'pending backup', 'version'):
                if fresh:
                    assert not board.exists()
                else:
                    assert os.path.samefile(original.fileno(), board) and board.read_bytes() == old
                    assert backup.read_bytes() == b'previous backup'
                    assert not any(f.read_bytes() == old for f in history.glob('*.json'))
            elif fresh:
                assert code == 12 and reply.getvalue() == str(board) and published()
            elif failure == 'backup directory':
                assert code == 12 and published() and backup.read_bytes() == old
                assert os.path.samefile(original.fileno(), reply.getvalue()), 'wrong recovery path'
                assert Path(reply.getvalue()).read_bytes() == old
            else:
                assert board.read_bytes() == old and backup.read_bytes() == b'previous backup'
                assert 'rollback directory' in names_synced, 'unsynced rollback'
                if failure == 'rollback directory':
                    assert code == 12 and Path(reply.getvalue()).read_bytes() == new
            return

        assert code == 0 and reply.getvalue() == helper.revision(str(board)) and published()
        files = [board]
        required = {'board directory'}
        if not fresh:
            assert backup.read_bytes() == old
            files.append(backup)
            required.update(('pending backup', 'backup directory'))
        if keep_version:
            kept, = [f for f in history.glob('*.json') if f.read_bytes() == old]
            files.append(kept)
            required.add('version directory')
        for f in files:
            info = f.stat()
            assert (info.st_dev, info.st_ino) in data_synced, (action, 'unsynced data', f)
        assert required <= names_synced, (action, 'unsynced names', required - names_synced)
        assert not missing, (action, 'unsynced new folders', missing)


for operation in ('commit', 'restore', 'create', 'no history'):
    exercise(operation)
    for fault in ('board', 'board directory'):
        exercise(operation, fault)
    if operation != 'create':
        for fault in ('backup', 'pending backup', 'backup directory', 'rollback directory'):
            exercise(operation, fault)
    if operation in ('commit', 'restore'):
        for fault in ('version', 'version directory'):
            exercise(operation, fault)

print('ok — durable saves and restores: file contents, directory entries and sync failures')


def interrupted_save(point):
    # Exit without finally/close at the actual exchange and rotation. This
    # verifies recoverability after process death. The tests above check
    # the extra disk barriers that a process death alone cannot exercise.
    with tempfile.TemporaryDirectory(prefix='omarchyform-exit-') as name:
        root = Path(name)
        board, backup = root / 'board.json', root / 'board.bak'
        board.write_bytes(b'old')
        backup.write_bytes(b'older')
        args = list(map(str, (board, backup, root / 'lock', '-')))
        pid = os.fork()
        if pid == 0:
            try:
                exchange, rotate = helper.exchange_files, os.replace
                def swap(src, dst):
                    exchange(src, dst)
                    if point == 'exchange':
                        os._exit(77)
                def replace(src, dst):
                    if point == 'before backup':
                        os._exit(77)
                    rotate(src, dst)
                    os._exit(77)
                with patch.object(helper, 'exchange_files', swap), patch.object(os, 'replace', replace):
                    helper.run('commit', args, io.BytesIO(b'new\0'))
            finally:
                os._exit(1)
        assert os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) == 77
        assert board.read_bytes() == b'new'
        assert backup.read_bytes() == (b'old' if point == 'after backup' else b'older')
        assert any(p.read_bytes() == b'old' for p in root.glob('.omarchyform-*'))
        with redirect_stdout(io.StringIO()):
            helper.run('commit', args, io.BytesIO(b'next\0'))
        assert board.read_bytes() == b'next' and backup.read_bytes() == b'new'
        assert any(p.read_bytes() == b'old' for p in root.glob('.omarchyform-*'))


for interruption in ('exchange', 'before backup', 'after backup'):
    interrupted_save(interruption)


def failed_publication(action):
    with tempfile.TemporaryDirectory(prefix='omarchyform-late-sync-') as name:
        root = Path(name)
        source, target = root / 'source', root / 'target'
        source.mkdir()
        target.mkdir()
        old, new = source / 'work.json', target / 'work.json'
        old.write_bytes(b'original')
        versions = root / 'versions'
        history = versions / 'v1' / old.name
        history.mkdir(parents=True)
        stamp = '20201201-010101.json'
        (history / stamp).write_bytes(b'earlier')
        trashed = versions / 'trash' / new.name
        op = 'move' if action == 'rename' else action
        request = {'publish': [target, 'work', old, versions], 'export': [old, new, source],
                   'commit': [new, root / 'backup', root / 'lock', '', target, root, history, versions, 'fresh'],
                   'move': [source, old.name, target, new.name, history, trashed, versions]}[op]
        fsync = os.fsync
        move = helper.move_new
        def cross_device(src, dst):
            if action == 'move' and Path(src) == old:
                raise OSError(errno.EXDEV, 'different filesystems')
            move(src, dst)
        def fail(fd):
            if os.path.samefile(fd, target) and new.exists():
                raise OSError(errno.EIO, 'destination directory')
            fsync(fd)
        reply = io.StringIO()
        with patch.object(os, 'fsync', fail), patch.object(helper, 'move_new', cross_device), redirect_stdout(reply):
            try:
                helper.run(op, list(map(str, request)), io.BytesIO(b'original\0'))
                raise AssertionError('late directory sync falsely acknowledged')
            except SystemExit as error:
                assert error.code == 12
        assert new.read_bytes() == b'original'
        if op == 'move':
            assert not old.exists()
            recovery = Path(reply.getvalue())
            assert recovery.read_bytes() == b'original'
            assert recovery == new if action == 'rename' else recovery.parent.parent == source
            assert (trashed / stamp).read_bytes() == b'earlier'
            with redirect_stdout(io.StringIO()):
                restore = [target, new.name, source, old.name, trashed, history, versions]
                helper.run('move', list(map(str, restore)), io.BytesIO())
            assert old.read_bytes() == b'original' and (history / stamp).read_bytes() == b'earlier'
        else:
            assert Path(reply.getvalue()) == new
            # An export's staged file is a copy of a board still in the library.
            assert not old.exists() if action == 'export' else old.read_bytes() == b'original'
            if action in ('commit', 'publish'):
                assert not history.exists(), 'a new board inherited a previous board’s history'


for operation in ('publish', 'export', 'move', 'rename', 'commit'):
    failed_publication(operation)

with tempfile.TemporaryDirectory(prefix='omarchyform-dir-') as name:
    root = Path(name)
    path = root / 'folder'
    for action in ('mkdir', 'purge'):
        reply = io.StringIO()
        with patch.object(helper, 'sync_parent', side_effect=OSError(errno.EIO, 'directory')), redirect_stdout(reply):
            try:
                helper.run(action, [str(root), path.name], io.BytesIO())
                raise AssertionError('late directory sync falsely acknowledged')
            except SystemExit as error:
                assert error.code == 12
        assert path.is_dir() == (action == 'mkdir')
        assert Path(reply.getvalue()) == (path if action == 'mkdir' else root)

# A non-regular entry appearing during exchange must not hide a recovery
# path, whether it was the evicted entry or arrived during rollback.
for evict_link in (False, True):
    with tempfile.TemporaryDirectory(prefix='omarchyform-rollback-') as name:
        root = Path(name)
        board = root / 'board.json'
        board.write_bytes(b'original')
        swap = helper.exchange_files
        def intervene(src, dst):
            if board.read_bytes() == b'new':
                raise OSError(errno.EIO, 'rollback')
            board.unlink()
            if evict_link:
                board.symlink_to(root / 'missing')
            else:
                board.write_bytes(b'competing')
            swap(src, dst)
            if not evict_link:
                board.unlink()
                board.symlink_to(root / 'missing')
        reply = io.StringIO()
        args = list(map(str, [board, root / 'backup', root / 'lock', '-']))
        with patch.object(helper, 'exchange_files', intervene), redirect_stdout(reply):
            try:
                helper.run('commit', args, io.BytesIO(b'new\0'))
                raise AssertionError('failed rollback falsely acknowledged')
            except SystemExit as error:
                assert error.code == 9
        recovery = Path(reply.getvalue())
        if evict_link:
            assert board.read_bytes() == b'new' and recovery.is_symlink()
        else:
            assert board.is_symlink() and recovery.read_bytes() == b'competing'

# Verify the real scan boundary without creating thousands of disk entries.
with tempfile.TemporaryDirectory(prefix='omarchyform-trash-') as name:
    root = Path(name)
    (root / '20261216-105100~~a.json').write_bytes(b'trash')
    with os.scandir(root) as entries:
        entry = next(entries)
    for count in (helper.MAX_TRASH_SCAN, helper.MAX_TRASH_SCAN + 1):
        output = io.StringIO()
        with patch.object(os, 'scandir', return_value=nullcontext([entry] * count)), redirect_stdout(output):
            try:
                helper.run('trashscan', [str(root)], io.BytesIO())
                assert count == helper.MAX_TRASH_SCAN
            except SystemExit as error:
                assert count > helper.MAX_TRASH_SCAN and error.code == 5
        assert output.getvalue().count('\n') == helper.MAX_TRASH_SCAN

print('ok — abrupt exit during exchange and backup rotation, post-publication sync errors and bounded trash recovery')
