// Robot separation: capsuleTouchesBox against brute force, gridZones keeps only cubes within reach
// of two or more robots, and scheduleByDistance separates two robots that would otherwise collide.
import { describe, expect, it } from "vitest";
import cellJson from "../fixtures/reference_station/cell.json";
import robotJson from "../robots/fanuc_r2000ic_210f.json";
import { distPointBox } from "../solver/geom";
import { loadCell, loadRobotModel } from "../solver/io";
import { placeRobot, type PlacedRobot, type Q } from "../solver/kin";
import { rng } from "../solver/math";
import type { Seg, Timeline } from "../solver/timeline";
import { syncMove, timingOf } from "../solver/timing";
import type { Box, RobotInstance, Vec3 } from "../solver/types";
import { capsuleTouchesBox, DEFAULT_DISTANCE, gridZones, minRobotDistance, scheduleByDistance } from "../solver/zones";

const cell = loadCell(structuredClone(cellJson)).value;
const model = loadRobotModel(structuredClone(robotJson)).value;
const tp = timingOf(model);

describe("capsuleTouchesBox", () => {
  // brute force: dense samples along the segment, exact point-to-box distance
  const brute = (a: Vec3, b: Vec3, box: Box) => {
    let d = Infinity;
    for (let i = 0; i <= 4000; i++) {
      const t = i / 4000;
      d = Math.min(d, distPointBox([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], box));
    }
    return d;
  };

  it("agrees with brute force on 2000 random capsules and boxes", () => {
    const rand = rng(7);
    const u = (lo: number, hi: number) => lo + (hi - lo) * rand();
    let touch = 0, miss = 0;
    for (let n = 0; n < 2000; n++) {
      const c: Vec3 = [u(-1, 1), u(-1, 1), u(-1, 1)], h: Vec3 = [u(0.05, 0.6), u(0.05, 0.6), u(0.05, 0.6)];
      const box: Box = { id: "b", min_m: [c[0] - h[0], c[1] - h[1], c[2] - h[2]], max_m: [c[0] + h[0], c[1] + h[1], c[2] + h[2]] };
      const a: Vec3 = [u(-2, 2), u(-2, 2), u(-2, 2)], b: Vec3 = [u(-2, 2), u(-2, 2), u(-2, 2)], r = u(0.01, 0.4);
      const d = brute(a, b, box);
      if (Math.abs(d - r) < 2e-3) continue; // too close to the boundary for sampling to decide
      const got = capsuleTouchesBox({ a, b, r }, box);
      expect(got, `segment ${a} -> ${b}, r ${r}, brute distance ${d}`).toBe(d < r);
      got ? touch++ : miss++;
    }
    expect(touch).toBeGreaterThan(100);
    expect(miss).toBeGreaterThan(100);
  });

  it("handles the cases the bounding-box rejection must not get wrong", () => {
    const box: Box = { id: "b", min_m: [0, 0, 0], max_m: [1, 1, 1] };
    expect(capsuleTouchesBox({ a: [0.5, 0.5, 0.5], b: [0.6, 0.6, 0.6], r: 0.01 }, box)).toBe(true);   // inside
    expect(capsuleTouchesBox({ a: [-1, 0.5, 0.5], b: [2, 0.5, 0.5], r: 0.01 }, box)).toBe(true);      // passes through
    expect(capsuleTouchesBox({ a: [1.05, -1, 0.5], b: [1.05, 2, 0.5], r: 0.1 }, box)).toBe(true);     // grazes a face
    expect(capsuleTouchesBox({ a: [1.15, -1, 0.5], b: [1.15, 2, 0.5], r: 0.1 }, box)).toBe(false);    // just clear
    // AABBs overlap but the diagonal segment x + y = 2.6 passes the corner edge (1, 1) at ~0.424
    expect(capsuleTouchesBox({ a: [1.6, 1.0, 0.5], b: [1.0, 1.6, 0.5], r: 0.4 }, box)).toBe(false);
    expect(capsuleTouchesBox({ a: [1.6, 1.0, 0.5], b: [1.0, 1.6, 0.5], r: 0.45 }, box)).toBe(true);
  });
});

describe("gridZones", () => {
  const robots = cell.robots.map((ri) => placeRobot(ri, model));
  const reachOf = (r: PlacedRobot) => r.model.reach_m + Math.hypot(...r.inst.tool.tcp.p_m) + r.model.link_radii_m.base;
  const near = (r: PlacedRobot, box: Box) => distPointBox(r.base.p as Vec3, box) <= reachOf(r);
  const size = 0.5;
  const zones = gridZones(robots, size);

  it("returns only cubes within reach of at least two robots", () => {
    expect(zones.length).toBeGreaterThan(0);
    for (const z of zones) expect(robots.filter((r) => near(r, z.box)).length).toBeGreaterThanOrEqual(2);
  });

  it("returns cubes of the requested size, with unique ids, from z = 0 up", () => {
    const ids = new Set(zones.map((z) => z.id));
    expect(ids.size).toBe(zones.length);
    for (const z of zones) {
      for (let k = 0; k < 3; k++) expect(z.box.max_m[k] - z.box.min_m[k]).toBeCloseTo(size, 3);
      expect(z.box.min_m[2]).toBeGreaterThanOrEqual(-1e-9);
      expect(z.box.max_m[2]).toBeLessThanOrEqual(3.0 + size);
      expect(z.box.id).toBe(z.id);
    }
  });

  it("drops cubes only one robot can reach, and covers the space between neighbours", () => {
    // a lone robot shares nothing
    expect(gridZones([robots[0]], size)).toHaveLength(0);
    // two robots far apart share nothing either
    const far = placeRobot({ ...cell.robots[1], base: { ...cell.robots[1].base, p_m: [40, 0, 0.3] } }, model);
    expect(gridZones([robots[0], far], size)).toHaveLength(0);
    // R1 and R2 are 2.2 m apart: the point midway between their bases is in a shared cube
    const pair = gridZones([robots[0], robots[1]], size);
    const mid: Vec3 = [(robots[0].base.p[0] + robots[1].base.p[0]) / 2, (robots[0].base.p[1] + robots[1].base.p[1]) / 2, 1.0];
    expect(pair.some((z) => distPointBox(mid, z.box) === 0)).toBe(true);
  });
});

