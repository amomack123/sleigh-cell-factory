import { describe, expect, it } from "vitest";
import { interpolateJoints } from "@/kinematics/interpolate";
import type { Waypoint } from "@/contract/types";

const wps: Waypoint[] = [
  { t_s: 0, q_rad: [0, 0, 0, 0, 0, 0] },
  { t_s: 2, q_rad: [1, 2, 3, 4, 5, 6] },
  { t_s: 4, q_rad: [1, 2, 3, 4, 5, 6] },
  { t_s: 6, q_rad: [3, 0, -3, 0, 3, 0] },
];

describe("linear waypoint interpolation", () => {
  it("returns exact joint angles at waypoints", () => {
    for (const wp of wps) {
      expect(interpolateJoints(wps, wp.t_s)).toEqual(wp.q_rad);
    }
  });

  it("interpolates linearly between waypoints", () => {
    const q = interpolateJoints(wps, 1);
    expect(q[0]).toBeCloseTo(0.5, 12);
    expect(q[5]).toBeCloseTo(3, 12);
  });

  it("holds a constant stretch exactly (no drift)", () => {
    expect(interpolateJoints(wps, 3)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("clamps outside the range", () => {
    expect(interpolateJoints(wps, -5)).toEqual(wps[0].q_rad);
    expect(interpolateJoints(wps, 99)).toEqual(wps[wps.length - 1].q_rad);
  });

  it("handles sign changes linearly", () => {
    const q = interpolateJoints(wps, 5);
    expect(q[0]).toBeCloseTo(2, 12);
    expect(q[2]).toBeCloseTo(0, 12);
  });
});
