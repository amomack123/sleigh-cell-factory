// Time parameterization: synchronized per-joint trapezoidal profiles (standing in for TOPP-RA and
// the controller's proprietary motion planner), a per-stop settle overhead calibrated against
// FANUC's published spot-to-spot figure, retract/approach moves, and the weld dwell model.

import { ik, nearestBranch, spotFrame, withinLimits, type PlacedRobot, type Q } from "./kin";
import { add, DEG, scale } from "./math";
import type { Cell, RobotModel, Spot, Vec3 } from "./types";

// ---------------------------------------------------------------- single joint

/** Time for one joint to move |d| rad from rest to rest with speed v and acceleration a. */
export function jointTime(d: number, v: number, a: number): number {
  const x = Math.abs(d);
  if (x === 0) return 0;
  return x <= (v * v) / a ? 2 * Math.sqrt(x / a) : x / v + v / a;
}

export interface TimingParams {
  /** Time to reach full speed from rest; a_max_j = vmax_j / t_acc. */
  t_acc_s: number;
  /** Per-stop overhead (servo settle / fine positioning), added once per arrival at a weld spot. */
  settle_s: number;
}

export function timingOf(model: RobotModel): TimingParams {
  const t = model.timing;
  if (!t || !(t.t_acc_s > 0) || !(t.settle_s >= 0)) throw new Error(`robot model ${model.model_id}: missing timing {t_acc_s, settle_s}`);
  return t;
}

export const amax = (model: RobotModel, tp: TimingParams) => model.joints.map((j) => j.vmax_rad_s / tp.t_acc_s);

// ---------------------------------------------------------------- synchronized move

export interface Move {
  T_s: number;
  /** Acceleration phase duration shared by every joint. */
  ta_s: number;
  /** Peak speed / acceleration per joint after synchronization. */
  vpeak: number[];
  apeak: number[];
}

/**
 * Point-to-point joint move: the slowest joint sets the duration, every other joint is scaled to
 * the same profile shape (same accel phase, same total time) so all joints start and stop together.
 */
export function syncMove(model: RobotModel, tp: TimingParams, qa: Q, qb: Q): Move {
  const A = amax(model, tp);
  const d = qa.map((v, i) => Math.abs(qb[i] - v));
  let lead = 0, T = 0;
  d.forEach((x, i) => {
    const t = jointTime(x, model.joints[i].vmax_rad_s, A[i]);
    if (t > T) { T = t; lead = i; }
  });
  if (T === 0) return { T_s: 0, ta_s: 0, vpeak: d.map(() => 0), apeak: d.map(() => 0) };
  const vL = model.joints[lead].vmax_rad_s, aL = A[lead], xL = d[lead];
  const ta = xL <= (vL * vL) / aL ? T / 2 : vL / aL;
  // trapezoid with accel time ta and total T covers x = v * (T - ta)
  const vpeak = d.map((x) => x / (T - ta));
  const apeak = vpeak.map((v) => v / ta);
  return { T_s: T, ta_s: ta, vpeak, apeak };
}

/** Joint position at time t along a synchronized move (for waypoints and sampling). */
export function sampleMove(m: Move, qa: Q, qb: Q, t: number): Q {
  const { T_s: T, ta_s: ta } = m;
  if (T === 0) return [...qa];
  const tt = Math.min(Math.max(t, 0), T);
  // normalized distance s(t) in [0, 1] for a symmetric trapezoid with accel time ta
  const vn = 1 / (T - ta), an = vn / ta;
  let s: number;
  if (tt < ta) s = 0.5 * an * tt * tt;
  else if (tt <= T - ta) s = 0.5 * an * ta * ta + vn * (tt - ta);
  else { const r = T - tt; s = 1 - 0.5 * an * r * r; }
  return qa.map((v, i) => v + (qb[i] - v) * s);
}

// ---------------------------------------------------------------- spot-to-spot with retract

export interface SpotPose { spot: Spot; q: Q; psi_rad: number }

export interface TravelOptions {
  retract_m: number;
  /** Consecutive spots closer than this with normals within sameSeamAngle are welded without retract. */
  sameSeam_m: number;
  sameSeamAngle_rad: number;
}

