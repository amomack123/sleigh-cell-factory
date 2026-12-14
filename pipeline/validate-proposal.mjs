#!/usr/bin/env node
// Validates a reassignment proposal (normally written by the analysis Droid) before anything acts on it.
// usage: node pipeline/validate-proposal.mjs PROPOSAL.json --body BODY.json --cell CELL.json [--out verdict.json]
// Exit 0 valid, 1 invalid (readable errors on stderr), 2 usage.
//
// A proposal may ONLY map existing spot IDs to existing robot IDs. It may never move a spot, change a
// normal, a sheet stack, a weld schedule, a gun, or any other geometry. Anything else is rejected.
import { readFileSync } from "node:fs";
import { readJson, writeJson, parseArgs, die } from "./lib.mjs";

export const PROPOSAL_SCHEMA = "cellplan.reassignment.v1";
const TOP_KEYS = new Set(["schema", "body_id", "rationale", "reassignments", "questions", "proposer"]);
const ITEM_KEYS = new Set(["spot", "robot", "reason"]);
// Contract geometry/process fields (contract/types.ts). Their presence anywhere in a proposal is a hard reject.
const FORBIDDEN = new Set(["p_m", "n", "rpy_rad", "min_m", "max_m", "sheet_stack", "thickness_mm", "weld_schedule", "gun",
  "obstacles", "mesh", "spots", "base", "tcp", "tool", "q_rad", "psi_rad", "home_q_rad", "fixtures", "zones", "waypoints",
  "cycle_s", "makespan_s", "pass", "value", "limit"]);

function scanForbidden(v, path, errs) {
  if (Array.isArray(v)) v.forEach((x, i) => scanForbidden(x, `${path}[${i}]`, errs));
  else if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      if (FORBIDDEN.has(k)) errs.push(`${path}.${k}: geometry/result field "${k}" is not allowed; proposals are spot -> robot reassignments only`);
      scanForbidden(x, `${path}.${k}`, errs);
    }
}

export function validateProposal(proposal, body, cell) {
  const errs = [];
  if (!proposal || typeof proposal !== "object" || Array.isArray(proposal)) return { valid: false, errors: ["proposal must be a JSON object"] };
  scanForbidden(proposal, "$", errs);
  for (const k of Object.keys(proposal)) if (!TOP_KEYS.has(k)) errs.push(`$.${k}: unknown top-level field (allowed: ${[...TOP_KEYS].join(", ")})`);
  if (proposal.schema !== PROPOSAL_SCHEMA) errs.push(`$.schema must be "${PROPOSAL_SCHEMA}"`);
  if (proposal.body_id !== undefined && proposal.body_id !== body.body_id) errs.push(`$.body_id "${proposal.body_id}" does not match body "${body.body_id}"`);
  if (proposal.rationale !== undefined && typeof proposal.rationale !== "string") errs.push("$.rationale must be a string");
  if (proposal.questions !== undefined && !(Array.isArray(proposal.questions) && proposal.questions.every((q) => typeof q === "string")))
    errs.push("$.questions must be an array of strings");
  const spots = new Set(body.spots.map((s) => s.id));
  const robots = new Set(cell.robots.map((r) => r.id));
  const seen = new Set();
  if (!Array.isArray(proposal.reassignments)) errs.push("$.reassignments must be an array");
  else proposal.reassignments.forEach((r, i) => {
    const p = `$.reassignments[${i}]`;
    if (!r || typeof r !== "object" || Array.isArray(r)) return errs.push(`${p}: must be an object {spot, robot, reason?}`);
    for (const k of Object.keys(r)) if (!ITEM_KEYS.has(k)) errs.push(`${p}.${k}: not allowed (only spot, robot, reason)`);
    if (typeof r.spot !== "string" || !spots.has(r.spot)) errs.push(`${p}.spot: "${r.spot}" is not a spot in body ${body.body_id}`);
    if (typeof r.robot !== "string" || !robots.has(r.robot)) errs.push(`${p}.robot: "${r.robot}" is not a robot in cell ${cell.cell_id} (${[...robots].join(", ")})`);
    if (r.reason !== undefined && typeof r.reason !== "string") errs.push(`${p}.reason must be a string`);
    if (seen.has(r.spot)) errs.push(`${p}.spot: "${r.spot}" is assigned more than once`);
    seen.add(r.spot);
  });
  return { valid: errs.length === 0, errors: errs, reassignment_count: Array.isArray(proposal.reassignments) ? proposal.reassignments.length : 0 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  if (pos.length !== 1 || !flags.body || !flags.cell) die("usage: node pipeline/validate-proposal.mjs PROPOSAL.json --body BODY.json --cell CELL.json [--out FILE]", 2);
  let proposal, verdict;
  try { proposal = JSON.parse(readFileSync(pos[0], "utf8")); }
  catch (e) { verdict = { valid: false, errors: [`not valid JSON: ${e.message}`] }; }
  verdict ??= validateProposal(proposal, readJson(flags.body), readJson(flags.cell));
  verdict = { schema: "cellplan.proposal-validation.v1", proposal: pos[0], ...verdict };
  if (flags.out) writeJson(flags.out, verdict);
  if (verdict.valid) console.error(`validate-proposal: OK (${verdict.reassignment_count} reassignments)`);
  else { console.error(`validate-proposal: INVALID\n${verdict.errors.map((e) => `  - ${e}`).join("\n")}`); process.exit(1); }
}
