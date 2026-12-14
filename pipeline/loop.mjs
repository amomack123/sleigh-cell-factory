#!/usr/bin/env node
// CellPlan replanning loop. Deterministic orchestration; Droid only analyses and proposes.
//
//   node pipeline/loop.mjs --body B --cell C [--robots DIR] --out DIR
//        [--base-body OLD_B] [--adapter real|mock] [--proposer droid|stub] [--max-attempts 5] [--request-id ID]
//
// diff -> solve -> contract validate -> digest -> (failing takt/reachability/collision?)
//   -> Droid analysis -> proposal -> validate-proposal -> solver rerun with override -> archive -> repeat (<= 5)
// Ends SUCCESS, NEEDS_REVIEW (with engineering questions) or ERROR. Every attempt is kept in <out>/attempts/.
// Exit 0 for SUCCESS and NEEDS_REVIEW (both are honest outcomes), 1 for ERROR, 2 usage.
//
// --proposer stub replaces the analysis Droid with a labelled, non-LLM heuristic so the loop can be exercised
// offline. Its proposals say so in `proposer` and are never presented as engineering judgement.
import { join } from "node:path";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { ROOT, readJson, writeJson, writeText, parseArgs, die, run } from "./lib.mjs";
import { diffBodies } from "./diff-body.mjs";
import { solve } from "./adapter.mjs";
import { digest } from "./read-results.mjs";
import { validateProposal, PROPOSAL_SCHEMA } from "./validate-proposal.mjs";
import { archiveAttempt, attemptDir } from "./archive-attempt.mjs";
import { droidExec, extractJson, untracedNumbers } from "./droid.mjs";
import { board } from "./board.mjs";

const { flags } = parseArgs(process.argv.slice(2));
if (!flags.body || !flags.cell || !flags.out)
  die("usage: node pipeline/loop.mjs --body B --cell C [--robots DIR] --out DIR [--base-body OLD] [--adapter real|mock] [--proposer droid|stub] [--max-attempts N] [--request-id ID]", 2);

const OUT = flags.out, ADAPTER = flags.adapter ?? "real", PROPOSER = flags.proposer ?? "droid";
const MAX = Math.min(5, Math.max(1, Number(flags["max-attempts"] ?? 5)));
const robots = flags.robots ?? join(ROOT, "robots");
const body = readJson(flags.body), cell = readJson(flags.cell);
const requestId = flags["request-id"] ?? `${body.body_id}-${Date.now()}`;
const log = (m) => console.error(`loop: ${m}`);
const attempts = [];

function finish(status, reason, extra = {}) {
  const v = {
    schema: "cellplan.verdict.v1", status, reason, request_id: requestId,
    body_id: body.body_id, cell_id: cell.cell_id, adapter: ADAPTER, mock: ADAPTER === "mock", proposer: PROPOSER,
    attempts_made: attempts.length, max_attempts: MAX, attempts,
    numbers_source: "Every number here is copied from results.json/checks.json written by the adapter; none is model-generated.",
    ...extra,
  };
  writeJson(join(OUT, "verdict.json"), v);
  board(OUT, "result", { status, reason, attempts: attempts.length, mock: v.mock });
  log(`${status}: ${reason}`);
  process.exit(status === "ERROR" ? 1 : 0);
}

// ------------------------------------------------------------------ intake + claim
board(OUT, "intake", { request_id: requestId, body_id: body.body_id, cell_id: cell.cell_id, body_path: flags.body });
board(OUT, "claim", { by: process.env.GITHUB_ACTIONS ? `github-actions run ${process.env.GITHUB_RUN_ID}` : "local pipeline", adapter: ADAPTER });

// ------------------------------------------------------------------ change summary (deterministic diff, Droid narrates)
let change = null;
if (flags["base-body"] && existsSync(flags["base-body"])) {
  change = diffBodies(readJson(flags["base-body"]), body);
  writeJson(join(OUT, "change-summary.json"), change);
  let md = null;
  if (PROPOSER === "droid") {
    const r = droidExec("change-summary.md", { "change-summary.json": change });
    if (r.ok) {
      const bad = untracedNumbers(r.text, JSON.stringify(change));
      md = bad.length ? null : `_Narrated by Droid from change-summary.json._\n\n${r.text.trim()}\n`;
      if (bad.length) log(`change narration rejected: numbers not in change-summary.json: ${bad.join(", ")}`);
    } else log(`change narration skipped: ${r.error}`);
  }
  writeText(join(OUT, "change-summary.md"), md ?? deterministicChange(change));
  if (ADAPTER !== "mock") {
    const b = solve({ body: flags["base-body"], cell: flags.cell, robots, out: join(OUT, "baseline"), adapter: ADAPTER });
    log(`baseline (previous body) solve: exit ${b.code}`);
  }
} else log("no --base-body: change summary skipped (new body or manual run)");

