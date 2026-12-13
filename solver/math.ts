import type { Mat3, Pose, PoseSpec, Vec3 } from "./types";

export const DEG = Math.PI / 180;

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec3): Vec3 => scale(a, 1 / norm(a));
export const dist = (a: Vec3, b: Vec3): number => norm(sub(a, b));

export const I3 = (): Mat3 => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export function matMul(A: Mat3, B: Mat3): Mat3 {
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]] as Mat3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      C[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j];
  return C;
}
export const matVec = (A: Mat3, v: Vec3): Vec3 => [dot(A[0], v), dot(A[1], v), dot(A[2], v)];
export const transpose = (A: Mat3): Mat3 => [
  [A[0][0], A[1][0], A[2][0]],
  [A[0][1], A[1][1], A[2][1]],
  [A[0][2], A[1][2], A[2][2]],
];
/** Column j of a matrix. */
export const col = (A: Mat3, j: number): Vec3 => [A[0][j], A[1][j], A[2][j]];
export const fromCols = (x: Vec3, y: Vec3, z: Vec3): Mat3 => [
  [x[0], y[0], z[0]],
  [x[1], y[1], z[1]],
  [x[2], y[2], z[2]],
];

export function rotX(t: number): Mat3 { const c = Math.cos(t), s = Math.sin(t); return [[1, 0, 0], [0, c, -s], [0, s, c]]; }
export function rotY(t: number): Mat3 { const c = Math.cos(t), s = Math.sin(t); return [[c, 0, s], [0, 1, 0], [-s, 0, c]]; }
export function rotZ(t: number): Mat3 { const c = Math.cos(t), s = Math.sin(t); return [[c, -s, 0], [s, c, 0], [0, 0, 1]]; }
/** Rotation about a unit axis (Rodrigues). */
export function rotAxis(k: Vec3, t: number): Mat3 {
  const c = Math.cos(t), s = Math.sin(t), v = 1 - c;
  const [x, y, z] = k;
  return [
    [c + x * x * v, x * y * v - z * s, x * z * v + y * s],
    [y * x * v + z * s, c + y * y * v, y * z * v - x * s],
    [z * x * v - y * s, z * y * v + x * s, c + z * z * v],
  ];
}

/** URDF fixed-axis rpy: R = Rz(yaw) * Ry(pitch) * Rx(roll). */
export const rpyToMat = ([r, p, y]: Vec3): Mat3 => matMul(rotZ(y), matMul(rotY(p), rotX(r)));

export const poseFromSpec = (s: PoseSpec): Pose => ({ p: [...s.p_m] as Vec3, R: rpyToMat(s.rpy_rad) });
export const compose = (A: Pose, B: Pose): Pose => ({ p: add(A.p, matVec(A.R, B.p)), R: matMul(A.R, B.R) });
export function invert(A: Pose): Pose {
  const Rt = transpose(A.R);
  return { p: scale(matVec(Rt, A.p), -1), R: Rt };
}
export const identityPose = (): Pose => ({ p: [0, 0, 0], R: I3() });

/** Geodesic angle between two rotations, rad. */
export function rotAngle(A: Mat3, B: Mat3): number {
  const M = matMul(transpose(A), B);
  const c = (M[0][0] + M[1][1] + M[2][2] - 1) / 2;
  return Math.acos(Math.max(-1, Math.min(1, c)));
}

/** Wrap an angle to (-pi, pi]. */
export function wrapPi(a: number): number {
  let x = a % (2 * Math.PI);
  if (x <= -Math.PI) x += 2 * Math.PI;
  if (x > Math.PI) x -= 2 * Math.PI;
  return x;
}

/** Deterministic PRNG (mulberry32) for tests and sampling; never Math.random. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
