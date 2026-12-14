# Handoff to Claude Code: CellPlan planning pipeline (TASK-4 + TASK-5)

You are Claude Code, working in the repository at the root where this file lives.
This document is the complete specification for the work. It was prepared by the
Factory workstream that built Phases 1-2. Read it fully before writing any code.

**Do not ask the user to re-explain the project. Everything you need is here or in
the referenced repo files.**

---

## 1. What CellPlan is

CellPlan is a two-person hackathon project (Vercel x Factory, "Sleigh the Backlog").
A robotic manufacturing simulation: when a new vehicle body design arrives, weld
spots must be reassigned across four articulated robot arms, and the cell must
still meet takt time.

- **Person A** built the deterministic solver: IK, MILP spot assignment,
  trajectory generation, collision checking, takt timing. It is in `solver/`
  with a CLI in `cli/cellplan.ts`. **It is done and merged. Never modify it.**
- **Person B** (this workstream) owns everything downstream: the data contract,
  mock fixtures, an interactive 3D viewer (done), and the automation you are
  about to build.

Core principle (from the project brief): **agents orchestrate, solvers decide.**
No language model ever outputs a joint angle, a collision verdict, or a cycle
time. Those come only from the deterministic solver. The LLM steps diff inputs,
interpret failures, propose reassignments, and write things up for a human.

## 2. Current repository state (verify with git, then trust these paths)

