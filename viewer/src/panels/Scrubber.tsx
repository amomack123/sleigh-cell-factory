"use client";

// Timeline scrubber. Shares the Gantt's time scale: the label column has the
// same fixed width and the track maps [0, duration] linearly, so the playhead
// lines up with the Gantt playhead.
import { useCallback, useRef } from "react";
import { useClock } from "@/sim/clock";
import { useClockFrame } from "./useClockFrame";
import { GANTT_LABEL_W } from "./ganttLayout";

export function Scrubber() {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  useClockFrame((t, d) => {
    if (thumbRef.current && d > 0) {
      thumbRef.current.style.left = `${(t / d) * 100}%`;
    }
  });

  const seekFromEvent = useCallback((clientX: number) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const frac = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    useClock.getState().seek(frac * useClock.getState().duration_s);
  }, []);

  return (
    <div className="flex items-center" style={{ paddingLeft: GANTT_LABEL_W }}>
      <div
        ref={trackRef}
        className="relative h-3 flex-1 cursor-pointer border border-rule bg-well"
        onPointerDown={(e) => {
          dragging.current = true;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          seekFromEvent(e.clientX);
        }}
        onPointerMove={(e) => dragging.current && seekFromEvent(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
      >
        <div
          ref={thumbRef}
          className="absolute -top-1 h-[calc(100%+8px)] w-[3px] -translate-x-1/2 bg-ink"
          style={{ left: "0%" }}
        />
      </div>
    </div>
  );
}
