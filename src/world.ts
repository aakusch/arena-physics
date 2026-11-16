/**
 * arena-physics: a small, deterministic 2D physics engine for games played by programs (AI agents, bots,
 * controllers written by players). Built for Agent Arena's physics games (Sumo, Curveshot).
 *
 * It only moves things; each game keeps its own rules (controllers, abilities, scoring, turns) and hooks into
 * the engine through per-body properties, per-step hooks and the contacts each step reports. Everything is
 * deterministic: no clocks, no randomness inside the engine, the same inputs give the same world every time.
 *
 * A world is plain data (WorldDef): bodies, solid obstacles, zones and a time step. A new game, or a player's
 * idea for one, starts as such a description plus a little game code. snapshot() gives the state back as data.
 *
 * One step, in order:
 *   1. drag: each body's velocity is scaled by max(0, 1 - drag x dt). The drag is what the drag hook returns,
 *      else the drag of the first zone the body's centre is in, else the body's own.
 *   2. move: position += velocity x dt
 *   3. solids: a body overlapping a solid obstacle is put back on its surface and bounces off it
 *   4. contacts: every pair of overlapping bodies exchanges momentum by mass (with the world's restitution) and
 *      is pushed apart; the step reports each contact, and whether it is new since the last step
 * Forces from the game (thrust, a dash) are applied before step() as velocity changes: accelerate() and impulse().
 *
 * Everything runs in list order, once: a body against each solid, then each pair of bodies (0-1, 0-2, 1-2 ...).
 * So the order of the lists is part of the result, and a crowd of overlapping bodies takes a few steps to settle.
 *
 * Defaults are kept as they are so that recorded games replay the same. Four options change that on request:
 * maxSpeed and substeps (fast bodies), portable (same bits on every JavaScript engine), strict (NaN is an error).
 */

export interface Vec { x: number; y: number }
export interface Circle { x: number; y: number; r: number }

/** A body as you describe it. Numbers must be finite; a bad one is an error when the world is built. */
export interface BodyDef {
  /** unique in the world, not empty */
  id: string;
  x: number;
  y: number;
  /** radius, above 0 */
  r: number;
  /** velocity, default 0 */
  vx?: number;
  vy?: number;
  /** above 0, default 1 */
  mass?: number;
  /** 0 or more, default the world's drag. A zone's drag replaces it while the body is in the zone. */
  drag?: number;
  /** free-form tags a game uses to find its bodies (e.g. "disc", "unit") */
  tags?: string[];
}
/** A body in a world: live state. Game code may read and write it between steps. */
export interface Body extends Required<Omit<BodyDef, "tags">> {
  tags: string[];
}

/**
 * A solid circle: bodies bounce off it. Holes (e.g. craters blown into rock) are not solid: a solid does not
 * block a body whose centre is inside one of its holes, and a path passes through a hole.
 */
export interface Solid extends Circle {
  /** share of the speed into the surface kept after the bounce (0 to 1; above 1 adds speed) */
  bounce: number;
  holes?: Circle[];
}

/**
 * A region that changes how bodies inside it behave: drag (slippery ice is low drag) and grip (thrust share).
 * A body is in a zone when its centre is. Where zones overlap, the first in the list counts, for both values.
 */
export interface Zone extends Circle {
  /** a name for game code and the rules text, e.g. "ice" */
  kind: string;
  /** replaces the drag of bodies in the zone (0 or more) */
  drag?: number;
  /** what world.grip() returns for bodies in the zone (0 or more, default 1). The game scales its thrust by it. */
  grip?: number;
}

