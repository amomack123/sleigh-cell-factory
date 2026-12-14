# cellplan

A planner for spot-welding cells that takes a change request in and gives a checked plan back. Give it a car body (weld spots with positions, normals and sheet stacks) and a cell (robots, guns, fixtures, takt). It tells you:

- which robot can reach which spot, and why the rest can't;
- who welds what, in what order, and how long each robot's cycle takes;
- where robots must wait for each other so they never come within 50 mm;
- whether the station meets takt;
- for spots nobody reaches, the smallest change that would fix them, and what that change costs elsewhere.

## The idea: solvers decide, agents orchestrate

Every number in the output comes from a solver: inverse kinematics, a MILP, a time-parameterized trajectory or a distance query. No number is written by a language model. Agents can drive the tool, read its output and explain it, but they never produce the figures.

Every claim the plan makes has a check that can fail. A run writes `checks.json` alongside `results.json`. Each check has a stage, a value, a limit, pass/fail and evidence. `verify` recomputes every check from `results.json` and the inputs, then re-runs the deterministic solver on the bundle's inputs and requires `results.json` to match field for field, so an edited number (a cycle time, a joint angle) is caught and named. It exits non-zero if any check fails, an input hash has changed, a stored verdict doesn't reproduce, or the replay differs. Failures are loud: they are listed at the top of the report and are never averaged away.

## Quick start

```sh
npm install
npm test                       # vitest: kinematics, reach, timing, allocation, zones, timelines, pipeline, fixes
```

Plan the reference station and write `results.json`, `checks.json` and `report.md`:

```sh
npm run cellplan -- run --body fixtures/reference_station/body.json \
                        --cell fixtures/reference_station/cell.json \
                        --out out/reference_station
```

Re-derive every verdict from the written results (exit 1 on any failure or mismatch):

```sh
npm run cellplan -- verify out/reference_station
```

See an infeasible plan: a 40 s takt leaves 30 s after transfer, which is less than the cycle needs.

```sh
npm run cellplan -- run --body fixtures/reference_station/body.json \
                        --cell fixtures/reference_station/cell.json \
                        --takt 40 --out out/takt40
```

### Viewer

```sh
npm run viewer:data            # writes quickview/data.json from a full planner run
npm run quickview              # static viewer at http://localhost:8000
npm run viewer                 # Person B's Next.js viewer on the real bundle, http://localhost:3000
# open http://localhost:8000
```

The 3D station view does two things:

- **Reach study:** click a spot to pose every robot that reaches it. You'll see its gun angle, clearance and joint values, or why the spot is unreachable.
- **Cycle plan:** play or scrub the cycle to watch all four robots move. A per-robot Gantt shows moves, welds and waits against the time available. Below it are the headline figures, the rebalancing log, and the interlocks and warnings.

## The reference station

Four FANUC R-2000iC/210F robots respot a sedan underbody: 136 spots on 14 seams, takt 52 s, transfer 10 s, so 42 s are available. Kinematics come from the ROS-Industrial `fanuc_r2000ic_support` OPW parameters. Joint limits and speeds come from the datasheet.

Result (`out/reference_station/report.md`):

| | |
|---|---|
| Makespan | **36.6 s** vs 42 s available: **meets takt**, 5.4 s spare |
| Lower bound | 31.6 s (no allocation can beat this) |
| Spots | 126 assigned (31/32/31/32 per robot), 10 unreachable |
| Robot separation | 1 interlock wait (R1 holds 0.6 s for R2) |
| Rebalancing | 16 moves tried after the MILP, 2 kept (53.8 s → 36.6 s) |
| Checks | **30 / 33 pass** |

The three failing checks are real findings, not bugs:

1. **R2 path clearance:** two transfer legs (into RLU04 and RRL11) have no clear via in the via family, so they are kept direct and flagged.
2. **R4 path clearance:** the same for two legs into RRU01 and RKR08.
3. **All spots reachable:** the 10 tunnel-flange spots (TNL01–05, TNR01–05) can't be reached. On every robot, the gun body hits the tunnel, ending 66 mm short of the 20 mm clearance margin.