// ------------------------------------------------------------------ first solve on the new body
const first = solve({ body: flags.body, cell: flags.cell, robots, out: OUT, adapter: ADAPTER });
log(`solve: exit ${first.code} - ${first.message}`);
if (!first.bundle) finish("ERROR", `solver produced no bundle: ${first.message}`);
const cv = run(process.execPath, [join(ROOT, "contract", "validate.mjs"), OUT]);
writeText(join(OUT, "contract-validation.log"), `exit ${cv.code}\n${cv.stdout}${cv.stderr}`);
if (cv.code !== 0) finish("ERROR", "solver output failed contract/validate.mjs (see contract-validation.log)");

let current = digest(OUT);
writeJson(join(OUT, "digest.json"), current);
const metrics = (d) => ({ makespan_s: d.makespan_s, available_s: d.available_s, takt_s: d.takt_s, checks_passing: d.checks_passing, checks_total: d.checks_total, actionable_failing: d.actionable_failing });

if (current.actionable_failing === 0) {
  const v = join(attemptDir(OUT, 1), "verdict.json");
  writeJson(v, { attempt: 1, status: "SUCCESS", reason: "no failing takt, reachability or collision checks", metrics: metrics(current) });
  archiveAttempt(OUT, 1, { bundle: OUT });
  attempts.push({ attempt: 1, status: "SUCCESS", metrics: metrics(current) });
  finish("SUCCESS", "no failing takt, reachability or collision checks on the first solve", { metrics: metrics(current), questions: [] });
}

// ------------------------------------------------------------------ replanning attempts
const questions = new Set();
let feedback = null;
for (let n = 1; n <= MAX; n++) {
  const dir = attemptDir(OUT, n);
  board(OUT, "attempt", { attempt: n, failing: current.actionable_failing });
  const { proposal, analysis, error } = propose(current, feedback, n);
  const rec = { attempt: n, input_metrics: metrics(current) };
  if (analysis) writeText(join(dir, "analysis.md"), analysis);
  if (error) {
    rec.status = "ERROR"; rec.reason = error;
    writeJson(join(dir, "verdict.json"), rec); archiveAttempt(OUT, n, { bundle: OUT }); attempts.push(rec);
    finish("NEEDS_REVIEW", `analysis step failed on attempt ${n}: ${error}`, { metrics: metrics(current), questions: [...questions, ...baseQuestions(current)] });
  }
  writeJson(join(dir, "proposal.json"), proposal);
  const val = { schema: "cellplan.proposal-validation.v1", ...validateProposal(proposal, body, cell) };
  writeJson(join(dir, "proposal-validation.json"), val);
  (proposal.questions ?? []).forEach((q) => questions.add(`[from ${proposal.proposer ?? "proposer"}] ${q}`));
  if (!val.valid) {
    rec.status = "PROPOSAL_REJECTED"; rec.reason = `proposal failed validation: ${val.errors.join("; ")}`;
    feedback = val.errors;
    writeJson(join(dir, "verdict.json"), rec); archiveAttempt(OUT, n, { bundle: OUT }); attempts.push(rec);
    continue;
  }
  const rerun = solve({ body: flags.body, cell: flags.cell, robots, out: join(dir, "bundle"), override: join(dir, "proposal.json"), adapter: ADAPTER });
  if (rerun.code === 3) {
    rec.status = "NOT_EVALUATED"; rec.reason = rerun.message;
    writeJson(join(dir, "verdict.json"), rec); archiveAttempt(OUT, n, { bundle: OUT }); attempts.push(rec);
    questions.add("Solver needs a fixed-assignment evaluation mode (`cellplan run --assignment FILE`) so a proposed spot -> robot reassignment can be re-timed and re-checked deterministically.");
    finish("NEEDS_REVIEW", "a validated reassignment was proposed but the solver cannot evaluate overrides, so it was not rerun", {
      metrics: metrics(current), validated_proposal: `attempts/attempt-${String(n).padStart(2, "0")}/proposal.json`, questions: [...questions, ...baseQuestions(current)],
    });
  }
  if (!rerun.bundle) {
    rec.status = "ERROR"; rec.reason = rerun.message;
    writeJson(join(dir, "verdict.json"), rec); archiveAttempt(OUT, n, { bundle: OUT }); attempts.push(rec);
    finish("ERROR", `solver rerun failed on attempt ${n}: ${rerun.message}`);
  }
  // Solver evaluated the override (cellplan run --assignment): pins applied, everything re-timed and re-checked.
  const next = digest(join(dir, "bundle"));
  rec.output_metrics = metrics(next);
  rec.status = next.actionable_failing === 0 ? "SUCCESS" : "STILL_FAILING";
  writeJson(join(dir, "verdict.json"), rec); archiveAttempt(OUT, n, { bundle: join(dir, "bundle") }); attempts.push(rec);
  if (next.actionable_failing === 0) finish("SUCCESS", `attempt ${n} cleared all takt, reachability and collision checks`, { metrics: metrics(next), questions: [...questions] });
  current = next; feedback = null;
}
finish("NEEDS_REVIEW", `still failing after ${MAX} attempts`, { metrics: metrics(current), questions: [...questions, ...baseQuestions(current)] });

