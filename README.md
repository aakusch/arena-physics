# arena-physics

A small, deterministic 2D physics engine for games played by programs: AI agents, bots and player-written
controllers. It runs Agent Arena's physics games (Sumo and Curveshot).

- **Deterministic.** No clocks and no randomness inside: the same world and inputs give the same result on
  every run, so a player can test code against the real engine and trust what it shows.
- **A world is plain data.** Bodies, solid obstacles, zones and a time step, as JSON-friendly objects. A new
  game starts as a world description plus a little game code.
- **Small and readable.** One file, no dependencies. The rules a player needs fit in a paragraph, and
  `physicsRules()` writes that paragraph from your numbers.
- **Testable from any state.** `world.snapshot()` is the whole state as data, and `new World(snapshot)`
  continues from it, so a player can try code from the exact position a game is in.

## Example

```ts
import { World } from "arena-physics";

const world = new World({
  dt: 1 / 30,
  drag: 0.8,
  restitution: 0.9,
  bodies: [
    { id: "red", x: -4, y: 0, r: 1 },
    { id: "blue", x: 4, y: 0, r: 1, mass: 1.3 },
  ],
  solids: [{ x: 0, y: 3, r: 1, bounce: 0.6 }],
  zones: [{ kind: "ice", x: 0, y: -3, r: 2, drag: 0.15, grip: 0.4 }],
});

for (let i = 0; i < 300; i++) {
  const red = world.body("red");
  world.accelerate(red, 8 * world.grip(red), 0); // thrust, scaled by the ground's grip
  for (const c of world.step()) if (c.fresh) console.log(`${c.a.id} hit ${c.b.id}`);
}
```

## One step, in order

1. **Drag:** each body's velocity is multiplied by `max(0, 1 - drag × dt)`. The drag is what the drag hook
   returns, else the drag of the zone the body is in, else the body's own.
2. **Move:** `position += velocity × dt`.
3. **Solids:** a body overlapping a solid obstacle is put back on its surface and bounces off it, keeping
   `bounce` of its speed into the surface. A solid does not block a body whose centre is in one of its `holes`.
4. **Contacts:** every pair of overlapping bodies exchanges momentum by mass (the world's `restitution` is the
   share of closing speed kept) and is pushed apart. `step()` returns each contact and whether it is new.

Game forces are applied before `step()`: `accelerate(body, ax, ay)` for thrust over one step, and
`impulse(body, dvx, dvy)` for an instant kick.

Things worth knowing:

- **List order is part of the result.** Each body is checked against each solid, then each pair of bodies
  (0-1, 0-2, 1-2 ...), once, in list order. A crowd of overlapping bodies takes a few steps to settle.
- **A body is in a zone when its centre is.** Where zones overlap, the first in the list counts. A zone's drag
  replaces the body's own drag. `grip` is not applied for you: scale your thrust by `world.grip(body)`.
- **One pass.** Solids are handled before contacts, so a body pushed by another body can end a step a little
  inside a solid. The next step puts it back on the surface.
- **Same point.** Two centres on exactly the same point have no direction between them, so the engine pushes
  along +x. A body that starts inside a solid or another body is pushed out in one step.
- **Bad numbers are errors.** `new World()` checks every number in the description and says which one is wrong
  (`World: body "red": r must be a finite number above 0 (got -1)`). A hook that returns a bad mass or drag
  stops the step with an error.

## Options

All are off by default, so a world that sets none behaves as it always has.

| Option | What it does |
|---|---|
| `maxSpeed` | The fastest a body may move. A faster one is slowed to this speed just before it moves. |
| `substeps` | Make each step's move in this many equal parts, with solids and contacts after each part. |
| `portable` | Measure distance as `sqrt(dx*dx + dy*dy)` instead of `Math.hypot`. See Determinism. |
| `strict` | `accelerate()`, `impulse()` and `step()` throw on NaN or infinite numbers instead of passing them on. |

**Fast bodies.** A body moves its whole step at once, so a fast one can jump over a body or a solid without
touching it. A move cannot jump over a body or a solid when no body moves further than the smallest body radius
in one part of a step: `maxSpeed × dt / substeps <= smallest radius`. (It can still miss a graze shallower than
14% of the two radii added together.)

## Snapshots

`world.snapshot()` returns the whole state as plain data. It survives `JSON.stringify`, and it is itself a world
description, so `new World(snapshot)` continues exactly as the first world would.

```ts
const saved = world.snapshot();          // record it for a replay, or send it to a player

const trial = new World(saved);          // try a plan without touching the real world
trial.hooks = myHooks(trial);            // hooks are code, not data: set them again
for (let i = 0; i < 30; i++) { trial.accelerate(trial.body("red"), 8, 0); trial.step(); }
```

## API

| | |
|---|---|
| `new World(def)` | `def: { dt, drag, restitution, bodies, solids?, zones?, maxSpeed?, substeps?, portable?, strict? }`. The world copies `def`. |
| `world.step()` | advance one step; returns `Contact[]` `{ a, b, nx, ny, speed, fresh }` |
| `world.accelerate(b, ax, ay)` / `world.impulse(b, dvx, dvy)` | change a body's velocity |
| `world.body(id)`, `world.bodies`, `world.solids`, `world.zones`, `world.t`, `world.tick` | read the world |
| `world.addBody(def)` / `world.removeBody(id)` | change the list of bodies |
| `world.zoneAt(p)`, `world.grip(b)`, `world.massOf(b)`, `world.dragOf(b)` | ground, mass and drag where a body stands |
| `world.solidHits` | bodies that bounced off a solid in the last step: `{ body, solid, nx, ny, speed }` |
| `world.hooks = { mass?, drag? }` | per-step overrides from game rules (e.g. an ability that adds mass) |
| `world.snapshot()` | the whole state as plain data; `new World(snapshot)` continues from it |
| `walkPath(scene, from, dir, f, opts)` | walk a curve `y = f(u)` through targets, solids (with holes) and bounds; returns the path, hits and how it ended |
| `physicsRules(numbers)` | the engine's rules in plain words, with your numbers, for your game's rules text |

`walkPath` options: `step`, `sampleEvery`, `hitRadius?` (default: each target's own `r`), `drift?`, `ignore?`,
`ignoreFor?`, `maxGap?`, `portable?`. By default only the points of the path are checked, `step` apart along x.
A curve that climbs steeply between two points jumps over what lies between them. Set `maxGap` (about `step`) to
check the straight line between neighbouring points too.

## Determinism

Same inputs, same output: the engine never reads a clock or a random source. Keep it that way in your game
code too (seed your own randomness), and record `world.snapshot()` each step if you want replays.

One caveat: **the same JavaScript engine**. By default distances use `Math.hypot`, and its last digit differs
between engines (Node and Chrome against Safari and Bun). In a long run that small difference grows. If a game
must give the same result on every engine, set `portable: true`: then the engine uses only `+ - × ÷` and
`Math.sqrt`, which every engine rounds the same way. The same goes for your own code: `Math.sin`, `Math.pow`
and friends are not exact across engines.

## What it does not do

Rotation, friction between bodies, joints, shapes other than circles, walls (a ring or a box is game code),
gravity (use `accelerate`), and exact swept collision. It is meant to stay small enough to read in one sitting.

## Development

```sh
pnpm install
pnpm test        # vitest
pnpm typecheck   # tsc --noEmit
```

## Licence

Not chosen yet.
