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

  const planList = useMemo(() => manifest?.plans.filter((p) => p.id === manifest.default_plan).map((p) => ({ id: p.id, label: p.label })) ?? [], [manifest]);

  if (error) {
    return (
      <main className="flex h-screen items-center justify-center bg-bg p-8">
        <div className="max-w-lg border border-fail bg-panel p-6">
          <p className="label mb-2 !text-fail">Fault · data</p>
          <h1 className="mb-2 text-lg font-semibold text-ink">Could not load cell data</h1>
          <p className="font-mono text-sm text-fail">{error}</p>
          <p className="mt-3 text-xs text-ink-2">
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
      <main className="flex h-screen items-center justify-center bg-bg">
        <p className="label">Loading cell data…</p>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col bg-bg text-ink lg:h-screen lg:overflow-hidden">
      <TopBar model={model} plans={planList} onSwitchPlan={(id) => manifest && loadPlan(manifest, id)} />
      {model.noWaypoints && (
        <div className="border-b border-amber-dim bg-amber-dim/30 px-4 py-1.5 font-mono text-[11px] text-amber">
          This plan carries no waypoints: robots are shown at their home pose and there is no motion to play.
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative h-[58svh] min-h-[320px] min-w-0 flex-none lg:h-auto lg:flex-1">
          <CellScene model={model} toggles={toggles} onSelectSpot={handleSelectSpot} />
          <div className="absolute left-3 top-3 z-10 flex flex-wrap gap-x-3 gap-y-1 border border-rule bg-panel/90 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-2">
            {(
              [
                ["trajectories", "Trajectories"],
                ["zones", "Zones"],
                ["sleighTrim", "Trim (cosmetic)"],
              ] as [keyof SceneToggles, string][]
            ).map(([key, label]) => (
              <label key={key} className="flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={toggles[key]}
                  onChange={(e) => setToggles((t) => ({ ...t, [key]: e.target.checked }))}
                  className="accent-amber"
                />
                {label}
              </label>
            ))}
          </div>
          <div className="pointer-events-none absolute bottom-3 right-3 z-10 hidden font-mono text-[10px] text-ink-3 sm:block">
            drag orbit · scroll zoom · right-drag pan
          </div>
          <div className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-[60%] font-mono text-[10px] leading-snug text-ink-3">
            Box geometry · assumed gun · cycle times are estimates
          </div>
          {selected && <SpotDetail spot={selected} onClose={() => setSelected(null)} />}
        </div>
        <ChecksRail model={model} />
      </div>
      <div className="flex shrink-0 flex-col border-t border-rule bg-panel lg:h-[276px]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule-2 px-3 py-2">
          <Transport />
          <div className="min-w-[200px] flex-1">
            <Scrubber />
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <div className="shrink-0 overflow-hidden border-rule lg:w-[400px] lg:border-r">
            <CycleChart model={model} />
          </div>
          <div className="min-w-0 flex-1 overflow-x-auto overflow-y-auto border-t border-rule px-3 py-2 lg:border-t-0">
            <Gantt model={model} onSelectSpot={handleSelectSpotById} />
          </div>
        </div>
      </div>
    </main>
  );
}
