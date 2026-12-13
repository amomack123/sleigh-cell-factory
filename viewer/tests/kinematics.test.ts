import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Mat3, RobotModel, Vec3 } from "@/contract/types";
import { add, axisAngle, matMul, matVec, rpyToR } from "@/kinematics/math";
import { chainFk, opwChain, opwFk } from "@/kinematics/opw";

const modelPath = fileURLToPath(new URL("../../fixtures/robots/r2000ic210f.json", import.meta.url));
const model = JSON.parse(readFileSync(modelPath, "utf8")) as RobotModel;

// URDF joint chain transcribed from r2000ic210f_macro.xacro (same reference the
// contract agent verified against; see fixtures/mock/verify-fk.mjs).
const URDF: { xyz: Vec3; axis: Vec3 }[] = [
  { xyz: [0, 0, 0.67], axis: [0, 0, 1] },
  { xyz: [0.312, 0, 0], axis: [0, 1, 0] },
  { xyz: [0, 0, 1.075], axis: [0, -1, 0] },
  { xyz: [0, 0, 0.225], axis: [-1, 0, 0] },
  { xyz: [1.28, 0, 0], axis: [0, -1, 0] },
  { xyz: [0.215, 0, 0], axis: [-1, 0, 0] },
];
const TOOL0_RPY: Vec3 = [Math.PI, -Math.PI / 2, 0];

function urdfFk(q: number[]): { p: Vec3; R: Mat3 } {
  let p: Vec3 = [0, 0, 0];
  let R: Mat3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  URDF.forEach((j, i) => {
    p = add(p, matVec(R, j.xyz));
    R = matMul(R, axisAngle(j.axis, q[i]));
  });
  return { p, R: matMul(R, rpyToR(TOOL0_RPY)) };
}

let seed = 424242;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const randomQ = () => model.joints.map((j) => j.min_rad + rand() * (j.max_rad - j.min_rad));

const posErr = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const rotErr = (A: Mat3, B: Mat3) =>
  Math.max(...A.flatMap((row, i) => row.map((v, j) => Math.abs(v - B[i][j]))));

describe("OPW forward kinematics", () => {
  it("matches the URDF tool0 chain over 1000 random joint vectors", () => {
    let maxP = 0;
    let maxR = 0;
    for (let n = 0; n < 1000; n++) {
      const q = randomQ();
      const a = opwFk(model.kinematics, q);
      const b = urdfFk(q);
      maxP = Math.max(maxP, posErr(a.p, b.p));
      maxR = Math.max(maxR, rotErr(a.R, b.R));
    }
    expect(maxP).toBeLessThan(1e-9);
    expect(maxR).toBeLessThan(1e-9);
  });

  it("home pose q=(0,0,0,0,-90deg,0) matches the URDF reference position", () => {
    const q = [0, 0, 0, 0, -Math.PI / 2, 0];
    const a = opwFk(model.kinematics, q);
    const b = urdfFk(q);
    expect(posErr(a.p, b.p)).toBeLessThan(1e-12);
    expect(rotErr(a.R, b.R)).toBeLessThan(1e-12);
  });
});

describe("renderable joint chain", () => {
  it("has 6 joints and the c4 end offset", () => {
    const chain = opwChain(model.kinematics);
    expect(chain.joints).toHaveLength(6);
    expect(chain.end).toEqual([0, 0, model.kinematics.c4_m]);
  });

  it("chainFk agrees with opwFk over 1000 random joint vectors", () => {
    let maxP = 0;
    let maxR = 0;
    for (let n = 0; n < 1000; n++) {
      const q = randomQ();
      const a = chainFk(model.kinematics, q);
      const b = opwFk(model.kinematics, q);
      maxP = Math.max(maxP, posErr(a.p, b.p));
      maxR = Math.max(maxR, rotErr(a.R, b.R));
    }
    expect(maxP).toBeLessThan(1e-9);
    expect(maxR).toBeLessThan(1e-9);
  });
});
