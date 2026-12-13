"use client";

// Transport controls: play, pause, restart, playback rate, and a time readout
// updated imperatively from the clock.
import { useRef } from "react";
import { useClock } from "@/sim/clock";
import { useClockFrame } from "./useClockFrame";

const RATES = [0.5, 1, 2, 4];

export function Transport() {
  const playing = useClock((s) => s.playing);
  const rate = useClock((s) => s.rate);
  const play = useClock((s) => s.play);
  const pause = useClock((s) => s.pause);
  const restart = useClock((s) => s.restart);
  const setRate = useClock((s) => s.setRate);
  const readout = useRef<HTMLSpanElement>(null);

  useClockFrame((t, d) => {
    if (readout.current) readout.current.textContent = `${t.toFixed(1)} / ${d.toFixed(1)} s`;
  });

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={restart}
        title="Restart from t = 0"
        className="rounded bg-slate-800 px-2.5 py-1 text-sm text-slate-200 hover:bg-slate-700"
      >
        ⏮
      </button>
      <button
        onClick={playing ? pause : play}
        title={playing ? "Pause" : "Play"}
        className="rounded bg-sky-600 px-3 py-1 text-sm font-bold text-white hover:bg-sky-500"
      >
        {playing ? "⏸" : "▶"}
      </button>
      <div className="flex overflow-hidden rounded border border-slate-700">
        {RATES.map((r) => (
          <button
            key={r}
            onClick={() => setRate(r)}
            className={`px-2 py-1 text-[10px] font-semibold ${
              rate === r ? "bg-slate-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"
            }`}
          >
            {r}×
          </button>
        ))}
      </div>
      <span ref={readout} className="ml-2 font-mono text-[11px] text-slate-300" />
    </div>
  );
}
