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
from contextlib import contextmanager, suppress

# shutil, tempfile and ctypes cost about 35 ms to import, more than Python's
# own start. They are imported by the operations that use them, so a revision,
# a size or a path check, which the board asks for most, starts in about 20.

MAX_BOARD_BYTES = 33554432
MAX_TRASH_SCAN = 10000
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
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            refuse()
    except BaseException:
        os.close(fd)
        raise
    return os.fdopen(fd, 'rb'), info


def stat_plain(path):
    # Inspect the path itself without following a link. Missing is None;
    # anything other than a regular file is refused (3).
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode):
        refuse()
    return info


def stat_key(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def same_stat(one, other):
    if one is None or other is None:
        return one is other
    return stat_key(one) == stat_key(other)


def same_identity(one, other):
    # Matches across rename/RENAME_EXCHANGE, which updates st_ctime_ns while
    # preserving device, inode, size and nanosecond modification time.
    if one is None or other is None:
        return one is other
    return (one.st_dev, one.st_ino, one.st_size, one.st_mtime_ns) == (
        other.st_dev, other.st_ino, other.st_size, other.st_mtime_ns)


def same_content_stat(one, other):
    # Matches an open descriptor whose bytes were not rewritten in place.
    # Excludes st_ctime_ns because an atomic replace bumps ctime on the
    # unlinked inode without mutating its contents.
    return (one.st_size, one.st_mtime_ns) == (other.st_size, other.st_mtime_ns)


def check_backup_target(backup):
    # Reject a non-regular backup destination before touching the board.
    try:
        info = os.lstat(backup)
    except FileNotFoundError:
        return
    if stat.S_ISDIR(info.st_mode):
        raise IsADirectoryError(errno.EISDIR, os.strerror(errno.EISDIR), backup)
    if not stat.S_ISREG(info.st_mode):
        refuse()


def ensure_unchanged(board, info):
    # Verify the path still names the exact board we opened and copied aside.
    # A non-regular replacement fails closed (3); any other edit, creation,
    # replacement or removal aborts with 7 and prints the revision now there.
    after = stat_plain(board)
    if not same_stat(after, info):
        sys.stdout.write(revision_of(after) if after is not None else '')
        refuse(7)


def read_bounded(path):
    # One open, then everything about the file is asked of that descriptor.
    # Not blocking, so a FIFO cannot hold the helper at open(); anything that
    # is not a regular file reads as nothing, as a missing one does.
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)
    except FileNotFoundError:
        return b''
    except OSError as error:
        if error.errno == errno.ENXIO:
            return b''
        raise
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            os.close(fd)
            return b''
    except BaseException:
        os.close(fd)
        raise
    with os.fdopen(fd, 'rb') as stream:
        if info.st_size > MAX_BOARD_BYTES:
            refuse(5)
        data = io.BytesIO()
        bounded(stream, data)
        if not same_content_stat(os.fstat(stream.fileno()), info):
            refuse(7)
        return data.getvalue()


def sync_file(stream):
    # Use the writing descriptor, while it can still report writeback errors.
    stream.flush()
    os.fsync(stream.fileno())


def sync_directory(folder):
    fd = os.open(folder or '.', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def sync_parent(path):
    sync_directory(os.path.dirname(path))


def ensure_directory(folder):
    # A synced file can still be unreachable if a newly created ancestor
    # disappears. Persist each new name in its parent, starting at the top.
    missing = []
    current = folder
    while current and not os.path.isdir(current):
        missing.append(current)
        above = os.path.dirname(current)
        if above == current:
            break
        current = above
    for path in reversed(missing):
        created = False
        try:
            os.mkdir(path, 0o700)
            created = True
        except FileExistsError:
            if not os.path.isdir(path):
                raise
        try:
            sync_parent(path)
        except OSError:
            # A retry must not mistake the failed creation for a settled
            # ancestor. Never remove a nonempty directory.
            if created:
                with suppress(OSError):
                    os.rmdir(path)
            raise


def parents(path):
    ensure_directory(os.path.dirname(path) or '.')


def sync_failed(path):
    # A name has already changed. Callers must not treat this as an
    # untouched destination or discard files referenced by the new board.
    sys.stdout.write(path)
    refuse(12)


def sync_published(path, recovery=None):
    try:
        sync_parent(path)
    except OSError:
        sync_failed(recovery or path)


def sync_move(old, new):
    # Finish moving history for a visible rename even if a sync fails.
    # Publish the destination first, including across two directories.
    try:
        sync_parent(new)
        if os.path.dirname(old) != os.path.dirname(new):
            sync_parent(old)
        return True
    except OSError:
        return False


@contextmanager
def locked(path):
    parents(path)
    try:
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, 0o600)
    except OSError as error:
        if error.errno in (errno.ELOOP, errno.ENXIO, errno.EISDIR):
            refuse()
        raise
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            refuse()
    except BaseException:
        os.close(fd)
        raise
    with os.fdopen(fd, 'a+b') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


