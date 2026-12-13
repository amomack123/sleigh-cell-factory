"use client";

// Floating detail panel for the selected weld spot.
import type { SimSpot } from "@/data/adapt";

export function SpotDetail({ spot, onClose }: { spot: SimSpot; onClose: () => void }) {
  return (
    <div className="absolute left-3 top-12 z-20 w-72 rounded-lg border border-slate-700 bg-[#0e1116]/95 p-3 shadow-xl">
      <div className="mb-1.5 flex items-center justify-between">
        <span className={`font-mono text-sm font-bold ${spot.unreachable ? "text-red-400" : "text-slate-100"}`}>
          {spot.id}
        </span>
        <button onClick={onClose} className="text-slate-500 hover:text-slate-300">✕</button>
      </div>
      <dl className="space-y-0.5 text-[11px] text-slate-300">
        <div className="flex justify-between"><dt className="text-slate-500">position</dt><dd className="font-mono">[{spot.p_m.map((v) => v.toFixed(3)).join(", ")}]</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">normal</dt><dd className="font-mono">[{spot.n.map((v) => v.toFixed(2)).join(", ")}]</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">assigned robot</dt><dd className="font-mono">{spot.robot ?? "none"}</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">dwell</dt><dd className="font-mono">{spot.dwell_s.toFixed(2)} s</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">psi</dt><dd className="font-mono">{spot.psi_rad === null ? "—" : `${spot.psi_rad.toFixed(3)} rad`}</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">min clearance</dt><dd className="font-mono">{spot.min_clearance_m === null ? "—" : `${(spot.min_clearance_m * 1000).toFixed(1)} mm`}</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">sheet stack</dt><dd className="font-mono">{spot.sheet_stack.map((l) => `${l.thickness_mm} ${l.material}`).join(" + ")}</dd></div>
      </dl>
      {spot.unreachable && (
        <div className="mt-2 rounded border border-red-800 bg-red-950/60 p-2 text-[11px] text-red-200">
          <p className="font-bold">unreachable: {spot.unreachable.reason}</p>
          <p>{spot.unreachable.detail}</p>
          {spot.unreachable.closest_miss_mm !== null && (
            <p className="mt-0.5 font-mono text-[10px]">closest miss: {spot.unreachable.closest_miss_mm} mm</p>
          )}
        </div>
      )}
      {spot.robot && !spot.unreachable && (
        <p className="mt-2 text-[10px] text-slate-500">The assigned arm is posed at this spot&rsquo;s q_rad.</p>
      )}
    </div>
  );
}