describe("scheduleByDistance on two robots reaching toward each other", () => {
  // two R-2000iC facing each other 4 m apart (0.9 m clear at home); each swings its arm forward to the middle at the
  // same time, holds, and returns. Unscheduled, the arms collide.
  const mk = (id: string, x: number, yaw: number): PlacedRobot => {
    const inst: RobotInstance = { ...cell.robots[0], id, base: { p_m: [x, 0, 0.3], rpy_rad: [0, 0, yaw] } };
    return placeRobot(inst, model);
  };
  const A = mk("A", 0, 0), B = mk("B", 4, Math.PI);
  const home: Q = cell.robots[0].home_q_rad;
  const reachOut: Q = [0, 0.9, -0.2, 0, -1.2, 0];

  const tlOf = (r: PlacedRobot, hold: number): Timeline => {
    const segs: Seg[] = [];
    let t = 0;
    const move = (qa: Q, qb: Q, at: string) => { const m = syncMove(model, tp, qa, qb); segs.push({ kind: "move", t0: t, t1: t + m.T_s, qa, qb, move: m, at }); t += m.T_s; };
    move(home, reachOut, "P");
    segs.push({ kind: "weld", t0: t, t1: t + hold, qa: reachOut, qb: reachOut, at: "P" }); t += hold;
    move(reachOut, home, "HOME");
    const travel = segs.filter((s) => s.kind === "move").reduce((a, s) => a + s.t1 - s.t0, 0);
    return { robot: r.inst.id, segs, order: ["P"], cycle_s: t, travel_s: travel, weld_s: hold, wait_s: 0, retractFallbacks: [], vias: [], blocked: [] };
  };
  // A has the longer cycle, so it gets priority and B must wait
  const tls = [tlOf(A, 1.5), tlOf(B, 1.0)];
  const opt = { ...DEFAULT_DISTANCE, safety_m: 0.05 };
  const before = minRobotDistance([A, B], tls, opt.dt_s);
  const out = scheduleByDistance([A, B], tls, opt);
  const after = minRobotDistance([A, B], out.timelines, 0.01);

  it("test setup: the unscheduled arms come within the safety distance, the home poses do not", () => {
    expect(before.d_m).toBeLessThan(opt.safety_m);
    expect(minRobotDistance([A, B], [{ ...tls[0], segs: [tls[0].segs[0]], cycle_s: 0 }, { ...tls[1], segs: [tls[1].segs[0]], cycle_s: 0 }], 1).d_m).toBeGreaterThan(opt.safety_m);
  });

  it("keeps the robots at least the safety distance apart over the whole cycle", () => {
    expect(out.unresolved).toEqual([]);
    expect(after.d_m).toBeGreaterThanOrEqual(opt.safety_m - 5e-3); // fine re-sampling vs the scheduler's 50 ms grid
  });

  it("gives priority to the longer cycle and makes the other robot wait", () => {
    expect(out.priority).toEqual(["A", "B"]);
    expect(out.timelines[0]).toBe(tls[0]);
    expect(out.waits.length).toBeGreaterThan(0);
    for (const w of out.waits) { expect(w.robot).toBe("B"); expect(w.other).toBe("A"); expect(w.wait_s).toBeGreaterThan(0); }
    const tb = out.timelines[1];
    const waited = out.waits.reduce((a, w) => a + w.wait_s, 0);
    expect(tb.wait_s).toBeCloseTo(waited, 9);
    expect(tb.cycle_s).toBeCloseTo(tls[1].cycle_s + waited, 9);
    expect(tb.segs.filter((s) => s.kind === "wait")).toHaveLength(out.waits.length);
  });

  it("leaves robots that never come close alone", () => {
    const C = mk("C", 20, 0);
    const r = scheduleByDistance([A, C], [tlOf(A, 1.5), { ...tlOf(C, 1.0), robot: "C" }], opt);
    expect(r.waits).toEqual([]);
    expect(r.unresolved).toEqual([]);
  });

  it("is deterministic", () => {
    const again = scheduleByDistance([A, B], tls, opt);
    expect(JSON.stringify(again.waits)).toBe(JSON.stringify(out.waits));
    expect(again.timelines[1].cycle_s).toBe(out.timelines[1].cycle_s);
  });
});
