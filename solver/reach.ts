// Reachability: robots x spots x psi (gun rotation about its axis) x IK branches.
// A candidate survives only if it is within joint limits, FK-exact, away from singularities and
// clear of the body boxes and fixtures by the cell margin. The best survivor per (robot, spot) is kept.

import { elbowConditioning, capsules, fkError, ik, nearestBranch, placeRobot, spotFrame, violatedJoint, wristConditioning, type PlacedRobot, type Q } from "./kin";
import { distSegmentBox } from "./geom";
import { col, compose, DEG, dist, scale, sub } from "./math";
import type { Body, Box, Cell, Pose, RobotModel, Spot, Vec3 } from "./types";

export type FailKind = "out_of_reach" | "joint_limit" | "singular" | "collision";

export interface ReachOptions {
  psiSteps: number;          // samples of psi over 360 deg
  fkTol_m: number;           // FK position tolerance
  minElbow: number;          // w = c2*|forearm| * |sin(elbow)|, m^2 (the plan's a2*a3*|sin q3|)
  minWrist: number;          // |sin q5|
  clearanceCap_m: number;    // clearances above this are scored as equal
}

export const DEFAULT_REACH: ReachOptions = {
  psiSteps: 36,
  fkTol_m: 1e-6,
  minElbow: 0.05,
  minWrist: Math.sin(5 * DEG),
  clearanceCap_m: 0.1,
};

export interface Candidate {
  q: Q;
  psi_rad: number;
  clearance_m: number;   // min over capsules/obstacles of (distance - radius)
  w: number;
  homeTime_s: number;    // max_j |q_j - home_j| / vmax_j: a time-like distance from home
}

export interface ReachCell {
  best: Candidate | null;
  fails: Record<FailKind, number>;
  /** Closest miss for each failure kind: mm for reach/collision, deg for limits, conditioning for singular. */
  closest: Partial<Record<FailKind, { value: number; detail: string }>>;
}

export interface ReachResult {
  robots: string[];
  spots: string[];
  /** A[r][s] */
  A: boolean[][];
  cells: ReachCell[][];
  unreachable: { spot: string; reason: FailKind; closest_miss_mm: number | null; detail: string }[];
  options: ReachOptions;
}

export function obstaclesOf(body: Body, cell: Cell): Box[] {
  return [...(body.obstacles ?? []), ...(cell.fixtures ?? [])];
}

/** Clearance of the arm at q: min over capsules and boxes of (segment distance - radius). Capped for speed. */
export function armClearance(r: PlacedRobot, q: Q, boxes: Box[], cap = Infinity): number {
  return armClearanceDetail(r, q, boxes, cap).clearance_m;
}

/** Same as armClearance, also naming the capsule and box that set the minimum. */
export function armClearanceDetail(r: PlacedRobot, q: Q, boxes: Box[], cap = Infinity): { clearance_m: number; link: string; box: string } {
  let best = cap, link = "", boxId = "";
  for (const c of capsules(r, q)) {
    const lo: Vec3 = [Math.min(c.a[0], c.b[0]), Math.min(c.a[1], c.b[1]), Math.min(c.a[2], c.b[2])];
    const hi: Vec3 = [Math.max(c.a[0], c.b[0]), Math.max(c.a[1], c.b[1]), Math.max(c.a[2], c.b[2])];
    for (const b of boxes) {
      // AABB-to-AABB gap is a lower bound on the segment-box distance: skip exact work when it cannot win
      let g2 = 0;
      for (let k = 0; k < 3; k++) {
        const g = Math.max(b.min_m[k] - hi[k], 0, lo[k] - b.max_m[k]);
        g2 += g * g;
      }
      if (Math.sqrt(g2) - c.r >= best) continue;
      const d = distSegmentBox(c.a, c.b, b) - c.r;
      if (d < best) { best = d; link = c.name; boxId = b.id; }
    }
  }
  return { clearance_m: best, link, box: boxId };
}

/** How far (m) the wrist centre for this TCP target lies outside the arm's spherical shell. */
function reachMiss(r: PlacedRobot, target: Pose): number {
  const k = r.model.kinematics;
  const flangeB = compose(r.baseInv, compose(target, r.toolInv));
  const wc = sub(flangeB.p, scale(col(flangeB.R, 2), k.c4_m));
  const fore = Math.hypot(k.a2_m, k.c3_m);
  const th = Math.atan2(wc[1], wc[0]);
  let miss = Infinity;
  for (const sgn of [1, -1]) {
    const sh: Vec3 = [sgn * k.a1_m * Math.cos(th), sgn * k.a1_m * Math.sin(th), k.c1_m];
    const d = dist(wc, sh);
    miss = Math.min(miss, Math.max(d - (k.c2_m + fore), Math.abs(k.c2_m - fore) - d));
  }
  return Math.max(0, miss);
}

/** Strict ordering of candidates: clearance (capped) desc, then time from home asc, then w desc. */
export function better(a: Candidate, b: Candidate, cap: number): boolean {
  const ca = Math.min(a.clearance_m, cap), cb = Math.min(b.clearance_m, cap);
  if (Math.abs(ca - cb) > 1e-9) return ca > cb;
  if (Math.abs(a.homeTime_s - b.homeTime_s) > 1e-9) return a.homeTime_s < b.homeTime_s;
  return a.w > b.w + 1e-12;
}

