// Turns raw contract objects into a normalized SimulationModel. Components
// import the model, never raw JSON. Presentation-only derivations live here
// (decision D6): segment derivation from waypoints and the overall status rule.
import type {
  Body,
  Cell,
  CheckRecord,
  Results,
  RobotInstance,
  RobotModel,
  Spot,
  Vec3,
  Waypoint,
} from "@/contract/types";
import { tcpPosition } from "@/kinematics/opw";
import type { Bundle } from "./load";

/** Colours by robot index, from the baseline image: amber, blue, pink, green. */
export const ROBOT_COLORS = ["#f59e0b", "#3b82f6", "#ec4899", "#22c55e", "#a855f7", "#14b8a6"];
export const UNREACHABLE_COLOR = "#ff6f61"; // coral red

export type SegmentOp = "travel" | "weld" | "wait" | "home";

export interface SimSegment {
  op: SegmentOp;
  t_start_s: number;
  t_end_s: number;
  spot?: string;
  zone?: string;
  /** true when derived from waypoints by the viewer (D6), false when passed through from the solver. */
  derived: boolean;
}

/** The proposed additive RobotResult.segments field (optional, viewer falls back to derivation). */
interface ProposedSegment {
  op: SegmentOp;
  t_start_s: number;
  t_end_s: number;
  spot?: string;
  zone?: string;
}

export interface SimSpot {
  id: string;
  p_m: Vec3;
  n: Vec3;
  robot: string | null;
  q_rad: number[] | null;
  psi_rad: number | null;
  dwell_s: number;
  min_clearance_m: number | null;
  sheet_stack: Spot["sheet_stack"];
  unreachable: { reason: string; closest_miss_mm: number | null; detail: string } | null;
}

export interface SimRobot {
  id: string;
  index: number;
  color: string;
  instance: RobotInstance;
  model: RobotModel;
  /** null when the plan has no result row for this robot. */
  result: {
    spots: string[];
    cycle_s: number;
    travel_s: number;
    weld_s: number;
    wait_s: number;
    waypoints: Waypoint[] | null;
  } | null;
  segments: SimSegment[];
  /** TCP path through the waypoints, by forward kinematics. Empty without waypoints. */
  trajectory: Vec3[];
  overTakt: boolean;
}

export interface SimulationModel {
  planId: string;
  planLabel: string;
  body: Body;
  cell: Cell;
  results: Results;
  checks: CheckRecord[];
  robots: SimRobot[];
  spots: SimSpot[];
  duration_s: number;
  takt_s: number;
  makespan_s: number;
  /** PASS only when every check passes and infeasible is false (D6). */
  status: "PASS" | "FAIL";
  statusReasons: string[];
  model_note: string;
  timing_calibration: string;
  mock: boolean;
  /** true when no robot in this plan carries waypoints: robots render at home. */
  noWaypoints: boolean;
}

const Q_EPS = 1e-6;

function qEqual(a: number[], b: number[], eps = Q_EPS): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > eps) return false;
  return true;
}

interface QRun {
  t_start_s: number;
  t_end_s: number;
  q: number[];
}

/** Maximal runs of constant joint angles in the waypoint stream. */
function constantRuns(waypoints: Waypoint[]): QRun[] {
  const runs: QRun[] = [];
  for (const wp of waypoints) {
    const last = runs[runs.length - 1];
    if (last && qEqual(last.q, wp.q_rad)) {
      last.t_end_s = wp.t_s;
    } else {
      runs.push({ t_start_s: wp.t_s, t_end_s: wp.t_s, q: wp.q_rad });
    }
  }
  return runs;
}

/**
 * Derives per-robot segments from waypoints (D6). A stationary interval at a
 * spot's q_rad is a weld; motion between stationary intervals is travel; other
 * stationary intervals are waits; the moves from and to home_q_rad are home
 * moves. Weld holds are matched to the robot's visit order.
 */
export function deriveSegments(
  waypoints: Waypoint[],
  visitOrder: string[],
  spotQ: Map<string, number[]>,
  homeQ: number[]
): SimSegment[] {
  const runs = constantRuns(waypoints);
  const segments: SimSegment[] = [];
  let visitPtr = 0;

  const classify = (run: QRun): SimSegment => {
    if (qEqual(run.q, homeQ)) {
      return { op: "home", t_start_s: run.t_start_s, t_end_s: run.t_end_s, derived: true };
    }
    // match against the remaining visit order first, then anywhere
    for (let i = visitPtr; i < visitOrder.length; i++) {
      const q = spotQ.get(visitOrder[i]);
      if (q && qEqual(run.q, q)) {
        visitPtr = i + 1;
        return { op: "weld", t_start_s: run.t_start_s, t_end_s: run.t_end_s, spot: visitOrder[i], derived: true };
      }
    }
    for (const id of visitOrder) {
      const q = spotQ.get(id);
      if (q && qEqual(run.q, q)) {
        return { op: "weld", t_start_s: run.t_start_s, t_end_s: run.t_end_s, spot: id, derived: true };
      }
    }
    return { op: "wait", t_start_s: run.t_start_s, t_end_s: run.t_end_s, derived: true };
  };

  // Only runs with duration are stationary intervals; single waypoints between
  // them are motion points and merge into the surrounding travel segment.
  let travelStart: { t_s: number; q: number[] } | null = null;
  for (const run of runs) {
    const stationary = run.t_end_s - run.t_start_s > 1e-9;
    if (!stationary) {
      if (!travelStart) travelStart = { t_s: run.t_start_s, q: run.q };
      continue;
    }
    const seg = classify(run);
    if (travelStart && run.t_start_s - travelStart.t_s > 1e-9) {
      // The moves from and to home_q_rad are home moves (D6).
      const touchesHome = qEqual(travelStart.q, homeQ) || seg.op === "home";
      segments.push({
        op: touchesHome ? "home" : "travel",
        t_start_s: travelStart.t_s,
        t_end_s: run.t_start_s,
        spot: seg.op === "weld" ? seg.spot : undefined,
        derived: true,
      });
    }
    segments.push(seg);
    travelStart = { t_s: run.t_end_s, q: run.q };
  }
  return segments;
}

