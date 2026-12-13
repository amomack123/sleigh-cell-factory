// Reference station transcribed from Person A's "Solver contract v1" (section 3 and 4), plus the
// FANUC R-2000iC/210F model from ROS-Industrial fanuc_r2000ic_support. Values not given by
// Person A are marked ASSUMPTION here and listed in fixtures/README.md.
import { deg } from './kinematics.mjs';

const r6 = (x) => Math.round(x * 1e6) / 1e6;

export const ROS_I_COMMIT = 'd8f42bd73584b255df87098395512538882caea1';
const RAW = `https://raw.githubusercontent.com/ros-industrial/fanuc/${ROS_I_COMMIT}/fanuc_r2000ic_support`;
export const URDF_URL = `${RAW}/urdf/r2000ic210f_macro.xacro`;
export const OPW_URL = `${RAW}/config/opw_parameters_r2000ic165f.yaml`;

export const MODEL_ID = 'fanuc_r2000ic210f'; // ASSUMPTION: Person A has not named the model_id

// [prefix, description, count, first, last, normal, sheet stack]
export const SEAMS = [
  ['RKL', 'Rocker inner flange to floor, left', 21, [-0.5, 0.75, 1.0], [0.5, 0.75, 1.0], [0, 0, 1], '0.8 DC04 + 1.5 22MnB5'],
  ['RKR', 'Rocker inner flange to floor, right', 21, [-0.5, -0.75, 1.0], [0.5, -0.75, 1.0], [0, 0, 1], '0.8 DC04 + 1.5 22MnB5'],
  ['FRL', 'Front rail flange, left', 11, [1.6, 0.48, 1.04], [2.1, 0.48, 1.04], [0, 0, 1], '1.2 HC340LA + 1.6 HC340LA'],
  ['FRR', 'Front rail flange, right', 11, [1.6, -0.48, 1.04], [2.1, -0.48, 1.04], [0, 0, 1], '1.2 HC340LA + 1.6 HC340LA'],
  ['RRL', 'Rear rail to rear floor, left', 13, [-2.2, 0.56, 1.07], [-1.6, 0.56, 1.07], [0, 0, 1], '0.7 DC04 + 1.4 HC340LA'],
  ['RRR', 'Rear rail to rear floor, right', 13, [-2.2, -0.56, 1.07], [-1.6, -0.56, 1.07], [0, 0, 1], '0.7 DC04 + 1.4 HC340LA'],
  ['XFL', 'Front seat crossmember, left', 7, [0.2, 0.3, 0.98], [0.2, 0.6, 0.98], [0, 0, 1], '0.8 DC04 + 1.2 HC340LA'],
  ['XFR', 'Front seat crossmember, right', 7, [0.2, -0.6, 0.98], [0.2, -0.3, 0.98], [0, 0, 1], '0.8 DC04 + 1.2 HC340LA'],
  ['XRL', 'Rear seat crossmember, left', 7, [-0.82, 0.3, 0.98], [-0.82, 0.6, 0.98], [0, 0, 1], '0.8 DC04 + 1.2 HC340LA'],
  ['XRR', 'Rear seat crossmember, right', 7, [-0.82, -0.6, 0.98], [-0.82, -0.3, 0.98], [0, 0, 1], '0.8 DC04 + 1.2 HC340LA'],
  ['TNL', 'Tunnel side flange, left', 5, [-0.1, 0.14, 0.9], [0.1, 0.14, 0.9], [0, 0, 1], '0.8 DC04 + 0.8 DC04 + 1.2 HC340LA'],
  ['TNR', 'Tunnel side flange, right', 5, [-0.1, -0.14, 0.9], [0.1, -0.14, 0.9], [0, 0, 1], '0.8 DC04 + 0.8 DC04 + 1.2 HC340LA'],
  ['RLU', 'Rocker outer lower flange, left (from below)', 4, [-1.3, 0.9, 0.84], [-1.15, 0.9, 0.84], [0, 0, -1], '1.5 22MnB5 + 1.5 22MnB5'],
  ['RRU', 'Rocker outer lower flange, right (from below)', 4, [-1.3, -0.9, 0.84], [-1.15, -0.9, 0.84], [0, 0, -1], '1.5 22MnB5 + 1.5 22MnB5'],
];

