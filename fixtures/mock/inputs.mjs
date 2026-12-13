// Writes the transcribed input files (body, cell, robot model). Imported by generate.mjs.
import { writeFileSync, mkdirSync } from 'node:fs';
import { buildBody, buildCell, buildRobotModel } from './station.mjs';

const FIX = new URL('../', import.meta.url);

/** Pretty JSON, but with numeric arrays (positions, joint vectors) kept on one line. */
export function stringify(obj) {
  return JSON.stringify(obj, null, 2).replace(/\[\s+(-?[\d.e+-]+(?:,\s+-?[\d.e+-]+)*)\s+\]/g, (_, s) => `[${s.split(/,\s+/).join(', ')}]`) + '\n';
}

export function writeText(rel, text) {
  const url = new URL(rel, FIX);
  mkdirSync(new URL('.', url), { recursive: true });
  writeFileSync(url, text);
  return url.pathname;
}

export const writeJson = (rel, obj) => writeText(rel, stringify(obj));

export function writeInputs() {
  const body = buildBody(), cell = buildCell(), model = buildRobotModel();
  writeJson('body.json', body);
  writeJson('cell.json', cell);
  writeJson('robots/r2000ic210f.json', model);
  return { body, cell, model };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { body } = writeInputs();
  console.log(`wrote body.json (${body.spots.length} spots), cell.json, robots/r2000ic210f.json`);
}
