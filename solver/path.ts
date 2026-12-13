// Collision-free transfers. A synchronized joint move follows the straight line qa -> qb in joint
// space, so a path is a list of joint vias. Clearance along a line is certified by conservative
// advancement; a colliding leg is replaced by up to two vias blended toward the home pose.
// SIMPLIFICATION: a fixed family of vias, not a general sampling planner; a leg with no clear via
// is kept direct and the path-clearance check fails loudly.

import { ik, nearestBranch, spotFrame, withinLimits, type PlacedRobot, type Q } from "./kin";
import { DEG } from "./math";
import { armClearance } from "./reach";
import { retractQ, type SpotPose } from "./timing";
import type { Box, Vec3 } from "./types";

/** Bound on how far any point of the arm or gun moves per radian of the largest joint change. */
export function sweepRadius(r: PlacedRobot): number {
  return r.model.reach_m + Math.hypot(...r.inst.tool.tcp.p_m);
}

/**
 * Conservative advancement: at a point with clearance d, no link point moves more than L*dq, so the
 * arm stays clear for dq < (d - margin) / L. Step by that much; if the allowed step falls below
 * 0.1 deg the line is not certified. Linear in steps taken.
 */
export function pathStepClear(r: PlacedRobot, qa: Q, qb: Q, boxes: Box[], L: number, margin: number): { ok: boolean; min: number } {
  const total = Math.max(...qa.map((v, m) => Math.abs(qb[m] - v)));
  if (total === 0) return { ok: true, min: armClearance(r, qa, boxes, 0.5) };
  let min = Infinity, f = 0;
  const minStep = 0.1 * DEG;
  while (true) {
    const q = qa.map((v, m) => v + (qb[m] - v) * f);
    const d = armClearance(r, q, boxes, margin + L * total + 0.05);
    min = Math.min(min, d);
    if (f >= 1) return { ok: true, min };
    const step = (d - margin) / L;
    if (step < minStep) {
      min = Math.min(min, armClearance(r, qb, boxes, 0.5));
      return { ok: false, min };
    }
    f = Math.min(1, f + step / total);
  }
}

export interface PathCtx {
  boxes: Box[];
  /** Planning margin, m: the cell clearance margin plus a small allowance for 1e-4 rounding. */
  margin_m: number;
  cache: Map<string, Q[] | null>;
}

const lerp = (a: Q, b: Q, f: number): Q => a.map((v, m) => v + (b[m] - v) * f);

/** The spot's gun orientation re-solved at p + n*h + u*s, u = horizontal unit toward the robot base. */
export function escapeQ(r: PlacedRobot, sp: SpotPose, h: number, s: number): Q | null {
  const p = sp.spot.p_m, n = sp.spot.n, b = r.base.p;
  const ux = b[0] - p[0], uy = b[1] - p[1], ul = Math.hypot(ux, uy) || 1;
  const t: Vec3 = [p[0] + n[0] * h + (ux / ul) * s, p[1] + n[1] * h + (uy / ul) * s, p[2] + n[2] * h];
  const sols = ik(r, spotFrame(t, n, sp.psi_rad)).map((q) => nearestBranch(r.model, q, sp.q)).filter((q) => withinLimits(r.model, q));
  if (!sols.length) return null;
  const gap = (q: Q) => Math.max(...q.map((v, i) => Math.abs(v - sp.q[i])));
  return sols.reduce((a, c) => (gap(c) < gap(a) ? c : a));
}

/**
 * Vias for the line qa -> qb (empty = direct is clear), or null when no candidate is clear.
 * Candidates, nearest first for blend 0.25, 0.5, 0.75, 1: the midpoint blended toward home; both ends
 * blended toward home; both ends folded in place (J2, J3, J5 toward home); fold, home, unfold; then the
 * end spots re-solved 0.15 / 0.3 / 0.5 m out along their normals (direct, then via home).
 */
export function planLeg(r: PlacedRobot, qa: Q, qb: Q, ctx: PathCtx, ends: { a?: SpotPose | null; b?: SpotPose | null } = {}): Q[] | null {
  const key = qa.map((v) => v.toFixed(5)).join(",") + "|" + qb.map((v) => v.toFixed(5)).join(",");
  const hit = ctx.cache.get(key);
  if (hit !== undefined) return hit;
  const L = sweepRadius(r);
  const clear = (a: Q, b: Q) => pathStepClear(r, a, b, ctx.boxes, L, ctx.margin_m).ok;
  const home = r.inst.home_q_rad;
  let out: Q[] | null = null;
  if (clear(qa, qb)) out = [];
  else {
    const mid = lerp(qa, qb, 0.5);
    // fold in place: arm joints (J2, J3, J5) toward home, base and wrist roll kept
    const fold = (q: Q, f: number): Q => q.map((v, m) => (m === 1 || m === 2 || m === 4 ? v + (home[m] - v) * f : v));
    const tries: Q[][] = [];
    for (const f of [0.25, 0.5, 0.75, 1]) {
      tries.push([lerp(mid, home, f)]);
      tries.push([lerp(qa, home, f), lerp(qb, home, f)]);
      tries.push([fold(qa, f), fold(qb, f)]);
    }
    for (const f of [0.5, 1]) tries.push([fold(qa, f), home, fold(qb, f)]);
    // Cartesian pull-out: re-solve each end spot further out along its normal, then cross
    for (const h of [0.15, 0.3, 0.5]) {
      const pa = ends.a ? retractQ(r, ends.a, h) : null, pb = ends.b ? retractQ(r, ends.b, h) : null;
      if (!pa && !pb) continue;
      const v = [pa, pb].filter((q): q is Q => q !== null);
      tries.push(v);
      tries.push([...(pa ? [pa] : []), home, ...(pb ? [pb] : [])]);
    }
    for (const v of tries) {
      const pts = [qa, ...v, qb];
      if (pts.slice(1).every((q, k) => clear(pts[k], q))) { out = v; break; }
    }
  }
  ctx.cache.set(key, out);
  return out;
}

