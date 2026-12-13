// The single simulation clock. The 3D scene, the timeline scrubber and the
// Gantt all read this store; one rAF loop advances it. Components never
// subscribe to t_s directly: per-frame readers use useClock.getState().
import { create } from "zustand";

export interface ClockState {
  t_s: number;
  playing: boolean;
  rate: number;
  duration_s: number;
  play: () => void;
  pause: () => void;
  restart: () => void;
  seek: (t: number) => void;
  setRate: (r: number) => void;
  setDuration: (d: number) => void;
  /** Advance by dt seconds of wall time (scaled by rate). Loops at duration. */
  tick: (dt: number) => void;
}

export const useClock = create<ClockState>((set, get) => ({
  t_s: 0,
  playing: true,
  rate: 1,
  duration_s: 0,
  play: () => set({ playing: true }),
  pause: () => set({ playing: false }),
  restart: () => set({ t_s: 0, playing: true }),
  seek: (t) => {
    const d = get().duration_s;
    set({ t_s: Math.min(Math.max(t, 0), d) });
  },
  setRate: (r) => set({ rate: r }),
  setDuration: (d) => set({ duration_s: d, t_s: Math.min(get().t_s, d) }),
  tick: (dt) => {
    const { playing, rate, duration_s, t_s } = get();
    if (!playing || duration_s <= 0) return;
    let t = t_s + dt * rate;
    if (t > duration_s) t = 0; // loop the cycle
    set({ t_s: t });
  },
}));
