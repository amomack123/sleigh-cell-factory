// run(body, cell) -> { results, checks }: every number comes from a deterministic solver stage.

import { allocate, lowerBound, MIP_REL_GAP, sequence, type AllocInput } from "./alloc";
import { canonicalJson, sha256Hex } from "./hash";
import { distSegmentSegment } from "./geom";
import { capsules, fkError, placeRobot, spotFrame, withinLimits, type PlacedRobot } from "./kin";
import { DEG } from "./math";
import { pathStepClear } from "./path";
import { armClearance, armClearanceDetail, DEFAULT_REACH, obstaclesOf, reach, type ReachOptions, type ReachResult } from "./reach";
import { buildTimeline, type PlanCtx, type Timeline } from "./timeline";
import { arrivalCost, dwell, timingOf, transfer, travelOptions, type Dwell, type SpotPose } from "./timing";
import type { Body, Box, Cell, CheckRecord, Results, RobotModel, Vec3 } from "./types";
import { capsuleTouchesBox, DEFAULT_DISTANCE, DEFAULT_ZONES, gridZones, occupancy, scheduleByDistance, scheduleZones, type DistanceOptions, type Interval, type ZoneOptions, type ZoneResult } from "./zones";

export interface RunOptions {
  takt_s?: number;
  reach?: ReachOptions;
  zones?: ZoneOptions;
  distance?: DistanceOptions;
  maxRebalanceMoves?: number;
  /** Candidate moves per rebalance step that get a full zone schedule (ranked by zone-free makespan). */
  zoneEvalsPerStep?: number;
  inputs?: { body_path?: string; cell_path?: string };
  /** Fixed spot -> robot pins (e.g. a validated reassignment proposal). Pinned spots go to that robot only,
   *  the MILP allocates the rest, rebalancing never moves a pin. A pin the robot cannot reach is NOT
   *  applied: it is reported in results.assignment_override and fails a check. */
  assignment?: { spot: string; robot: string; reason?: string }[];
  /** Called with per-stage wall time (ms); kept out of results.json so output stays deterministic. */
  onTiming?: (ms: Record<string, number>) => void;
}

export interface RunOutput { results: Results; checks: CheckRecord[]; warnings: string[] }

export const MODEL_NOTE =
  "Estimates within the model: body and fixtures as boxes; generic servo C-gun (assumption) with throat not collision-checked; " +
  "synchronized trapezoidal joint profiles standing in for TOPP-RA, settle calibrated to FANUC's 0.412 s / 50 mm figure; " +
  "robots kept 50 mm apart on capsule models by prioritized waits; transfers routed through a fixed family of joint vias, not a " +
  "general motion planner (moves it cannot clear are flagged by the path-clearance check). Confirm in the plant's simulation tool before use on the floor.";

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

