// Timelines: buildTimeline segments are contiguous and add up, qAt is continuous and speed-limited,
// insertWait shifts everything after the wait by exactly its duration.
import { describe, expect, it } from "vitest";
import bodyJson from "../fixtures/reference_station/body.json";
import cellJson from "../fixtures/reference_station/cell.json";
import robotJson from "../robots/fanuc_r2000ic_210f.json";
import { loadBody, loadCell, loadRobotModel } from "../solver/io";
import { placeRobot, type Q } from "../solver/kin";
import { obstaclesOf, reachOne } from "../solver/reach";
import { buildTimeline, insertWait, lastStop, qAt, type PlanCtx, type Timeline } from "../solver/timeline";
import { dwell, timingOf, travelOptions, type Dwell, type SpotPose } from "../solver/timing";

const body = loadBody(structuredClone(bodyJson)).value;
const cell = loadCell(structuredClone(cellJson)).value;
const model = loadRobotModel(structuredClone(robotJson)).value;
const robot = placeRobot(cell.robots[0], model);
const boxes = obstaclesOf(body, cell);

// the first few spots R1 reaches, visited in file order
const poses = new Map<string, SpotPose>();
const dwells = new Map<string, Dwell>();
for (const s of body.spots) {
  if (poses.size >= 6) break;
  const c = reachOne(robot, s, boxes, cell.clearance_margin_m);
  if (!c.best) continue;
  poses.set(s.id, { spot: s, q: c.best.q, psi_rad: c.best.psi_rad });
  dwells.set(s.id, dwell(s, cell, robot.inst.tool.open_s));
}
const ctx: PlanCtx = { robot, tp: timingOf(model), topt: travelOptions(cell), poses, dwells };
const order = [...poses.keys()];
const tl = buildTimeline(ctx, order);
const home = robot.inst.home_q_rad;

const maxAbsDiff = (a: Q, b: Q) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

describe("buildTimeline", () => {
  it("test setup: R1 reaches six spots", () => expect(order.length).toBe(6));

  it("starts at 0, has contiguous segments, and ends at cycle_s", () => {
    expect(tl.robot).toBe(robot.inst.id);
    expect(tl.segs[0].t0).toBe(0);
    for (let k = 1; k < tl.segs.length; k++) expect(tl.segs[k].t0).toBeCloseTo(tl.segs[k - 1].t1, 12);
    for (const s of tl.segs) expect(s.t1).toBeGreaterThanOrEqual(s.t0);
    expect(tl.segs[tl.segs.length - 1].t1).toBeCloseTo(tl.cycle_s, 12);
  });

  it("travel + weld = cycle, with no waits, and each sum matches its segments", () => {
    const sum = (k: string) => tl.segs.filter((s) => s.kind === k).reduce((a, s) => a + (s.t1 - s.t0), 0);
    expect(tl.wait_s).toBe(0);
    expect(sum("wait")).toBe(0);
    expect(sum("move")).toBeCloseTo(tl.travel_s, 9);
    expect(sum("weld")).toBeCloseTo(tl.weld_s, 9);
    expect(tl.travel_s + tl.weld_s).toBeCloseTo(tl.cycle_s, 9);
  });

  it("welds each spot once, in the given order, holding the chosen pose for at least its dwell", () => {
    const welds = tl.segs.filter((s) => s.kind === "weld");
    expect(welds.map((s) => s.at)).toEqual(order);
    expect(tl.order).toEqual(order);
    for (const w of welds) {
      expect(w.qa).toEqual(poses.get(w.at)!.q);
      expect(w.qb).toEqual(w.qa);
      expect(w.t1 - w.t0).toBeGreaterThanOrEqual(dwells.get(w.at)!.dwell_s + ctx.tp.settle_s - 1e-9);
    }
  });

  it("chains poses: each segment starts where the previous one ended, from HOME back to HOME", () => {
    expect(maxAbsDiff(tl.segs[0].qa, home)).toBeLessThan(1e-12);
    expect(maxAbsDiff(tl.segs[tl.segs.length - 1].qb, home)).toBeLessThan(1e-12);
    for (let k = 1; k < tl.segs.length; k++) expect(maxAbsDiff(tl.segs[k].qa, tl.segs[k - 1].qb)).toBeLessThan(1e-12);
  });

  it("an empty order is a zero-length cycle at home", () => {
    const e = buildTimeline(ctx, []);
    expect(e.cycle_s).toBeCloseTo(0, 12);
    expect(e.segs.filter((s) => s.kind === "weld")).toHaveLength(0);
  });
});

