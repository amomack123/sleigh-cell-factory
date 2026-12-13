// Reference station: underbody respot, 4 x FANUC R-2000iC/210F, takt 52 s.
// Parametric sedan underbody at real scale (no OEM CAD). Deterministic: run it and the JSON is identical.
//   npx tsx fixtures/reference_station/generate.ts
//
// World frame: x forward along the car, y to the left, z up. Floor of the cell at z = 0.
// Body sits on its fixture with the floor pan at z = 0.90 m.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, sortKeys } from "../../solver/hash";
import type { Body, Box, Cell, RobotInstance, SheetLayer, Spot, Vec3 } from "../../solver/types";

const here = dirname(fileURLToPath(import.meta.url));
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const v = (x: number, y: number, z: number): Vec3 => [r4(x), r4(y), r4(z)];
const box = (id: string, min: Vec3, max: Vec3): Box => ({ id, min_m: min, max_m: max });

const FLOOR_Z = 0.9;
const PITCH = 0.05; // ASSUMPTION: 50 mm spot pitch, upper end of the common 30-50 mm range
const T = 0.002;    // sheet thickness used for plate boxes, m

// ---------------------------------------------------------------- body geometry (coarse boxes)

const obstacles: Box[] = [
  box("floor_pan", v(-1.2, -0.76, FLOOR_Z - T), v(1.4, 0.76, FLOOR_Z)),
  box("tunnel", v(-1.2, -0.12, FLOOR_Z), v(1.4, 0.12, FLOOR_Z + 0.2)),
  box("rocker_L", v(-1.45, 0.76, FLOOR_Z - 0.06), v(1.6, 0.9, FLOOR_Z + 0.1)),
  box("rocker_R", v(-1.45, -0.9, FLOOR_Z - 0.06), v(1.6, -0.76, FLOOR_Z + 0.1)),
  box("dash_lower", v(1.4, -0.76, FLOOR_Z - T), v(1.44, 0.76, FLOOR_Z + 0.35)),
  box("front_rail_L", v(1.44, 0.42, FLOOR_Z), v(2.3, 0.54, FLOOR_Z + 0.14)),
  box("front_rail_R", v(1.44, -0.54, FLOOR_Z), v(2.3, -0.42, FLOOR_Z + 0.14)),
  box("seat_cross_front", v(0.16, -0.64, FLOOR_Z), v(0.24, 0.64, FLOOR_Z + 0.08)),
  box("seat_cross_rear", v(-0.86, -0.64, FLOOR_Z), v(-0.78, 0.64, FLOOR_Z + 0.08)),
  box("kick_up", v(-1.24, -0.76, FLOOR_Z - T), v(-1.2, 0.76, FLOOR_Z + 0.05)),
  box("rear_floor", v(-2.3, -0.62, FLOOR_Z + 0.05 - T), v(-1.24, 0.62, FLOOR_Z + 0.05)),
  box("rear_rail_L", v(-2.3, 0.5, FLOOR_Z + 0.05), v(-1.24, 0.62, FLOOR_Z + 0.17)),
  box("rear_rail_R", v(-2.3, -0.62, FLOOR_Z + 0.05), v(-1.24, -0.5, FLOOR_Z + 0.17)),
];

// ---------------------------------------------------------------- weld spots along flange seams

const DC04 = (t: number): SheetLayer => ({ thickness_mm: t, material: "DC04" });
const HSLA = (t: number): SheetLayer => ({ thickness_mm: t, material: "HC340LA" });
const PHS = (t: number): SheetLayer => ({ thickness_mm: t, material: "22MnB5" });

const spots: Spot[] = [];
/** Spots along a straight seam from a to b at PITCH, inclusive of both ends, normal n. */
function seam(prefix: string, a: Vec3, b: Vec3, n: Vec3, stack: SheetLayer[]) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const k = Math.round(L / PITCH);
  for (let i = 0; i <= k; i++) {
    const t = k === 0 ? 0 : i / k;
    spots.push({
      id: `${prefix}${String(i + 1).padStart(2, "0")}`,
      p_m: v(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t),
      n: [0, 0, 0].map((_, j) => r4(n[j])) as Vec3,
      sheet_stack: stack,
    });
  }
}

