import { describe, expect, it } from "vitest";
import { World, type WorldDef } from "../src/index.ts";

const ok = (): WorldDef => ({
  dt: 0.1, drag: 0.5, restitution: 0.9,
  bodies: [{ id: "a", x: 0, y: 0, r: 1 }],
  solids: [{ x: 5, y: 0, r: 1, bounce: 0.5, holes: [{ x: 5, y: 0, r: 0.3 }] }],
  zones: [{ kind: "ice", x: 0, y: 5, r: 2, drag: 0.1, grip: 0.4 }],
});
const edit = (change: (d: any) => void): WorldDef => { const d = structuredClone(ok()); change(d); return d; };

describe("new World: a bad description is an error that says what is wrong", () => {
  it("accepts a good description", () => {
    expect(() => new World(ok())).not.toThrow();
  });
  const cases: [string, (d: any) => void, RegExp][] = [
    ["dt of 0", (d) => { d.dt = 0; }, /dt must be a finite number above 0 \(got 0\)/],
    ["negative dt", (d) => { d.dt = -0.1; }, /dt must be a finite number above 0 \(got -0\.1\)/],
    ["NaN dt", (d) => { d.dt = NaN; }, /dt must be a finite number above 0 \(got NaN\)/],
    ["missing dt", (d) => { delete d.dt; }, /dt must be a finite number above 0 \(got undefined\)/],
    ["negative drag", (d) => { d.drag = -1; }, /drag must be a finite number, 0 or more \(got -1\)/],
    ["infinite drag", (d) => { d.drag = Infinity; }, /drag must be a finite number, 0 or more/],
    ["NaN restitution", (d) => { d.restitution = NaN; }, /restitution must be a finite number, 0 or more/],
    ["negative restitution", (d) => { d.restitution = -0.5; }, /restitution must be a finite number, 0 or more/],
    ["no bodies list", (d) => { delete d.bodies; }, /bodies must be a list/],
    ["a body with no id", (d) => { delete d.bodies[0].id; }, /body 0: id must be a string that is not empty/],
    ["two bodies with one id", (d) => { d.bodies.push({ id: "a", x: 3, y: 0, r: 1 }); }, /two bodies have the id "a"/],
    ["NaN position", (d) => { d.bodies[0].x = NaN; }, /body "a": x must be a finite number \(got NaN\)/],
    ["a position given as text", (d) => { d.bodies[0].y = "3"; }, /body "a": y must be a finite number \(got "3"\)/],
    ["infinite velocity", (d) => { d.bodies[0].vx = Infinity; }, /body "a": vx must be a finite number/],
    ["zero radius", (d) => { d.bodies[0].r = 0; }, /body "a": r must be a finite number above 0 \(got 0\)/],
    ["negative radius", (d) => { d.bodies[0].r = -1; }, /body "a": r must be a finite number above 0/],
    ["zero mass", (d) => { d.bodies[0].mass = 0; }, /body "a": mass must be a finite number above 0/],
    ["negative mass", (d) => { d.bodies[0].mass = -2; }, /body "a": mass must be a finite number above 0/],
    ["infinite mass", (d) => { d.bodies[0].mass = Infinity; }, /body "a": mass must be a finite number above 0/],
    ["negative body drag", (d) => { d.bodies[0].drag = -1; }, /body "a": drag must be a finite number, 0 or more/],
    ["tags that are not text", (d) => { d.bodies[0].tags = [1]; }, /body "a": tags must be a list of strings/],
    ["a solid with no bounce", (d) => { delete d.solids[0].bounce; }, /solid 0: bounce must be a finite number, 0 or more \(got undefined\)/],
    ["a solid with zero radius", (d) => { d.solids[0].r = 0; }, /solid 0: r must be a finite number above 0/],
    ["a hole with NaN", (d) => { d.solids[0].holes[0].x = NaN; }, /solid 0, hole 0: x must be a finite number/],
    ["a zone with negative drag", (d) => { d.zones[0].drag = -1; }, /zone 0: drag must be a finite number, 0 or more/],
    ["a zone with NaN grip", (d) => { d.zones[0].grip = NaN; }, /zone 0: grip must be a finite number, 0 or more/],
    ["a zone with no kind", (d) => { delete d.zones[0].kind; }, /zone 0: kind must be a string/],
    ["maxSpeed of 0", (d) => { d.maxSpeed = 0; }, /maxSpeed must be a finite number above 0/],
    ["substeps of 0", (d) => { d.substeps = 0; }, /substeps must be a whole number, 1 or more \(got 0\)/],
    ["substeps of 1.5", (d) => { d.substeps = 1.5; }, /substeps must be a whole number, 1 or more/],
    ["portable that is not true or false", (d) => { d.portable = "yes"; }, /portable must be true or false/],
    ["strict that is not true or false", (d) => { d.strict = 1; }, /strict must be true or false/],
    ["a negative tick", (d) => { d.tick = -1; }, /tick must be a whole number, 0 or more/],
    ["a bad touching list", (d) => { d.touching = [["a"]]; }, /touching must be a list of \[id, id\] pairs/],
    ["a touching pair with an unknown body", (d) => { d.touching = [["a", "ghost"]]; }, /touching: there is no body "ghost"/],
  ];
  for (const [name, change, message] of cases) {
    it(name, () => {
      expect(() => new World(edit(change))).toThrow(message);
    });
  }
  it("says so when the description is not an object", () => {
    expect(() => new World(undefined as unknown as WorldDef)).toThrow(/world description must be an object/);
  });
});