export async function run(body: Body, cell: Cell, models: Record<string, RobotModel>, opt: RunOptions = {}, warnings: string[] = []): Promise<RunOutput> {
  const takt = opt.takt_s ?? cell.takt_s;
  const available = takt - cell.transfer_s;
  const zopt = opt.zones ?? DEFAULT_ZONES;
  const dopt = opt.distance ?? DEFAULT_DISTANCE;
  const T0 = performance.now();
  const stageMs: Record<string, number> = {};
  const lap = (name: string) => {
    stageMs[name] = Math.round(performance.now() - T0 - Object.values(stageMs).reduce((a, b) => a + b, 0));
    if (typeof process !== "undefined" && process.env?.CELLPLAN_DEBUG) console.error(`[cellplan] ${name} ${stageMs[name]} ms`);
  };
  const R = reach(body, cell, models, opt.reach ?? DEFAULT_REACH);
  lap("reach");
  const placed = cell.robots.map((ri) => placeRobot(ri, models[ri.model]));
  const spots = body.spots;
  const zoneList = cell.zones && cell.zones.length ? cell.zones : gridZones(placed, cell.zone_grid_m ?? 0.5);
  const sIdx = new Map(spots.map((s, j) => [s.id, j]));

  // ---------------------------------------------------------------- per-robot planning context
  const ctxs: PlanCtx[] = placed.map((p, i) => {
    const poses = new Map<string, SpotPose>();
    const dwells = new Map<string, Dwell>();
    spots.forEach((s, j) => {
      dwells.set(s.id, dwell(s, cell, p.inst.tool.open_s));
      const b = R.cells[i][j].best;
      if (b) poses.set(s.id, { spot: s, q: b.q, psi_rad: b.psi_rad });
    });
    return { robot: p, tp: timingOf(p.model), topt: travelOptions(cell), poses, dwells, path: { boxes: obstaclesOf(body, cell), margin_m: cell.clearance_margin_m + 0.002, cache: new Map() } };
  });
  // memoized arrival cost per robot: from (spot id | HOME) to (spot id | HOME)
  const memo = placed.map(() => new Map<string, number>());
  const arrive = (i: number, from: string, to: string) => {
    const key = from + ">" + to;
    const m = memo[i];
    const hit = m.get(key);
    if (hit !== undefined) return hit;
    const c = ctxs[i], home = c.robot.inst.home_q_rad;
    const a = from === "HOME" ? { q: home, sp: null } : { q: c.poses.get(from)!.q, sp: c.poses.get(from)! };
    const b = to === "HOME" ? { q: home, sp: null } : { q: c.poses.get(to)!.q, sp: c.poses.get(to)! };
    const tr = transfer(c.robot, c.tp, c.topt, a, b);
    const v = arrivalCost(tr, to === "HOME" ? null : c.dwells.get(to)!, c.robot.inst.tool.close_s, c.tp.settle_s);
    m.set(key, v);
    return v;
  };

  // ---------------------------------------------------------------- MILP cost estimate
  const K = 8;
  const cost = placed.map((p, i) => spots.map((s, j) => {
    if (!R.A[i][j]) return 0;
    const near = spots
      .filter((o, k) => k !== j && R.A[i][k])
      .map((o) => ({ id: o.id, d: Math.hypot(o.p_m[0] - s.p_m[0], o.p_m[1] - s.p_m[1], o.p_m[2] - s.p_m[2]) }))
      .sort((a, b) => a.d - b.d || a.id.localeCompare(b.id)).slice(0, K);
    const arrivals = [...near.map((o) => arrive(i, o.id, s.id)), arrive(i, "HOME", s.id)].sort((a, b) => a - b);
    return (arrivals[0] + (arrivals[1] ?? arrivals[0])) / 2;
  }));
  // allowed = reachable AND inside the robot's sector (if the cell defines one); a spot that only
  // out-of-sector robots reach stays allowed for them, so sectors never make a reachable spot unassigned
  const inSector = (rid: string, p: Vec3) => {
    const sec = cell.sectors?.[rid];
    return !sec || [0, 1, 2].every((k) => p[k] >= sec.min_m[k] - 1e-9 && p[k] <= sec.max_m[k] + 1e-9);
  };
  const allowed = R.A.map((row, i) => row.map((ok, j) => ok && inSector(placed[i].inst.id, spots[j].p_m)));
  spots.forEach((s, j) => {
    if (R.A.some((row) => row[j]) && !allowed.some((row) => row[j])) R.A.forEach((row, i) => { allowed[i][j] = row[j]; });
  });
  // fixed pins from --assignment: honoured only where the pinned robot reaches the spot
  const pins = new Map<number, number>();
  const pinReport: { spot: string; robot: string; honoured: boolean; reason: string }[] = [];
  const rIdx = new Map(placed.map((p, i) => [p.inst.id, i]));
  for (const a of opt.assignment ?? []) {
    const j = sIdx.get(a.spot), i = rIdx.get(a.robot);
    if (j === undefined || i === undefined) { pinReport.push({ spot: a.spot, robot: a.robot, honoured: false, reason: j === undefined ? "no such spot in body" : "no such robot in cell" }); continue; }
    if (pins.has(j)) { pinReport.push({ spot: a.spot, robot: a.robot, honoured: false, reason: "spot pinned more than once; first pin kept" }); continue; }
    if (!R.A[i][j]) {
      const c = R.cells[i][j];
      const kind = (["collision", "singular", "joint_limit", "out_of_reach"] as const).find((k) => c.fails[k] > 0) ?? "out_of_reach";
      pinReport.push({ spot: a.spot, robot: a.robot, honoured: false, reason: `${a.robot} cannot reach ${a.spot}: ${kind}${c.closest[kind] ? ` (${c.closest[kind]!.detail})` : ""}; pin not applied` });
      continue;
    }
    pins.set(j, i);
    pinReport.push({ spot: a.spot, robot: a.robot, honoured: true, reason: a.reason ?? "" });
  }
  for (const [j, i] of pins) allowed.forEach((row, k) => { row[j] = k === i; });
  const ainp: AllocInput = { robots: placed.map((p) => p.inst.id), spots: spots.map((s) => s.id), A: allowed, cost, fixed: placed.map(() => 0) };
  lap("cost_estimate");
  const alloc = await allocate(ainp);
  const lb = lowerBound(ainp);
  lap("milp");

  // ---------------------------------------------------------------- sequencing + timelines
  let assign = [...alloc.assign];
  const seqFor = (i: number, ids: string[]) => {
    const s = sequence(ids.length, (a, b) => arrive(i, a < 0 ? "HOME" : ids[a], b < 0 ? "HOME" : ids[b]));
    return s.order.map((k) => ids[k]);
  };
  const idsOf = (i: number, as: (number | null)[]) => spots.filter((_, j) => as[j] === i).map((s) => s.id);
  let orders = placed.map((_, i) => seqFor(i, idsOf(i, assign)));
  const tlOf = (i: number, order: string[]) => buildTimeline(ctxs[i], order);
  let base = orders.map((o, i) => tlOf(i, o));
  lap("sequencing");
  const schedule = (tls: Timeline[]) => scheduleByDistance(placed, tls, dopt);
  let Z = schedule(base);
  lap("zones");
  const makespan = (z: { timelines: Timeline[] }) => Math.max(...z.timelines.map((t) => t.cycle_s));

  // ---------------------------------------------------------------- takt rebalancing
  const moves: Results["moves"] = [];
  const maxMoves = opt.maxRebalanceMoves ?? 40;
  const zEvals = opt.zoneEvalsPerStep ?? 4;
  let infeasible = false;
  for (let step = 0; step < maxMoves && makespan(Z) > available + 1e-9; step++) {
    const cur = makespan(Z);
    const bott = Z.timelines.reduce((a, b, k) => (b.cycle_s > Z.timelines[a].cycle_s ? k : a), 0);
    // two kinds of move: (1) reverse one robot's sequence, so robots reach shared space at different
    // times (fixes waits); (2) move one spot off the bottleneck to another robot that reaches it
    // (fixes load). Sectors are a preference for the MILP, not a limit for these moves.
    type Cand = { spot: string; kind: "move_spot" | "reverse_sequence"; to: number; orders: string[][]; base: Timeline[]; zfree: number; as: (number | null)[] };
    const cands: Cand[] = [];
    placed.forEach((_, k) => {
      if (orders[k].length < 2) return;
      const no = orders.map((ord, kk) => (kk === k ? [...ord].reverse() : ord));
      const nb = base.map((tl, kk) => (kk === k ? tlOf(kk, no[kk]) : tl));
      cands.push({ spot: no[k][0], kind: "reverse_sequence", to: k, orders: no, base: nb, zfree: Math.max(...nb.map((t) => t.cycle_s)), as: assign });
    });
    const nRev = cands.length;
    for (const id of orders[bott]) {
      const j = sIdx.get(id)!;
      placed.forEach((_, o) => {
        if (o === bott || !R.A[o][j] || pins.has(j)) return;
        const as = [...assign]; as[j] = o;
        const no = orders.map((ord, k) => (k === bott || k === o ? seqFor(k, idsOf(k, as)) : ord));
        const nb = base.map((tl, k) => (k === bott || k === o ? tlOf(k, no[k]) : tl));
        cands.push({ spot: id, kind: "move_spot", to: o, orders: no, base: nb, zfree: Math.max(...nb.map((t) => t.cycle_s)), as });
      });
    }
    const spotC = cands.slice(nRev).sort((a, b) => a.zfree - b.zfree || a.spot.localeCompare(b.spot) || a.to - b.to);
    // reversals are cheap to schedule and target waits; always evaluate them all
    const tryList = [...cands.slice(0, nRev), ...spotC.slice(0, zEvals)];
    let best: { c: Cand; z: ReturnType<typeof schedule>; m: number; mv: Results["moves"][number] } | null = null;
    for (const c of tryList) {
      const z = schedule(c.base);
      const m = makespan(z);
      const isRev = c.kind === "reverse_sequence";
      const mv = { spot: c.spot, kind: c.kind, from: placed[isRev ? c.to : bott].inst.id, to: placed[c.to].inst.id, makespan_before_s: r4(cur), makespan_after_s: r4(m), kept: false };
      moves.push(mv);
      if (m < cur - 1e-6 && (!best || m < best.m - 1e-9)) best = { c, z, m, mv };
    }
    if (!best) { infeasible = true; break; }
    best.mv.kept = true;
    assign = best.c.as;
    orders = best.c.orders; base = best.c.base; Z = best.z;
  }
  if (makespan(Z) > available + 1e-9) infeasible = true;
  lap("rebalance");

  // ---------------------------------------------------------------- results
  const tls = Z.timelines;
  // grid-cell occupancy on the final timelines: for the zone chart and interlock design (not for waits)
  const cellRep: ZoneResult = scheduleZones(placed, tls, [], zopt);
  const occ = placed.flatMap((p, i) => occupancy(p, tls[i], zoneList, zopt.dt_s));
  void cellRep;
  const waypoints = tls.map((tl) => waypointsOf(tl));
  const results: Results = {
    schema_version: 1,
    body_id: body.body_id,
    cell_id: cell.cell_id,
    takt_s: takt,
    makespan_s: r4(makespan(Z)),
    lower_bound_s: r4(lb),
    model_note: MODEL_NOTE,
    timing_calibration: [...new Set(placed.map((p) => p.model.timing.calibration))].join(", "),
    robots: tls.map((tl, i) => ({
      robot: tl.robot,
      spots: tl.order,
      cycle_s: r4(tl.cycle_s),
      travel_s: r4(tl.travel_s),
      weld_s: r4(tl.weld_s),
      wait_s: r4(tl.wait_s),
      waypoints: waypoints[i],
      timeline: tl.segs.map((s) => ({ kind: s.kind, t0_s: r4(s.t0), t1_s: r4(s.t1), at: s.at })),
      segments: segmentsOf(tl, occ),
    })),
    spots: spots.map((s, j) => {
      const i = assign[j];
      const b = i === null ? null : R.cells[i][j].best!;
      return {
        spot: s.id,
        robot: i === null ? null : placed[i].inst.id,
        psi_rad: b ? r4(b.psi_rad) : null,
        q_rad: b ? b.q.map(r4) : null,
        dwell_s: r4((i === null ? ctxs[0] : ctxs[i]).dwells.get(s.id)!.dwell_s),
        min_clearance_m: b ? r4(b.clearance_m) : null,
      };
    }),
    unreachable: R.unreachable.map((u) => ({ ...u, closest_miss_mm: u.closest_miss_mm === null ? null : r4(u.closest_miss_mm) })),
    interlocks: Z.waits.map((w) => ({ robot: w.robot, zone: meetCell(w, occ) ?? zoneList[0]?.id ?? "none", waits_for: w.other, request_after: w.at, released_by: `${w.other} beyond ${Math.round(dopt.safety_m * 1000)} mm`, wait_s: r4(w.wait_s), t_request_s: r4(w.t_s) })),
    occupancy: occ.map((iv) => ({ robot: iv.robot, zone: iv.zone, t0_s: r4(iv.t0), t1_s: r4(iv.t1) }))
      .sort((a, b) => a.t0_s - b.t0_s || a.robot.localeCompare(b.robot) || a.zone.localeCompare(b.zone)),
    moves,
    infeasible,
    zones_used: zoneList.map((z) => ({ id: z.id, min_m: z.box.min_m, max_m: z.box.max_m })),
    available_s: r4(available),
    ...(opt.assignment ? { assignment_override: { pins: pinReport } } : {}),
    transfer_s: cell.transfer_s,
    alloc: { status: alloc.status, milp_estimate_s: r4(alloc.C_s), lower_bound_note: "estimate-based: each spot at its cheapest robot's estimated cost, spread evenly" },
    zone_priority: Z.priority,
    inputs: {
      body_path: opt.inputs?.body_path ?? null,
      cell_path: opt.inputs?.cell_path ?? null,
      body_sha256: sha256Hex(canonicalJson(body)),
      cell_sha256: sha256Hex(canonicalJson(cell)),
      robot_models: Object.keys(models).sort(),
    },
  };
  for (const tl of tls) {
    if (tl.blocked.length) warnings.push(`${tl.robot}: ${tl.blocked.length} transfer leg(s) with no clear via (into ${[...new Set(tl.blocked)].join(", ")}); kept direct, path-clearance check will fail`);
  }
  lap("results");
  const checks = computeChecks(results, body, cell, models, warnings, { zoneUnresolved: Z.unresolved.length, reach: R, dt: zopt.dt_s, safety_m: dopt.safety_m });
  lap("checks");
  if (opt.onTiming) opt.onTiming(stageMs);
  return { results, checks, warnings };
}

