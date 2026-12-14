#!/usr/bin/env node
// Copies one replanning attempt's artefacts into <out>/attempts/attempt-NN/.
// usage: node pipeline/archive-attempt.mjs --out OUT_DIR --n N [--bundle DIR] [--proposal F] [--proposal-validation F]
//        [--analysis F] [--verdict F]
import { join, basename } from "node:path";
import { parseArgs, die, copyIfExists } from "./lib.mjs";

export function attemptDir(out, n) { return join(out, "attempts", `attempt-${String(n).padStart(2, "0")}`); }

export function archiveAttempt(out, n, { bundle, proposal, proposalValidation, analysis, verdict, extra = [] }) {
  const dir = attemptDir(out, n);
  const copied = [];
  if (bundle) for (const f of ["results.json", "checks.json", "report.md", "provenance.json", "solver.log"])
    if (copyIfExists(join(bundle, f), join(dir, f))) copied.push(f);
  for (const [src, name] of [[proposal, "proposal.json"], [proposalValidation, "proposal-validation.json"], [analysis, "analysis.md"], [verdict, "verdict.json"], ...extra.map((e) => [e, basename(e)])])
    if (src && copyIfExists(src, join(dir, name))) copied.push(name);
  return { dir, copied };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  if (!flags.out || !flags.n) die("usage: node pipeline/archive-attempt.mjs --out DIR --n N [--bundle DIR] [--proposal F] [--proposal-validation F] [--analysis F] [--verdict F]", 2);
  const r = archiveAttempt(flags.out, Number(flags.n), { bundle: flags.bundle, proposal: flags.proposal, proposalValidation: flags["proposal-validation"], analysis: flags.analysis, verdict: flags.verdict });
  console.error(`archive-attempt: ${r.dir} <- ${r.copied.join(", ") || "(nothing)"}`);
}
