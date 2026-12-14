# pipeline/

The CellPlan planning pipeline. Plain Node ESM, no build step, no dependencies beyond the repo's own
(`tsx` for the solver CLI, `droid` for Droid Exec). **Agents orchestrate, solvers decide.**

| File | Role | Numbers? |
|---|---|---|
| `adapter.mjs` | Runs the solver (`cli/cellplan.ts`). **Vercel Sandbox integration point.** | produces (solver) |
| `loop.mjs` | Orchestrates diff -> solve -> validate -> digest -> Droid -> validate -> rerun, max 5 | copies only |
| `diff-body.mjs` | Structural body diff -> `change-summary.json` | deterministic |
| `read-results.mjs` | Digest of results/checks for the Droid | copies only |
| `validate-proposal.mjs` | Rejects anything but spot -> robot reassignments | - |
| `archive-attempt.mjs` | `out/attempts/attempt-NN/` | - |
| `provenance.mjs` | `provenance.json` (adapter, invocation, git SHA, `mock`) | - |
| `droid.mjs` | `droid exec -f <prompt> -o json` wrapper, read-only; number guard for prose | never trusted for numbers |
| `board.mjs` | Vercel Board events via `vercel board post` + `board-log.jsonl` | - |
| `pr-body.mjs` | Draft PR body from artefacts | copies only |
| `review-comment.mjs` | Runs `cellplan verify`, quotes output, optional reviewer Droid | copies only |
| `prompts/*.md` | Droid playbooks: analyze-failure, change-summary, pr-description, reviewer | |

## Adapter CLI (the Sandbox contract)

```
node pipeline/adapter.mjs run --body B --cell C --robots DIR --out DIR [--override FILE] [--adapter real|mock]
node pipeline/adapter.mjs verify DIR
```

Exit codes: `0` bundle written, all checks pass; `1` bundle written, some checks fail; `2` usage/input error
or no bundle; `3` override with the mock adapter (cannot be evaluated). The out dir receives `body.json`, `cell.json`,
`robots/`, `results.json`, `checks.json`, `report.md`, `solver.log`, `provenance.json`.

**Vercel Sandbox:** nothing else in `pipeline/` imports the solver, so moving the solver into a Sandbox
means: create a sandbox, copy in `solver/ cli/ robots/ package*.json` plus the inputs, `npm ci`, run the
`adapter.mjs run ...` line above, copy `--out` back. The interface does not change. This is where heavy
native solver dependencies should live. Not implemented yet (no Sandbox credentials; TASK deferred).

**`--override`:** passed to the solver as `cellplan run --assignment FILE`. Each proposed spot -> robot
pair is pinned (the MILP allocates the remaining spots, rebalancing never moves a pin), and the whole plan
is re-timed and re-checked. A pin the robot cannot reach is not applied: `results.assignment_override`
records it with the reach reason and the check "assignment overrides reachable by their robot and
applied" fails. The pins are copied into the bundle as `assignment.json`, so `verify` replays the run.

**`--adapter mock`:** development fallback only. Copies the labelled MOCK bundle from `fixtures/`, runs
nothing, writes `mock: true` provenance; the PR body and reviewer print a MOCK SOLVER OUTPUT banner.

## Run locally

```
npm ci
node pipeline/loop.mjs --body fixtures/reference_station/body.json --cell fixtures/reference_station/cell.json \
  --robots robots --out /tmp/plan --proposer stub          # offline, no LLM; or --proposer droid with FACTORY_API_KEY
node pipeline/pr-body.mjs /tmp/plan
node pipeline/review-comment.mjs /tmp/plan
```

Verdicts: `SUCCESS` (no failing takt/reachability/collision checks), `NEEDS_REVIEW` (with engineering
questions), `ERROR`. Each attempt directory holds `proposal.json`, `proposal-validation.json`,
`analysis.md`, `results.json`, `checks.json`, `report.md`, `provenance.json`, `verdict.json`.
