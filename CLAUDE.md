# Systems Lens

Read `docs/DESIGN.md` before doing anything substantial. It is the basis of design.

## What this is

A domain-agnostic **systems engine** (nodes, edges, state, cascades, layers, groupings, semantic zoom) with a **diagnostic layer** on top: trace and 5 Whys, "why so soon?", the bottleneck, buried issues, short-range foresight, and what-if comparison. It is a tool for seeing a whole system and knowing *why* it's in the state it's in. Not a dashboard, not an optimiser, not a predictor of the far future.

Domains plug in as **skins** (node types, layers, colours) and **vocabularies** (plain-language descriptions, such as a bill of materials plus routing, that compile to engine inputs). The first application is Essential Dynamics' job shop; the second will be a haulage fleet. **Overburden**, the mining game this engine was first built for, lives in its own repo (github.com/mspecdesign/Overburden) and is not on this build path. The engine must never know which skin or vocabulary it's running.

## Architecture rules (non-negotiable)

1. **State, tick, render are separate.**
   - `state`: plain serialisable data. No classes with behaviour, no functions, no DOM.
   - `tick(state, dt) -> state`: pure and deterministic. No `Date.now()`, no `Math.random()` inside. Time and randomness come in as inputs (seeded RNG in state or as an argument).
   - `render`: reads state, never writes it.
2. **No domain words in the engine.** No "crusher", "ore", "printer", "truck" in `packages/engine`. Domain lives in a skin or a vocabulary: node types, rules, layers, colours, words.
3. **Layers are pure functions** of state (`state -> visual attributes`). Adding a layer never touches the tick.
4. **Cascades happen in the tick**, by propagation along edges. Never fake them in the renderer.
5. **Offline progress = run the tick N times.** If that's slow or non-deterministic, the engine is wrong.
6. **Feeds write into state** through a defined input interface. Simulation, business data, telemetry and UI actions are all feeds.
7. **Diagnosis before prediction.** Every answer carries its reasons. A projection says what it assumes and how far it reaches. Nothing claims to know the far future.
8. **No game mechanics in the engine.** Game-legible interface ideas (living map, colour as state, size as relevance, zoom, time controls) are welcome. Mechanics (fog of war, rewards, win conditions, random findings) belong to a game skin, if ever.

## Working style

- Engine first, **headless, with tests**. No UI for a behaviour until it works in a unit test.
- TypeScript, strict mode. Vitest for tests.
- Small steps. Each step ends green.
- Prefer boring, essential solutions. Not over-engineered, not under-built.
- Business words over engine words in anything a user sees (see the vocabulary table in `docs/DESIGN.md`).
- When a design decision isn't covered by `docs/DESIGN.md`, make the simplest call, note it in `docs/DECISIONS.md` (date, decision, reason), and carry on.

## Layout

```
packages/
  engine/           # domain-agnostic core: types, tick, inputs, forecast, trace, reach, bottleneck, groupings
  authoring/        # the plain vocabulary (Recipe), MRP, compile to inputs, generic plain-language whys
apps/
  web/              # renderer: live organic map, layers, panel, time controls; scenario-driven
  cli/              # `lens`: check, status, ask, compare, matter on recipe files; text or --json (build: npm run build, run: npm run lens -- ...)
docs/
  DESIGN.md         # basis of design
  DECISIONS.md      # calls not covered by DESIGN, newest at the bottom
  VOCABULARY.md     # working note: toward a vocabulary builder (not decided)
```

## Current phase

Build order step 3, **the problem layer**, is done (2 Dec 2026, branch `problem-layer`): recipes are checked JSON documents, questions are data with dated, reasoned answers, what-ifs compare two runs, assumptions carry ranges and sensitivity, and the job-shop analyses (what limits output, exposure, areas) are in the app. Next (being explored, 2 Dec 2026; see the last entries in `docs/DECISIONS.md`): a **vocabulary builder** rather than another hand-written vocabulary. The haulage vocabulary is parked. The likely shape is vocabulary as data (a document mapping someone's nouns onto the engine's few building blocks, plus their words) with one generic compiler and checker; a command-line check/ask loop; and an LLM guide, in the app and as a Claude Code skill, that references a skill or design reference for the task and drafts vocabularies and descriptions, never answers. First real task to tune against: the pump-controller build job. Nothing is settled yet: discuss before building. See `docs/DESIGN.md` §7.
