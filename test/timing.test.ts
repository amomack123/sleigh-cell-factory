import { describe, expect, it } from "vitest";
import robotJson from "../robots/fanuc_r2000ic_210f.json";
import { loadRobotModel } from "../solver/io";
import { fk, placeRobot, withinLimits } from "../solver/kin";
import { dist, rng } from "../solver/math";
import { reachOne } from "../solver/reach";
import {
  amax, arrivalCost, benchmarkMotion, benchmarkSeam, calibrateSettle, closeExtra, dwell, FANUC_BENCHMARK, jointTime,
  sampleMove, syncMove, timingOf, transfer, travelOptions, type SpotPose,
} from "../solver/timing";
import type { Cell, RobotInstance, Spot } from "../solver/types";

const model = loadRobotModel(structuredClone(robotJson)).value;
const tp = timingOf(model);

// ASSUMED default servo C-gun: TCP 0.45 m from flange, approach axis at 90 deg (same as the reference station)
const R1: RobotInstance = {
  id: "R1", model: model.model_id,
  base: { p_m: [0, 0, 0], rpy_rad: [0, 0, 0] },
  home_q_rad: [0, 0, 0, 0, -Math.PI / 2, 0],
  tool: { id: "gun", tcp: { p_m: [0.25, 0, 0.375], rpy_rad: [0, Math.PI / 2, 0] }, radius_m: 0.12, throat_m: 0.15, close_s: 0.15, open_s: 0.1 },
};
const rob = placeRobot(R1, model);
const stack = (...t: number[]) => t.map((thickness_mm) => ({ thickness_mm, material: "DC04" }));
const cell: Cell = {
  schema_version: 1, cell_id: "t", takt_s: 52, transfer_s: 10, utilization_target: 0.85,
  clearance_margin_m: 0.02, robots: [R1],
};

describe("joint profile", () => {
  it("uses the triangle formula below v^2/a and the trapezoid above, continuous at the switch", () => {
    expect(jointTime(0.5, 2, 4)).toBeCloseTo(2 * Math.sqrt(0.5 / 4), 12);    // triangle (0.5 < 1)
    expect(jointTime(3, 2, 4)).toBeCloseTo(3 / 2 + 2 / 4, 12);               // trapezoid
    expect(jointTime(1 - 1e-12, 2, 4)).toBeCloseTo(jointTime(1 + 1e-12, 2, 4), 9);
    expect(jointTime(-3, 2, 4)).toBe(jointTime(3, 2, 4));
    expect(jointTime(0, 2, 4)).toBe(0);
  });

  it("synchronized moves: all joints finish together and never exceed speed or acceleration limits", () => {
    const r = rng(5);
    const A = amax(model, tp);
    for (let i = 0; i < 2000; i++) {
      const qa = model.joints.map((j) => j.min_rad / 2 + (j.max_rad - j.min_rad) / 2 * r());
      const qb = model.joints.map((j) => j.min_rad / 2 + (j.max_rad - j.min_rad) / 2 * r());
      const m = syncMove(model, tp, qa, qb);
      // the move takes exactly as long as the slowest joint on its own
      const slowest = Math.max(...qa.map((v, k) => jointTime(qb[k] - v, model.joints[k].vmax_rad_s, A[k])));
      expect(m.T_s).toBeCloseTo(slowest, 12);
      m.vpeak.forEach((v, k) => expect(v).toBeLessThanOrEqual(model.joints[k].vmax_rad_s * (1 + 1e-9)));
      m.apeak.forEach((a, k) => expect(a).toBeLessThanOrEqual(A[k] * (1 + 1e-9)));
      // sampled endpoints and finite-difference peak speed agree with the profile
      expect(sampleMove(m, qa, qb, 0)).toEqual(qa);
      sampleMove(m, qa, qb, m.T_s).forEach((v, k) => expect(v).toBeCloseTo(qb[k], 12));
      const mid = m.T_s / 2, h = 1e-6;
      const a1 = sampleMove(m, qa, qb, mid - h), b1 = sampleMove(m, qa, qb, mid + h);
      a1.forEach((v, k) => expect(Math.abs(b1[k] - v) / (2 * h)).toBeCloseTo(m.vpeak[k], 4));
    }
  });
});

describe("calibration against FANUC's published spot-to-spot time", () => {
  const spot: Spot = { id: "B0", p_m: [1.8, -0.225, 0.8], n: [0, 0, 1], sheet_stack: stack(1, 1) };
  const best = reachOne(rob, spot, [], 0.02).best!;
  const seam = benchmarkSeam(rob, { spot, q: best.q, psi_rad: best.psi_rad }, [0, 1, 0]);

  it("the benchmark seam really is 10 points at 50 mm pitch", () => {
    expect(seam).toHaveLength(10);
    for (let i = 1; i < seam.length; i++)
      expect(dist(fk(rob, seam[i].q).tip.p, fk(rob, seam[i - 1].q).tip.p)).toBeCloseTo(0.05, 9);
  });

  it("a 50 mm spot-to-spot move takes ~0.41 s with the stored robot timing", () => {
    const mean = benchmarkMotion(rob, seam, tp.t_acc_s) + tp.settle_s;
    expect(Math.abs(mean - FANUC_BENCHMARK.move_s)).toBeLessThan(0.005);
    expect(Math.abs(calibrateSettle(rob, seam, tp.t_acc_s) - tp.settle_s)).toBeLessThan(0.001);
  });

  it("large moves stay plausible: 90 deg on J1 takes ~1.05 s of motion", () => {
    const m = syncMove(model, tp, [0, 0, 0, 0, -1, 0], [Math.PI / 2, 0, 0, 0, -1, 0]);
    expect(m.T_s).toBeCloseTo(90 / 120 + tp.t_acc_s, 9);
  });
});

