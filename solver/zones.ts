// Shared-zone scheduling: prioritized planning over discretized zones (boxes stand in for swept volumes).
// 1. Sample each robot's timed trajectory every dt; a robot occupies a zone while any capsule touches it.
// 2. Priority: highest cycle time first.
// 3. Each lower-priority robot waits before the move that enters a zone until the holder has left + gap.
// 4. Interlock rows for every entry into a zone that more than one robot uses.

import { distSegmentBox, distSegmentSegment } from "./geom";
import { capsules, type PlacedRobot } from "./kin";
import { insertWait, lastStop, qAt, type Timeline } from "./timeline";
import type { Zone } from "./types";

export interface Interval { robot: string; zone: string; t0: number; t1: number; seg: number; after: string }

export interface ZoneOptions { dt_s: number; gap_s: number; maxIterations: number }
export const DEFAULT_ZONES: ZoneOptions = { dt_s: 0.05, gap_s: 0.1, maxIterations: 400 };

export interface Interlock {
  robot: string; zone: string; request_after: string; released_by: string;
  /** Wait inserted by the scheduler at this entry (0 if none). */
  wait_s: number;
  t_request_s: number;
  /** Zone ids entered by this request (grid cells when zones are discretized). */
  cells: string[];
}

/**
 * Discretized shared zones: a grid of cubes over the cell; a cube is a candidate zone when it lies
 * within reach (arm + gun + link radius) of at least two robots. Scheduling over these cubes means a
 * robot waits only when it would actually occupy the same cube as another robot.
 */
export function gridZones(robots: PlacedRobot[], size_m: number, zmax_m = 3.0): Zone[] {
  const reachOf = (r: PlacedRobot) => r.model.reach_m + Math.hypot(...r.inst.tool.tcp.p_m) + r.model.link_radii_m.base;
  const lo = [0, 1].map((k) => Math.min(...robots.map((r) => r.base.p[k] - reachOf(r))));
  const hi = [0, 1].map((k) => Math.max(...robots.map((r) => r.base.p[k] + reachOf(r))));
  const nx = Math.ceil((hi[0] - lo[0]) / size_m), ny = Math.ceil((hi[1] - lo[1]) / size_m), nz = Math.ceil(zmax_m / size_m);
  const out: Zone[] = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) {
    const min: [number, number, number] = [lo[0] + i * size_m, lo[1] + j * size_m, k * size_m];
    const max: [number, number, number] = [min[0] + size_m, min[1] + size_m, min[2] + size_m];
    const near = robots.filter((r) => {
      let d2 = 0;
      for (let a = 0; a < 3; a++) { const g = Math.max(min[a] - r.base.p[a], 0, r.base.p[a] - max[a]); d2 += g * g; }
      return Math.sqrt(d2) <= reachOf(r);
    }).length;
    if (near < 2) continue;
    const id = `G${i}_${j}_${k}`;
    const r3 = (x: number) => Math.round(x * 1e4) / 1e4;
    out.push({ id, box: { id, min_m: min.map(r3) as never, max_m: max.map(r3) as never } });
  }
  return out;
}

/** Capsule vs box with a cheap bounding-box rejection first. */
export function capsuleTouchesBox(c: { a: number[]; b: number[]; r: number }, box: Zone["box"]): boolean {
  for (let k = 0; k < 3; k++) {
    if (Math.min(c.a[k], c.b[k]) - c.r > box.max_m[k]) return false;
    if (Math.max(c.a[k], c.b[k]) + c.r < box.min_m[k]) return false;
  }
  return distSegmentBox(c.a as never, c.b as never, box) < c.r;
}

/** Occupancy intervals of one robot over all zones. */
export function occupancy(r: PlacedRobot, tl: Timeline, zones: Zone[], dt: number): Interval[] {
  const out: Interval[] = [];
  const open: (Interval | null)[] = zones.map(() => null);
  const inside = (t: number) => {
    const caps = capsules(r, qAt(tl, t));
    return zones.map((z) => caps.some((c) => capsuleTouchesBox(c, z.box)));
  };
  const segAt = (t: number) => { const i = tl.segs.findIndex((s) => t <= s.t1 + 1e-12); return i < 0 ? tl.segs.length - 1 : i; };
  const n = Math.ceil(tl.cycle_s / dt);
  for (let i = 0; i <= n; i++) {
    const t = Math.min(i * dt, tl.cycle_s);
    const ins = inside(t);
    ins.forEach((v, zi) => {
      const o = open[zi];
      if (v && !o) { const seg = segAt(t); open[zi] = { robot: tl.robot, zone: zones[zi].id, t0: t, t1: t, seg, after: lastStop(tl.segs, seg) }; }
      else if (v && o) o.t1 = t;
      else if (!v && o) { out.push(o); open[zi] = null; }
    });
  }
  open.forEach((o) => o && out.push(o));
  // widen by half a sample on each side: the true boundary crossing lies between samples
  return out.map((iv) => ({ ...iv, t0: Math.max(0, iv.t0 - dt / 2), t1: Math.min(tl.cycle_s, iv.t1 + dt / 2) }));
}

