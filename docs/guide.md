# Using the board

[Back to the README](../README.md) · [Install](install.md) · [Boards on disk and the command line](files.md) · [Development](development.md)

Press `?` or `F1` on the board for the key list, or `:` to run any command by
name. This page is the long version.

## Fullscreen or windowed

A native Quickshell plugin. It runs inside the long-running `omarchy-shell`
process — no webview, no Electron, and no separate application service.
The controller stays loaded between opens; canvas surfaces exist only while
open, and pending saves can finish after closing.

It opens as a tiled window by default, and `F11` switches between two surfaces:

- **Windowed** — an ordinary toplevel, so Hyprland tiles it beside your editor
  and browser like any other app.
- **Fullscreen** — a Hyprland layer-shell overlay above everything, with its
  own keyboard grab. Summon it, think, dismiss it.

The camera, the notes and the selection are shared, so toggling never loses
your place. The mode is remembered between sessions. Before 0.4.10 the board
opened fullscreen; the [changelog](../CHANGELOG.md) says what updating does to
a board last used that way.

## Standalone lines and arrows

Press `t` for a new line. `z` is the glue key, and works the way `x` does for
connectors: press it on one item, move to another, and press it again.

- On two shapes, `z` joins them with an arrow glued to both, each end on the
  side facing the other.
- On a shape and an arrow, either way round, it glues one end of the arrow to
  the shape: a free end if it has one, otherwise the end nearer the shape.
- Twice on the same shape, it puts an arrow beside it with the tail glued.
- With nothing selected, it makes a free arrow.

While the second item is being chosen, the first is drawn heavier and the line
under the board's name says what `z` will do; `esc` cancels. The keyboard stays
on the second item, so `z` again carries on from there.

`Z` (shift+z) unglues: on an arrow, both its ends let go and it stays where it
is; on a shape, every arrow glued to it lets go of it, and their other ends
hold on. With items marked, all of them let go. To let go of one end only,
step it off the shape with `ctrl+hjkl` (head) or `ctrl+shift+hjkl` (tail).

Lines are objects of
their own: they do not need shapes at either end. Select one and press `s`
to cycle **line → arrow → double-headed arrow → dashed line**.

Drag the line to move it, or drag either round endpoint to change its length
and direction. Nearly level or nearly upright, it snaps straight, and an end
brought near another item's side or middle lands on it exactly; hold `shift`
while dragging to set any angle or place.

Drop an end on a note, box, ellipse, diamond or picture and it is glued to that
item's edge: from then on it follows the item as it moves or is resized, so an
arrow drawn from one box to another stays joined to both. While you drag an
end, the item it would glue to is ringed, so you can see it will hold before
you let go; near an item, the end goes onto it rather than lining up with
something else. Dropped anywhere inside, the end stops at the side the line
arrives at. A line is picked up by its stroke only, so a note under a slanting
arrow can still be dragged. Stepping an end onto
an item with `ctrl+hjkl` glues it too. Moving the line on its own, or deleting
the item, lets go; `shift` while dragging an end puts it down unglued. From the keyboard, `ctrl+hjkl` moves the head (where an arrow
points) and `ctrl+shift+hjkl` the tail; the other end stays put. `c` changes its colour. Selection, duplication, deletion,
undo, saving and PNG export work as for other objects. Shape cycling stays
within notes, boxes, ellipses and diamonds; line cycling stays within line
styles. Lines have no text editor or fill texture.

## Keys

Hold `ctrl` and the bar swaps its hints for the ctrl shortcuts; let go and
they change back.

Press `?` or `F1` on the board for this list. The board's name, the menu and
whatever it is currently telling you all sit together in the header, on one
line where they fit; the rest of the canvas is yours.

You do not have to know any of them. `:` — or `ctrl+p`, or **Commands** in the
header menu — opens a list of every command by name: type a few letters, press
`enter`. It shows the key beside each one, so the list teaches the keyboard
while you use it, and a command that cannot run just now is dimmed and says
what it is waiting for rather than doing nothing when you pick it.

`.` — or a right-click on the canvas — opens the same list narrowed to what can
be done with whatever is selected: change its shape or colour, connect it,
duplicate it, pin or unpin it, bring it forward, delete it, and every answer the
`g` chord has, by name. So aligning two notes does not need the second key of a
chord you have not learned yet.

