// Two independent implementations must agree: Person B's OPW FK (fixtures/mock/kinematics.mjs,
// itself verified against the URDF xacro) and the solver's FK that the viewer now draws with.
import { describe, expect, it } from "vitest";
import { opwFk as solverOpwFk } from "@/solver/kin";
import robot from "../../robots/fanuc_r2000ic_210f.json";
import { opwFk as bOpwFk } from "../../fixtures/mock/kinematics.mjs";

describe("solver FK vs Person B's independent FK", () => {
  it("agree to 1e-9 m and 1e-9 on rotation over 5,000 random joint vectors", () => {
    const k = robot.kinematics as never;
    let seed = 12345;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const lim = robot.joints.map((j: { min_rad: number; max_rad: number }) => [j.min_rad, j.max_rad]);
    let maxP = 0, maxR = 0;
    for (let n = 0; n < 5000; n++) {
      const q = lim.map(([a, b]: number[]) => a + (b - a) * rand());
      const A = solverOpwFk(k, q), B = bOpwFk(k, q);
      maxP = Math.max(maxP, ...A.p.map((v: number, i: number) => Math.abs(v - B.p[i])));
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) maxR = Math.max(maxR, Math.abs(A.R[i][j] - B.R[i][j]));
    }
    expect(maxP).toBeLessThan(1e-9);
    expect(maxR).toBeLessThan(1e-9);
  });
});
