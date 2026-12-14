#!/usr/bin/env node
// Builds the draft-PR body from pipeline artefacts only.
// usage: node pipeline/pr-body.mjs OUT_DIR [--narrate] [--out pr-body.md]
// Every number in the tables is read from results.json / checks.json / verdict.json. With --narrate, a Droid
// writes a short summary paragraph; it is dropped if it contains any number that does not appear in the
// artefacts (droid.mjs untracedNumbers).
import { join } from "node:path";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { readJson, writeText, parseArgs, die } from "./lib.mjs";
import { digest } from "./read-results.mjs";
import { droidExec, untracedNumbers } from "./droid.mjs";

const { pos, flags } = parseArgs(process.argv.slice(2));
if (pos.length !== 1) die("usage: node pipeline/pr-body.mjs OUT_DIR [--narrate] [--out FILE]", 2);
const OUT = pos[0];
const opt = (f) => (existsSync(join(OUT, f)) ? readJson(join(OUT, f)) : null);
const verdict = opt("verdict.json"), prov = opt("provenance.json");
if (!verdict) die(`pr-body: ${OUT}/verdict.json missing; run pipeline/loop.mjs first`);
const after = digest(OUT);
const before = existsSync(join(OUT, "baseline", "results.json")) ? digest(join(OUT, "baseline")) : null;
const mock = verdict.mock || prov?.mock === true || after.mock;
const fmt = (x) => (x === null || x === undefined ? "n/a" : typeof x === "object" ? JSON.stringify(x) : String(x));

const L = [];
if (mock) L.push("> [!WARNING]", "> **MOCK SOLVER OUTPUT.** This bundle was copied from `fixtures/` by the mock adapter. No solver ran; no number below reflects this body.", "");
L.push(`## CellPlan: ${verdict.status} - ${after.body_id} on ${after.cell_id}`, "", `**Verdict:** ${verdict.status}. ${verdict.reason}`, "");
L.push(`Request \`${verdict.request_id}\` · adapter \`${verdict.adapter}\` · proposer \`${verdict.proposer}\` · ${verdict.attempts_made}/${verdict.max_attempts} attempts · solver \`${prov?.solver_invocation ?? "n/a"}\``, "");

L.push("### What changed", "");
L.push(existsSync(join(OUT, "change-summary.md")) ? readFileSync(join(OUT, "change-summary.md"), "utf8").trim() : "_No previous body to diff against (new body or manual run)._", "");

if (flags.narrate) {
  const corpus = ["verdict.json", "digest.json", "change-summary.json"].filter((f) => existsSync(join(OUT, f))).map((f) => readFileSync(join(OUT, f), "utf8")).join("\n");
  const r = droidExec("pr-description.md", { "verdict.json": verdict, "digest.json": after, ...(before ? { "baseline digest.json": before } : {}) });
  if (r.ok && untracedNumbers(r.text, corpus).length === 0) L.push("### Summary (Droid)", "", r.text.trim(), "");
  else L.push("### Summary", "", `_Droid summary omitted: ${r.ok ? `it cited numbers not in the artefacts (${untracedNumbers(r.text, corpus).join(", ")})` : r.error}._`, "");
}

L.push("### Per-robot timing", "", `Source: ${before ? "`baseline/results.json` (previous body) vs " : ""}\`results.json\` (this body).`, "");
L.push(before ? "| Robot | spots before | cycle_s before | spots after | cycle_s after | travel_s | weld_s | wait_s |" : "| Robot | spots | cycle_s | travel_s | weld_s | wait_s |");
L.push(before ? "|---|---|---|---|---|---|---|---|" : "|---|---|---|---|---|---|");
for (const r of after.robots) {
  const b = before?.robots.find((x) => x.robot === r.robot);
  L.push(before ? `| ${r.robot} | ${fmt(b?.spot_count)} | ${fmt(b?.cycle_s)} | ${r.spot_count} | ${r.cycle_s} | ${r.travel_s} | ${r.weld_s} | ${r.wait_s} |` : `| ${r.robot} | ${r.spot_count} | ${r.cycle_s} | ${r.travel_s} | ${r.weld_s} | ${r.wait_s} |`);
}
L.push("", `Makespan ${before ? `${before.makespan_s} s -> ` : ""}${after.makespan_s} s vs ${fmt(after.available_s)} s available (takt ${after.takt_s} s). Checks passing: ${before ? `${before.checks_passing}/${before.checks_total} -> ` : ""}${after.checks_passing}/${after.checks_total}.`, "");

L.push("### Spot assignments", "");
const attemptsDir = join(OUT, "attempts");
const proposals = existsSync(attemptsDir) ? readdirSync(attemptsDir).sort().map((a) => ({ a, p: existsSync(join(attemptsDir, a, "proposal.json")) ? readJson(join(attemptsDir, a, "proposal.json")) : null, v: existsSync(join(attemptsDir, a, "proposal-validation.json")) ? readJson(join(attemptsDir, a, "proposal-validation.json")) : null })).filter((x) => x.p) : [];
const owner = new Map(after.robots.flatMap((r) => r.spots.map((s) => [s, r.robot])));
const last = proposals.findLast?.((x) => x.v?.valid) ?? [...proposals].reverse().find((x) => x.v?.valid);
if (!last) L.push("_No validated reassignment proposal._", "");
else {
  const evaluated = verdict.attempts.find((x) => `attempt-${String(x.attempt).padStart(2, "0")}` === last.a)?.status !== "NOT_EVALUATED";
  L.push(`Proposal from \`${last.a}\` by ${last.p.proposer}. ${evaluated ? "" : "**Proposed only - NOT evaluated by the solver** (no override mode)."} Weld coordinates unchanged.`, "");
  L.push("| Spot | solver assignment | proposed | reason |", "|---|---|---|---|");
  for (const r of last.p.reassignments) L.push(`| ${r.spot} | ${owner.get(r.spot) ?? "unassigned"} | ${r.robot} | ${(r.reason ?? "").replace(/\|/g, "/")} |`);
  L.push("");
}

L.push("### Checks", "");
const failing = Object.entries(after.failing_by_bucket).flatMap(([b, cs]) => cs.map((c) => ({ b, ...c })));
if (!failing.length) L.push(`All ${after.checks_total} checks pass.`, "");
else {
  L.push(`${after.checks_failing} failing of ${after.checks_total}:`, "", "| bucket | stage | check | value | limit |", "|---|---|---|---|---|");
  for (const c of failing) L.push(`| ${c.b} | ${c.stage} | ${c.name.replace(/\|/g, "/")} | ${fmt(c.value)} | ${fmt(c.limit)} |`);
  L.push("");
}

L.push("### Attempts", "", "| attempt | status | reason |", "|---|---|---|");
for (const a of verdict.attempts) L.push(`| ${a.attempt} | ${a.status} | ${(a.reason ?? "").replace(/\|/g, "/").slice(0, 300)} |`);
L.push("", "Every attempt's proposal, validation, results, checks and verdict are in `out/attempts/`.", "");

if (verdict.questions?.length) {
  L.push("### Outstanding engineering questions", "");
  for (const q of verdict.questions) L.push(`- ${q}`);
  L.push("");
}
L.push("---", "_Agents orchestrate, solvers decide: assignments, verdicts and times above come from the deterministic solver files; no model produced a number. Generated by `pipeline/pr-body.mjs`._", "");

const md = L.join("\n");
if (flags.out) writeText(flags.out, md);
else process.stdout.write(md);
