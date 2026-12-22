#!/usr/bin/env python3
"""Nothing here deletes, copies or changes modes through a mount.

Real mounts, in a private namespace of this test's own, need unprivileged user
namespaces. Where those are off, the same cases run against a mount table that
says so, which shows the refusal and not the kernel's part in it.
"""
import contextlib
import importlib.util
import io
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

HELPER = Path(__file__).resolve().parent.parent / 'BoardFiles.py'
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('board_files', HELPER)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


def run(op, args, body=b''):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        try:
            helper.run(op, list(map(str, args)), io.BytesIO(body + b'\0'))
        except SystemExit as stop:
            return stop.code, out.getvalue()
        except OSError as error:
            return 1, str(error)
    return 0, out.getvalue()


def check(kind, root, mount):
    """`mount(folder)` puts another volume, holding one file, at `folder`."""
    boards, trash, versions, backups = (root / n for n in ('boards', 'trash', 'versions', 'backups'))
    for folder in (boards, trash, versions / 'v1', versions / 'trash', backups):
        folder.mkdir(parents=True)

    def volume(folder):
        folder.mkdir(parents=True)
        mount(folder)
        kept = folder / 'kept.txt'
        kept.write_text('somebody else’s')
        os.chmod(folder, 0o755)
        os.chmod(kept, 0o644)
        return kept

    # Purge refuses the whole folder while everything in it is still there,
    # however deep the mount is and whatever sorts before it.
    entry = trash / '20260101-000000~~work'
    kept = volume(entry / 'a' / 'b' / 'mount')
    (entry / 'a' / 'board.json').write_text('{}')
    assert run('purge', [trash, entry.name, '', versions]) == (13, ''), kind
    assert kept.exists() and (entry / 'a' / 'board.json').exists(), kind

    # A folder whose name only begins the same is not the one mounted in.
    near = trash / '20260101-000000~~wor'
    near.mkdir()
    (near / 'x.json').write_text('{}')
    (near / 'link').symlink_to(entry)
    assert run('purge', [trash, near.name, '', versions])[0] == 0 and not near.exists(), kind
    assert kept.exists(), kind

    # A board whose history holds a mount is not purged either, and nothing
    # is gone: not the board while its text is still somewhere.
    kept = volume(versions / 'trash' / 'gone.json' / 'mount')
    (trash / 'gone.json').write_text('{}')
    assert run('purge', [trash, 'gone.json', versions / 'trash' / 'gone.json', versions]) == (13, ''), kind
    assert kept.exists() and (trash / 'gone.json').exists(), kind

    # History already there under the name of a board that is new is set aside
    # whole, and what is mounted in it goes along untouched.
    def aside(name):
        found = list((versions / 'replaced').glob(f'*~{name}/mount/kept.txt'))
        return len(found) == 1 and found[0].read_text() == 'somebody else’s'

    kept = volume(versions / 'v1' / 'new.json' / 'mount')
    assert run('commit', [boards / 'new.json', backups / 'new.json.bak', root / 'lock', '', boards, backups,
                          versions / 'v1' / 'new.json', versions, 'fresh'], b'{}')[0] == 0, kind
    assert aside('new.json') and not kept.exists(), kind

    kept = volume(versions / 'v1' / 'shared.json' / 'mount')
    (root / 'staged').write_text('{}')
    assert run('publish', [boards, 'shared', root / 'staged', versions]) == (0, 'shared.json'), kind
    assert aside('shared.json'), kind

    kept = volume(versions / 'v1' / 'renamed.json' / 'mount')
    (versions / 'v1' / 'old.json').mkdir()
    (boards / 'old.json').write_text('{}')
    assert run('move', [boards, 'old.json', boards, 'renamed.json', versions / 'v1' / 'old.json',
                        versions / 'v1' / 'renamed.json', versions])[0] == 0, kind
    assert aside('renamed.json') and (boards / 'renamed.json').exists(), kind

    # A move that has to copy would copy the volume too.
    kept = volume(boards / 'project' / 'mount')
    with patch.object(helper, 'move_new', side_effect=OSError(helper.errno.EXDEV, 'cross-device')):
        assert run('move', [boards, 'project', trash, 'project']) == (13, ''), kind
    assert kept.exists() and not (trash / 'project').exists(), kind
    assert not list(boards.glob('.omarchyform-*')), kind

    # Startup makes the library private, and not what is mounted in it.
    (boards / 'open.json').write_text('{}')
    os.chmod(boards / 'open.json', 0o644)
    assert run('private', [boards])[0] == 0, kind
    assert (boards / 'open.json').stat().st_mode & 0o777 == 0o600, kind
    assert kept.stat().st_mode & 0o777 == 0o644 and kept.parent.stat().st_mode & 0o777 == 0o755, kind

    # The home folder under another name is still the home folder, and so is
    # one it is in.
    home = root / 'people' / 'me'
    home.mkdir(parents=True)
    for folder in (home, home.parent):
        os.chmod(folder, 0o755)
        (root / 'alias').symlink_to(folder)
        with patch.dict(os.environ, HOME=str(home)):
            assert run('private', [root / 'alias'])[0] == 3, kind
        assert folder.stat().st_mode & 0o777 == 0o755, kind
        (root / 'alias').unlink()


def mounted_late(root, mount):
    # Mounted between the look and the delete: refused at the descriptor.
    entry = root / 'late'
    (entry / 'mount').mkdir(parents=True)
    def look(path):
        mount(entry / 'mount')
        (entry / 'mount' / 'kept.txt').write_text('kept')
    with patch.object(helper, 'refuse_volumes', look):
        try:
            helper.remove_tree(str(entry))
            raise AssertionError('deleted through a mount made after the check')
        except SystemExit as stop:
            assert stop.code == 13
    assert (entry / 'mount' / 'kept.txt').exists()


def namespaced():
    def tmpfs(folder):
        subprocess.run(['mount', '-t', 'tmpfs', 'none', str(folder)], check=True)

    def bind(folder):
        # The same filesystem, so the same st_dev: only the mount differs.
        source = Path(tempfile.mkdtemp(dir=scratch))
        subprocess.run(['mount', '--bind', str(source), str(folder)], check=True)

    with tempfile.TemporaryDirectory(prefix='omarchyform-mounts-') as folder:
        scratch = Path(folder) / 'a name with\\odd parts'
        scratch.mkdir()
        try:
            for kind, mount in (('tmpfs', tmpfs), ('bind', bind)):
                check(kind, scratch / kind, mount)
                mounted_late(scratch / kind, mount)
        finally:
            subprocess.run(['umount', '-R', '-l', *[p.decode() for p in sorted(helper.mount_points())
                                                  if p.startswith(os.fsencode(str(scratch)))]], check=False)


if sys.argv[1:] == ['--namespaced']:
    namespaced()
    sys.exit(0)

with tempfile.TemporaryDirectory(prefix='omarchyform-mounts-') as folder:
    table = set()
    with patch.object(helper, 'mount_points', lambda: table):
        check('table', Path(folder) / 'table', lambda path: table.add(os.fsencode(os.path.realpath(path))))

if subprocess.run(['unshare', '-rm', 'true'], capture_output=True).returncode != 0:
    print('skipped: real mounts need unprivileged user namespaces')
else:
    real = subprocess.run(['unshare', '-rm', sys.executable, __file__, '--namespaced'], capture_output=True, text=True, timeout=60)
    assert real.returncode == 0, real.stdout + real.stderr
print('ok — mounts: nothing is deleted, copied or made private through one, and purge refuses before it starts')
