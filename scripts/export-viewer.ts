// Runs reach on the reference station and writes viewer/data.json for the quick 3D viewer.
//   npm run viewer:data
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBody, loadCell, loadRobotModel } from "../solver/io";
import { fk, placeRobot } from "../solver/kin";
import { reach } from "../solver/reach";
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

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const pt = (v: Vec3) => v.map(r3);
const placed = cell.robots.map((ri) => placeRobot(ri, model));
const rad = model.link_radii_m;
const gunR = Math.max(rad.wrist, cell.robots[0].tool.radius_m);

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

mkdirSync(join(root, "viewer"), { recursive: true });
writeFileSync(join(root, "viewer/data.json"), JSON.stringify(data));
console.log(`viewer/data.json: ${data.spots.length} spots, reach ${data.reach_ms} ms`);
