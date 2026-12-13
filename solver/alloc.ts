// Allocation (MILP via HiGHS compiled to WebAssembly) and per-robot sequencing.
//
// MILP: minimise C subject to
//   sum_r x[r,s] = 1                       for every spot s that some robot reaches
//   fixed_r + sum_s cost[r,s] x[r,s] <= C  for every robot r
//   x[r,s] binary, created only where robot r reaches spot s (reachability is a hard constraint)
// cost[r,s] is an estimate (dwell + typical arrival); exact times come from sequencing.

import highsLoader from "highs";

/** Relative optimality gap accepted by HiGHS. Identical robots make the min-max proof slow; 0.5% is plenty
 * given the cost model is an estimate. "Optimal" status means optimal within this gap. */
export const MIP_REL_GAP = 0.005;

let highsP: ReturnType<typeof highsLoader> | null = null;
const getHighs = () => (highsP ??= highsLoader());

export interface AllocInput {
  robots: string[];
  spots: string[];
  A: boolean[][];        // A[r][s]
  cost: number[][];      // cost[r][s], s; only read where A[r][s]
  fixed: number[];       // per-robot constant load, s
}

export interface AllocResult {
  /** assign[s] = robot index, or null when no robot reaches s. */
  assign: (number | null)[];
  C_s: number;
  status: string;
  loads_s: number[];
  lp: string;
}

const fmt = (x: number) => (Math.round(x * 1e6) / 1e6).toString();

export function buildLp(inp: AllocInput): string {
  const lines: string[] = ["Minimize", " obj: C", "Subject To"];
  const vars: string[] = [];
  inp.spots.forEach((_, s) => {
    const terms = inp.robots.map((_, r) => (inp.A[r][s] ? `x_${r}_${s}` : null)).filter(Boolean) as string[];
    if (terms.length) lines.push(` one_${s}: ${terms.join(" + ")} = 1`);
  });
  inp.robots.forEach((_, r) => {
    const terms: string[] = [];
    inp.spots.forEach((_, s) => {
      if (!inp.A[r][s]) return;
      vars.push(`x_${r}_${s}`);
      terms.push(`${fmt(inp.cost[r][s])} x_${r}_${s}`);
    });
    // fixed_r + sum <= C   ->   sum - C <= -fixed_r
    lines.push(` load_${r}: ${terms.length ? terms.join(" + ") + " " : ""}- C <= ${fmt(-inp.fixed[r])}`);
  });
  lines.push("Bounds", " C >= 0");
  if (vars.length) {
    lines.push("Binary");
    for (let i = 0; i < vars.length; i += 20) lines.push(" " + vars.slice(i, i + 20).join(" "));
  }
  lines.push("End");
  return lines.join("\n");
}

export async function allocate(inp: AllocInput): Promise<AllocResult> {
  const lp = buildLp(inp);
  const highs = await getHighs();
  const sol = highs.solve(lp, { mip_rel_gap: MIP_REL_GAP, random_seed: 0, threads: 1, time_limit: 20 });
  const assign: (number | null)[] = inp.spots.map((_, s) => {
    for (let r = 0; r < inp.robots.length; r++) {
      if (!inp.A[r][s]) continue;
      const c = sol.Columns[`x_${r}_${s}`] as { Primal: number } | undefined;
      if (c && c.Primal > 0.5) return r;
    }
    return null;
  });
  const loads_s = inp.robots.map((_, r) => inp.fixed[r] + inp.spots.reduce((t, _s, s) => t + (assign[s] === r ? inp.cost[r][s] : 0), 0));
  return { assign, C_s: Math.max(...loads_s), status: String(sol.Status), loads_s, lp };
}

/** Lower bound on the MILP's makespan: every spot at its cheapest robot, spread perfectly. Estimate-based. */
export function lowerBound(inp: AllocInput): number {
  let sum = 0;
  inp.spots.forEach((_, s) => {
    const c = inp.robots.map((_, r) => (inp.A[r][s] ? inp.cost[r][s] : Infinity));
    const m = Math.min(...c);
    if (Number.isFinite(m)) sum += m;
  });
  return (sum + inp.fixed.reduce((a, b) => a + b, 0)) / inp.robots.length;
}

// ---------------------------------------------------------------- sequencing

/**
 * Tour HOME -> spots -> HOME minimising total cost. cost(i, j) uses -1 for HOME.
 * Exact (all permutations) for n <= exactMax, else nearest neighbour + 2-opt (asymmetric-safe).
 */
export function sequence(n: number, cost: (i: number, j: number) => number, exactMax = 8): { order: number[]; total: number; exact: boolean } {
  const tourCost = (o: number[]) => {
    if (!o.length) return cost(-1, -1);
    let t = cost(-1, o[0]);
    for (let k = 1; k < o.length; k++) t += cost(o[k - 1], o[k]);
    return t + cost(o[o.length - 1], -1);
  };
  if (n === 0) return { order: [], total: 0, exact: true };
  if (n <= exactMax) {
    let best: number[] = [], bestC = Infinity;
    const used = new Array(n).fill(false), cur: number[] = [];
    const rec = (acc: number) => {
      if (acc >= bestC) return;
      if (cur.length === n) {
        const t = acc + cost(cur[n - 1], -1);
        if (t < bestC - 1e-12) { bestC = t; best = [...cur]; }
        return;
      }
      for (let j = 0; j < n; j++) {
        if (used[j]) continue;
        const step = cost(cur.length ? cur[cur.length - 1] : -1, j);
        used[j] = true; cur.push(j);
        rec(acc + step);
        cur.pop(); used[j] = false;
      }
    };
    rec(0);
    return { order: best, total: bestC, exact: true };
  }
  // nearest neighbour from HOME
  const left = new Set(Array.from({ length: n }, (_, i) => i));
  const order: number[] = [];
  let at = -1;
  while (left.size) {
    let bj = -1, bc = Infinity;
    for (const j of left) { const c = cost(at, j); if (c < bc - 1e-12) { bc = c; bj = j; } }
    order.push(bj); left.delete(bj); at = bj;
  }
  // 2-opt with full re-evaluation (costs may be asymmetric)
  let best = order, bestC = tourCost(order), improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < n - 1; i++)
      for (let k = i + 1; k < n; k++) {
        const cand = [...best.slice(0, i), ...best.slice(i, k + 1).reverse(), ...best.slice(k + 1)];
        const c = tourCost(cand);
        if (c < bestC - 1e-9) { best = cand; bestC = c; improved = true; }
      }
  }
  return { order: best, total: bestC, exact: false };
}