export interface WorldDef {
  /** seconds per step, above 0 */
  dt: number;
  /** drag for bodies that set none, 0 or more */
  drag: number;
  /** share of the closing speed kept when two bodies collide (0 to 1; above 1 adds speed) */
  restitution: number;
  bodies: BodyDef[];
  solids?: Solid[];
  zones?: Zone[];
  /**
   * The fastest a body may move. A faster body is slowed to this speed just before it moves. Default: no limit.
   * Without a limit a fast body can jump over things: see `substeps`.
   */
  maxSpeed?: number;
  /**
   * Make each step's move in this many equal parts, with solids and contacts handled after each part. Default 1.
   * A body moves its whole part at once, so it can jump over a thing smaller than the jump. A move cannot jump
   * over a body or a solid when maxSpeed x dt / substeps is no more than the smallest body radius.
   */
  substeps?: number;
  /**
   * Measure distances as sqrt(dx*dx + dy*dy), which every JavaScript engine rounds the same way. Default false:
   * Math.hypot, whose last digit differs between engines (Node and Chrome against Safari and Bun), so a long
   * run can end differently on another engine. Turn it on for results that are the same everywhere.
   */
  portable?: boolean;
  /**
   * Treat numbers that are not finite as errors: accelerate() and impulse() reject them, and step() stops if a
   * body's position or velocity is NaN or infinite. Default false: they are taken as they are.
   */
  strict?: boolean;
  /** Steps already taken. Default 0. snapshot() sets it. */
  tick?: number;
  /** The pairs of body ids that touched in the last step, so `fresh` stays right. Default none. snapshot() sets it. */
  touching?: [string, string][];
}

/**
 * A world's whole state as plain data: it survives JSON. It is also a world description, so
 * new World(snapshot) gives a world that continues exactly as the first one would. Hooks are code, not data:
 * set them again on the new world.
 */
export interface WorldSnapshot extends WorldDef {
  bodies: Body[];
  solids: Solid[];
  zones: Zone[];
  tick: number;
  touching: [string, string][];
}

/** Two bodies that overlapped in a step. `a` comes before `b` in world.bodies. */
export interface Contact {
  a: Body;
  b: Body;
  /** unit normal from a to b */
  nx: number;
  ny: number;
  /** how fast the two were closing along the normal before they bounced (0 if they were not closing) */
  speed: number;
  /** true when the two did not touch in the previous step */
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

/**
 * Game hooks: change a body's mass or drag for this step (an ability, a zone). Return undefined to keep it.
 * Any other return must be a finite number (mass above 0, drag 0 or more), or the step throws.
 */
export interface Hooks {
  mass?: (b: Body) => number | undefined;
  drag?: (b: Body) => number | undefined;
}

/** Length of (x, y). Math.hypot is the default; exactLength is the same on every JavaScript engine. */
type Length = (x: number, y: number) => number;
const exactLength: Length = (x, y) => Math.sqrt(x * x + y * y);
const insideCircle = (p: Vec, c: Circle, length: Length) => length(p.x - c.x, p.y - c.y) < c.r;
/** The name of a pair of body ids in the set of touching pairs. JSON keeps any two pairs of ids apart. */
const pairKey = (a: string, b: string) => JSON.stringify([a, b]);
const copySolid = (s: Solid): Solid => (s.holes ? { ...s, holes: s.holes.map((h) => ({ ...h })) } : { ...s });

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
const whole = (v: unknown, min: number, what: string) => check(Number.isInteger(v) && (v as number) >= min, what, `a whole number, ${min} or more`, v);
const flag = (v: unknown, what: string) => check(v === undefined || typeof v === "boolean", what, "true or false", v);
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
  readonly maxSpeed: number | undefined;
  readonly substeps: number;
  readonly portable: boolean;
  readonly strict: boolean;
  /** The order matters: pairs of bodies are resolved in it. Change the list with addBody() and removeBody(). */
  readonly bodies: Body[] = [];
  readonly solids: Solid[];
  readonly zones: Zone[];
  hooks: Hooks = {};
  /** steps taken */
  tick = 0;
  /** the bodies that bounced off a solid in the last step */
  solidHits: SolidHit[] = [];
  private touching = new Set<string>();
  private readonly length: Length;

