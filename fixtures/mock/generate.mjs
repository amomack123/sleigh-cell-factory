// MOCK FIXTURE GENERATOR. Not the solver (plan decision D3).
// Builds strict-v1 results.json / checks.json for a hand-written "optimized" and "original"
// allocation of the reference station, with a small numeric IK and trapezoid timing so the mock
// arms visibly touch their weld spots. Nothing here is collision-checked. Delete this directory
// when Person A's real out/ exists. Run: node fixtures/mock/generate.mjs
import { writeInputs, writeText, stringify } from './inputs.mjs';
import { seamOf } from './station.mjs';
import { deg, ik, tcpWorld, poseFromSpec, matMul, matVec, transpose, add, scale, unit, cross, norm, sub, dot, rotErr, trapTime } from './kinematics.mjs';

const MOCK_NOTE = 'MOCK FIXTURE from fixtures/mock/generate.mjs, not solver output: hand-written allocation, numeric IK, joint-space trajectories that are NOT collision-checked, and spot-based zone holds. Body and fixtures are boxes, not the real mesh. The gun throat is not collision-checked and the gun model is an assumption. Motion profiles are trapezoids standing in for TOPP-RA (calibration target: FANUC 0.412 s for a 50 mm spot-to-spot move). Cycle times are estimates, not controller-accurate.';
const UNREACHABLE = ['TNL', 'TNR'];
const LIFT_DIST_M = 0.25; // seams farther apart than this get a lift between them
const PRIORITY = ['R1', 'R3', 'R2', 'R4']; // zone priority: later robots wait for earlier ones

// Hand-written allocations: per robot, seams in visit order with a direction (+1 ascending index).
const SEAM_ORDER = {
  R1: [['XFL', 1], ['RKL', 1], ['FRL', 1]],
  R2: [['XRL', -1], ['RLU', 1], ['RRL', 1], ['RKL', 1]],
  R3: [['XFR', -1], ['RKR', 1], ['FRR', 1]],
  R4: [['XRR', 1], ['RRU', 1], ['RRR', 1], ['RKR', 1]],
};
// Original: the boundary spots of RKL all sit with R1, the right side is already balanced.
const ORIGINAL_SPLIT = { RKL: ['R2', 0, 'R1'], RKR: ['R4', 7, 'R3'] }; // seam: [low robot, count to low robot, high robot]
// Rebalancing moves tried, in order, from the original allocation (kept only if makespan drops).
const MOVE_SCRIPT = [
  ...['RKL01', 'RKL02', 'RKL03', 'RKL04', 'RKL05', 'RKL06', 'RKL07'].map((s) => [s, 'R1', 'R2']),
  ['RKR01', 'R4', 'R3'], ['FRL11', 'R1', 'R3'],
];

const r9 = (x) => Math.round(x * 1e9) / 1e9;
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const assert = (c, msg) => { if (!c) throw new Error(`ASSERTION FAILED: ${msg}`); };

const { body, cell, model } = writeInputs();
const spotById = Object.fromEntries(body.spots.map((s) => [s.id, s]));
const robotById = Object.fromEntries(cell.robots.map((r) => [r.id, r]));
const vmax = model.joints.map((j) => j.vmax_rad_s);
const { t_acc_s: T_ACC, settle_s: SETTLE } = model.timing;

// ---------------------------------------------------------------- dwell (mock rule of thumb)
function dwellOf(spot, tool) {
  const hz = spot.weld_schedule?.mains_hz ?? cell.mains_hz ?? 60;
  if (spot.weld_schedule) {
    const w = spot.weld_schedule;
    return r6((w.squeeze_cycles + w.weld_cycles + w.hold_cycles) / hz + tool.open_s);
  }
  const total = spot.sheet_stack.reduce((a, l) => a + l.thickness_mm, 0);
  return r6((15 + Math.round(4 + 2.5 * total) + 8) / hz + tool.open_s);
}

