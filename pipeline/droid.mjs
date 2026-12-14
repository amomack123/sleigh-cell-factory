// Thin wrapper over `droid exec` (Factory Droid Exec, headless). Verified against `droid exec --help`
// (node_modules/.bin/droid) and https://docs.factory.com/droid-exec/overview.md:
//   droid exec -f <prompt-file> -o json [-m <model>]   -> one JSON object; final text in `.result`
// No --auto flag: Droid runs read-only (the default). It analyses and writes JSON to stdout; the pipeline
// does every file write itself. Auth: FACTORY_API_KEY env var only.
import { join } from "node:path";
import { existsSync, readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { ROOT, run } from "./lib.mjs";

const LOCAL = join(ROOT, "node_modules", ".bin", "droid");

export function droidAvailable() {
  if (!process.env.FACTORY_API_KEY) return { ok: false, why: "FACTORY_API_KEY is not set" };
  return { ok: true, bin: existsSync(LOCAL) ? LOCAL : "droid" };
}

/** Runs a prompt playbook from pipeline/prompts/ with JSON inputs appended. Returns { ok, text, raw, error }. */
export function droidExec(promptName, inputs, { model = process.env.CELLPLAN_DROID_MODEL } = {}) {
  const av = droidAvailable();
  if (!av.ok) return { ok: false, error: av.why };
  const body = readFileSync(join(ROOT, "pipeline", "prompts", promptName), "utf8");
  const sections = Object.entries(inputs).map(([k, v]) => `## Input: ${k}\n\n\`\`\`${typeof v === "string" ? "" : "json"}\n${typeof v === "string" ? v : JSON.stringify(v, null, 2)}\n\`\`\``);
  const file = join(mkdtempSync(join(tmpdir(), "cellplan-droid-")), promptName);
  writeFileSync(file, `${body}\n\n${sections.join("\n\n")}\n`);
  const args = ["exec", "-f", file, "-o", "json", "--cwd", ROOT, ...(model ? ["-m", model] : [])];
  const r = run(av.bin, args, { timeout: 15 * 60 * 1000 });
  if (r.code !== 0) return { ok: false, error: `droid exec exited ${r.code}: ${r.stderr.trim().slice(-500)}` };
  try {
    const j = JSON.parse(r.stdout.trim().split("\n").filter(Boolean).pop());
    if (j.is_error) return { ok: false, error: `droid reported an error: ${String(j.result).slice(0, 500)}`, raw: j };
    return { ok: true, text: String(j.result ?? ""), raw: j };
  } catch (e) {
    return { ok: false, error: `could not parse droid JSON output: ${e.message}` };
  }
}

/** Pulls the first JSON object out of a model reply (tolerates ```json fences). */
export function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const src = fenced ? fenced[1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  return JSON.parse(src);
}

/**
 * Number guard for LLM prose: every numeric token in `text` must appear in the artefact corpus.
 * Returns the list of numbers that do not trace to a file. Used to reject fabricated figures.
 */
export function untracedNumbers(text, corpus) {
  const nums = text.replace(/attempt-\d+|R\d+|[A-Z]{2,}\d+/g, "").match(/-?\d+(?:\.\d+)?/g) ?? [];
  return [...new Set(nums)].filter((n) => !corpus.includes(n) && Number(n) > 5);
}
