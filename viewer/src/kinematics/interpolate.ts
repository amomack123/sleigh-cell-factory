// Linear interpolation of joint angles between waypoints. No splines: the viewer
// must not invent motion (ground rule 3).
import type { Waypoint } from "@/contract/types";

/**
 * Joint angles at time t, linearly interpolated between the bracketing
 * waypoints. Clamps to the first/last waypoint outside the range.
 */
export function interpolateJoints(waypoints: Waypoint[], t: number, out?: number[]): number[] {
  const n = waypoints.length;
  const result = out ?? new Array<number>(waypoints[0].q_rad.length);
  if (n === 0) return result;
  if (t <= waypoints[0].t_s) {
    waypoints[0].q_rad.forEach((v, i) => (result[i] = v));
    return result;
  }
  if (t >= waypoints[n - 1].t_s) {
    waypoints[n - 1].q_rad.forEach((v, i) => (result[i] = v));
    return result;
  }
  // binary search for the bracketing interval
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (waypoints[mid].t_s <= t) lo = mid;
    else hi = mid;
  }
  const a = waypoints[lo], b = waypoints[hi];
  const span = b.t_s - a.t_s;
  const f = span > 0 ? (t - a.t_s) / span : 0;
  for (let i = 0; i < result.length; i++) {
    result[i] = a.q_rad[i] + f * (b.q_rad[i] - a.q_rad[i]);
  }
  return result;
}