@contextmanager
def history_lock(root, exclusive=False):
    # A new board name becomes visible before its old history is cleared or
    # moved. Keep a second helper from saving a version into that gap. Saves
    # on different boards can still proceed together under their own locks.
    if not root:
        yield
        return
    ensure_directory(root)
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH)
        yield
    finally:
        os.close(fd)


@contextmanager
def temporary_file(folder, prefix='.omarchyform-', mode='wb'):
    # Create a 0600 temporary file and yield (open stream, path, set_keep) so
    # callers write directly to the mkstemp descriptor without reopening by
    # pathname, and can detach `path` before an atomic exchange so an evicted
    # competing file is never discarded on cleanup.
    import tempfile
    fd, path = tempfile.mkstemp(dir=folder, prefix=prefix)
    stream = os.fdopen(fd, mode)
    keep = [False]
    def set_keep(value=True):
        keep[0] = bool(value)
    try:
        yield stream, path, set_keep
    finally:
        if not stream.closed:
            try:
                stream.close()
            except OSError:
                pass
        if not keep[0]:
            try:
                if os.path.lexists(path):
                    os.unlink(path)
            except OSError:
                pass


def renameat2(source, destination, flags):
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    rename = libc.renameat2
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    if rename(-100, os.fsencode(source), -100, os.fsencode(destination), flags):
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


UNSUPPORTED_RENAME = (errno.EINVAL, errno.ENOSYS, errno.EOPNOTSUPP)


def move_new(source, destination):
    # Linux renameat2(RENAME_NOREPLACE), like mv -nT without a race between
    # checking the destination and renaming.
    renameat2(source, destination, 1)


def move_staged(source, destination):
    # Only a private source can safely be unlinked after linking. A board at
    # its public name could have been replaced between those two operations.
    try:
        move_new(source, destination)
    except OSError as error:
        if error.errno not in UNSUPPORTED_RENAME or os.path.isdir(source):
            raise
        os.link(source, destination, follow_symlinks=False)
        try:
            os.unlink(source)
        except OSError:
            pass


def exchange_files(source, destination):
    # Linux renameat2(RENAME_EXCHANGE): atomically swaps two existing entries.
    renameat2(source, destination, 2)


@contextmanager
def read_lease(original):
    # flock only coordinates our own writers. A Linux read lease also refuses
    # an outstanding writable descriptor or mapping. Hold it just across the
    # swap and check for a new open trying to break it before releasing it.
    # A break delivers SIGIO. Let the kernel's F_GETLEASE report it instead
    # of terminating this helper with a swap in flight.
    import signal
    previous = signal.signal(signal.SIGIO, signal.SIG_IGN)
    try:
        try:
            fcntl.fcntl(original, fcntl.F_SETLEASE, fcntl.F_RDLCK)
        except AttributeError:
            refuse(10)
        except OSError as error:
            refuse(6 if error.errno == errno.EAGAIN else 10)
        yield
    finally:
        # Closing the descriptor releases the lease, including on interrupts.
        with suppress(OSError):
            original.close()
        signal.signal(signal.SIGIO, previous)


def lease_intact(original):
    try:
        return fcntl.fcntl(original, fcntl.F_GETLEASE) == fcntl.F_RDLCK
    except (AttributeError, OSError):
        return False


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
                if kept.read(1):
                    return False
                os.fsync(kept.fileno())
                sync_parent(other)
                return True
            if kept.read(len(block)) != block:
                return False
            remaining -= len(block)
        return False


