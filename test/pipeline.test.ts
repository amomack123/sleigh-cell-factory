// End-to-end pipeline on the reference station: invariants that must hold on every run, the takt
// loop at a tight takt, determinism, and verify reproducing every verdict from results.json alone.
import { describe, expect, it } from "vitest";
import bodyJson from "../fixtures/reference_station/body.json";
import cellJson from "../fixtures/reference_station/cell.json";
import robotJson from "../robots/fanuc_r2000ic_210f.json";
import { canonicalJson } from "../solver/hash";
import { loadBody, loadCell, loadRobotModel } from "../solver/io";
import { computeChecks, run } from "../solver/pipeline";
import type { Results } from "../solver/types";

const body = loadBody(structuredClone(bodyJson)).value;
const cell = loadCell(structuredClone(cellJson)).value;
const model = loadRobotModel(structuredClone(robotJson)).value;
const models = { [model.model_id]: model };
const slice = { ...body, spots: body.spots.filter((_, i) => i % 4 === 0) };

describe("pipeline on the full station", async () => {
  const out = await run(body, cell, models);
  const res = out.results;
  const check = (stage: string, prefix: string) => out.checks.filter((c) => c.stage === stage && c.name.startsWith(prefix));

  it("assigns every reachable spot exactly once and lists the rest as unreachable with a reason", () => {
    const assigned = res.robots.flatMap((r) => r.spots);
    expect(new Set(assigned).size).toBe(assigned.length);
    const unreach = res.unreachable.map((u) => u.spot);
    expect(assigned.length + unreach.length).toBe(body.spots.length);
    expect(unreach.every((id) => id.startsWith("TN"))).toBe(true);
    for (const u of res.unreachable) expect(u.reason).toBeTruthy();
  });

  it("timelines are contiguous and add up to the reported cycle", () => {
    for (const r of res.robots) {
      const tl = r.timeline!;
      expect(tl[0].t0_s).toBe(0);
      for (let k = 1; k < tl.length; k++) expect(Math.abs(tl[k].t0_s - tl[k - 1].t1_s)).toBeLessThan(2e-4);
      expect(Math.abs(tl[tl.length - 1].t1_s - r.cycle_s)).toBeLessThan(2e-4);
      expect(Math.abs(r.travel_s + r.weld_s + r.wait_s - r.cycle_s)).toBeLessThan(5e-4);
      const wps = r.waypoints!;
      for (let k = 1; k < wps.length; k++) expect(wps[k].t_s).toBeGreaterThanOrEqual(wps[k - 1].t_s);
    }
  });

  it("keeps robots apart and meets takt at the default 52 s", () => {
    expect(check("zones", "no two robots within")[0].pass).toBe(true);
    expect(res.makespan_s).toBeLessThanOrEqual(res.available_s!);
    expect(res.infeasible).toBe(false);
    expect(res.makespan_s).toBeGreaterThanOrEqual(res.lower_bound_s - 1e-6);
    expect(check("allocation", "MILP solver status")[0].pass).toBe(true);
  });

  it("weld poses re-verify: FK, joint limits, clearance", () => {
    for (const st of ["ik", "clearance"]) for (const c of out.checks.filter((c) => c.stage === st && !c.name.includes("path clearance"))) expect(c.pass, `${c.stage}: ${c.name}`).toBe(true);
  });

  it("verify reproduces every verdict from results.json + inputs alone", () => {
    const fromDisk = JSON.parse(JSON.stringify(res)) as Results;
    const again = new Map(computeChecks(fromDisk, body, cell, models).map((c) => [`${c.stage}|${c.name}`, c.pass]));
    for (const c of out.checks) if (again.has(`${c.stage}|${c.name}`)) expect(again.get(`${c.stage}|${c.name}`), `${c.stage}: ${c.name}`).toBe(c.pass);
  });
});

describe("pipeline takt loop", () => {
  it("at a takt below the lower bound it tries moves, logs them, and declares infeasible", async () => {
    const out = await run(slice, cell, models, { takt_s: cell.transfer_s + 3 });
    expect(out.results.infeasible).toBe(true);
    expect(out.results.moves.length).toBeGreaterThan(0);
    const v = out.checks.find((c) => c.stage === "takt" && c.name === "station verdict")!;
    expect(v.pass).toBe(false);
  });

  it("is deterministic: two runs give byte-identical results", async () => {
    const a = await run(slice, cell, models);
    const b = await run(slice, cell, models);
    expect(canonicalJson(a.results)).toBe(canonicalJson(b.results));
    expect(canonicalJson(a.checks)).toBe(canonicalJson(b.checks));
  });

  it("slice allocation snapshot", async () => {
    const out = await run(slice, cell, models);
    const byRobot = Object.fromEntries(out.results.robots.map((r) => [r.robot, [...r.spots].sort().join(" ")]));
    expect(byRobot).toMatchInlineSnapshot(`
      {
        "R1": "FRL03 FRL07 FRL11 RKL09 RKL13 RKL17 RKL21 XFL03 XFL07",
        "R2": "RKL01 RKL05 RLU01 RRL01 RRL05 RRL09 RRL13 XRL01 XRL05",
        "R3": "FRR04 FRR08 RKR12 RKR16 RKR20 XFR04",
        "R4": "RKR04 RKR08 RRR04 RRR08 RRR12 RRU01 XRR02 XRR06",
      }
    `);
  });
});