export const travelOptions = (cell: Cell): TravelOptions => ({
  retract_m: cell.retract_m ?? 0.05,
  sameSeam_m: 0.1,
  sameSeamAngle_rad: 15 * DEG,
});

/** IK at p + h*n on the branch nearest q; null if that pose is not reachable within limits. */
export function retractQ(r: PlacedRobot, sp: SpotPose, h: number): Q | null {
  const p: Vec3 = add(sp.spot.p_m, scale(sp.spot.n, h));
  const sols = ik(r, spotFrame(p, sp.spot.n, sp.psi_rad))
    .map((q) => nearestBranch(r.model, q, sp.q))
    .filter((q) => withinLimits(r.model, q));
  if (sols.length === 0) return null;
  const gap = (q: Q) => Math.max(...q.map((v, i) => Math.abs(v - sp.q[i]) / r.model.joints[i].vmax_rad_s));
  return sols.reduce((a, b) => (gap(b) < gap(a) ? b : a));
}

export interface Leg { from: Q; to: Q; move: Move }
export interface Transfer {
  legs: Leg[];
  /** Motion time + one settle at the arrival spot. */
  T_s: number;
  /** Duration of the final approach leg (the servo gun closes during it). */
  approach_s: number;
  retracted: boolean;
  /** True if a retract pose was unreachable and the move went direct (flagged in checks). */
  retractFallback: boolean;
}

/** Move between two spot poses (either may be HOME: pass spot=null). */
export function transfer(
  r: PlacedRobot, tp: TimingParams, opt: TravelOptions,
  a: { q: Q; sp: SpotPose | null }, b: { q: Q; sp: SpotPose | null },
): Transfer {
  const model = r.model;
  const sameSeam = !!(a.sp && b.sp) && (() => {
    const pa = a.sp!.spot.p_m, pb = b.sp!.spot.p_m, na = a.sp!.spot.n, nb = b.sp!.spot.n;
    const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
    const cosang = na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2];
    return d <= opt.sameSeam_m && cosang >= Math.cos(opt.sameSeamAngle_rad);
  })();

  const pts: Q[] = [a.q];
  let fallback = false;
  if (!sameSeam && opt.retract_m > 0) {
    if (a.sp) { const ra = retractCached(r, a.sp, opt.retract_m); if (ra) pts.push(ra); else fallback = true; }
    if (b.sp) { const rb = retractCached(r, b.sp, opt.retract_m); if (rb) pts.push(rb); else fallback = true; }
  }
  pts.push(b.q);
  const legs: Leg[] = [];
  for (let i = 0; i + 1 < pts.length; i++) legs.push({ from: pts[i], to: pts[i + 1], move: syncMove(model, tp, pts[i], pts[i + 1]) });
  const motion = legs.reduce((s, l) => s + l.move.T_s, 0);
  const settle = b.sp ? tp.settle_s : 0; // no fine-positioning stop needed when returning home
  return {
    legs,
    T_s: motion + settle,
    approach_s: legs[legs.length - 1].move.T_s,
    retracted: pts.length > 2,
    retractFallback: fallback,
  };
}

// ---------------------------------------------------------------- weld dwell

export interface Dwell {
  squeeze_cycles: number; weld_cycles: number; hold_cycles: number; mains_hz: number;
  /** squeeze + weld + hold at mains frequency, + gun open. Gun close is handled by closeExtra. */
  dwell_s: number;
  source: "plant_schedule" | "rule_of_thumb" | "mixed";
}

/**
 * Default rule of thumb (labelled): squeeze 4 cycles (servo gun), weld 10 cycles per mm of the
 * thinnest sheet, hold 4 cycles. Any field in the plant's weld_schedule overrides it.
 */