@contextmanager
def staged_version(original, info, folder, root, always, fresh=False):
    # Prepare an earlier-version copy in a temporary file without mutating
    # existing versions until the caller commits. Yields a zero-arg publisher
    # (or None). Ordinary autosaves are best effort. Explicit replacement
    # and restore promise a version of any board small enough to keep.
    import shutil
    if not folder:
        yield None
        return
    plan = None
    staged = None
    created_folder = False
    published = False
    skip = False
    try:
        under(folder, root)
        if not os.path.islink(folder):
            if original is None:
                # Nothing is being replaced. When the writer expected nothing to
                # be there (`fresh`), the board is new, and versions already under
                # its name were another board's, since moved or deleted by hand,
                # and are not this one's to go back to. A board written over
                # whatever is there, as an open board is when its file went
                # missing under it, is the same board: its versions stay, and the
                # caps prune them as usual.
                if fresh:
                    def clean_stale():
                        nonlocal published
                        published = True
                        try:
                            if os.path.isdir(folder) and not os.path.islink(folder):
                                shutil.rmtree(folder)
                        except (OSError, SystemExit):
                            pass
                    plan = clean_stale
            elif info.st_size <= MAX_BOARD_BYTES:
                names = versions_in(folder)
                utc = datetime.timezone.utc
                now = datetime.datetime.now(utc)
                if names:
                    newest = parse_version_time(names[-1])
                    if newest is not None:
                        age = (now - newest).total_seconds()
                        if age < 0 and not always:
                            # Names stay monotonic after the clock moves back.
                            # Use the actual write time for the autosave gap.
                            age = now.timestamp() - os.lstat(os.path.join(folder, names[-1])).st_mtime
                        if not always and 0 <= age < VERSION_GAP_SECONDS:
                            skip = True
                        elif same_bytes(original, info, os.path.join(folder, names[-1])):
                            skip = True
                        else:
                            # Names sort by time. A clock put back must not file a
                            # newer version behind an older one.
                            now = max(now, newest + datetime.timedelta(seconds=1))
                if not skip:
                    created_folder = not os.path.lexists(folder)
                    ensure_directory(folder)
                    import tempfile
                    fd, staged = tempfile.mkstemp(dir=folder, prefix='.omarchyform-')
                    try:
                        original.seek(0)
                        with os.fdopen(fd, 'wb') as copy:
                            fd = None
                            bounded(original, copy)
                            sync_file(copy)
                    except (OSError, SystemExit, ValueError, OverflowError):
                        if fd is not None:
                            os.close(fd)
                        if os.path.lexists(staged):
                            os.unlink(staged)
                        staged = None
                        if created_folder:
                            try:
                                os.rmdir(folder)
                            except OSError:
                                pass
                            created_folder = False
                    else:
                        destination = os.path.join(folder, now.strftime(VERSION_STAMP) + '.json')
                        def publish():
                            nonlocal published
                            try:
                                move_staged(staged, destination)
                                sync_directory(folder)
                                published = True
                            except OSError:
                                if always:
                                    refuse(11)
                        plan = publish
    except (OSError, SystemExit, ValueError, OverflowError):
        plan = None
        if staged is not None:
            try:
                if os.path.lexists(staged):
                    os.unlink(staged)
            except OSError:
                pass
            staged = None
        if created_folder:
            try:
                os.rmdir(folder)
            except OSError:
                pass
            created_folder = False
    try:
        if always and info is not None and info.st_size <= MAX_BOARD_BYTES and not skip and plan is None:
            refuse(11)
        yield plan
        # A failed backup publication may roll the board back. Do not
        # prune older versions until the whole operation has succeeded.
        if published and staged is not None:
            with suppress(OSError, ValueError, OverflowError):
                kept = versions_in(folder)
                sizes = {name: os.lstat(os.path.join(folder, name)).st_size for name in kept}
                total_bytes = sum(sizes.values())
                drop = 0
                while len(kept) - drop > 1 and (len(kept) - drop > MAX_VERSIONS or total_bytes > MAX_VERSION_BYTES):
                    old_name = kept[drop]
                    os.unlink(os.path.join(folder, old_name))
                    total_bytes -= sizes[old_name]
                    drop += 1
    finally:
        if staged is not None:
            try:
                if os.path.lexists(staged):
                    os.unlink(staged)
            except OSError:
                pass
        if created_folder and not published:
            try:
                os.rmdir(folder)
            except OSError:
                pass


