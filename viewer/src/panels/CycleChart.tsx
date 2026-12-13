"use client";

// Per-robot stacked cycle-time bars (travel, weld, wait) against the takt
// line, with the contract section 6 labels plus model_note and
// timing_calibration printed underneath.
import type { SimulationModel } from "@/data/adapt";

const LABELS = [
  "The body and fixtures are boxes, not the real mesh.",
  "The gun's throat is not collision-checked, and the gun model is an assumption.",
  "Motion profiles are trapezoids standing in for TOPP-RA, calibrated to FANUC's published 0.412 s for a 50 mm spot-to-spot move.",
  "Cycle times are estimates, not controller-accurate.",
];

export function CycleChart({ model }: { model: SimulationModel }) {
  const max = Math.max(model.takt_s, ...model.robots.map((r) => r.result?.cycle_s ?? 0)) * 1.05;
  return (
    <div className="flex h-full flex-col overflow-y-auto px-3 py-2">
      <h3 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
        Cycle time vs takt
      </h3>
      <div className="space-y-1.5">
        {model.robots.map((r) => {
          const res = r.result;
          if (!res) return null;
          const w = (v: number) => `${(v / max) * 100}%`;
          return (
            <div key={r.id} className="flex items-center gap-2">
              <span className="w-6 text-[10px] font-semibold" style={{ color: r.color }}>
                {r.id}
              </span>
              <div className={`relative h-4 flex-1 overflow-hidden rounded-sm bg-slate-800/60 ${r.overTakt ? "ring-1 ring-red-500" : ""}`}>
                <div className="absolute inset-y-0 left-0 flex" style={{ width: w(res.cycle_s) }}>
                  <div style={{ width: `${(res.travel_s / res.cycle_s) * 100}%`, background: "#475569" }} />
                  <div style={{ width: `${(res.weld_s / res.cycle_s) * 100}%`, background: r.color }} />
                  <div style={{ width: `${(res.wait_s / res.cycle_s) * 100}%`, background: "#eab308" }} />
                </div>
                <div
                  className="absolute inset-y-0 border-l border-amber-400"
                  style={{ left: `${(model.takt_s / max) * 100}%` }}
                />
              </div>
              <span className={`w-14 text-right font-mono text-[10px] ${r.overTakt ? "font-bold text-red-400" : "text-slate-400"}`}>
                {res.cycle_s.toFixed(2)} s
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex gap-3 text-[9px] text-slate-500">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: "#475569" }} />travel</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: "#94a3b8" }} />weld (robot colour)</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: "#eab308" }} />wait</span>
        <span><span className="mr-1 inline-block h-2 w-3 border-l border-amber-400" />takt {model.takt_s.toFixed(0)} s</span>
      </div>
      <div className="mt-2 border-t border-slate-800 pt-1.5 text-[9px] leading-snug text-slate-500">
        <p className="font-semibold text-slate-400">model_note: {model.model_note}</p>
        <p>timing_calibration: {model.timing_calibration}</p>
        <ul className="mt-1 list-inside list-disc">
          {LABELS.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
