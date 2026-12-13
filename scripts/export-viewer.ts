// Runs reach + the full plan on the reference station and writes quickview/data.json for the quick 3D viewer.
//   npm run viewer:data
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBody, loadCell, loadRobotModel } from "../solver/io";
import { fk, placeRobot } from "../solver/kin";
import { reach } from "../solver/reach";
import { run } from "../solver/pipeline";
import { dwell } from "../solver/timing";
import type { Vec3 } from "../solver/types";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const rd = (p: string) => JSON.parse(readFileSync(join(root, p), "utf8"));
const body = loadBody(rd("fixtures/reference_station/body.json")).value;
const cell = loadCell(rd("fixtures/reference_station/cell.json")).value;
const model = loadRobotModel(rd("robots/fanuc_r2000ic_210f.json")).value;

const t0 = performance.now();
const R = reach(body, cell, { [model.model_id]: model });
const reach_ms = performance.now() - t0;

const t1 = performance.now();
const P = await run(body, cell, { [model.model_id]: model }, { inputs: { body_path: "fixtures/reference_station/body.json", cell_path: "fixtures/reference_station/cell.json" } });
const plan_ms = performance.now() - t1;
const res = P.results;

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const pt = (v: Vec3) => v.map(r3);
const placed = cell.robots.map((ri) => placeRobot(ri, model));
const rad = model.link_radii_m;
const gunR = Math.max(rad.wrist, cell.robots[0].tool.radius_m);

// cycle animation: joint positions every DT seconds, from the waypoints (joint-linear between them)
const DT = 0.1;
const T = Math.max(...res.robots.map((r) => r.cycle_s));
const qAtWp = (wps: { t_s: number; q_rad: number[] }[], t: number) => {
  if (t <= wps[0].t_s) return wps[0].q_rad;
  for (let k = 1; k < wps.length; k++) if (t <= wps[k].t_s) {
    const a = wps[k - 1], b = wps[k], f = b.t_s > a.t_s ? (t - a.t_s) / (b.t_s - a.t_s) : 1;
    return a.q_rad.map((v, m) => v + (b.q_rad[m] - v) * f);
  }
  return wps[wps.length - 1].q_rad;
};
const r2 = (x: number) => Math.round(x * 100) / 100;
const plan = {
  ms: Math.round(plan_ms),
  takt_s: res.takt_s, available_s: res.available_s, makespan_s: res.makespan_s, lower_bound_s: res.lower_bound_s,
  infeasible: res.infeasible, milp: res.alloc?.status, dt: DT, frames: Math.ceil(T / DT) + 1,
  checks: { total: P.checks.length, failing: P.checks.filter((c) => !c.pass).map((c) => ({ stage: c.stage, name: c.name, value: c.value, limit: c.limit })) },
  warnings: P.warnings,
  robots: res.robots.map((rr, i) => {
    const p = placed.find((x) => x.inst.id === rr.robot)!;
    const wps = rr.waypoints!;
    const track: number[][] = [];
    for (let f = 0; f * DT <= T + 1e-9; f++) track.push(fk(p, qAtWp(wps, Math.min(f * DT, rr.cycle_s))).joints.flatMap((v) => v.map(r2)));
    void i;
    return {
      id: rr.robot, spots: rr.spots, cycle_s: rr.cycle_s, travel_s: rr.travel_s, weld_s: rr.weld_s, wait_s: rr.wait_s,
      segs: rr.timeline!.map((s) => [({ move: "m", weld: "s", wait: "h" } as Record<string, string>)[s.kind], r3(s.t0_s), r3(s.t1_s), s.at]),
      track,
    };
  }),
  moves: res.moves,
  interlocks: res.interlocks.map((x) => ({ robot: x.robot, after: x.request_after, by: x.released_by, wait_s: x.wait_s, t_s: x.t_request_s })),
  assign: Object.fromEntries(res.spots.filter((s) => s.robot).map((s) => [s.spot, s.robot])),
};

const data = {
  cell_id: cell.cell_id,
  body_id: body.body_id,
  robot_model: model.name,
  takt_s: cell.takt_s,
  transfer_s: cell.transfer_s,
  mains_hz: cell.mains_hz ?? 60,
  margin_mm: cell.clearance_margin_m * 1000,
  reach_ms: Math.round(reach_ms),
  psi_steps: R.options.psiSteps,
  radii: [rad.base, rad.upper_arm, rad.forearm, rad.wrist, gunR],
  robots: placed.map((p) => ({ id: p.inst.id, base: pt(p.inst.base.p_m), home: fk(p, p.inst.home_q_rad).joints.map(pt) })),
  body: (body.obstacles ?? []).map((b) => ({ id: b.id, min: pt(b.min_m), max: pt(b.max_m) })),
  fixtures: (cell.fixtures ?? []).map((b) => ({ id: b.id, min: pt(b.min_m), max: pt(b.max_m) })),
  zones: (cell.zones ?? []).map((z) => ({ id: z.id, min: pt(z.box.min_m), max: pt(z.box.max_m) })),
  plan,
  spots: body.spots.map((s, j) => {
    const u = R.unreachable.find((x) => x.spot === s.id);
    const d = dwell(s, cell, cell.robots[0].tool.open_s);
    return {
      id: s.id,
      seam: s.id.slice(0, 3),
      p: pt(s.p_m),
      n: pt(s.n),
      stack: s.sheet_stack.map((l) => `${l.thickness_mm} ${l.material}`).join(" + "),
      dwell_s: r3(d.dwell_s),
      dwell_src: d.source,
      reach: placed.flatMap((p, i) => {
        const b = R.cells[i][j].best;
        if (!b) return [];
        return [{
          robot: p.inst.id,
          joints: fk(p, b.q).joints.map(pt),
          q_deg: b.q.map((x) => Math.round((x * 180) / Math.PI * 10) / 10),
          psi_deg: Math.round((b.psi_rad * 180) / Math.PI),
          clearance_mm: Math.round(b.clearance_m * 1000),
        }];
      }),
      unreachable: u ? { reason: u.reason, miss_mm: u.closest_miss_mm === null ? null : Math.round(u.closest_miss_mm), detail: u.detail } : null,
    };
  }),
};

mkdirSync(join(root, "quickview"), { recursive: true });
writeFileSync(join(root, "quickview/data.json"), JSON.stringify(data));
console.log(`quickview/data.json: ${data.spots.length} spots, reach ${data.reach_ms} ms, plan ${plan.ms} ms, ${(JSON.stringify(data).length / 1024).toFixed(0)} KB`);
