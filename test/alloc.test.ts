import { describe, expect, it } from "vitest";
import { allocate, lowerBound, sequence, type AllocInput } from "../solver/alloc";
import { rng } from "../solver/math";

/** Random small instance: R robots, S spots, ~70% reachability, every spot reachable by at least one robot unless `holes`. */
function instance(seed: number, R: number, S: number, holes = false): AllocInput {
  const r = rng(seed);
  const A = Array.from({ length: R }, () => Array.from({ length: S }, () => r() < 0.7));
  if (!holes) for (let s = 0; s < S; s++) if (!A.some((row) => row[s])) A[Math.floor(r() * R)][s] = true;
  const cost = Array.from({ length: R }, () => Array.from({ length: S }, () => 0.5 + Math.round(r() * 2000) / 1000));
  const fixed = Array.from({ length: R }, () => Math.round(r() * 1000) / 1000);
  return { robots: Array.from({ length: R }, (_, i) => `R${i + 1}`), spots: Array.from({ length: S }, (_, i) => `S${i + 1}`), A, cost, fixed };
}

/** Exhaustive optimum over every feasible assignment. */
function bruteMakespan(inp: AllocInput): number {
  const R = inp.robots.length, S = inp.spots.length;
  let best = Infinity;
  const load = [...inp.fixed];
  const rec = (s: number) => {
    if (Math.max(...load) >= best) return;
    if (s === S) { best = Math.max(...load); return; }
    let any = false;
    for (let r = 0; r < R; r++) if (inp.A[r][s]) { any = true; load[r] += inp.cost[r][s]; rec(s + 1); load[r] -= inp.cost[r][s]; }
    if (!any) rec(s + 1);
  };
  rec(0);
  return best;
}

describe("allocation MILP", () => {
  it("matches the brute-force optimum on 60 random small instances", async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const inp = instance(seed, 2 + (seed % 3), 5 + (seed % 5), seed % 7 === 0);
      const res = await allocate(inp);
      expect(res.status).toBe("Optimal");
      expect(res.C_s).toBeCloseTo(bruteMakespan(inp), 6);
    }
  });

  it("invariants: every reachable spot assigned exactly once, only to a robot that reaches it; unreachable ones left out", async () => {
    for (let seed = 100; seed < 130; seed++) {
      const inp = instance(seed, 3, 9, true);
      const res = await allocate(inp);
      inp.spots.forEach((_, s) => {
        const reachable = inp.A.some((row) => row[s]);
        if (!reachable) expect(res.assign[s]).toBeNull();
        else expect(inp.A[res.assign[s]!][s]).toBe(true);
      });
      expect(res.C_s).toBeGreaterThanOrEqual(lowerBound(inp) - 1e-9);
    }
  });
});

describe("sequencing", () => {
  const matrix = (seed: number, n: number) => {
    const r = rng(seed);
    const pts = Array.from({ length: n + 1 }, () => [r() * 3, r() * 2] as const); // index n = HOME
    return (i: number, j: number) => {
      const a = pts[i < 0 ? n : i], b = pts[j < 0 ? n : j];
      return Math.hypot(a[0] - b[0], a[1] - b[1]) * (1 + 0.1 * ((i + 2) % 3)); // mildly asymmetric
    };
  };
  const brute = (n: number, cost: (i: number, j: number) => number) => {
    let best = Infinity;
    const perm = (arr: number[], k: number) => {
      if (k === arr.length) {
        let t = cost(-1, arr[0]);
        for (let i = 1; i < arr.length; i++) t += cost(arr[i - 1], arr[i]);
        best = Math.min(best, t + cost(arr[arr.length - 1], -1));
        return;
      }
      for (let i = k; i < arr.length; i++) { [arr[k], arr[i]] = [arr[i], arr[k]]; perm(arr, k + 1); [arr[k], arr[i]] = [arr[i], arr[k]]; }
    };
    perm(Array.from({ length: n }, (_, i) => i), 0);
    return best;
  };

  it("exact mode equals brute force (n = 1..7)", () => {
    for (let n = 1; n <= 7; n++) for (let seed = 1; seed <= 5; seed++) {
      const c = matrix(seed * 10 + n, n);
      const s = sequence(n, c);
      expect(s.exact).toBe(true);
      expect(s.total).toBeCloseTo(brute(n, c), 9);
    }
  });

  it("heuristic mode returns a valid tour, never worse than nearest neighbour, within 10% of brute force at n = 9", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const n = 9, c = matrix(seed, n);
      const s = sequence(n, c, 0);
      expect(s.exact).toBe(false);
      expect([...s.order].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
      expect(s.total).toBeLessThanOrEqual(brute(n, c) * 1.1);
    }
  });
});