// ASSUMPTION: plant weld schedules for the press-hardened (22MnB5) stacks; Person A gives none.
const PHS_SCHEDULES = {
  '0.8 DC04 + 1.5 22MnB5': { squeeze_cycles: 25, weld_cycles: 22, hold_cycles: 14, current_kA: 7.5, force_kN: 3.5, mains_hz: 60 },
  '1.5 22MnB5 + 1.5 22MnB5': { squeeze_cycles: 28, weld_cycles: 26, hold_cycles: 16, current_kA: 8.0, force_kN: 4.5, mains_hz: 60 },
};

const box = (id, min_m, max_m) => ({ id, min_m, max_m });

export const BODY_BOXES = [
  box('floor_pan', [-1.2, -0.76, 0.898], [1.4, 0.76, 0.9]),
  box('tunnel', [-1.2, -0.12, 0.9], [1.4, 0.12, 1.1]),
  box('rocker_L', [-1.45, 0.76, 0.84], [1.6, 0.9, 1.0]),
  box('rocker_R', [-1.45, -0.9, 0.84], [1.6, -0.76, 1.0]),
  box('dash_lower', [1.4, -0.76, 0.898], [1.44, 0.76, 1.25]),
  box('front_rail_L', [1.44, 0.42, 0.9], [2.3, 0.54, 1.04]),
  box('front_rail_R', [1.44, -0.54, 0.9], [2.3, -0.42, 1.04]),
  box('seat_cross_front', [0.16, -0.64, 0.9], [0.24, 0.64, 0.98]),
  box('seat_cross_rear', [-0.86, -0.64, 0.9], [-0.78, 0.64, 0.98]),
  box('kick_up', [-1.24, -0.76, 0.898], [-1.2, 0.76, 0.95]),
  box('rear_floor', [-2.3, -0.62, 0.948], [-1.24, 0.62, 0.95]),
  box('rear_rail_L', [-2.3, 0.5, 0.95], [-1.24, 0.62, 1.07]),
  box('rear_rail_R', [-2.3, -0.62, 0.95], [-1.24, -0.5, 1.07]),
];

export const FIXTURE_BOXES = [
  box('fixture_base', [-2.0, -0.6, 0.0], [2.0, 0.6, 0.82]),
  box('clamp_FL', [1.5, 0.92, 0.7], [1.62, 1.04, 1.1]),
  box('clamp_FR', [1.5, -1.04, 0.7], [1.62, -0.92, 1.1]),
  box('clamp_RL', [-1.62, 0.92, 0.7], [-1.5, 1.04, 1.1]),
  box('clamp_RR', [-1.62, -1.04, 0.7], [-1.5, -0.92, 1.1]),
];

export const ZONES = [
  { id: 'Z_left_mid', box: box('Z_left_mid', [-0.6, 0.2, 0.8], [0.4, 2.2, 2.6]) },
  { id: 'Z_right_mid', box: box('Z_right_mid', [-0.6, -2.2, 0.8], [0.4, -0.2, 2.6]) },
  { id: 'Z_front_centre', box: box('Z_front_centre', [0.4, -0.3, 0.8], [2.4, 0.3, 2.6]) },
  { id: 'Z_rear_centre', box: box('Z_rear_centre', [-2.4, -0.3, 0.8], [-0.6, 0.3, 2.6]) },
];

export function seamOf(spotId) { return spotId.slice(0, 3); }

export function buildBody() {
  const spots = [];
  for (const [prefix, , count, first, last, n, stack] of SEAMS) {
    const sheet_stack = stack.split('+').map((s) => {
      const [t, m] = s.trim().split(/\s+/);
      return { thickness_mm: Number(t), material: m };
    });
    for (let i = 0; i < count; i++) {
      const f = count === 1 ? 0 : i / (count - 1);
      const spot = {
        id: `${prefix}${String(i + 1).padStart(2, '0')}`,
        p_m: first.map((a, k) => r6(a + (last[k] - a) * f)),
        n: n.slice(),
        sheet_stack,
      };
      if (PHS_SCHEDULES[stack]) spot.weld_schedule = { ...PHS_SCHEDULES[stack] };
      spots.push(spot);
    }
  }
  return { schema_version: 1, body_id: 'ref_sedan_underbody_v1', spots, obstacles: BODY_BOXES };
}

