"use client";

// Per-robot Gantt built from segments, with a vertical takt marker, a moving
// playhead (imperative), hover details, and click-to-seek on operations.
import { useMemo, useRef, useState } from "react";
import type { SimRobot, SimSegment, SimulationModel } from "@/data/adapt";
import { useClock } from "@/sim/clock";
import { useClockFrame } from "./useClockFrame";
import { GANTT_LABEL_W } from "./ganttLayout";
import { FILL, HMI, robotTone } from "./theme";

const OP_STYLE: Record<SimSegment["op"], { bg: string; label: string }> = {
  weld: { bg: "", label: "weld" }, // filled with the robot colour
  travel: { bg: HMI.travel, label: "travel" },
  wait: { bg: HMI.amber, label: "wait" },
  home: { bg: HMI.home, label: "home move" },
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
  const available = (model.results as { available_s?: number }).available_s;
  const availFrac = available !== undefined && duration > 0 ? available / duration : null;
  const derived = model.robots.some((r) => r.segments.some((s) => s.derived));

  const rows = useMemo(() => model.robots, [model]);

  return (
    <div className="relative min-w-[520px] select-none">
      <div className="relative">
        {/* takt marker + playhead overlays span all rows */}
        <div className="pointer-events-none absolute inset-y-0 z-10" style={{ left: GANTT_LABEL_W, right: 0 }}>
          <div className="absolute inset-y-0 border-l border-dashed border-ink-3" style={{ left: `${taktFrac * 100}%` }}>
            <span className={`num absolute -top-0.5 whitespace-nowrap bg-panel px-0.5 text-[9px] text-ink-3 ${taktFrac > 0.9 ? "right-1" : "left-1"}`}>
              takt {model.takt_s.toFixed(0)} s
            </span>
          </div>
          {availFrac !== null && (
            <div className="absolute inset-y-0 border-l border-amber" style={{ left: `${availFrac * 100}%` }}>
              <span className={`num absolute -top-0.5 whitespace-nowrap bg-panel px-0.5 text-[9px] text-amber ${availFrac > 0.9 ? "right-1" : "left-1"}`}>
                avail {available!.toFixed(0)} s
              </span>
            </div>
          )}
          <div ref={playheadRef} className="absolute inset-y-0 w-px -translate-x-1/2 bg-ink" style={{ left: "0%" }} />
        </div>
        {rows.map((r) => (
          <div key={r.id} className="flex h-8 items-stretch border-b border-rule-2">
            <div
              className="flex shrink-0 items-center gap-1.5 pr-2 font-mono text-[11px] text-ink-2"
              style={{ width: GANTT_LABEL_W }}
            >
              <span className="inline-block h-3 w-[3px]" style={{ background: robotTone(r.color) }} />
              <span>{r.id}</span>
              {r.result && <span className="num ml-auto text-[9.5px] text-ink-3">{r.result.cycle_s.toFixed(1)}</span>}
            </div>
            <div className="relative flex-1 bg-well">
              {r.segments.map((s, i) => {
                const left = (s.t_start_s / duration) * 100;
                const width = Math.max(((s.t_end_s - s.t_start_s) / duration) * 100, 0.15);
                const fill = s.op === "travel" ? FILL.travel : s.op === "home" ? FILL.home : { background: s.op === "weld" ? robotTone(r.color) : OP_STYLE[s.op].bg };
                return (
                  <button
                    key={i}
                    className="absolute top-1.5 h-5 cursor-pointer hover:outline hover:outline-1 hover:outline-ink"
                    style={{ left: `${left}%`, width: `${width}%`, ...fill }}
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
          className="num pointer-events-none absolute z-20 whitespace-nowrap border border-rule bg-panel-2 px-2 py-1 text-[10px] text-ink"
          style={{ left: Math.min(hover.x + 8, 600), top: hover.y - 34 }}
        >
          <span className="font-semibold" style={{ color: robotTone(hover.robot.color) }}>{hover.robot.id}</span>{" "}
          {OP_STYLE[hover.seg.op].label}
          {hover.seg.spot ? ` · ${hover.seg.spot}` : ""}
          {hover.seg.zone ? ` · ${hover.seg.zone}` : ""} · {hover.seg.t_start_s.toFixed(1)}–
          {hover.seg.t_end_s.toFixed(1)} s ({(hover.seg.t_end_s - hover.seg.t_start_s).toFixed(1)} s)
          {hover.seg.derived ? " · derived" : ""}
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[9.5px] text-ink-3" style={{ paddingLeft: GANTT_LABEL_W }}>
        <span><span className="mr-1 inline-block h-2 w-2 align-[-1px]" style={{ background: HMI.steel }} />weld (robot tone)</span>
        <span><span className="mr-1 inline-block h-2 w-3 align-[-1px]" style={FILL.travel} />travel</span>
        <span><span className="mr-1 inline-block h-2 w-2 align-[-1px]" style={{ background: HMI.amber }} />wait</span>
        <span><span className="mr-1 inline-block h-2 w-3 align-[-1px]" style={FILL.home} />home move</span>
        {derived && <span className="italic">segments derived from waypoints by the viewer</span>}
      </div>
    </div>
  );
}
