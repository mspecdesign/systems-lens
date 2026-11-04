# Systems Lens

A domain-agnostic systems engine with a diagnostic layer: see a whole system as a living map, and know *why* it's in the state it's in. Built on stocks, flows and feedback (Meadows' *Thinking in Systems*). Not a dashboard: every red thing explains itself, in the words the business already uses (5 Whys, bottleneck, cover, lead time).

Start with `docs/DESIGN.md`. Decisions not covered there are in `docs/DECISIONS.md`. The engine began life inside a mining game, Overburden, which now lives in its own repo (github.com/mspecdesign/Overburden) and is not on this build path.

## What's here

| Package | What it is |
| --- | --- |
| `packages/engine` | The core. Pure, deterministic tick over nodes, flows and influences; inputs as the only way anything changes; forecast, trace and 5 Whys, "why so soon?", reach, bottleneck, groupings and summaries, structural edits and refinement, `until`. No domain words. |
| `packages/authoring` | The plain vocabulary: describe a job (what you deliver, items, steps, people, machines) and compile it to engine inputs. Material requirements planning. Generic plain-language whys. The first real example is the Dust Ranger enclosure order. |
| `apps/web` | The renderer: a live organic map with layers, breadcrumb trails, a why panel and time controls. Scenario-driven; one app for any system. |

## Running it

Node 20 or later. From the repo root:

```
npm install
npm test            # all packages, headless
npm run typecheck
npm run dev         # the web app, with a scenario switcher in the header
```

If `npm install` leaves vitest or tsc unable to find a native binding, npm installed another platform's binaries. On this author's Windows machine that's caused by `os=linux` in `~/.npmrc`; either remove that line or force the platform:

```
npm install --os=win32 --cpu=x64
```

## The system in the app

- **Essential Dynamics: Dust Ranger order.** A real 3D-printing and assembly job built from nothing with the plain vocabulary. Runs on one-minute ticks at up to a day per second. Click a printer to see what it's waiting for and why; "Run it forward" says when the 100th ships.

## Where it's going

Build order step 3, the problem layer: a recipe as a JSON document, questions as data, what-if comparison, assumptions shown with every answer. Then a second vocabulary (a haulage fleet) to prove the engine is as general as it claims. See `docs/DESIGN.md` §7.
