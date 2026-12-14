#!/usr/bin/env node
// Compact digest of a plan bundle's results.json + checks.json. The analysis Droid consumes this digest,
// never the raw files. Every number here is copied from those files; nothing is computed except counts.
// usage: node pipeline/read-results.mjs BUNDLE_DIR [--out digest.json]
import { join } from "node:path";
import { existsSync } from "node:fs";
import { readJson, writeJson, parseArgs, die, bucketOf } from "./lib.mjs";

export function digest(dir) {
  const results = readJson(join(dir, "results.json"));
  const checksRaw = readJson(join(dir, "checks.json"));
  const checks = Array.isArray(checksRaw) ? checksRaw : checksRaw.checks;
  const prov = existsSync(join(dir, "provenance.json")) ? readJson(join(dir, "provenance.json")) : null;
  const failing = checks.filter((c) => !c.pass);
  const buckets = { takt: [], reachability: [], collision: [], other: [] };
  for (const c of failing) buckets[bucketOf(c)].push({ stage: c.stage, name: c.name, value: c.value, limit: c.limit, evidence: c.evidence });
  return {
    schema: "cellplan.digest.v1",
    source_dir: dir,
    mock: prov ? prov.mock === true : /MOCK/.test(results.model_note ?? "") || results.timing_calibration === "MOCK",
    body_id: results.body_id,
    cell_id: results.cell_id,
    takt_s: results.takt_s,
    transfer_s: results.transfer_s ?? null,
    available_s: results.available_s ?? null,
    makespan_s: results.makespan_s,
    lower_bound_s: results.lower_bound_s,
    infeasible: results.infeasible,
    checks_total: checks.length,
    checks_passing: checks.length - failing.length,
    checks_failing: failing.length,
    actionable_failing: buckets.takt.length + buckets.reachability.length + buckets.collision.length,
    failing_by_bucket: buckets,
    robots: results.robots.map((r) => ({ robot: r.robot, spot_count: r.spots.length, spots: r.spots, cycle_s: r.cycle_s, travel_s: r.travel_s, weld_s: r.weld_s, wait_s: r.wait_s })),
    unreachable: results.unreachable,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  if (pos.length !== 1) die("usage: node pipeline/read-results.mjs BUNDLE_DIR [--out FILE]", 2);
  const d = digest(pos[0]);
  if (flags.out) writeJson(flags.out, d);
  else process.stdout.write(JSON.stringify(d, null, 2) + "\n");
  const b = d.failing_by_bucket;
  console.error(`read-results: ${d.checks_failing} failing of ${d.checks_total} (takt ${b.takt.length}, reachability ${b.reachability.length}, collision ${b.collision.length}, other ${b.other.length}); makespan ${d.makespan_s} s`);
}
