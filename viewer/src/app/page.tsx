"use client";

// CellPlan digital-twin viewer. All visualizations derive from the JSON bundle
// loaded from data/; nothing on screen is hardcoded simulation output.
import { useCallback, useEffect, useMemo, useState } from "react";
import { adapt, type SimSpot, type SimulationModel } from "@/data/adapt";
import { loadBundle, loadManifest } from "@/data/load";
import type { Manifest } from "@/data/manifest";
import { CellScene, type SceneToggles } from "@/scene/CellScene";
import { useClock } from "@/sim/clock";
import { ChecksRail } from "@/panels/ChecksRail";
import { CycleChart } from "@/panels/CycleChart";
import { Gantt } from "@/panels/Gantt";
import { Scrubber } from "@/panels/Scrubber";
import { SpotDetail } from "@/panels/SpotDetail";
import { TopBar } from "@/panels/TopBar";
import { Transport } from "@/panels/Transport";

export default function Page() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [model, setModel] = useState<SimulationModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<SimSpot | null>(null);
  const [toggles, setToggles] = useState<SceneToggles>({ trajectories: true, zones: false, sleighTrim: true });
  const setDuration = useClock((s) => s.setDuration);
  const restart = useClock((s) => s.restart);

  const loadPlan = useCallback(
    async (m: Manifest, planId: string) => {
      const plan = m.plans.find((p) => p.id === planId) ?? m.plans[0];
      try {
        const bundle = await loadBundle(m, plan);
        const sim = adapt(bundle, plan.id, plan.label, m.mock);
        setModel(sim);
        setSelected(null);
        setDuration(sim.duration_s);
        restart();
        setError(null);
      } catch (e) {
        setModel(null);
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [setDuration, restart]
  );

  useEffect(() => {
    (async () => {
      try {
        const m = await loadManifest();
        setManifest(m);
        await loadPlan(m, m.default_plan);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [loadPlan]);

  // Clicking a spot shows its data and poses the assigned arm at the spot's
  // q_rad by seeking to the weld segment that holds that pose, then pausing.
  const handleSelectSpot = useCallback(
    (spot: SimSpot) => {
      setSelected(spot);
      if (!model || !spot.robot) return;
      const robot = model.robots.find((r) => r.id === spot.robot);
      const weld = robot?.segments.find((s) => s.op === "weld" && s.spot === spot.id);
      if (weld) {
        const clock = useClock.getState();
        clock.seek(weld.t_start_s + Math.min(0.2, (weld.t_end_s - weld.t_start_s) / 2));
        clock.pause();
      }
    },
    [model]
  );

  const handleSelectSpotById = useCallback(
    (spotId: string) => {
      const spot = model?.spots.find((s) => s.id === spotId);
      if (spot) handleSelectSpot(spot);
    },
    [model, handleSelectSpot]
  );

  const planList = useMemo(() => manifest?.plans.map((p) => ({ id: p.id, label: p.label })) ?? [], [manifest]);

  if (error) {
    return (
      <main className="flex h-screen items-center justify-center bg-[#0b0d11] p-8">
        <div className="max-w-lg rounded-lg border border-red-800 bg-red-950/40 p-6">
          <h1 className="mb-2 text-lg font-bold text-red-300">Could not load cell data</h1>
          <p className="font-mono text-sm text-red-200">{error}</p>
          <p className="mt-3 text-xs text-slate-400">
            The viewer reads <span className="font-mono">data/manifest.json</span> and the plan bundle it
            references. Run <span className="font-mono">npm run dev</span> or{" "}
            <span className="font-mono">npm run build</span> to sync data, or set{" "}
            <span className="font-mono">CELLPLAN_DATA_DIR</span> to a plan bundle directory.
          </p>
        </div>
      </main>
    );
  }

  if (!model || !manifest) {
    return (
      <main className="flex h-screen items-center justify-center bg-[#0b0d11]">
        <p className="text-sm text-slate-400">Loading cell data…</p>
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-[#0b0d11] text-slate-200">
      <TopBar model={model} plans={planList} onSwitchPlan={(id) => manifest && loadPlan(manifest, id)} />
      {model.noWaypoints && (
        <div className="border-b border-amber-800 bg-amber-950/50 px-4 py-1.5 text-[11px] text-amber-200">
          This plan carries no waypoints: robots are shown at their home pose and there is no motion to play.
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <CellScene model={model} toggles={toggles} onSelectSpot={handleSelectSpot} />
          <div className="absolute left-3 top-3 z-10 flex gap-2 rounded bg-black/60 px-2 py-1 text-[10px] text-slate-300 backdrop-blur">
            {(
              [
                ["trajectories", "Trajectories"],
                ["zones", "Zones"],
                ["sleighTrim", "Sleigh trim (cosmetic)"],
              ] as [keyof SceneToggles, string][]
            ).map(([key, label]) => (
              <label key={key} className="flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={toggles[key]}
                  onChange={(e) => setToggles((t) => ({ ...t, [key]: e.target.checked }))}
                  className="accent-sky-500"
                />
                {label}
              </label>
            ))}
          </div>
          <div className="absolute bottom-3 right-3 z-10 rounded bg-black/60 px-2 py-1 text-[9px] text-slate-400 backdrop-blur">
            drag to orbit · scroll to zoom · right-drag to pan
          </div>
          {selected && <SpotDetail spot={selected} onClose={() => setSelected(null)} />}
        </div>
        <ChecksRail model={model} />
      </div>
      <div className="flex h-[268px] shrink-0 flex-col border-t border-slate-800 bg-[#0e1116] px-3 pb-2 pt-1.5">
        <div className="mb-1 flex items-center gap-4">
          <Transport />
          <div className="min-w-0 flex-1">
            <Scrubber />
          </div>
        </div>
        <div className="flex min-h-0 flex-1 gap-3">
          <div className="w-[380px] shrink-0 overflow-hidden rounded border border-slate-800 bg-black/20">
            <CycleChart model={model} />
          </div>
          <div className="min-w-0 flex-1 overflow-y-auto rounded border border-slate-800 bg-black/20 p-2">
            <Gantt model={model} onSelectSpot={handleSelectSpotById} />
          </div>
        </div>
      </div>
    </main>
  );
}
