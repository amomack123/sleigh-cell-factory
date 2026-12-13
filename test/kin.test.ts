import { describe, expect, it } from "vitest";
import robotJson from "../robots/fanuc_r2000ic_210f.json";
import { loadRobotModel } from "../solver/io";
import {
  compose, DEG, dot, I3, matVec, poseFromSpec, rng, rotAngle, rotAxis, rpyToMat, dist, col,
} from "../solver/math";
import {
  capsules, fk, fkError, ik, nearestBranch, opwFk, opwIk, placeRobot, spotFrame, withinLimits,
} from "../solver/kin";
import type { Pose, RobotInstance, Vec3 } from "../solver/types";

const model = loadRobotModel(structuredClone(robotJson)).value;
const K = model.kinematics;

/**
 * Independent FK straight from ros-industrial/fanuc r2000ic210f_macro.xacro:
 * each joint is (origin xyz, axis), all origins have rpy 0; tool0 is rpy(pi, -pi/2, 0) on link_6.
 */
const URDF: { xyz: Vec3; axis: Vec3 }[] = [
  { xyz: [0, 0, 0.67], axis: [0, 0, 1] },
  { xyz: [0.312, 0, 0], axis: [0, 1, 0] },
  { xyz: [0, 0, 1.075], axis: [0, -1, 0] },
  { xyz: [0, 0, 0.225], axis: [-1, 0, 0] },
  { xyz: [1.28, 0, 0], axis: [0, -1, 0] },
  { xyz: [0.215, 0, 0], axis: [-1, 0, 0] },
];
function urdfFk(q: number[]): Pose {
  let T: Pose = { p: [0, 0, 0], R: I3() };
  URDF.forEach((j, i) => {
    T = compose(T, { p: j.xyz, R: I3() });
    T = compose(T, { p: [0, 0, 0], R: rotAxis(j.axis, q[i]) });
  });
  return compose(T, { p: [0, 0, 0], R: rpyToMat([Math.PI, -Math.PI / 2, 0]) });
}

function randomQ(r: () => number): number[] {
  return model.joints.map((j) => j.min_rad + (j.max_rad - j.min_rad) * r());
}
const angDiff = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe("robot library", () => {
  it("has the published R-2000iC/210F joint data", () => {
    const deg = (x: number) => Math.round((x / DEG) * 1000) / 1000;
    expect(model.joints.map((j) => [deg(j.min_rad), deg(j.max_rad)])).toEqual([
      [-185, 185], [-60, 76], [-132, 180], [-360, 360], [-125, 125], [-360, 360],
    ]);
    // datasheet total ranges: 370, 136, 312, 720, 250, 720
    expect(model.joints.map((j) => deg(j.max_rad - j.min_rad))).toEqual([370, 136, 312, 720, 250, 720]);
    expect(model.joints.map((j) => deg(j.vmax_rad_s))).toEqual([120, 105, 110, 140, 140, 220]);
  });
});

describe("OPW forward kinematics", () => {
  it("matches the URDF chain at the zero pose (wrist at x=1.592, z=1.970)", () => {
    const T = opwFk(K, [0, 0, 0, 0, 0, 0]);
    const U = urdfFk([0, 0, 0, 0, 0, 0]);
    expect(T.p[0]).toBeCloseTo(1.592 + 0.215, 9);
    expect(T.p[2]).toBeCloseTo(1.97, 9);
    expect(dist(T.p, U.p)).toBeLessThan(1e-12);
    expect(rotAngle(T.R, U.R)).toBeLessThan(1e-9);
  });

  it("matches the independent URDF chain on 2,000 random joint vectors", () => {
    const r = rng(1);
    for (let i = 0; i < 2000; i++) {
      const q = randomQ(r);
      const T = opwFk(K, q), U = urdfFk(q);
      expect(dist(T.p, U.p)).toBeLessThan(1e-9);
      expect(rotAngle(T.R, U.R)).toBeLessThan(1e-7);
    }
  });
});

