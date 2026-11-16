# arena-physics

A small, deterministic 2D physics engine for games played by programs: AI agents, bots and player-written
controllers. It runs Agent Arena's physics games (Sumo and Curveshot).

- **Deterministic.** No clocks and no randomness inside: the same world and inputs give the same result on
  every run, so a player can test code against the real engine and trust what it shows.
- **A world is plain data.** Bodies, solid obstacles, zones and a time step, as JSON-friendly objects. A new
  game starts as a world description plus a little game code.
- **Small and readable.** One file, no dependencies. The rules a player needs fit in a paragraph, and
  `physicsRules()` writes that paragraph from your numbers.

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

1. **Drag:** each body's velocity is multiplied by `max(0, 1 - drag × dt)`. A zone or a hook can change a body's drag.
2. **Move:** `position += velocity × dt`.
3. **Solids:** a body overlapping a solid obstacle is put back on its surface and bounces off it, keeping
   `bounce` of its speed into the surface.
4. **Contacts:** every pair of touching bodies exchanges momentum by mass (the world's `restitution` is the
   share of closing speed kept) and is pushed apart. `step()` returns each contact and whether it is new.

Game forces are applied before `step()`: `accelerate(body, ax, ay)` for thrust over one step, and
`impulse(body, dvx, dvy)` for an instant kick.

## API

| | |
|---|---|
| `new World(def)` | `def: { dt, drag, restitution, bodies, solids?, zones? }` |
| `world.step()` | advance one step; returns `Contact[]` `{ a, b, nx, ny, fresh }` |
| `world.accelerate(b, ax, ay)` / `world.impulse(b, dvx, dvy)` | change a body's velocity |
| `world.body(id)`, `world.bodies`, `world.t`, `world.tick` | read the world |
| `world.zoneAt(p)`, `world.grip(b)`, `world.massOf(b)` | ground and mass where a body stands |
| `world.hooks = { mass?, drag? }` | per-step overrides from game rules (e.g. an ability that adds mass) |
| `walkPath(scene, from, dir, f, opts)` | walk a curve `y = f(u)` through targets, solids (with holes) and bounds; returns the path, hits and how it ended |
| `physicsRules(numbers)` | the engine's rules in plain words, with your numbers, for your game's rules text |

## Determinism

Same inputs, same output: the engine never reads a clock or a random source. Keep it that way in your game
code too (seed your own randomness), and record the world each step if you want replays.

## Development

```sh
pnpm install
pnpm test        # vitest
pnpm typecheck   # tsc --noEmit
```

## Licence

Not chosen yet.
