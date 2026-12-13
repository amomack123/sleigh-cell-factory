import { defineConfig } from "vitest/config";

// the pipeline tests run the full station planner (~15 s each on a laptop); viewer/ (Person B's
// Next.js app) has its own test setup and is not part of this suite
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 120_000, hookTimeout: 120_000 } });