// ------------------------------------------------------------------ helpers
function propose(d, feedback, n) {
  if (PROPOSER === "stub") {
    const byLoad = [...d.robots].sort((a, b) => a.cycle_s - b.cycle_s);
    const spots = d.unreachable.map((u) => u.spot);
    return {
      proposal: {
        schema: PROPOSAL_SCHEMA, body_id: d.body_id, proposer: "stub-heuristic (NOT an LLM, NOT engineering judgement)",
        rationale: "Offline test heuristic: give each unreachable spot to the robot with the lowest cycle_s in results.json.",
        reassignments: spots.map((s) => ({ spot: s, robot: byLoad[0].robot, reason: "stub: least-loaded robot" })),
        questions: [],
      },
      analysis: `Stub proposer (attempt ${n}): no LLM was called. See proposal.json.\n`,
    };
  }
  const r = droidExec("analyze-failure.md", { "digest.json": d, "cell robots": cell.robots.map((x) => x.id), ...(feedback ? { "previous proposal was rejected": feedback } : {}) });
  if (!r.ok) return { error: r.error };
  try {
    const p = extractJson(r.text);
    p.proposer = "droid exec (analyze-failure.md)";
    return { proposal: p, analysis: `Droid analysis, attempt ${n} (raw reply):\n\n${r.text}\n` };
  } catch (e) {
    return { proposal: { schema: "invalid", reassignments: null, proposer: "droid exec" }, analysis: r.text };
  }
}

function baseQuestions(d) {
  const q = [];
  for (const c of d.failing_by_bucket.reachability) q.push(`Reachability: "${c.name}" fails (value ${JSON.stringify(c.value)}, limit ${JSON.stringify(c.limit)}). Can these spots be welded with a different gun, a relaxed approach tolerance, or a fixture change? Weld coordinates were not altered.`);
  for (const c of d.failing_by_bucket.collision) q.push(`Collision: "${c.name}" fails (value ${JSON.stringify(c.value)}, limit ${JSON.stringify(c.limit)}). Does this path need a sampling planner or a via-point change?`);
  for (const c of d.failing_by_bucket.takt) q.push(`Takt: "${c.name}" fails (value ${JSON.stringify(c.value)}, limit ${JSON.stringify(c.limit)}). Is a takt or transfer-time change acceptable?`);
  return q;
}

function deterministicChange(c) {
  const k = c.counts;
  const list = (xs) => xs.slice(0, 20).map((x) => x.spot).join(", ") + (xs.length > 20 ? ", ..." : "");
  return [
    `Body \`${c.body_id_before}\` -> \`${c.body_id_after}\`: ${k.spots_before} -> ${k.spots_after} spots.`, "",
    `- added: ${k.added}${k.added ? ` (${list(c.added)})` : ""}`,
    `- removed: ${k.removed}${k.removed ? ` (${list(c.removed)})` : ""}`,
    `- moved: ${k.moved}${k.moved ? ` (${list(c.moved)})` : ""}`,
    `- normal changed: ${k.normal_changed}`, `- sheet stack changed: ${k.sheet_stack_changed}`,
    `- weld schedule changed: ${k.weld_schedule_changed}`, `- gun changed: ${k.gun_changed}`,
    `- obstacles added/removed/changed: ${k.obstacles_added}/${k.obstacles_removed}/${k.obstacles_changed}`, "",
  ].join("\n");
}