export function dwell(spot: Spot, cell: Cell, open_s: number): Dwell {
  const thin = Math.min(...spot.sheet_stack.map((l) => l.thickness_mm));
  const rule = { squeeze_cycles: 4, weld_cycles: Math.ceil(10 * thin - 1e-9), hold_cycles: 4 };
  const ws = spot.weld_schedule ?? {};
  const pick = (k: keyof typeof rule) => (typeof ws[k] === "number" ? (ws[k] as number) : rule[k]);
  const squeeze = pick("squeeze_cycles"), weld = pick("weld_cycles"), hold = pick("hold_cycles");
  const hz = ws.mains_hz ?? cell.mains_hz ?? 60;
  const given = (["squeeze_cycles", "weld_cycles", "hold_cycles"] as const).filter((k) => typeof ws[k] === "number").length;
  return {
    squeeze_cycles: squeeze, weld_cycles: weld, hold_cycles: hold, mains_hz: hz,
    dwell_s: (squeeze + weld + hold) / hz + open_s,
    source: given === 3 ? "plant_schedule" : given === 0 ? "rule_of_thumb" : "mixed",
  };
}

/**
 * Servo gun closes while the robot approaches and settles; only the part that does not fit in
 * (approach motion + settle) adds time. Settle and close are therefore never both counted in full.
 */
export const closeExtra = (close_s: number, approach_s: number, settle_s = 0) => Math.max(0, close_s - approach_s - settle_s);

/**
 * Time from leaving the previous pose to the gun opening at this spot. Each component counted once:
 *   motion (all legs) + settle + close not hidden by approach+settle + squeeze/weld/hold + open.
 */
export function arrivalCost(t: Transfer, d: Dwell | null, close_s: number, settle_s: number): number {
  if (!d) return t.T_s; // returning home: motion only
  return t.T_s + closeExtra(close_s, t.approach_s, settle_s) + d.dwell_s;
}

// retract poses depend only on (robot, spot pose): cache them
const retractCache = new WeakMap<SpotPose, Map<number, Q | null>>();
function retractCached(r: PlacedRobot, sp: SpotPose, h: number): Q | null {
  let m = retractCache.get(sp);
  if (!m) { m = new Map(); retractCache.set(sp, m); }
  if (!m.has(h)) m.set(h, retractQ(r, sp, h));
  return m.get(h)!;
}

// ---------------------------------------------------------------- calibration

/**
 * FANUC's published benchmark for the R-2000iC: 0.412 s spot-to-spot at 50 mm pitch over 10 points
 * (0.493 s for the R-2000iB). Reproduce it as: 10 spots on a straight seam, welded from above,
 * consecutive moves direct (same seam), mean of the 9 moves including one settle each.
 */
export const FANUC_BENCHMARK = { pitch_m: 0.05, points: 10, move_s: 0.412 };

export function benchmarkSeam(r: PlacedRobot, start: SpotPose, dir: Vec3): SpotPose[] {
  const out: SpotPose[] = [start];
  for (let i = 1; i < FANUC_BENCHMARK.points; i++) {
    const prev = out[i - 1];
    const spot: Spot = { ...start.spot, id: `B${i}`, p_m: add(start.spot.p_m, scale(dir, FANUC_BENCHMARK.pitch_m * i)) };
    const sols = ik(r, spotFrame(spot.p_m, spot.n, start.psi_rad))
      .map((q) => nearestBranch(r.model, q, prev.q))
      .filter((q) => withinLimits(r.model, q));
    if (!sols.length) throw new Error("benchmark seam leaves the workspace");
    const gap = (q: Q) => Math.max(...q.map((v, j) => Math.abs(v - prev.q[j])));
    out.push({ spot, q: sols.reduce((a, b) => (gap(b) < gap(a) ? b : a)), psi_rad: start.psi_rad });
  }
  return out;
}

/** Mean motion-only time (no settle) of the benchmark moves for a given t_acc. */
export function benchmarkMotion(r: PlacedRobot, seam: SpotPose[], t_acc_s: number): number {
  const tp = { t_acc_s, settle_s: 0 };
  let s = 0;
  for (let i = 1; i < seam.length; i++) s += syncMove(r.model, tp, seam[i - 1].q, seam[i].q).T_s;
  return s / (seam.length - 1);
}

/** Settle overhead that makes the benchmark mean equal FANUC's 0.412 s at the given t_acc. */
export function calibrateSettle(r: PlacedRobot, seam: SpotPose[], t_acc_s: number): number {
  return FANUC_BENCHMARK.move_s - benchmarkMotion(r, seam, t_acc_s);
}