describe("qAt", () => {
  it("is HOME before the start and after the end", () => {
    expect(maxAbsDiff(qAt(tl, -1), home)).toBeLessThan(1e-12);
    expect(maxAbsDiff(qAt(tl, tl.cycle_s + 5), home)).toBeLessThan(1e-12);
  });

  it("matches segment endpoints and holds still during welds", () => {
    for (const s of tl.segs) {
      expect(maxAbsDiff(qAt(tl, s.t0 + 1e-12), s.qa)).toBeLessThan(1e-6);
      expect(maxAbsDiff(qAt(tl, s.t1), s.qb)).toBeLessThan(1e-9);
      if (s.kind === "weld") expect(maxAbsDiff(qAt(tl, (s.t0 + s.t1) / 2), s.qa)).toBe(0);
    }
  });

  it("is continuous and never exceeds joint speed limits (fine sampling)", () => {
    const dt = 1e-3;
    let prev = qAt(tl, 0);
    for (let t = dt; t <= tl.cycle_s + 1e-9; t += dt) {
      const q = qAt(tl, t);
      q.forEach((v, j) => expect(Math.abs(v - prev[j])).toBeLessThanOrEqual(model.joints[j].vmax_rad_s * dt * (1 + 1e-6) + 1e-9));
      prev = q;
    }
  });

  it("returns [] for an empty timeline", () => {
    expect(qAt({ ...tl, segs: [] }, 1)).toEqual([]);
  });
});

describe("insertWait", () => {
  const k = tl.segs.findIndex((s, i) => i > 0 && s.kind === "move" && tl.segs[i - 1].kind === "weld");
  const dur = 0.75;
  const w: Timeline = insertWait(tl, k, dur);

  it("inserts one wait segment holding the pose at the start of segment k", () => {
    expect(k).toBeGreaterThan(0);
    expect(w.segs).toHaveLength(tl.segs.length + 1);
    const ws = w.segs[k];
    expect(ws.kind).toBe("wait");
    expect(ws.t0).toBeCloseTo(tl.segs[k].t0, 12);
    expect(ws.t1 - ws.t0).toBeCloseTo(dur, 12);
    expect(ws.qa).toEqual(tl.segs[k].qa);
    expect(ws.qb).toEqual(tl.segs[k].qa);
    expect(ws.at).toBe(lastStop(tl.segs, k));
    expect(ws.at).toBe(tl.segs[k - 1].at);
  });

  it("leaves earlier segments alone and shifts later ones by exactly the wait", () => {
    for (let i = 0; i < k; i++) { expect(w.segs[i].t0).toBe(tl.segs[i].t0); expect(w.segs[i].t1).toBe(tl.segs[i].t1); }
    for (let i = k; i < tl.segs.length; i++) {
      expect(w.segs[i + 1].t0).toBeCloseTo(tl.segs[i].t0 + dur, 12);
      expect(w.segs[i + 1].t1).toBeCloseTo(tl.segs[i].t1 + dur, 12);
      expect(w.segs[i + 1].kind).toBe(tl.segs[i].kind);
    }
    expect(w.cycle_s).toBeCloseTo(tl.cycle_s + dur, 12);
    expect(w.wait_s).toBeCloseTo(dur, 12);
    expect(w.travel_s).toBe(tl.travel_s);
    expect(w.weld_s).toBe(tl.weld_s);
  });

  it("does not mutate the input timeline", () => {
    expect(tl.segs).toHaveLength(w.segs.length - 1);
    expect(tl.wait_s).toBe(0);
  });

  it("delays the motion: q(t) after the wait equals the original q(t - dur)", () => {
    const t0 = tl.segs[k].t0;
    for (let t = 0; t < t0; t += 0.05) expect(maxAbsDiff(qAt(w, t), qAt(tl, t))).toBeLessThan(1e-12);
    for (let t = t0; t <= t0 + dur; t += 0.05) expect(maxAbsDiff(qAt(w, t), tl.segs[k].qa)).toBeLessThan(1e-9);
    for (let t = t0 + dur; t <= w.cycle_s; t += 0.05) expect(maxAbsDiff(qAt(w, t), qAt(tl, t - dur))).toBeLessThan(1e-9);
  });

  it("a wait before the first segment is at HOME, and waits accumulate", () => {
    const w0 = insertWait(tl, 0, 0.5);
    expect(w0.segs[0].at).toBe("HOME");
    const w2 = insertWait(w, k + 3, 0.25);
    expect(w2.wait_s).toBeCloseTo(dur + 0.25, 12);
    expect(w2.cycle_s).toBeCloseTo(tl.cycle_s + dur + 0.25, 12);
  });
});