  /** Build a world from its description. The world copies the description: changing one later does not change the other. */
  constructor(def: WorldDef) {
    check(isObject(def), "World: the world description", "an object", def);
    above0(def.dt, "World: dt");
    atLeast0(def.drag, "World: drag");
    atLeast0(def.restitution, "World: restitution");
    list(def.bodies, "World: bodies");
    if (def.solids !== undefined) list(def.solids, "World: solids");
    if (def.zones !== undefined) list(def.zones, "World: zones");
    if (def.maxSpeed !== undefined) above0(def.maxSpeed, "World: maxSpeed");
    if (def.substeps !== undefined) whole(def.substeps, 1, "World: substeps");
    flag(def.portable, "World: portable");
    flag(def.strict, "World: strict");
    this.dt = def.dt;
    this.drag = def.drag;
    this.restitution = def.restitution;
    this.maxSpeed = def.maxSpeed;
    this.substeps = def.substeps ?? 1;
    this.portable = def.portable ?? false;
    this.strict = def.strict ?? false;
    this.length = this.portable ? exactLength : Math.hypot;
    for (const b of def.bodies) this.addBody(b);
    this.solids = (def.solids ?? []).map((s, i) => {
      const what = `World: solid ${i}`;
      circle(s, what);
      atLeast0(s.bounce, `${what}: bounce`);
      if (s.holes !== undefined) {
        list(s.holes, `${what}: holes`);
        s.holes.forEach((h, k) => circle(h, `${what}, hole ${k}`));
      }
      return copySolid(s);
    });
    this.zones = (def.zones ?? []).map((z, i) => {
      const what = `World: zone ${i}`;
      circle(z, what);
      check(typeof z.kind === "string", `${what}: kind`, "a string", z.kind);
      if (z.drag !== undefined) atLeast0(z.drag, `${what}: drag`);
      if (z.grip !== undefined) atLeast0(z.grip, `${what}: grip`);
      return { ...z };
    });
    if (def.tick !== undefined) whole(def.tick, 0, "World: tick");
    this.tick = def.tick ?? 0;
    for (const pair of def.touching ?? []) {
      check(Array.isArray(pair) && pair.length === 2 && pair.every((id) => typeof id === "string"), "World: touching", "a list of [id, id] pairs", JSON.stringify(def.touching));
      for (const id of pair) if (!this.bodies.some((b) => b.id === id)) throw new Error(`World: touching: there is no body "${id}"`);
      this.touching.add(pairKey(pair[0], pair[1]));
    }
  }

  /**
   * The world's whole state as plain data. new World(snapshot) continues exactly as this world would
   * (set the hooks again: they are code, not data). Use it to record a replay, or to try a plan from a
   * saved state without changing the real world.
   */
  snapshot(): WorldSnapshot {
    return {
      dt: this.dt,
      drag: this.drag,
      restitution: this.restitution,
      ...(this.maxSpeed !== undefined ? { maxSpeed: this.maxSpeed } : {}),
      ...(this.substeps !== 1 ? { substeps: this.substeps } : {}),
      ...(this.portable ? { portable: true } : {}),
      ...(this.strict ? { strict: true } : {}),
      bodies: this.bodies.map((b) => ({ id: b.id, x: b.x, y: b.y, r: b.r, vx: b.vx, vy: b.vy, mass: b.mass, drag: b.drag, tags: [...b.tags] })),
      solids: this.solids.map(copySolid),
      zones: this.zones.map((z) => ({ ...z })),
      tick: this.tick,
      touching: [...this.touching].map((k) => JSON.parse(k) as [string, string]),
    };
  }

  /** Add a body at the end of the list. Checks it and fills in its defaults, like new World() does. */
  addBody(def: BodyDef): Body {
    const b = this.makeBody(def);
    this.bodies.push(b);
    return b;
  }

