"use client";

// Santa's Factory digital-twin viewer. All visualizations derive from the JSON bundle
// loaded from data/; nothing on screen is hardcoded simulation output.
import { useCallback, useEffect, useMemo, useState } from "react";
import { adapt, type SimSpot, type SimulationModel } from "@/data/adapt";
import { loadBundle, loadManifest } from "@/data/load";
import type { Manifest } from "@/data/manifest";
import { CellScene, type SceneToggles } from "@/scene/CellScene";
import { useClock } from "@/sim/clock";
import { SideRail } from "@/panels/SideRail";
import { SpotDetail } from "@/panels/SpotDetail";
import { TopBar } from "@/panels/TopBar";

export default function Page() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [model, setModel] = useState<SimulationModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<SimSpot | null>(null);
  const [toggles] = useState<SceneToggles>({ trajectories: true, zones: false, sleighTrim: true });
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

  const planList = useMemo(() => manifest?.plans.map((p) => ({ id: p.id, label: p.label })) ?? [], [manifest]);

  if (error) {
    return (
      <main className="flex h-screen items-center justify-center bg-bg p-8">
        <div className="max-w-lg border border-fail bg-panel p-6">
          <p className="label mb-2 !text-fail">Fault · data</p>
          <h1 className="mb-2 text-lg font-semibold text-ink">Could not load factory data</h1>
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
        <p className="label">Warming up the workshop…</p>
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
        <div className="relative m-3 h-[58svh] min-h-[320px] min-w-0 flex-none overflow-hidden rounded-2xl border border-rule lg:mr-0 lg:h-auto lg:flex-1">
          <CellScene model={model} toggles={toggles} onSelectSpot={handleSelectSpot} />
          {selected && <SpotDetail spot={selected} onClose={() => setSelected(null)} />}
        </div>
        <SideRail model={model} />
      </div>
    </main>
  );
}
