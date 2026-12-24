# Subtrackr design rules

Read this before adding or changing a screen. The look is called **One bill**: a month
of money on white paper, in one typeface, with one pink slip that asks for a decision.

## The idea

Subtrackr is an app people open to get something done, so it is quiet. It has one
moment worth a screenshot: you answer the pink slip, the line is struck off, the total
rolls down and the next slip feeds in. Keep everything else calm so that moment stands
out.

## Tokens

All of them are at the top of `css/styles.css`. Do not add a colour, a font or a corner
radius anywhere else.

| Token | Light | Dark | For |
|---|---|---|---|
| `--bg` | `#ffffff` | `#161412` | the page, dialogs |
| `--text` | `#161412` | `#f6f2ee` | text, main buttons |
| `--muted` | `#66615c` | `#aaa29a` | second lines, dates |
| `--accent` | `#b92b10` | `#ff8a6b` | selected, expensive, wrong |
| `--slip` | `#ffc9b8` | `#f3b9a6` | a decision, and nothing else |
| `--bar` | `#bdb7b0` | `#6b645d` | bars that are not selected |

- **Red means something.** It marks where you are, a charge that is unusually big, and
  things that have gone wrong. It is never decoration, and good news is not green.
- **Pink means "your move".** Only a slip, a credit to claim, and the choice at the foot
  of a serious dialog are pink.
- **One family**, Schibsted Grotesk, bundled in `fonts/`. Weight and size do the work.
- **Corners** are 4px. Sections are separated by space and a hairline, not by boxes.

## Every screen

1. **One job.** It opens with a short title, one huge figure (`UI.hero`) and one
   sentence that says what the figure means. A screen with nothing to count opens with a
   plain title.
2. **Lists are bill lines.** Day, logo, name, amount, on a hairline.
3. **The navigation never moves.** Four sections (Bill, Cards, Spending, Settings), and
   a row of screens inside each. New screens go in `SECTIONS` in `js/app.js`.
4. **One main button.** Black for the main action, outlined for the rest, underlined text
   for actions on a row.
5. Touch targets are at least 44px, and every screen works at 320px wide, in the dark,
   and with the text at Extra large.

## What just happened, take it back, what next

- Every change to someone's data goes through `ST.app.change(sentence, fn)`, and every
  setting through `ST.app.set(sentence, patch)`. That puts the sentence in the strip at
  the bottom with **Undo**. Never change the saved state any other way.
- The sentence says what is true now, with names and amounts: "Audible is off your bill.
  We will watch for new charges." Not "Saved".
- **Do not ask "are you sure?"** for something Undo can bring back. Use `UI.ask` only for
  the few things it can't: turning off the lock, deleting the synced copy.
- `UI.toast` is for a passing remark that changed nothing.

## When it goes wrong

Design this first, and as carefully as the good day.

- **Not saved:** the strip turns red and stays until it is fixed. The dialog lists the
  changes that are waiting and what is safe.
- **Charged after cancelling:** goes above the bill, with the amount in red and the
  message to send already written.
- **Copying is blocked:** select the text and say how to copy it by hand.
- **Closing something half typed:** ask underneath it, with what was typed still in view.
- **Nothing here yet:** say what goes here and offer the first step.

## Words

Write the way a person talks. Short, full sentences. Name the service, the amount and
the day. Say "we" for Subtrackr and "you" for the reader. No exclamation marks, no
dashes in place of full stops, no jargon ("on your bill", not "tracked"). When a pause
or a cancellation only happens in Subtrackr, say so.

## Motion

Two movements: the total rolls to its new value, and the next slip rises 24px into
place. Both settle in under half a second with `cubic-bezier(.2,.8,.2,1)`, and both are
off when the device asks for reduced motion.