export function reachOne(
  r: PlacedRobot, spot: Spot, boxes: Box[], margin_m: number, opt: ReachOptions = DEFAULT_REACH,
): ReachCell {
  const model = r.model;
  const home = r.inst.home_q_rad;
  const fails: Record<FailKind, number> = { out_of_reach: 0, joint_limit: 0, singular: 0, collision: 0 };
  const closest: ReachCell["closest"] = {};
  const note = (k: FailKind, value: number, detail: string) => {
    const c = closest[k];
    if (!c || value < c.value) closest[k] = { value, detail };
  };
  let best: Candidate | null = null;

  for (let i = 0; i < opt.psiSteps; i++) {
    const psi = (2 * Math.PI * i) / opt.psiSteps;
    const target = spotFrame(spot.p_m, spot.n, psi);
    const sols = ik(r, target);
    if (sols.length < 8) {
      fails.out_of_reach += 8 - sols.length;
      if (sols.length === 0) {
        const m = reachMiss(r, target) * 1000;
        note("out_of_reach", m, `wrist centre ${m.toFixed(0)} mm outside the arm's workspace`);
      }
    }
    for (const raw of sols) {
      const q = nearestBranch(model, raw, home);
      const vj = violatedJoint(model, q);
      if (vj >= 0) {
        fails.joint_limit++;
        const j = model.joints[vj];
        const over = Math.max(j.min_rad - q[vj], q[vj] - j.max_rad) / DEG;
        note("joint_limit", over, `${j.name} outside its limits by ${over.toFixed(1)} deg`);
        continue;
      }
      if (fkError(r, q, target).pos_m > opt.fkTol_m) { fails.out_of_reach++; continue; }
      const w = elbowConditioning(model.kinematics, q);
      const ws = wristConditioning(q);
      if (w < opt.minElbow || ws < opt.minWrist) {
        fails.singular++;
        const short = Math.max(opt.minElbow - w, opt.minWrist - ws);
        note("singular", short, w < opt.minElbow ? `elbow near stretched singularity (w=${w.toFixed(3)})` : `wrist near singularity (|sin J5|=${ws.toFixed(3)})`);
        continue;
      }
      const cd = armClearanceDetail(r, q, boxes, opt.clearanceCap_m + margin_m);
      const clearance = cd.clearance_m;
      if (clearance < margin_m) {
        fails.collision++;
        const short = (margin_m - clearance) * 1000;
        note("collision", short, `${cd.link} vs ${cd.box}: ${short.toFixed(0)} mm short of the ${(margin_m * 1000).toFixed(0)} mm clearance margin`);
        continue;
      }
      const homeTime = Math.max(...q.map((v, j) => Math.abs(v - home[j]) / model.joints[j].vmax_rad_s));
      const cand: Candidate = { q, psi_rad: psi, clearance_m: clearance, w, homeTime_s: homeTime };
      if (!best || better(cand, best, opt.clearanceCap_m + margin_m)) best = cand;
    }
  }
  return { best, fails, closest };
}

export function reach(
  body: Body, cell: Cell, models: Record<string, RobotModel>, opt: ReachOptions = DEFAULT_REACH,
): ReachResult {
  const boxes = obstaclesOf(body, cell);
  const placed = cell.robots.map((ri) => {
    const m = models[ri.model];
    if (!m) throw new Error(`robot ${ri.id}: unknown model "${ri.model}"`);
    return placeRobot(ri, m);
  });
  const cells = placed.map((r) => body.spots.map((s) => reachOne(r, s, boxes, cell.clearance_margin_m, opt)));
  const A = cells.map((row) => row.map((c) => c.best !== null));

  const unreachable: ReachResult["unreachable"] = [];
  body.spots.forEach((s, si) => {
    if (A.some((row) => row[si])) return;
    // reason: the furthest filter stage any candidate reached across all robots (a spot that some
    // gun angle can reach but only outside joint limits is a joint-limit problem, not a reach problem)
    const reason = (["collision", "singular", "joint_limit", "out_of_reach"] as FailKind[])
      .find((k) => cells.some((row) => row[si].fails[k] > 0)) ?? "out_of_reach";
    let bestMiss: { value: number; detail: string; robot: string } | null = null;
    cells.forEach((row, ri) => {
      const c = row[si].closest[reason];
      if (c && (!bestMiss || c.value < bestMiss.value)) bestMiss = { ...c, robot: placed[ri].inst.id };
    });
    const bm = bestMiss as { value: number; detail: string; robot: string } | null;
    const mm = reason === "out_of_reach" || reason === "collision" ? (bm ? bm.value : null) : null;
    unreachable.push({
      spot: s.id,
      reason,
      closest_miss_mm: mm,
      detail: bm ? `${bm.robot}: ${bm.detail}` : reason,
    });
  });

  return { robots: placed.map((p) => p.inst.id), spots: body.spots.map((s) => s.id), A, cells, unreachable, options: opt };
}
