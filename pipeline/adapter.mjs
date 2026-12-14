#!/usr/bin/env node
// CellPlan solver adapter: the ONLY place the pipeline touches the solver.
//
//   node pipeline/adapter.mjs run    --body B --cell C --robots DIR --out DIR [--override FILE] [--adapter real|mock]
//   node pipeline/adapter.mjs verify DIR
//
// Exit codes: 0 solver ran and wrote a bundle (checks may still fail - read checks.json), 1 solver reported
// failing checks (bundle still written), 2 usage/input error, 3 override evaluation unsupported.
//
// VERCEL SANDBOX INTEGRATION POINT: this CLI is the whole interface. A Sandbox runner copies the repo (or just
// solver/, cli/, robots/ and the inputs) into the sandbox, runs exactly this command line, and copies --out
// back. Nothing else in pipeline/ imports the solver. See pipeline/README.md.
//
// --adapter mock is a DEVELOPMENT FALLBACK ONLY. It copies the labelled MOCK bundle from fixtures/ and runs
// nothing; its provenance says mock: true and every downstream artefact prints a MOCK banner. A mock run is
// never a solver rerun.
import { join, resolve } from "node:path";
import { existsSync, mkdirSync, cpSync, writeFileSync } from "node:fs";
import { ROOT, parseArgs, die, run } from "./lib.mjs";
import { writeProvenance } from "./provenance.mjs";

export const OVERRIDE_UNSUPPORTED =
  "override evaluation needs the real solver: the mock adapter copies fixtures and cannot evaluate a reassignment. No numbers were produced.";

const TSX = join(ROOT, "node_modules", ".bin", "tsx");
const CLI = join(ROOT, "cli", "cellplan.ts");

/** Runs the solver. Returns { code, bundle, invocation, message }. */
export function solve({ body, cell, robots, out, override, adapter = "real" }) {
  if (override && adapter === "mock") return { code: 3, bundle: null, invocation: null, message: OVERRIDE_UNSUPPORTED };
  mkdirSync(out, { recursive: true });
  if (adapter === "mock") {
    const fx = join(ROOT, "fixtures");
    for (const f of ["body.json", "cell.json", "results.json", "checks.json"]) cpSync(join(fx, f), join(out, f));
    cpSync(join(fx, "robots"), join(out, "robots"), { recursive: true });
    writeFileSync(join(out, "solver.log"), "MOCK ADAPTER: no solver was run. results.json/checks.json copied from fixtures/ (labelled MOCK FIXTURE).\n");
    const invocation = `MOCK: copied fixtures/ (requested body=${body} cell=${cell})`;
    writeProvenance(out, { adapter: "mock", mock: true, invocation, exit_code: null });
    return { code: 0, bundle: out, invocation, message: "MOCK bundle copied from fixtures/ - not a solver run" };
  }
  if (adapter !== "real") return { code: 2, bundle: null, invocation: null, message: `unknown adapter "${adapter}"` };
  if (!existsSync(TSX)) return { code: 2, bundle: null, invocation: null, message: `tsx not found at ${TSX}; run npm ci` };
  // --override: the solver pins each proposed spot -> robot pair (cellplan run --assignment), allocates
  // the rest, and re-times and re-checks the whole plan. Pins a robot cannot reach are not applied and fail
  // the "assignment overrides ..." check.
  const args = [CLI, "run", "--body", resolve(body), "--cell", resolve(cell), "--robots", resolve(robots ?? join(ROOT, "robots")), "--out", resolve(out),
    ...(override ? ["--assignment", resolve(override)] : [])];
  const invocation = `tsx cli/cellplan.ts run --body ${body} --cell ${cell} --robots ${robots ?? "robots"} --out ${out}${override ? ` --assignment ${override}` : ""}`;
  const r = run(TSX, args);
  writeFileSync(join(out, "solver.log"), `$ ${invocation}\nexit ${r.code}\n${r.stdout}${r.stderr}`);
  const wrote = existsSync(join(out, "results.json")) && existsSync(join(out, "checks.json"));
  writeProvenance(out, { adapter: "real", mock: false, invocation, exit_code: r.code });
  return { code: wrote ? (r.code === 0 ? 0 : 1) : 2, bundle: wrote ? out : null, invocation, message: r.stderr.trim().split("\n").slice(-3).join(" | ") };
}

export function verify(dir) {
  if (!existsSync(TSX)) return { code: 127, output: `cellplan verify unavailable: tsx not found at ${TSX}` };
  const r = run(TSX, [CLI, "verify", resolve(dir)]);
  return { code: r.code, output: `${r.stdout}${r.stderr}` };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  if (pos[0] === "verify" && pos[1]) {
    const r = verify(pos[1]);
    process.stdout.write(r.output);
    process.exit(r.code);
  }
  if (pos[0] !== "run" || !flags.body || !flags.cell || !flags.out)
    die("usage: node pipeline/adapter.mjs run --body B --cell C --robots DIR --out DIR [--override FILE] [--adapter real|mock]\n       node pipeline/adapter.mjs verify DIR", 2);
  const r = solve({ body: flags.body, cell: flags.cell, robots: flags.robots, out: flags.out, override: flags.override, adapter: flags.adapter ?? "real" });
  console.error(`adapter(${flags.adapter ?? "real"}): exit ${r.code} - ${r.message}`);
  process.exit(r.code);
}