def keep_version(original, info, folder, root, always, fresh=False):
    with staged_version(original, info, folder, root, always, fresh) as publish:
        if publish is not None:
            publish()


@contextmanager
def staged_backup(original, info, backup):
    # The board about to be replaced, copied aside from the descriptor
    # replace_board opened, and never more than a board's worth of it. One
    # larger than a board may be is not copied, as it is not kept as a
    # version, nor one that grows past that while it is read: the save goes
    # ahead and the backup stays the one before. That is the board refused
    # to open as too large, which the user chose to write over.
    parents(backup)
    if original is None or info.st_size > MAX_BOARD_BYTES:
        yield None
        return
    with temporary_file(os.path.dirname(backup) or '.') as (saved, aside, _):
        original.seek(0)
        ready = True
        try:
            bounded(original, saved)
            sync_file(saved)
            # Keep a durable name for the backup even during the interval
            # between the board exchange and rotation of the public .bak.
            sync_parent(aside)
        except SystemExit:
            ready = False
        finally:
            saved.close()
        yield aside if ready else None


def keep_backup(original, info, backup):
    with staged_backup(original, info, backup) as aside:
        if aside is not None:
            os.replace(aside, backup)
            sync_published(backup)


def preserve_evicted(staged, evicted, backup, set_keep):
    # Keep an evicted competing entry when rollback after RENAME_EXCHANGE fails
    # or another writer replaced `board`. Never discard it: move it into the
    # backups directory on the same filesystem. Across filesystems also
    # offer a bounded snapshot there, but leave the original detached on
    # disk for any writer still holding it open.
    set_keep(True)
    if not stat.S_ISREG(evicted.st_mode):
        return staged
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime(VERSION_STAMP)
    backup_dir = os.path.dirname(backup) or '.'
    try:
        parents(backup)
        for seq in range(100):
            suffix = f'.conflict-{stamp}' + (f'-{seq}' if seq else '')
            candidate = backup + suffix
            try:
                move_staged(staged, candidate)
                sync_published(candidate)
                return candidate
            except FileExistsError:
                continue
            except OSError as error:
                if error.errno != errno.EXDEV or evicted.st_size > MAX_BOARD_BYTES:
                    break
                original, orig_info = open_plain(staged)
                with original:
                    with temporary_file(backup_dir) as (copy, tmp, _):
                        bounded(original, copy)
                        sync_file(copy)
                        copy.close()
                        if not same_content_stat(os.fstat(original.fileno()), orig_info):
                            return staged
                        try:
                            move_staged(tmp, candidate)
                            sync_published(candidate, staged)
                            return staged
                        except FileExistsError:
                            continue
    except SystemExit as error:
        if error.code == 12:
            raise
    except OSError:
        pass
    return staged


def rollback_exchange(staged, board, staged_info, evicted, backup, set_keep):
    # After RENAME_EXCHANGE puts an unexpected or unbacked-up entry at `staged`,
    # try to swap it back into `board` if our `staged_info` still occupies
    # `board`. Re-verify `staged` afterwards so a third writer who won the
    # rollback nanosecond is preserved too, never unlinked.
    # Returns (status, current_board_stat, recovery_path) where status is 'restored',
    # 'superseded' (board moved to another state cleanly), or 'failed'
    # (rollback or stat failed while board state is uncertain/ours).
    try:
        now_at_board = os.lstat(board)
    except FileNotFoundError:
        return 'superseded', None, preserve_evicted(staged, evicted, backup, set_keep)
    except OSError:
        return 'failed', None, preserve_evicted(staged, evicted, backup, set_keep)
    if same_identity(now_at_board, staged_info):
        try:
            exchange_files(staged, board)
        except OSError:
            return 'failed', now_at_board, preserve_evicted(staged, evicted, backup, set_keep)
        sync_published(board, staged)
        try:
            after_rollback = os.lstat(staged)
        except OSError:
            set_keep(True)
            return 'failed', None, staged
        if stat.S_ISREG(after_rollback.st_mode) and same_identity(after_rollback, staged_info):
            # Even our own staged file briefly had the public board name.
            # An editor may have opened it before the rollback.
            try:
                returned, _ = open_plain(staged)
                with read_lease(returned):
                    if same_identity(os.fstat(returned.fileno()), staged_info) and lease_intact(returned):
                        set_keep(False)
                        return 'restored', evicted, None
            except (OSError, SystemExit):
                pass
        # A third writer replaced `board` right before our rollback exchange;
        # their edit is now at `staged` and must be preserved too.
        return 'superseded', evicted, preserve_evicted(staged, after_rollback, backup, set_keep)
    return 'superseded', now_at_board, preserve_evicted(staged, evicted, backup, set_keep)


