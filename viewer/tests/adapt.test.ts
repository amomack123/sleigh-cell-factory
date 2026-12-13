import { describe, expect, it } from "vitest";
import type { CheckRecord, Results, Waypoint } from "@/contract/types";
import { deriveSegments, overallStatus } from "@/data/adapt";

const HOME = [0, 0, 0, 0, -Math.PI / 2, 0];
const QA = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
const QB = [-0.2, 0.1, -0.5, 0.3, -0.1, 0.9];
const QW = [1.1, -0.4, 0.2, 0.8, -0.9, 0.1];

// home -> travel -> hold at A -> travel -> hold at B -> wait -> travel home
const waypoints: Waypoint[] = [
  { t_s: 0, q_rad: HOME },
  { t_s: 1, q_rad: [0.05, 0.1, 0.15, 0.2, -0.5, 0.3] },
  { t_s: 2, q_rad: QA },
  { t_s: 3.1, q_rad: QA },
  { t_s: 4, q_rad: [0, 0.15, 0, 0.35, 0.2, 0.75] },
  { t_s: 5, q_rad: QB },
  { t_s: 6.2, q_rad: QB },
  { t_s: 7, q_rad: QW },
  { t_s: 9, q_rad: QW },
  { t_s: 10, q_rad: [-0.1, 0.05, -0.2, 0.1, -1.2, 0.05] },
  { t_s: 11, q_rad: HOME },
  { t_s: 12, q_rad: HOME },
];

const spotQ = new Map([
  ["S1", QA],
  ["S2", QB],
]);

describe("segment derivation from waypoints (D6)", () => {
  it("classifies home, travel, weld and wait intervals in order", () => {
    const segs = deriveSegments(waypoints, ["S1", "S2"], spotQ, HOME);
    const ops = segs.map((s) => s.op);
    expect(ops).toEqual(["home", "weld", "travel", "weld", "travel", "wait", "home", "home"]);
  });

  it("tags weld segments with the spot in visit order", () => {
    const segs = deriveSegments(waypoints, ["S1", "S2"], spotQ, HOME);
    const welds = segs.filter((s) => s.op === "weld");
    expect(welds.map((w) => [w.spot, w.t_start_s, w.t_end_s])).toEqual([
      ["S1", 2, 3.1],
      ["S2", 5, 6.2],
    ]);
  });

  it("marks travel segments with their destination spot", () => {
    const segs = deriveSegments(waypoints, ["S1", "S2"], spotQ, HOME);
    const travels = segs.filter((s) => s.op === "travel");
    expect(travels[0]?.spot).toBe("S2");
    expect(travels[0]?.t_start_s).toBeCloseTo(3.1, 9);
    expect(travels[0]?.t_end_s).toBeCloseTo(5, 9);
    // travel into a wait carries no destination spot
    expect(travels[1]?.spot).toBeUndefined();
  });

  it("marks every derived segment as derived", () => {
    const segs = deriveSegments(waypoints, ["S1", "S2"], spotQ, HOME);
    expect(segs.every((s) => s.derived)).toBe(true);
  });
});

const baseResults: Results = {
  schema_version: 1,
  body_id: "b",
  cell_id: "c",
  takt_s: 52,
  makespan_s: 47,
  lower_bound_s: 46,
  model_note: "n",
  timing_calibration: "t",
  robots: [],
  spots: [],
  unreachable: [],
  interlocks: [],
  moves: [],
  infeasible: false,
};

const pass = (name: string): CheckRecord => ({ stage: "inputs", name, pass: true, value: 1, limit: 1, evidence: null });
const fail = (name: string): CheckRecord => ({ stage: "takt", name, pass: false, value: 2, limit: 1, evidence: null });

describe("overall status rule (D6)", () => {
  it("is PASS only when every check passes and infeasible is false", () => {
    expect(overallStatus(baseResults, [pass("a"), pass("b")]).status).toBe("PASS");
  });
  it("is FAIL when any check fails", () => {
    const { status, reasons } = overallStatus(baseResults, [pass("a"), fail("b")]);
    expect(status).toBe("FAIL");
    expect(reasons).toEqual(["takt: b"]);
  });
  it("is FAIL when infeasible is true even with all checks green", () => {
    expect(overallStatus({ ...baseResults, infeasible: true }, [pass("a")]).status).toBe("FAIL");
  });
});