function passThroughSegments(raw: ProposedSegment[]): SimSegment[] {
  return raw.map((s) => ({
    op: s.op,
    t_start_s: s.t_start_s,
    t_end_s: s.t_end_s,
    spot: s.spot,
    zone: s.zone,
    derived: false,
  }));
}

/** Overall status (D6): PASS only when every check passes and infeasible is false. */
export function overallStatus(results: Results, checks: CheckRecord[]): { status: "PASS" | "FAIL"; reasons: string[] } {
  const reasons: string[] = [];
  if (results.infeasible) reasons.push("infeasible: no allocation meets takt");
  for (const c of checks) {
    if (!c.pass) reasons.push(`${c.stage}: ${c.name}`);
  }
  return { status: reasons.length === 0 ? "PASS" : "FAIL", reasons };
}

export function adapt(bundle: Bundle, planId: string, planLabel: string, mock: boolean): SimulationModel {
  const { body, cell, results, checks, models } = bundle;

  const spotQ = new Map<string, number[]>();
  const spotRobot = new Map<string, string | null>();
  for (const s of results.spots) {
    spotRobot.set(s.spot, s.robot);
    if (s.q_rad) spotQ.set(s.spot, s.q_rad);
  }
  const unreachableBySpot = new Map(results.unreachable.map((u) => [u.spot, u]));

  const spots: SimSpot[] = body.spots.map((s) => {
    const r = results.spots.find((x) => x.spot === s.id);
    const u = unreachableBySpot.get(s.id);
    return {
      id: s.id,
      p_m: s.p_m,
      n: s.n,
      robot: r?.robot ?? null,
      q_rad: r?.q_rad ?? null,
      psi_rad: r?.psi_rad ?? null,
      dwell_s: r?.dwell_s ?? 0,
      min_clearance_m: r?.min_clearance_m ?? null,
      sheet_stack: s.sheet_stack,
      unreachable: u ? { reason: u.reason, closest_miss_mm: u.closest_miss_mm, detail: u.detail } : null,
    };
  });

  const robots: SimRobot[] = cell.robots.map((instance, index) => {
    const model = models[instance.model];
    if (!model) throw new Error(`Robot model "${instance.model}" for ${instance.id} is not loaded`);
    const rr = results.robots.find((r) => r.robot === instance.id) ?? null;
    const waypoints = rr?.waypoints && rr.waypoints.length > 0 ? rr.waypoints : null;
    let segments: SimSegment[] = [];
    if (rr) {
      const proposed = (rr as unknown as { segments?: ProposedSegment[] }).segments;
      if (Array.isArray(proposed) && proposed.length > 0) {
        segments = passThroughSegments(proposed);
      } else if (waypoints) {
        segments = deriveSegments(waypoints, rr.spots, spotQ, instance.home_q_rad);
      }
    }
    let trajectory: Vec3[] = [];
    if (waypoints) {
      const stride = Math.max(1, Math.floor(waypoints.length / 600));
      trajectory = waypoints.filter((_, i) => i % stride === 0 || i === waypoints.length - 1).map((wp) => tcpPosition(instance, model, wp.q_rad));
    }
    return {
      id: instance.id,
      index,
      color: ROBOT_COLORS[index % ROBOT_COLORS.length],
      instance,
      model,
      result: rr
        ? { spots: rr.spots, cycle_s: rr.cycle_s, travel_s: rr.travel_s, weld_s: rr.weld_s, wait_s: rr.wait_s, waypoints }
        : null,
      segments,
      trajectory,
      overTakt: rr ? rr.cycle_s > results.takt_s : false,
    };
  });

  // The shared time scale always reaches takt so the Gantt takt marker is on-plot.
  const duration = Math.max(
    ...robots.map((r) => (r.result?.waypoints?.length ? r.result.waypoints[r.result.waypoints.length - 1].t_s : 0)),
    ...robots.map((r) => r.result?.cycle_s ?? 0),
    results.makespan_s,
    results.takt_s
  );

  const { status, reasons } = overallStatus(results, checks);
  const noWaypoints = robots.every((r) => !r.result?.waypoints);

  return {
    planId,
    planLabel,
    body,
    cell,
    results,
    checks,
    robots,
    spots,
    duration_s: duration,
    takt_s: results.takt_s,
    makespan_s: results.makespan_s,
    status,
    statusReasons: reasons,
    model_note: results.model_note,
    timing_calibration: results.timing_calibration,
    mock,
    noWaypoints,
  };
}