  /** Take a body out of the world and forget its contacts. Returns the body. */
  removeBody(id: string): Body {
    const b = this.body(id);
    this.bodies.splice(this.bodies.indexOf(b), 1);
    for (const k of this.touching) if ((JSON.parse(k) as string[]).includes(id)) this.touching.delete(k);
    return b;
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

  /** seconds passed: tick x dt */
  get t(): number {
    return this.tick * this.dt;
  }

  /** The body with this id. Throws if there is none. */
  body(id: string): Body {
    const b = this.bodies.find((x) => x.id === id);
    if (!b) throw new Error(`No body "${id}"`);
    return b;
  }

  /** The first zone a point is in, or null. */
  zoneAt(p: Vec): Zone | null {
    return this.zones.find((z) => insideCircle(p, z, this.length)) ?? null;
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

  /** Change a body's velocity by an acceleration over one step (thrust). Call it before step(). */
  accelerate(b: Body, ax: number, ay: number) {
    if (this.strict && !(isNumber(ax) && isNumber(ay))) throw new Error(`accelerate: body "${b.id}": ax and ay must be finite numbers (got ${ax}, ${ay})`);
    b.vx += ax * this.dt;
    b.vy += ay * this.dt;
  }

  /** Change a body's velocity at once (a dash, a kick). */
  impulse(b: Body, dvx: number, dvy: number) {
    if (this.strict && !(isNumber(dvx) && isNumber(dvy))) throw new Error(`impulse: body "${b.id}": dvx and dvy must be finite numbers (got ${dvx}, ${dvy})`);
    b.vx += dvx;
    b.vy += dvy;
  }

  /**
   * Advance one step. Returns the contacts between bodies in this step, one for each pair that touched.
   * Two centres on exactly the same point have no direction between them: the engine then uses +x.
   */
  step(): Contact[] {
    if (this.strict) {
      for (const b of this.bodies) {
        if (!(isNumber(b.x) && isNumber(b.y) && isNumber(b.vx) && isNumber(b.vy))) {
          throw new Error(`Body "${b.id}" has a position or velocity that is not a finite number (x ${b.x}, y ${b.y}, vx ${b.vx}, vy ${b.vy})`);
        }
      }
    }
    const length = this.length;
    // the time of one part of the move: the whole step unless the world has substeps
    const dt = this.dt / this.substeps;
    const contacts: Contact[] = [];
    const now = new Set<string>();
    this.solidHits = [];
    for (let part = 0; part < this.substeps; part++) {
      for (const b of this.bodies) {
        if (part === 0) {
          const keep = Math.max(0, 1 - this.dragOf(b) * this.dt);
          b.vx *= keep;
          b.vy *= keep;
        }
        if (this.maxSpeed !== undefined) {
          const speed = length(b.vx, b.vy);
          if (speed > this.maxSpeed) { b.vx = (b.vx / speed) * this.maxSpeed; b.vy = (b.vy / speed) * this.maxSpeed; }
        }
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        for (const s of this.solids) {
          const dx = b.x - s.x, dy = b.y - s.y, d = length(dx, dy), min = s.r + b.r;
          if (!(d < min) || s.holes?.some((h) => insideCircle(b, h, length))) continue;
          const nx = d > 0 ? dx / d : 1, ny = d > 0 ? dy / d : 0, vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            b.vx -= (1 + s.bounce) * vn * nx; b.vy -= (1 + s.bounce) * vn * ny;
            this.solidHits.push({ body: b, solid: s, nx, ny, speed: -vn });
          }
          b.x = s.x + nx * min; b.y = s.y + ny * min;
        }
      }
      for (let i = 0; i < this.bodies.length; i++) {
        for (let j = i + 1; j < this.bodies.length; j++) {
          const a = this.bodies[i]!, b = this.bodies[j]!;
          const dx = b.x - a.x, dy = b.y - a.y, dist = length(dx, dy);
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
          const k = pairKey(a.id, b.id);
          if (now.has(k)) continue; // with substeps, a pair is reported once a step: its first touch
          now.add(k);
          contacts.push({ a, b, nx, ny, speed: Math.max(0, rel), fresh: !this.touching.has(k) });
        }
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

export interface PathOptions {
  /** how far u moves each step */
  step: number;
  /** keep every this-many-th point in the returned path */
  sampleEvery: number;
  /** a target is hit when a point of the path is closer than this to its centre. Default: each target's own r. */
  hitRadius?: number;
  /** added to y per unit of u (wind) */
  drift?: number;
  /** the id of a target to pass over until u reaches ignoreFor (the thing the path starts from) */
  ignore?: string;
  ignoreFor?: number;
  /**
   * Also check the straight line between two neighbouring points, in pieces of this length. Default: off, only
   * the points themselves are checked, so a curve that climbs steeply between two points jumps over what lies
   * between them. Set it to about `step` for a path that cannot jump over a target or a solid.
   */
  maxGap?: number;
  /** measure distances as sqrt(dx*dx + dy*dy): the same on every JavaScript engine (see WorldDef.portable) */
  portable?: boolean;
}

export interface PathResult {
  /**
   * sampled points, rounded to 2 places: the start, then every sampleEvery-th step. A path that stops in a
   * solid also ends with the point where it stopped. One that leaves the field or fizzles ends with its last
   * sample, which can be up to sampleEvery - 1 steps before the end.
   */
  path: [number, number][];
  /** ids of the targets hit, in the order they were hit */
  hits: string[];
  end: "edge" | "solid" | "fizzled";
  /** where it struck a solid, if it did */
  at: Vec | null;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Walk a path y = f(u) from a start point in steps of `step` along u, where x moves `dir` per unit u, and stop
 * at the field's edge, inside a solid (not in one of its holes), or where f is not a finite number. Targets
 * within their radius (or `hitRadius`) of a point on the way are hit (each once); `ignore` is passed over until
 * u reaches ignoreFor. Only the points are checked unless `maxGap` is set.
 */
export function walkPath(scene: PathScene, from: Vec, dir: 1 | -1, f: (u: number) => number, opts: PathOptions): PathResult {
  check(isObject(scene) && isObject(scene.bounds), "walkPath: scene", "an object with targets, solids and bounds", scene);
  const { minX, maxX, minY, maxY } = scene.bounds;
  for (const [name, v] of Object.entries({ minX, maxX, minY, maxY })) finite(v, `walkPath: bounds.${name}`);
  if (minX > maxX) throw new Error(`walkPath: bounds: minX must not be above maxX (got ${minX} and ${maxX})`);
  if (minY > maxY) throw new Error(`walkPath: bounds: minY must not be above maxY (got ${minY} and ${maxY})`);
  list(scene.targets, "walkPath: targets");
  for (const t of scene.targets) {
    check(isObject(t) && typeof t.id === "string", "walkPath: a target", "an object with an id", t);
    circle(t, `walkPath: target "${t.id}"`);
  }
  list(scene.solids, "walkPath: solids");
  scene.solids.forEach((s, i) => {
    circle(s, `walkPath: solid ${i}`);
    (s.holes ?? []).forEach((h, k) => circle(h, `walkPath: solid ${i}, hole ${k}`));
  });
  check(isObject(from), "walkPath: from", "a point", from);
  finite(from.x, "walkPath: from.x");
  finite(from.y, "walkPath: from.y");
  check(dir === 1 || dir === -1, "walkPath: dir", "1 or -1", dir);
  check(typeof f === "function", "walkPath: f", "a function", f);
  check(isObject(opts), "walkPath: opts", "an object", opts);
  // a step of 0 or less, or NaN, would never reach the edge
  above0(opts.step, "walkPath: step");
  whole(opts.sampleEvery, 1, "walkPath: sampleEvery");
  if (opts.hitRadius !== undefined) atLeast0(opts.hitRadius, "walkPath: hitRadius");
  if (opts.drift !== undefined) finite(opts.drift, "walkPath: drift");
  if (opts.ignoreFor !== undefined) finite(opts.ignoreFor, "walkPath: ignoreFor");
  if (opts.maxGap !== undefined) above0(opts.maxGap, "walkPath: maxGap");
  flag(opts.portable, "walkPath: portable");

  const length = opts.portable ? exactLength : Math.hypot;
  const path: [number, number][] = [[round2(from.x), round2(from.y)]];
  const hits = new Set<string>();
  const done = (end: PathResult["end"], at: Vec | null = null): PathResult => ({ path, hits: [...hits], end, at });
  /** Look at one point of the path: note the targets it hits, and say if the path ends there. */
  const visit = (x: number, y: number, u: number): "edge" | "solid" | null => {
    if (x < minX || x > maxX || y < minY || y > maxY) return "edge";
    for (const t of scene.targets) {
      if (hits.has(t.id)) continue;
      if (t.id === opts.ignore && u < (opts.ignoreFor ?? 0)) continue;
      if (length(t.x - x, t.y - y) < (opts.hitRadius ?? t.r)) hits.add(t.id);
    }
    const solid = scene.solids.some((s) => length(s.x - x, s.y - y) < s.r && !(s.holes ?? []).some((h) => length(h.x - x, h.y - y) < h.r));
    return solid ? "solid" : null;
  };

  const f0 = f(0);
  if (!Number.isFinite(f0)) return done("fizzled");
  let px = from.x, py = from.y; // the point before this one
  for (let i = 1; ; i++) {
    const u = i * opts.step;
    const x = from.x + dir * u;
    const fy = f(u);
    if (!Number.isFinite(fy)) return done("fizzled");
    const y = from.y + fy - f0 + (opts.drift ?? 0) * u;
    let end: "edge" | "solid" | null = null, ex = x, ey = y; // how the path ends at this step, and where
    if (opts.maxGap !== undefined) {
      // walk the straight line from the point before, a piece at a time, so nothing between the two is jumped over
      const dx = x - px, dy = y - py, far = length(dx, dy);
      // the line's direction; a jump too big to measure goes straight up or down
      const ux = far === Infinity ? 0 : dx / far, uy = far === Infinity ? Math.sign(dy) : dy / far;
      for (let k = 1; end === null && k * opts.maxGap < far; k++) {
        ex = px + ux * k * opts.maxGap;
        ey = py + uy * k * opts.maxGap;
        end = visit(ex, ey, u);
      }
      if (end === null) { ex = x; ey = y; }
    }
    end ??= visit(x, y, u);
    if (end === "edge") return done("edge");
    if (end === "solid") {
      path.push([round2(ex), round2(ey)]);
      return done("solid", { x: round2(ex), y: round2(ey) });
    }
    if (i % opts.sampleEvery === 0) path.push([round2(x), round2(y)]);
    px = x;
    py = y;
  }
}

// ---------- what agents read: the engine in plain words, from its own constants ----------

/**
 * The engine's rules in plain words, with a game's numbers filled in, for the rules text that players (and the
 * programs playing) read. `testTool` names the game's way to try code against the engine, if it has one.
 */
export function physicsRules(w: { dt: number; drag: number; restitution: number; solidBounce?: number; zones?: { kind: string; drag?: number; grip?: number }[]; maxSpeed?: number; substeps?: number; testTool?: string }): string {
  const zones = (w.zones ?? []).map((z) => `${z.kind}: drag ${z.drag ?? w.drag}${z.grip !== undefined ? `, thrust x ${z.grip}` : ""}`).join("; ");
  return [
    `PHYSICS (the arena-physics engine, the same in every game built on it): time moves in fixed steps of ${+w.dt.toFixed(4) || +w.dt.toPrecision(2)} s.`,
    `Each step, in order: your thrust changes your velocity (velocity += thrust x acceleration x dt); drag slows every body (velocity x= max(0, 1 - drag x dt), drag ${w.drag} unless a zone says otherwise); bodies move (position += velocity x dt);`,
    `${w.solidBounce !== undefined ? `a body that overlaps a solid obstacle is put back on its surface and bounces off it, keeping ${w.solidBounce} of its speed into the surface; ` : ""}touching bodies exchange momentum by mass (the heavier one is moved less; restitution ${w.restitution}) and are pushed apart.`,
    zones ? `Zones change the bodies inside them: ${zones}.` : "",
    w.maxSpeed !== undefined ? `No body moves faster than ${w.maxSpeed}: a faster one is slowed to that speed just before it moves.` : "",
    (w.substeps ?? 1) > 1 ? `Each step's move is made in ${w.substeps} equal parts, with obstacles and contacts handled after each part.` : "",
    `Nothing is random inside the engine: the same inputs always give the same result${w.testTool ? `, so ${w.testTool} shows exactly what will happen against the code you test against` : ""}.`,
  ].filter(Boolean).join(" ");
}
