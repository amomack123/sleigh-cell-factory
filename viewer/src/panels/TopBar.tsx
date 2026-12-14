"use client";

// Minimal festive header: name and plan toggle.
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
  return (
    <header className="flex items-center justify-between border-b border-rule bg-panel/80 px-5 py-3 backdrop-blur">
      <div className="flex items-center gap-3">
        <span className="text-xl" aria-hidden>🎄</span>
        <span className="text-[17px] font-semibold tracking-wide text-ink">
          Santa&apos;s <span className="text-berry">Factory</span>
        </span>
        <span className="hidden text-xs text-ink-3 sm:inline">sleigh welding line</span>
      </div>
      {plans.length > 1 && (
        <div className="flex gap-1 rounded-full border border-rule p-1">
          {plans.map((p) => (
            <button
              key={p.id}
              onClick={() => onSwitchPlan(p.id)}
              className={`rounded-full px-3 py-1 text-[12px] ${
                p.id === model.planId ? "bg-berry text-white" : "text-ink-3 hover:text-ink"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
    </header>
  );
}