### Fixing the tunnel spots

`solver/fixes.ts` searches one lever at a time for the smallest change that makes an unreachable spot reachable. It re-verifies each proposal with the full reach solve, then re-runs the whole pipeline to measure side effects: spots lost, cycle change, takt.

- **Approach tolerance (gun tilt off the normal):** this can't fix the tunnel. None of the 10 spots is reachable with up to 20° of tilt.
- **Jaw width (gun variant):** a side-mounted jaw **5 mm narrower**, combined with **2° of tilt** (within the plant tolerance), reaches **all 10** tunnel spots.

Every proposal carries the label *valid within the model (box geometry, assumed gun); confirm in the plant's simulation tool*.

## Labelled assumptions

Everything not taken from vendor data is labelled `ASSUMPTION` in the input files and repeated in the report.

| What | Assumption |
|---|---|
| Gun | Generic servo C-gun: TCP about 0.45 m from the flange, approach axis at 90°. The throat that straddles the flange is not collision-checked. |
| Geometry | Body and fixtures are boxes, not the CAD mesh. Robot links are capsules with conservative radii estimated from the datasheet outline. |
| Motion timing | Synchronized trapezoidal joint profiles (t_acc 0.3 s) stand in for TOPP-RA. A per-stop settle of 0.295 s is **calibrated** so that 10 spots at 50 mm pitch average FANUC's published **0.412 s per 50 mm move**. |
| Weld dwell | The plant's weld schedule when given. Otherwise a labelled rule of thumb from the sheet stack: squeeze 4 cycles, weld 10 cycles per mm of the thinnest sheet, hold 4 cycles, at the cell's mains frequency (default 60 Hz), plus gun open. Gun close hides behind the approach and settle. |
| Robot separation | Robots stay ≥ 50 mm apart on the capsule model, enforced by prioritized waits (longest cycle first). |
| Transfers | Routed through a fixed family of joint vias, not a general motion planner. Legs it can't clear are flagged by the path-clearance check. |
| Approach tolerance | The plant's accepted gun tilt off the normal is a cell input (`approach_tolerance_deg`). If it is absent, **10°** is used and labelled as an assumption. |
| Jaw lever | A **250 mm** side-mounted slim jaw arm before the throat, no narrower than 40 mm radius. |

## Layout

```
solver/      kinematics (OPW IK), reach, timing, allocation MILP (HiGHS wasm), sequencing,
             timelines, zones / robot separation, path vias, pipeline, checks, fix proposals
cli/         cellplan run / verify
fixtures/    reference station body + cell (and its generator)
robots/      robot models with sourced kinematics, limits and timing
quickview/   static three.js viewer (index.html + data.json)
viewer/      Person B's Next.js dashboard
contract/    Person B's contract mirror: types, JSON schemas, bundle validator
fixtures/    reference_station/ (real inputs) + Person B's labelled MOCK bundle
docs/        answers to Person B's open contract questions
test/        vitest suites
```

## Person B integration

Person B's repo (contract mirror, JSON schemas, bundle validator, mock fixtures, Next.js viewer) is merged in.

- `cellplan run --out out/<station>` writes a bundle in B's layout: `body.json`, `cell.json`, `robots/<model_id>.json`, `results.json`, `checks.json`, plus `report.md`.
- `npm run validate:out` checks the real bundle against B's schemas and cross-file rules; `npm run validate:fixtures` checks B's mock bundle. Both pass.
- `results.robots[].segments` uses B's proposed shape (travel / weld / wait / home), so the viewer doesn't need to derive segments.
- Answers to B's 11 open questions, the list of additive fields, and how the real station differs from the mock: [docs/answers-for-person-b.md](docs/answers-for-person-b.md).
- `cellplan run --assignment FILE` evaluates fixed spot → robot pins; B's replanning loop uses it to re-run a Droid proposal. Not done yet: writing a full `original/` plan for B's plan switch.