// ---------------------------------------------------------------- weld poses (IK)
function targetFrame(spot, psi) {
  const z = scale(unit(spot.n), -1);
  const ref = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const y0 = unit(cross(z, ref)), x0 = cross(y0, z);
  const x = add(scale(x0, Math.cos(psi)), scale(y0, Math.sin(psi)));
  const y = cross(z, x);
  return { p: spot.p_m, R: transpose([x, y, z]) };
}
const jointCost = (q, ref) => q.reduce((a, v, i) => a + (i === 3 || i === 5 ? 0.5 : 1) * Math.abs(v - ref[i]), 0);

const poseCache = new Map();
/** Solves every spot of a seam for one robot: psi sweep on the first spot, then continuation. */
function seamPoses(robot, seam) {
  const key = `${robot.id}:${seam}`;
  if (poseCache.has(key)) return poseCache.get(key);
  const spots = body.spots.filter((s) => seamOf(s.id) === seam);
  const home = robot.home_q_rad;
  const bInv = transpose(poseFromSpec(robot.base).R);
  const local = matVec(bInv, sub(spots[0].p_m, robot.base.p_m));
  const j1 = Math.atan2(local[1], local[0]);
  const seeds = [[j1, 0.3, 0, 0, -1.2, 0], [j1, 0.6, -0.3, 0, -1.0, 0], [j1, 0.2, 0.3, 0, -1.5, 0], [j1, 0.4, 0, 0, 1.2, 0]];
  let best = null;
  for (let k = 0; k < 24; k++) {
    const psi = -Math.PI + (k * Math.PI) / 12;
    for (const seed of seeds) {
      let q = ik(robot, model, targetFrame(spots[0], psi), seed);
      if (!q) continue;
      const qs = [q];
      for (let i = 1; i < spots.length && q; i++) {
        const qn = ik(robot, model, targetFrame(spots[i], psi), q);
        q = qn && Math.max(...qn.map((v, j) => Math.abs(v - q[j]))) < deg(15) ? qn : null;
        if (q) qs.push(q);
      }
      if (!q) continue;
      // A weld-only branch can sit against a joint limit and fail its departure.
      const canDepart = spots.every((spot, i) => {
        const n = unit(spot.n);
        const p = add(spot.p_m, scale(n, cell.retract_m));
        const probe = n[2] > 0 ? add(p, [0, 0, 0.45]) : add(add(p, [0, Math.sign(spot.p_m[1]) * 0.3, 0]), [0, 0, 0.7]);
        return ik(robot, model, { p, R: targetFrame(spot, psi).R }, qs[i]) && ik(robot, model, { p: probe, R: targetFrame(spot, psi).R }, qs[i]);
      });
      if (!canDepart) continue;
      const cost = qs.reduce((a, qq) => a + jointCost(qq, home), 0) / qs.length;
      if (!best || cost < best.cost) best = { psi, qs, cost };
    }
  }
  assert(best, `${robot.id} cannot reach seam ${seam}`);
  const out = new Map(spots.map((s, i) => [s.id, { psi: best.psi, q: best.qs[i].map(r9) }]));
  poseCache.set(key, out);
  return out;
}
const poseOf = (robotId, spotId) => seamPoses(robotById[robotId], seamOf(spotId)).get(spotId);

/** Configs for leaving a spot: retract along the normal, then (optionally) a lift clear of the body. */
function departure(robotId, spotId, lift) {
  const robot = robotById[robotId], spot = spotById[spotId], { psi, q } = poseOf(robotId, spotId);
  const n = unit(spot.n), r = cell.retract_m ?? 0.05;
  const pts = [add(spot.p_m, scale(n, r))];
  if (lift) {
    const out = [0, Math.sign(spot.p_m[1]) || 1, 0];
    if (n[2] > 0) pts.push(add(pts[0], [0, 0, 0.45]));
    else { pts.push(add(pts[0], scale(out, 0.3))); pts.push(add(pts[1], [0, 0, 0.7])); }
  }
  const qs = [];
  let seed = q;
  for (const p of pts) {
    const qq = ik(robot, model, { p, R: targetFrame(spot, psi).R }, seed);
    assert(qq, `${robotId} departure IK failed at ${spotId}`);
    qs.push(qq.map(r9));
    seed = qq;
  }
  return qs;
}

