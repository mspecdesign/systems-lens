# Toward a vocabulary builder

*Working note, 2 Dec 2026. Nothing here is decided: it's the case for a shape, and what the first real job taught. See `DECISIONS.md` for what is.*

## What a vocabulary is today

The job-shop vocabulary (`packages/authoring`) is four things, all hand-written:

1. **Nouns** in the business's words: an order, items, steps (hands-on or a machine job), people and their hours, machines, and now supply (lead times, orders on file). The `Recipe` type.
2. **A compiler** from those nouns to engine inputs (`compile`).
3. **A checker** that says what's wrong, where, and what would be valid (`readRecipe`).
4. **Words**: labels, the 5 Whys sentences, the questions and their answers.

Underneath, the engine sees only a few building blocks:

| Building block | What it is in the engine | Job-shop noun that uses it |
| --- | --- | --- |
| Pile | A node holding a stock | Item on hand |
| Bench | A process that uses inputs plus a person's time | Hands-on step |
| Repeating job | A task that consumes at start, produces at end, pauses at holds for its attendant | Machine step |
| Presence | A schedule: a node that's only there in its windows | Person's hours |
| Flow | A link that moves a quantity | Implied by "uses" |
| Target | A stock with a limit, measured as the outcome | The order |
| Delivery | A scheduled `receive` input | An order on file landing at its ETA |

A vocabulary is a mapping from someone's nouns onto those blocks, plus their words. A small haul fleet maps onto the same blocks: a truck is a repeating job that consumes at the pit, produces at the dump and waits for the loader. So does a print farm, a kitchen, or a bench build of control units.

## The shape this points to

- **A vocabulary as a checked document, not code.** It declares its nouns, which block each maps to, which fields each takes, and its words. One generic compiler and checker read it. The job shop becomes the first such document, and the test is that every current answer comes out identical.
- **Tuning is editing a file.** Rename, split a noun, add a hold, mark a guess, then check and ask again, in seconds.
- **The loop exists now:** `lens check | status | ask | compare | matter` (`apps/cli`), in words or JSON. That's what a person, a Claude Code skill, or the app's LLM guide drives: draft, check, fix the listed problems, ask, adjust.
- **The LLM guide drafts, never answers.** It references a skill or design reference for the task (how to interview for it, which blocks fit), writes the vocabulary and the description, and marks everything it guessed as assumed. The engine answers.
- **The question sets the detail.** "When will it be ready?" needs steps, times and hours. "Which supply am I exposed to?" barely needs people. The guide should ask only for what the question needs.

## What the first real job couldn't say

A 14-unit electrical bench build, drafted from its parts list (kept privately with that job). The supply vocabulary added for it handled lead times, orders on file, order-by dates, the critical part and staged promises. These it couldn't express:

1. **Ranges on dates, lead times, durations and hours.** "Which assumptions matter" tested nothing, because every guess was one of those and ranges only took numbers. *Closed the same day: ranges are written like the value (`["4h", "10h"]`, `["2026-12-09", "2027-01-13"]`, `["18:00", "21:00"]`). On the real job it then named the one ETA worth chasing: it moved the first-4 date by four weeks; nothing else moved it by more than one.*
2. **Variants:** the same unit built two ways depending on where it goes.
3. **Work and kits per site**, separate from the unit's build.
4. **First-off versus repeat:** unit 1 includes proving the design and writing the program; unit 5 doesn't.
5. **People shared across jobs:** the model owns a person's hours for one job only.
6. **Cost and price** for a quote.
7. **Order quantities:** minimum orders, pack sizes, price breaks.
8. **An order on file landing after it's needed:** it shows as a stall, not as "chase this order".

Items 1, 4 and 8 fit the current vocabulary with small additions. Items 2, 3 and 5 are what a vocabulary builder has to handle: they're where one domain's nouns stop fitting another's.

## Open questions

- Is the builder for you (stand up a new domain quickly, in Claude Code) or for testers (inside the app)? The data shape serves both; it decides which comes first.
- How far should a vocabulary be able to go beyond the current blocks? New blocks are engine work and need tests; new nouns over old blocks are just data.
- Where do skills and design references live so the app's guide can use them: in this repo, the shared skills repo, or with each domain?

## Small next steps, in order

1. ~~Ranges on durations, dates and lead times~~ (done).
2. Call out orders landing after they're needed (gap 8), and first-off time on a step (gap 4).
3. Prototype the vocabulary-as-data shape with the job shop, proving identical answers.
4. A Claude Code skill that drives the `lens` loop to draft a description for a new job.