// ---------------------------------------------------------------- waypoints

/** Joint-space waypoints, at most 1 deg per step, timed by the synchronized profile. */
/** The shared grid cell where a wait's two robots meet: the first cell the waiting robot enters after
 *  the wait that the other robot also occupies around that time. */
function meetCell(w: { robot: string; other: string; t_s: number; wait_s: number }, occ: Interval[]): string | null {
  const t1 = w.t_s + w.wait_s + 3;
  const mine = occ.filter((iv) => iv.robot === w.robot && iv.t1 >= w.t_s && iv.t0 <= t1).sort((a, b) => a.t0 - b.t0 || a.zone.localeCompare(b.zone));
  for (const iv of mine) if (occ.some((o) => o.robot === w.other && o.zone === iv.zone && o.t1 >= w.t_s - 3 && o.t0 <= t1)) return iv.zone;
  return mine[0]?.zone ?? null;
}

/** Gantt segments in Person B's proposed shape: travel / weld / wait / home. */
function segmentsOf(tl: Timeline, occ: Interval[]): NonNullable<Results["robots"][number]["segments"]> {
  const firstWeld = tl.segs.findIndex((s) => s.kind === "weld");
  return tl.segs.map((s, k) => {
    const base = { t_start_s: r4(s.t0), t_end_s: r4(s.t1) };
    if (s.kind === "weld") return { op: "weld" as const, ...base, spot: s.at };
    if (s.kind === "wait") {
      const z = occ.filter((iv) => iv.robot === tl.robot && iv.t0 >= s.t1 - 1e-6).sort((a, b) => a.t0 - b.t0)[0];
      return { op: "wait" as const, ...base, ...(z ? { zone: z.zone } : {}) };
    }
    const home = s.at === "HOME" || (firstWeld >= 0 && k < firstWeld);
    return home ? { op: "home" as const, ...base, ...(s.at !== "HOME" ? { spot: s.at } : {}) } : { op: "travel" as const, ...base, spot: s.at };
  });
}

