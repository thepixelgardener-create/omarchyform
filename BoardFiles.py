#!/usr/bin/env python3
"""Private board filesystem operations. Paths arrive on stdin, never argv.

No child processes: directory and file names never reach utility arguments.
The shell keeps image decoding/clipboard operations; both entry points share
this implementation for board operations and their lock/revision protocol.
"""
import datetime
import errno
import fcntl
import io
import os
import re
import stat
import sys
from contextlib import contextmanager

# shutil, tempfile and ctypes cost about 35 ms to import, more than Python's
# own start. They are imported by the operations that use them, so a revision,
# a size or a path check, which the board asks for most, starts in about 20.

MAX_BOARD_BYTES = 33554432
os.umask(0o077)


def refuse(code=3):
    raise SystemExit(code)


def confined(base, relative):
    if not os.path.isdir(base) or not relative or relative.startswith('/'):
        refuse()
    current = base
    for part in relative.split('/'):
        if part in ('', '.', '..') or any(ord(c) < 32 or ord(c) == 127 for c in part):
            refuse()
        current = os.path.join(current, part)
        if os.path.islink(current):
            refuse()
    return current


def under(path, root):
    if root:
        if not path.startswith(root + '/'):
            refuse()
        confined(root, path[len(root) + 1:])


def revision(path):
    if not os.path.isfile(path):
        return ''
    return revision_of(os.stat(path))


def revision_of(info):
    stamp = datetime.datetime.fromtimestamp(info.st_mtime_ns // 1000000000).astimezone()
    time = stamp.strftime('%Y-%m-%d%H:%M:%S') + '.%09d' % (info.st_mtime_ns % 1000000000) + stamp.strftime('%z')
    return f'{info.st_size}|{info.st_ino}|{time}'


def fits(path):
    if os.path.isfile(path) and os.stat(path).st_size > MAX_BOARD_BYTES:
        refuse(5)


def bounded(source, sink):
    # Copy at most a board's worth. A size asked for first and a read made
    # afterwards are two looks at a file that may change between them; this
    # bounds the bytes actually read, so a file that grows meanwhile is
    # refused with 5 rather than read whole.
    remaining = MAX_BOARD_BYTES + 1
    while remaining:
        block = source.read(min(65536, remaining))
        if not block:
            return
        sink.write(block)
        remaining -= len(block)
    refuse(5)


def open_plain(path, missing_ok=False):
    # One open, then everything about the file is asked of that descriptor.
    # Not blocking and not following a link, so a FIFO cannot hold the caller
    # at open(); a link, a socket, a FIFO, a folder or a device is refused (3)
    # before a byte of it is read. A missing file is (None, None) if allowed.
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC)
    except FileNotFoundError:
        if missing_ok:
            return None, None
        refuse()
    except OSError as error:
        # ELOOP is a link at the end of the path, ENXIO a socket.
        if error.errno in (errno.ELOOP, errno.ENXIO):
            refuse()
        raise
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode):
        os.close(fd)
        refuse()
    return os.fdopen(fd, 'rb'), info


def read_bounded(path):
    # One open, then everything about the file is asked of that descriptor.
    # Not blocking, so a FIFO cannot hold the helper at open(); anything that
    # is not a regular file reads as nothing, as a missing one does.
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)
    except FileNotFoundError:
        return b''
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode):
        os.close(fd)
        return b''
    with os.fdopen(fd, 'rb') as stream:
        if info.st_size > MAX_BOARD_BYTES:
            refuse(5)
        data = io.BytesIO()
        bounded(stream, data)
        return data.getvalue()


def parents(path):
    os.makedirs(os.path.dirname(path) or '.', mode=0o700, exist_ok=True)


@contextmanager
def locked(path):
    parents(path)
    try:
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, 0o600)
    except OSError as error:
        if error.errno in (errno.ELOOP, errno.ENXIO, errno.EISDIR):
            refuse()
        raise
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode):
        os.close(fd)
        refuse()
    with os.fdopen(fd, 'a+b') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


@contextmanager
def temporary(folder, prefix='.omarchyform-'):
    import tempfile
    fd, path = tempfile.mkstemp(dir=folder, prefix=prefix)
    os.close(fd)
    try:
        yield path
    finally:
        if os.path.lexists(path):
            os.unlink(path)


def move_new(source, destination):
    # Linux renameat2(RENAME_NOREPLACE), like mv -nT without a race between
    # checking the destination and renaming. Applies to directories as well.
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    rename = libc.renameat2
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    if rename(-100, os.fsencode(source), -100, os.fsencode(destination), 1):
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