def replace_board(staged, board, backup, lock, expected, versions, versions_root, always, fresh, set_keep=None):
    # Under the lock, the board is opened once, and its revision, its backup
    # and the version kept of it all come from that descriptor: something put
    # in its place meanwhile is never read. A FIFO, socket, folder, device or
    # link there is refused (3) before anything is read or replaced, so
    # nothing waits on it while the lock is held.
    #
    # Backup and version copies are staged first, then the board path is
    # verified again before replacing it. Existing boards are swapped only via
    # atomic renameat2(RENAME_EXCHANGE) and new boards only via atomic
    # renameat2(RENAME_NOREPLACE) / os.link—never falling back to non-atomic
    # check-then-replace. `staged` is detached from temporary-file cleanup
    # before the exchange and re-attached only once proven to be ours or
    # durably preserved, so a failed or racing rollback never discards a
    # competing version. The revision returned is captured from `staged` before
    # replacement so a subsequent external edit is never acknowledged as ours.
    if set_keep is None:
        def set_keep(_value=True):
            pass
    staged_info = os.lstat(staged)
    committed_revision = revision_of(staged_info)
    with locked(lock):
        original, info = open_plain(board, missing_ok=True)
        try:
            current = revision_of(info) if original is not None else ''
            if expected != '-' and expected != current:
                sys.stdout.write(current)
                refuse(7)
            with staged_backup(original, info, backup) as aside, \
                 staged_version(original, info, versions, versions_root, always, fresh) as publish_version:
                if info is None:
                    ensure_unchanged(board, None)
                    try:
                        move_staged(staged, board)
                    except FileExistsError:
                        ensure_unchanged(board, None)
                        raise
                    try:
                        sync_published(board)
                    finally:
                        # Even an unconfirmed creation owns the visible name.
                        if publish_version is not None:
                            publish_version()
                            publish_version = None
                else:
                    if aside is not None:
                        check_backup_target(backup)
                    with read_lease(original):
                        ensure_unchanged(board, info)
                        if not lease_intact(original):
                            refuse(6)
                        set_keep(True)
                        try:
                            exchange_files(staged, board)
                        except FileNotFoundError:
                            set_keep(False)
                            sys.stdout.write('')
                            refuse(7)
                        except OSError:
                            # renameat2 returned non-zero, so no swap occurred.
                            set_keep(False)
                            raise
                        intact = lease_intact(original)
                        # Keep a waiting writer blocked until its original
                        # is back at the public name or safely retained.
                        try:
                            evicted = os.lstat(staged)
                        except OSError:
                            # The swap already happened. Leave its source detached.
                            sys.stdout.write(staged)
                            refuse(9)
                        if not intact or not stat.S_ISREG(evicted.st_mode) or not same_identity(evicted, info):
                            status, current_board, recovery = rollback_exchange(
                                staged, board, staged_info, evicted, backup, set_keep)
                            unsafe = (not stat.S_ISREG(evicted.st_mode) or
                                      (current_board is not None and not stat.S_ISREG(current_board.st_mode)))
                            if status == 'failed' or (unsafe and recovery):
                                sys.stdout.write(recovery)
                                refuse(9)
                            if not intact and status == 'restored':
                                refuse(6)
                            if unsafe:
                                refuse()
                            sys.stdout.write(revision_of(current_board) if current_board is not None else '')
                            if recovery:
                                sys.stdout.write('\n' + recovery)
                            refuse(7)
                    try:
                        # The exchange leaves the old inode at the private
                        # name. Persist both names before touching the backup.
                        sync_parent(board)
                        if always and publish_version is not None:
                            publish_version()
                            publish_version = None
                        if aside is not None:
                            os.replace(aside, backup)
                    except (OSError, SystemExit):
                        status, _, recovery = rollback_exchange(
                            staged, board, staged_info, evicted, backup, set_keep)
                        if status != 'restored':
                            sys.stdout.write(recovery)
                            refuse(9)
                        raise
                    # The backup has already rotated. On a late sync failure
                    # leave the evicted inode detached for recovery as well.
                    if aside is not None:
                        sync_published(backup, staged)
                    set_keep(False)
                if publish_version is not None:
                    publish_version()
                sys.stdout.write(committed_revision)
        finally:
            if original is not None:
                original.close()


