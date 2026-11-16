import { describe, expect, it } from "vitest";
import { World, type Contact, type WorldDef } from "../src/index.ts";

const def = (): WorldDef => ({
  dt: 1 / 30, drag: 0.8, restitution: 0.9,
  bodies: [
    { id: "red", x: -3, y: 0.2, r: 1, tags: ["disc"] },
    { id: "blue", x: 3, y: 0, r: 1, mass: 1.3, tags: ["disc"] },
    { id: "ball", x: 0, y: -2, r: 0.5, drag: 0.1 },
  ],
  solids: [{ x: 0, y: 3, r: 1, bounce: 0.6, holes: [{ x: 0, y: 2.5, r: 0.3 }] }],
  zones: [{ kind: "ice", x: 0, y: -3, r: 2, drag: 0.15, grip: 0.4 }],
});

/** Drive a world for some steps with thrust that pulls everything to the middle, and log all it does. */
function drive(w: World, steps: number): unknown[] {
  const log: unknown[] = [];
  for (let i = 0; i < steps; i++) {
    for (const b of w.bodies) w.accelerate(b, -6 * b.x * w.grip(b), -6 * b.y * w.grip(b) + Math.sin(w.tick / 5));
    const contacts = w.step().map((c: Contact) => [c.a.id, c.b.id, c.nx, c.ny, c.fresh]);
    log.push([w.tick, w.t, contacts, w.bodies.map((b) => [b.id, b.x, b.y, b.vx, b.vy])]);
  }
  return log;
}

describe("snapshot", () => {
  it("is plain data that survives JSON, and new World(snapshot) continues exactly as the first world does", () => {
    const first = new World(def());
    drive(first, 137);
    const copy = new World(JSON.parse(JSON.stringify(first.snapshot())));
    expect(copy.tick).toBe(137);
    expect(copy.snapshot()).toEqual(first.snapshot());
    const a = drive(first, 300), b = drive(copy, 300);
    expect(b).toEqual(a);
    expect(a.some((row) => (row as [number, number, unknown[]])[2].length > 0)).toBe(true); // the run has contacts
  });

  it("remembers which bodies are touching, so a contact that goes on is not reported as fresh again", () => {
    const w = new World({ dt: 0.1, drag: 0, restitution: 0, bodies: [{ id: "a", x: 0, y: 0, r: 1, vx: 1 }, { id: "b", x: 1.9, y: 0, r: 1, mass: 1000 }] });
    expect(w.step()[0]!.fresh).toBe(true);
    const copy = new World(w.snapshot());
    for (const x of [w, copy]) x.accelerate(x.body("a"), 50, 0); // keep pushing into b
    expect(w.step()[0]!.fresh).toBe(false);
    expect(copy.step()[0]!.fresh).toBe(false);
  });

  it("is a copy: changing it, or the world after it, does not change the other", () => {
    const w = new World(def());
    const snap = w.snapshot();
    snap.bodies[0]!.x = 99;
    snap.bodies[0]!.tags.push("x");
    snap.solids[0]!.holes!.length = 0;
    expect(w.body("red").x).toBe(-3);
    expect(w.body("red").tags).toEqual(["disc"]);
    expect(w.solids[0]!.holes).toHaveLength(1);
    const before = JSON.stringify(w.snapshot());
    const later = new World(w.snapshot());
    drive(later, 10);
    expect(JSON.stringify(w.snapshot())).toBe(before);
  });

  it("keeps the world's options", () => {
    const w = new World({ ...def(), maxSpeed: 12, substeps: 3, portable: true, strict: true });
    expect(w.snapshot()).toMatchObject({ dt: 1 / 30, drag: 0.8, restitution: 0.9, maxSpeed: 12, substeps: 3, portable: true, strict: true, tick: 0, touching: [] });
    const again = new World(w.snapshot());
    expect([again.maxSpeed, again.substeps, again.portable, again.strict]).toEqual([12, 3, true, true]);
  });

  it("a player can try two plans from one saved state", () => {
    const w = new World(def());
    drive(w, 50);
    const saved = w.snapshot();
    const tryPlan = (ax: number) => {
      const t = new World(saved);
      for (let i = 0; i < 30; i++) { t.accelerate(t.body("red"), ax, 0); t.step(); }
      return t.body("red").x;
    };
    expect(tryPlan(8)).toBeGreaterThan(tryPlan(-8));
    expect(tryPlan(8)).toBe(tryPlan(8));
  });
});

describe("adding and removing bodies", () => {
  it("addBody checks the body, fills in defaults and puts it last", () => {
    const w = new World(def());
    const b = w.addBody({ id: "new", x: 9, y: 9, r: 0.5 });
    expect(b).toEqual({ id: "new", x: 9, y: 9, r: 0.5, vx: 0, vy: 0, mass: 1, drag: 0.8, tags: [] });
    expect(w.bodies.at(-1)).toBe(b);
    expect(w.body("new")).toBe(b);
    expect(() => w.addBody({ id: "new", x: 0, y: 0, r: 1 })).toThrow(/two bodies have the id "new"/);
    expect(() => w.addBody({ id: "bad", x: 0, y: 0, r: 0 })).toThrow(/body "bad": r must be a finite number above 0/);
    expect(w.bodies).toHaveLength(4);
  });

  it("removeBody takes a body out and forgets its contacts", () => {
    const w = new World({ dt: 0.1, drag: 0, restitution: 0, bodies: [{ id: "a", x: 0, y: 0, r: 1 }, { id: "b", x: 1.5, y: 0, r: 1 }] });
    expect(w.step()[0]!.fresh).toBe(true);
    const gone = w.removeBody("b");
    expect(gone.id).toBe("b");
    expect(w.bodies.map((b) => b.id)).toEqual(["a"]);
    expect(w.snapshot().touching).toEqual([]);
    expect(() => w.removeBody("b")).toThrow(/No body "b"/);
    w.addBody({ id: "b", x: w.body("a").x + 1.5, y: 0, r: 1 });
    expect(w.step()[0]!.fresh).toBe(true); // a new body with an old id starts with no history
  });
});
