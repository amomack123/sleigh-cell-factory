#!/usr/bin/env node
// Validates a plan bundle directory (fixtures/ or out/) against solver contract v1:
// the JSON Schemas in contract/schemas/ plus structural cross-file checks.
// Usage: node contract/validate.mjs <dir>   (default: fixtures)
// Prints every problem with its file and location; exits non-zero on failure.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';

const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(process.argv[2] ?? 'fixtures');
if (!existsSync(dir)) {
  console.error(`error: bundle directory ${dir} does not exist`);
  process.exit(2);
}

const errors = [];
const bad = (msg) => errors.push(msg);

const SCHEMA_FILES = {
  body: 'body.schema.json',
  cell: 'cell.schema.json',
  robotModel: 'robot-model.schema.json',
  results: 'results.schema.json',
  checks: 'checks.schema.json',
};

const ajv = new Ajv({ allErrors: true, allowUnionTypes: true });
const schema = {};
for (const [kind, file] of Object.entries(SCHEMA_FILES)) {
  try {
    schema[kind] = ajv.compile(JSON.parse(readFileSync(join(here, 'schemas', file), 'utf8')));
  } catch (e) {
    console.error(`error: cannot load schemas/${file}: ${e.message}`);
    process.exit(2);
  }
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    bad(`${path}: cannot read or parse JSON (${e.message})`);
    return undefined;
  }
};

// Schema-validate one file. Returns the parsed data even on schema failure (already reported)
// so cross-file checks can still run on the readable parts.
const check = (kind, path, data) => {
  if (data === undefined) return undefined;
  if (!schema[kind](data)) {
    for (const e of schema[kind].errors ?? []) bad(`${path}${e.instancePath}: ${e.message}`);
  }
  return data;
};

const body = check('body', `${dir}/body.json`, readJson(`${dir}/body.json`));
const cell = check('cell', `${dir}/cell.json`, readJson(`${dir}/cell.json`));

// Input ids must be unique so every later reference is unambiguous.
const ids = (xs, what, file) => {
  const seen = new Set();
  for (const x of xs ?? []) {
    if (seen.has(x.id)) bad(`${file}: duplicate ${what} id "${x.id}"`);
    seen.add(x.id);
  }
  return seen;
};
const spotIds = ids(body?.spots, 'spot', `${dir}/body.json`);
const robotIds = ids(cell?.robots, 'robot', `${dir}/cell.json`);
const zoneIds = ids(cell?.zones, 'zone', `${dir}/cell.json`);

const robotsDir = join(dir, 'robots');
const modelFiles = existsSync(robotsDir) ? readdirSync(robotsDir).filter((f) => f.endsWith('.json')) : [];
if (!modelFiles.length) bad(`${robotsDir}: no robot model JSON files`);
const modelIds = new Set();
for (const f of modelFiles) {
  const p = join(robotsDir, f);
  const data = check('robotModel', p, readJson(p));
  if (data?.model_id) {
    if (modelIds.has(data.model_id)) bad(`${p}: duplicate model_id "${data.model_id}"`);
    modelIds.add(data.model_id);
  }
}
for (const r of cell?.robots ?? []) {
  if (!modelIds.has(r.model)) bad(`${dir}/cell.json: robot ${r.id} references model "${r.model}" with no file under robots/`);
}

const planDirs = [['', dir]];
const originalDir = join(dir, 'original');
if (existsSync(originalDir)) planDirs.push(['original', originalDir]);

for (const [label, pdir] of planDirs) {
  const tag = label ? `${label}/` : '';
  const results = check('results', `${pdir}/results.json`, readJson(`${pdir}/results.json`));
  check('checks', `${pdir}/checks.json`, readJson(`${pdir}/checks.json`));
  if (results === undefined) continue;

  if (body && results.body_id !== body.body_id) bad(`${tag}results.json: body_id "${results.body_id}" does not match body.json "${body.body_id}"`);
  if (cell && results.cell_id !== cell.cell_id) bad(`${tag}results.json: cell_id "${results.cell_id}" does not match cell.json "${cell.cell_id}"`);
  const knownRobot = (r, what) => {
    if (!robotIds.has(r)) bad(`${tag}results.json: ${what} references robot "${r}" which is not in cell.json`);
  };

  for (const r of results.robots ?? []) {
    knownRobot(r.robot, `robots[${r.robot}]`);
    const seen = new Set();
    for (const s of r.spots ?? []) {
      if (!spotIds.has(s)) bad(`${tag}results.json: robots[${r.robot}].spots references unknown spot "${s}"`);
      if (seen.has(s)) bad(`${tag}results.json: robots[${r.robot}].spots lists spot "${s}" more than once`);
      seen.add(s);
    }
    const ws = r.waypoints ?? [];
    ws.forEach((w, i) => {
      if (w.q_rad?.length !== 6) bad(`${tag}results.json: robots[${r.robot}].waypoints[${i}].q_rad must have 6 entries`);
      if (i > 0 && w.t_s <= ws[i - 1].t_s) bad(`${tag}results.json: robots[${r.robot}].waypoints[${i}].t_s does not increase (previous ${ws[i - 1].t_s}, this ${w.t_s})`);
    });
  }
  for (const s of results.spots ?? []) {
    if (!spotIds.has(s.spot)) bad(`${tag}results.json: spots[${s.spot}] is not a spot in body.json`);
    if (s.robot !== null && s.robot !== undefined) knownRobot(s.robot, `spots[${s.spot}].robot`);
    if (s.q_rad !== null && s.q_rad !== undefined && s.q_rad.length !== 6) bad(`${tag}results.json: spots[${s.spot}].q_rad must have 6 entries`);
  }
  for (const u of results.unreachable ?? []) {
    if (!spotIds.has(u.spot)) bad(`${tag}results.json: unreachable spot "${u.spot}" is not in body.json`);
  }
  // additive (Person A): when cell.json has no hand-drawn zones the solver generates grid cells and
  // lists them in results.zones_used; an interlock may name either
  const usedZoneIds = new Set((results.zones_used ?? []).map((z) => z.id));
  for (const it of results.interlocks ?? []) {
    knownRobot(it.robot, 'interlock');
    if (!zoneIds.has(it.zone) && !usedZoneIds.has(it.zone)) bad(`${tag}results.json: interlock zone "${it.zone}" is not in cell.json or results.zones_used`);
  }
  for (const m of results.moves ?? []) {
    if (!spotIds.has(m.spot)) bad(`${tag}results.json: move spot "${m.spot}" is not in body.json`);
    knownRobot(m.from, `move[${m.spot}].from`);
    knownRobot(m.to, `move[${m.spot}].to`);
  }
}

if (errors.length) {
  console.error(`FAIL: ${dir}: ${errors.length} problem${errors.length === 1 ? '' : 's'}`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`OK: ${dir} validated against solver contract v1: body, cell, ${modelFiles.length} robot model(s), ${planDirs.length} plan(s)${planDirs.length > 1 ? ' (main + original)' : ''}`);