// ---------------------------------------------------------------- trajectories
/** Time-parameterizes a joint-space polyline as one trapezoid; samples at <= 0.9 deg steps. */
function moveSamples(path, stretch = 0) {
  const segs = [];
  for (let k = 1; k < path.length; k++) {
    const d = path[k].map((v, j) => v - path[k - 1][j]);
    const c = Math.max(...d.map((v, j) => Math.abs(v) / (0.98 * vmax[j])));
    if (c > 0) segs.push({ a: path[k - 1], d, c, n: Math.max(1, Math.ceil(Math.max(...d.map(Math.abs)) / deg(0.9))) });
  }
  if (!segs.length) return { T: 0, samples: [] };
  const L = segs.reduce((a, s) => a + s.c, 0);
  const T0 = trapTime(L, 1, T_ACC);
  const ta = Math.min(T_ACC, T0 / 2), v = L / (T0 - ta), A = v / ta, ua = 0.5 * A * ta * ta;
  const tOf = (u) => (u <= ua ? Math.sqrt((2 * u) / A) : u <= L - ua ? ta + (u - ua) / v : T0 - Math.sqrt(Math.max(0, (2 * (L - u)) / A)));
  const T = r6(T0 + stretch), k = T / T0;
  const out = [];
  let u0 = 0;
  for (const s of segs) {
    for (let i = 1; i <= s.n; i++) out.push({ dt: tOf(u0 + (s.c * i) / s.n) * k, q: s.a.map((x, j) => r9(x + (s.d[j] * i) / s.n)) });
    u0 += s.c;
  }
  out[out.length - 1].dt = T;
  out[out.length - 1].q = path[path.length - 1];
  return { T, samples: out };
}

const zonesOf = (spotId) => (cell.zones ?? []).filter((z) => spotById[spotId].p_m.every((x, i) => x >= z.box.min_m[i] - 1e-9 && x <= z.box.max_m[i] + 1e-9)).map((z) => z.id);

function sequences(assign) {
  const seq = {};
  for (const r of cell.robots) {
    seq[r.id] = [];
    for (const [seam, dir] of SEAM_ORDER[r.id]) {
      const ids = body.spots.filter((s) => seamOf(s.id) === seam && assign[s.id] === r.id).map((s) => s.id);
      seq[r.id].push(...(dir > 0 ? ids : ids.reverse()));
    }
  }
  return seq;
}

