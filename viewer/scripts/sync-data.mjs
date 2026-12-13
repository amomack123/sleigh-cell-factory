// Syncs a plan bundle into public/data and writes manifest.json.
// Source: CELLPLAN_DATA_DIR, else ../out when it holds results.json, else ../fixtures.
// The viewer fetches only from data/ at runtime; this script is the one place that reads the repo.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const viewerRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(viewerRoot, "..");

function pickSource() {
  if (process.env.CELLPLAN_DATA_DIR) return resolve(process.env.CELLPLAN_DATA_DIR);
  const out = join(repoRoot, "out");
  if (existsSync(join(out, "results.json"))) return out;
  return join(repoRoot, "fixtures");
}

const src = pickSource();
const dest = join(viewerRoot, "public", "data");
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });

const need = ["body.json", "cell.json", "results.json", "checks.json"];
for (const f of need) {
  if (!existsSync(join(src, f))) {
    console.error(`sync-data: ${f} missing in ${src}`);
    process.exit(1);
  }
  cpSync(join(src, f), join(dest, f));
}

const robotsDir = join(src, "robots");
const robotModels = existsSync(robotsDir)
  ? readdirSync(robotsDir).filter((f) => f.endsWith(".json")).map((f) => `robots/${f}`)
  : [];
if (robotModels.length === 0) {
  console.error(`sync-data: no robot models under ${robotsDir}`);
  process.exit(1);
}
for (const f of robotModels) {
  mkdirSync(join(dest, "robots"), { recursive: true });
  cpSync(join(src, f), join(dest, f));
}

const plans = [];
const hasOriginal = existsSync(join(src, "original", "results.json")) && existsSync(join(src, "original", "checks.json"));
if (hasOriginal) {
  cpSync(join(src, "original"), join(dest, "original"), { recursive: true });
  plans.push({ id: "original", label: "Original", body: "body.json", cell: "cell.json", results: "original/results.json", checks: "original/checks.json" });
}
plans.push({ id: "optimized", label: "Optimized", body: "body.json", cell: "cell.json", results: "results.json", checks: "checks.json" });

const results = JSON.parse(readFileSync(join(src, "results.json"), "utf8"));
const mock = typeof results.model_note === "string" && results.model_note.startsWith("MOCK");

const manifest = {
  manifest_version: 1,
  source: src.endsWith("fixtures") ? "fixtures" : src.endsWith("out") ? "out" : src,
  mock,
  default_plan: "optimized",
  robot_models: robotModels,
  plans,
};
writeFileSync(join(dest, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`sync-data: copied ${src} -> public/data (mock=${mock}, plans=${plans.map((p) => p.id).join(",")})`);
