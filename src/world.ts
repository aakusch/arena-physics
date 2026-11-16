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

/**
 * A solid circle: bodies bounce off it. Holes (e.g. craters blown into rock) are not solid: a solid does not
 * block a body whose centre is inside one of its holes, and a path passes through a hole.
 */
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
  /** how fast the two were closing along the normal before they bounced (0 if they were not closing) */
  speed: number;
  /** true when the two were not touching at the end of the previous step */
  fresh: boolean;
}

/** A body that bounced off a solid in the last step. */
export interface SolidHit {
  body: Body;
  solid: Solid;
  /** unit normal from the solid's centre to the body */
  nx: number;
  ny: number;
  /** how fast the body was moving into the solid before it bounced */
  speed: number;
}

/** Game hooks: change a body's mass or drag for this step (an ability, a zone). Return undefined to keep it. */
export interface Hooks {
  mass?: (b: Body) => number | undefined;
  drag?: (b: Body) => number | undefined;
}

const insideCircle = (p: Vec, c: Circle) => Math.hypot(p.x - c.x, p.y - c.y) < c.r;
/** The name of a pair of bodies in the set of touching pairs. JSON keeps any two pairs of ids apart. */
const pairKey = (a: Body, b: Body) => JSON.stringify([a.id, b.id]);

// ---------- checks: a bad number is an error that says what is wrong, not a NaN some steps later ----------

const show = (v: unknown) => (typeof v === "string" ? `"${v}"` : String(v));
function check(ok: boolean, what: string, rule: string, got: unknown): asserts ok {
  if (!ok) throw new Error(`${what} must be ${rule} (got ${show(got)})`);
}
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObject = (v: unknown): v is object => typeof v === "object" && v !== null;
const finite = (v: unknown, what: string) => check(isNumber(v), what, "a finite number", v);
const above0 = (v: unknown, what: string) => check(isNumber(v) && v > 0, what, "a finite number above 0", v);
const atLeast0 = (v: unknown, what: string) => check(isNumber(v) && v >= 0, what, "a finite number, 0 or more", v);
const list = (v: unknown, what: string) => check(Array.isArray(v), what, "a list", v);
function circle(c: Circle, what: string) {
  check(isObject(c), what, "an object", c);
  finite(c.x, `${what}: x`);
  finite(c.y, `${what}: y`);
  above0(c.r, `${what}: r`);
}

export class World {
  readonly dt: number;
  readonly drag: number;
  readonly restitution: number;
  /** In list order. The order matters: pairs of bodies are resolved in it. */
  readonly bodies: Body[] = [];
  readonly solids: Solid[];
  readonly zones: Zone[];
  hooks: Hooks = {};
  /** steps taken */
  tick = 0;
  /** the bodies that bounced off a solid in the last step */
  solidHits: SolidHit[] = [];
  private touching = new Set<string>();

  /** Build a world from its description. The world copies the description: changing one later does not change the other. */
  constructor(def: WorldDef) {
    check(isObject(def), "World: the world description", "an object", def);
    above0(def.dt, "World: dt");
    atLeast0(def.drag, "World: drag");
    atLeast0(def.restitution, "World: restitution");
    list(def.bodies, "World: bodies");
    if (def.solids !== undefined) list(def.solids, "World: solids");
    if (def.zones !== undefined) list(def.zones, "World: zones");
    this.dt = def.dt;
    this.drag = def.drag;
    this.restitution = def.restitution;
    for (const b of def.bodies) this.bodies.push(this.makeBody(b));
    this.solids = (def.solids ?? []).map((s, i) => {
      const what = `World: solid ${i}`;
      circle(s, what);
      atLeast0(s.bounce, `${what}: bounce`);
      if (s.holes === undefined) return { ...s };
      list(s.holes, `${what}: holes`);
      s.holes.forEach((h, k) => circle(h, `${what}, hole ${k}`));
      return { ...s, holes: s.holes.map((h) => ({ ...h })) };
    });
    this.zones = (def.zones ?? []).map((z, i) => {
      const what = `World: zone ${i}`;
      circle(z, what);
      check(typeof z.kind === "string", `${what}: kind`, "a string", z.kind);
      if (z.drag !== undefined) atLeast0(z.drag, `${what}: drag`);
      if (z.grip !== undefined) atLeast0(z.grip, `${what}: grip`);
      return { ...z };
    });
  }

