import { describe, expect, it } from "vitest";
import { walkPath, type PathScene } from "../src/index.ts";

const bounds = { minX: -25, maxX: 25, minY: -15, maxY: 15 };
const opts = { step: 0.02, sampleEvery: 10, hitRadius: 0.7 };

describe("walkPath: steep curves (opt-in: maxGap)", () => {
  // a target and a rock almost straight above the start; the curve y = 700u climbs 14 a step
  const scene: PathScene = { targets: [{ id: "t", x: 0.01, y: 5, r: 0.7 }], solids: [{ x: 0.01, y: 9, r: 1 }], bounds };
  const steep = (u: number) => 700 * u;

  it("by default only the sampled points are checked, so a steep curve jumps over a target and a solid", () => {
    const r = walkPath(scene, { x: 0, y: 0 }, 1, steep, opts);
    expect(r).toEqual({ path: [[0, 0]], hits: [], end: "edge", at: null });
  });

  it("with maxGap the straight line between two points is checked too", () => {
    const r = walkPath(scene, { x: 0, y: 0 }, 1, steep, { ...opts, maxGap: 0.02 });
    expect(r.hits).toEqual(["t"]);
    expect(r.end).toBe("solid");
    expect(r.at!.y).toBeGreaterThan(7.9);
    expect(r.at!.y).toBeLessThan(8.1);
    expect(r.path.at(-1)).toEqual([r.at!.x, r.at!.y]);
  });

  it("with maxGap a jump to a huge value still ends at the edge, after hitting what is on the way", () => {
    const jump = (u: number) => (u > 0.01 ? 1e300 : 0);
    const r = walkPath({ ...scene, solids: [] }, { x: 0, y: 0 }, 1, jump, { ...opts, maxGap: 0.05 });
    expect(r.hits).toEqual(["t"]);
    expect(r.end).toBe("edge");
    const down = walkPath({ ...scene, solids: [] }, { x: 0, y: 0 }, 1, (u) => -jump(u), { ...opts, maxGap: 0.05, portable: true });
    expect(down).toMatchObject({ hits: [], end: "edge" });
  });

  it("maxGap changes nothing for a gentle curve", () => {
    const gentle: PathScene = { targets: [{ id: "t1", x: 5, y: 0, r: 0.7 }], solids: [{ x: 12, y: 0, r: 2, holes: [{ x: 10.5, y: 0, r: 1 }] }], bounds };
    const f = (u: number) => 0.4 * Math.sin(u / 3);
    expect(walkPath(gentle, { x: 0, y: 0 }, 1, f, { ...opts, maxGap: 0.05 })).toEqual(walkPath(gentle, { x: 0, y: 0 }, 1, f, opts));
  });
});

describe("walkPath: targets", () => {
  const scene: PathScene = { targets: [{ id: "big", x: 5, y: 1.5, r: 2 }, { id: "small", x: 10, y: 1.5, r: 0.2 }], solids: [], bounds };
  it("without hitRadius, each target is hit within its own radius", () => {
    expect(walkPath(scene, { x: 0, y: 0 }, 1, () => 0, { step: 0.02, sampleEvery: 10 }).hits).toEqual(["big"]);
  });
  it("with hitRadius, every target is hit within that distance", () => {
    expect(walkPath(scene, { x: 0, y: 0 }, 1, () => 0, { ...opts, hitRadius: 1.6 }).hits).toEqual(["big", "small"]);
    expect(walkPath(scene, { x: 0, y: 0 }, 1, () => 0, opts).hits).toEqual([]);
  });
});

describe("walkPath: what the path holds", () => {
  it("ends with the stopping point only when it stops in a solid; at the edge it ends with the last sample", () => {
    const scene: PathScene = { targets: [], solids: [{ x: 3, y: 0, r: 1 }], bounds };
    const solid = walkPath(scene, { x: 0, y: 0 }, 1, () => 0, opts);
    expect(solid.path.at(-1)).toEqual([2.02, 0]);
    expect(solid.at).toEqual({ x: 2.02, y: 0 });
    const edge = walkPath(scene, { x: 0, y: 0 }, -1, () => 0, { ...opts, sampleEvery: 7 });
    expect(edge.end).toBe("edge");
    expect(edge.path.at(-1)![0]).toBeGreaterThan(-25);
    expect(edge.path.at(-1)![0]).toBeLessThan(-24.85);
  });
});

describe("walkPath: bad input is an error, not an endless loop", () => {
  const scene: PathScene = { targets: [{ id: "t", x: 5, y: 0, r: 0.7 }], solids: [], bounds: { minX: -20, maxX: 20, minY: -10, maxY: 10 } };
  const from = { x: 0, y: 0 };
  const flat = () => 0;
  it("a step of 0, below 0, or NaN", () => {
    expect(() => walkPath(scene, from, 1, flat, { ...opts, step: 0 })).toThrow(/step must be a finite number above 0 \(got 0\)/);
    expect(() => walkPath(scene, from, 1, flat, { ...opts, step: -0.02 })).toThrow(/step must be a finite number above 0/);
    expect(() => walkPath(scene, from, 1, flat, { ...opts, step: NaN })).toThrow(/step must be a finite number above 0/);
  });
  it("a start that is not a finite point", () => {
    expect(() => walkPath(scene, { x: NaN, y: 0 }, 1, flat, opts)).toThrow(/from\.x must be a finite number/);
  });
  it("bounds that are not finite, or are inside out", () => {
    expect(() => walkPath({ ...scene, bounds: { minX: -Infinity, maxX: Infinity, minY: -10, maxY: 10 } }, from, 1, flat, opts)).toThrow(/bounds\.minX must be a finite number/);
    expect(() => walkPath({ ...scene, bounds: { minX: 5, maxX: -5, minY: -10, maxY: 10 } }, from, 1, flat, opts)).toThrow(/bounds: minX must not be above maxX/);
  });
  it("a direction other than 1 or -1", () => {
    expect(() => walkPath(scene, from, 0 as 1, flat, opts)).toThrow(/dir must be 1 or -1/);
  });
  it("sampleEvery, hitRadius, drift, ignoreFor and maxGap", () => {
    expect(() => walkPath(scene, from, 1, flat, { ...opts, sampleEvery: 0 })).toThrow(/sampleEvery must be a whole number, 1 or more/);
    expect(() => walkPath(scene, from, 1, flat, { ...opts, hitRadius: -1 })).toThrow(/hitRadius must be a finite number, 0 or more/);
    expect(() => walkPath(scene, from, 1, flat, { ...opts, drift: NaN })).toThrow(/drift must be a finite number/);
    expect(() => walkPath(scene, from, 1, flat, { ...opts, ignoreFor: NaN })).toThrow(/ignoreFor must be a finite number/);
    expect(() => walkPath(scene, from, 1, flat, { ...opts, maxGap: 0 })).toThrow(/maxGap must be a finite number above 0/);
  });
  it("a target or solid with numbers that are not finite", () => {
    expect(() => walkPath({ ...scene, targets: [{ id: "t", x: NaN, y: 0, r: 0.7 }] }, from, 1, flat, opts)).toThrow(/target "t": x must be a finite number/);
    expect(() => walkPath({ ...scene, solids: [{ x: 0, y: 0, r: -1 }] }, from, 1, flat, opts)).toThrow(/solid 0: r must be a finite number above 0/);
  });
});
