#!/usr/bin/env node
// Writes provenance.json for a bundle: which adapter produced it, how the solver was invoked, git SHA, time, mock flag.
// usage (CLI): node pipeline/provenance.mjs --out DIR --adapter NAME --mock true|false [--invocation "..."]
import { join } from "node:path";
import { writeJson, gitSha, parseArgs, die } from "./lib.mjs";

export const ADAPTER_VERSION = "1.0.0";

export function writeProvenance(dir, { adapter, mock, invocation, exit_code = null, note = null }) {
  const p = {
    schema: "cellplan.provenance.v1",
    adapter, adapter_version: ADAPTER_VERSION,
    mock: mock === true,
    solver_invocation: invocation ?? null,
    solver_exit_code: exit_code,
    git_sha: gitSha(),
    generated_at: new Date().toISOString(),
    ...(mock ? { warning: "MOCK SOLVER OUTPUT: copied from fixtures/, NOT a solver run. No number in this bundle reflects the current body." } : {}),
    ...(note ? { note } : {}),
  };
  writeJson(join(dir, "provenance.json"), p);
  return p;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { flags } = parseArgs(process.argv.slice(2));
  if (!flags.out || !flags.adapter || flags.mock === undefined) die("usage: node pipeline/provenance.mjs --out DIR --adapter NAME --mock true|false [--invocation STR]", 2);
  writeProvenance(flags.out, { adapter: flags.adapter, mock: String(flags.mock) === "true", invocation: flags.invocation });
}