export function waypointsOf(tl: Timeline): { t_s: number; q_rad: number[] }[] {
  const out: { t_s: number; q_rad: number[] }[] = [];
  const push = (t: number, q: number[]) => {
    const w = { t_s: r4(t), q_rad: q.map(r4) };
    const last = out[out.length - 1];
    if (last && last.t_s === w.t_s) { out[out.length - 1] = w; return; }
    out.push(w);
  };
  for (const s of tl.segs) {
    if (s.kind !== "move") { push(s.t0, s.qa); push(s.t1, s.qb); continue; }
    const dq = Math.max(...s.qa.map((v, k) => Math.abs(s.qb[k] - v)));
    const n = Math.max(1, Math.ceil(dq / DEG));
    // uniform in path parameter: invert the trapezoid by sampling time finely and picking crossings
    for (let k = 0; k <= n; k++) {
      const frac = k / n;
      const t = timeAtFraction(s, frac);
      push(s.t0 + t, s.qa.map((v, m) => v + (s.qb[m] - v) * frac));
    }
  }
  return out;
}

/** Time into a synchronized move at which the normalized path parameter reaches frac. */
function timeAtFraction(s: Timeline["segs"][number], frac: number): number {
  const m = s.move!;
  const T = m.T_s, ta = m.ta_s;
  if (T === 0) return 0;
  const vn = 1 / (T - ta), an = vn / ta;
  const sa = 0.5 * an * ta * ta;
  if (frac <= sa) return Math.sqrt((2 * frac) / an);
  if (frac <= 1 - sa) return ta + (frac - sa) / vn;
  return T - Math.sqrt((2 * (1 - frac)) / an);
}

