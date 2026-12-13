// Minimal 3D math for the kinematics layer. Pure TypeScript, no three.js.
import type { Mat3, Pose, PoseSpec, Vec3 } from "@/contract/types";

export const IDENTITY: Mat3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** R = Rz(yaw) * Ry(pitch) * Rx(roll), URDF convention (contract section 2). */
export function rpyToR([r, p, y]: Vec3): Mat3 {
  const cr = Math.cos(r), sr = Math.sin(r);
  const cp = Math.cos(p), sp = Math.sin(p);
  const cy = Math.cos(y), sy = Math.sin(y);
  return [
    [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr],
    [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr],
    [-sp, cp * sr, cp * cr],
  ];
}

export const matMul = (A: Mat3, B: Mat3): Mat3 =>
  A.map((row) => [
    row[0] * B[0][0] + row[1] * B[1][0] + row[2] * B[2][0],
    row[0] * B[0][1] + row[1] * B[1][1] + row[2] * B[2][1],
    row[0] * B[0][2] + row[1] * B[1][2] + row[2] * B[2][2],
  ]) as Mat3;

export const matVec = (A: Mat3, v: Vec3): Vec3 => [
  A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2],
  A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2],
  A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2],
];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Rotation about a unit axis (Rodrigues). */
export function axisAngle([x, y, z]: Vec3, a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C],
  ];
}

/** T1 * T2: apply T2 in the frame of T1. */
export const compose = (T1: Pose, T2: Pose): Pose => ({
  p: add(T1.p, matVec(T1.R, T2.p)),
  R: matMul(T1.R, T2.R),
});

export const poseFromSpec = (s: PoseSpec): Pose => ({ p: [...s.p_m], R: rpyToR(s.rpy_rad) });
