import { describe, expect, it } from "vitest";
import { World, walkPath, physicsRules, type WorldDef } from "../src/index.ts";

const two = (over: Partial<WorldDef> = {}): WorldDef => ({
  dt: 1 / 30, drag: 0, restitution: 1,
  bodies: [{ id: "a", x: -2, y: 0, r: 1, vx: 3 }, { id: "b", x: 2, y: 0, r: 1, vx: -3 }],
  ...over,
});

describe("World.step", () => {
  it("is deterministic: the same world and inputs give the same positions", () => {
    const run = () => {
      const w = new World(two({ drag: 0.8, restitution: 0.9, solids: [{ x: 0, y: 3, r: 1, bounce: 0.6 }] }));
      for (let i = 0; i < 300; i++) {
        w.accelerate(w.body("a"), Math.sin(i / 7), 1);
        w.step();
      }
      return w.bodies.map((b) => [b.x, b.y, b.vx, b.vy]);
    };
    expect(run()).toEqual(run());
  });

  it("drag slows a body by (1 - drag x dt) a step", () => {
    const w = new World({ dt: 0.1, drag: 0.5, restitution: 1, bodies: [{ id: "a", x: 0, y: 0, r: 1, vx: 10 }] });
    w.step();
    expect(w.body("a").vx).toBeCloseTo(9.5);
    expect(w.body("a").x).toBeCloseTo(0.95);
  });

  it("an elastic head-on collision of equal masses swaps velocities, keeps momentum, and reports a fresh contact once", () => {
    const w = new World(two());
    let fresh = 0;
    for (let i = 0; i < 40; i++) for (const c of w.step()) if (c.fresh) fresh++;
    const [a, b] = w.bodies;
    expect(a!.vx).toBeCloseTo(-3);
    expect(b!.vx).toBeCloseTo(3);
    expect(a!.vx + b!.vx).toBeCloseTo(0);
    expect(fresh).toBe(1);
  });

  it("the heavier body is moved less", () => {
    const w = new World(two({ restitution: 0 }));
    w.hooks.mass = (b) => (b.id === "b" ? 4 : undefined);
    for (let i = 0; i < 40; i++) w.step();
    // perfectly inelastic: both end at the shared velocity (3 - 12) / 5
    expect(w.body("a").vx).toBeCloseTo(-1.8);
    expect(w.body("b").vx).toBeCloseTo(-1.8);
  });

  it("a solid puts a body back on its surface and bounces it", () => {
    const w = new World({ dt: 0.1, drag: 0, restitution: 1, bodies: [{ id: "a", x: -3, y: 0, r: 1, vx: 10 }], solids: [{ x: 0, y: 0, r: 1, bounce: 0.5 }] });
    for (let i = 0; i < 5; i++) w.step();
    const a = w.body("a");
    expect(Math.hypot(a.x, a.y)).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(a.vx).toBeLessThan(0);
  });

  it("zones change drag and grip", () => {
    const w = new World({ dt: 0.1, drag: 1, restitution: 1, bodies: [{ id: "a", x: 0, y: 0, r: 1, vx: 1 }], zones: [{ kind: "ice", x: 0, y: 0, r: 5, drag: 0, grip: 0.4 }] });
    expect(w.grip(w.body("a"))).toBe(0.4);
    w.step();
    expect(w.body("a").vx).toBe(1);
  });
});

describe("walkPath", () => {
  const scene = {
    targets: [{ id: "t1", x: 5, y: 0, r: 0.7 }, { id: "t2", x: 9, y: 2, r: 0.7 }],
    solids: [{ x: 12, y: 0, r: 2, holes: [{ x: 10.5, y: 0, r: 1 }] }],
    bounds: { minX: -20, maxX: 20, minY: -10, maxY: 10 },
  };
  const opts = { step: 0.02, sampleEvery: 10, hitRadius: 0.7 };
  it("hits what lies on the curve and stops in a solid, passing through its hole", () => {
    const r = walkPath(scene, { x: 0, y: 0 }, 1, () => 0, opts);
    expect(r.hits).toEqual(["t1"]);
    expect(r.end).toBe("solid");
    expect(r.at!.x).toBeGreaterThan(11.4);
  });
  it("ends at the edge, or fizzles where the curve is not a number", () => {
    expect(walkPath(scene, { x: 0, y: 0 }, -1, () => 0, opts).end).toBe("edge");
    expect(walkPath(scene, { x: 0, y: 0 }, 1, (u) => (u > 3 ? NaN : 0), opts).end).toBe("fizzled");
  });
  it("can pass over its own start for a while", () => {
    const r = walkPath({ ...scene, targets: [{ id: "me", x: 0, y: 0, r: 0.7 }] }, { x: 0, y: 0 }, 1, () => 0, { ...opts, ignore: "me", ignoreFor: 1.5 });
    expect(r.hits).toEqual([]);
  });
});

describe("physicsRules", () => {
  it("states the engine's numbers in words", () => {
    const t = physicsRules({ dt: 1 / 30, drag: 0.8, restitution: 0.9, solidBounce: 0.6, zones: [{ kind: "ice", drag: 0.15, grip: 0.4 }], testTool: "test_controller" });
    expect(t).toMatch(/0\.0333 s/);
    expect(t).toMatch(/restitution 0\.9/);
    expect(t).toMatch(/ice: drag 0\.15, thrust x 0\.4/);
    expect(t).toMatch(/test_controller/);
  });
});