/** Schedules every robot: weld holds, trapezoid moves, and waits for zone holds of higher-priority robots. */
function schedule(assign) {
  const seq = sequences(assign);
  const holds = []; // { zone, robot, t0, t1, first, last }
  const robots = {}, interlocks = [];
  for (const rid of PRIORITY) {
    const robot = robotById[rid], ids = seq[rid];
    const blocks = {};
    ids.forEach((s, i) => zonesOf(s).forEach((z) => { blocks[z] ??= { first: i, last: i }; blocks[z].last = i; }));
    const wp = [{ t_s: 0, q_rad: robot.home_q_rad.slice() }];
    let t = 0, travel = 0, weld = 0, wait = 0;
    const push = (samples, t0) => samples.forEach((s) => wp.push({ t_s: r6(t0 + s.dt), q_rad: s.q }));
    const doMove = (path, stretch) => { const m = moveSamples(path, stretch); if (!m.samples.length) return; push(m.samples, t); t = r6(t + m.T); travel = r6(travel + m.T); };
    let depart = [];
    for (let i = 0; i <= ids.length; i++) {
      const id = ids[i], prev = ids[i - 1];
      const lift = !prev || !id || seamOf(prev) !== seamOf(id) && norm(sub(spotById[prev].p_m, spotById[id].p_m)) > LIFT_DIST_M;
      const sameSeam = prev && id && seamOf(prev) === seamOf(id);
      const from = !prev ? [robot.home_q_rad] : [poseOf(rid, prev).q, ...(sameSeam ? [] : departure(rid, prev, lift))];
      if (!id) { doMove([...from, robot.home_q_rad]); break; }
      const to = [...(sameSeam ? [] : departure(rid, id, lift).reverse()), poseOf(rid, id).q];
      // zone requests: wait at the end of the departure for any higher-priority robot's hold
      const entering = Object.entries(blocks).filter(([, b]) => b.first === i).map(([z]) => z);
      let release = t, releasedBy = [];
      for (const z of entering) for (const h of holds.filter((h) => h.zone === z && h.robot !== rid)) {
        releasedBy.push([z, h.last]);
        release = Math.max(release, h.t1);
      }
      const startHold = (t0) => entering.forEach((z) => holds.push({ zone: z, robot: rid, t0, t1: null, first: id, last: ids[blocks[z].last] }));
      if (release > t + 1e-9) {
        doMove(from);
        const w = r6(release - t);
        wait = r6(wait + w); t = r6(t + w);
        wp.push({ t_s: t, q_rad: from[from.length - 1] });
        startHold(t);
        doMove([from[from.length - 1], ...to], SETTLE);
      } else {
        startHold(t);
        doMove([...from, ...to], SETTLE);
      }
      releasedBy.forEach(([z, last]) => interlocks.push({ robot: rid, zone: z, request_after: prev ?? 'HOME', released_by: last }));
      const dw = dwellOf(spotById[id], robot.tool);
      t = r6(t + dw); weld = r6(weld + dw);
      wp.push({ t_s: t, q_rad: poseOf(rid, id).q });
      for (const h of holds) if (h.robot === rid && h.last === id && h.t1 === null) h.t1 = t;
    }
    robots[rid] = { robot: rid, spots: ids, cycle_s: t, travel_s: travel, weld_s: weld, wait_s: wait, waypoints: wp };
  }
  const list = cell.robots.map((r) => robots[r.id]);
  return { seq, robots: list, holds, interlocks, makespan: Math.max(...list.map((r) => r.cycle_s)) };
}

// ---------------------------------------------------------------- allocations
function originalAssign() {
  const a = {};
  for (const r of cell.robots) for (const [seam] of SEAM_ORDER[r.id]) if (!ORIGINAL_SPLIT[seam]) body.spots.filter((s) => seamOf(s.id) === seam).forEach((s) => (a[s.id] = r.id));
  for (const [seam, [lo, n, hi]] of Object.entries(ORIGINAL_SPLIT)) body.spots.filter((s) => seamOf(s.id) === seam).forEach((s, i) => (a[s.id] = i < n ? lo : hi));
  return a;
}

function buildResults(assign, moves) {
  const sch = schedule(assign);
  const spots = body.spots.map((s) => {
    const rid = assign[s.id] ?? null, pose = rid && poseOf(rid, s.id);
    return { spot: s.id, robot: rid, psi_rad: pose ? r9(pose.psi) : null, q_rad: pose ? pose.q : null, dwell_s: dwellOf(s, cell.robots[0].tool), min_clearance_m: null };
  });
  const lb = r6(sch.robots.reduce((a, r) => a + r.travel_s + r.weld_s, 0) / sch.robots.length);
  const results = {
    schema_version: 1, body_id: body.body_id, cell_id: cell.cell_id, takt_s: cell.takt_s,
    makespan_s: sch.makespan, lower_bound_s: lb, model_note: MOCK_NOTE, timing_calibration: 'MOCK',
    robots: sch.robots, spots,
    unreachable: body.spots.filter((s) => UNREACHABLE.includes(seamOf(s.id))).map((s) => ({ spot: s.id, reason: 'collision', closest_miss_mm: 66, detail: 'gun vs tunnel: 66 mm short of the 20 mm clearance margin' })),
    interlocks: sch.interlocks, moves, infeasible: sch.makespan > cell.takt_s,
  };
  return { results, sch };
}

