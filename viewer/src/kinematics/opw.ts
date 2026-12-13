// OPW forward kinematics and a renderable joint chain derived from the OPW parameters.
// Convention (decision D4): theta_i = q_rad[i] * sign_corrections[i] - offsets_rad[i].
// Tool.tcp is applied to the OPW end frame, which equals the URDF tool0 frame.
import type { OpwParams, Pose, RobotInstance, RobotModel, Vec3 } from "@/contract/types";
import { axisAngle, compose, IDENTITY, matMul, matVec, poseFromSpec } from "./math";

function internalAngles(k: OpwParams, q: number[]): number[] {
  return q.map((qi, i) => qi * k.sign_corrections[i] - k.offsets_rad[i]);
}

/**
 * OPW forward kinematics: pose of the OPW end frame (URDF tool0) in the robot
 * base_link frame. Same formulas as the reference implementation in
 * fixtures/mock/kinematics.mjs, which was verified against the URDF chain.
 */
export function opwFk(k: OpwParams, q: number[]): Pose {
  const t = internalAngles(k, q);
  const psi3 = Math.atan2(k.a2_m, k.c3_m);
  const kk = Math.hypot(k.a2_m, k.c3_m);
  const cx1 = k.c2_m * Math.sin(t[1]) + kk * Math.sin(t[1] + t[2] + psi3) + k.a1_m;
  const cy1 = k.b_m;
  const cz1 = k.c2_m * Math.cos(t[1]) + kk * Math.cos(t[1] + t[2] + psi3);
  const c0: Vec3 = [
    cx1 * Math.cos(t[0]) - cy1 * Math.sin(t[0]),
    cx1 * Math.sin(t[0]) + cy1 * Math.cos(t[0]),
    cz1 + k.c1_m,
  ];
  const [s1, s2, s3, s4, s5, s6] = t.map(Math.sin);
  const [c1, c2, c3, c4, c5, c6] = t.map(Math.cos);
  const r0c = [
    [c1 * c2 * c3 - c1 * s2 * s3, -s1, c1 * c2 * s3 + c1 * s2 * c3],
    [s1 * c2 * c3 - s1 * s2 * s3, c1, s1 * c2 * s3 + s1 * s2 * c3],
    [-s2 * c3 - c2 * s3, 0, -s2 * s3 + c2 * c3],
  ] as const;
  const rce = [
    [c4 * c5 * c6 - s4 * s6, -c4 * c5 * s6 - s4 * c6, c4 * s5],
    [s4 * c5 * c6 + c4 * s6, -s4 * c5 * s6 + c4 * c6, s4 * s5],
    [-s5 * c6, s5 * s6, c5],
  ] as const;
  const R = matMul(r0c as unknown as Pose["R"], rce as unknown as Pose["R"]);
  const p: Vec3 = [c0[0] + R[0][2] * k.c4_m, c0[1] + R[1][2] * k.c4_m, c0[2] + R[2][2] * k.c4_m];
  return { p, R };
}

/**
 * A revolute joint in the renderable chain: a fixed offset in the parent joint
 * frame, then a rotation about `axis` by the OPW internal angle theta_i.
 * Derived from the OPW parameter geometry:
 *   J1 z at (0,0,c1); J2 y at (a1,0,c1); J3 y at (a1,0,c1+c2);
 *   J4 z at the wrist centre; J5 y and J6 z at the same centre; end offset (0,0,c4).
 */
export interface ChainJoint {
  offset: Vec3;
  axis: Vec3;
}

export interface JointChain {
  joints: ChainJoint[]; // length 6
  end: Vec3; // fixed offset from joint 6 frame to the OPW end frame (tool0)
}

export function opwChain(k: OpwParams): JointChain {
  return {
    joints: [
      { offset: [0, 0, k.c1_m], axis: [0, 0, 1] },
      { offset: [k.a1_m, 0, 0], axis: [0, 1, 0] },
      { offset: [0, 0, k.c2_m], axis: [0, 1, 0] },
      { offset: [k.a2_m, 0, k.c3_m], axis: [0, 0, 1] },
      { offset: [0, 0, 0], axis: [0, 1, 0] },
      { offset: [0, 0, 0], axis: [0, 0, 1] },
    ],
    end: [0, 0, k.c4_m],
  };
}

/** FK through the renderable chain. Must agree with opwFk (guarded by tests). */
export function chainFk(k: OpwParams, q: number[]): Pose {
  const chain = opwChain(k);
  const t = internalAngles(k, q);
  let T: Pose = { p: [0, 0, 0], R: IDENTITY };
  chain.joints.forEach((j, i) => {
    T = compose(T, { p: j.offset, R: axisAngle(j.axis, t[i]) });
  });
  return compose(T, { p: chain.end, R: IDENTITY });
}

/** World pose of the TCP: base * FK(q) * tool.tcp (decision D4). */
export function tcpWorld(instance: RobotInstance, model: RobotModel, q: number[]): Pose {
  return compose(compose(poseFromSpec(instance.base), opwFk(model.kinematics, q)), poseFromSpec(instance.tool.tcp));
}

/** TCP position only, for trajectory sampling. */
export function tcpPosition(instance: RobotInstance, model: RobotModel, q: number[]): Vec3 {
  return tcpWorld(instance, model, q).p;
}

export { internalAngles, matVec };
