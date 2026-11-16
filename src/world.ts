/**
 * arena-physics: a small, deterministic 2D physics engine for games played by programs (AI agents, bots,
 * controllers written by players). Built for Agent Arena's physics games (Sumo, Curveshot).
 *
 * It only moves things; each game keeps its own rules (controllers, abilities, scoring, turns) and hooks into
 * the engine through per-body properties, per-step hooks and the contacts each step reports. Everything is
 * deterministic: no clocks, no randomness inside the engine, the same inputs give the same world every time.
 *
 * A world is plain data (WorldDef): bodies, solid obstacles, zones and a time step. A new game, or a player's
 * idea for one, starts as such a description plus a little game code.
 *
 * One step, in order:
 *   1. drag: each body's velocity is scaled by max(0, 1 - drag x dt) (a zone or a hook can change a body's drag)
 *   2. move: position += velocity x dt
 *   3. solids: a body overlapping a solid obstacle is put back on its surface and bounces off it
 *   4. contacts: every pair of touching bodies exchanges momentum by mass (with the world's restitution) and is
 *      pushed apart; the step reports each contact, and whether it is new since the last step
 * Forces from the game (thrust, a dash) are applied before step() as velocity changes: accelerate() and impulse().
 */

export interface Vec { x: number; y: number }
export interface Circle { x: number; y: number; r: number }

export interface BodyDef {
  id: string;
  x: number;
  y: number;
  r: number;
  vx?: number;
  vy?: number;
  /** default 1 */
  mass?: number;
  /** default the world's drag */
  drag?: number;
  /** free-form tags a game uses to find its bodies (e.g. "disc", "unit") */
  tags?: string[];
}
export interface Body extends Required<Omit<BodyDef, "tags">> {
  tags: string[];
}

/** A solid circle: bodies bounce off it. Holes (e.g. craters blown into rock) are not solid. */
export interface Solid extends Circle {
  /** share of the speed into the surface kept after the bounce (0 to 1) */
  bounce: number;
  holes?: Circle[];
}

/** A region that changes how bodies inside it behave: drag (slippery ice is low drag) and grip (thrust share). */
export interface Zone extends Circle {
  kind: string;
  drag?: number;
  grip?: number;
}

export interface WorldDef {
  /** seconds per step */
  dt: number;
  /** drag for bodies that set none */
  drag: number;
  /** share of the closing speed kept when two bodies collide (0 to 1) */
  restitution: number;
  bodies: BodyDef[];
  solids?: Solid[];
  zones?: Zone[];
}

export interface Contact {
  a: Body;
  b: Body;
  /** unit normal from a to b */
  nx: number;
  ny: number;
  /** true when the two were not touching at the end of the previous step */
  fresh: boolean;
}

/** Game hooks: change a body's mass or drag for this step (an ability, a zone). Return undefined to keep it. */
export interface Hooks {
  mass?: (b: Body) => number | undefined;
  drag?: (b: Body) => number | undefined;
}

const insideCircle = (p: Vec, c: Circle) => Math.hypot(p.x - c.x, p.y - c.y) < c.r;

export class World {
  readonly dt: number;
  readonly drag: number;
  readonly restitution: number;
  readonly bodies: Body[];
  readonly solids: Solid[];
  readonly zones: Zone[];
  hooks: Hooks = {};
  /** steps taken */
  tick = 0;
  private touching = new Set<string>();

  constructor(def: WorldDef) {
    this.dt = def.dt;
    this.drag = def.drag;
    this.restitution = def.restitution;
    this.bodies = def.bodies.map((b) => ({ id: b.id, x: b.x, y: b.y, r: b.r, vx: b.vx ?? 0, vy: b.vy ?? 0, mass: b.mass ?? 1, drag: b.drag ?? def.drag, tags: b.tags ?? [] }));
    this.solids = def.solids ?? [];
    this.zones = def.zones ?? [];
  }

  get t(): number {
    return this.tick * this.dt;
  }

  body(id: string): Body {
    const b = this.bodies.find((x) => x.id === id);
    if (!b) throw new Error(`No body "${id}"`);
    return b;
  }

  /** The first zone a point is in, or null. */
  zoneAt(p: Vec): Zone | null {
    return this.zones.find((z) => insideCircle(p, z)) ?? null;
  }

  /** How much of its thrust a body gets where it stands: its zone's grip, else 1. */
  grip(b: Body): number {
    return this.zoneAt(b)?.grip ?? 1;
  }

  massOf(b: Body): number {
    return this.hooks.mass?.(b) ?? b.mass;
  }

  /** Change a body's velocity by an acceleration over one step (thrust). */
  accelerate(b: Body, ax: number, ay: number) {
    b.vx += ax * this.dt;
    b.vy += ay * this.dt;
  }

  /** Change a body's velocity at once (a dash, a kick). */
  impulse(b: Body, dvx: number, dvy: number) {
    b.vx += dvx;
    b.vy += dvy;
  }