The boxes you type in — the query above, find on the board, the board name, the
search in the browser — are real text fields: caret keys, selection, the
clipboard and input-method composition all work, and renaming opens with the
current name selected so one keystroke replaces it. Where the keyboard is is
marked with a `›` as well as a tint, so it does not depend on telling two
colours apart, and the controls carry names and roles for a screen reader.

Pasting into any of them, or into a note you are typing in, reads at most
1 MiB from the clipboard, the same limit as pasting onto the board. Anything
longer, or longer than the field takes, is refused whole with a message rather
than cut short. A one-line field gets spaces where the pasted text had line
breaks, and the middle button does not paste the primary selection.

| Key | Does |
|-----|------|
| `q` | New note beside the selected one, ready to type |
| `w` `e` `r` | New box / ellipse / diamond |
| `t` | New line |
| `z`, move, `z` | Join two shapes with a glued arrow, or glue an arrow to a shape; `z z` on one shape puts a glued arrow beside it |
| `Z` | Unglue: an arrow lets go of both ends, a shape of every arrow on it |
| `p` / `Shift+P` | Pin as background / select backgrounds to unpin |
| `s` | Cycle the shape, or the selected line’s style |
| `x` | Connect: `x` on one, `tab` or `hjkl` to the other, `x` again |
| `x` on a connected pair | Turn that connector round, or remove it — the line in the header says which |
| `.` → **Connections…** | Choose an incoming or outgoing connector on this item |
| `.` on a connector | Edit its label, reverse it or remove it |
| `delete` / `backspace` on a connector | Remove just the connector |
| `X` | Remove every connector on this item at once |
| `u` / `ctrl+r` | Undo / redo |
| `ctrl+n` | New board, already waiting for the first note |
| `F2` | Rename the board you are on |
| `super+v` / `ctrl+v` | Paste a picture from the clipboard, or text as a note |
| `ctrl+o` | Open a board file from anywhere |
| `ctrl+shift+s` | Save a copy of this board somewhere else |
| `ctrl+e` | Export a PNG — the whole board, or just what is marked |
| `enter` / `i` | Type in the selected note or edit the selected connector’s label |
| `esc` | Stop typing, drop the marks, then close the board |
| `h` `j` `k` `l` | Move the selection to the nearest note that way |
| `H` `J` `K` `L` | Push the selected note around |
| `Ctrl+HJKL` | Resize selected items |
| `tab` | Cycle through every note |
| `space` | Mark this item as well, so the next command takes both |
| `a` | Mark everything |
| `del` / `backspace` | Delete what is marked, or the one under the cursor |
| `ctrl+d` | Duplicate it, and the connectors between the copies |
| `m` | Show or hide the menu in the header |
| `m` then `h` `l` / `tab` | Walk the menu; `enter` picks, `esc` closes |
| `super+c` / `ctrl+c` | Copy it out: a picture as a picture, anything else as its text |
| `/` | Find: type to search the notes, `enter` steps through the matches |
| `g` then `h` `j` `k` `l` | Align the marked items on that edge |
| `g` then `c` / `m` | Align their centres on one vertical / horizontal line |
| `g` then `H` `J` `K` `L` | Spread them evenly; the outermost two stay put |
| `c` | Cycle its theme role: foreground, accent, urgent, muted |
| `b` | Boards: browse, open, create |
| `F11` | Switch between fullscreen and windowed |
| `v` / `V` | Split side by side / stacked; the same key again goes back to one pane |
| `o` | Move to the other pane |
| `f` | Fit the whole board on screen |
| `0` | Reset the view |
| `+` / `-` | Zoom |
| `]` / `[` | Bring forward / send backward, where things overlap |
| `}` / `{` | Bring right to the front / send right to the back |
| `?` / `F1` | Keybinding list |
| `:` / `ctrl+p` | Run any command by name, without knowing its key |

Overlapping items are drawn in the order the board file lists them, and `]` `[`
`}` `{` move the selected ones through that order. Several at once keep their
order relative to each other, ids and connectors are untouched, and undo puts it
back. Pinning is separate: a background stays a background, and reordering it
moves it among the other backgrounds.