describe("a world owns its data", () => {
  it("does not share solids, holes, zones or tags with the description it was built from", () => {
    const def: WorldDef = {
      dt: 0.1, drag: 0, restitution: 1,
      bodies: [{ id: "a", x: 0, y: 0, r: 1, tags: ["disc"] }],
      solids: [{ x: 9, y: 9, r: 1, bounce: 0.5, holes: [{ x: 9, y: 9, r: 0.2 }] }],
      zones: [{ kind: "ice", x: 0, y: 0, r: 5, drag: 0.1 }],
    };
    const one = new World(def), two = new World(def);
    one.solids[0]!.r = 4;
    one.solids[0]!.holes!.push({ x: 0, y: 0, r: 1 });
    one.zones[0]!.drag = 7;
    one.body("a").tags.push("dead");
    expect(two.solids[0]!.r).toBe(1);
    expect(two.zones[0]!.drag).toBe(0.1);
    expect(two.body("a").tags).toEqual(["disc"]);
    expect(def.solids![0]).toEqual({ x: 9, y: 9, r: 1, bounce: 0.5, holes: [{ x: 9, y: 9, r: 0.2 }] });
    expect(def.bodies[0]!.tags).toEqual(["disc"]);
  });
});

describe("hooks that return bad values", () => {
  const pair = () => new World({ dt: 0.1, drag: 0, restitution: 1, bodies: [{ id: "a", x: -0.5, y: 0, r: 1, vx: 1 }, { id: "b", x: 0.5, y: 0, r: 1 }] });
  for (const bad of [0, -1, NaN, Infinity, "2" as unknown as number]) {
    it(`a mass hook that returns ${typeof bad === "string" ? `"${bad}"` : bad} is an error, not a silent NaN`, () => {
      const w = pair();
      w.hooks.mass = () => bad;
      expect(() => w.step()).toThrow(/mass of body "a" must be a finite number above 0/i);
    });
  }
  for (const bad of [-1, NaN, Infinity]) {
    it(`a drag hook that returns ${bad} is an error`, () => {
      const w = pair();
      w.hooks.drag = () => bad;
      expect(() => w.step()).toThrow(/drag of body "a" must be a finite number, 0 or more/i);
    });
  }
  it("a hook that returns undefined or null keeps the body's own value", () => {
    const w = pair();
    w.hooks = { mass: () => undefined, drag: () => null as unknown as undefined };
    w.step();
    expect(w.body("a").vx).toBeCloseTo(0);
    expect(w.body("b").vx).toBeCloseTo(1);
  });
});
