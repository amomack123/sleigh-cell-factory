// Fixed spot -> robot pins (cellplan run --assignment), used by Person B's replanning loop to evaluate
// a proposed reassignment, and verify's replay catching an edited number no check looks at.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import bodyJson from "../fixtures/reference_station/body.json";
import cellJson from "../fixtures/reference_station/cell.json";
import robotJson from "../robots/fanuc_r2000ic_210f.json";
import { loadBody, loadCell, loadRobotModel } from "../solver/io";
import { run } from "../solver/pipeline";

const body = loadBody(structuredClone(bodyJson)).value;
const cell = loadCell(structuredClone(cellJson)).value;
const model = loadRobotModel(structuredClone(robotJson)).value;
const models = { [model.model_id]: model };
const slice = { ...body, spots: body.spots.filter((_, i) => i % 4 === 0) };

describe("assignment pins", async () => {
  const base = await run(slice, cell, models);
  // a spot the solver gave to one robot that another robot also reaches
  const moved = base.results.spots.find((s) => s.robot && s.robot !== "R1" && !s.spot.startsWith("TN"))!;
  const tunnel = base.results.unreachable[0]?.spot;

  it("applies a reachable pin, keeps it through rebalancing, and reports it", async () => {
    // find a robot other than the solver's choice that the reach stage allows
    for (const target of ["R1", "R2", "R3", "R4"].filter((r) => r !== moved.robot)) {
      const out = await run(slice, cell, models, { assignment: [{ spot: moved.spot, robot: target }] });
      const pin = out.results.assignment_override!.pins[0];
      if (!pin.honoured) continue;
      expect(out.results.spots.find((s) => s.spot === moved.spot)!.robot).toBe(target);
      const c = out.checks.find((c) => c.name.startsWith("assignment overrides"))!;
      expect(c.pass).toBe(true);
      return;
    }
    throw new Error(`no alternative robot reaches ${moved.spot}`);
  });

  it("refuses a pin the robot cannot reach, with the reach reason, and fails loudly", async () => {
    expect(tunnel).toBeTruthy();
    const out = await run(slice, cell, models, { assignment: [{ spot: tunnel!, robot: "R1" }] });
    const pin = out.results.assignment_override!.pins[0];
    expect(pin.honoured).toBe(false);
    expect(pin.reason).toMatch(/cannot reach/);
    expect(out.results.spots.find((s) => s.spot === tunnel)!.robot).toBeNull();
    expect(out.checks.find((c) => c.name.startsWith("assignment overrides"))!.pass).toBe(false);
  });

  it("rejects unknown spots and robots without applying them", async () => {
    const out = await run(slice, cell, models, { assignment: [{ spot: "NOPE", robot: "R1" }, { spot: moved.spot, robot: "R9" }] });
    expect(out.results.assignment_override!.pins.map((p) => p.honoured)).toEqual([false, false]);
  });

  it("a run without pins has no override record (output unchanged for existing callers)", () => {
    expect(base.results.assignment_override).toBeUndefined();
    expect(base.checks.some((c) => c.name.startsWith("assignment overrides"))).toBe(false);
  });
});

describe("verify replay", () => {
  it("passes integrity on a fresh bundle and catches an edited cycle_s", () => {
    const dir = mkdtempSync(join(tmpdir(), "cellplan-verify-"));
    const b = join(dir, "body.json");
    writeFileSync(b, JSON.stringify(slice));
    const cli = ["tsx", "cli/cellplan.ts"];
    const sh = (args: string[]) => {
      try { return { code: 0, err: execFileSync("npx", [...cli, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; }
      catch (e) { const x = e as { status: number; stderr: string }; return { code: x.status, err: x.stderr }; }
    };
    sh(["run", "--body", b, "--cell", "fixtures/reference_station/cell.json", "--out", join(dir, "out")]);
    const ok = sh(["verify", join(dir, "out")]);
    expect(ok.err).toMatch(/0 integrity problems/);
    cpSync(join(dir, "out"), join(dir, "tampered"), { recursive: true });
    const p = join(dir, "tampered", "results.json");
    const r = JSON.parse(readFileSync(p, "utf8"));
    r.robots[0].cycle_s += 1;
    writeFileSync(p, JSON.stringify(r));
    const bad = sh(["verify", join(dir, "tampered")]);
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/\$\.robots\[0\]\.cycle_s/);
  });
});
