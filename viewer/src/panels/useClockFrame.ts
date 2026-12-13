"use client";

// Imperative per-frame clock readers: register a rAF callback that receives
// the current simulation time. Keeps React state out of the frame loop.
import { useEffect } from "react";
import { useClock } from "@/sim/clock";

export function useClockFrame(cb: (t_s: number, duration_s: number) => void) {
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const { t_s, duration_s } = useClock.getState();
      cb(t_s, duration_s);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cb]);
}

export const fmtT = (t: number) => `${t.toFixed(1)} s`;
