import { describe, expect, it } from "vitest";
import robotJson from "../robots/fanuc_r2000ic_210f.json";
import { distPointBox, distSegmentBox, distSegmentSegment } from "../solver/geom";
import { loadRobotModel } from "../solver/io";
import { fkError, placeRobot, spotFrame, withinLimits } from "../solver/kin";
import { add, rng, scale, sub, norm } from "../solver/math";
import { armClearance, reach } from "../solver/reach";
import type { Body, Box, Cell, RobotInstance, Vec3 } from "../solver/types";

const model = loadRobotModel(structuredClone(robotJson)).value;
const models = { [model.model_id]: model };

const rv = (r: () => number, s = 2): Vec3 => [(r() - 0.5) * 2 * s, (r() - 0.5) * 2 * s, (r() - 0.5) * 2 * s];
function randBox(r: () => number): Box {
  const c = rv(r, 1), h: Vec3 = [0.05 + r(), 0.002 + r() * 0.5, 0.05 + r()];
  return { id: "b", min_m: sub(c, h), max_m: add(c, h) };
}

describe("geometry", () => {
  it("segment-box distance matches dense sampling (never larger, within 1e-6 of the sampled min)", () => {
    const r = rng(3);
    for (let i = 0; i < 500; i++) {
      const a = rv(r), b = rv(r), box = randBox(r);
      let brute = Infinity;
      for (let k = 0; k <= 20000; k++) brute = Math.min(brute, distPointBox(add(a, scale(sub(b, a), k / 20000)), box));
      const d = distSegmentBox(a, b, box);
      expect(d).toBeLessThanOrEqual(brute + 1e-9);
      expect(brute - d).toBeLessThan(norm(sub(b, a)) / 20000 + 1e-6);
    }
  });

  it("detects a segment piercing a 2 mm plate that 8 samples would miss", () => {
    const plate: Box = { id: "floor", min_m: [-1, -1, 0.999], max_m: [1, 1, 1.001] };
    expect(distSegmentBox([0.03, 0, 0.5], [0.03, 0, 1.5], plate)).toBe(0);
    expect(distSegmentBox([0, 0, 1.2], [0.5, 0, 1.3], plate)).toBeCloseTo(0.199, 9);
  });

  it("segment-segment distance matches dense sampling", () => {
    const r = rng(9);
    for (let i = 0; i < 120; i++) {
      const p1 = rv(r), q1 = rv(r), p2 = rv(r), q2 = rv(r);
      let brute = Infinity;
      for (let a = 0; a <= 200; a++)
        for (let b = 0; b <= 200; b++) {
          const x = add(p1, scale(sub(q1, p1), a / 200)), y = add(p2, scale(sub(q2, p2), b / 200));
          brute = Math.min(brute, norm(sub(x, y)));
        }
      const d = distSegmentSegment(p1, q1, p2, q2);
      expect(d).toBeLessThanOrEqual(brute + 1e-9);
      expect(brute - d).toBeLessThan(0.06);
    }
    // parallel and degenerate cases
    expect(distSegmentSegment([0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0])).toBeCloseTo(1, 12);
    expect(distSegmentSegment([0, 0, 0], [0, 0, 0], [2, 0, 0], [2, 0, 0])).toBeCloseTo(2, 12);
  });
});

// one robot at the origin; ASSUMED servo C-gun: TCP 0.45 m from the flange (0.25 m standoff along the
// approach axis, 0.375 m out along the flange axis), approach axis at 90 deg to the flange axis
const R1: RobotInstance = {
  id: "R1", model: model.model_id,
  base: { p_m: [0, 0, 0], rpy_rad: [0, 0, 0] },
  home_q_rad: [0, 0, 0, 0, -Math.PI / 2, 0],
  tool: { id: "gun", tcp: { p_m: [0.25, 0, 0.375], rpy_rad: [0, Math.PI / 2, 0] }, radius_m: 0.12, throat_m: 0.15, close_s: 0.15, open_s: 0.1 },
};
const stack = [{ thickness_mm: 1, material: "DC04" }, { thickness_mm: 1, material: "DC04" }];
const cellOf = (fixtures: Box[] = []): Cell => ({
  schema_version: 1, cell_id: "t", takt_s: 52, transfer_s: 10, utilization_target: 0.85,
  clearance_margin_m: 0.02, robots: [R1], fixtures,
});

