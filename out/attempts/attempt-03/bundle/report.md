# Cell plan: ref_underbody_respot_4r / ref_sedan_underbody_v1

**Verdict:** does NOT meet takt. Makespan 47.2464 s vs 42 s available (takt 52 s - transfer 10 s). Lower bound 31.6076 s.

**Checks:** 29/34 pass.

> Estimates within the model: body and fixtures as boxes; generic servo C-gun (assumption) with throat not collision-checked; synchronized trapezoidal joint profiles standing in for TOPP-RA, settle calibrated to FANUC's 0.412 s / 50 mm figure; robots kept 50 mm apart on capsule models by prioritized waits; transfers routed through a fixed family of joint vias, not a general motion planner (moves it cannot clear are flagged by the path-clearance check). Confirm in the plant's simulation tool before use on the floor.

## Robots

| robot | spots | cycle s | travel s | weld s | wait s |
|---|---:|---:|---:|---:|---:|
| R1 | 31 | 35.8464 | 11.1254 | 24.721 | 0 |
| R2 | 32 | 41.8391 | 12.4729 | 24.1663 | 5.2 |
| R3 | 31 | 47.2464 | 11.1254 | 24.721 | 11.4 |
| R4 | 32 | 36.6391 | 12.4729 | 24.1663 | 0 |

## Assignment override (2 pins, 2 applied)

| spot | robot | applied | note |
|---|---|---|---|
| RKL08 | R1 | yes | Continues R1's adjacent rocker run (RKL09-RKL13) and may remove R2's move from the rocker to RLU04, which is the suspected source of the gun-vs-rocker_L section in 'R2 path clearance'. |
| RKR08 | R3 | yes | Continues R3's adjacent rocker run (RKR09-RKR13) and may remove R4's move from RRU04 to the rocker, which is the suspected source of the gun-vs-rocker_R section in 'R4 path clearance'; R3 has the lowest cycle_s. |

## Unreachable spots (10)

| spot | reason | closest miss mm | detail |
|---|---|---:|---|
| TNL01 | collision | 66.0577 | R4: gun vs tunnel: 66 mm short of the 20 mm clearance margin |
| TNL02 | collision | 66.0577 | R1: gun vs tunnel: 66 mm short of the 20 mm clearance margin |
| TNL03 | collision | 66.0577 | R1: gun vs tunnel: 66 mm short of the 20 mm clearance margin |
| TNL04 | collision | 66.0577 | R1: gun vs tunnel: 66 mm short of the 20 mm clearance margin |
| TNL05 | collision | 66.0577 | R2: gun vs tunnel: 66 mm short of the 20 mm clearance margin |
| TNR01 | collision | 66.0577 | R3: gun vs tunnel: 66 mm short of the 20 mm clearance margin |
| TNR02 | collision | 66.0577 | R4: gun vs tunnel: 66 mm short of the 20 mm clearance margin |
| TNR03 | collision | 66.0577 | R3: gun vs tunnel: 66 mm short of the 20 mm clearance margin |
| TNR04 | collision | 66.0577 | R4: gun vs tunnel: 66 mm short of the 20 mm clearance margin |
| TNR05 | collision | 66.0577 | R4: gun vs tunnel: 66 mm short of the 20 mm clearance margin |

## Interlocks (2)

| robot | waits after | for | wait s |
|---|---|---|---:|
| R2 | RRL04 | R4 beyond 50 mm | 5.2 |
| R3 | XFR02 | R4 beyond 50 mm | 11.4 |

## Rebalancing

24 moves tried, 2 kept.

- RKL13: R1 -> R1, makespan 53.8464 -> 48.6464 s
- RKR13: R3 -> R3, makespan 48.6464 -> 47.2464 s

## Failing checks (5)

- **clearance** R2 path clearance (conservative advancement, min step 0.1 deg): 2 (limit 0)
- **clearance** R4 path clearance (conservative advancement, min step 0.1 deg): 2 (limit 0)
- **allocation** all spots reachable: 10 (limit 0)
- **takt** R3 cycle time vs takt - transfer: 47.2464 (limit 42)
- **takt** station verdict: 47.2464 (limit 42)

## Warnings

- R2: 2 transfer leg(s) with no clear via (into RLU01, RKL09); kept direct, path-clearance check will fail
- R4: 2 transfer leg(s) with no clear via (into RRU01, RKR09); kept direct, path-clearance check will fail

Inputs: body sha256 `c2199ba77cf0a25bdd79d3691691dba07b052cd6ea644056871653970889b66a`, cell sha256 `869fcf4345b8dd27164dad6163c2e10fcff6d95cd92baf672f092644d47904be`.