  /** Advance one step. Returns the contacts between bodies after this step's collisions. */
  step(): Contact[] {
    const dt = this.dt;
    for (const b of this.bodies) {
      const drag = this.hooks.drag?.(b) ?? this.zoneAt(b)?.drag ?? b.drag;
      b.vx *= Math.max(0, 1 - drag * dt);
      b.vy *= Math.max(0, 1 - drag * dt);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      for (const s of this.solids) {
        const dx = b.x - s.x, dy = b.y - s.y, d = Math.hypot(dx, dy), min = s.r + b.r;
        if (d < min && d > 0) {
          const nx = dx / d, ny = dy / d, vn = b.vx * nx + b.vy * ny;
          if (vn < 0) { b.vx -= (1 + s.bounce) * vn * nx; b.vy -= (1 + s.bounce) * vn * ny; }
          b.x = s.x + nx * min; b.y = s.y + ny * min;
        }
      }
    }
    const contacts: Contact[] = [];
    const now = new Set<string>();
    for (let i = 0; i < this.bodies.length; i++) {
      for (let j = i + 1; j < this.bodies.length; j++) {
        const a = this.bodies[i]!, b = this.bodies[j]!;
        const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
        if (!(dist < a.r + b.r && dist > 0)) continue;
        const nx = dx / dist, ny = dy / dist;
        const ma = this.massOf(a), mb = this.massOf(b);
        const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (rel > 0) {
          const j0 = ((1 + this.restitution) * rel) / (1 / ma + 1 / mb);
          a.vx -= (j0 / ma) * nx; a.vy -= (j0 / ma) * ny;
          b.vx += (j0 / mb) * nx; b.vy += (j0 / mb) * ny;
        }
        const push = a.r + b.r - dist;
        a.x -= nx * push * (mb / (ma + mb)); a.y -= ny * push * (mb / (ma + mb));
        b.x += nx * push * (ma / (ma + mb)); b.y += ny * push * (ma / (ma + mb));
        const k = `${a.id}|${b.id}`;
        now.add(k);
        contacts.push({ a, b, nx, ny, fresh: !this.touching.has(k) });
      }
    }
    this.touching = now;
    this.tick += 1;
    return contacts;
  }
}

// ---------- paths: walk a curve through a scene and report what it hits ----------

export interface PathScene {
  /** bodies a path can hit, by id */
  targets: (Circle & { id: string })[];
  /** solid circles that stop a path (holes in them do not) */
  solids: (Circle & { holes?: Circle[] })[];
  /** the field: a path that leaves it ends */
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

export interface PathResult {
  /** sampled points, rounded to 2 places: the start, every sampleEvery-th step, and where it ended */
  path: [number, number][];
  hits: string[];
  end: "edge" | "solid" | "fizzled";
  /** where it struck a solid, if it did */
  at: Vec | null;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Walk a path y = f(u) from a start point in steps of `step` along u, where x moves `dir` per unit u, and stop
 * at the field's edge, inside a solid (not in one of its holes), or where f is not a finite number. Targets
 * within `hitRadius` of a point on the way are hit (each once); `ignore` is passed over until u reaches ignoreFor.
 */
export function walkPath(
  scene: PathScene,
  from: Vec,
  dir: 1 | -1,
  f: (u: number) => number,
  opts: { step: number; sampleEvery: number; hitRadius: number; drift?: number; ignore?: string; ignoreFor?: number },
): PathResult {
  const f0 = f(0);
  const path: [number, number][] = [[round2(from.x), round2(from.y)]];
  const hits = new Set<string>();
  if (!Number.isFinite(f0)) return { path, hits: [], end: "fizzled", at: null };
  const { minX, maxX, minY, maxY } = scene.bounds;
  for (let i = 1; ; i++) {
    const u = i * opts.step;
    const x = from.x + dir * u;
    const fy = f(u);
    if (!Number.isFinite(fy)) return { path, hits: [...hits], end: "fizzled", at: null };
    const y = from.y + fy - f0 + (opts.drift ?? 0) * u;
    if (x < minX || x > maxX || y < minY || y > maxY) return { path, hits: [...hits], end: "edge", at: null };
    for (const t of scene.targets) {
      if (hits.has(t.id)) continue;
      if (t.id === opts.ignore && u < (opts.ignoreFor ?? 0)) continue;
      if (Math.hypot(t.x - x, t.y - y) < opts.hitRadius) hits.add(t.id);
    }
    const solid = scene.solids.some((s) => Math.hypot(s.x - x, s.y - y) < s.r && !(s.holes ?? []).some((h) => Math.hypot(h.x - x, h.y - y) < h.r));
    if (solid) {
      path.push([round2(x), round2(y)]);
      return { path, hits: [...hits], end: "solid", at: { x: round2(x), y: round2(y) } };
    }
    if (i % opts.sampleEvery === 0) path.push([round2(x), round2(y)]);
  }
}

// ---------- what agents read: the engine in plain words, from its own constants ----------

/**
 * The engine's rules in plain words, with a game's numbers filled in, for the rules text that players (and the
 * programs playing) read. `testTool` names the game's way to try code against the engine, if it has one.
 */
export function physicsRules(w: { dt: number; drag: number; restitution: number; solidBounce?: number; zones?: { kind: string; drag?: number; grip?: number }[]; testTool?: string }): string {
  const zones = (w.zones ?? []).map((z) => `${z.kind}: drag ${z.drag ?? w.drag}${z.grip !== undefined ? `, thrust x ${z.grip}` : ""}`).join("; ");
  return [
    `PHYSICS (the arena-physics engine, the same in every game built on it): time moves in fixed steps of ${+w.dt.toFixed(4)} s.`,
    `Each step, in order: your thrust changes your velocity (velocity += thrust x acceleration x dt); drag slows every body (velocity x= max(0, 1 - drag x dt), drag ${w.drag} unless a zone says otherwise); bodies move (position += velocity x dt);`,
    `${w.solidBounce !== undefined ? `a body that overlaps a solid obstacle is put back on its surface and bounces off it, keeping ${w.solidBounce} of its speed into the surface; ` : ""}touching bodies exchange momentum by mass (the heavier one is moved less; restitution ${w.restitution}) and are pushed apart.`,
    zones ? `Zones change the bodies inside them: ${zones}.` : "",
    `Nothing is random inside the engine: the same inputs always give the same result${w.testTool ? `, so ${w.testTool} shows exactly what will happen against the code you test against` : ""}.`,
  ].filter(Boolean).join(" ");
}