describe("transfers", () => {
  const top = (id: string, x: number, y: number): SpotPose => {
    const s: Spot = { id, p_m: [x, y, 0.8], n: [0, 0, 1], sheet_stack: stack(1, 1) };
    const b = reachOne(rob, s, [], 0.02).best!;
    return { spot: s, q: b.q, psi_rad: b.psi_rad };
  };
  const opt = travelOptions(cell);

  it("goes direct along a seam and retracts 50 mm between seams", () => {
    const a = top("A", 1.8, 0), b = top("B", 1.8, 0.045), c = top("C", 1.4, 0.6);
    const ab = transfer(rob, tp, opt, { q: a.q, sp: a }, { q: b.q, sp: b });
    expect(ab.legs).toHaveLength(1);
    expect(ab.retracted).toBe(false);
    const ac = transfer(rob, tp, opt, { q: a.q, sp: a }, { q: c.q, sp: c });
    expect(ac.legs).toHaveLength(3);
    expect(ac.retractFallback).toBe(false);
    const lift = fk(rob, ac.legs[0].to).tip.p;
    expect(lift[2] - 0.8).toBeCloseTo(0.05, 9);
    for (const l of ac.legs) expect(withinLimits(model, l.to)).toBe(true);
    expect(ac.T_s).toBeCloseTo(ac.legs.reduce((s, l) => s + l.move.T_s, 0) + tp.settle_s, 12);
    expect(ac.approach_s).toBe(ac.legs[2].move.T_s);
  });

  it("returning home adds no settle", () => {
    const a = top("A", 1.8, 0);
    const t = transfer(rob, tp, opt, { q: a.q, sp: a }, { q: R1.home_q_rad, sp: null });
    expect(t.T_s).toBeCloseTo(t.legs.reduce((s, l) => s + l.move.T_s, 0), 12);
  });
});

describe("weld dwell", () => {
  it("rule of thumb at 60 Hz: two 1.0 mm sheets = 4 + 10 + 4 = 18 cycles = 0.30 s, plus gun open", () => {
    const d = dwell({ id: "S", p_m: [0, 0, 0], n: [0, 0, 1], sheet_stack: stack(1, 1) }, cell, 0.1);
    expect([d.squeeze_cycles, d.weld_cycles, d.hold_cycles, d.mains_hz]).toEqual([4, 10, 4, 60]);
    expect(d.dwell_s).toBeCloseTo(0.3 + 0.1, 12);
    expect(d.source).toBe("rule_of_thumb");
  });
  it("uses the thinnest sheet, and the cell's mains frequency", () => {
    const d = dwell({ id: "S", p_m: [0, 0, 0], n: [0, 0, 1], sheet_stack: stack(1.5, 0.7, 2.0) }, { ...cell, mains_hz: 50 }, 0);
    expect(d.weld_cycles).toBe(7);
    expect(d.dwell_s).toBeCloseTo(15 / 50, 12);
  });
  it("the plant's weld schedule wins over the rule of thumb", () => {
    const s: Spot = { id: "S", p_m: [0, 0, 0], n: [0, 0, 1], sheet_stack: stack(1, 1), weld_schedule: { squeeze_cycles: 6, weld_cycles: 14, hold_cycles: 5 } };
    const d = dwell(s, cell, 0.1);
    expect(d.source).toBe("plant_schedule");
    expect(d.dwell_s).toBeCloseTo(25 / 60 + 0.1, 12);
    expect(dwell({ ...s, weld_schedule: { weld_cycles: 14 } }, cell, 0).source).toBe("mixed");
  });
  it("gun close overlaps approach and settle: never double-counted with settle", () => {
    expect(closeExtra(0.15, 0.4)).toBe(0);
    expect(closeExtra(0.15, 0.1)).toBeCloseTo(0.05, 12);
    expect(closeExtra(0.15, 0.1, 0.2953)).toBe(0); // settle alone covers the close
    expect(closeExtra(0.5, 0.1, 0.3)).toBeCloseTo(0.1, 12);
  });

  it("arrival cost counts each component exactly once", () => {
    const s: Spot = { id: "S", p_m: [0, 0, 0], n: [0, 0, 1], sheet_stack: stack(1, 1) };
    const d = dwell(s, cell, 0.1);
    const t = { legs: [], T_s: 0.12 + 0.2953, approach_s: 0.12, retracted: false, retractFallback: false };
    // motion 0.12 + settle 0.2953 + close hidden (0.15 < 0.12 + 0.2953) + 18 cycles @60 Hz + open 0.1
    expect(arrivalCost(t, d, 0.15, 0.2953)).toBeCloseTo(0.12 + 0.2953 + 0 + 0.3 + 0.1, 12);
    expect(arrivalCost(t, null, 0.15, 0.2953)).toBeCloseTo(0.4153, 12);
  });
});