export interface ZoneResult {
  timelines: Timeline[];
  intervals: Interval[];
  interlocks: Interlock[];
  priority: string[];
  unresolved: { robot: string; zone: string; with: string; t_s: number }[];
}

export function scheduleZones(robots: PlacedRobot[], timelines: Timeline[], zones: Zone[], opt: ZoneOptions = DEFAULT_ZONES): ZoneResult {
  const byId = new Map(robots.map((r) => [r.inst.id, r]));
  const prio = [...timelines].sort((a, b) => b.cycle_s - a.cycle_s || a.robot.localeCompare(b.robot));
  const reserved: Interval[] = [];
  const done = new Map<string, Timeline>();
  const waits: { robot: string; zone: string; seg: number; dur: number; holder: Interval }[] = [];
  const unresolved: ZoneResult["unresolved"] = [];

  for (const tl0 of prio) {
    let tl = tl0;
    const r = byId.get(tl.robot)!;
    let occ = occupancy(r, tl, zones, opt.dt_s);
    const skip = new Set<string>();
    const zonesAtPose = (q: number[]) => {
      const caps = capsules(r, q);
      return zones.filter((z) => caps.some((c) => capsuleTouchesBox(c, z.box))).map((z) => z.id);
    };
    // waiting at the pose that starts segment k for `need` s is safe if none of the cells that pose
    // occupies is reserved by another robot during the wait
    const safeWait = (k: number, need: number) => {
      const t0 = tl.segs[k].t0, t1 = t0 + need;
      const cells = new Set(zonesAtPose(tl.segs[k].qa));
      return !reserved.some((x) => cells.has(x.zone) && x.t0 < t1 + opt.gap_s && t0 < x.t1 + opt.gap_s);
    };
    for (let it = 0; it < opt.maxIterations; it++) {
      // earliest own interval that conflicts with a reservation
      let hit: { mine: Interval; theirs: Interval } | null = null;
      for (const mine of occ) {
        if (skip.has(`${mine.zone}@${mine.t0.toFixed(3)}`)) continue;
        const theirs = reserved.filter((x) => x.zone === mine.zone && mine.t0 < x.t1 + opt.gap_s && x.t0 < mine.t1 + opt.gap_s)
          .sort((a, b) => b.t1 - a.t1)[0];
        if (theirs && (!hit || mine.t0 < hit.mine.t0)) hit = { mine, theirs };
      }
      if (!hit) break;
      // the wait must push the zone entry past the holder's release
      const dur = hit.theirs.t1 + opt.gap_s - hit.mine.t0;
      let k = hit.mine.seg;
      while (k > 0 && tl.segs[k].kind !== "move") k--;
      while (k > 0 && !safeWait(k, dur)) { k--; while (k > 0 && tl.segs[k].kind !== "move") k--; }
      if (dur <= 1e-9 || !safeWait(k, dur)) {
        unresolved.push({ robot: tl.robot, zone: hit.mine.zone, with: hit.theirs.robot, t_s: hit.mine.t0 });
        skip.add(`${hit.mine.zone}@${hit.mine.t0.toFixed(3)}`);
        continue;
      }
      tl = insertWait(tl, k, dur);
      waits.push({ robot: tl.robot, zone: hit.mine.zone, seg: k, dur, holder: hit.theirs });
      occ = occupancy(r, tl, zones, opt.dt_s);
      // intervals after the wait moved: forget skips, they are re-detected if still real
      skip.clear();
      for (const u of unresolved.filter((u) => u.robot === tl.robot)) unresolved.splice(unresolved.indexOf(u), 1);
    }
    reserved.push(...occ);
    done.set(tl.robot, tl);
  }

  const users = new Map<string, Set<string>>();
  for (const iv of reserved) (users.get(iv.zone) ?? users.set(iv.zone, new Set()).get(iv.zone)!).add(iv.robot);
  // one interlock per entry: a robot entering one or more shared zones in the same move
  const shared = reserved.filter((iv) => users.get(iv.zone)!.size > 1).sort((a, b) => a.t0 - b.t0 || a.robot.localeCompare(b.robot) || a.zone.localeCompare(b.zone));
  const groups = new Map<string, Interval[]>();
  for (const iv of shared) {
    const key = `${iv.robot}|${iv.after}|${iv.seg}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(iv);
  }
  const interlocks: Interlock[] = [...groups.values()].map((ivs) => {
    const iv = ivs[0];
    const zonesHere = [...new Set(ivs.map((x) => x.zone))].sort();
    const others = [...new Set(zonesHere.flatMap((z) => [...users.get(z)!]))].filter((x) => x !== iv.robot).sort();
    const w = waits.filter((x) => x.robot === iv.robot && zonesHere.includes(x.zone));
    return {
      robot: iv.robot,
      zone: zonesHere.length === 1 ? zonesHere[0] : `${zonesHere.length} shared cells`,
      request_after: iv.after,
      released_by: `${others.join(",")} clear of ${zonesHere.length === 1 ? zonesHere[0] : "those cells"}`,
      wait_s: w.filter((x) => Math.abs(x.holder.t1 + opt.gap_s - Math.min(...ivs.map((y) => y.t0))) < 1).reduce((s, x) => s + x.dur, 0),
      t_request_s: Math.min(...ivs.map((x) => x.t0)),
      cells: zonesHere,
    };
  }).sort((a, b) => a.t_request_s - b.t_request_s || a.robot.localeCompare(b.robot));

  return { timelines: timelines.map((t) => done.get(t.robot)!), intervals: reserved, interlocks, priority: prio.map((t) => t.robot), unresolved };
}

/** Any two intervals of different robots in the same zone overlapping (the check that must never fail). */
export function zoneOverlaps(intervals: Interval[]): { a: Interval; b: Interval }[] {
  const out: { a: Interval; b: Interval }[] = [];
  for (let i = 0; i < intervals.length; i++)
    for (let j = i + 1; j < intervals.length; j++) {
      const a = intervals[i], b = intervals[j];
      if (a.robot !== b.robot && a.zone === b.zone && a.t0 < b.t1 && b.t0 < a.t1) out.push({ a, b });
    }
  return out;
}

/** Minimum capsule-to-capsule surface distance between any two robots over the cycle. */
export function minRobotDistance(robots: PlacedRobot[], timelines: Timeline[], dt: number): { d_m: number; pair: string; t_s: number } {
  let best = { d_m: Infinity, pair: "", t_s: 0 };
  const T = Math.max(...timelines.map((t) => t.cycle_s));
  for (let i = 0; i <= Math.ceil(T / dt); i++) {
    const t = Math.min(i * dt, T);
    const caps = robots.map((r, k) => capsules(r, qAt(timelines[k], t)));
    for (let a = 0; a < robots.length; a++)
      for (let b = a + 1; b < robots.length; b++)
        for (const ca of caps[a]) for (const cb of caps[b]) {
          const d = distSegmentSegment(ca.a, ca.b, cb.a, cb.b) - ca.r - cb.r;
          if (d < best.d_m) best = { d_m: d, pair: `${robots[a].inst.id}-${robots[b].inst.id}`, t_s: t };
        }
  }
  return best;
}

// ---------------------------------------------------------------- exact-distance scheduling

/** evalBudget*: deterministic caps on distance evaluations (per conflict's wait search, and per call). The
 *  reference station peaks at ~210k / ~262k; when a cap is hit the conflict is recorded as unresolved, so a
 *  plan whose robots cannot be separated by waits fails the zone check loudly instead of searching for hours. */
export interface DistanceOptions { dt_s: number; safety_m: number; maxWaits: number; waitStep_s: number; maxWait_s: number; lookBack: number; evalBudgetPerConflict?: number; evalBudget?: number }
export const DEFAULT_DISTANCE: DistanceOptions = { dt_s: 0.05, safety_m: 0.05, maxWaits: 60, waitStep_s: 0.1, maxWait_s: 30, lookBack: 12, evalBudgetPerConflict: 600_000, evalBudget: 1_500_000 };

export interface DistanceWait { robot: string; other: string; at: string; t_s: number; wait_s: number }

/**
 * Prioritized planning on exact capsule distances: robots are fixed in priority order (highest cycle
 * first); each lower-priority robot inserts the shortest wait, at a pose that is itself safe, before
 * the move that would bring it within safety_m of an already-fixed robot.
 */
export function scheduleByDistance(robots: PlacedRobot[], timelines: Timeline[], opt: DistanceOptions = DEFAULT_DISTANCE) {
  const byId = new Map(robots.map((r) => [r.inst.id, r]));
  const prio = [...timelines].sort((a, b) => b.cycle_s - a.cycle_s || a.robot.localeCompare(b.robot));
  const fixed: { r: PlacedRobot; tl: Timeline }[] = [];
  const waits: DistanceWait[] = [];
  const unresolved: { robot: string; with: string; t_s: number; d_m: number }[] = [];

  let evals = 0, total = 0;
  const perConflict = opt.evalBudgetPerConflict ?? Infinity, perCall = opt.evalBudget ?? Infinity;
  const overBudget = () => evals > perConflict || total > perCall;
  const closest = (r: PlacedRobot, q: number[], t: number) => {
    evals++; total++;
    const mine = capsules(r, q);
    let best = { d: Infinity, other: "" };
    for (const f of fixed) {
      for (const cb of capsules(f.r, qAt(f.tl, t)))
        for (const ca of mine) {
          const d = distSegmentSegment(ca.a, ca.b, cb.a, cb.b) - ca.r - cb.r;
          if (d < best.d) best = { d, other: f.r.inst.id };
        }
    }
    return best;
  };
  const firstConflict = (r: PlacedRobot, tl: Timeline, from: number, to = tl.cycle_s) => {
    for (let t = from; t <= to + 1e-9; t += opt.dt_s) {
      const c = closest(r, qAt(tl, t), t);
      if (c.d < opt.safety_m) return { t, ...c };
    }
    return null;
  };

  for (const tl0 of prio) {
    const r = byId.get(tl0.robot)!;
    let tl = tl0, from = 0;
    for (let n = 0; n < opt.maxWaits; n++) {
      const c = firstConflict(r, tl, from);
      if (!c) break;
      evals = 0;
      let k = tl.segs.findIndex((s) => c.t <= s.t1 + 1e-12);
      if (k < 0) k = tl.segs.length - 1;
      let fixedIt: { tl: Timeline; k: number; w: number } | null = null;
      // wait before one of the last few moves leading into the conflict (bounded look-back)
      let movesSeen = 0;
      for (let kk = k; kk >= 0 && !fixedIt && movesSeen < opt.lookBack && !overBudget(); kk--) {
        if (tl.segs[kk].kind !== "move" && kk !== 0) continue;
        movesSeen++;
        const t0 = tl.segs[kk].t0, q = tl.segs[kk].qa;
        let safeUntil = t0 - opt.dt_s; // waiting pose verified safe up to here (incremental)
        for (let w = opt.waitStep_s; w <= opt.maxWait_s + 1e-9 && !overBudget(); w += opt.waitStep_s) {
          let safe = true;
          for (let t = safeUntil + opt.dt_s; t <= t0 + w + 1e-9; t += opt.dt_s) {
            if (closest(r, q, t).d < opt.safety_m) { safe = false; break; }
            safeUntil = t;
          }
          if (!safe) break; // longer waits at this pose only get worse; try an earlier pose
          const cand = insertWait(tl, kk, w);
          if (!firstConflict(r, cand, t0, c.t + w + 1.0)) { fixedIt = { tl: cand, k: kk, w }; break; }
        }
      }
      if (!fixedIt) {
        unresolved.push({ robot: tl.robot, with: c.other, t_s: c.t, d_m: c.d });
        if (total > perCall) break; // call budget spent: stop resolving this robot (its conflict is recorded)
        from = c.t + opt.dt_s;
        continue;
      }
      waits.push({ robot: tl.robot, other: c.other, at: fixedIt.k > 0 ? lastStop(fixedIt.tl.segs, fixedIt.k) : "HOME", t_s: fixedIt.tl.segs[fixedIt.k].t0, wait_s: fixedIt.w });
      tl = fixedIt.tl;
      from = tl.segs[fixedIt.k].t0;
    }
    fixed.push({ r, tl });
  }
  const done = new Map(fixed.map((f) => [f.tl.robot, f.tl]));
  return { timelines: timelines.map((t) => done.get(t.robot)!), waits, unresolved, priority: prio.map((t) => t.robot) };
}
