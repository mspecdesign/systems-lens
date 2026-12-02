# Systems Lens — Concept and Design Theory

Basis of design for this repo. Captured 31 Oct – 1 Nov 2026, and reframed on 1 Nov 2026 around the general tool rather than the game that started it. The game, Overburden, was split into its own repo on 4 Nov 2026 (github.com/mspecdesign/Overburden) and is not on this build path.

---

## 1. The core idea

The world needs people who can zoom out and see the big picture. This project makes that view visible, so people who don't naturally think that way can see it too.

Specialists see their own unit in depth: the laser, the crusher, the cash flow. A systems thinker sees the units as one interconnected web, and how an action in one ripples through the rest. That view usually lives in one person's head, which makes it fragile and hard to share.

The tool externalises it: a fluid, organic web you can read at the unit level, then back out to the whole system.

**Not another dashboard.** A dashboard tells you a number has gone red. This tool tells you *why* it went red, what it is about to take down with it, and what is limiting you. Diagnosis comes first. Foresight comes second, and is kept short and honest. Predicting the far future is not attempted: there are too many variables, and a tool that pretends otherwise is theatre.

Three promises, in order of importance:

1. **Know why.** Anything strained or stopped can be followed back to its cause, across the whole system, in the words the business already uses: 5 Whys, root cause, bottleneck.
2. **See the whole, honestly.** The same system at every altitude, with what's buried beneath each level carried up as its own signal, so green on the outside can never hide red inside.
3. **See what's next, within reach.** When a buffer runs out, when a machine next needs someone, when the order finishes if nothing changes, and how two choices compare. Every projection states what it assumes.