  /** Check a body's description and fill in its defaults. */
  private makeBody(b: BodyDef): Body {
    const at = `World: body ${this.bodies.length}`;
    check(isObject(b), at, "an object", b);
    check(typeof b.id === "string" && b.id !== "", `${at}: id`, "a string that is not empty", b.id);
    if (this.bodies.some((x) => x.id === b.id)) throw new Error(`World: two bodies have the id "${b.id}"`);
    const what = `World: body "${b.id}"`;
    finite(b.x, `${what}: x`);
    finite(b.y, `${what}: y`);
    above0(b.r, `${what}: r`);
    if (b.vx !== undefined) finite(b.vx, `${what}: vx`);
    if (b.vy !== undefined) finite(b.vy, `${what}: vy`);
    if (b.mass !== undefined) above0(b.mass, `${what}: mass`);
    if (b.drag !== undefined) atLeast0(b.drag, `${what}: drag`);
    if (b.tags !== undefined) check(Array.isArray(b.tags) && b.tags.every((t) => typeof t === "string"), `${what}: tags`, "a list of strings", b.tags);
    return { id: b.id, x: b.x, y: b.y, r: b.r, vx: b.vx ?? 0, vy: b.vy ?? 0, mass: b.mass ?? 1, drag: b.drag ?? this.drag, tags: [...(b.tags ?? [])] };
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

  /** A body's mass this step: what the mass hook returns, else its own. */
  massOf(b: Body): number {
    const mass = this.hooks.mass?.(b) ?? b.mass;
    check(isNumber(mass) && mass > 0, `Mass of body "${b.id}"`, "a finite number above 0", mass);
    return mass;
  }

  /** A body's drag this step: what the drag hook returns, else its zone's drag, else its own. */
  dragOf(b: Body): number {
    const drag = this.hooks.drag?.(b) ?? this.zoneAt(b)?.drag ?? b.drag;
    check(isNumber(drag) && drag >= 0, `Drag of body "${b.id}"`, "a finite number, 0 or more", drag);
    return drag;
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

  /**
   * Advance one step. Returns the contacts between bodies after this step's collisions.
   * Two centres on exactly the same point have no direction between them: the engine then uses +x.
   */
  step(): Contact[] {
    const dt = this.dt;
    this.solidHits = [];
    for (const b of this.bodies) {
      const keep = Math.max(0, 1 - this.dragOf(b) * dt);
      b.vx *= keep;
      b.vy *= keep;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      for (const s of this.solids) {
        const dx = b.x - s.x, dy = b.y - s.y, d = Math.hypot(dx, dy), min = s.r + b.r;
        if (!(d < min) || s.holes?.some((h) => insideCircle(b, h))) continue;
        const nx = d > 0 ? dx / d : 1, ny = d > 0 ? dy / d : 0, vn = b.vx * nx + b.vy * ny;
        if (vn < 0) {
          b.vx -= (1 + s.bounce) * vn * nx; b.vy -= (1 + s.bounce) * vn * ny;
          this.solidHits.push({ body: b, solid: s, nx, ny, speed: -vn });
        }
        b.x = s.x + nx * min; b.y = s.y + ny * min;
      }
    }
    const contacts: Contact[] = [];
    const now = new Set<string>();
    for (let i = 0; i < this.bodies.length; i++) {
      for (let j = i + 1; j < this.bodies.length; j++) {
        const a = this.bodies[i]!, b = this.bodies[j]!;
        const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
        if (!(dist < a.r + b.r)) continue;
        const nx = dist > 0 ? dx / dist : 1, ny = dist > 0 ? dy / dist : 0;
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
        const k = pairKey(a, b);
        now.add(k);
        contacts.push({ a, b, nx, ny, speed: Math.max(0, rel), fresh: !this.touching.has(k) });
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
