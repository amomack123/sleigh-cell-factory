// Decision D4 cross-check against the real fixtures: for every assigned spot in
// both plan bundles, FK(q_rad) followed by tool.tcp must land on the spot's
// p_m within 1 mm. If this fails, the two agents disagree on the kinematics;
// report the residuals, do not adjust numbers.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Body, Cell, Results, RobotModel } from "@/contract/types";
import { tcpWorld } from "@/kinematics/opw";

const load = (rel: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../fixtures/${rel}`, import.meta.url)), "utf8"));

const body = load("body.json") as Body;
const cell = load("cell.json") as Cell;
const model = load("robots/r2000ic210f.json") as RobotModel;
const spotPos = new Map(body.spots.map((s) => [s.id, s.p_m]));

describe("fixture cross-check (D4)", () => {
  for (const plan of ["results.json", "original/results.json"]) {
    it(`${plan}: every assigned spot within 1 mm`, () => {
      const results = load(plan) as Results;
      let maxMm = 0;
      let worst = "";
      let checked = 0;
      for (const s of results.spots) {
        if (!s.robot || !s.q_rad) continue;
        const instance = cell.robots.find((r) => r.id === s.robot);
        if (!instance) throw new Error(`spot ${s.spot} assigned to unknown robot ${s.robot}`);
        const tcp = tcpWorld(instance, model, s.q_rad).p;
        const target = spotPos.get(s.spot);
        if (!target) throw new Error(`unknown spot ${s.spot}`);
        const errMm =
          Math.hypot(tcp[0] - target[0], tcp[1] - target[1], tcp[2] - target[2]) * 1000;
        checked++;
        if (errMm > maxMm) {
          maxMm = errMm;
          worst = s.spot;
        }
      }
      console.log(`${plan}: ${checked} assigned spots, max FK residual ${maxMm.toFixed(6)} mm at ${worst}`);
      expect(checked).toBeGreaterThan(0);
      expect(maxMm).toBeLessThan(1);
    });
  }
});
