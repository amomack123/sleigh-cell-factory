// Path clearance: the conservative-advancement certificate must never pass a line that a dense
// brute-force sampling shows to be in collision; planned vias must each be certified clear.
import { describe, expect, it } from "vitest";
import bodyJson from "../fixtures/reference_station/body.json";
import cellJson from "../fixtures/reference_station/cell.json";
import robotJson from "../robots/fanuc_r2000ic_210f.json";
import { loadBody, loadCell, loadRobotModel } from "../solver/io";
import { placeRobot } from "../solver/kin";
import { rng } from "../solver/math";
import { pathStepClear, planLeg, sweepRadius } from "../solver/path";
import { armClearance, obstaclesOf, reach } from "../solver/reach";

const body = loadBody(structuredClone(bodyJson)).value;
const cell = loadCell(structuredClone(cellJson)).value;
const model = loadRobotModel(structuredClone(robotJson)).value;
const boxes = obstaclesOf(body, cell);
const margin = cell.clearance_margin_m;

describe("pathStepClear", () => {
  it("is sound: a certified line has no dense sample closer than the margin (300 random lines)", () => {
    const rand = rng(7);
    const r = placeRobot(cell.robots[0], model);
    const L = sweepRadius(r);
    let certified = 0;
    for (let n = 0; n < 300; n++) {
      // lines between random weld-ish poses: home perturbed, so a good share pass near the body
      const q = () => r.inst.home_q_rad.map((v, m) => v + (rand() - 0.5) * (m < 3 ? 1.6 : 2.4));
      const qa = q(), qb = q();
      const res = pathStepClear(r, qa, qb, boxes, L, margin);
      if (!res.ok) continue;
      certified++;
      for (let k = 0; k <= 200; k++) {
        const f = k / 200;
        const d = armClearance(r, qa.map((v, m) => v + (qb[m] - v) * f), boxes);
        expect(d).toBeGreaterThanOrEqual(margin - 1e-9);
      }
    }
    expect(certified).toBeGreaterThan(30);
  });

  it("rejects a line that passes through a box", () => {
    const r = placeRobot(cell.robots[0], model);
    // sweep J2 forward from home far enough that the arm reaches down into the body
    const qa = r.inst.home_q_rad, qb = qa.map((v, m) => (m === 1 ? 1.2 : m === 2 ? -1.0 : v));
    const dense = Array.from({ length: 101 }, (_, k) => armClearance(r, qa.map((v, m) => v + (qb[m] - v) * (k / 100)), boxes));
    if (Math.min(...dense) < margin) expect(pathStepClear(r, qa, qb, boxes, sweepRadius(r), margin).ok).toBe(false);
  });
});

describe("planLeg", () => {
  it("returns vias whose every leg is certified clear, between real weld poses", () => {
    const R = reach(body, cell, { [model.model_id]: model });
    const r = placeRobot(cell.robots[1], model);
    const ctx = { boxes, margin_m: margin + 0.002, cache: new Map() };
    const L = sweepRadius(r);
    const ids = R.spots.filter((_, j) => R.A[1][j]).filter((_, k) => k % 3 === 0).slice(0, 12);
    let planned = 0;
    for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) {
      const qa = R.cells[1][R.spots.indexOf(ids[a])].best!.q, qb = R.cells[1][R.spots.indexOf(ids[b])].best!.q;
      const v = planLeg(r, qa, qb, ctx);
      if (v === null) continue;
      planned++;
      const pts = [qa, ...v, qb];
      for (let k = 1; k < pts.length; k++) expect(pathStepClear(r, pts[k - 1], pts[k], boxes, L, margin).ok).toBe(true);
    }
    expect(planned).toBeGreaterThan(0);
  });
});
