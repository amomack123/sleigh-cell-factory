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
        aria-label="Restart"
        className="h-7 border border-rule px-2.5 font-mono text-[11px] text-ink-2 hover:border-ink-3 hover:text-ink"
      >
        |◀
      </button>
      <button
        onClick={playing ? pause : play}
        title={playing ? "Pause" : "Play"}
        aria-label={playing ? "Pause" : "Play"}
        className="h-7 w-[72px] border border-ink-2 bg-panel-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink hover:bg-rule"
      >
        {playing ? "Pause" : "Run"}
      </button>
      <div className="flex h-7 border border-rule">
        {RATES.map((r) => (
          <button
            key={r}
            onClick={() => setRate(r)}
            className={`num px-2 text-[10.5px] ${
              rate === r ? "bg-rule text-ink" : "text-ink-3 hover:text-ink-2"
            }`}
          >
            {r}×
          </button>
        ))}
      </div>
      <span className="label ml-2">t</span>
      <span ref={readout} className="num min-w-[96px] text-[12px] text-ink" />
    </div>
  );
}
