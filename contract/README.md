# contract/

- `types.ts`: Appendix A of Person A's "Solver contract v1" (the solver's `solver/types.ts`), copied verbatim. Do not edit it here; Person A owns the source and only adds fields. Transcribed from the shared reference `reference/solver-contract-v1.md` on 13 December 2026.
- `schemas/*.schema.json`: JSON Schemas derived from `types.ts`. Strict on v1 required fields and types, open to additional properties (the contract is additive-only).
- `validate.mjs`: `node contract/validate.mjs <dir>` validates a plan bundle directory (`fixtures/` or `out/`) against the schemas plus structural cross-file checks.

See `../CONTRACT.md` for frames, units, the file layout and open questions.
