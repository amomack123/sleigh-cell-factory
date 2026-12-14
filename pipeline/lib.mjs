// Shared helpers for the CellPlan pipeline. Plain Node ESM, no build step, no dependencies.
import { readFileSync, writeFileSync, mkdirSync, existsSync, cpSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

/** Pretty JSON with numeric arrays kept on one line (repo convention). */
export function toJson(v) {
  return JSON.stringify(v, null, 2).replace(/\[\s+(-?[\d.eE+-]+(?:,\s+-?[\d.eE+-]+)*)\s+\]/g, (_, xs) => `[${xs.split(/,\s+/).join(", ")}]`) + "\n";
}
export function writeJson(p, v) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, toJson(v));
}
export function writeText(p, s) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, s);
}
export function copyIfExists(src, dst) {
  if (!existsSync(src)) return false;
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(src, dst, { recursive: true });
  return true;
}

/** Parse `--flag value` pairs and positionals. A flag followed by another flag or nothing is boolean true. */
export function parseArgs(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) flags[a.slice(2)] = true;
      else { flags[a.slice(2)] = next; i++; }
    } else pos.push(a);
  }
  return { pos, flags };
}

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", cwd: ROOT, maxBuffer: 64 * 1024 * 1024, ...opts });
  return { code: r.status ?? (r.error ? 127 : 1), stdout: r.stdout ?? "", stderr: (r.stderr ?? "") + (r.error ? String(r.error) : "") };
}

export function gitSha() {
  const r = run("git", ["rev-parse", "HEAD"]);
  return r.code === 0 ? r.stdout.trim() : null;
}

export function die(msg, code = 1) {
  console.error(msg);
  process.exit(code);
}

/** Solver checks the replanning loop acts on. Everything else is reported but does not trigger replanning. */
export function bucketOf(check) {
  if (check.stage === "takt" || check.stage === "timing") return "takt";
  if (check.stage === "ik" || (check.stage === "allocation" && /reach/i.test(check.name))) return "reachability";
  if (check.stage === "clearance" || check.stage === "zones") return "collision";
  return "other";
}
