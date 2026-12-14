// cellplan run    --body B --cell C [--robots DIR] [--takt S] [--assignment FILE] --out DIR
//   -> results.json, checks.json, report.md. --assignment pins spots to robots (a cellplan.reassignment.v1
//   proposal, {"assignments":[{spot,robot}]}, or a plain {"SPOT":"ROBOT"} map); the solver allocates the rest.
// cellplan verify DIR [--body B --cell C] [--robots DIR] [--no-replay]
//   -> recompute every check from results.json + the inputs; then re-run the solver on the bundle's inputs
//   and require results.json to match field for field (catches any edited number). Exit 1 on any failing
//   check, input hash mismatch, stored verdict the recomputation does not reproduce, or replay mismatch.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { canonicalJson, sha256Hex, sortKeys } from "../solver/hash";
import { loadBody, loadCell, loadRobotModel, ValidationError } from "../solver/io";
import { computeChecks, run } from "../solver/pipeline";
import type { Body, Cell, CheckRecord, Results, RobotModel } from "../solver/types";

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

function args(argv: string[]) {
  const pos: string[] = [], flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--no-replay") flags["no-replay"] = "";
    else if (argv[i].startsWith("--")) flags[argv[i].slice(2)] = argv[++i] ?? "";
    else pos.push(argv[i]);
  }
  return { pos, flags };
}

const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p: string, v: unknown) => writeFileSync(p, JSON.stringify(roundAll(sortKeys(v)), null, 2) + "\n");
function roundAll(v: unknown): unknown {
  if (typeof v === "number") return Number.isFinite(v) ? r4(v) : v;
  if (Array.isArray(v)) return v.map(roundAll);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, roundAll(x)]));
  return v;
}

function loadInputs(bodyPath: string, cellPath: string, robotsDir: string) {
  const warnings: string[] = [];
  const b = loadBody(readJson(bodyPath), bodyPath); warnings.push(...b.warnings);
  const c = loadCell(readJson(cellPath), cellPath); warnings.push(...c.warnings);
  const models: Record<string, RobotModel> = {};
  const modelPaths: Record<string, string> = {};
  for (const f of readdirSync(robotsDir).filter((f) => f.endsWith(".json")).sort()) {
    const m = loadRobotModel(readJson(join(robotsDir, f)), join(robotsDir, f));
    warnings.push(...m.warnings);
    models[m.value.model_id] = m.value;
    modelPaths[m.value.model_id] = join(robotsDir, f);
  }
  const missing = [...new Set(c.value.robots.map((r) => r.model))].filter((id) => !models[id]);
  if (missing.length) throw new ValidationError(cellPath, missing.map((id) => `robot model "${id}" not found in ${robotsDir}`));
  const used = Object.fromEntries(Object.entries(models).filter(([id]) => c.value.robots.some((r) => r.model === id)));
  return { body: b.value, cell: c.value, models: used, modelPaths, warnings };
}

type Pin = { spot: string; robot: string; reason?: string };
/** Reads an assignment file. Accepts only spot -> robot pairs; geometry or results fields are rejected. */
function loadAssignment(path: string): Pin[] {
  const v = readJson(path);
  let pins: Pin[];
  if (Array.isArray(v?.reassignments)) pins = v.reassignments;
  else if (Array.isArray(v?.assignments)) pins = v.assignments;
  else if (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => typeof x === "string"))
    pins = Object.entries(v as Record<string, string>).map(([spot, robot]) => ({ spot, robot }));
  else throw new ValidationError(path, ["assignment must be a cellplan.reassignment.v1 proposal, {\"assignments\":[{spot,robot}]}, or a {\"SPOT\":\"ROBOT\"} map"]);
  const errs = pins.flatMap((p, i) => (p && typeof p.spot === "string" && typeof p.robot === "string" ? [] : [`entry ${i}: needs string "spot" and "robot"`]));
  if (errs.length) throw new ValidationError(path, errs);
  return pins.map((p) => ({ spot: p.spot, robot: p.robot, ...(typeof p.reason === "string" ? { reason: p.reason } : {}) }));
}

function printChecks(checks: CheckRecord[]) {
  const fail = checks.filter((c) => !c.pass);
  for (const c of fail) console.error(`  FAIL  ${c.stage}: ${c.name} = ${JSON.stringify(c.value)} (limit ${JSON.stringify(c.limit)})`);
  console.error(`${checks.length - fail.length}/${checks.length} checks pass`);
  return fail.length;
}

