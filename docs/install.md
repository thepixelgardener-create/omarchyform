# Install, update and remove

[Back to the README](../README.md) · [Using the board](guide.md) · [Boards on disk and the command line](files.md) · [Development](development.md)

## Install

```bash
omarchy plugin add https://github.com/thepixelgardener-create/omarchyform.git --enable
```

It asks where to put the icon — left, center or right — and puts it there. The
bar is the way to reach the board without knowing a keybinding, so answer the
question rather than skipping it.

Nothing asks if you add it non-interactively or with `--yes`, and enabling it
later with `omarchy plugin enable` does not ask either: both put the icon on
the right. Say where yourself, then or at any time after:

```bash
omarchy bar move thepixelgardener.omarchyform --section center
```

The sticky-note icon opens and closes the board, and carries the accent colour while it is
open. Its defaults — autosave delay, keyboard step, canvas pattern, and whether the
board opens windowed — live on the bar entry and are handed to the board when
it opens, then remembered, so opening from the keyboard uses the same values.
The board opens as a tiled window unless that setting is turned off. Press `F11`
to switch to fullscreen and back; the board remembers your choice.
Choose the canvas appearance inside the board with **Menu → Background**;
that choice takes precedence over the bar's canvas defaults.

For the keyboard route, bind a key in `~/.config/hypr/bindings.lua`:

```lua
o.bind("SUPER + SHIFT + I", "Omarchyform", "omarchy-shell shell toggle thepixelgardener.omarchyform")
```

Check the key is free first with `omarchy menu keybindings --print`, and
validate afterwards with `hyprctl reload && hyprctl configerrors`.

The plugin also ships `hypr/bindings.lua` with that same binding in it, for
people who would rather load it than write their own. Omarchy does not read
that file on its own — `hyprland.lua` only loads your `hypr/bindings.lua` — so
add this to it once:

```lua
-- Load the keybinding shipped by Omarchyform.
local omarchyform = os.getenv("HOME")
  .. "/.config/omarchy/plugins/thepixelgardener.omarchyform/hypr/bindings.lua"
local found = io.open(omarchyform)
if found then
  found:close()
  dofile(omarchyform)
end
```

An earlier version of this page had a loader that ran the `bindings.lua` of
every plugin folder. Replace it if you have it: it runs code from plugins you
installed and never enabled, or have disabled since.

Use this or your own `o.bind`, not both: the same key declared twice is
declared twice.

## Updating it

```bash
omarchy plugin update thepixelgardener.omarchyform
```

That reloads the plugin itself, so there is no rescan to run afterwards. Close
the board first, or save with `ctrl+s` and wait for the saving indicator to
clear: a reload unloads the overlay, and a forced unload can interrupt a save
that is still in flight.