# Earlier versions of a board: the file a save is about to replace, kept in a
# folder of the board's own outside the boards tree. A board is saved every
# time typing pauses, so not every save is kept: one at most every ten
# minutes, forty a board, and no more than two boards' worth of bytes, the
# oldest going first. The name is when it was kept, in UTC.
VERSION_NAME = re.compile(r'^\d{8}-\d{6}\.json$')
VERSION_STAMP = '%Y%m%d-%H%M%S'
VERSION_GAP_SECONDS = 600
MAX_VERSIONS = 40
MAX_VERSIONS_LISTED = 200
MAX_VERSION_BYTES = 2 * MAX_BOARD_BYTES


def parse_version_time(name):
    if not VERSION_NAME.match(name):
        return None
    try:
        return datetime.datetime.strptime(name[:15], VERSION_STAMP).replace(tzinfo=datetime.timezone.utc)
    except ValueError:
        return None


def versions_in(folder):
    # Oldest first. Only plain files named with valid timestamps: a link or
    # anything else someone put there is not a version.
    try:
        names = sorted(name for name in os.listdir(folder) if parse_version_time(name) is not None)
    except OSError:
        return []
    out = []
    for name in names:
        path = os.path.join(folder, name)
        try:
            if stat.S_ISREG(os.lstat(path).st_mode):
                out.append(name)
        except OSError:
            pass
    return out


def same_bytes(original, info, other):
    # Whether the open board is byte for byte the version kept last.
    try:
        kept, kept_info = open_plain(other)
    except (OSError, SystemExit):
        return False
    with kept:
        if kept_info.st_size != info.st_size:
            return False
        original.seek(0)
        remaining = MAX_BOARD_BYTES + 1
        while remaining:
            block = original.read(min(65536, remaining))
            if not block:
                return not kept.read(1)
            if kept.read(len(block)) != block:
                return False
            remaining -= len(block)
        return False


def keep_version(original, info, folder, root, always, fresh=False):
    # Called by replace_board, with the board's lock held and the board it is
    # about to replace open (None when nothing is there). A version that
    # cannot be kept never stops the save it rides on: whatever goes wrong
    # here, the board is still written.
    import shutil
    try:
        if not folder:
            return
        under(folder, root)
        if os.path.islink(folder):
            return
        if original is None:
            # Nothing is being replaced. When the writer expected nothing to
            # be there (`fresh`), the board is new, and versions already under
            # its name were another board's, since moved or deleted by hand,
            # and are not this one's to go back to. A board written over
            # whatever is there, as an open board is when its file went
            # missing under it, is the same board: its versions stay, and the
            # caps prune them as usual.
            if fresh and os.path.isdir(folder):
                shutil.rmtree(folder)
            return
        if info.st_size > MAX_BOARD_BYTES:
            return
        names = versions_in(folder)
        utc = datetime.timezone.utc
        now = datetime.datetime.now(utc)
        if names:
            newest = parse_version_time(names[-1])
            if newest is not None:
                if not always and 0 <= (now - newest).total_seconds() < VERSION_GAP_SECONDS:
                    return
                if same_bytes(original, info, os.path.join(folder, names[-1])):
                    return
                # Names sort by time. A clock put back must not file a newer
                # version behind an older one.
                now = max(now, newest + datetime.timedelta(seconds=1))
        os.makedirs(folder, mode=0o700, exist_ok=True)
        with temporary(folder) as staged:
            original.seek(0)
            with open(staged, 'wb') as copy:
                bounded(original, copy)
            os.replace(staged, os.path.join(folder, now.strftime(VERSION_STAMP) + '.json'))
        names = versions_in(folder)
        sizes = {name: os.lstat(os.path.join(folder, name)).st_size for name in names}
        while len(names) > 1 and (len(names) > MAX_VERSIONS or sum(sizes[name] for name in names) > MAX_VERSION_BYTES):
            os.unlink(os.path.join(folder, names.pop(0)))
    except (OSError, SystemExit, ValueError, OverflowError):
        pass


def keep_backup(original, info, backup):
    # The board about to be replaced, copied aside from the descriptor
    # replace_board opened, and never more than a board's worth of it. One
    # larger than a board may be is not copied, as it is not kept as a
    # version, nor one that grows past that while it is read: the save goes
    # ahead and the backup stays the one before. That is the board refused
    # to open as too large, which the user chose to write over.
    parents(backup)
    if original is None or info.st_size > MAX_BOARD_BYTES:
        return
    with temporary(os.path.dirname(backup) or '.') as aside:
        original.seek(0)
        with open(aside, 'wb') as saved:
            try:
                bounded(original, saved)
            except SystemExit:
                return
        os.replace(aside, backup)