def check_purge(path):
    # Recovery entries can be inside an older trashed folder, or on a
    # separately mounted subtree. Refuse the whole purge before deleting
    # anything, including when a hand-edited index names a park directly.
    def check(entry):
        if re.fullmatch(r'\.omarchyform-(?:park-)?[a-z0-9_]{8}', os.path.basename(entry)):
            sys.stdout.write(entry)
            refuse(9)

    def unreadable(error):
        raise error

    check(path)
    if os.path.isdir(path):
        for base, dirs, files in os.walk(path, onerror=unreadable):
            for name in dirs + files:
                check(os.path.join(base, name))


def move_stamp(parked):
    # A writer can still hold an open board while a sibling is being copied.
    # Its edit won't change the parent directory's timestamps. Hash the names
    # and stats in order so we needn't keep a second tree of metadata in RAM.
    import hashlib
    stamp = hashlib.sha256()

    def visit(path):
        info = os.lstat(path)
        stamp.update(os.fsencode(path) + b'\0')
        stamp.update(str(stat_key(info)).encode('ascii'))
        if stat.S_ISDIR(info.st_mode):
            for name in sorted(os.listdir(path)):
                visit(os.path.join(path, name))
        elif stat.S_ISLNK(info.st_mode) and path != parked:
            return  # copytree preserves nested links without following them.
        elif not stat.S_ISREG(info.st_mode):
            refuse()

    visit(parked)
    return stamp.digest()


def publish_parked(parked, new, cross_device):
    """Return whether the destination is a copy with its own inode."""
    import shutil
    import tempfile

    if not cross_device:
        # Rename flags were unsupported. A hard link publishes the same
        # inode, so even a writer holding it open writes to the destination.
        if not stat.S_ISREG(os.lstat(parked).st_mode):
            refuse()
        try:
            os.link(parked, new, follow_symlinks=False)
            return False
        except OSError as error:
            if error.errno != errno.EXDEV:
                raise

    # Only the destination copy is disposable. Once published, a failure to
    # remove its empty stage must not cause rollback or skip the trash index.
    def copy_file(source, destination):
        # Keep the writing descriptor until fsync and copy no links. The
        # metadata pass below catches an edit during the copy.
        original, _ = open_plain(source)
        with original, open(destination, 'xb') as copy:
            shutil.copyfileobj(original, copy)
            copy.flush()
            shutil.copystat(source, destination, follow_symlinks=False)
            sync_file(copy)
        return destination

    before = move_stamp(parked)
    with tempfile.TemporaryDirectory(prefix='.omarchyform-move-', dir=os.path.dirname(new) or '.',
                                     ignore_cleanup_errors=True) as stage:
        copied = os.path.join(stage, 'entry')
        if stat.S_ISDIR(os.lstat(parked).st_mode):
            shutil.copytree(parked, copied, symlinks=True, copy_function=copy_file)
            def unreadable(error):
                raise error
            for folder, _, _ in os.walk(copied, topdown=False, onerror=unreadable):
                sync_directory(folder)
        else:
            copy_file(parked, copied)
        if move_stamp(parked) != before:
            refuse(7)
        move_staged(copied, new)
    return True