- `main` is at commit `d2cbcb9`, in sync with `origin/main`
  (https://github.com/amomack123/sleigh-cell-factory.git, public).
- `contract/` - the frozen v1 data contract:
  - `contract/types.ts` - Person A's TypeScript types, verbatim. All field names
    carry units (`_m`, `_rad`, `_s`, `_mm`).
  - `contract/schemas/*.schema.json` - JSON Schemas for body, cell, robot-model,
    results, checks.
  - `contract/validate.mjs` - run `node contract/validate.mjs <bundle-dir>`;
    exit 0 on success, readable errors and exit 1 otherwise. Reuse this in the
    pipeline; do not reimplement it.
- `CONTRACT.md` - the contract written for humans, including conventions
  (world frame z-up metres, URDF rpy, joint order, tool frame) and the open
  questions for Person A in section 6. **Read it before implementing.**
- `fixtures/` - a labelled MOCK bundle (do not ship as real solver output):
  - `fixtures/body.json` (136 weld spots), `fixtures/cell.json` (4 robots,
    takt 52 s, transfer 10 s), `fixtures/robots/r2000ic210f.json`.
  - `fixtures/results.json` + `fixtures/checks.json` ("optimized" mock plan).
  - `fixtures/original/results.json` + `fixtures/original/checks.json`.
- `solver/`, `cli/cellplan.ts` - Person A's real solver (TypeScript). CLI:
  - `cellplan run --body B --cell C [--robots DIR] [--takt S] --out DIR`
    writes `results.json`, `checks.json`, `report.md` into the out dir.
  - `cellplan verify DIR [--body B --cell C] [--robots DIR]` recomputes every
    check from results + inputs alone; exit 1 on any failing check, input hash
    mismatch, or unreproduced verdict.
  - Check `package.json` for how the CLI is invoked (ts runner) and mirror that.
- `out/reference_station/` - Person A's real solver output for the reference
  station. It validates against `contract/validate.mjs` (confirmed 2026-12-13).
  Key facts: makespan 36.5721 s vs 42 s available (takt 52 - transfer 10);
  30/33 checks pass; 3 real failing checks: R2 path clearance, R4 path
  clearance, allocation "all spots reachable" (10 tunnel spots unreachable with
  detail "gun vs tunnel: 66 mm short of the 20 mm clearance margin").
  **This gives you a genuine failing case for the replanning loop.**
- `viewer/` - finished Next.js static-export app (Person B + Person A styling).
  `viewer/scripts/sync-data.mjs` copies a data bundle into `viewer/public/data/`
  before dev/build, choosing: `CELLPLAN_DATA_DIR` if set, else `../out` when it
  contains `results.json`, else `../fixtures`. Do not modify viewer source;
  additive Vercel config is allowed.
- `bodies/` - **does not exist yet.** You will define it (step 2 below).
  Check Person A's `README.md` and `docs/` first for input conventions.
- Root `package.json` scripts include `validate:fixtures` and Person A's
  `viewer` script. Add to this file; never replace its content.

Shared-space reference docs (also useful, read-only):
`/Users/amogh/.factory/spaces/ce5a3376-8d35-4e97-b725-e48440d8aa06/docs/`
contains `plan.md` (full plan + ground rules), `reference/brief.md` (project
brief with the architecture table), `reference/solver-contract-v1.md` (Person
A's original handoff), and `deliverables/CONTRACT.md`.

## 3. Governing rules (violating these is a failure)

1. **Never fabricate numerical results.** Every number in a PR, an attempt
   record, or a review comes from a solver output file, or is explicitly
   marked as unavailable. The LLM never invents a cycle time, a clearance
   value, or a check result.
2. **Never modify approved weld coordinates automatically.** Droid proposals
   are spot-to-robot reassignments only. They may never move a spot, change a
   normal, or touch geometry.
3. **The mock adapter is explicitly labelled** in its file header, in the
   provenance it writes, and in every PR it feeds. Copying fixtures is never
   represented as a successful solver rerun. The real `cellplan` CLI exists
   now, so the mock is a development fallback only.
4. **No secrets in files.** `FACTORY_API_KEY` comes from GitHub Actions
   secrets and appears nowhere in the repo. `.gitignore` covers `.env*`.
5. **Nothing is pushed, deployed, or opened as a real PR without the user's
   explicit go-ahead.** Build and verify everything locally. The GitHub
   workflow is delivered as a file, tested as far as possible offline.
6. **Minimum necessary workflow permissions** (job-scoped `permissions:`).
7. Paths you own: `.github/`, `pipeline/`, `bodies/README.md` (and the
   `bodies/` layout doc). Do not modify `solver/`, `cli/`, `contract/`,
   `CONTRACT.md`, `fixtures/`, or viewer source. `out/` is generated output,
   never hand-edited. `SETUP.md` and Vercel configuration are owned by the
   workstream's TASK-6 (in progress) - skip steps 8 and 10 below.

## 4. What to build (the user's architecture, verbatim)

Droid Exec must participate in the actual manufacturing planning decision
loop, beyond writing PR descriptions:

1. GitHub Actions triggers on changes to `bodies/**` on main. Also support
   `workflow_dispatch` for manual testing.
2. Droid Exec analyzes the old vs new body and spot file and produces a
   structured change summary.
3. Execute the deterministic solver through an isolated adapter designed for
   Vercel Sandbox integration.
4. Read `results.json` and `checks.json`.
5. If takt, reachability or collision checks fail:
   - Droid analyzes the failure evidence.
   - Droid proposes a structured spot reassignment.
   - Validate the proposal against the contract.
   - Rerun the deterministic solver.
   - Repeat for a maximum of 5 attempts.
   - Preserve every attempt and its results.
   - Never modify approved weld coordinates automatically.
   - Never fabricate numerical results.
6. If unresolved, produce a NEEDS_REVIEW result with outstanding engineering
   questions.
7. Generate a draft PR explaining the design changes, attempted adaptations,
   before/after metrics and remaining failures.
8. A separate reviewer Droid independently reviews the evidence. Run
   `cellplan verify` (it exists now - `cli/cellplan.ts`).
9. Track the planning request through Vercel Board, including intake, claim,
   attempts and checked result.
10. Prepare the Vercel Preview integration.

Use `FACTORY_API_KEY` from GitHub Actions secrets. Request minimum necessary
workflow permissions.

## 5. Implementation order

Build in this order. Each step lists its files and how to verify it offline.

### Step 1 - Deterministic pipeline scripts (`pipeline/`, plain Node `.mjs`, no build step)

- `pipeline/diff-body.mjs` - structural diff of two Body JSON files:
  spots added, removed, moved (position changed beyond a small epsilon),
  normal changes, sheet-stack or weld-schedule changes, gun changes.
  Output: `change-summary.json` (structured) - the LLM narrates from this,
  it does not compute the diff itself.
- `pipeline/validate-proposal.mjs` - validates a reassignment proposal:
  JSON parse; every spot ID exists in the body; every robot ID exists in the
  cell; each spot assigned at most once; no geometry fields may appear
  (reject anything that is not spot -> robot). Exit 1 with readable errors.
- `pipeline/archive-attempt.mjs` - copies an attempt's artefacts into
  `out/attempts/attempt-NN/` (proposal, analysis, results, checks, verdict).
- `pipeline/read-results.mjs` - reads results.json + checks.json and emits a
  compact JSON digest: failing checks grouped by stage (takt / reachability
  / collision buckets), per-robot cycle times, makespan, unreachable list.
  This digest (not the raw files) is what the LLM analysis steps consume.
- `pipeline/provenance.mjs` - writes `out/provenance.json`: adapter name and
  version, solver invocation, git SHA, timestamp, `mock: true|false`.

Verify: `node --check` each file; run the diff on
`fixtures/body.json` vs a synthetic modified copy you create under `/tmp`
(never in `fixtures/`); run the digest reader on `out/reference_station/`
and confirm it reports exactly 3 failing checks.

### Step 2 - The solver adapter (`pipeline/adapter.mjs`)

- Primary path: invoke the real `cellplan run` (see `cli/cellplan.ts` and
  root `package.json` for the exact invocation) with `--body`, `--cell`,
  `--robots`, `--out`; propagate its exit code; write provenance with
  `mock: false`.
- Interface: `node pipeline/adapter.mjs run --body B --cell C --robots DIR
  --out DIR [--override FILE]` - a plain CLI documented in
  `pipeline/README.md`, so it can later run inside a Vercel Sandbox without
  interface changes (document this as the Sandbox integration point; the
  brief anticipates heavier native solver deps running there).
- `--override`: first CHECK whether `cellplan run` supports a fixed-
  assignment override (inspect `cli/cellplan.ts` and `solver/pipeline.ts`;
  the CLI header shows no such flag at commit d2cbcb9). If unsupported, the
  adapter exits with code 3 and a clear message `override evaluation
  requires solver support`. Do not hack the solver and do not fake numbers.
- Mock fallback: `node pipeline/adapter.mjs run --adapter mock ...` copies
  `fixtures/` results into the out dir with `mock: true` provenance and a
  header comment; with `--override` it exits 3 as above.

Verify: run the real adapter on the reference station inputs
(`out/reference_station/body.json`, `cell.json`, `robots/`) into a `/tmp`
out dir; run `node contract/validate.mjs` on the result; run
`node cli/cellplan.ts verify` (exact invocation per package.json) on it.

### Step 3 - The replanning loop (`pipeline/loop.mjs` + prompt playbooks)

- `pipeline/loop.mjs` orchestrates deterministically: diff -> adapter run ->
  validate output (`contract/validate.mjs`) -> digest -> if no failing
  takt/reachability/collision checks, verdict SUCCESS; otherwise invoke the
  Droid analysis step, validate its proposal (`validate-proposal.mjs`), rerun
  the solver with the override, archive the attempt, repeat - max 5 attempts.
- The Droid steps are `droid exec` headless invocations driven by prompt
  files in `pipeline/prompts/`:
  - `analyze-failure.md` - input: the digest JSON; output: structured JSON
    reassignment proposal (spot -> robot only). The prompt must instruct:
    propose only reassignments, never geometry changes, respond with JSON
    only.
  - `change-summary.md` - narrates `change-summary.json` for the PR.
  - `pr-description.md` - writes the PR body from artefacts (step 5).
  - `reviewer.md` - the reviewer droid (step 6).
- If the adapter has no override support (expected, see step 2): after the
  first validated proposal, the loop records the proposal and terminates in
  NEEDS_REVIEW with outstanding engineering questions (including "solver
  needs a fixed-assignment evaluation mode"). This is the honest path, not a
  failure of your work.
- Every attempt is preserved under `out/attempts/attempt-NN/` with
  `verdict.json` stating SUCCESS / NEEDS_REVIEW / ERROR and why.

Verify: full local run of the loop with the real adapter on the reference
station inputs. Expected: it reads 3 failing checks, produces a proposal,
validates it, cannot rerun, archives attempt-01, ends NEEDS_REVIEW with
engineering questions. Also a mock-adapter run: same NEEDS_REVIEW path,
provenance `mock: true`.

### Step 4 - The GitHub Actions workflow (`.github/workflows/plan.yml`)

- Triggers: `push` to `main` with `paths: ["bodies/**"]`; `workflow_dispatch`
  with inputs for body path and base ref (manual testing).
- Job-scoped `permissions:` `contents: write`, `pull-requests: write` -
  nothing else.
- `concurrency:` one run per body (`group: plan-${{ <body id> }}`,
  `cancel-in-progress: false`).
- Recursion prevention: trigger only on `main` + `bodies/**`; result commits
  go to branches named `plan/<body_id>-<short_sha>-<run_number>`; automated
  commit messages contain `[skip ci]`.
- Steps: checkout with full history; setup Node; `npm ci`; detect the changed
  body file(s) (push: `git diff` against the previous commit; dispatch: from
  inputs); write `out/` via `pipeline/loop.mjs`; run the Droid Exec steps
  (`FACTORY_API_KEY` from secrets; fail fast with a clear message if absent);
  validate the final bundle with `contract/validate.mjs`; create the unique
  planning branch; commit `out/` (message with `[skip ci]`); open a DRAFT PR
  with `gh pr create --draft` using the generated PR body.
- Verify the `droid exec` invocation against the official Factory docs
  (https://docs.factory.ai/llms.txt - fetch it) and
  `/Users/amogh/code/factory-vercel-hackathon/node_modules/.bin/droid
  exec --help`. Cite the docs you used in `SETUP.md`.

Verify: parse the YAML; if `actionlint` is available run it; walk the run
book mentally against the acceptance criteria below.

### Step 5 - The draft PR content

Generated from artefacts only, with sections: what changed (from the change
summary), before/after spot assignments, per-robot timing comparison, failing
and passing checks, attempts and their verdicts, remaining engineering
questions. If any artefact came from the mock adapter, a visible
"MOCK SOLVER OUTPUT" banner appears at the top. Never a fabricated number.

### Step 6 - The reviewer Droid (second job or second workflow)

- Triggered after the planning PR is created (job in the same workflow on the
  planning branch is acceptable).
- Read-only: checks out the PR branch, runs the real `cellplan verify` on
  `out/`, and posts its actual output as a PR comment/review. If verify is
  unavailable in the environment, the comment says so. It never invents
  verification results.

### Step 7 - Vercel Board tracking

Research the official Vercel docs first (https://vercel.com/docs and the
Vercel API docs - fetch them). Track the planning request through Vercel
Board: intake, claim, attempts, checked result. If Board has no usable API,
say so plainly, leave clearly labelled stub functions in
`pipeline/board.mjs` with the integration points marked, and document the
manual alternative in `SETUP.md`. Do not invent an API.

### Step 8 - Vercel Preview preparation

**Handled by the workstream's TASK-6. Skip this step.**

### Step 9 - `bodies/` layout

- Check Person A's `README.md` / `docs/` for input conventions, then write
  `bodies/README.md` defining where new/updated body files land
  (`bodies/<body_id>.json` + optional cell overrides), matching the adapter's
  expected inputs.

### Step 10 - `SETUP.md`

**Handled by the workstream's TASK-6. Skip this step.**

## 6. Acceptance criteria (all must hold)

Contract and rules:
- [ ] `solver/`, `cli/`, `contract/`, `CONTRACT.md`, `fixtures/` and viewer
      source are byte-identical before and after your work (`git status`).
- [ ] No string `FACTORY_API_KEY` value anywhere; only
      `secrets.FACTORY_API_KEY` in the workflow. No credentials in any file.
- [ ] Every LLM-proposed change is a spot-to-robot reassignment; the
      validator rejects anything touching geometry (test this with a
      malicious proposal containing `p_m` and confirm exit 1).

Scripts:
- [ ] `node --check` passes on every `pipeline/*.mjs`.
- [ ] `pipeline/diff-body.mjs` on a synthetic change under `/tmp` reports the
      correct added/removed/moved spots (verify by hand on a small case).
- [ ] `pipeline/read-results.mjs out/reference_station` reports exactly the
      3 failing checks that exist there.
- [ ] The real adapter run reproduces a valid bundle:
      `node contract/validate.mjs <tmpdir>` exits 0.
- [ ] `cellplan verify` (real CLI) exits 0 on the adapter's output for the
      reference station, and exits 1 when a result file is tampered with
      (prove the reviewer can catch things).

Loop:
- [ ] Local loop run on the reference station ends in NEEDS_REVIEW (because
      the solver lacks override support), with `out/attempts/attempt-01/`
      containing the proposal, the validated proposal verdict, results,
      checks, and a `verdict.json` giving the reason.
- [ ] The proposal it validated contains only spot -> robot reassignments.
- [ ] A second run with a tampered failing checks file still never invents
      numbers: all numbers in `verdict.json` and the PR body trace to files.
- [ ] Mock adapter run: provenance says `mock: true`, and the PR body
      template prints the MOCK SOLVER OUTPUT banner.

Workflow:
- [ ] `.github/workflows/plan.yml` parses; `actionlint` passes if available.
- [ ] Triggers are exactly `push`/`paths: bodies/**` on `main` +
      `workflow_dispatch`; permissions are exactly `contents: write` +
      `pull-requests: write`; a `concurrency` group exists; automated commits
      contain `[skip ci]`; planning branches match `plan/*`.
- [ ] A missing `FACTORY_API_KEY` fails the workflow fast with a clear
      message (document how you verified this without running it).

Reviewer:
- [ ] The reviewer job runs the real `cellplan verify` and its comment
      template quotes actual command output only; the unavailable path is
      explicit.

Docs:
- [ ] `SETUP.md` lists every credential and dashboard step with doc citations.
- [ ] `pipeline/README.md` documents the adapter CLI as the Vercel Sandbox
      integration point.
- [ ] `bodies/README.md` defines the body-file layout consistent with
      Person A's conventions.

Process:
- [ ] Everything is committed locally on `main` (only your paths). Nothing
      pushed, nothing deployed, no real PR opened.

## 7. Known gaps and open questions (carry them into the PR/NEEDS_REVIEW text)

1. `cellplan run` has no fixed-assignment override mode (checked at
   d2cbcb9). Person A must add it for the rerun step and for the
   "original plan" viewer bundle. Until then the loop's honest endpoint is
   NEEDS_REVIEW with the validated proposal attached.
2. Where Person A expects input body files to live (their repo has
   `out/reference_station/body.json` as an output copy; `bodies/` is new).
3. Vercel Board's API surface - research, don't assume.
4. The remaining contract open questions are in `CONTRACT.md` section 6.

## 8. Reference links

- Factory docs (Droid Exec, auth env vars): https://docs.factory.ai/llms.txt
- Vercel docs: https://vercel.com/docs
- Vercel API: https://vercel.com/docs/rest-api
- Local droid CLI: `node_modules/.bin/droid` (`droid exec --help`)