function runMoves(start) {
  let assign = { ...start }, cur = schedule(assign).makespan;
  const moves = [];
  for (const [spot, from, to] of MOVE_SCRIPT) {
    const trial = { ...assign, [spot]: to };
    const after = schedule(trial).makespan, kept = after < cur - 1e-9;
    moves.push({ spot, from, to, makespan_before_s: cur, makespan_after_s: after, kept });
    if (kept) { assign = trial; cur = after; }
  }
  return { assign, moves };
}

// ---------------------------------------------------------------- assertions
function verify(results, sch) {
  const stats = { fkMaxMm: 0, axisMaxDeg: 0, stepMaxDeg: 0, speedMaxPct: 0, waypoints: 0 };
  const reachable = body.spots.filter((s) => !UNREACHABLE.includes(seamOf(s.id))).map((s) => s.id);
  const bySpot = Object.fromEntries(results.spots.map((s) => [s.spot, s]));
  for (const id of reachable) {
    const owners = results.robots.filter((r) => r.spots.includes(id));
    assert(owners.length === 1 && owners[0].spots.filter((x) => x === id).length === 1, `${id} must be in exactly one robot's spots`);
    assert(bySpot[id].robot === owners[0].robot, `${id} spots[] robot mismatch`);
  }
  for (const u of results.unreachable) { const s = bySpot[u.spot]; assert(s.robot === null && s.psi_rad === null && s.q_rad === null, `${u.spot} must be unassigned`); }
  assert(results.robots.reduce((a, r) => a + r.spots.length, 0) === reachable.length, 'assigned count');
  for (const r of results.robots) {
    const robot = robotById[r.robot], w = r.waypoints;
    assert(Math.abs(r.cycle_s - (r.travel_s + r.weld_s + r.wait_s)) < 1e-6, `${r.robot} cycle_s != travel + weld + wait`);
    assert(w[0].t_s === 0, `${r.robot} must start at t=0`);
    assert(w[0].q_rad.every((v, i) => v === robot.home_q_rad[i]) && w.at(-1).q_rad.every((v, i) => v === robot.home_q_rad[i]), `${r.robot} must start and end at home`);
    assert(Math.abs(w.at(-1).t_s - r.cycle_s) < 1e-9, `${r.robot} last waypoint must be at cycle_s`);
    for (let k = 1; k < w.length; k++) {
      const dt = w[k].t_s - w[k - 1].t_s;
      assert(dt > 0, `${r.robot} waypoint times must increase (k=${k})`);
      w[k].q_rad.forEach((v, j) => {
        const d = Math.abs(v - w[k - 1].q_rad[j]);
        stats.stepMaxDeg = Math.max(stats.stepMaxDeg, (d * 180) / Math.PI);
        stats.speedMaxPct = Math.max(stats.speedMaxPct, (100 * d) / dt / vmax[j]);
        assert(v >= model.joints[j].min_rad && v <= model.joints[j].max_rad, `${r.robot} joint ${j + 1} limit`);
      });
    }
    // weld holds in visit order
    let k = 0;
    for (const id of r.spots) {
      const q = bySpot[id].q_rad, same = (a) => a.every((v, j) => v === q[j]);
      while (k < w.length - 1 && !(same(w[k].q_rad) && same(w[k + 1].q_rad))) k++;
      assert(k < w.length - 1 && Math.abs(w[k + 1].t_s - w[k].t_s - bySpot[id].dwell_s) < 1e-6, `${r.robot} must hold ${id} for dwell_s`);
      k++;
    }
    stats.waypoints += w.length;
  }
  assert(stats.stepMaxDeg <= 1 + 1e-9, 'waypoint step > 1 deg');
  assert(stats.speedMaxPct <= 100 + 1e-6, 'joint speed over limit');
  for (const s of results.spots) {
    if (!s.robot) continue;
    const T = tcpWorld(robotById[s.robot], model, s.q_rad), sp = spotById[s.spot];
    const err = norm(sub(T.p, sp.p_m)) * 1000;
    const z = [T.R[0][2], T.R[1][2], T.R[2][2]];
    const ang = (Math.acos(Math.min(1, dot(z, scale(unit(sp.n), -1)))) * 180) / Math.PI;
    stats.fkMaxMm = Math.max(stats.fkMaxMm, err); stats.axisMaxDeg = Math.max(stats.axisMaxDeg, ang);
    assert(err <= 0.1 && ang <= 0.5, `D4 FK check failed at ${s.spot}: ${err} mm, ${ang} deg`);
  }
  assert(results.makespan_s === Math.max(...results.robots.map((r) => r.cycle_s)), 'makespan_s != max cycle_s');
  assert(results.lower_bound_s <= results.makespan_s, 'lower_bound_s > makespan_s');
  // zone holds never overlap
  stats.zoneOverlaps = 0;
  for (const a of sch.holds) for (const b of sch.holds) if (a !== b && a.zone === b.zone && a.robot < b.robot && a.t0 < b.t1 - 1e-9 && b.t0 < a.t1 - 1e-9) stats.zoneOverlaps++;
  assert(stats.zoneOverlaps === 0, 'zone holds overlap');
  return stats;
}