def replace_board(staged, board, backup, lock, expected, versions, versions_root, always, fresh):
    # Under the lock, the board is opened once, and its revision, the version
    # kept of it and its backup all come from that descriptor: something put
    # in its place meanwhile is never read. A FIFO, socket, folder, device or
    # link there is refused (3) before anything is read or replaced, so
    # nothing waits on it while the lock is held.
    with locked(lock):
        original, info = open_plain(board, missing_ok=True)
        try:
            current = revision_of(info) if original is not None else ''
            if expected != '-' and expected != current:
                sys.stdout.write(current)
                refuse(7)
            keep_backup(original, info, backup)
            keep_version(original, info, versions, versions_root, always, fresh)
        finally:
            if original is not None:
                original.close()
        os.replace(staged, board)
        sys.stdout.write(revision(board))


def follow_versions(old, new, root):
    # A board's versions go where it goes. Whatever is already at the new
    # place was left by a board that is no longer there: the move itself
    # refuses to land on one that is. Never worth failing a move over.
    import shutil
    try:
        if not old or not new:
            return
        under(old, root)
        under(new, root)
        if os.path.islink(new) or os.path.isfile(new):
            os.unlink(new)
        elif os.path.isdir(new):
            shutil.rmtree(new)
        if os.path.isdir(old) and not os.path.islink(old):
            parents(new)
            os.rename(old, new)
    except (OSError, SystemExit):
        pass


def make_private(folders):
    # Exit 3 when a folder cannot be made private: not a plugin folder, not
    # made, not this user's, not a folder, or its mode cannot be set. Then
    # nothing may be read or written. Exit 4 when the folders are private but
    # hold something that is not this user's or cannot be read: only root can
    # put that inside a 0700 folder, nobody else can reach it through one, and
    # refusing every board over it would lock the owner out of their own.
    failed = False
    foreign = False
    uid = os.getuid()
    home = os.path.realpath(os.environ.get('HOME', '/'))
    for folder in folders:
        try:
            if not os.path.isabs(folder) or any(ord(c) < 32 or ord(c) == 127 for c in folder) or os.path.realpath(folder) == home:
                refuse()
            os.makedirs(folder, mode=0o700, exist_ok=True)
            info = os.stat(folder)
            if info.st_uid != uid or not stat.S_ISDIR(info.st_mode):
                raise PermissionError()
            os.chmod(folder, 0o700)
        except (OSError, SystemExit):
            failed = True
            continue
        device = info.st_dev
        unreadable = []
        for base, dirs, files in os.walk(folder, followlinks=False, onerror=unreadable.append):
            for name in dirs + files:
                path = os.path.join(base, name)
                try:
                    info = os.lstat(path)
                except OSError:
                    foreign = True
                    continue
                if info.st_uid != uid:
                    foreign = True
                if info.st_dev != device or stat.S_ISLNK(info.st_mode) or info.st_uid != uid:
                    if name in dirs:
                        dirs.remove(name)
                    continue
                try:
                    if stat.S_ISDIR(info.st_mode):
                        os.chmod(path, 0o700)
                    elif stat.S_ISREG(info.st_mode):
                        os.chmod(path, stat.S_IMODE(info.st_mode) & ~0o077)
                except OSError:
                    failed = True
        if unreadable:
            foreign = True
    if failed:
        refuse(3)
    if foreign:
        refuse(4)