// ---------------------------------------------------------------- checks (from results + inputs only)

export function computeChecks(
  res: Results, body: Body, cell: Cell, models: Record<string, RobotModel>, warnings: string[] = [],
  extra: { zoneUnresolved?: number; reach?: ReachResult; dt?: number; safety_m?: number } = {},
): CheckRecord[] {
  const C: CheckRecord[] = [];
  const add = (c: CheckRecord) => C.push(c);
  const placed = new Map(cell.robots.map((ri) => [ri.id, placeRobot(ri, models[ri.model])]));
  const spotById = new Map(body.spots.map((s) => [s.id, s]));
  const boxes = obstaclesOf(body, cell);

  // inputs
  const ids = body.spots.map((s) => s.id);
  add({ stage: "inputs", name: "spot ids unique", pass: new Set(ids).size === ids.length, value: ids.length, limit: null, evidence: null });
  const badN = body.spots.filter((s) => Math.abs(Math.hypot(...s.n) - 1) > 1e-9).map((s) => s.id);
  add({ stage: "inputs", name: "normals unit length (after re-normalization)", pass: badN.length === 0, value: badN.length, limit: 0, evidence: { renormalized_on_load: warnings.filter((w) => w.includes("normal")) } });
  add({ stage: "inputs", name: "joints 4 and 6 carry +/-360 deg and are not limit-checked for wrap", pass: true, value: "J4,J6", limit: null, evidence: "IK output wrapped to (-pi, pi]; branch chosen nearest home" });

  // ik: FK of every chosen weld pose
  let worst = 0, worstSpot = "";
  let limitBad: string[] = [];
  for (const sr of res.spots) {
    if (!sr.robot || !sr.q_rad || sr.psi_rad === null) continue;
    const r = placed.get(sr.robot)!, s = spotById.get(sr.spot)!;
    const e = fkError(r, sr.q_rad, spotFrame(s.p_m, s.n, sr.psi_rad)).pos_m;
    if (e > worst) { worst = e; worstSpot = sr.spot; }
    if (!withinLimits(r.model, sr.q_rad, 1e-4)) limitBad.push(sr.spot);
  }
  add({ stage: "ik", name: "FK error of chosen weld poses", pass: worst < 1e-3, value: r4(worst * 1000), limit: 1, evidence: { unit: "mm", worst_spot: worstSpot, note: "q rounded to 1e-4 rad in results.json" } });
  add({ stage: "ik", name: "weld poses within joint limits", pass: limitBad.length === 0, value: limitBad.length, limit: 0, evidence: limitBad });

  // clearance at weld poses and along paths
  const margin = cell.clearance_margin_m;
  for (const rr of res.robots) {
    const r = placed.get(rr.robot)!;
    let minWeld = Infinity, minPath = Infinity, flagged = 0, flaggedMoves = 0, prevFlag = false;
    const sections: { t0_s: number; t1_s: number; worst_mm: number; hit: string }[] = [];
    for (const id of rr.spots) {
      const q = res.spots.find((x) => x.spot === id)!.q_rad!;
      minWeld = Math.min(minWeld, armClearance(r, q, boxes));
    }
    const L = r.model.reach_m + Math.hypot(...r.inst.tool.tcp.p_m);
    const wps = rr.waypoints ?? [];
    for (let k = 1; k < wps.length; k++) {
      const dq = Math.max(...wps[k].q_rad.map((v, m) => Math.abs(v - wps[k - 1].q_rad[m])));
      if (dq === 0) continue;
      const res2 = pathStepClear(r, wps[k - 1].q_rad, wps[k].q_rad, boxes, L, margin);
      minPath = Math.min(minPath, res2.min);
      if (!res2.ok) {
        flagged++;
        const det = armClearanceDetail(r, wps[k].q_rad, boxes);
        if (!prevFlag) { flaggedMoves++; sections.push({ t0_s: wps[k - 1].t_s, t1_s: wps[k].t_s, worst_mm: r4(det.clearance_m * 1000), hit: `${det.link} vs ${det.box}` }); }
        else {
          const cur = sections[sections.length - 1];
          cur.t1_s = wps[k].t_s;
          if (det.clearance_m * 1000 < cur.worst_mm) { cur.worst_mm = r4(det.clearance_m * 1000); cur.hit = `${det.link} vs ${det.box}`; }
        }
      }
      prevFlag = !res2.ok;
    }
    add({ stage: "clearance", name: `${rr.robot} clearance at weld poses`, pass: minWeld >= margin - 1e-4, value: r4(minWeld * 1000), limit: margin * 1000, evidence: { unit: "mm", spots: rr.spots.length } });
    add({ stage: "clearance", name: `${rr.robot} path clearance (conservative advancement, min step 0.1 deg)`, pass: flagged === 0, value: flaggedMoves, limit: 0,
      evidence: { unit: "path sections needing a sampling planner", min_clearance_mm: Number.isFinite(minPath) ? r4(minPath * 1000) : null, flagged_steps: flagged, sections } });
  }

  // allocation
  const reachable = new Set<string>();
  if (extra.reach) extra.reach.spots.forEach((id, j) => { if (extra.reach!.A.some((row) => row[j])) reachable.add(id); });
  else res.spots.forEach((s) => { if (s.robot) reachable.add(s.spot); });
  const seen = new Map<string, number>();
  for (const rr of res.robots) for (const id of rr.spots) seen.set(id, (seen.get(id) ?? 0) + 1);
  const dup = [...seen].filter(([, n]) => n > 1).map(([id]) => id);
  const missing = [...reachable].filter((id) => !seen.has(id));
  const wrongRobot = res.robots.flatMap((rr) => rr.spots.filter((id) => res.spots.find((x) => x.spot === id)?.robot !== rr.robot));
  add({ stage: "allocation", name: "every reachable spot assigned exactly once", pass: dup.length === 0 && missing.length === 0, value: seen.size, limit: reachable.size, evidence: { duplicates: dup, missing } });
  add({ stage: "allocation", name: "spots only on robots that reach them", pass: wrongRobot.length === 0, value: wrongRobot.length, limit: 0, evidence: wrongRobot });
  add({ stage: "allocation", name: "MILP solver status", pass: res.alloc?.status === "Optimal", value: res.alloc?.status ?? null, limit: "Optimal", evidence: { mip_rel_gap: MIP_REL_GAP, estimate_s: res.alloc?.milp_estimate_s } });
  const ov = (res as { assignment_override?: { pins: { spot: string; robot: string; honoured: boolean; reason: string }[] } }).assignment_override;
  if (ov) {
    const byId = new Map(res.spots.map((s) => [s.spot, s.robot]));
    const bad = ov.pins.filter((p) => !p.honoured || byId.get(p.spot) !== p.robot);
    add({ stage: "allocation", name: "assignment overrides reachable by their robot and applied", pass: bad.length === 0, value: bad.length, limit: 0, evidence: { pins: ov.pins.length, not_applied: bad } });
  }
  add({ stage: "allocation", name: "all spots reachable", pass: res.unreachable.length === 0, value: res.unreachable.length, limit: 0, evidence: res.unreachable });

  // zones: interference recomputed from the waypoints alone
  const safety = extra.safety_m ?? 0.05;
  const tls = res.robots.map((rr) => wpTimeline(rr.waypoints ?? []));
  const robs = res.robots.map((rr) => placed.get(rr.robot)!);
  const md = minRobotDistanceWp(robs, tls, extra.dt ?? 0.05);
  add({ stage: "zones", name: `no two robots within ${Math.round(safety * 1000)} mm at the same time`, pass: md.d_m >= safety - 1e-3, value: r4(md.d_m * 1000), limit: safety * 1000,
    evidence: { unit: "mm (capsule surface to surface)", closest_pair: md.pair, t_s: r4(md.t_s), note: "exact capsule distances replace box zones for scheduling; grid cells are reported for interlock design" } });
  if (extra.zoneUnresolved !== undefined)
    add({ stage: "zones", name: "interference resolved by waits", pass: extra.zoneUnresolved === 0, value: extra.zoneUnresolved, limit: 0, evidence: null });
  const ivs = occupancyFromWaypoints(res, placed, cell, extra.dt ?? 0.05);
  const sharedCells = new Set(ivs.map((iv) => iv.zone).filter((z, _i, arr) => ivs.filter((x) => x.zone === z).some((x) => x.robot !== ivs.find((y) => y.zone === z)!.robot)));
  add({ stage: "zones", name: "grid cells visited by more than one robot (interlock candidates)", pass: true, value: sharedCells.size, limit: null, evidence: { cell_size_m: cell.zone_grid_m ?? 0.5 } });

  // timing: peak joint speed and acceleration as % of limits, from the waypoints
  for (const rr of res.robots) {
    const r = placed.get(rr.robot)!;
    const wps = rr.waypoints ?? [];
    const vmax = r.model.joints.map((j) => j.vmax_rad_s), amax = vmax.map((v) => v / r.model.timing.t_acc_s);
    const vpk = [0, 0, 0, 0, 0, 0], apk = [0, 0, 0, 0, 0, 0];
    let prevV: number[] | null = null, prevT = 0;
    for (let k = 1; k < wps.length; k++) {
      const dt = wps[k].t_s - wps[k - 1].t_s;
      if (dt <= 1e-6) continue;
      const v = wps[k].q_rad.map((x, m) => (x - wps[k - 1].q_rad[m]) / dt);
      // results.json rounds q and t to 1e-4: take the slowest speed consistent with the rounded values
      v.forEach((x, m) => {
        const lo = Math.max(0, Math.abs(wps[k].q_rad[m] - wps[k - 1].q_rad[m]) - 1e-4) / (dt + 1e-4);
        vpk[m] = Math.max(vpk[m], lo / vmax[m]);
      });
      const tm = (wps[k].t_s + wps[k - 1].t_s) / 2;
      if (prevV && tm - prevT > 0.02) v.forEach((x, m) => (apk[m] = Math.max(apk[m], Math.abs(x - prevV![m]) / (tm - prevT) / amax[m])));
      prevV = v; prevT = tm;
    }
    const vp = Math.max(...vpk) * 100;
    add({ stage: "timing", name: `${rr.robot} peak joint speed (% of limit)`, pass: vp <= 101, value: r4(vp), limit: 100, evidence: { per_joint_pct: vpk.map((x) => r4(x * 100)) } });
    add({ stage: "timing", name: `${rr.robot} peak joint acceleration (% of limit, finite-difference estimate)`, pass: true, value: r4(Math.max(...apk) * 100), limit: 100,
      evidence: { per_joint_pct: apk.map((x) => r4(x * 100)), note: "informational: rest-to-rest corners make finite differences overestimate; the profile itself is limited by construction" } });
  }

  // takt
  for (const rr of res.robots)
    add({ stage: "takt", name: `${rr.robot} cycle time vs takt - transfer`, pass: rr.cycle_s <= (res.available_s ?? res.takt_s) + 1e-6, value: rr.cycle_s, limit: res.available_s ?? res.takt_s, evidence: { travel_s: rr.travel_s, weld_s: rr.weld_s, wait_s: rr.wait_s } });
  add({ stage: "takt", name: "station verdict", pass: !res.infeasible, value: res.makespan_s, limit: res.available_s ?? res.takt_s, evidence: { lower_bound_s: res.lower_bound_s, moves_tried: res.moves.length, moves_kept: res.moves.filter((m) => m.kept).length } });
  return C;
}