describe("OPW inverse kinematics", () => {
  it("FK(IK(x)) = x within 1e-6 m on 10,000 random reachable poses, and recovers the source config", () => {
    const r = rng(42);
    let total = 0, worstPos = 0, worstRot = 0, inLimits = 0;
    for (let i = 0; i < 10000; i++) {
      const q = randomQ(r);
      const T = opwFk(K, q);
      const sols = opwIk(K, T);
      expect(sols.length).toBeGreaterThan(0);
      for (const s of sols) {
        const F = opwFk(K, s);
        worstPos = Math.max(worstPos, dist(F.p, T.p));
        worstRot = Math.max(worstRot, rotAngle(F.R, T.R));
        total++;
        if (withinLimits(model, s)) inLimits++;
      }
      // the generating configuration must be one of the solutions (mod 2pi)
      const found = sols.some((s) => s.every((v, j) => angDiff(v, q[j]) < 1e-6));
      if (!found) throw new Error(`source config not recovered for q=${q.map((v) => (v / DEG).toFixed(2))}`);
    }
    expect(worstPos).toBeLessThan(1e-6);
    expect(worstRot).toBeLessThan(1e-6);
    expect(total).toBeGreaterThan(10000);
    expect(inLimits).toBeGreaterThan(10000); // at least the source config each time
  });

  it("returns 8 distinct solutions for a generic pose", () => {
    const T = opwFk(K, [0.3, 0.2, -0.4, 0.5, 0.7, -0.2]);
    const sols = opwIk(K, T);
    expect(sols).toHaveLength(8);
    for (let a = 0; a < 8; a++)
      for (let b = a + 1; b < 8; b++)
        expect(sols[a].some((v, j) => angDiff(v, sols[b][j]) > 1e-6)).toBe(true);
  });

  it("returns no solution for a target beyond reach", () => {
    expect(opwIk(K, { p: [3.5, 0, 0.67], R: I3() })).toHaveLength(0);
  });

  it("nearestBranch keeps FK and stays in limits", () => {
    const q = [0, 0, 0, 3.0, 0.5, -3.0];
    const moved = nearestBranch(model, q, [0, 0, 0, -3.5, 0, 3.5]);
    expect(moved[3]).toBeCloseTo(3.0 - 2 * Math.PI, 12);
    expect(moved[5]).toBeCloseTo(-3.0 + 2 * Math.PI, 12);
    expect(withinLimits(model, moved)).toBe(true);
    expect(dist(opwFk(K, q).p, opwFk(K, moved).p)).toBeLessThan(1e-9);
  });
});

describe("placed robot with base pose and gun TCP", () => {
  const inst: RobotInstance = {
    id: "R1",
    model: model.model_id,
    base: { p_m: [-2.0, 1.2, 0.0], rpy_rad: [0, 0, -Math.PI / 2] },
    home_q_rad: [0, 0, 0, 0, -Math.PI / 2, 0],
    tool: { id: "servo_c_gun", tcp: { p_m: [0.45, 0, 0.12], rpy_rad: [0, Math.PI / 2, 0] }, radius_m: 0.25, throat_m: 0.15, close_s: 0.15, open_s: 0.1 },
  };
  const rob = placeRobot(inst, model);

  it("FK(IK(spot frame)) hits the world TCP target for every solution", () => {
    const r = rng(7);
    let hits = 0;
    for (let i = 0; i < 2000; i++) {
      const q = randomQ(r);
      const target = fk(rob, q).tip;
      for (const s of ik(rob, target)) {
        const e = fkError(rob, s, target);
        expect(e.pos_m).toBeLessThan(1e-6);
        expect(e.rot_rad).toBeLessThan(1e-6);
        hits++;
      }
    }
    expect(hits).toBeGreaterThan(2000);
  });

  it("spot frames point the gun into the surface and sweep psi about that axis", () => {
    const n: Vec3 = [0, 0.6, 0.8];
    for (const psi of [0, 1, 2.5]) {
      const F = spotFrame([0, 0, 0], n, psi);
      expect(dot(col(F.R, 2), n)).toBeCloseTo(-1, 12);
    }
    const a = spotFrame([0, 0, 0], n, 0), b = spotFrame([0, 0, 0], n, Math.PI / 2);
    expect(dot(col(a.R, 0), col(b.R, 0))).toBeCloseTo(0, 12);
  });

  it("capsules run base -> shoulder -> elbow -> wrist -> TCP", () => {
    const q = inst.home_q_rad;
    const caps = capsules(rob, q);
    expect(caps.map((c) => c.name)).toEqual(["base", "upper_arm", "forearm", "gun"]);
    expect(dist(caps[1].a, caps[1].b)).toBeCloseTo(K.c2_m, 9);
    expect(dist(caps[2].a, caps[2].b)).toBeCloseTo(Math.hypot(K.a2_m, K.c3_m), 9);
    expect(dist(caps[3].b, fk(rob, q).tip.p)).toBeCloseTo(inst.tool.throat_m + caps[3].r, 12);
    expect(dist(caps[0].a, matVec(I3(), poseFromSpec(inst.base).p))).toBe(0);
  });
});
