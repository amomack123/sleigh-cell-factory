# Repository Guidelines

## Project Structure & Module Organization

CellPlan re-plans a robotic welding cell when a body file changes. `solver/` is Person A's deterministic solver (IK, MILP spot allocation, trajectories, collision, timing) and is never created or edited by us. `contract/` is the shared data contract: `types.ts` (Person A's v1 types, verbatim), `schemas/*.schema.json`, `validate.mjs`. `fixtures/` is the mock plan bundle (body, cell, robot model, results and checks for two plans) with its generator in `fixtures/mock/`. `viewer/` is the Next.js 3D dashboard. Root `out/` will hold real solver output in the same bundle layout; `viewer/out/` is Next.js's static export and is unrelated.

## Build, Test, and Development Commands

Root tooling (plain Node 20, no build step):

- `npm run fixtures:generate` - regenerate the mock bundle
- `npm run validate:fixtures` - validate `fixtures/`; `node contract/validate.mjs <dir>` validates any bundle, including `out/`

Viewer (owned by the viewer agent):

- `cd viewer && npm run dev` - sync data, then start the dev server
- `cd viewer && npm run build` - sync data, then produce the static export in `viewer/out/`
- `cd viewer && npm run test` - vitest unit tests (kinematics, interpolation, adapter, fixture FK cross-check)
- `cd viewer && npm run lint` - ESLint
- `cd viewer && npm run typecheck` - `tsc --noEmit`
- `cd viewer && node scripts/sync-data.mjs` - copy a plan bundle into `viewer/public/data/` and write `manifest.json`; source is `CELLPLAN_DATA_DIR` when set, else `../out` when it holds `results.json`, else `../fixtures`
- Serve the export with any static server, e.g. `cd viewer/out && python3 -m http.server 4180`

## Coding Style & Naming Conventions

Root tooling is plain `.mjs` ES modules with no build step. Every number on screen comes from JSON; units live in field names (`_m`, `_rad`, `_s`, `_mm`). Contract field names are never renamed or retyped. Generated JSON is pretty-printed with numeric arrays kept on one line.

## Testing Guidelines

`fixtures/mock/generate.mjs` asserts its output before writing (assignment, cycle sums, waypoint timing, joint limits and speeds, FK on target) and must exit 0. `npm run validate:fixtures` must stay green for every bundle change. Viewer unit tests must cover forward kinematics from `q_rad` and waypoint interpolation.

## Commit & Pull Request Guidelines

Local commits on `main` only; nothing is pushed, deployed or opened as a PR unless the user asks. Stage only the paths you own (`git add <paths>`, never `git add -A`); if `.git/index.lock` exists, wait and retry. Imperative subject line, body explaining the why.

## Agent-Specific Instructions

- Never create or edit `solver/`; it belongs to Person A.
- The viewer computes presentation only: forward kinematics from `q_rad`, linear interpolation between waypoints, grouping into segments, roll-ups of values already in the files. It never produces a joint angle, a reachability or collision verdict, an assignment or a cycle time.
- Mock data is labelled: `model_note` starts with `MOCK FIXTURE`, `timing_calibration` is `MOCK`, and every check's `evidence` carries `"mock": true`.
- Root `out/` is solver output (a plan bundle); `viewer/out/` is the Next.js static export. Do not confuse them, and never gitignore the root `out/`.
- Credentials only through environment variables; never commit them.