If the board does not open after an update, or opens looking like the version
you just replaced, run `omarchy restart shell`. A reload does not reliably
replace a plugin's loaded QML on the version tested; see
[Running from a clone](development.md#running-from-a-clone).

Your boards, backups, trash and pasted pictures are untouched by an update:
they live outside the plugin directory, in `~/.local/share/omarchyform/`. A
board written by a newer version than the one you are running opens read-only
rather than losing what it does not understand, so downgrading is safe too.

A board with nonempty connector labels is written as format 9, which releases
before 0.7.0 open read-only; clearing the last label returns it to the earlier
format the remaining drawing needs. A board with standalone lines or arrows is
written as format 8, which releases before 0.6.0 open read-only. A board with item textures (and no lines) is
format 7, which Omarchyform 0.4.6 and older open read-only; setting its item
textures to Plain writes it as format 5 at the next save. Boards 0.4.7 to
0.4.10 wrote with an edit history lose it at their next save (see
[Boards with an old history](guide.md#boards-with-an-old-history)).

If you installed the desktop entry, re-run its installer,
`desktop/install.sh` in the plugin's folder, after an update to pick up any
change to it. It replaces only an entry it installed itself and leaves your
edits alone; see below.

## Opening a board someone sent you

The desktop installer, `desktop/install.sh` in the plugin's folder, also
registers the board file type and a small `omarchyform-open` command, so a
board can be opened from a file manager.

A board in your library is an ordinary `.json` and opens from the browser on
`b`. A board saved to share — `ctrl+shift+s` — is named `*.omarchyform.json`,
and that is what a file manager recognises. The double extension is the honest
way to claim it: a board *is* JSON, and claiming `*.json` outright would hand
every JSON file on the machine to a note-taking program. Import still accepts
any `.json`, so a board from before this is still a board.

Opening one brings it into your library rather than editing it where it sits,
which is what `ctrl+o` has always done: the file you were sent is left alone.

## Removing it

If you installed the desktop entry, remove it first, while the plugin's folder
is still there — removing the plugin deletes the folder, and the uninstaller
with it:

```bash
~/.config/omarchy/plugins/thepixelgardener.omarchyform/desktop/install.sh --uninstall
```

That removes the launcher entry, the file type and the `omarchyform-open`
command, and only the ones this installer wrote and you have not edited since;
otherwise it says what it found and leaves the file alone.

If you linked the agent skill, take the links away the same way, before the
folder they point into is gone:

```bash
~/.config/omarchy/plugins/thepixelgardener.omarchyform/bin/omarchyform skill remove
```

Then remove the plugin:

```bash
omarchy plugin remove thepixelgardener.omarchyform
```

That takes the bar icon with it. To put it away without uninstalling, use
`omarchy plugin disable thepixelgardener.omarchyform`; enabling it again
restores the icon where it was. Delete the binding from
`~/.config/hypr/bindings.lua` too, if you added one.

Your boards are left alone. They live in
`~/.local/share/omarchyform/`, and removing the plugin does not touch them, so
reinstalling picks up exactly where you left off. Delete that directory
yourself if you want them gone.

## Dependencies

Clipboard integration uses **wl-clipboard**, for `wl-paste` and
`wl-copy`. Pasting (`ctrl+v`) and copying out (`super+c`) need it — without it,
a paste reports an empty clipboard and a copy says the clipboard could not be
reached — and nothing else does, so a board without it still opens, edits,
saves, imports, exports and renders a PNG. Omarchy ships it, so on a stock
install there is nothing to do.

Board filesystem operations need **Python 3** (`python`). It handles file
locking, revisions, backups and renames directly, with filenames received on
stdin. Every Omarchy session already has it, since Omarchy's session manager,
`uwsm`, is itself a Python program, so there is nothing to install. Without
it the board says so when it opens and offers a retry, and the command line
answers `python3 not found`. Picture and clipboard helpers still use
**bash**, **coreutils** and **file**; `wl-clipboard` is described above. The
filesystem helper does not install dependencies automatically.

The command line, `bin/omarchyform`, runs on **Node.js**, and so do the test
suites. The board itself does not: nothing the plugin runs starts Node, so it
is needed only to use the command line or to work on the plugin.

Everything else is already in the shell: Qt 6 Quick, and the Quickshell process
and file primitives. No network access, no external services, and no elevated
privileges — saving uses short-lived local filesystem commands, and the plugin
never calls `sudo`, `pkexec`, or a package manager.

Licences: this plugin is MIT (see `LICENSE`). `wl-clipboard` is GPL-2.0-or-later
and is invoked as a separate process, not linked or redistributed here.

## Tested against

| | |
|---|---|
| Omarchy | `omarchy-dev 4.6.0.r9018.g8329a59-1`, Quattro shell |
| Qt | 6.12.1 (clipboard probe also verified on Qt 6.12.0) |
| Quickshell | 0.3.2 (`0.3.2.r7.g2b4501a-18`) |
| Compositor | Hyprland `0.57.2`, Wayland |
| Clipboard | `wl-clipboard` 1:2.3.0-1 |

The 0.7.0 automated, security, hostile (44 boards), Wayland clipboard streaming
and live smoke suites (`test:omarchy`, `test:windowmode`, `test:paste`,
`test:hold`, `--link-history`) passed on this configuration on 2026-12-13. Earlier 0.4.x–0.6.0
releases were tested on Qt 6.4.2, Qt 6.11.2 and Qt 6.12.0 against earlier
Omarchy 4 builds; CI also checks the Node, Qt UI and hostile suites on Qt 6.4.
Omarchy 4's plugin contract is still moving; these results do not establish
compatibility with every version.

The live plugin and clipboard fixtures use isolated board data.
[Performance results](performance.md) record the display configuration and
large-board limits of the run they come from.

The live checks do not exercise moving between monitors or every mixed-scale
placement. An unscaled display and other compositors remain untested. Portrait
and small-window layout is covered by the Qt layout suite rather than by hand
on hardware. Overlay placement on those configurations needs further checking.