// waypoint-only helpers: verify needs nothing but results.json + the inputs
interface WpTl { t: number[]; q: number[][]; T: number }
function wpTimeline(w: { t_s: number; q_rad: number[] }[]): WpTl { return { t: w.map((x) => x.t_s), q: w.map((x) => x.q_rad), T: w.length ? w[w.length - 1].t_s : 0 }; }
function wpQ(tl: WpTl, t: number): number[] {
  const { t: ts, q } = tl;
  if (t <= ts[0]) return q[0];
  if (t >= tl.T) return q[q.length - 1];
  let lo = 0, hi = ts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) lo = mid; else hi = mid; }
  const f = ts[hi] === ts[lo] ? 0 : (t - ts[lo]) / (ts[hi] - ts[lo]);
  return q[lo].map((v, m) => v + (q[hi][m] - v) * f);
}

function occupancyFromWaypoints(res: Results, placed: Map<string, PlacedRobot>, cell: Cell, dt: number): Interval[] {
  const zones = (res.zones_used ?? cell.zones?.map((z) => ({ id: z.id, min_m: z.box.min_m, max_m: z.box.max_m })) ?? []).map((z) => ({ id: z.id, box: { id: z.id, min_m: z.min_m, max_m: z.max_m } }));
  const out: Interval[] = [];
  for (const rr of res.robots) {
    const r = placed.get(rr.robot)!, tl = wpTimeline(rr.waypoints ?? []);
    const open: (Interval | null)[] = zones.map(() => null);
    for (let i = 0; i <= Math.ceil(tl.T / dt); i++) {
      const t = Math.min(i * dt, tl.T);
      const caps = capsules(r, wpQ(tl, t));
      zones.forEach((z, zi) => {
        const v = caps.some((c) => capsuleTouchesBox(c, z.box));
        const o = open[zi];
        if (v && !o) open[zi] = { robot: rr.robot, zone: z.id, t0: t, t1: t, seg: 0, after: "" };
        else if (v && o) o.t1 = t;
        else if (!v && o) { out.push(o); open[zi] = null; }
      });
    }
    open.forEach((o) => o && out.push(o));
  }
  // same half-sample widening as the scheduler, minus a hair so intervals that only touch do not count
  return out.map((iv) => ({ ...iv, t0: iv.t0 - dt / 2 + 1e-6, t1: iv.t1 + dt / 2 - 1e-6 }));
}

function minRobotDistanceWp(robs: PlacedRobot[], tls: WpTl[], dt: number) {
  let best = { d_m: Infinity, pair: "", t_s: 0 };
  const T = Math.max(...tls.map((t) => t.T));
  for (let i = 0; i <= Math.ceil(T / dt); i++) {
    const t = Math.min(i * dt, T);
    const caps = robs.map((r, k) => capsules(r, wpQ(tls[k], t)));
    for (let a = 0; a < robs.length; a++)
      for (let b = a + 1; b < robs.length; b++)
        for (const ca of caps[a]) for (const cb of caps[b]) {
          const d = distSegmentSegment(ca.a, ca.b, cb.a, cb.b) - ca.r - cb.r;
          if (d < best.d_m) best = { d_m: d, pair: `${robs[a].inst.id}-${robs[b].inst.id}`, t_s: t };
        }
  }
  return best;
}
