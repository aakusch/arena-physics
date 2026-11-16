import { describe, expect, it } from "vitest";
import { World, type WorldDef } from "../src/index.ts";

const base = (over: Partial<WorldDef> = {}): WorldDef => ({ dt: 0.1, drag: 0, restitution: 1, bodies: [], ...over });

describe("bodies and solids on the same point", () => {
  it("two bodies on exactly the same point are pushed apart along +x and reported as a contact", () => {
    const w = new World(base({ bodies: [{ id: "a", x: 0, y: 0, r: 1 }, { id: "b", x: 0, y: 0, r: 1 }] }));
    const contacts = w.step();
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ nx: 1, ny: 0, fresh: true });
    expect(w.body("a").x).toBe(-1);
    expect(w.body("b").x).toBe(1);
    expect(w.body("a").y).toBe(0);
  });

  it("a body centred exactly on a solid is put on its surface, along +x", () => {
    const w = new World(base({ bodies: [{ id: "a", x: 2, y: 3, r: 1 }], solids: [{ x: 2, y: 3, r: 2, bounce: 0.5 }] }));
    w.step();
    expect(w.body("a").x).toBe(5);
    expect(w.body("a").y).toBe(3);
  });

  it("a body that spawns inside a solid, off centre, is put on its surface", () => {
    const w = new World(base({ bodies: [{ id: "a", x: 0.5, y: 0, r: 1 }], solids: [{ x: 0, y: 0, r: 2, bounce: 0.5 }] }));
    w.step();
    expect(w.body("a").x).toBe(3);
  });

  it("bodies that spawn inside each other are pushed fully apart in one step, by mass", () => {
    const w = new World(base({ bodies: [{ id: "a", x: 0, y: 0, r: 1, mass: 3 }, { id: "b", x: 0.4, y: 0, r: 1 }] }));
    w.step();
    expect(w.body("b").x - w.body("a").x).toBeCloseTo(2);
    expect(w.body("a").x).toBeCloseTo(-0.4); // the heavy one moves a quarter of the 1.6 overlap
  });
});

describe("contacts", () => {
  it("ids that contain '|' do not confuse which pairs were already touching", () => {
    // pair ("a|b", "c") and pair ("a", "b|c") must not be mistaken for each other
    const w = new World(base({
      bodies: [
        { id: "a|b", x: 0, y: 0, r: 1 }, { id: "c", x: 1.5, y: 0, r: 1 },
        { id: "a", x: 0, y: 50, r: 1 }, { id: "b|c", x: 3, y: 50, r: 1, vx: -6 },
      ],
    }));
    expect(w.step().map((c) => [c.a.id, c.b.id, c.fresh])).toEqual([["a|b", "c", true]]);
    w.body("a|b").vx = 5; // keep the first pair touching
    const second = w.step().map((c) => [c.a.id, c.b.id, c.fresh]);
    expect(second).toContainEqual(["a", "b|c", true]);
  });

  it("reports the closing speed of a contact", () => {
    const w = new World(base({ bodies: [{ id: "a", x: -1.2, y: 0, r: 1, vx: 3 }, { id: "b", x: 1.2, y: 0, r: 1, vx: -3 }] }));
    let seen;
    for (let i = 0; i < 5 && !seen; i++) seen = w.step()[0];
    expect(seen!.speed).toBeCloseTo(6);
  });

  it("an empty world steps without contacts", () => {
    const w = new World(base());
    expect(w.step()).toEqual([]);
    expect(w.tick).toBe(1);
    expect(w.t).toBeCloseTo(0.1);
  });
});

describe("solids", () => {
  it("a hole in a solid lets a body through: the solid does not block a body whose centre is in a hole", () => {
    const w = new World(base({ bodies: [{ id: "a", x: -2.5, y: 0, r: 0.5, vx: 10 }], solids: [{ x: 0, y: 0, r: 2, bounce: 1, holes: [{ x: -1.5, y: 0, r: 1.2 }] }] }));
    w.step();
    expect(w.body("a").x).toBeCloseTo(-1.5); // inside the solid's circle, but in its hole
    expect(w.body("a").vx).toBe(10);
  });

  it("lists the bodies that bounced off a solid in the last step", () => {
    const w = new World(base({ bodies: [{ id: "a", x: -3, y: 0, r: 1, vx: 10 }], solids: [{ x: 0, y: 0, r: 1, bounce: 0.5 }] }));
    w.step();
    expect(w.solidHits).toEqual([]);
    w.step();
    expect(w.solidHits).toHaveLength(1);
    expect(w.solidHits[0]).toMatchObject({ body: w.body("a"), solid: w.solids[0], nx: -1, ny: 0, speed: 10 });
    w.step();
    expect(w.solidHits).toEqual([]);
  });
});

describe("zones", () => {
  it("where zones overlap, the first in the list sets both drag and grip", () => {
    const w = new World(base({
      drag: 1,
      bodies: [{ id: "a", x: 0, y: 0, r: 1, vx: 1 }],
      zones: [{ kind: "mud", x: 0, y: 0, r: 2, grip: 0.5 }, { kind: "ice", x: 0, y: 0, r: 5, drag: 0, grip: 0.1 }],
    }));
    expect(w.zoneAt(w.body("a"))!.kind).toBe("mud");
    expect(w.grip(w.body("a"))).toBe(0.5);
    w.step();
    expect(w.body("a").vx).toBeCloseTo(0.9); // mud sets no drag, so the body's own drag applies, not the ice below
  });
});
