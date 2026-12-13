import { defineConfig } from "vitest/config";

// the pipeline tests run the full station planner (~15 s each on a laptop)
export default defineConfig({ test: { testTimeout: 120_000, hookTimeout: 120_000 } });