def run(op, args, source):
    if op == 'private':
        make_private(args)
    elif op == 'revision':
        sys.stdout.write(revision(args[0]))
    elif op == 'read':
        sys.stdout.buffer.write(read_bounded(args[0]))
    elif op == 'filesize':
        try:
            info = os.lstat(args[0])
        except FileNotFoundError:
            sys.stdout.write('0')
            return
        if not stat.S_ISREG(info.st_mode):
            refuse()
        sys.stdout.write(str(info.st_size))
    elif op == 'peek':
        board, root = args
        under(board, root)
        original, info = open_plain(board, missing_ok=True)
        if original is None:
            return
        with original:
            if info.st_size > MAX_BOARD_BYTES:
                refuse(5)
            data = io.BytesIO()
            bounded(original, data)
            sys.stdout.buffer.write(revision_of(info).encode('utf-8') + b'\n')
            sys.stdout.buffer.write(data.getvalue())
    elif op == 'check':
        # Opening asks what saving does (replace_board): something there that
        # is not a plain file is refused, as a link is, so it cannot open as a
        # board nothing typed into can reach.
        path = confined(*args)
        try:
            info = os.lstat(path)
        except FileNotFoundError:
            return
        if not stat.S_ISREG(info.st_mode):
            refuse()
        if info.st_size > MAX_BOARD_BYTES:
            refuse(5)
        sys.stdout.write(revision_of(info))
    elif op == 'snapshot':
        import shutil
        board, lock, root = args
        under(board, root)
        with locked(lock):
            original, info = open_plain(board)
            with original:
                if info.st_size > MAX_BOARD_BYTES:
                    refuse(5)
                before = revision_of(info)
                with temporary(os.path.dirname(lock), '.omarchyform-snapshot-') as staged:
                    with open(staged, 'wb') as copy:
                        bounded(original, copy)
                    if before != revision(board):
                        refuse(7)
                    sys.stdout.buffer.write((before + '\n').encode())
                    with open(staged, 'rb') as stream:
                        shutil.copyfileobj(stream, sys.stdout.buffer)
    elif op == 'commit':
        board, backup, lock, expected = args[:4]
        root, backup_root, versions, versions_root, version_mode = (args[4:] + [''] * 5)[:5]
        under(board, root)
        under(backup, backup_root)
        if any(os.path.islink(p) for p in (board, backup, backup + '.tmp')):
            refuse()
        parents(board)
        with temporary(os.path.dirname(board) or '.') as staged:
            with open(staged, 'wb') as stream:
                # Bound data before allocating or writing beyond the board cap.
                remaining = MAX_BOARD_BYTES + 1
                while remaining:
                    block = source.read(min(65536, remaining))
                    if not block:
                        break
                    stream.write(block)
                    remaining -= len(block)
            fits(staged)
            replace_board(staged, board, backup, lock, expected, versions, versions_root,
                          version_mode == 'always', version_mode == 'fresh')
    elif op == 'versions':
        # A board's earlier versions, newest first: each one's name and size.
        folder, root = args
        if os.path.isdir(folder) and not os.path.islink(folder):
            under(folder, root)
            for name in list(reversed(versions_in(folder)))[:MAX_VERSIONS_LISTED]:
                try:
                    sys.stdout.write(f'{name}\t{os.lstat(os.path.join(folder, name)).st_size}\n')
                except OSError:
                    pass
    elif op == 'restore':
        # An earlier version put back as the board, under the lock and only
        # onto the revision the caller read, as a save is. The board as it is
        # goes into its versions first, so going back can itself be gone back
        # on. Exit 8 says the version asked for is not there.
        board, versions, name, backup, lock, expected, root, backup_root, versions_root = args
        under(board, root)
        under(backup, backup_root)
        under(versions, versions_root)
        if not VERSION_NAME.match(name):
            refuse(2)
        chosen = os.path.join(versions, name)
        if any(os.path.islink(p) for p in (board, backup, versions, chosen)):
            refuse()
        if not os.path.isfile(chosen):
            refuse(8)
        parents(board)
        with temporary(os.path.dirname(board) or '.') as staged:
            # Copied first: keeping the board as it is can push the oldest
            # version out, and that may be the one being gone back to.
            kept, kept_info = open_plain(chosen)
            with kept:
                if kept_info.st_size > MAX_BOARD_BYTES:
                    refuse(5)
                with open(staged, 'wb') as copy:
                    bounded(kept, copy)
            replace_board(staged, board, backup, lock, expected, versions, versions_root, True, False)
    elif op == 'mkdir':
        os.mkdir(confined(*args), mode=0o700)
    elif op == 'move':
        import shutil
        source_root, source_name, target_root, target_name = args[:4]
        versions_from, versions_to, versions_root = (args[4:] + [''] * 3)[:3]
        old = confined(source_root, source_name)
        new = confined(target_root, target_name)
        parents(new)
        try:
            move_new(old, new)
        except OSError as error:
            if error.errno != errno.EXDEV:
                raise
            # Roots may live on different filesystems. Copy privately beside
            # the destination, then publish without replacing a collision.
            import tempfile
            with tempfile.TemporaryDirectory(prefix='.omarchyform-move-', dir=os.path.dirname(new)) as stage:
                copied = os.path.join(stage, 'entry')
                if os.path.isdir(old):
                    shutil.copytree(old, copied, symlinks=True)
                else:
                    shutil.copy2(old, copied, follow_symlinks=False)
                move_new(copied, new)
            if os.path.isdir(old):
                shutil.rmtree(old)
            else:
                os.unlink(old)
        follow_versions(versions_from, versions_to, versions_root)
    elif op == 'purge':
        import shutil
        root, name = args[:2]
        versions, versions_root = (args[2:] + [''] * 2)[:2]
        if '/' in name:
            refuse()
        path = confined(root, name)
        if os.path.isdir(path):
            shutil.rmtree(path)
        elif os.path.lexists(path):
            os.unlink(path)
        # What is destroyed for good takes its earlier versions with it.
        try:
            if versions:
                under(versions, versions_root)
                if os.path.isdir(versions) and not os.path.islink(versions):
                    shutil.rmtree(versions)
        except (OSError, SystemExit):
            pass
    elif op == 'publish':
        import shutil
        root, name, staged = args[:3]
        versions_root = args[3] if len(args) > 3 else ''
        if '/' in name:
            refuse()
        confined(root, name + '.json')
        original, info = open_plain(staged)
        with original:
            if info.st_size > MAX_BOARD_BYTES:
                refuse(5)
            os.chmod(staged, 0o600)
            number = 1
            while True:
                candidate = name + (f'-{number}' if number > 1 else '') + '.json'
                target = os.path.join(root, candidate)
                try:
                    os.link(staged, target, follow_symlinks=False)
                    break
                except FileExistsError:
                    number += 1
                except OSError as error:
                    if error.errno != errno.EXDEV:
                        raise
                    # Staging and boards may live on separate filesystems: copy
                    # privately beside the destination and rename without overwrite.
                    with temporary(root, '.omarchyform-publish-') as tmp:
                        original.seek(0)
                        with open(tmp, 'wb') as copy:
                            bounded(original, copy)
                        os.chmod(tmp, 0o600)
                        try:
                            move_new(tmp, target)
                            break
                        except FileExistsError:
                            number += 1
        try:
            os.unlink(staged)
        except OSError:
            pass
        if versions_root:
            try:
                stale_versions = os.path.join(versions_root, 'v1', candidate)
                under(stale_versions, versions_root)
                if os.path.isdir(stale_versions) and not os.path.islink(stale_versions):
                    shutil.rmtree(stale_versions)
            except (OSError, SystemExit):
                pass
        sys.stdout.write(candidate)
    elif op == 'export':
        import shutil
        staged, destination = args[:2]
        roots = [r for r in args[2:] if r]
        if not roots or os.path.islink(destination):
            refuse()
        if os.path.lexists(destination) and not os.path.isfile(destination):
            refuse()
        resolved = os.path.realpath(destination)
        protected = []
        for root in roots:
            protected.append(os.path.realpath(root))
            for sub in ('boards', 'backups', 'trash', 'images', 'locks', 'versions'):
                child = os.path.join(root, sub)
                if os.path.lexists(child):
                    protected.append(os.path.realpath(child))
        for private in protected:
            if resolved == private or resolved.startswith(private + '/'):
                refuse()
        original, _ = open_plain(staged)
        with original:
            with temporary(os.path.dirname(destination) or '.', '.omarchyform-export-') as tmp:
                with open(tmp, 'wb') as copy:
                    shutil.copyfileobj(original, copy)
                os.replace(tmp, destination)
        try:
            os.unlink(staged)
        except OSError:
            pass
    elif op == 'discardimages':
        root = args[0]
        if not os.path.isdir(root):
            refuse()
        for name in args[1:]:
            if not name or '/' in name or name in ('.', '..'):
                continue
            try:
                target = confined(root, name)
                info = os.lstat(target)
                if stat.S_ISREG(info.st_mode):
                    os.unlink(target)
            except (OSError, SystemExit):
                pass
    else:
        refuse(2)


def main():
    stream = sys.stdin.buffer
    budget = 65536
    def field():
        nonlocal budget
        data = bytearray()
        while budget:
            byte = stream.read(1)
            budget -= 1
            if byte == b'\0':
                return data.decode('utf-8')
            if not byte:
                refuse(2)
            data += byte
        refuse(2)
    op = field()
    count = int(field())
    limit = 130 if op == 'discardimages' else 32
    if not 0 <= count <= limit:
        refuse(2)
    args = [field() for _ in range(count)]
    run(op, args, stream)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, IndexError, TypeError):
        # Paths belong only in the application UI, never diagnostics.
        print('Board filesystem operation failed', file=sys.stderr)
        sys.exit(1)
