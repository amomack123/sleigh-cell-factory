"use client";

// Station header: identity, plan selector, the headline figure (makespan against the time
// available in takt), check count, and the PASS/FAIL station status lamp.
import type { SimulationModel } from "@/data/adapt";

const PLAN_HELP =
  "Original: the previous plan's fixed spot assignment evaluated on the new body, no rebalancing. Optimized: the solver's re-planned assignment for the same new body and cell.";

function Readout({ label, children, title }: { label: string; children: React.ReactNode; title?: string }) {
  return (
    <div className="flex min-w-0 flex-col justify-center border-l border-rule px-3 py-1.5" title={title}>
      <span className="label leading-none">{label}</span>
      <span className="num mt-1 whitespace-nowrap text-[13px] leading-none text-ink">{children}</span>
    </div>
  );
}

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
  const r = model.results as typeof model.results & { available_s?: number; transfer_s?: number };
  const available = r.available_s ?? model.takt_s;
  const margin = available - r.makespan_s;
  const meets = !r.infeasible && margin >= 0;
  const failed = model.checks.filter((c) => !c.pass).length;
  const total = model.checks.length;

  return (
    <header className="flex flex-wrap items-stretch border-b border-rule bg-panel">
      <div className="flex items-center gap-3 px-4 py-2">
        <span className="text-[13px] font-semibold tracking-[0.18em] text-ink">CELLPLAN</span>
        <span className="hidden h-3 w-px bg-rule sm:block" />
        <span className="label hidden sm:block">Station control</span>
      </div>

      <div className="hidden items-stretch md:flex">
        <Readout label="Body">{model.body.body_id}</Readout>
        <Readout label="Cell">{model.cell.cell_id}</Readout>
      </div>

      <div className="ml-auto flex flex-wrap items-stretch">
        {plans.length > 1 ? (
          <div className="flex items-center gap-px border-l border-rule px-3" title={PLAN_HELP}>
            {plans.map((p) => (
              <button
                key={p.id}
                onClick={() => onSwitchPlan(p.id)}
                className={`border px-2.5 py-1 font-mono text-[11px] uppercase tracking-wider ${
                  p.id === model.planId ? "border-ink-2 bg-panel-2 text-ink" : "border-rule text-ink-3 hover:text-ink-2"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="hidden items-center border-l border-rule px-3 lg:flex" title="This data directory holds a single plan">
            <span className="label">Single plan</span>
          </div>
        )}

        <div className="flex flex-col justify-center border-l border-rule px-4 py-1.5" title="Makespan: the longest robot cycle. Available: takt minus body transfer.">
          <span className="label leading-none">Makespan / available</span>
          <span className="num mt-1 whitespace-nowrap leading-none">
            <span className={`text-[20px] font-medium ${meets ? "text-ink" : "text-fail"}`}>{r.makespan_s.toFixed(2)}</span>
            <span className="text-[13px] text-ink-3"> / {available.toFixed(1)} s</span>
          </span>
        </div>
        <Readout label={meets ? "Margin" : "Over"} title={`Takt ${model.takt_s} s${r.transfer_s !== undefined ? `, transfer ${r.transfer_s} s` : ""}`}>
          <span className={meets ? "text-ink" : "text-fail"}>{meets ? "+" : ""}{margin.toFixed(2)} s</span>
        </Readout>
        <Readout label="Lower bound">{r.lower_bound_s.toFixed(2)} s</Readout>
        <Readout label="Checks">
          <span className={failed ? "text-fail" : "text-ink"}>{total - failed}</span>
          <span className="text-ink-3">/{total}</span>
        </Readout>

        <div
          className={`flex items-center gap-2.5 border-l px-4 ${pass ? "border-rule" : "border-fail bg-fail"}`}
          title={model.statusReasons.join("\n") || "every check passes and the plan is feasible"}
        >
          <span className={`h-2 w-2 ${pass ? "bg-ink" : "bg-white"}`} />
          <span className="flex flex-col">
            <span className={`font-mono text-[9px] uppercase leading-none tracking-[0.12em] ${pass ? "text-ink-3" : "text-white/75"}`}>Station</span>
            <span className={`mt-1 font-mono text-[15px] font-semibold leading-none tracking-[0.14em] ${pass ? "text-ink" : "text-white"}`}>{model.status}</span>
          </span>
        </div>
        {model.mock && (
          <div className="flex items-center border-l border-amber bg-amber px-3 font-mono text-[11px] font-semibold tracking-wider text-bg">
            MOCK DATA
          </div>
        )}
      </div>
    </header>
  );
}