const UP: Vec3 = [0, 0, 1];
// rocker inner flange to floor pan, both sides (floor 0.8 mm DC04 on 1.5 mm press-hardened rocker)
seam("RKL", v(-0.5, 0.75, FLOOR_Z + 0.1), v(0.5, 0.75, FLOOR_Z + 0.1), UP, [DC04(0.8), PHS(1.5)]);
seam("RKR", v(-0.5, -0.75, FLOOR_Z + 0.1), v(0.5, -0.75, FLOOR_Z + 0.1), UP, [DC04(0.8), PHS(1.5)]);
// front rail flanges to dash / floor extension
seam("FRL", v(1.6, 0.48, FLOOR_Z + 0.14), v(2.1, 0.48, FLOOR_Z + 0.14), UP, [HSLA(1.2), HSLA(1.6)]);
seam("FRR", v(1.6, -0.48, FLOOR_Z + 0.14), v(2.1, -0.48, FLOOR_Z + 0.14), UP, [HSLA(1.2), HSLA(1.6)]);
// rear rails to rear floor
seam("RRL", v(-2.2, 0.56, FLOOR_Z + 0.17), v(-1.6, 0.56, FLOOR_Z + 0.17), UP, [DC04(0.7), HSLA(1.4)]);
seam("RRR", v(-2.2, -0.56, FLOOR_Z + 0.17), v(-1.6, -0.56, FLOOR_Z + 0.17), UP, [DC04(0.7), HSLA(1.4)]);
// seat crossmember flanges (front and rear), outboard halves
seam("XFL", v(0.2, 0.3, FLOOR_Z + 0.08), v(0.2, 0.6, FLOOR_Z + 0.08), UP, [DC04(0.8), HSLA(1.2)]);
seam("XFR", v(0.2, -0.6, FLOOR_Z + 0.08), v(0.2, -0.3, FLOOR_Z + 0.08), UP, [DC04(0.8), HSLA(1.2)]);
seam("XRL", v(-0.82, 0.3, FLOOR_Z + 0.08), v(-0.82, 0.6, FLOOR_Z + 0.08), UP, [DC04(0.8), HSLA(1.2)]);
seam("XRR", v(-0.82, -0.6, FLOOR_Z + 0.08), v(-0.82, -0.3, FLOOR_Z + 0.08), UP, [DC04(0.8), HSLA(1.2)]);
// tunnel side flanges, three-sheet stack where the tunnel reinforcement joins. The flange sits 20 mm
// from a 200 mm tunnel wall: expected to fail clearance with the generic gun (a real finding to report).
seam("TNL", v(-0.1, 0.14, FLOOR_Z + 0.002), v(0.1, 0.14, FLOOR_Z + 0.002), UP, [DC04(0.8), DC04(0.8), HSLA(1.2)]);
seam("TNR", v(-0.1, -0.14, FLOOR_Z + 0.002), v(0.1, -0.14, FLOOR_Z + 0.002), UP, [DC04(0.8), DC04(0.8), HSLA(1.2)]);
// rocker outer lower flange, welded from BELOW (normal -z) at the body's outer edge: only the robots on
// that side can get the gun under the rocker from outside the body.
seam("RLU", v(-1.3, 0.9, FLOOR_Z - 0.06), v(-1.15, 0.9, FLOOR_Z - 0.06), [0, 0, -1], [PHS(1.5), PHS(1.5)]);
seam("RRU", v(-1.3, -0.9, FLOOR_Z - 0.06), v(-1.15, -0.9, FLOOR_Z - 0.06), [0, 0, -1], [PHS(1.5), PHS(1.5)]);
// plant weld schedule for the PHS stacks (overrides the rule of thumb): longer weld and hold for boron steel
for (const s of spots) if (s.sheet_stack.some((l) => l.material === "22MnB5"))
  s.weld_schedule = { squeeze_cycles: 6, weld_cycles: 18, hold_cycles: 8, current_kA: 7.5, force_kN: 4.5 };

