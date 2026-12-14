#!/usr/bin/env node
// Structural diff of two Body JSON files (contract/types.ts `Body`).
// usage: node pipeline/diff-body.mjs OLD.json NEW.json [--out change-summary.json] [--eps-mm 0.01]
// Deterministic: the LLM narrates this file, it never computes the diff itself.
import { readJson, writeJson, parseArgs, die } from "./lib.mjs";

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const unit = (v) => { const n = Math.hypot(...v); return n ? v.map((x) => x / n) : v; };

export function diffBodies(oldB, newB, epsMm = 0.01) {
  const om = new Map(oldB.spots.map((s) => [s.id, s]));
  const nm = new Map(newB.spots.map((s) => [s.id, s]));
  const added = [], removed = [], moved = [], normal_changed = [], sheet_stack_changed = [], weld_schedule_changed = [], gun_changed = [];
  for (const [id, s] of nm) if (!om.has(id)) added.push({ spot: id, p_m: s.p_m, n: s.n });
  for (const [id] of om) if (!nm.has(id)) removed.push({ spot: id });
  for (const [id, n] of nm) {
    const o = om.get(id);
    if (!o) continue;
    const d_mm = Math.hypot(...n.p_m.map((x, i) => x - o.p_m[i])) * 1000;
    if (d_mm > epsMm) moved.push({ spot: id, from_p_m: o.p_m, to_p_m: n.p_m, distance_mm: Math.round(d_mm * 1e4) / 1e4 });
    const a = unit(o.n), b = unit(n.n);
    const ang = Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
    if (ang > 1e-6) normal_changed.push({ spot: id, from_n: o.n, to_n: n.n, angle_rad: Math.round(ang * 1e6) / 1e6 });
    if (!same(o.sheet_stack, n.sheet_stack)) sheet_stack_changed.push({ spot: id, from: o.sheet_stack, to: n.sheet_stack });
    if (!same(o.weld_schedule, n.weld_schedule)) weld_schedule_changed.push({ spot: id, from: o.weld_schedule ?? null, to: n.weld_schedule ?? null });
    if (!same(o.gun, n.gun)) gun_changed.push({ spot: id, from: o.gun ?? null, to: n.gun ?? null });
  }
  const oo = new Map((oldB.obstacles ?? []).map((b) => [b.id, b]));
  const no = new Map((newB.obstacles ?? []).map((b) => [b.id, b]));
  const obstacles = {
    added: [...no.keys()].filter((k) => !oo.has(k)),
    removed: [...oo.keys()].filter((k) => !no.has(k)),
    changed: [...no.keys()].filter((k) => oo.has(k) && !same(oo.get(k), no.get(k))),
  };
  const counts = {
    spots_before: oldB.spots.length, spots_after: newB.spots.length,
    added: added.length, removed: removed.length, moved: moved.length, normal_changed: normal_changed.length,
    sheet_stack_changed: sheet_stack_changed.length, weld_schedule_changed: weld_schedule_changed.length, gun_changed: gun_changed.length,
    obstacles_added: obstacles.added.length, obstacles_removed: obstacles.removed.length, obstacles_changed: obstacles.changed.length,
  };
  return {
    schema: "cellplan.change-summary.v1",
    body_id_before: oldB.body_id, body_id_after: newB.body_id,
    epsilon_mm: epsMm,
    unchanged: Object.values(counts).slice(2).every((x) => x === 0) && same(oldB.mesh, newB.mesh),
    counts, added, removed, moved, normal_changed, sheet_stack_changed, weld_schedule_changed, gun_changed, obstacles,
    mesh_changed: !same(oldB.mesh, newB.mesh),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  if (pos.length !== 2) die("usage: node pipeline/diff-body.mjs OLD.json NEW.json [--out FILE] [--eps-mm N]", 2);
  const summary = diffBodies(readJson(pos[0]), readJson(pos[1]), flags["eps-mm"] ? Number(flags["eps-mm"]) : 0.01);
  if (flags.out) writeJson(flags.out, summary);
  else process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  console.error(`diff-body: ${JSON.stringify(summary.counts)}`);
}