def move_parked(old, new, source_root, cross_device):
    import tempfile

    # The source may be the only copy. Never put it under automatic recursive
    # cleanup, even for an interrupt immediately after the first rename.
    # Keep recovery paths stable if the containing folder is later renamed
    # or trashed. A separately mounted subfolder needs its own local park.
    parent = os.path.dirname(old) or '.'
    location = source_root if os.stat(source_root).st_dev == os.stat(parent).st_dev else parent
    park = tempfile.mkdtemp(prefix='.omarchyform-park-', dir=location)
    parked = os.path.join(park, 'entry')
    try:
        if not cross_device:
            # Without rename flags we also need hard links to put the board
            # back. Discover a filesystem lacking both before moving it.
            with temporary_file(park) as (_, probe, _):
                os.link(probe, parked, follow_symlinks=False)
                os.unlink(parked)
        sync_directory(location)
        os.rename(old, parked)
        try:
            sync_directory(park)
            sync_directory(parent)
            copied = publish_parked(parked, new, cross_device)
        except BaseException:
            try:
                move_staged(parked, old)
            except OSError:
                # The old name may belong to another writer. Report the
                # retained original through the private reply, never stderr.
                sys.stdout.write(parked)
                refuse(9)
            if not sync_move(parked, old):
                sync_failed(old)
            raise
        # A writer can still edit the original after any final check, even
        # after we return. Only the hard link shares those edits. On a copy,
        # report the retained original and let versions and trash follow new.
        # Past publication an error must not roll back onto the old name.
        # Keep the original in either case if durability is uncertain.
        try:
            sync_parent(new)
        except OSError:
            return parked, False
        if not copied:
            with suppress(OSError):
                os.unlink(parked)
        return (parked if copied else ''), True
    finally:
        # Empty after a successful rollback or a failed initial rename.
        # rmdir cannot remove a parked board if rollback failed.
        with suppress(OSError):
            os.rmdir(park)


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
        # A crash can leave a trashed board with its history still at
        # the original name. Restoring it must not erase that history.
        has_history = os.path.isdir(old) and not os.path.islink(old)
        if not has_history and old.startswith(os.path.join(root, 'trash') + os.sep):
            return
        if os.path.islink(new) or os.path.isfile(new):
            os.unlink(new)
        elif os.path.isdir(new):
            shutil.rmtree(new)
        if has_history:
            parents(new)
            os.rename(old, new)
            sync_parent(new)
            sync_parent(old)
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
            ensure_directory(folder)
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
    elif op == 'trashscan':
        # A compact, bounded listing of recoverable trash names. Never
        # follow a link or descend into a folder, parked original or stage.
        count = 0
        with os.scandir(args[0]) as entries:
            for entry in entries:
                if not re.fullmatch(r'[0-9]{8}-[0-9]{6}(?:-|~[0-9]*~)[^/\\\x00-\x1f\x7f]+', entry.name):
                    continue
                if entry.is_dir(follow_symlinks=False):
                    kind = 'd'
                elif entry.is_file(follow_symlinks=False):
                    kind = 'f'
                else:
                    continue
                count += 1
                if count > MAX_TRASH_SCAN:
                    refuse(5)
                sys.stdout.write(kind + '\t' + entry.name + '\n')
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
            if not same_content_stat(os.fstat(original.fileno()), info):
                refuse(7)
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
        parents(lock)
        with temporary_file(os.path.dirname(lock) or '.', '.omarchyform-snapshot-', mode='w+b') as (copy, _, _):
            with locked(lock):
                original, info = open_plain(board)
                with original:
                    if info.st_size > MAX_BOARD_BYTES:
                        refuse(5)
                    before = revision_of(info)
                    bounded(original, copy)
                    if not same_stat(stat_plain(board), info):
                        refuse(7)
            copy.flush()
            copy.seek(0)
            sys.stdout.buffer.write((before + '\n').encode())
            shutil.copyfileobj(copy, sys.stdout.buffer)
    elif op == 'commit':
        board, backup, lock, expected = args[:4]
        root, backup_root, versions, versions_root, version_mode = (args[4:] + [''] * 5)[:5]
        # EOF alone can also mean the producer died mid-write. JSON never
        # contains a raw NUL. Require one terminator, outside the byte cap,
        # before creating files or holding up any other library operation.
        body = source.read(MAX_BOARD_BYTES + 2)
        if len(body) > MAX_BOARD_BYTES + 1:
            refuse(5)
        if len(body) < 2 or not body.endswith(b'\0') or body.count(b'\0') != 1:
            refuse(2)
        with history_lock(versions_root):
            under(board, root)
            under(backup, backup_root)
            if any(os.path.islink(p) for p in (board, backup, backup + '.tmp')):
                refuse()
            parents(board)
            with temporary_file(os.path.dirname(board) or '.') as (stream, staged, set_keep):
                stream.write(memoryview(body)[:-1])
                del body
                sync_file(stream)
                stream.close()
                replace_board(staged, board, backup, lock, expected, versions, versions_root,
                              version_mode == 'always', version_mode == 'fresh', set_keep)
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
        with history_lock(versions_root), temporary_file(os.path.dirname(board) or '.') as (copy, staged, set_keep):
            # Copied first: keeping the board as it is can push the oldest
            # version out, and that may be the one being gone back to.
            kept, kept_info = open_plain(chosen, missing_ok=True)
            if kept is None:
                refuse(8)
            with kept:
                if kept_info.st_size > MAX_BOARD_BYTES:
                    refuse(5)
                bounded(kept, copy)
                if not same_content_stat(os.fstat(kept.fileno()), kept_info):
                    refuse(7)
            sync_file(copy)
            copy.close()
            replace_board(staged, board, backup, lock, expected, versions, versions_root, True, False, set_keep)
    elif op == 'mkdir':
        path = confined(*args)
        os.mkdir(path, mode=0o700)
        sync_published(path)
    elif op == 'move':
        source_root, source_name, target_root, target_name = args[:4]
        versions_from, versions_to, versions_root = (args[4:] + [''] * 3)[:3]
        with history_lock(versions_root, exclusive=True):
            old = confined(source_root, source_name)
            new = confined(target_root, target_name)
            parents(new)
            recovery = ''
            try:
                move_new(old, new)
            except OSError as error:
                if error.errno == errno.EXDEV:
                    recovery, durable = move_parked(old, new, source_root, cross_device=True)
                elif error.errno in UNSUPPORTED_RENAME and stat.S_ISREG(os.lstat(old).st_mode):
                    recovery, durable = move_parked(old, new, source_root, cross_device=False)
                else:
                    raise
            else:
                durable = sync_move(old, new)
            follow_versions(versions_from, versions_to, versions_root)
            if not durable:
                sync_failed(recovery or new)
            sys.stdout.write(recovery)
    elif op == 'purge':
        import shutil
        root, name = args[:2]
        versions, versions_root = (args[2:] + [''] * 2)[:2]
        if '/' in name:
            refuse()
        with history_lock(versions_root, exclusive=True):
            path = confined(root, name)
            check_purge(path)
            if os.path.isdir(path):
                shutil.rmtree(path)
            elif os.path.lexists(path):
                os.unlink(path)
            sync_published(path, root)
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
        with history_lock(versions_root, exclusive=True):
            original, info = open_plain(staged)
            with original:
                if info.st_size > MAX_BOARD_BYTES:
                    refuse(5)
                os.chmod(staged, 0o600)
                os.fsync(original.fileno())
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
                        with temporary_file(root, '.omarchyform-publish-') as (copy, tmp, _):
                            original.seek(0)
                            bounded(original, copy)
                            sync_file(copy)
                            copy.close()
                            os.chmod(tmp, 0o600)
                            try:
                                move_staged(tmp, target)
                                break
                            except FileExistsError:
                                number += 1
            try:
                sync_published(target)
            finally:
                if versions_root:
                    try:
                        stale_versions = os.path.join(versions_root, 'v1', candidate)
                        under(stale_versions, versions_root)
                        if os.path.isdir(stale_versions) and not os.path.islink(stale_versions):
                            shutil.rmtree(stale_versions)
                    except (OSError, SystemExit):
                        pass
            with suppress(OSError):
                os.unlink(staged)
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
            with temporary_file(os.path.dirname(destination) or '.', '.omarchyform-export-') as (copy, tmp, _):
                shutil.copyfileobj(original, copy)
                sync_file(copy)
                copy.close()
                os.replace(tmp, destination)
                sync_published(destination)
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