What it is **not**: an optimiser (it runs the plan you give it and shows where it breaks; it doesn't search for the best plan, though comparing a handful of what-ifs gets most of the way there), a statistical predictor, a forecaster of the far future, or a dashboard.

- **Who it's for:** not the systems thinker, who already sees the web. It's for the specialist who never could. When the engineer who only sees the laser watches their late job ripple into cash flow, the tool has done its job.
- **Game-legible, not gamified.** Strategy games are the best interfaces ever built for managing complex systems; business tools are some of the worst. The aim is the clarity and sense of consequence a game gives you: a living map, colour that means state, size that means relevance, zoom, visible consequence, control over time. Not points, badges, fog of war or win conditions bolted onto work. Game *interface* stays; game *mechanics* go.
- **One engine, several front doors.** One tool can't do everything, and the history of system dynamics software shows that a blank canvas kills adoption. So the engine is general and the ways in are specific: a plain vocabulary for each family of problem (a job shop, a haulage fleet) that compiles to the same engine, plus a manual editor for the expert. The engine never knows which door you came through.

---

## 2. The engine

Strip out the mining and the game, and what's left is a domain-agnostic engine. **Nothing domain-specific lives in the core.**

| Primitive | What it is |
| --- | --- |
| Node | A unit holding stocks: an asset, a team, a job, a site |
| Link | A flow (material, money, people, time) or an influence (information) between units |
| Colour | Health at a glance: idle, working, strained, failed, done |
| Layer | A lens that recolours the same map: production, maintenance, cost |
| Cascade | A failure or change propagating along the edges |
| Fog | Parts of the system known to exist but not yet modelled or observed |

### Architecture: a dispatch system with a renderer bolted on

Three parts, kept strictly apart:

1. **State.** A graph in memory. Nodes have properties (health, wear, queue, timer); edges have flows (rate, capacity). Pure data: no logic, no visuals.
2. **Tick.** A pure function: `nextState = tick(state, dt)`. Each tick, flows move along edges, timers count down, wear accumulates, and a node that's over capacity or failed pushes consequences to its neighbours. That propagation step *is* the cascade. Offline progress = run the tick N times on return.
3. **Render.** Reads state and draws it; never writes it. Colour is derived from health. A layer is a function `state -> colour/size/label`. Semantic zoom decides which nodes merge at each altitude.

```
  FEEDS                 ENGINE                    APPLICATIONS
  Business data    -->  state (graph)        -->  ED job shop        (proves it's useful)
  Live telemetry   -->  tick(state, dt)      -->  Haulage fleet      (proves it's general)
  Simulation       -->  diagnosis, foresight -->  (any vocabulary)
                        layers, zoom
                        (no domain baked in)
```

- **Feeds** write into state (simulation, Xero/quoting tools, telemetry).
- **Skins** define node types, rules, layers and colours. The core never knows what a crusher is.

### Semantic zoom

The core interaction. Zoomed in, you see a unit as its specialist does: its state, wear and crew. Zoom out and units merge into groups, groups into the whole system, and what you see shifts from *state* to *pattern*. It isn't just smaller icons; each altitude shows different information.

#### The problem it exists to solve

From altitude, things look fine. Zoom in and there are issues everywhere, plain to the people who work there, buried in layers and context. This is the "watermelon": green outside, red inside. It's how things get missed in real life.

The high-level view isn't wrong. "We shipped 10 t/s" is true. What it leaves out is **what it cost to keep it true**. Meadows gives the mechanism: a system can hold its output steady while it quietly runs down a buffer (the stockpile draining, wear climbing, overtime, cash runway). Output looks fine until the buffer is gone, and then the failure looks sudden to everyone except the people at the bottom, who saw it coming for weeks. They just weren't on an information flow that reached the top. That's bounded rationality: every level acts sensibly on what it can see. Over time it becomes drift to low performance: the people closest to a problem get used to it.

So zoom must never trade one truth for another. **Each altitude keeps its honest view, and carries a separate signal of what's buried beneath it.**

#### Groupings: many stakeholders, many views

A system has many stakeholders, and each groups it differently. The same nodes can be grouped by site, area and unit, or by function, by customer, by owner, or by cost centre. These cut across each other, and none is "the" hierarchy.

- A **grouping** is data: a named tree that assigns nodes to nested groups. A world can hold several groupings. One is shown at a time, and switching between them is switching stakeholder.
- Skins ship template groupings ("by site", "by process"). Users can add their own.
- A node can sit in one group per grouping. A node no group claims sits at the top level.

#### Aggregation is a lens, not state

Grouping and summarising are pure functions of state, like layers. **The tick never knows groups exist.** Changing a grouping can never change what happens in the system, only what you can see of it.

A collapsed group behaves like a node:

- **Stocks** combine its members' stocks, by quantity.
- **Links** are the flows and influences that cross the group's boundary. Links inside the group disappear into it.
- **Outcome** is what crosses the boundary: inflow, outflow, money. This is the top-level view, and it stays exactly as good as it truthfully is.

**How stocks combine depends on who's looking.** Tonnes and dollars usually add up. Wear usually doesn't: three machines at 80% wear are not "240% wear". But even that is a viewpoint. A maintenance planner may want the worst machine (max). A reliability engineer may want the fleet average (mean). A finance view may not show wear at all. So the combining rule (`sum`, `max`, `min`, `mean`, or hide) is set **per view**: a grouping says how it combines each quantity, with a quantity's own default as the fallback.

#### What travels up

Alongside its outcome, every group carries two signals that are never averaged into its colour:

1. **Foresight (leads).** How long until something inside changes the outcome.
   - Every stock has a net rate, so the engine can say *time until empty* or *time until full*.
   - Every threshold influence knows its trigger point, so the engine can say *time until it fires* (a breakdown, a shutdown, a covenant breach).
   - The group reports the soonest few. "Shipping fine; three buffers draining; the first runs out in 40 min."
2. **Condition.** The worst status inside, and the count of members in each status. One red among forty greens stays one red; it never becomes "mostly green".

Foresight leads because it's what the higher altitude can act on. Condition backs it up when someone asks "how bad is it in there?".

#### Not every buried issue should surface

Specialists see issues everywhere, and many are noise at higher altitudes. A buried issue earns a place in a group's foresight when it **reaches the group's outcome**: when a path of flows or influences leads from it to a boundary-crossing link without a buffer big enough to absorb it in the time that matters. Crusher wear reaches the port. Wear on a bench behind a full stockpile might not, yet.

Ranking issues by whether they reach the outcome, and how soon, is a calculation through the graph. It's an engine job, and it's the most systems-thinking thing the tool does. It's also Meadows' leverage point 6, information flows, applied at every altitude.

**Reach is computed by simulation.** Copy the world, force the issue to happen, run the real tick until the group's outcome drops, and measure the time. It's exact: parallel paths, buffers and loops come for free because it's the actual engine. It costs one simulation per issue, which is fine at this scale. Optimise (cache, or approximate by walking the graph) only when needed. It follows the same principle as offline progress: the answer comes from running the tick.

#### Strain from outside: breadcrumbs

A group can be hurt by something that isn't inside it. Processing starves because the drill in Extraction failed. That isn't buried beneath Processing, so it doesn't belong in Processing's foresight. It belongs on the **connecting line**: the boundary link that carries strain into the group shows it, so you can see strain creeping in from outside rather than mistaking it for a problem in the room you're looking at.

Every strained link and node can be followed back, like a breadcrumb trail, to where the strain started. The engine provides a **trace**: given a node or link, the chain of links and nodes back to the origin of its strain (a failed machine, a closed road, an empty account). That's the "oh, *that's* why" moment, available at every altitude and across group boundaries.

#### Root cause analysis, in the terms people already use

Businesses already have a vocabulary for this. The tool should speak it, not invent its own. Two standard methods map directly onto the engine:

**5 Whys = a trace.** Each step of a trail answers "why?" for the step before it. After the crusher wears out, the port's trail reads as a textbook 5 Whys:

```
Problem: The port has run out of crushed ore.
1. Why? Nothing is arriving from the stockpile.
2. Why? The stockpile has run out of crushed ore.
3. Why? Nothing is arriving from the crusher.
4. Why? The crusher has stopped.
5. Why? Its wear reached the breakdown point.   <- root cause
```

(Generated by the engine and a mine skin, not written by hand. The same failure seen from the pit, five hops upstream, is 11 whys deep. This came from the Overburden fixture, now in its own repo; the engine tests carry the same scenarios.)

The engine turns the trail into steps; wording them in plain language is the skin's job, because the words are domain words ("crusher", "liner", "invoice"). Every step of the trail is a "why", except an influence, which is the "because" joining a cause to its effect and reads as part of the step it leads to. **The number of whys is however many the system needs, never capped at five.** If the chain is nine layers deep, all nine are shown, because a buried layer is exactly what this tool exists to surface. As in practice, the chain ends at a cause someone can act on: a stock level, a direct decision, or a signal from outside.

**"Why so soon?" Contributing causes behind a level.** *(Built; the three-stage fragmentation example below is a test.)* A trail that ends at "the liner's wear reached the breakdown point" is true but shallow. It reads as "it just wore out", and it hides process problems. The deeper question is why it got there *so soon*. Suppose the rock arriving is oversized because of poor blast fragmentation. That accelerates liner wear, but in a pure causal chain it never appears: nothing upstream has *failed*. The engine can see it anyway, because every node keeps both its base (rated) parameters and its effective ones after influences. When a trail reaches a stock level, it continues: compare the rate that filled the stock with its rated rate, and follow the influences that pushed it up.

```
5. Why? The crusher liner's wear reached the breakdown point.
6. Why so soon? It's wearing 1.6x faster than rated.
7. Why? Oversized rock from blasting (poor fragmentation).   <- contributing cause
```

That turns "it wore out" into a process issue someone can act on, often in another department, upstream.

**Fishbone (Ishikawa) = the full cause tree (later).** 5 Whys follows one chain, and that's its known weakness: real problems are often several things accumulating, such as a buffer run low *and* a machine worn *and* a road throttled. The fishbone shows every contributing cause, with how much each contributed, generated from the live system rather than drawn on a whiteboard. Its classic branches (the 6 Ms: Machine, Method, Material, Man/people, Measurement, Mother nature/environment) come from the skin: each node type or quantity can be tagged with a category, so causes sort themselves onto the right bone. The forward-look mode of reach feeds it naturally, because at the moment an outcome drops every contributing cause is present in the state at once.

**Everyday terms for engine ideas.** Where an operations or business term already exists, the user-facing language uses it:

| Engine | Business term |
| --- | --- |
| `availability` | Availability, as in OEE (availability × performance × quality) |
| A stock between two processes | Buffer, WIP, inventory, safety stock |
| Buffer time from reach | Cover, runway, days of stock |
| The node that limits throughput | Bottleneck, constraint (Theory of Constraints) |
| Time until a threshold fires | Time to failure, service due, MTBF |
| Forecast impact on an outcome | Time to impact, early warning, leading indicator |
| Outcome | Output, throughput, KPI, lagging indicator |
| Trace | 5 Whys, root cause |
| Cause tree | Fishbone, Ishikawa, RCA |
| Influence | Driver, dependency |
| Flow delay | Lead time |

#### Learning from history: incidents and predictive analytics (later)

Forecast and reach project forward from the model's rules. History tells us whether those rules are right. Start simple and let it grow:

1. **Log every incident.** Each time something fails, record it as an incident: what failed, when, how long it was down, what it cost (repair, plus outcome lost), its duty since the last reset (tonnes crushed, hours run), and its root cause (the 5 Whys at the moment it failed, *including the "why so soon?" contributing causes*). Capturing the whys at the time matters: a cause like poor fragmentation may be gone by the time anyone looks, and across many incidents it's what shows a pattern ("liners fail early whenever blast pattern B is used"). Incidents are derived from the event log, which already holds the status changes, tasks and inputs, so nothing new has to be captured by hand.
2. **Compare with history.** For each node, component or type: mean time (or duty) between failures, mean time to repair, cost per failure, and the most common root causes. In business terms: an incident register, MTBF, MTTR, failure history. "The liner usually goes at 68,000 t; this one is at 61,000 t."
3. **Feed it back into the model.** When history disagrees with the model ("the liner is rated for 72,000 t but lasts 65,000 t on average"), propose a correction: a new threshold, a new wear rate. Applied as an ordinary input, it's versioned and replayable like any other edit. The forecast gets better the longer the system runs.
4. **Grow into real prediction** once there's enough data: spread as well as averages ("90% of liners last between 60,000 and 70,000 t"), then reliability methods such as Weibull analysis, then predictive maintenance against live telemetry.

This closes a loop Meadows would recognise: the system's own experience becomes an information flow that corrects the model people act on. It stays outside the tick. History is read from the log and turned into suggested edits; the engine stays pure and deterministic. In a simulated fixture, failures are deterministic, so history would only rediscover the rules; it earns its keep in the business applications, where real failures don't follow the model. Persistence already suits it: incidents can be a Firestore collection derived from the log, with BigQuery export for heavier analysis.

#### Build order for zoom

1. **Forecast primitive** (engine). For every stock, the net rate and time to empty or full. For every threshold influence, its distance to trigger and the time until it fires at current rates. Useful on its own, e.g. in the shift report ("crusher service due in about 1.5 h"). *Done.*
2. **Groupings and summaries** (engine). Groupings as data, each with per-quantity combining rules. `summarise(world, grouping)` returning combined stocks, boundary links, outcome, condition and foresight per group. *Done.*
3. **Trace** (engine). The breadcrumb from a strained node or link back to its origin. Boundary links report incoming strain with its trace. Presented as 5 Whys. *Done.*
4. **Reach** (engine). Rank foresight by when each issue hurts the group's outcome, by simulation. Two modes on the same machinery: *isolation* (force each issue alone, measure cover against an unforced run) and *forward look* (run as-is to the first drop, trace everything strained at that moment). *Done.*
4b. **Bottleneck analysis** (engine). When an outcome falls and nothing has failed, a shortfall rather than a breakdown, the question becomes "what limits throughput?": the constraint, in Theory of Constraints terms. It's a min-cut over flow capacities and process rates, and it's the root cause that 5 Whys can't reach when there's no strain to follow. Buffers aren't counted as supply, so it's the sustainable answer: in a pit-to-port chain the pit sets the pace, not the stockpile link that's also running flat out. *Done.*
5. **Renderer.** Semantic zoom that draws a collapsed group as a node, with foresight as a separate visual channel (a ring, a badge, a countdown), never as a change to the group's own colour. Incoming strain is drawn on the connecting lines.

### The renderer

**Web only.** A system at this scale needs a big screen to be seen; a phone would only clutter it. It works in a phone browser, but it's designed for a desk.

**Stack:** a Vite + React app in `apps/web`. d3-force does the **layout** (where things sit); our own React SVG does the **drawing** (what they look like). They're kept apart so that if a large business view outgrows SVG, only the drawing swaps to Canvas or WebGL. React Flow is the likely base for the authoring screens (onboarding, the manager hub), which are editors rather than living maps.

**Layouts are view state, not world state.** The engine never knows where anything is drawn. Positions are saved per grouping, can be pinned by hand, and persist between visits, so the map stays calm and familiar instead of re-shuffling.

- **Organic (default).** A fluid, force-directed mind map that settles, then stays put. That fluidity is a big part of the feel.
- **Site plan (option).** Things arranged as they are in the world: pits, roads and plant where they physically sit; machines where they are on the shop floor. Same nodes and links, different positions.

**One visual channel, one meaning:**

| Channel | Means |
| --- | --- |
| Colour | State (status, or the layer's value). Status also has a small shape or icon, so colour-blind viewers aren't left out |
| **Size** | **Relevance in the current layer**, from the layer's `intensity`: throughput (status), utilisation with the constraint largest (production), nearness to failure (maintenance), $/s (cost), soonest impact (foresight). Scaled by area, with a minimum size; a failed node always stays prominent. Switching layers animates sizes, so the map breathes and you watch attention move |
| Link width | Capacity, as a faint casing, with actual flow as the fill inside it. A full pipe looks full |
| Particles on links | Flow moving, at a speed that follows the rate |
| Ring around a node or group | Foresight: a countdown that closes as the issue approaches. Never a colour change |
| Amber pulses on a boundary line | Strain coming in from outside the group |
| Dimming | Everything except the selected node's breadcrumb trail |

**Influences** (the "because" links) are hidden by default to avoid spaghetti. They show when a node is selected (its drivers and what it drives), or for everything when the **drivers layer** is toggled on.

**Semantic zoom:** a collapsed group is one node (size from its outcome, a badge for its condition, a ring for its foresight), and its labels show *pattern* ("Processing: 10 t/s, liner due in 40 min"). Opened, its members spring out from where it was, and labels show *state* ("Crusher liner: wear 78%"). The scroll wheel changes altitude; clicking opens a group.

**Time:** live (1x), 60x and 3600x; pause and step. On open, offline progress runs and the shift report appears.

### A runtime, not a viewer

Static systems maps already exist, and most end up as screensavers: impressive, but nobody makes a decision from them. This engine is live. State changes, things flow, failures ripple, and the layers explain why.

### Relationships: stocks, flows and feedback

The model under the engine is the one in Donella Meadows' *Thinking in Systems*. A system is stocks, the flows that fill and drain them, and the information that governs those flows. The engine should be able to express anything that book can draw, and nothing more exotic than it needs.

| Meadows | Engine | Example (mine / business) |
| --- | --- | --- |
| Stock | A named quantity held on a node: `stocks: { ore: 40, money: -1200 }` | Ore on the stockpile / cash in the bank, jobs in the queue |
| Flow | A **flow link** moving a conserved quantity from one node's stock to another's | Ore along a haul route / cash from customer to us |
| Source and sink ("clouds") | A node process that creates or destroys a quantity | The pit makes ore, the port ships it / a customer pays, a supplier is paid |
| Information link | An **influence link**: a value read from A governs a parameter of B | Crusher wear raises workshop cost / a late job lowers next month's cash |
| Delay | `delay` on a link: transit time on a flow, lag on an influence | Trucks in transit / invoices paid in 30 days |
| Buffer | Stock size relative to its flows | Stockpile hours of cover / months of cash runway |
| Feedback loop | A cycle of links. Emerges from the graph; never declared | Wear -> breakdowns -> overtime -> deferred maintenance -> more wear |

**Two link kinds, not more.** Flow moves stuff and is conserved: what leaves A arrives at B. Influence moves information and is not conserved: nothing leaves A. A dependency ("the crusher needs power") is an influence with a threshold shape, so it isn't a third kind.

**Influences are data, not code.** An influence names what it reads (a stock, a parameter, a status or a flow rate), what it writes (a parameter on the target), and a shape: `linear` (gain), `threshold` (on or off past a point) or `curve` (a lookup table). Shapes are serialisable, so they live in state, can be edited at runtime, and can be shipped as pre-wired templates per industry. A skin may register a named function for the odd case that doesn't fit.

**Costs fall out of the same model.** A cost tied to something moving belongs to a process or flow: money is just another quantity ("the crusher consumes 1 t ore and makes 1 t product and -$3"; "haulage costs $/t·km"). A cost tied to a condition is an influence ("maintenance cost rises with wear"; "overtime cost rises when the queue passes 80%").

**The skin declares; state references; the tick integrates.**

```
  SKIN (registry)    quantities, node types and their processes, influence presets
  STATE (data)       nodes { type, stocks, params }, links { kind, from, to, quantity | read/write/shape, delay }
  TICK (pure)        1. apply queued inputs
                     2. influences: compute each node's effective params from LAST tick's values
                     3. processes: nodes convert and create or destroy quantities
                     4. flows: move quantities along flow links
                     5. derive status, emit events
```

Every influence reads the previous tick, so a feedback loop can never be a circular evaluation; it just carries the one-tick delay a real loop has anyway. This is plain Euler integration, `stock(t + dt) = stock(t) + (inflow - outflow) * dt`, the same thing a system dynamics package does. Delays keep their in-transit values or signal history in state, so they survive save and offline progress.

**Loops are a layer.** If influences carry polarity (does more A mean more or less B?), the engine can find cycles in the graph and label them reinforcing (R) or balancing (B). Showing someone the loop that's running their operation is the most Meadows thing this tool can do.

**Where this sits among the leverage points.** Meadows ranks places to intervene in a system. Changing numbers is the weakest; changing structure, delays and loops is stronger. Number 6 is *information flows*: who gets to see what. That is what this whole tool is. It doesn't change the business; it changes who can see the business.

**System traps are diagnoses.** The archetypes Meadows describes (shifting the burden, drift to low performance, success to the successful, tragedy of the commons, policy resistance) are patterns the tool should recognise and name in a live system: deferring maintenance to hit tonnes *is* shifting the burden, and the loop that shows it can be drawn. Naming the trap someone is in, from their own data, is the strongest "oh, *that's* why" the tool can offer.

### Persistence

Because the tick is pure and deterministic, and inputs are the only way anything changes:

```
world now = last snapshot + replay of every input since
```

That's event sourcing, and the engine was built for it: offline progress already works this way. **The database never runs the simulation or queries the graph.** Traversal, forecast and zoom all happen in memory, which is fast at our sizes (a whole business is hundreds of nodes, not millions). The database stores documents and an append-only log.

| What | Shape |
| --- | --- |
| Skin definitions | Versioned documents: quantities, types, influences, groupings |
| World snapshots | One JSON document per world, saved now and then, stamped with engine and skin versions |
| Input log | Append-only, totally ordered: dispatches, feed data, structural edits |
| Users and organisations | Who can see and edit which worlds |

**Platform: Firebase**, which we already use.

- **Firestore** holds the documents and the log:

  ```
  skins/{skinId}/versions/{version}
  worlds/{worldId}                      metadata: skin version, latest snapshot, next input sequence
  worlds/{worldId}/snapshots/{seq}      the state after input `seq` (or a pointer to Storage)
  worlds/{worldId}/inputs/{seq}         { seq, at, input }
  orgs/{orgId}, members                 access, enforced by security rules
  ```

- **Firebase Auth** handles sign-in. Security rules scope worlds to an organisation, which matters for the staff-view rule in 3a.
- **Cloud Storage** holds any snapshot over Firestore's 1 MiB document limit (gzipped JSON). The Firestore snapshot document then points at it. A few hundred nodes fit comfortably in Firestore; a large business world may not.
- **Cloud Functions** run feeds on a schedule (Xero, quoting tools, telemetry), each appending inputs to the log.
- **Firestore's offline persistence** keeps the app usable without a connection and syncs when it's back.
- **Region:** `australia-southeast1` (Sydney), because the business data is Australian. A Firestore database's location can't be changed after creation, so choose it when the project or database is created.

**Rules that keep replay honest:**

1. **Inputs are totally ordered.** Each input takes the next `seq` from the world document in a transaction, so two writers can never interleave ambiguously. Replay applies inputs in `seq` order.
2. **Snapshots are stamped** with the engine and skin versions that produced them. Replay only works if the engine behaves exactly as it did when the inputs were recorded. When the engine changes, old snapshots are migrated, and only inputs after the latest snapshot are replayed.
3. **Snapshots are a cache, not the truth.** The input log is the truth. A snapshot can always be rebuilt from an older one by replaying.
4. **Snapshot often enough that replay is quick**: for example every N inputs or every hour of world time.

Nobody needs to run a server that ticks continuously. A world advances when it's opened, by replaying, exactly as offline progress does. Only feeds need scheduled server work.

For analysis across long histories, Firestore's BigQuery export can be added later without changing any of this.

## 3. Asking questions

The tool exists to answer a small set of questions quickly, in the words the business already uses. Every answer comes with its reasons, and every projection with its assumptions. These are the product; everything in the engine serves one of them.

| Question | Business term | Engine | Where it stands (1 Nov 2026) |
| --- | --- | --- | --- |
| Why is this stuck? | 5 Whys, root cause | `trace`, `toWhys` | Built. In the app for both systems |
| Why did it fail so soon? | Contributing cause, process issue | "Why so soon?" crumbs in `trace` | Built. Engine only; not yet in the app |
| What limits output? | Bottleneck, constraint (Theory of Constraints) | `bottleneck`, `lookahead` for flows; `timeInState` for jobs | Built. For job shops, in the app for any recipe: the biggest loss of machine time, and how busy each person is while there |
| What's hiding under a green number? | The watermelon, buried issues; exposure, cover | `summarise`, `reach`; exposure runs for jobs | Built. In the app: areas with what needs attention named, and "which supply is it most exposed to?" |
| When does this run out, or come due? | Cover, days of stock, time to failure, service due | `forecast`; `runs-out` question | Built. Rings in the app; "when does X run out?" for bought items, run on the real model |
| When will it be done? | Lead time, finish date | `until`, `finish` | Built. In the app for any recipe, dated, with whys if it stalls |
| What if we change X? | Scenario comparison, what-if | `compare`: two runs from the recipe's start, values set or deliveries scheduled; `sensitivity` for assumption ranges | Built. In the app for any recipe |
| How did we get here? | Incident register, failure history | Event log; incident register (later) | Not built |

### Diagnosis first

Diagnosis is tractable where prediction isn't, because the current state already holds the causal chain: every stock and its rate, every parameter at its rated value and at its effective value after influences, every job and what it's waiting for. `trace` walks that state, not a history. Three tools cover three kinds of trouble:

- **Something broke.** A trail from the symptom back to the origin, read out as 5 Whys, as deep as the system needs (see "Root cause analysis" in §2).
- **Something wore out too soon.** The trail continues past the level into the conditions that sped it up, and their drivers ("Why so soon?").
- **Nothing broke, but output fell short.** The constraint: what limits throughput right now, as a minimum cut.

### Foresight, kept honest

- A straight-line forecast is labelled as one, and is only offered over the horizon where straight lines hold: hours, not quarters.
- `until` runs the real model forward under its stated assumptions. Its answer always reads "if nothing changes and the assumptions hold".
- A what-if is a comparison of two runs, side by side. It never claims to know what will happen; it shows what the model does under each choice.
- **Assumptions are first-class.** A described system marks what was assumed and the range it might take. The tool shows the assumptions with every answer and can test how much the answer moves across the range. Which assumption matters is often the most useful thing it says, because that's what to go and find out.
- A drill ("what if the press brake goes down on Thursday?") is a what-if with a forced failure at a chosen time. The game's "fail agent" idea survives only in that form.

### How we got here

History is the diagnosis of the past, and the one place it earns its keep is in checking the model. Every failure is logged as an incident with the whys at the moment it happened; failure history is compared with what the model said; where they disagree, a correction is proposed as an ordinary input (see "Learning from history" in §2). This is not predictive analytics for its own sake. It is the loop that keeps the diagnoses honest.

### Questions as data

Each question type is a named thing with typed inputs and a plain-language answer, so the app can offer it as a control, a test can pose it, and a saved question can be re-asked tomorrow. Built for recipes (`authoring/questions.ts`): when will it be done, will it be ready by a date, when does a bought item run out, and what's holding it up now. A recipe keeps its questions in an `ask` list; every answer carries its reasons, its assumptions, when it was asked and how far it looked.

---

## 4. Describing a system

Two doors, both compiling to the same ordinary inputs (`define`, `addNode`, `addLink`, `setGrouping`, `dispatch`), so the engine never knows which was used:

1. **Guided (onboarding).** Starts from what a person already knows about their work, in their words:
   - What are you trying to get out? (The outcome: 100 enclosures by December, 10 kt a day to the port.)
   - What goes in? (Materials, people's time, machine time, money.)
   - What are the steps in between, and what does each one take and how long?
   - Who or what does each step, and when are they around?
   - What's on hand now, and what's already in progress?
   - What could stop or slow a step? (The first influences; optional on day one.)

   The inputs-and-outputs questions draw the boundary. The tool's job is then to pull the *middle* out of the person one step at a time, because that is where the engine's power is, and then to ask its own questions back: "I've assumed an hour a day at the other workshop. Is that right?" Every value it had to guess is marked as assumed (see "Foresight, kept honest" in §3).

2. **Manual (the manager hub).** Nodes and connectors for the expert, and for changing a live system: refine a node into components, add a stock, flow or influence, merge detail back when it stops earning its keep.

Each family of problem gets its own **vocabulary**: a plain-language description (`Recipe` today) that compiles to engine inputs. The first is the job shop's bill of materials plus routing. The second will be a haulage fleet (§5). When two unrelated vocabularies compile to the same engine and the same questions work on both, the "general" claim is earned rather than asserted.

### Start simple, refine forever

Nobody can model a system completely on day one, and nobody should try. A system starts as a handful of stocks and flows inside a boundary, and gets more detailed only where detail earns its place. The system must accept that detail at any time, wire it in, and keep running.

**The onion.** The crusher breaks down as a whole. Then we learn it was the liner: a component with its own wear, cost, service timer and reset point. We should be able to open the crusher and add the liner (and later the bearings, the motor) without rebuilding anything. The crusher still exists at the altitude where it always did; it just has an inside now.

**Refinement is zoom.** Opening up a node and opening up a group are the same thing. When the crusher is refined, it becomes a group whose members are its components, and its old links attach to the members that actually carry them. Viewed collapsed, that group summarises back to "the crusher": same boundary links, same outcome. Every view that knew the crusher still works, and every component problem is now a buried issue that foresight and reach can surface. Adding complexity never breaks the higher view; it just adds a deeper level.

**The plain vocabulary (built, `packages/authoring`).** Nobody should have to think in stocks, flows and influences to start. A system is first described the way a business already describes its work: the bill of materials plus the routing.

| You say | The engine gets |
| --- | --- |
| **Deliver:** 100 enclosures, 33 done | An order: a stock with a target |
| **Items:** what's counted, and what's on hand | A pile (stock) for each, with its starting level |
| **Steps:** what one takes, and how it's made: hands-on (a person's time) or a machine job (time, hold points, who tends it) | A bench process, or a job that consumes, pauses for its attendant, waits to be unloaded and repeats |
| **People:** when they're around | A node producing their time while present, by schedule |
| **Machines:** what each is running, and how long is left | Jobs started part-way through, as on the printer screen |

`compile(recipe)` turns that into ordinary inputs (`define`, `addNode`, `addLink`, `setGrouping`, `dispatch`), and `build` applies them to an empty world. So a recipe is a script for building from nothing, using exactly what the manager hub would send. The first real recipe is Essential Dynamics' Dust Ranger enclosure order (`examples/dust-ranger.ts`). Built from nothing with the state on Sunday 1 Nov 2026 (18 done, 13 half-built), it shows: the printers run out of filament around Sat 7 Nov if the 60 kg on order hasn't landed; a delivery a week out costs about a day and two weeks out about eight; the 60 kg only just covers the job (about 1.6 kg of margin); two printers on lids and three on lowers is the best split; with the 60 kg landing a week out, the 100th ships Wed 2 Dec, the day the real order finished (corrected 2 Dec 2026, see DECISIONS). Lower-housing printers spend only about half their time printing: the rest is paused at hold points or finished and waiting, so attendance, not printer capacity, is what paces them.

**Work orders (MRP).** `requirements(recipe)` does material requirements planning: from what's left to deliver, down the bill of materials, netting off what's on hand and what's already printing, giving how many of each part to make and what's short to buy. The compiler turns those into work orders that each step uses up, so nothing is made beyond what the order needs. Without them a simulated shop prints until the filament runs out.

**The two doors, in more detail:**

1. **Onboarding (initial definition).** A guided way to set a skin up from nothing:
   - **Boundary:** what's inside the system, and what's a source or sink outside it (Meadows' clouds).
   - **Stocks and flows:** the few quantities that matter, and where they move.
   - **First influences:** "what stops this?", "what makes this cost more?".
   - **First groupings:** who the stakeholders are and how each sees the system.

   The output is a skin definition, as data.
2. **The manager hub (ongoing).** A runtime tool, used in the app, to change the structure of a live system: refine a node into components, add or remove a stock, flow or influence, merge things back when the detail stops earning its keep. Changes take effect without a restart, are checked by `validate`, and keep their history.

**How a cause becomes known.** A cause can't appear in a 5 Whys if nobody was tracking it. So knowledge is layered in, in three stages, each an ordinary input made through the manager whenever it's learned:

1. **Measured.** Someone starts recording something, such as a blast's fragmentation (percent oversize), as a plain reading on a node. It means nothing to the model yet and changes no behaviour. But it's in the log, so every incident from then on carries it as a marker.
2. **Understood.** Once history shows a pattern ("liners fail early after poor blasts"), the link goes in: an influence from the reading to what it affects. From that moment the forecast uses it, and the 5 Whys reaches it: *Why so soon? Wearing 1.6x faster than rated. Why? 30% oversize rock.*
3. **Traced further back.** The reading itself has drivers: rock density, burden and spacing, the share of holes drilled properly, the powder factor. Each is layered in the same way, measured first and linked once understood, and the chain gets one "why" deeper each time.

Before stage 2, an unexplained early failure still shows up. History says the liner should last 72,000 t and this one went at 45,000 t (see "Learning from history"). That gap is the prompt to go and find out why. The engine doesn't need to know a cause in advance; it needs to make it cheap to add one the moment it's suspected.

**What this asks of the engine:**

- **Structural edits are inputs.** Adding a node, splitting a node into components, or rewiring a link goes through the same input interface as a dispatch or a feed. That makes edits deterministic, replayable and part of the history. Meadows ranks changing a system's stock-and-flow structure as a leverage point (number 10); here it's a first-class action.
- **Skins are data.** Quantities, node types, processes, influences, groupings and starter worlds are serialisable, so a skin can be authored, saved and edited by a tool rather than written as code. What's still code (task effects like survey and repair) moves to declarative effects over time.
- **Refinement preserves state.** Splitting a node hands its stocks to its components by a stated rule, so a live system doesn't lose what it was holding.
- **Groupings follow refinements.** A refined node becomes a group in every grouping that contained it.

---

## 5. Applications

A skin is the engine plus a domain: its node types, layers, feeds and look. A vocabulary is the plain-language way of describing a system in that domain. The business applications are where the tool earns its keep; the engine's own tests keep it honest.

### 5a. Essential Dynamics: the job shop (customer zero)

The pitch isn't "gamify your business." It's "see your business the way a game shows you a system."

- **Nodes:** machines (laser, press brake, printers), people, jobs in flight, customers, suppliers.
- **Edges:** job flow through the shop, cash in and out, hours, material.
- **Feeds:** Xero for the cash layer; the internal quoting and costing tools for jobs.
- **Layers:** production (where jobs are stuck), cost (what each job and customer really earns), capacity (who and what is overloaded).
- **Test:** does it show the bottleneck before the backlog does?
- **Staff view rule:** owner insight, yes. A live map of who's slacking, no.
- **First worked example:** the Dust Ranger enclosure order (`packages/authoring/src/examples/dust-ranger.ts`), built from nothing with the plain vocabulary. It already answers when the filament runs out, what a late delivery costs, how to split the printers, and when the 100th ships, and it found something a hand estimate wouldn't: the lower-housing printers print only about half the time, so attendance paces them, not printer capacity.

### 5b. Haulage fleet (second vocabulary)

Autonomous and conventional haulage is a system the author knows deeply, and it exercises almost everything the engine has: loaders and trucks as units with availability and service intervals, routes as flows with transit delay and capacity, queues at the loader and the crusher as stocks, shifts and crew as schedules, dispatch as inputs, fuel and tyres as stocks consumed per cycle, cost per tonne-kilometre as a flow cost.

- **Questions it must answer:** why is the crusher starved right now; where is the queue forming and what is it costing; what limits tonnes this shift; when does the fleet next lose a truck to service; what if one more truck is put on this circuit.
- **Why it's second:** it's unrelated to the job shop in domain but identical in engine terms, which is the test of generality. It also brings continuous flows and discrete units together, which the job shop didn't need.
- **Later:** a live telemetry feed (fleet management system events) writing inputs, which is where "how did we get here" gets real data.

### 5c. Overburden: where the engine came from

The engine was first built inside a mining game. On 4 Nov 2026 the game was split into its own repo (github.com/mspecdesign/Overburden) with its skin, starter mine and game design, and this repo kept the engine, the authoring vocabulary and the renderer. The engine's own tests cover everything the mine fixture exercised (cascades, trace, 5 Whys, "why so soon?", reach, groupings, bottleneck). The Dust Ranger order is now the worked example, and it grows with the problem layer. No game mechanic is added to the engine for the game's sake.

---

## 6. Risks across the concept

| Risk | Mitigation |
| --- | --- |
| Just another dashboard | Diagnosis first: every red thing explains itself. Game DNA: something you want to open |
| Prediction theatre | Short horizons, labelled straight lines, what-ifs as comparisons, assumptions shown with every answer |
| Screensaver map | Live state, cascades and layers that answer "why" |
| Blank canvas (the universal-tool trap) | One engine, several vocabularies; a guided door that asks questions; never an empty map |
| Data plumbing | Start with one business (ED) and its existing feeds |
| Mirror of one head | Design for the specialist, not the systems thinker |
| Gamification cringe | Game-legible, not gamified: interface yes, mechanics no |
| The engine is the product | It isn't. The questions are. Measure progress by what a non-programmer can ask and get answered |
| Hobby becomes work | ED is dogfood, not a startup. Decide only after two applications exist |

---

## 7. Build order

1. **Engine core:** state, pure tick, pluggable inputs, no domain baked in. *Done.*
   - 1b. **Stocks and flows:** named quantities, flow and influence links, processes, delays. *Done.*
   - 1c. **Zoom foundations:** forecast, groupings and summaries, trace, reach, bottleneck. *Done.*
   - 1d. **Authoring foundations:** structural edits as inputs, refinement that preserves state and groupings, skins as data. *Done.*
2. **First vocabulary:** the job shop (bill of materials plus routing), compiled to inputs; the Dust Ranger order built from nothing. *Done.*
3. **The problem layer.** *Done (2 Dec 2026).* Make the tool usable without code:
   - a recipe is a document (JSON), loaded and validated with plain-language errors; *done (2 Dec 2026)*
   - questions as data (§3), offered as controls in the app, with reasons; *done*
   - what-if as a side-by-side comparison of two runs; *done*
   - assumptions as first-class values, shown with answers, with sensitivity; *done*
   - surface what's built but unseen: bottleneck, reach, group summaries; *done, in job-shop form (time in state, exposure, areas)*
   - forward runs off the main thread, so answers feel instant. *done (a Web Worker)*
   - **Acceptance test:** describe a new order in a file, ask a question that has never been asked before, and get a dated answer with reasons, without opening the editor.
4. **Second vocabulary:** the haulage fleet (§5b). Same engine, same questions, unrelated domain.
5. **Semantic zoom in the renderer:** collapsed groups as nodes, foresight as a ring, strain on boundary lines, both stakeholder groupings switchable.
6. **Guided onboarding and the manager hub UI.**
7. **Feeds and persistence:** Xero, quoting tools, telemetry; the event-sourced store in §2.
8. **History:** the incident register, model-versus-history comparison, corrections as inputs.
9. **Decide:** internal tool or product. Only after two applications exist.