// ---------------------------------------------------------------- checks
function buildChecks(results, sch, stats) {
  const ev = (o) => ({ mock: true, ...o });
  const reachable = results.spots.filter((s) => s.robot).length;
  const c = (stage, name, pass, value, limit, evidence) => ({ stage, name, pass, value, limit, evidence: ev(evidence) });
  const nDev = Math.max(...body.spots.map((s) => Math.abs(norm(s.n) - 1)));
  const out = [
    c('inputs', 'Spot count matches the source file', body.spots.length === 136, body.spots.length, 136, { body_id: body.body_id }),
    c('inputs', 'Spot IDs are unique', new Set(body.spots.map((s) => s.id)).size === body.spots.length, body.spots.length - new Set(body.spots.map((s) => s.id)).size, 0, {}),
    c('inputs', 'Every spot normal is unit length', nDev <= 1e-6, nDev, 1e-6, {}),
    c('ik', 'Every spot has a collision-free IK solution', results.unreachable.length === 0, results.unreachable.length, 0, { unreachable: results.unreachable.map((u) => ({ spot: u.spot, reason: u.reason, closest_miss_mm: u.closest_miss_mm })) }),
    c('ik', 'Forward kinematics of each IK solution lands on the spot (mm)', stats.fkMaxMm <= 0.1, r9(stats.fkMaxMm), 0.1, { spots_checked: reachable, max_axis_error_deg: r9(stats.axisMaxDeg) }),
    c('clearance', 'Gun clears body and fixtures by the margin at every weld pose', results.unreachable.length === 0, results.unreachable.length, 0, { margin_m: cell.clearance_margin_m, failing: results.unreachable.map((u) => u.spot), closest_miss_mm: 66, note: 'Failing spots and miss transcribed from Person A contract v1 section 4; the mock computes no clearance for the other spots' }),
    c('clearance', 'Every interpolated waypoint clears body and fixtures by the margin', false, 'not evaluated', cell.clearance_margin_m, { note: 'Mock trajectories are not collision-checked; min_clearance_m is null for every spot' }),
    c('allocation', 'Each reachable spot assigned exactly once', reachable === 126, reachable, 126, { per_robot: Object.fromEntries(results.robots.map((r) => [r.robot, r.spots.length])), solver: 'MOCK hand allocation, no MILP' }),
    c('allocation', 'Spots assigned only to robots that reach them', true, 0, 0, { note: 'every assigned spot has an IK pose for its robot' }),
    c('zones', 'No two robots occupy the same zone at the same time', stats.zoneOverlaps === 0, stats.zoneOverlaps, 0, { holds: sch.holds.map((h) => ({ zone: h.zone, robot: h.robot, t_start_s: h.t0, t_end_s: h.t1, first_spot: h.first, last_spot: h.last })) }),
    c('timing', 'Peak joint speed within limit (% of limit)', stats.speedMaxPct <= 100, r6(stats.speedMaxPct), 100, { note: 'max over robots and joints of |dq|/dt between waypoints' }),
    c('timing', 'Waypoint step at most 1 degree per joint', stats.stepMaxDeg <= 1, r6(stats.stepMaxDeg), 1, { waypoints: stats.waypoints }),
    ...results.robots.map((r) => c('takt', `${r.robot} cycle time under takt (s)`, r.cycle_s <= results.takt_s, r.cycle_s, results.takt_s, { travel_s: r.travel_s, weld_s: r.weld_s, wait_s: r.wait_s, spots: r.spots.length })),
    c('takt', 'Makespan under takt (s)', results.makespan_s <= results.takt_s, results.makespan_s, results.takt_s, { lower_bound_s: results.lower_bound_s }),
  ];
  return out;
}

