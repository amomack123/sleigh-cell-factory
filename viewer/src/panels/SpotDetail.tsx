"use client";

// Floating detail panel for the selected weld spot.
import type { SimSpot } from "@/data/adapt";

export function SpotDetail({ spot, onClose }: { spot: SimSpot; onClose: () => void }) {
  return (
    <div className={`absolute left-3 top-14 z-20 w-[min(300px,calc(100%-24px))] border bg-panel/95 ${spot.unreachable ? "border-fail" : "border-rule"}`}>
      <div className="flex items-center justify-between border-b border-rule px-3 py-2">
        <span className="flex items-baseline gap-2">
          <span className="label">Spot</span>
          <span className={`font-mono text-[13px] font-semibold ${spot.unreachable ? "text-fail" : "text-ink"}`}>{spot.id}</span>
        </span>
        <button onClick={onClose} aria-label="Close" className="font-mono text-[11px] text-ink-3 hover:text-ink">CLOSE</button>
      </div>
      <dl className="space-y-1 px-3 py-2 text-[11px] text-ink">
        <div className="flex justify-between gap-3"><dt className="label self-center">position</dt><dd className="num text-right">[{spot.p_m.map((v) => v.toFixed(3)).join(", ")}]</dd></div>
        <div className="flex justify-between gap-3"><dt className="label self-center">normal</dt><dd className="num text-right">[{spot.n.map((v) => v.toFixed(2)).join(", ")}]</dd></div>
        <div className="flex justify-between gap-3"><dt className="label self-center">assigned robot</dt><dd className="num text-right">{spot.robot ?? "none"}</dd></div>
        <div className="flex justify-between gap-3"><dt className="label self-center">dwell</dt><dd className="num text-right">{spot.dwell_s.toFixed(2)} s</dd></div>
        <div className="flex justify-between gap-3"><dt className="label self-center">psi</dt><dd className="num text-right">{spot.psi_rad === null ? "—" : `${spot.psi_rad.toFixed(3)} rad`}</dd></div>
        <div className="flex justify-between gap-3"><dt className="label self-center">min clearance</dt><dd className="num text-right">{spot.min_clearance_m === null ? "—" : `${(spot.min_clearance_m * 1000).toFixed(1)} mm`}</dd></div>
        <div className="flex justify-between gap-3"><dt className="label self-center">sheet stack</dt><dd className="num text-right">{spot.sheet_stack.map((l) => `${l.thickness_mm} ${l.material}`).join(" + ")}</dd></div>
      </dl>
      {spot.unreachable && (
        <div className="border-t border-fail bg-fail-dim px-3 py-2 text-[11px] text-ink">
          <p className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fail">Unreachable · {spot.unreachable.reason.replace(/_/g, " ")}</p>
          <p className="mt-1 text-ink-2">{spot.unreachable.detail}</p>
          {spot.unreachable.closest_miss_mm !== null && (
            <p className="num mt-1 text-[10.5px]">closest miss <span className="text-fail">{spot.unreachable.closest_miss_mm} mm</span></p>
          )}
        </div>
      )}
      {spot.robot && !spot.unreachable && (
        <p className="border-t border-rule-2 px-3 py-1.5 text-[10px] text-ink-3">The assigned arm is posed at this spot&rsquo;s q_rad.</p>
      )}
    </div>
  );
}
