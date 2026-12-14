# bodies/

Drop a new or updated car-body weld-spot file here and push to `main`: `.github/workflows/plan.yml` re-plans
the cell for it and opens a draft PR on a `plan/<body_id>-<sha>-<run>` branch.

## Layout

```
bodies/<body_id>.json         required  Body (contract/types.ts `Body`, contract/schemas/body.schema.json)
bodies/<body_id>.cell.json    optional  Cell override; default fixtures/reference_station/cell.json
```

- The filename stem must equal the file's `body_id`. Branch names, the concurrency group and the Board
  thread are keyed on it.
- Same conventions as Person A's inputs (`README.md`, `CONTRACT.md`): world frame z-up, metres, spot normal
  `n` points out of the surface and the gun approaches along `-n`, units in field names.
- Robot models always come from `robots/` (the solver's library).
- Editing an existing body produces a change summary (`out/change-summary.json`) diffed against the
  previous commit's version of the same file.

## Rules

- Weld coordinates in these files are the approved design. The pipeline never modifies them; Droid may only
  propose spot -> robot reassignments, which `pipeline/validate-proposal.mjs` enforces.
- Validate locally before pushing: `node pipeline/loop.mjs --body bodies/<id>.json --cell fixtures/reference_station/cell.json --out /tmp/plan --proposer stub`.
