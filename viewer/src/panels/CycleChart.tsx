"use client";

// Per-robot stacked cycle-time bars (travel, weld, wait) against the time available
// (takt minus transfer) and the takt itself, with the contract section 6 labels plus
// model_note and timing_calibration printed underneath.
import type { SimulationModel } from "@/data/adapt";
import { HMI, robotTone } from "./theme";

const LABELS = [
  "The body and fixtures are boxes, not the real mesh.",
  "The gun's throat is not collision-checked, and the gun model is an assumption.",
  "Motion profiles are trapezoids standing in for TOPP-RA, calibrated to FANUC's published 0.412 s for a 50 mm spot-to-spot move.",
  "Cycle times are estimates, not controller-accurate.",
];

export function CycleChart({ model }: { model: SimulationModel }) {
  const available = (model.results as { available_s?: number }).available_s;
  const max = Math.max(model.takt_s, ...model.robots.map((r) => r.result?.cycle_s ?? 0)) * 1.04;
  const pct = (v: number) => `${(v / max) * 100}%`;
  return (
    <div className="flex h-full flex-col overflow-y-auto px-3 py-2">
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="label">Cycle time per robot</h3>
        <span className="num text-[10px] text-ink-3">s</span>
      </div>
      <div className="space-y-1.5">
        {model.robots.map((r) => {
          const res = r.result;
          if (!res) return null;
          const over = available !== undefined ? res.cycle_s > available : r.overTakt;
          return (
            <div key={r.id} className="flex items-center gap-2">
              <span className="flex w-7 items-center gap-1 font-mono text-[10.5px] text-ink-2">
                <span className="h-2 w-[3px]" style={{ background: robotTone(r.color) }} />
                {r.id}
              </span>
              <div className={`relative h-3.5 flex-1 bg-well ${over ? "outline outline-1 outline-fail" : ""}`}>
                <div className="absolute inset-y-0 left-0 flex" style={{ width: pct(res.cycle_s) }}>
                  <div style={{ width: `${(res.travel_s / res.cycle_s) * 100}%`, background: HMI.travel }} />
                  <div style={{ width: `${(res.weld_s / res.cycle_s) * 100}%`, background: robotTone(r.color) }} />
                  <div style={{ width: `${(res.wait_s / res.cycle_s) * 100}%`, background: HMI.amber }} />
                </div>
                {available !== undefined && (
                  <div className="absolute -inset-y-0.5 border-l border-amber" style={{ left: pct(available) }} />
                )}
                <div className="absolute -inset-y-0.5 border-l border-dashed border-ink-3" style={{ left: pct(model.takt_s) }} />
              </div>
              <span className={`num w-12 text-right text-[10.5px] ${over ? "font-semibold text-fail" : "text-ink"}`}>
                {res.cycle_s.toFixed(2)}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[9.5px] text-ink-3">
        <span><span className="mr-1 inline-block h-2 w-2 align-[-1px]" style={{ background: HMI.travel }} />travel</span>
        <span><span className="mr-1 inline-block h-2 w-2 align-[-1px]" style={{ background: HMI.steel }} />weld</span>
        <span><span className="mr-1 inline-block h-2 w-2 align-[-1px]" style={{ background: HMI.amber }} />wait</span>
        {available !== undefined && (
          <span><span className="mr-1 inline-block h-2.5 w-0 border-l border-amber align-[-1px]" />avail {available.toFixed(0)}</span>
        )}
        <span><span className="mr-1 inline-block h-2.5 w-0 border-l border-dashed border-ink-3 align-[-1px]" />takt {model.takt_s.toFixed(0)}</span>
      </div>
      <div className="mt-2 border-t border-rule-2 pt-1.5 text-[10px] leading-snug text-ink-3">
        <p className="text-ink-2"><span className="label mr-1">Model</span>{model.model_note}</p>
        <p className="mt-0.5"><span className="label mr-1">Timing cal.</span><span className="font-mono">{model.timing_calibration}</span></p>
        <ul className="mt-1 space-y-0.5">
          {LABELS.map((l) => (
            <li key={l} className="pl-2.5 -indent-2.5">– {l}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
