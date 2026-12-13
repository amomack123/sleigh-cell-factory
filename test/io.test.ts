import { describe, expect, it } from "vitest";
import robotJson from "../robots/fanuc_r2000ic_210f.json";
import { loadBody, loadCell, loadRobotModel, spotHash, ValidationError } from "../solver/io";
import { sha256Hex } from "../solver/hash";

const stack = [{ thickness_mm: 1.0, material: "DC04" }, { thickness_mm: 1.0, material: "DC04" }];
const spot = (id: string, n = [0, 0, 1]) => ({ id, p_m: [0.1, 0.2, 0.3], n, sheet_stack: stack });
const body = (spots: unknown[]) => ({ schema_version: 1, body_id: "b", spots });

const robot = {
  id: "R1", model: "fanuc_r2000ic_210f",
  base: { p_m: [0, 0, 0], rpy_rad: [0, 0, 0] },
  home_q_rad: [0, 0, 0, 0, -1.57, 0],
  tool: { id: "gun", tcp: { p_m: [0.4, 0, 0], rpy_rad: [0, 1.57, 0] }, radius_m: 0.2, throat_m: 0.15, close_s: 0.15, open_s: 0.1 },
};
const cell = (over: Record<string, unknown> = {}) => ({
  schema_version: 1, cell_id: "c", takt_s: 52, transfer_s: 10, utilization_target: 0.85,
  clearance_margin_m: 0.02, robots: [robot], ...over,
});

const problemsOf = (f: () => unknown): string[] => {
  try { f(); } catch (e) { if (e instanceof ValidationError) return e.problems; throw e; }
  throw new Error("expected a ValidationError");
};

describe("sha256", () => {
  it("matches known vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("a".repeat(1000))).toBe("41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
  });
});

describe("loadBody", () => {
  it("accepts a valid body", () => {
    const { value, warnings } = loadBody(body([spot("S1"), spot("S2")]));
    expect(value.spots).toHaveLength(2);
    expect(warnings).toEqual([]);
  });

  it("re-normalizes normals and warns only when off by more than 1%", () => {
    const { value, warnings } = loadBody(body([spot("S1", [0, 0, 1.005]), spot("S2", [0, 0, 2])]));
    expect(value.spots[0].n[2]).toBeCloseTo(1, 12);
    expect(value.spots[1].n[2]).toBeCloseTo(1, 12);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/S2.*re-normalized/);
  });

  it("rejects duplicate ids, zero normals and bad fields with clear messages", () => {
    const p = problemsOf(() => loadBody(body([
      spot("S1"), spot("S1"), spot("S3", [0, 0, 0]),
      { id: "S4", p_m: [1, 2], n: [0, 0, 1], sheet_stack: stack },
      { id: "S5", p_m: [0, 0, 0], n: [0, 0, 1], sheet_stack: [stack[0]] },
    ])));
    expect(p).toContain('spots[1].id "S1" is a duplicate');
    expect(p).toContain("spots[2].n is zero length");
    expect(p).toContain("spots[3].p_m must be [x, y, z] of finite numbers");
    expect(p).toContain("spots[4].sheet_stack must list at least 2 sheets");
  });

  it("rejects a non-array spots field", () => {
    expect(problemsOf(() => loadBody({ body_id: "b", spots: {} }))).toContain("spots must be an array");
  });
});

describe("loadCell", () => {
  it("accepts a valid cell", () => {
    expect(loadCell(cell()).value.robots).toHaveLength(1);
  });
  it("rejects duplicate robots, bad home and inverted boxes", () => {
    const p = problemsOf(() => loadCell(cell({
      robots: [robot, { ...robot, home_q_rad: [0, 0] }],
      fixtures: [{ id: "f", min_m: [1, 0, 0], max_m: [0, 1, 1] }],
    })));
    expect(p).toContain('robots[1].id "R1" is a duplicate');
    expect(p).toContain("robots[1].home_q_rad must be 6 numbers");
    expect(p).toContain("fixtures[0]: min_m must be below max_m on every axis");
  });
});

describe("loadRobotModel", () => {
  it("loads the R-2000iC/210F library entry", () => {
    expect(loadRobotModel(structuredClone(robotJson)).value.model_id).toBe("fanuc_r2000ic_210f");
  });
  it("rejects min >= max joint limits", () => {
    const bad = structuredClone(robotJson) as typeof robotJson;
    bad.joints[1].min_rad = 2;
    expect(problemsOf(() => loadRobotModel(bad))).toEqual([
      "joints[1]: min_rad (2) must be below max_rad (1.3264502315156903)",
    ]);
  });
});

describe("spotHash", () => {
  it("is independent of key order and changes when any field changes", () => {
    const a = spot("S1");
    const b = { sheet_stack: stack, n: [0, 0, 1], p_m: [0.1, 0.2, 0.3], id: "S1" };
    expect(spotHash(a as never)).toBe(spotHash(b as never));
    expect(spotHash({ ...a, p_m: [0.1, 0.2, 0.31] } as never)).not.toBe(spotHash(a as never));
  });
});
