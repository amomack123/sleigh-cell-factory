// Forward kinematics for drawing. Poses come from the SOLVER's own kinematics (src/solver/, copied
// from ../solver by scripts/sync-solver.mjs), so the viewer draws arms exactly where the solver
// planned them. The renderable joint chain below is derived from the OPW parameters and is tested
// to agree with the solver's FK.
// Convention (decision D4): theta_i = q_rad[i] * sign_corrections[i] - offsets_rad[i].
// Tool.tcp is applied to the OPW end frame, which equals the URDF tool0 frame.
import type { OpwParams, Pose, RobotInstance, RobotModel, Vec3 } from "@/contract/types";
import { fk as solverFk, opwFk as solverOpwFk, placeRobot } from "@/solver/kin";
import { axisAngle, compose, IDENTITY, matVec } from "./math";

function internalAngles(k: OpwParams, q: number[]): number[] {
  return q.map((qi, i) => qi * k.sign_corrections[i] - k.offsets_rad[i]);
}

/** OPW forward kinematics (solver implementation): OPW end frame (URDF tool0) in base_link. */
export function opwFk(k: OpwParams, q: number[]): Pose {
  return solverOpwFk(k, q) as Pose;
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

/** World pose of the TCP: base * FK(q) * tool.tcp (decision D4), computed by the solver. */
export function tcpWorld(instance: RobotInstance, model: RobotModel, q: number[]): Pose {
  return solverFk(placeRobot(instance as never, model as never), q).tip as Pose;
}

/** TCP position only, for trajectory sampling. */
export function tcpPosition(instance: RobotInstance, model: RobotModel, q: number[]): Vec3 {
  return tcpWorld(instance, model, q).p;
}

export { internalAngles, matVec };