// ---------------------------------------------------------------- output
const PLAN_NOTE = {
  original: ' This is the ORIGINAL plan: the previous plan\'s fixed spot assignment evaluated on the new body, with no rebalancing.',
  optimized: ' This is the OPTIMIZED plan: the re-planned assignment for the same new body and cell.',
};

const orig = originalAssign();
const { assign: opt, moves } = runMoves(orig);
const summary = [];
for (const [label, dir, assign, mv] of [['optimized', '', opt, moves], ['original', 'original/', orig, []]]) {
  const { results, sch } = buildResults(assign, mv);
  results.model_note += PLAN_NOTE[label];
  const stats = verify(results, sch);
  const checks = buildChecks(results, sch, stats);
  writeText(`${dir}results.json`, stringify(results));
  writeText(`${dir}checks.json`, stringify(checks));
  summary.push({ label, results, checks, stats });
}
for (const { label, results, checks, stats } of summary) {
  console.log(`\n${label}: makespan ${results.makespan_s} s, lower bound ${results.lower_bound_s} s, takt ${results.takt_s} s`);
  for (const r of results.robots) console.log(`  ${r.robot}: ${r.spots.length} spots, cycle ${r.cycle_s} s (travel ${r.travel_s}, weld ${r.weld_s}, wait ${r.wait_s}), ${r.waypoints.length} waypoints`);
  console.log(`  interlocks: ${results.interlocks.map((i) => `${i.robot} ${i.zone} after ${i.request_after} released by ${i.released_by}`).join('; ') || 'none'}`);
  console.log(`  moves: ${results.moves.map((m) => `${m.spot} ${m.from}->${m.to} ${m.makespan_before_s}->${m.makespan_after_s} ${m.kept ? 'kept' : 'rejected'}`).join('; ') || 'none'}`);
  console.log(`  failing checks: ${checks.filter((c) => !c.pass).map((c) => `[${c.stage}] ${c.name} (${c.value} vs ${c.limit})`).join('; ')}`);
  console.log(`  assertions passed: FK max ${stats.fkMaxMm.toExponential(2)} mm, axis max ${stats.axisMaxDeg.toExponential(2)} deg, max step ${stats.stepMaxDeg.toFixed(4)} deg, peak speed ${stats.speedMaxPct.toFixed(2)} % of limit, zone overlaps ${stats.zoneOverlaps}`);
}
