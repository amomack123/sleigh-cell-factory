"use client";

// Right rail: playback speed, checks summary, and the GitHub Actions → Droid → PR timeline.
import type { SimulationModel } from "@/data/adapt";
import { useClock } from "@/sim/clock";

const RATES = [0.5, 1, 2, 4];
const STEPS = [
  { name: "GitHub Actions", note: "body change detected", icon: "⚙️" },
  { name: "Droid", note: "re-planning the line", icon: "🤖" },
  { name: "Pull request", note: "submitted for review", icon: "🎁" },
];

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-rule bg-panel/80 p-4">{children}</div>;
}

export function SideRail({ model }: { model: SimulationModel }) {
  const playing = useClock((s) => s.playing);
  const rate = useClock((s) => s.rate);
  const play = useClock((s) => s.play);
  const pause = useClock((s) => s.pause);
  const setRate = useClock((s) => s.setRate);
  const passed = model.checks.filter((c) => c.pass).length;
  const total = model.checks.length;
  const allPass = passed === total;

  return (
    <aside className="flex shrink-0 flex-col gap-3 p-3 lg:w-[300px]">
      <Card>
        <div className="flex items-center gap-2">
          <button
            onClick={playing ? pause : play}
            className="h-8 w-16 rounded-full bg-berry text-[12px] font-semibold text-white hover:opacity-90"
          >
            {playing ? "Pause" : "Play"}
          </button>
          <div className="flex flex-1 justify-between rounded-full border border-rule p-0.5">
            {RATES.map((r) => (
              <button
                key={r}
                onClick={() => setRate(r)}
                className={`num flex-1 rounded-full py-1 text-[11px] ${rate === r ? "bg-amber text-bg" : "text-ink-3 hover:text-ink"}`}
              >
                {r}×
              </button>
            ))}
          </div>
        </div>
      </Card>

      <Card>
        <p className="text-[11px] uppercase tracking-widest text-ink-3">Checks</p>
        <p className="num mt-1 text-3xl font-semibold">
          <span className={allPass ? "text-pine" : "text-berry"}>{passed}</span>
          <span className="text-ink-3"> / {total}</span>
        </p>
      </Card>

      <Card>
        <p className="mb-3 text-[11px] uppercase tracking-widest text-ink-3">Pipeline</p>
        <ol className="relative">
          {STEPS.map((s, i) => (
            <li key={s.name} className="relative flex gap-3 pb-4 last:pb-0">
              {i < STEPS.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-20px)] w-px bg-amber/50" />}
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-amber/60 bg-panel-2 text-[13px]">
                {s.icon}
              </span>
              <span>
                <span className="block text-[13px] font-medium text-ink">{s.name}</span>
                <span className="block text-[11px] text-ink-3">{s.note}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>
    </aside>
  );
}