const HOME_Q = [0, 0, 0, 0, deg(-90), 0];

export const TOOL = {
  id: 'servo_cgun_generic',
  tcp: { p_m: [0.25, 0.0, 0.375], rpy_rad: [0, deg(90), 0] },
  radius_m: 0.12,
  throat_m: 0.1, // ASSUMPTION
  close_s: 0.15, // ASSUMPTION
  open_s: 0.1, // ASSUMPTION
  source: 'ASSUMPTION: generic servo C-gun, not vendor data. tcp and radius_m from Person A contract v1 section 3; throat_m, close_s and open_s are mock assumptions (fixtures/README.md).',
};

export function buildCell() {
  const robots = [
    ['R1', [1.0, 2.0, 0.3], -90],
    ['R2', [-1.2, 2.0, 0.3], -90],
    ['R3', [1.0, -2.0, 0.3], 90],
    ['R4', [-1.2, -2.0, 0.3], 90],
  ].map(([id, p, yaw]) => ({
    id,
    model: MODEL_ID,
    base: { p_m: p, rpy_rad: [0, 0, deg(yaw)] },
    home_q_rad: HOME_Q.slice(),
    tool: structuredClone(TOOL),
  }));
  return {
    schema_version: 1,
    cell_id: 'ref_underbody_respot_4r',
    takt_s: 52,
    transfer_s: 10,
    utilization_target: 0.85, // ASSUMPTION
    clearance_margin_m: 0.02,
    robots,
    fixtures: FIXTURE_BOXES,
    zones: ZONES,
    mains_hz: 60,
    retract_m: 0.05,
  };
}

export function buildRobotModel() {
  const lim = [[-185, 185, 120], [-60, 76, 105], [-132, 180, 110], [-360, 360, 140], [-125, 125, 140], [-360, 360, 220]];
  return {
    schema_version: 1,
    model_id: MODEL_ID,
    name: 'FANUC R-2000iC/210F',
    reach_m: 2.655, // FANUC datasheet figure; not in Person A's document
    kinematics: {
      type: 'opw',
      a1_m: 0.312, a2_m: -0.225, b_m: 0.0,
      c1_m: 0.67, c2_m: 1.075, c3_m: 1.28, c4_m: 0.215,
      offsets_rad: [0, 0, deg(-90), 0, 0, deg(180)],
      sign_corrections: [1, 1, -1, -1, -1, -1],
      source: `ROS-Industrial ros-industrial/fanuc@${ROS_I_COMMIT}, fanuc_r2000ic_support/config/opw_parameters_r2000ic165f.yaml (${OPW_URL}). The package has no 210F OPW file; its 210F support commit states the 210F is kinematically equal to the 165F, and fixtures/mock/verify-fk.mjs checks these parameters against urdf/r2000ic210f_macro.xacro (${URDF_URL}).`,
    },
    joints: lim.map(([lo, hi, v], i) => ({
      name: `joint_${i + 1}`,
      min_rad: deg(lo),
      max_rad: deg(hi),
      vmax_rad_s: deg(v),
      source: {
        limits: `${URDF_URL} (joint_${i + 1} <limit lower/upper>)`,
        vmax: 'Person A contract v1 section 3 table (FANUC datasheet); equals the URDF velocity attribute',
      },
    })),
    timing: {
      t_acc_s: 0.5,
      settle_s: 0.25,
      calibration: 'MOCK: hand-tuned so a 50 mm spot-to-spot move is about 0.412 s (Person A target r2000ic-50mm-0.412s)',
      source: 'ASSUMPTION: mock values, not Person A calibration (fixtures/README.md)',
    },
    link_radii_m: {
      base: 0.35, upper_arm: 0.18, forearm: 0.15, wrist: 0.1,
      source: 'ASSUMPTION: mock capsule radii, not vendor data (fixtures/README.md)',
    },
  };
}