const body: Body = {
  schema_version: 1,
  body_id: "ref_sedan_underbody_v1",
  spots,
  obstacles,
};

// ---------------------------------------------------------------- cell

const deg = Math.PI / 180;
// ASSUMPTION: generic servo C-gun. TCP 0.45 m from the flange (0.25 m standoff along the approach
// axis, 0.375 m out along the flange axis); approach axis at 90 deg to the flange axis.
const gun = {
  id: "servo_c_gun_generic",
  tcp: { p_m: [0.25, 0, 0.375] as Vec3, rpy_rad: [0, r4(90 * deg), 0] as Vec3 },
  radius_m: 0.12,
  throat_m: 0.15,
  close_s: 0.15,
  open_s: 0.1,
  source: "ASSUMPTION: generic servo C-gun geometry and timing, not a vendor gun model",
};
// home: upper arm tilted back 10 deg, forearm level, wrist down; clear of every shared zone and of the other robots
const HOME = [0, r4(-10 * deg), 0, 0, r4(-90 * deg), 0];
const robot = (id: string, x: number, y: number, yawDeg: number): RobotInstance => ({
  id, model: "fanuc_r2000ic_210f",
  base: { p_m: v(x, y, 0.3), rpy_rad: [0, 0, r4(yawDeg * deg)] },
  home_q_rad: HOME,
  tool: gun,
});

const cell: Cell = {
  schema_version: 1,
  cell_id: "ref_underbody_respot_4r",
  takt_s: 52,
  transfer_s: 10,          // ASSUMPTION: body transfer in + out
  utilization_target: 0.85, // ASSUMPTION
  clearance_margin_m: 0.02,
  mains_hz: 60,
  retract_m: 0.05,
  // two per side, on 0.3 m risers, facing the body
  robots: [
    robot("R1", 1.0, 2.0, -90),  // front left
    robot("R2", -1.2, 2.0, -90), // rear left
    robot("R3", 1.0, -2.0, 90),  // front right
    robot("R4", -1.2, -2.0, 90), // rear right
  ],
  fixtures: [
    box("fixture_base", v(-2.0, -0.6, 0.0), v(2.0, 0.6, FLOOR_Z - 0.08)),
    box("clamp_FL", v(1.5, 0.92, FLOOR_Z - 0.2), v(1.62, 1.04, FLOOR_Z + 0.2)),
    box("clamp_FR", v(1.5, -1.04, FLOOR_Z - 0.2), v(1.62, -0.92, FLOOR_Z + 0.2)),
    box("clamp_RL", v(-1.62, 0.92, FLOOR_Z - 0.2), v(-1.5, 1.04, FLOOR_Z + 0.2)),
    box("clamp_RR", v(-1.62, -1.04, FLOOR_Z - 0.2), v(-1.5, -0.92, FLOOR_Z + 0.2)),
  ],
  // work sectors (quadrants): left/right split at the centreline, front/rear split halfway between the
  // front and rear bases (x = -0.1 m). Each robot welds only inside its own quadrant.
  sectors: {
    R1: { min_m: v(-0.1, 0, -9), max_m: v(9, 9, 9) },
    R2: { min_m: v(-9, 0, -9), max_m: v(-0.1, 9, 9) },
    R3: { min_m: v(-0.1, -9, -9), max_m: v(9, 0, 9) },
    R4: { min_m: v(-9, -9, -9), max_m: v(-0.1, 0, 9) },
  },
  // shared zones: generated as 0.5 m cubes reachable by two or more robots (no hand-drawn boxes)
  zone_grid_m: 0.5,
};

const write = (name: string, obj: unknown) => writeFileSync(join(here, name), JSON.stringify(sortKeys(obj), null, 2) + "\n");
write("body.json", body);
write("cell.json", cell);
console.log(`wrote ${spots.length} spots, ${obstacles.length} body boxes, ${cell.robots.length} robots; body hash ${canonicalJson(body).length} chars`);
