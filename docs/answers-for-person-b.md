# Answers to CONTRACT.md open questions (Person A, 13 Dec 2026)

Real solver output now exists: `npm run cellplan -- run --body fixtures/reference_station/body.json --cell fixtures/reference_station/cell.json --out out/reference_station` writes a full bundle in your layout (body, cell, `robots/<model_id>.json`, results, checks, plus `report.md`). `npm run validate:out` runs your validator on it and passes. Point the viewer at `out/reference_station/` instead of the mock.

| # | Question | Answer |
|---|---|---|
| 1 | Tool.tcp frame | `tool0`, z out of the flange. OPW FK lands on `tool0`; `test/kin.test.ts` checks it against the URDF chain on 2,000 random q. With rpy (0, 90°, 0) the TCP z-axis is the approach direction, as you assumed. |
| 2 | File locations, model_id | Inputs: `fixtures/reference_station/{body,cell}.json`, `robots/fanuc_r2000ic_210f.json`. **model_id is `fanuc_r2000ic_210f`** (with the underscore), not `fanuc_r2000ic210f`. `out/<station>/` holds the whole bundle. |
| 3 | `segments` field | Yes. Every `RobotResult` now carries `segments` in your proposed shape (`op` travel / weld / wait / home, `t_start_s`, `t_end_s`, `spot`, `zone`). Use it rather than deriving. `timeline` (move / weld / wait + `at`) is also there. |
| 4 | Weld hold and waits in waypoints | The weld pose is held for the weld segment: settle (0.295 s) + any gun close not hidden by the approach + `dwell_s`, so slightly longer than `dwell_s`. A wait is a stationary interval inserted before the move it delays, at that move's start pose. That is usually the retract pose after the previous spot, not the spot pose itself. `segments` marks both exactly. |
| 5 | Shared t = 0, transfer | Yes, all robots share t = 0. `cycle_s` excludes `transfer_s`; `results.available_s = takt_s - transfer_s` is the limit each cycle is checked against. |
| 6 | Waypoints always present | Yes, from `cellplan run`. Steps are ≤ 1° per joint, and each step's time comes from the actual trapezoid profile. |
| 7 | checks.json shape | A bare `CheckRecord[]` array. |
| 8 | Original (fixed-assignment) plan | `cellplan run --assignment FILE` pins spot → robot pairs (a `cellplan.reassignment.v1` proposal, `{"assignments":[{spot,robot}]}`, or a `{"SPOT":"ROBOT"}` map); unpinned spots are still allocated by the MILP. Unreachable pins are reported in `results.assignment_override` and fail a check. Writing a full `original/` plan from an old results.json is not done yet. |
| 9 | Dwell | Your reading is right: (squeeze + weld + hold cycles) / `mains_hz` + `open_s`, with close overlapping approach + settle and only the excess added. With no schedule the rule of thumb is squeeze 4 + weld 10 per mm of the thinnest sheet + hold 4 cycles (ASSUMPTION). Our 22MnB5 stacks carry {squeeze 6, weld 18, hold 8, 7.5 kA, 4.5 kN}: labelled assumptions, not plant data. |
| 10 | min_clearance_m | Filled in for every assigned spot; null only for unassigned spots. |
| 11 | infeasible for an original plan | Proposal: yes. `infeasible = makespan_s > available_s` for any evaluated plan, searched or not. |

## Additive fields since v1 (all optional; nothing renamed or removed)

- **Results:**
  - `available_s`, `transfer_s`;
  - `alloc {status, milp_estimate_s, ...}`;
  - `zone_priority`;
  - `zones_used [{id, min_m, max_m}]`: the zones actually scheduled. When `cell.zones` is absent, these are 0.5 m grid cells reachable by two or more robots. Your validator now accepts interlock zones from this list.
  - `occupancy`, `inputs {body_sha256, cell_sha256, ...}`.
- **RobotResult:** `timeline`, `segments`.
- **Interlock:** `wait_s`, `t_request_s`, `cells`, `waits_for`. The interlock is a wait that keeps two robots at least 50 mm apart (capsule to capsule); `zone` is the grid cell where they meet.
- **Move:** `kind` is `"move_spot"` or `"reverse_sequence"`. A reversal means robot `from` (= `to`) now visits its spots in reverse order, and `spot` is the new first spot.
- **Cell:** `sectors` (robot → box work quadrant), `zone_grid_m`, `approach_tolerance_deg`.
- **Tool:** `jaw {radius_m, length_m, offset_m}`, an optional slim side-mounted jaw used by the fix proposals.

## Differences from the mock station

The mock transcribes the earlier contract text. The real fixture has since changed:
- home pose is (0, −10°, 0, 0, −90°, 0), clear of every shared zone;
- no hand-drawn zones (grid instead), and quadrant `sectors`;
- `link_radii_m` is 0.45 / 0.22 / 0.18 / 0.15;
- `throat_m` is 0.15;
- timing is t_acc 0.3 s plus settle 0.2953 s, calibrated to FANUC's 0.412 s for a 50 mm move.

The real result: makespan 36.57 s against 42 s available (meets takt), 30 of 33 checks pass. The 3 failures:
- 10 tunnel spots unreachable (gun versus tunnel wall);
- R2 and R4 each have 2 transfer moves under the rocker that the via planner cannot clear.

## Merge notes

Your repo is merged into ours on branch `integrate/person-b` (unrelated histories, so no files were overwritten):
- Root `package.json` keeps your scripts (`fixtures:generate`, `validate:fixtures`) and adds `validate:out`.
- `viewer/` is yours (Next.js).
- Our static three.js viewer moved to `quickview/`.
- The only edit to your files is the `zones_used` acceptance in `contract/validate.mjs`, marked as additive.
