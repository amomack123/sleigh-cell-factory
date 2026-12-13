// The only code that reads raw JSON. Everything is fetched from data/ relative
// to the base path, in the browser, from the static export.
import type { Body, Cell, CheckRecord, Results, RobotModel } from "@/contract/types";
import type { Manifest, PlanRef } from "./manifest";

export class DataError extends Error {}

async function fetchJson(path: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`data/${path}`);
  } catch (e) {
    throw new DataError(`Could not fetch data/${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) throw new DataError(`Could not fetch data/${path}: HTTP ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new DataError(`data/${path} is not valid JSON`);
  }
}

export async function loadManifest(): Promise<Manifest> {
  const m = (await fetchJson("manifest.json")) as Manifest;
  if (!m || !Array.isArray(m.plans) || m.plans.length === 0) {
    throw new DataError("data/manifest.json has no plans");
  }
  return m;
}

export interface Bundle {
  body: Body;
  cell: Cell;
  results: Results;
  checks: CheckRecord[];
  models: Record<string, RobotModel>;
}

export async function loadBundle(manifest: Manifest, plan: PlanRef): Promise<Bundle> {
  const [body, cell, results, checks, ...models] = await Promise.all([
    fetchJson(plan.body),
    fetchJson(plan.cell),
    fetchJson(plan.results),
    fetchJson(plan.checks),
    ...manifest.robot_models.map((m) => fetchJson(m)),
  ]);
  const modelMap: Record<string, RobotModel> = {};
  for (const m of models) {
    const rm = m as RobotModel;
    modelMap[rm.model_id] = rm;
  }
  return {
    body: body as Body,
    cell: cell as Cell,
    results: results as Results,
    checks: checks as CheckRecord[],
    models: modelMap,
  };
}
