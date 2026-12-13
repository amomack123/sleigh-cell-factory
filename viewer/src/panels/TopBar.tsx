"use client";

import type { SimulationModel } from "@/data/adapt";

export function TopBar({
  model,
  plans,
  onSwitchPlan,
}: {
  model: SimulationModel;
  plans: { id: string; label: string }[];
  onSwitchPlan: (id: string) => void;
}) {
  const pass = model.status === "PASS";
  return (
    <header className="flex items-center gap-4 border-b border-slate-800 bg-[#0e1116] px-4 py-2">
      <div className="flex items-baseline gap-2">
        <span className="text-sm font-bold tracking-wide text-slate-100">CELLPLAN</span>
        <span className="text-[11px] text-slate-500">digital twin viewer</span>
      </div>
      <div className="flex items-center gap-3 text-[11px] text-slate-400">
        <span>
          body <span className="font-mono text-slate-200">{model.body.body_id}</span>
        </span>
        <span>
          cell <span className="font-mono text-slate-200">{model.cell.cell_id}</span>
        </span>
      </div>
      <div className="ml-auto flex items-center gap-3">
        {plans.length > 1 ? (
          <div className="flex items-center gap-1" title="Original: the previous plan's fixed spot assignment evaluated on the new body, no rebalancing. Optimized: the solver's re-planned assignment for the same new body and cell.">
            {plans.map((p) => (
              <button
                key={p.id}
                onClick={() => onSwitchPlan(p.id)}
                className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  p.id === model.planId
                    ? "bg-sky-600 text-white"
                    : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                }`}
              >
                {p.label}
              </button>
            ))}
            <span
              className="cursor-help px-1 text-slate-500"
              title="Original: the previous plan's fixed spot assignment evaluated on the new body, no rebalancing. Optimized: the solver's re-planned assignment for the same new body and cell."
            >
              ⓘ
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-slate-500" title="This data directory holds a single plan">
            single plan
          </span>
        )}
        <span
          className={`rounded px-2.5 py-1 text-[11px] font-bold ${
            pass ? "bg-emerald-900/60 text-emerald-300" : "bg-red-900/60 text-red-300"
          }`}
          title={model.statusReasons.join("\n") || "every check passes and the plan is feasible"}
        >
          {model.status}
        </span>
        {model.mock && (
          <span className="rounded bg-amber-900/70 px-2.5 py-1 text-[11px] font-bold text-amber-300">
            MOCK DATA
          </span>
        )}
      </div>
    </header>
  );
}