`space` marks the item under the cursor. Moving, resizing, recolouring,
changing shape and deleting then apply to everything marked, and the cursor
item decides what the rest become, so a mixed selection lands on one colour
rather than each cycling from its own. With nothing marked, every command
applies to the cursor alone, so the keys behave exactly as before until you
ask for more.

Mouse works too. Drag across empty canvas to sweep a rectangle: everything it
touches gets marked, and holding Shift keeps whatever was marked already.
Shift-click marks items one at a time, dragging a marked item moves the whole
set, and the bottom-right corner resizes them. Middle-drag or right-drag pans,
the wheel zooms at the pointer, double-clicking empty canvas leaves a new note,
and double-clicking a note types in it.

A middle-drag pans wherever it starts — over bare canvas, a note, a shape, a
picture or a pinned background — and a middle-click that does not move does
nothing at all: it will not select, move, resize, type into or delete what it
lands on. Deleting is `del`, `backspace`, or **Delete** in the command list,
and it can be undone with `u`.

The button on the right of the header, beside the menu, fits the board to the
window, as `f` does. To see or pick a level, the header menu includes
**Zoom**: open it with `m`, use `Tab` / `Shift+Tab` to reach Zoom, then press
`Enter`. Choose 25%, 50%,
75%, 100%, 125%, 150%, 200%, 300%, or 400% with Tab and Enter. **Back** returns
to the main menu; `Esc` closes it. Zoom presets keep the canvas centre fixed.

## What a note can say

Notes display literal plain text. Formatting markers such as `*bold*`,
`[accent]text[/]`, and HTML tags remain visible characters. Formatting shortcuts
and text-colour commands are no longer offered.

Canvas previews and PNG exports show at most the first 4,000 characters of each
note. Editing and saving preserve the full original text. Old boards open
without converting or deleting their formatting markers.

This applies to every board, including downloaded and synced files: note text
is never interpreted as markup or as a request to load an external resource.

## Item textures and command groups

Notes and shapes start with a plain background. Select one or mark a group,
press `.` (or right-click), and choose **Item texture…**: **Plain**, **Ruled**,
**Grid**, **Dots**, or **Hatch**. Pictures keep their image. Textures follow the
canvas palette and are preserved by undo, duplication, saving, and PNG
export. The canvas pattern is a separate setting.

Related commands now open groups: item textures, alignment, layers, canvas
appearance, PNG exports and conflict choices. Search still finds
individual commands directly. Inside a group, clear the search and press
Backspace to return to all commands; Escape closes the command list.

## Connectors

