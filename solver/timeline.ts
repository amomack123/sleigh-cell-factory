// A robot's cycle as timed segments: moves (synchronized joint profiles), holds at a weld
// (settle + any gun close not hidden by the approach + squeeze/weld/hold + open), and waits for zones.

import type { PlacedRobot, Q } from "./kin";
import { planLeg, type PathCtx } from "./path";
import { armClearance } from "./reach";
import { closeExtra, sampleMove, syncMove, transfer, type Dwell, type Leg, type Move, type SpotPose, type TimingParams, type TravelOptions } from "./timing";

export type SegKind = "move" | "weld" | "wait";

export interface Seg {
  kind: SegKind;
  t0: number;
  t1: number;
  qa: Q;
  qb: Q;
  move?: Move;
  /** Destination of a move, the spot being welded, or where a wait happens ("HOME" or spot id). */
  at: string;
}

export interface Timeline {
  robot: string;
  segs: Seg[];
  order: string[];
  cycle_s: number;
  travel_s: number;
  weld_s: number;
  wait_s: number;
  retractFallbacks: string[];
  /** Legs re-routed through vias, and legs left direct because no via was clear. */
  vias: { to: string; n: number }[];
  blocked: string[];
}

export interface PlanCtx {
  robot: PlacedRobot;
  tp: TimingParams;
  topt: TravelOptions;
  poses: Map<string, SpotPose>;   // spot id -> chosen pose for this robot
  dwells: Map<string, Dwell>;
  /** When given, transfer legs that hit an obstacle are re-routed through vias (see path.ts). */
  path?: PathCtx;
}

/** Build the timeline for visiting `order` (spot ids) from HOME and back. */
export function buildTimeline(ctx: PlanCtx, order: string[]): Timeline {
  const { robot, tp, topt } = ctx;
  const home = robot.inst.home_q_rad;
  const segs: Seg[] = [];
  let t = 0, travel = 0, weld = 0;
  const fallbacks: string[] = [];
  const vias: { to: string; n: number }[] = [], blocked: string[] = [];
  let cur: { q: Q; sp: SpotPose | null } = { q: home, sp: null };
  const stops = [...order.map((id) => ctx.poses.get(id)!), null];
  for (const sp of stops) {
    const next = sp ? { q: sp.q, sp } : { q: home, sp: null };
    const tr = transfer(robot, tp, topt, cur, next);
    if (tr.retractFallback && sp) fallbacks.push(sp.spot.id);
    let approach_s = tr.approach_s;
    tr.legs.forEach((leg, li) => {
      const isApproach = sp !== null && li === tr.legs.length - 1 && tr.legs.length > 1;
      const isRetract = cur.sp !== null && li === 0 && tr.legs.length > 1;
      let legs: Leg[] = [leg];
      void isApproach; void isRetract;
      if (ctx.path) {
        const v = planLeg(robot, leg.from, leg.to, ctx.path, { a: cur.sp, b: sp });
        if (v === null) {
          blocked.push(sp ? sp.spot.id : "HOME");
          if (typeof process !== "undefined" && process.env?.CELLPLAN_DEBUG)
            console.error(`[path] ${robot.inst.id} blocked leg ${li + 1}/${tr.legs.length} into ${sp ? sp.spot.id : "HOME"} from ${cur.sp ? cur.sp.spot.id : "HOME"}; clearance from ${armClearance(robot, leg.from, ctx.path.boxes).toFixed(3)} to ${armClearance(robot, leg.to, ctx.path.boxes).toFixed(3)} m`);
        }
        else if (v.length) {
          const pts = [leg.from, ...v, leg.to];
          legs = pts.slice(1).map((q, k) => ({ from: pts[k], to: q, move: syncMove(robot.model, tp, pts[k], q) }));
          vias.push({ to: sp ? sp.spot.id : "HOME", n: v.length });
          if (tr.legs.length === 1) approach_s = legs[legs.length - 1].move.T_s;
        }
      }
      for (const lg of legs) {
        segs.push({ kind: "move", t0: t, t1: t + lg.move.T_s, qa: lg.from, qb: lg.to, move: lg.move, at: sp ? sp.spot.id : "HOME" });
        t += lg.move.T_s; travel += lg.move.T_s;
      }
    });
    if (sp) {
      const d = ctx.dwells.get(sp.spot.id)!;
      const hold = tp.settle_s + closeExtra(robot.inst.tool.close_s, approach_s, tp.settle_s) + d.dwell_s;
      segs.push({ kind: "weld", t0: t, t1: t + hold, qa: sp.q, qb: sp.q, at: sp.spot.id });
      t += hold; weld += hold;
    }
    cur = next;
  }
  return { robot: robot.inst.id, segs, order, cycle_s: t, travel_s: travel, weld_s: weld, wait_s: 0, retractFallbacks: fallbacks, vias, blocked };
}

/** Joint vector at time t. */
export function qAt(tl: Timeline, t: number): Q {
  const segs = tl.segs;
  if (!segs.length) return [];
  if (t <= segs[0].t0) return segs[0].qa;
  for (const s of segs) {
    if (t <= s.t1) return s.kind === "move" ? sampleMove(s.move!, s.qa, s.qb, t - s.t0) : s.qa;
  }
  return segs[segs.length - 1].qb;
}

/** Insert a wait of `dur` before segment k (robot holds its pose at the start of k); shift later segments. */
export function insertWait(tl: Timeline, k: number, dur: number): Timeline {
  const segs = tl.segs.map((s) => ({ ...s }));
  const at = segs[k];
  const w: Seg = { kind: "wait", t0: at.t0, t1: at.t0 + dur, qa: at.qa, qb: at.qa, at: k > 0 ? lastStop(segs, k) : "HOME" };
  for (let i = k; i < segs.length; i++) { segs[i].t0 += dur; segs[i].t1 += dur; }
  segs.splice(k, 0, w);
  return { ...tl, segs, cycle_s: tl.cycle_s + dur, wait_s: tl.wait_s + dur };
}

/** The last spot welded before segment k, or HOME. */
export function lastStop(segs: Seg[], k: number): string {
  for (let i = k - 1; i >= 0; i--) if (segs[i].kind === "weld") return segs[i].at;
  return "HOME";
}
