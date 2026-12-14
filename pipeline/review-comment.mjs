#!/usr/bin/env node
// Reviewer: runs the real `cellplan verify` on a bundle and writes a PR comment that quotes its output
// verbatim. Optionally a reviewer Droid (read-only) adds an independent assessment, which is labelled as
// opinion and is not allowed to restate a verify result differently from the quoted output.
// usage: node pipeline/review-comment.mjs OUT_DIR [--droid] [--out review.md]
// Exit code mirrors `cellplan verify` (0 PASS, 1 FAIL, 127 unavailable) so CI can surface it.
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { writeText, parseArgs, die } from "./lib.mjs";
import { verify } from "./adapter.mjs";
import { droidExec } from "./droid.mjs";

const { pos, flags } = parseArgs(process.argv.slice(2));
if (pos.length !== 1) die("usage: node pipeline/review-comment.mjs OUT_DIR [--droid] [--out FILE]", 2);
const OUT = pos[0];
const v = existsSync(join(OUT, "results.json")) ? verify(OUT) : { code: 127, output: `cellplan verify unavailable: ${OUT}/results.json not found` };
const status = v.code === 0 ? "PASS" : v.code === 127 ? "UNAVAILABLE" : "FAIL";
const mock = existsSync(join(OUT, "provenance.json")) && JSON.parse(readFileSync(join(OUT, "provenance.json"), "utf8")).mock === true;

const L = ["## CellPlan reviewer", ""];
if (mock) L.push("> **MOCK SOLVER OUTPUT** - this bundle came from the mock adapter; verify recomputes against the copied fixture inputs, not this body.", "");
L.push(`**\`cellplan verify out/\`: ${status}** (exit ${v.code})`, "");
if (status === "UNAVAILABLE") L.push("Verification could not run in this environment, so no verification result is claimed.", "");
L.push("<details open><summary>verify output (verbatim)</summary>", "", "```", v.output.trim() || "(no output)", "```", "</details>", "");

if (flags.droid) {
  const verdict = existsSync(join(OUT, "verdict.json")) ? JSON.parse(readFileSync(join(OUT, "verdict.json"), "utf8")) : null;
  const r = droidExec("reviewer.md", { [`cellplan verify output (exit ${v.code})`]: v.output, "verdict.json": verdict ?? "missing" });
  L.push("### Independent review (Droid, read-only)", "", r.ok ? r.text.trim() : `_Reviewer Droid did not run: ${r.error}._`, "");
}
L.push("_The verify block above is the command's actual output. The reviewer never edits the plan._", "");
const md = L.join("\n");
if (flags.out) writeText(flags.out, md);
else process.stdout.write(md);
process.exitCode = v.code;