function report(res: Results, checks: CheckRecord[], warnings: string[]): string {
  const fail = checks.filter((c) => !c.pass);
  const L: string[] = [];
  L.push(`# Cell plan: ${res.cell_id} / ${res.body_id}`, "");
  L.push(`**Verdict:** ${res.infeasible ? "does NOT meet takt" : "meets takt"}. Makespan ${res.makespan_s} s vs ${res.available_s ?? res.takt_s} s available (takt ${res.takt_s} s - transfer ${res.transfer_s ?? 0} s). Lower bound ${res.lower_bound_s} s.`, "");
  L.push(`**Checks:** ${checks.length - fail.length}/${checks.length} pass.`, "");
  L.push(`> ${res.model_note}`, "");
  L.push("## Robots", "", "| robot | spots | cycle s | travel s | weld s | wait s |", "|---|---:|---:|---:|---:|---:|");
  for (const r of res.robots) L.push(`| ${r.robot} | ${r.spots.length} | ${r.cycle_s} | ${r.travel_s} | ${r.weld_s} | ${r.wait_s} |`);
  L.push("");
  const ov = res.assignment_override;
  if (ov) {
    L.push(`## Assignment override (${ov.pins.length} pins, ${ov.pins.filter((p) => p.honoured).length} applied)`, "", "| spot | robot | applied | note |", "|---|---|---|---|");
    for (const p of ov.pins) L.push(`| ${p.spot} | ${p.robot} | ${p.honoured ? "yes" : "**NO**"} | ${p.reason} |`);
    L.push("");
  }
  if (res.unreachable.length) {
    L.push(`## Unreachable spots (${res.unreachable.length})`, "", "| spot | reason | closest miss mm | detail |", "|---|---|---:|---|");
    for (const u of res.unreachable) L.push(`| ${u.spot} | ${u.reason} | ${u.closest_miss_mm ?? ""} | ${u.detail ?? ""} |`);
    L.push("");
  }
  if (res.interlocks.length) {
    L.push(`## Interlocks (${res.interlocks.length})`, "", "| robot | waits after | for | wait s |", "|---|---|---|---:|");
    for (const i of res.interlocks) L.push(`| ${i.robot} | ${i.request_after} | ${i.released_by} | ${i.wait_s ?? ""} |`);
    L.push("");
  }
  const kept = res.moves.filter((m) => m.kept);
  L.push(`## Rebalancing`, "", `${res.moves.length} moves tried, ${kept.length} kept.`, "");
  for (const m of kept) L.push(`- ${m.spot}: ${m.from} -> ${m.to}, makespan ${m.makespan_before_s} -> ${m.makespan_after_s} s`);
  if (kept.length) L.push("");
  L.push(`## Failing checks (${fail.length})`, "");
  for (const c of fail) L.push(`- **${c.stage}** ${c.name}: ${JSON.stringify(c.value)} (limit ${JSON.stringify(c.limit)})`);
  if (!fail.length) L.push("None.");
  L.push("");
  if (warnings.length) { L.push("## Warnings", ""); for (const w of warnings) L.push(`- ${w}`); L.push(""); }
  L.push(`Inputs: body sha256 \`${(res.inputs as { body_sha256?: string })?.body_sha256 ?? ""}\`, cell sha256 \`${(res.inputs as { cell_sha256?: string })?.cell_sha256 ?? ""}\`.`, "");
  return L.join("\n");
}

async function cmdRun(flags: Record<string, string>) {
  for (const k of ["body", "cell", "out"]) if (!flags[k]) throw new Error(`run: --${k} is required`);
  const robotsDir = flags.robots ?? "robots";
  const { body, cell, models, modelPaths, warnings } = loadInputs(flags.body, flags.cell, robotsDir);
  const takt = flags.takt ? Number(flags.takt) : undefined;
  if (takt !== undefined && !(takt > 0)) throw new Error(`run: --takt must be a positive number, got "${flags.takt}"`);
  const assignment = flags.assignment ? loadAssignment(flags.assignment) : undefined;
  const out = await run(body, cell, models, {
    takt_s: takt,
    assignment,
    inputs: { body_path: relative(process.cwd(), resolve(flags.body)), cell_path: relative(process.cwd(), resolve(flags.cell)) },
    onTiming: process.env.CELLPLAN_DEBUG ? (ms) => console.error("stage ms", JSON.stringify(ms)) : undefined,
  }, warnings);
  mkdirSync(join(flags.out, "robots"), { recursive: true });
  // bundle layout shared with Person B's viewer/validator: inputs travel with the results
  writeFileSync(join(flags.out, "body.json"), readFileSync(flags.body));
  writeFileSync(join(flags.out, "cell.json"), readFileSync(flags.cell));
  // byte-for-byte copies (not re-serialized: rounding would change the kinematics and break verify's replay)
  for (const id of Object.keys(models)) writeFileSync(join(flags.out, "robots", `${id}.json`), readFileSync(modelPaths[id]));
  // the pins travel with the bundle so verify can replay the exact run
  if (assignment) writeJson(join(flags.out, "assignment.json"), { assignments: assignment });
  writeJson(join(flags.out, "results.json"), out.results);
  writeJson(join(flags.out, "checks.json"), out.checks);
  writeFileSync(join(flags.out, "report.md"), report(out.results, out.checks, out.warnings));
  for (const w of out.warnings) console.error(`warning: ${w}`);
  console.error(`wrote ${flags.out}/ (body, cell, robots/, results, checks, report.md); makespan ${out.results.makespan_s} s vs ${out.results.available_s} s available`);
  return printChecks(out.checks) ? 1 : 0;
}

