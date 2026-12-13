// The manifest is the viewer's own file (not part of Person A's contract).
// It is written by scripts/sync-data.mjs into public/data/.
export interface PlanRef {
  id: string;
  label: string;
  body: string;
  cell: string;
  results: string;
  checks: string;
}

export interface Manifest {
  manifest_version: number;
  source: string;
  mock: boolean;
  default_plan: string;
  robot_models: string[];
  plans: PlanRef[];
}
