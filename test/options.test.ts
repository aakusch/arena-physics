import { describe, expect, it } from "vitest";
import { World, physicsRules, type WorldDef } from "../src/index.ts";

const bullet = (over: Partial<WorldDef> = {}): WorldDef => ({
  dt: 0.1, drag: 0, restitution: 1,
  bodies: [{ id: "bullet", x: 0, y: 0, r: 1, vx: 600 }],
  solids: [{ x: 30, y: 0, r: 1, bounce: 1 }],
  ...over,
});

describe("fast bodies (opt-in: maxSpeed and substeps)", () => {
  it("by default a body moves its whole step at once, so a very fast one passes through a solid", () => {
    const w = new World(bullet());
    w.step();
    expect(w.body("bullet").x).toBe(60);
  });

  it("by default a very fast body passes through another body", () => {
    const w = new World(bullet({ solids: [], bodies: [{ id: "bullet", x: 0, y: 0, r: 1, vx: 600 }, { id: "wall", x: 30, y: 0, r: 1 }] }));
    expect(w.step()).toEqual([]);
  });

  it("maxSpeed slows a body to that speed before it moves", () => {
    const w = new World(bullet({ maxSpeed: 20 }));
    w.step();
    expect(w.body("bullet").vx).toBe(20);
    expect(w.body("bullet").x).toBe(2);
  });

  it("with maxSpeed x dt / substeps no more than the smallest radius, nothing passes through a solid", () => {
    const w = new World(bullet({ maxSpeed: 20, substeps: 2 }));
    for (let i = 0; i < 40; i++) {
      w.step();
      expect(w.body("bullet").x).toBeLessThanOrEqual(28 + 1e-9);
    }
    expect(w.body("bullet").vx).toBe(-20);
  });

  it("substeps split the move, so a fast body meets what is in its way", () => {
    const def = bullet({ solids: [], bodies: [{ id: "bullet", x: 0, y: 0, r: 1, vx: 100 }, { id: "wall", x: 5.5, y: 0, r: 1 }] });
    expect(new World(def).step()).toEqual([]); // 10 a step: jumps from 0 to 10, over the wall at 5.5
    const w = new World({ ...def, substeps: 10 });
    const contacts = w.step();
    expect(contacts.map((c) => [c.a.id, c.b.id, c.fresh])).toEqual([["bullet", "wall", true]]);
    expect(w.body("wall").vx).toBeCloseTo(100);
    expect(w.tick).toBe(1);
  });

  it("substeps: 1 is the same as leaving it out", () => {
    const run = (substeps?: number) => {
      const w = new World({ dt: 1 / 30, drag: 0.8, restitution: 0.9, ...(substeps ? { substeps } : {}), bodies: [{ id: "a", x: -2, y: 0.3, r: 1, vx: 3 }, { id: "b", x: 2, y: 0, r: 1, vx: -3 }], solids: [{ x: 0, y: 3, r: 1, bounce: 0.6 }] });
      for (let i = 0; i < 200; i++) { w.accelerate(w.body("a"), Math.sin(i / 7), 1); w.step(); }
      return w.bodies.map((b) => [b.x, b.y, b.vx, b.vy]);
    };
    expect(run(1)).toEqual(run());
  });
});

describe("strict (opt-in): numbers that are not finite are errors", () => {
  it("by default a NaN force is taken as it is", () => {
    const w = new World(bullet());
    w.accelerate(w.body("bullet"), NaN, 0);
    w.step();
    expect(w.body("bullet").x).toBeNaN();
  });

  it("strict rejects forces that are not finite numbers", () => {
    const w = new World(bullet({ strict: true }));
    expect(() => w.accelerate(w.body("bullet"), NaN, 0)).toThrow(/accelerate.*body "bullet".*finite/);
    expect(() => w.impulse(w.body("bullet"), 0, Infinity)).toThrow(/impulse.*body "bullet".*finite/);
    expect(w.body("bullet").vx).toBe(600);
  });

  it("strict stops a step when a body's position or velocity is not a finite number", () => {
    const w = new World(bullet({ strict: true }));
    w.body("bullet").vy = NaN;
    expect(() => w.step()).toThrow(/body "bullet".*not a finite number/i);
    expect(w.tick).toBe(0);
  });
});

describe("portable (opt-in): the same bits on every JavaScript engine", () => {
  it("measures distance as sqrt(dx*dx + dy*dy), not Math.hypot", () => {
    // find an offset where the two differ on this engine (on V8 that is about a third of all offsets)
    let dx = 0, dy = 0;
    for (let i = 1; i < 5000 && dx === 0; i++) {
      const x = Math.sin(i) * 1.3, y = Math.cos(i * 1.7) * 1.3;
      if (Math.hypot(x, y) !== Math.sqrt(x * x + y * y)) { dx = x; dy = y; }
    }
    const at = (portable: boolean) => {
      const w = new World({ dt: 0.1, drag: 0, restitution: 1, portable, bodies: [{ id: "a", x: 0, y: 0, r: 1 }, { id: "b", x: dx || 0.3, y: dy || 0.4, r: 1 }] });
      return w.step()[0]!.nx;
    };
    const ex = dx || 0.3, ey = dy || 0.4;
    expect(at(true)).toBe(ex / Math.sqrt(ex * ex + ey * ey));
    expect(at(false)).toBe(ex / Math.hypot(ex, ey));
  });
});

describe("physicsRules", () => {
  it("does not print a small time step as 0", () => {
    expect(physicsRules({ dt: 0.00002, drag: 0, restitution: 1 })).toMatch(/fixed steps of 0\.00002 s/);
    expect(physicsRules({ dt: 1 / 30, drag: 0, restitution: 1 })).toMatch(/fixed steps of 0\.0333 s/);
  });
  it("states maxSpeed and substeps when a game uses them", () => {
    const t = physicsRules({ dt: 0.1, drag: 0, restitution: 1, maxSpeed: 20, substeps: 4 });
    expect(t).toMatch(/faster than 20/);
    expect(t).toMatch(/4 equal parts/);
    const plain = physicsRules({ dt: 0.1, drag: 0, restitution: 1 });
    expect(plain).not.toMatch(/faster than|equal parts/);
  });
});