/** Field paths where two JSON values differ (first `max`). */
function diffPaths(a: unknown, b: unknown, path = "$", out: string[] = [], max = 12): string[] {
  if (out.length >= max) return out;
  if (a === b) return out;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") { out.push(`${path}: stored ${JSON.stringify(a)?.slice(0, 60)} vs replay ${JSON.stringify(b)?.slice(0, 60)}`); return out; }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push(`${path}: type differs`); return out; }
  const keys = [...new Set([...Object.keys(a as object), ...Object.keys(b as object)])].sort();
  for (const k of keys) diffPaths((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], Array.isArray(a) ? `${path}[${k}]` : `${path}.${k}`, out, max);
  return out;
}

async function cmdVerify(dir: string | undefined, flags: Record<string, string>) {
  if (!dir) throw new Error("verify: give the output directory, e.g. cellplan verify out/reference_station");
  const res = readJson(join(dir, "results.json")) as Results;
  const inp = (res.inputs ?? {}) as { body_path?: string; cell_path?: string; body_sha256?: string; cell_sha256?: string };
  // inputs: explicit flags, else the copies in the bundle, else the paths recorded at run time
  const local = (f: string) => (existsSync(join(dir, f)) ? join(dir, f) : undefined);
  const bodyPath = flags.body ?? local("body.json") ?? inp.body_path, cellPath = flags.cell ?? local("cell.json") ?? inp.cell_path;
  if (!bodyPath || !cellPath) throw new Error("verify: results.json names no input paths; pass --body and --cell");
  const { body, cell, models, warnings } = loadInputs(bodyPath, cellPath, flags.robots ?? (existsSync(join(dir, "robots")) ? join(dir, "robots") : "robots"));
  let problems = 0;
  const hb = sha256Hex(canonicalJson(body)), hc = sha256Hex(canonicalJson(cell));
  if (inp.body_sha256 && inp.body_sha256 !== hb) { console.error(`  FAIL  inputs: body ${bodyPath} changed since the run (sha256 ${hb.slice(0, 12)} != ${inp.body_sha256.slice(0, 12)})`); problems++; }
  if (inp.cell_sha256 && inp.cell_sha256 !== hc) { console.error(`  FAIL  inputs: cell ${cellPath} changed since the run (sha256 ${hc.slice(0, 12)} != ${inp.cell_sha256.slice(0, 12)})`); problems++; }
  const checks = computeChecks(res, body, cell, models, warnings);
  // a stored verdict the recomputation does not reproduce is itself a failure
  const storedPath = join(dir, "checks.json");
  if (existsSync(storedPath)) {
    const stored = readJson(storedPath) as CheckRecord[];
    const now = new Map(checks.map((c) => [`${c.stage}|${c.name}`, c.pass]));
    for (const s of stored) {
      const k = `${s.stage}|${s.name}`;
      if (now.has(k) && now.get(k) !== s.pass) { console.error(`  FAIL  verify: "${s.stage}: ${s.name}" stored ${s.pass ? "PASS" : "FAIL"}, recomputed ${now.get(k) ? "PASS" : "FAIL"}`); problems++; }
    }
  }
  // replay: the solver is deterministic, so re-running it on the bundle's inputs must reproduce results.json
  // exactly. This is what catches an edited number (a cycle time, a joint angle) that no check looks at.
  if (!("no-replay" in flags)) {
    const asg = existsSync(join(dir, "assignment.json")) ? loadAssignment(join(dir, "assignment.json")) : undefined;
    const again = await run(body, cell, models, { takt_s: res.takt_s !== cell.takt_s ? res.takt_s : undefined, assignment: asg }, []);
    const norm = (r: Results) => { const x = roundAll(sortKeys(r)) as { inputs?: Record<string, unknown> }; if (x.inputs) { delete x.inputs.body_path; delete x.inputs.cell_path; } return x; };
    const d = diffPaths(norm(res), norm(again.results));
    if (d.length) { problems++; console.error(`  FAIL  verify: results.json does not match a fresh solver run on the same inputs (${d.length}${d.length >= 12 ? "+" : ""} fields):`); for (const x of d) console.error(`          ${x}`); }
    else console.error("  ok    verify: fresh solver run reproduces results.json field for field");
  }
  const failing = printChecks(checks);
  console.error(failing + problems ? `verify: FAIL (${failing} failing checks, ${problems} integrity problems)` : "verify: PASS");
  return failing + problems ? 1 : 0;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, flags } = args(rest);
  try {
    if (cmd === "run") process.exitCode = await cmdRun(flags);
    else if (cmd === "verify") process.exitCode = await cmdVerify(pos[0], flags);
    else { console.error("usage: cellplan run --body B --cell C --out DIR [--robots DIR] [--takt S] [--assignment FILE]\n       cellplan verify DIR [--body B --cell C] [--robots DIR] [--no-replay]"); process.exitCode = 2; }
  } catch (e) {
    if (e instanceof ValidationError) { console.error(e.message); process.exitCode = 2; }
    else { console.error(`error: ${(e as Error).message}`); process.exitCode = 2; }
  }
}

await main();
