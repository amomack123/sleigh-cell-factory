"use client";

// Per-robot Gantt built from segments, with a vertical takt marker, a moving
// playhead (imperative), hover details, and click-to-seek on operations.
import { useMemo, useRef, useState } from "react";
import type { SimRobot, SimSegment, SimulationModel } from "@/data/adapt";
import { useClock } from "@/sim/clock";
import { useClockFrame } from "./useClockFrame";
import { GANTT_LABEL_W } from "./ganttLayout";

const OP_STYLE: Record<SimSegment["op"], { bg: string; label: string }> = {
  weld: { bg: "", label: "weld" }, // filled with the robot colour
  travel: { bg: "#475569", label: "travel" },
  wait: { bg: "#eab308", label: "wait" },
  home: { bg: "#334155", label: "home move" },
};

export function Gantt({
  model,
  onSelectSpot,
}: {
  model: SimulationModel;
  onSelectSpot: (spotId: string) => void;
}) {
  const playheadRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ seg: SimSegment; robot: SimRobot; x: number; y: number } | null>(null);
  const duration = model.duration_s;

  useClockFrame((t, d) => {
    if (playheadRef.current && d > 0) {
      playheadRef.current.style.left = `${(t / d) * 100}%`;
    }
  });

  const taktFrac = duration > 0 ? model.takt_s / duration : 0;
  const derived = model.robots.some((r) => r.segments.some((s) => s.derived));

  const rows = useMemo(() => model.robots, [model]);

  return (
    <div className="relative select-none">
      <div className="relative">
        {/* takt marker + playhead overlays span all rows */}
        <div className="pointer-events-none absolute inset-y-0 z-10" style={{ left: GANTT_LABEL_W, right: 0 }}>
          <div className="absolute inset-y-0 border-l-2 border-dashed border-amber-400/80" style={{ left: `${taktFrac * 100}%` }}>
            <span className="absolute -top-0.5 left-1 text-[9px] font-semibold text-amber-300">
              takt {model.takt_s.toFixed(0)} s
            </span>
          </div>
          <div ref={playheadRef} className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-sky-400" style={{ left: "0%" }} />
        </div>
        {rows.map((r) => (
          <div key={r.id} className="flex h-8 items-stretch border-b border-slate-800/50">
            <div
              className="flex shrink-0 items-center gap-1.5 pr-2 text-[11px] font-semibold"
              style={{ width: GANTT_LABEL_W }}
            >
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: r.color }} />
              <span style={{ color: r.color }}>{r.id}</span>
            </div>
            <div className="relative flex-1">
              {r.segments.map((s, i) => {
                const left = (s.t_start_s / duration) * 100;
                const width = Math.max(((s.t_end_s - s.t_start_s) / duration) * 100, 0.15);
                const bg = s.op === "weld" ? r.color : OP_STYLE[s.op].bg;
                return (
                  <button
                    key={i}
                    className="absolute top-1 h-6 cursor-pointer rounded-sm opacity-90 hover:opacity-100 hover:ring-1 hover:ring-white/60"
                    style={{ left: `${left}%`, width: `${width}%`, background: bg }}
                    onClick={() => {
                      useClock.getState().seek(s.t_start_s);
                      if (s.spot) onSelectSpot(s.spot);
                    }}
                    onMouseEnter={(e) => {
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      const parent = (e.currentTarget as HTMLElement).closest(".relative.select-none")!.getBoundingClientRect();
                      setHover({ seg: s, robot: r, x: rect.left - parent.left, y: rect.top - parent.top });
                    }}
                    onMouseLeave={() => setHover(null)}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {hover && (
        <div
          className="pointer-events-none absolute z-20 rounded border border-slate-700 bg-black/90 px-2 py-1 text-[10px] text-slate-200 shadow-lg"
          style={{ left: Math.min(hover.x + 8, 600), top: hover.y - 34 }}
        >
          <span className="font-semibold" style={{ color: hover.robot.color }}>{hover.robot.id}</span>{" "}
          {OP_STYLE[hover.seg.op].label}
          {hover.seg.spot ? ` · ${hover.seg.spot}` : ""}
          {hover.seg.zone ? ` · ${hover.seg.zone}` : ""} · {hover.seg.t_start_s.toFixed(1)}–
          {hover.seg.t_end_s.toFixed(1)} s ({(hover.seg.t_end_s - hover.seg.t_start_s).toFixed(1)} s)
          {hover.seg.derived ? " · derived" : ""}
        </div>
      )}
      <div className="mt-1 flex gap-3 pl-2 text-[9px] text-slate-500">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: "#94a3b8" }} />weld = robot colour</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: "#475569" }} />travel</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: "#eab308" }} />wait</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: "#334155" }} />home move</span>
        {derived && <span className="italic">segments derived from waypoints by the viewer</span>}
      </div>
    </div>
  );
}
