// Contract types shared between the solver (Person A) and the viewer (Person B).
// Rule: only ever ADD fields. Units are in field names (_m, _rad, _s, _mm).

export type Vec3 = [number, number, number];
/** 3x3 rotation matrix, row-major: R[row][col]. */
export type Mat3 = [Vec3, Vec3, Vec3];
export interface Pose { p: Vec3; R: Mat3 }

/** Pose as written in files: position plus fixed-axis roll/pitch/yaw (URDF convention: R = Rz(yaw) Ry(pitch) Rx(roll)). */
export interface PoseSpec { p_m: Vec3; rpy_rad: Vec3 }

/** Axis-aligned box, world frame. */
export interface Box { id: string; min_m: Vec3; max_m: Vec3 }

// ---------------------------------------------------------------- robot library

export interface JointSpec {
  name: string;
  min_rad: number;
  max_rad: number;
  vmax_rad_s: number;
  source?: unknown;
}

export interface OpwParams {
  type: "opw";
  a1_m: number; a2_m: number; b_m: number;
  c1_m: number; c2_m: number; c3_m: number; c4_m: number;
  offsets_rad: number[];      // length 6
  sign_corrections: number[]; // length 6, each +1 or -1
  source?: string;
}

export interface RobotModel {
  schema_version: number;
  model_id: string;
  name: string;
  reach_m: number;
  kinematics: OpwParams;
  joints: JointSpec[];          // length 6
  amax_rad_s2: number[] | number | null;
  link_radii_m: { base: number; upper_arm: number; forearm: number; wrist: number; source?: string };
  [extra: string]: unknown;
}

// ---------------------------------------------------------------- body (input)

export interface SheetLayer { thickness_mm: number; material: string }

/** Plant weld schedule; when present it wins over the sheet-stack rule of thumb. */
export interface WeldSchedule {
  squeeze_cycles?: number;
  weld_cycles?: number;
  hold_cycles?: number;
  current_kA?: number;
  force_kN?: number;
  mains_hz?: number;
}

export interface Spot {
  id: string;
  p_m: Vec3;
  /** Surface normal; the gun approaches along -n. Re-normalized on load. */
  n: Vec3;
  sheet_stack: SheetLayer[];
  gun?: string;
  weld_schedule?: WeldSchedule;
}

export interface Body {
  schema_version: number;
  body_id: string;
  spots: Spot[];
  /** Coarse collision geometry for the body (boxes; SDF from mesh is a later upgrade). */
  obstacles?: Box[];
  mesh?: string;
}

// ---------------------------------------------------------------- cell (input)

export interface Tool {
  id: string;
  /** Flange -> TCP transform. TCP z-axis is the gun approach axis (points into the part). */
  tcp: PoseSpec;
  /** Capsule radius of the gun body, m. */
  radius_m: number;
  close_s?: number;
  open_s?: number;
}

export interface RobotInstance {
  id: string;
  model: string;          // RobotModel.model_id
  base: PoseSpec;         // world <- robot base_link
  home_q_rad: number[];   // length 6
  tool: Tool;
}

export interface Zone { id: string; box: Box }

/** Regression-only: bypass geometry with fixed numbers. */
export interface Overrides {
  /** travel_override_s[robot][from][to], keys are spot ids or "HOME". */
  travel_override_s?: Record<string, Record<string, Record<string, number>>>;
  /** Fixed occupancy intervals per robot per spot visit. */
  zone_override?: { robot: string; zone: string; spot: string; t0_s: number; t1_s: number }[];
  /** Fixed dwell per spot, s. */
  dwell_override_s?: Record<string, number>;
}

export interface Cell {
  schema_version: number;
  cell_id: string;
  takt_s: number;
  transfer_s: number;
  utilization_target: number;
  clearance_margin_m: number;
  robots: RobotInstance[];
  fixtures?: Box[];
  zones?: Zone[];
  overrides?: Overrides;
}

// ---------------------------------------------------------------- outputs (draft; additive only)

export interface CheckRecord {
  stage: "inputs" | "ik" | "clearance" | "allocation" | "zones" | "timing" | "takt";
  name: string;
  pass: boolean;
  value: number | string | null;
  limit: number | string | null;
  evidence: unknown;
}

export interface Waypoint { t_s: number; q_rad: number[] }

export interface RobotResult {
  robot: string;
  spots: string[];          // visit order, excluding HOME
  cycle_s: number;
  travel_s: number;
  weld_s: number;
  wait_s: number;
  waypoints?: Waypoint[];
}

export interface Results {
  schema_version: number;
  body_id: string;
  cell_id: string;
  mode: "geometry" | "override";
  takt_s: number;
  makespan_s: number;
  lower_bound_s: number;
  model_note: string;
  robots: RobotResult[];
  unreachable: { spot: string; reason: string; closest_miss_mm: number | null }[];
  interlocks: { robot: string; zone: string; request_after: string; released_by: string }[];
  moves: { spot: string; from: string; to: string; makespan_before_s: number; makespan_after_s: number; kept: boolean }[];
  infeasible: boolean;
}