Use `x` for a straight arrow that follows two items and can carry a label.
Choose [a standalone arrow](#standalone-lines-and-arrows) with `z` when you
want to move its ends by hand, change its style or leave one end free.

Select one item, press `x`, click the other item or move to it with `tab` or
`h` `j` `k` `l`, and press `x` again. A dashed line follows the selection while
you choose, and the line in the header says what the second `x` will do
before you press it.

Clicking a target keeps the source while you choose. Dragging and editing are
paused during this gesture. Connections touching the selected item use the
accent colour, with clearer arrowheads and a small gap at item borders.

Only one connector runs between any two items, so drawing one over a pair that
already has one changes the one that is there rather than adding a second:

- **connects these two** — there is nothing between them yet, so a new arrow is
  drawn from the first to the second.
- **turns this connector round** — an arrow already runs the other way, so it
  is reversed to point the way you just drew it.
- **removes this connector** — an arrow already runs exactly this way, so
  drawing it again takes it away.

`Esc` cancels while you are choosing: nothing on the board changes, and the
board is not saved. Every one of the three outcomes can be undone with `u`.

### Label or change one arrow

For a decision, draw two connectors from “Ready?” to “Ship” and “Revise”.
Double-click the first arrow, type “yes” in the header and press `enter`.
Label the second “no”. Move either box and its label follows the arrow.

- **Pick an arrow** by clicking its line, head or label. With the keyboard,
  select either item, press `.` and choose **Connections…**. Type part of the
  other item's name or the label, move with the arrows or `tab` and press
  `enter`. This also works for hidden connectors and read-only boards.
- **Edit the label** with `enter` or `i`. Press `enter` to save, or save an
  empty field to clear the label. `esc`, clicking outside or switching panes
  discards the draft. With the arrow selected, `ctrl+c` or `super+c` copies
  its label as plain text.
- **Reverse or remove** the selected arrow with `.` or a right-click.
  Reversing keeps its label. `delete` and `backspace` remove just this arrow.
  To remove every connector on an item in one undo step, select the item
  and press `X`.
- **Return to the previous item** with `esc`. `tab` or `hjkl` continues from
  that item, or from the start of the arrow if there was no selection.

Labels are one line, up to 64 UTF-16 units. Most letters use one unit and
many emoji use two or more. The board allows 1,280,000 UTF-8 bytes of labels.
When labels overlap, the selected connector gets priority. **Connections…**
keeps every label available, even when the canvas or a PNG has room for only
some of them. A marked PNG includes a label when both ends are in the frame.

Saving a label uses [board format 9](files.md). Omarchyform 0.6 opens it
read-only. Clearing the last label lets the next save use the earlier format
required by the remaining items.

## Pictures of a board

`ctrl+e` writes a PNG of the board with none of the controls in it — no header,
no grid, no selection rings, no resize grips.

**Mark some items first and you get a picture of those**, framed around them
with the same padding. Connectors that leave the marked set leave with it, so
the picture is of what you chose rather than of what happened to be next to it.
Backgrounds are the exception: a pinned shape is scenery, so a cluster lifted
off a board keeps the panel it was sitting on, and the frame is not put round
it. Nothing marked is the whole board, which is what `ctrl+e` has always meant.

A board is drawn in whatever theme your desktop is wearing, which is usually
dark — and a dark picture is the wrong thing to put in a document, a slide or a
printout. The command list has the same export in three other palettes:

| Run | Gives you |
|-----|-----------|
| **Export a PNG** (`ctrl+e`) | The board in its own colours |
| **Export a PNG on white** | A white page, dark text, colour kept for the tints |
| **Export a PNG on black** | A dark page that does not depend on your theme |
| **Export a PNG in black and white** | One ink, for printing — the tints differ by weight rather than hue |

Type `:` then `white`, or `print`, or `png`. Each is its own command, so the
one you want is a few letters away and there is nothing new on the board to
look at. What a picture says is at least 13:1 against the fill behind it in
every palette, and every border and connector clears 3:1 against the page.

The line in the header afterwards tells you what it made: what it was of,
and what it was drawn in.

## Backgrounds

Place and resize a shape, then press `p` to pin it. It stays behind notes and
connectors, moves with the canvas, and leaves your mouse free to pan or create
notes over it. Normal navigation, mark-all, editing and deletion skip pinned items.

Press `Shift+P` to select backgrounds with Tab, HJKL or the mouse, then `p` to
unpin the selected one. Escape leaves background selection. Pinning supports
undo/redo and is saved with the board. Notes can be pinned as labels too; items
inside a background remain independent.

## Boards

`b` opens the board browser: a shell-like walk through your boards directory.

| Key | Does |
|-----|------|
| `j` `k` | Move the cursor |
| `l` / `enter` | Enter a folder, or open a board |
| `h` / `backspace` | Go up a level |
| `/` | Search every board in the tree, not just this folder |
| `a` | New board here |
| `A` | New folder here |
| `r` | Rename |
| `x` twice | Delete (refuses a board open in either pane, and folders containing one) |
| `g` / `G` | First / last |
| `esc` | Leave the search, then close the browser |

Search is a subsequence match over the whole path, so `wpa` finds
`work/project-a`. While you are searching, letters go into the query — press
Escape first if you want `a`, `r` or `x`.

The browser opens in the folder of the board you are on, and the board you are
on is marked `·open`.

A board holds at most 5,000 items and 20,000 connectors, and its file at most
32 MB. Every item is drawn by the shell itself, and past that a board takes
long enough to open that the bar waits with it. Adding, duplicating or
connecting past a limit is refused with a message; deleting, and turning a
connector round, still work. A board over a limit, written by something else,
opens read-only and empty with the reason, and its file is left as it is;
`bin/omarchyform validate` names the limit, and `remove`, `setText` and `setLinkLabel`
bring the board back under ([the command line](files.md)).

### Two at once

`v` splits the board side by side and `V` stacks it. The new pane starts as a
second view of the same board, with its own camera, selection and modes, and
the keyboard goes there; `b` in it opens another board in that pane alone.
Both panes on one board share everything on it — an edit, an undo or a
delete in one shows in the other, which keeps its cursor on the item it was
on. `o` moves to the other pane, and so does a click; the pane the keys go to
has the accent round its edge. Leaving a pane ends whatever was half done
there, typing included.

Pressing the layout's key again goes back to one pane, keeping the one you are
in. A board only that pane was showing is saved first, and a board with two
versions or a failed save keeps its pane open until you have dealt with it.
The layout and both boards are remembered for next time.

Drag the line between the panes to resize them, and double-click it — or run
**Even out the split** from the command list — to put it back in the middle.
Neither pane goes below 320 pixels. In a window too small for two, the pane
you are in has all of it and the line in its header offers `o` for the
other; the split comes back when the room does.

Deleting a board or a folder moves it to `~/.local/share/omarchyform/trash/`
rather than destroying it, and records where it came from, so `t` and `enter`
put it back exactly where it was. An occupied destination is refused and the
item stays in the trash. Filesystem operations reject traversal and symlinks
inside the boards, backups and trash folders; those folders themselves may be
symlinks. The browser applies each change to the latest trash index. If the
index changes again or the write fails, keep the application running and
press `ctrl+s` to retry. The first request to close warns of pending changes.
If the shell exits between a move and the index update, opening the trash
again finds new entries by the original paths encoded in their names.

Pressing `x` twice in the trash deletes that entry and its earlier versions.
When a move crosses filesystems the original stays on the source drive, even
after deletion. Press `b` to see up to eight recent recovery notices,
including where to [check for later edits and remove
the retained original](files.md#where-your-board-lives). If a trashed folder
itself contains a recovery file, deletion stops so you can check it first.

## Getting things in and out

A board is a file, so it can leave and come back. `ctrl+shift+s` writes a copy
wherever you choose, with its pictures inside it — the board in your library
keeps only their file names, which mean nothing on the machine you send it to, so
a shared board of screenshots used to arrive as a board of holes. `ctrl+o` reads
one back in as a new board rather than overwriting the one you are on, writing
the pictures it carried into your own `images/` under names it picks, so a copy
you were sent can never end up addressing a picture of yours that happens to
share a name.

An imported copy may contain at most 40 megapixels and 32 MiB of image data
across its image items.
Using the same picture several times counts each use. A copy over that limit,
or with picture dimensions that cannot be checked, is refused before it opens;
the original file stays untouched.

A copy either carries everything it names or is not written at all. If a picture
is missing from your library, or the pictures come to more than 16 MB, the copy
is refused with the reason and the file you were saving over is untouched.
**Save a copy without its pictures** is the other thing you can ask for, by that
name, and says so when it is done. An export is a picture of one moment: what it
writes is the board as it was when you asked, however much you edit or switch
boards while its pictures are being read.

Coming in, a file over 32 MB is refused by its size before it is read, a picture
over 32 MB or a set of them over 16 MB is refused from the length of the text
rather than by decoding it, and a board that carries a picture this cannot read
is refused whole: nothing is imported, the file you were given is untouched, and
you are told which. Any pictures that had already landed during that aborted
attempt are removed from `images/` automatically.
A board with no `images` key at all — every board written before this, and every
copy saved without its pictures — imports the same way, as one that carried
nothing: its notes, shapes and connectors arrive, and a picture item arrives as
an empty note, because the name it carries means nothing here. That includes
re-importing your own copy without its pictures on the machine that saved it.
`ctrl+e` renders the board to a PNG for
sharing. `ctrl+v` asks the clipboard for a picture first and drops it on the board at its
own proportions; failing that, it turns the text into a note, however many lines
it is.

A picture is refused, with the reason, if it is over 32 MB, more than 20,000
pixels on a side or 40 million in all, or a PNG carrying compressed text or
a compressed colour profile,
which Qt would unpack whole however small the picture; the plain text a
screenshot tool writes is fine within the limits above. For a refused colour
profile, export the picture without its embedded profile first.
That holds whether it is pasted or carried in
a board you import. A picture that reaches `images/` some other way, copied or
synced in, is held to the same before it is first drawn: until then it shows
as loading, and one that fails shows *picture not shown* and why in its place.

`ctrl+c` goes the other way. A picture on its own lands on the clipboard as a
picture, ready to paste into a chat or an editor; anything else goes as its text,
and several items arrive as paragraphs in board order. Backgrounds are left out,
the way they are left out of every other bulk command.

External drag-and-drop is disabled. Qt reads a drag source's payload before
application size checks can run, and a source that never stops sending can
exhaust the shared shell's memory. Copy an image to the clipboard and use
`ctrl+v` instead; that path reads through the bounded helper. File-manager
"copy file" operations may offer file URLs rather than image bytes; use an
image viewer's **Copy image** command in that case.

`ctrl+n` makes a board and puts you straight into its first note, so a thought
can be captured before it is named; `F2` names it afterwards.

The plugin also ships a desktop entry, so the board can be opened from a
launcher, with a *New board* action for the same instant capture. Its installer
is in the plugin's folder:

```bash
~/.config/omarchy/plugins/thepixelgardener.omarchyform/desktop/install.sh
```

It writes three files, all in your home: the launcher entry,
`~/.local/share/applications/omarchyform.desktop`; the board file type,
`~/.local/share/mime/packages/omarchyform.xml`; and the small command the entry
runs, `~/.local/bin/omarchyform-open` (under `$XDG_DATA_HOME` and
`$XDG_BIN_HOME` when those are set). Then it refreshes the launcher and
file-type caches in that same data directory, when their tools are installed.

It checks all three before writing any, and refuses rather than overwriting
anything it did not put there: a file someone else owns at one of those paths,
or one of its own at the same, unknown, or newer entry version that you have
since edited (older managed entry versions upgrade automatically). Both cases
print what was found and exit non-zero; `--force` replaces the file once you
have decided that is what you want. `--uninstall` removes them under the same
rule. Nothing outside your home is touched, and it never needs `sudo`.

## Saving

There is no save key, though `ctrl+s` works if you want one. Structural
changes — adding, deleting, moving, connecting — are written immediately.
Typing settles for 700ms first, so a sentence is one write rather than forty,
and typing that never pauses is still written every five seconds. A drag or a
resize is written when you let go; `esc` before then puts it back where it
started. Switching boards or closing flushes whatever is pending. Board switching waits
for writes to finish. A failed backup or write leaves the board open in memory
and shows an error; use `ctrl+s` to retry. A slow save stays in progress until
the disk operation completes; retrying cannot replace its destination. Closing the surface keeps an in-flight
save running in the shell; it does not wait for disk completion.

If another program has the board open for writing, close that writer before
retrying. A drive that cannot grant a Linux file lease cannot safely replace
an existing board. Save a copy on a drive that supports leases.

A disk sync warning means the drive could not confirm a change. Keep the
board open, save a copy on reliable storage, and [check the recovery
files](files.md#where-your-board-lives) before closing.

The disk beside the board's name says where it stands: a plain disk when what is
on screen is in the file, the accent-coloured disk with a pencil while an edit
has not been written yet, a red disk with `!` when a write failed or someone else's
version is on disk, and a lock when the board is read-only. Closing with a red
disk keeps your edits in the shell, but nothing would say so once the board is
gone: the first `esc` — or the keybinding, or the bar's icon — adds
`esc: close anyway` to the line instead of closing, and the second closes.

When a conflict is resolved with **Use disk version**, the latest content and
its revision are read together under the write lock. A failed read or replacement
keeps your local edits and the conflict available for retry. If a save detects a
conflict while switching boards, that switch is cancelled; resolving the conflict
leaves the current board editable so you can switch again.

Which board you had open is remembered in `state.json` and reopened next time.

## Earlier versions

A board can be taken back to how it stood earlier. Open the command list (`:`),
choose **Earlier versions…**, and pick one: they are named by when they are
from, newest first, and typing part of a day or a time narrows the list. The
board becomes that version, and the board as it was a moment before is added
to the list, so going back can itself be gone back on. `u` does not undo it:
the board is read again from its file, as it is after any change on disk.

A version is the file a save was about to replace, set aside before it was
replaced. A board is saved every time typing pauses, so not every save keeps
one: at most one every ten minutes, forty for each board, and no more than
64 MB, with the oldest making way. The first save after a board has been left
alone for a while therefore keeps it as you left it. They live in
`~/.local/share/omarchyform/versions/`, outside the boards folder, and follow
a board that is renamed, moved, deleted or put back; destroying a board in the
trash destroys them with it. Whatever is on screen and not yet written is
written first, and a board with a failed save or two versions waiting for a
choice has to be settled before it can be taken back. A board that opens
read-only because its file is damaged can be taken back to one too.

If Omarchyform cannot keep the current board as an earlier version, it stops
the restore. The same applies to **Replace the version on disk** for files
up to 32 MiB. A larger file is moved to the backups folder instead, and the
notice says where. Ordinary saves can still
succeed when the earlier versions folder is unavailable.

This is not the timeline 0.4.7 to 0.4.10 had: nothing is recorded inside the
board's file, and a version is a whole board rather than a step.

## In your language

The board speaks the language Omarchy is set to under **Setup > Language**,
and follows a change while it is open. Its words come from `i18n/` in the
plugin's folder, one file for each language; whatever a language's file does
not have yet is said in English. English and German are complete. Keys are
still written as keys (`ctrl+s`, `esc`), and a hint lights the letter of its
key only where the word in your language starts with it, and says `a: …`
otherwise. Right-to-left languages are shown left to right for now. What is
on your boards is never translated.

The command list answers to a command's English name as well as its name in
your language, so a command named in a guide or by someone else can still be
found by typing it.

## Boards with an old history

Omarchyform 0.4.7 to 0.4.10 kept a timeline of every board's edits in the
board's file. That feature is gone. A board that still carries such a history
opens as usual, and nothing of the history is kept; the next time the board
is saved, it is written without it. Until then the history, with any text you
deleted from a note, stays in the file, so any edit is enough to remove it. The
backup of the version before that save keeps it until the save after. A copy
saved to share never included it.

The next save uses the lowest format that keeps the drawing intact. Connector
labels require version 9, standalone lines or arrows version 8 and item
textures version 7. Other boards use version 5. A release too old to read the
format opens the board read-only.

## It looks like Omarchy, because it asks Omarchy

Nothing about the appearance is invented here. The board takes the theme's
font family and its size tokens, so it follows `omarchy display text size`
like the rest of the desktop. Corners come from `Style.cornerRadius` (square
by default) and borders from `Style.normalBorderWidth`.

Items carry a **theme role** — `foreground`, `accent`, `urgent` or `muted` —
rather than a fixed colour, drawn as a translucent wash plus a hairline of the
same role. How strong the wash and the hairline are is the shell's call too:
`Style.normalFillAlpha`, `Style.selectedFillAlpha` and `Style.normalBorderAlpha`,
the weights its own surfaces use. Switch your theme and the board switches with
it. `c` cycles the role.

The board's panels — the command list, the browser, the shortcut list and the
question asked when a board has two versions — are drawn with the Omarchy UI
kit, the same way the shell draws its own menu: a solid card in the menu's
colours and font, inside the theme's border for it (a gradient, where the theme
has one), with the board dimmed behind. Their lists use the kit's rows — a
glyph, a name at heading size, and the keyboard cursor as a soft fill with its
label in the accent, which the shell keeps for that row alone. The shortcut
list (`?`) is in labelled sections with key caps and names the installed
version beside its title. In the header, the key icons are clickable buttons
with tooltips on hover, the save mark explains its state on hover, and the
menu's entries sit unboxed until pointed at or walked to.

**Theme**, **Lighter**, and **Darker** follow the desktop’s light or dark mode.
Omarchy themes declare `mode` in `colors.toml`; a theme without it falls back
to its background luminance. **Paper** and **Ink** use their own matching
foreground and pattern colours.

### Canvas background

Inside the board, click **Menu → Background** to open the canvas group. Choose
a pattern (**Dots**, **Grid**, **Ruled**, **Plain**) or a colour (**Theme**,
**Lighter**, **Darker**, **Paper**, **Ink**). The current pattern is highlighted.
You can also press
**Ctrl+P** outside a note and search for **background**, **texture**, or **pattern**.
Dots and Theme are the defaults. Paper and Ink also adjust text and item
colours to keep them readable. An existing preference for a plain canvas is preserved.

Patterns use the theme's colours and stay attached to the board as you pan and
zoom. The choice applies immediately and is remembered for bar and keyboard
opening. A choice made here takes precedence over the bar's initial canvas
settings. It applies to the working canvas in both panes; PNG exports follow the chosen canvas colour but
omit its pattern. Item textures are included in exports.