describe("reach", () => {
  const plate: Box = { id: "plate", min_m: [1.0, -0.6, 0.798], max_m: [2.2, 0.6, 0.8] };
  const body: Body = {
    schema_version: 1, body_id: "t", obstacles: [plate],
    spots: [
      { id: "TOP", p_m: [1.6, 0.0, 0.8], n: [0, 0, 1], sheet_stack: stack },        // weld from above: reachable
      { id: "FAR", p_m: [4.5, 0.0, 0.8], n: [0, 0, 1], sheet_stack: stack },        // beyond reach
      { id: "UNDER", p_m: [1.6, 0.0, 0.798], n: [0, 0, -1], sheet_stack: stack },   // gun from below, robot above the plate's level
    ],
  };
  const pillar: Box = { id: "pillar", min_m: [1.5, -1.5, 0.0], max_m: [1.7, 1.5, 0.79] };
  const res = reach(body, cellOf([pillar]), models);

  it("reaches the top spot, and the chosen solution re-verifies independently", () => {
    expect(res.A[0]).toEqual([true, false, false]);
    const best = res.cells[0][0].best!;
    const rob = placeRobot(R1, model);
    const target = spotFrame(body.spots[0].p_m, body.spots[0].n, best.psi_rad);
    expect(fkError(rob, best.q, target).pos_m).toBeLessThan(1e-6);
    expect(withinLimits(model, best.q)).toBe(true);
    expect(armClearance(rob, best.q, [plate, pillar])).toBeGreaterThanOrEqual(0.02);
  });

  it("reports FAR as out of reach with a closest miss in mm", () => {
    const u = res.unreachable.find((x) => x.spot === "FAR")!;
    expect(u.reason).toBe("out_of_reach");
    // wrist centre must sit ~4.5 m out vs ~2.67 m of arm from the shoulder: roughly 1.5 m short
    expect(u.closest_miss_mm!).toBeGreaterThan(1000);
    expect(u.closest_miss_mm!).toBeLessThan(2200);
  });

  it("reports UNDER as unreachable for a reason other than reach, with detail", () => {
    const u = res.unreachable.find((x) => x.spot === "UNDER")!;
    expect(u.reason).not.toBe("out_of_reach");
    expect(u.detail).toMatch(/^R1: /);
  });

  it("a surviving candidate never violates any filter (random spots, brute re-check)", () => {
    const r = rng(11);
    const spots = Array.from({ length: 25 }, (_, i) => {
      const n = [r() - 0.5, r() - 0.5, r()] as Vec3;
      const l = norm(n);
      return { id: `S${i}`, p_m: [0.8 + r() * 1.6, (r() - 0.5) * 2, 0.2 + r() * 1.4] as Vec3, n: scale(n, 1 / l), sheet_stack: stack };
    });
    const b2: Body = { schema_version: 1, body_id: "rand", obstacles: [plate], spots };
    const out = reach(b2, cellOf(), models, { psiSteps: 12, fkTol_m: 1e-6, minElbow: 0.05, minWrist: 0.087, clearanceCap_m: 0.1 });
    const rob = placeRobot(R1, model);
    let reachable = 0;
    spots.forEach((s, i) => {
      const c = out.cells[0][i];
      if (!c.best) { expect(out.unreachable.map((u) => u.spot)).toContain(s.id); return; }
      reachable++;
      expect(fkError(rob, c.best.q, spotFrame(s.p_m, s.n, c.best.psi_rad)).pos_m).toBeLessThan(1e-6);
      expect(withinLimits(model, c.best.q)).toBe(true);
      expect(armClearance(rob, c.best.q, [plate])).toBeGreaterThanOrEqual(0.02 - 1e-12);
    });
    expect(reachable).toBeGreaterThan(5);
  });
});
