import QtQuick
import "BoardStore.js" as Store

// What the items on screen cost to draw, together. Each item's own drawing is
// bounded (Store.notePreview, Store.texturePath, Store.dashes), but a board
// can stack thousands of them on one spot: 130 KB of dotted boxes held the
// shell for 20 seconds and took a gigabyte. Every item says here what it would
// draw at full detail while it is on screen, and past the budget all of them
// draw less: a coarser texture, longer dashes, the start of a long text.
// Each step is half as much, so what is drawn stays within the budget.
QtObject {
  id: budget
  // A picture to be exported is drawn once, and gets more.
  property int share: 1
  property int strokes: 0
  property int letters: 0
  property int strokeStep: 0
  property int letterStep: 0

  // Less detail takes effect at once, before the next item is built. More
  // waits for the change to finish: a board being closed takes its items away
  // one by one, and those left must not be drawn again on the way. And it waits
  // for half the budget to be free: at the edge of it, a note going in and out
  // of view while panning had everything else drawn again each time.
  function weigh(strokes, letters) {
    budget.strokes += strokes
    budget.letters += letters
    budget.strokeStep = Math.max(budget.strokeStep, Store.thinning(budget.strokes, Store.STROKE_BUDGET * budget.share))
    budget.letterStep = Math.max(budget.letterStep, Store.thinning(budget.letters, Store.LETTER_BUDGET * budget.share))
    // Nothing on screen: the next board starts from full detail.
    if (budget.strokes === 0) budget.strokeStep = 0
    if (budget.letters === 0) budget.letterStep = 0
    if (budget.strokeStep > 0 || budget.letterStep > 0) budget.settling.start()
  }
  property Timer settling: Timer { interval: 0; onTriggered: budget.settle() }
  function settle() {
    budget.strokeStep = Math.min(budget.strokeStep, Store.thinning(budget.strokes * 2, Store.STROKE_BUDGET * budget.share))
    budget.letterStep = Math.min(budget.letterStep, Store.thinning(budget.letters * 2, Store.LETTER_BUDGET * budget.share))
  }
}
