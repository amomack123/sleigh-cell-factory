"use client";

// Side rail: checks table grouped by stage, plus the zone schedule
// (interlocks) and rebalancing history (moves) as compact tables.
import { useState } from "react";
import type { CheckRecord } from "@/contract/types";
import type { SimulationModel } from "@/data/adapt";

const STAGE_ORDER = ["inputs", "ik", "clearance", "allocation", "zones", "timing", "takt"];

function CheckRow({ check }: { check: CheckRecord }) {
  const [open, setOpen] = useState(false);
  const hasEvidence = check.evidence !== null && check.evidence !== undefined;
  return (
    <div
      className={`rounded border px-2 py-1.5 ${
        check.pass ? "border-slate-800 bg-slate-900/40" : "border-red-800 bg-red-950/50"
      }`}
    >
      <button
        className="flex w-full items-start gap-2 text-left"
        onClick={() => hasEvidence && setOpen(!open)}
        disabled={!hasEvidence}
      >
        <span className={`mt-0.5 text-xs font-bold ${check.pass ? "text-emerald-400" : "text-red-400"}`}>
          {check.pass ? "✓" : "✗"}
        </span>
        <span className="flex-1">
          <span className={`block text-[11px] ${check.pass ? "text-slate-300" : "font-semibold text-red-200"}`}>
            {check.name}
          </span>
          <span className="block font-mono text-[10px] text-slate-500">
            value {fmtVal(check.value)} · limit {fmtVal(check.limit)}
          </span>
        </span>
        {hasEvidence && <span className="text-[10px] text-slate-600">{open ? "▾" : "▸"}</span>}
      </button>
      {open && hasEvidence && (
        <pre className="mt-1 max-h-40 overflow-auto rounded bg-black/50 p-1.5 text-[10px] leading-tight text-slate-400">
          {JSON.stringify(check.evidence, null, 2)}
        </pre>
      )}
    </div>
  );
}

function fmtVal(v: number | string | null): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(3);
  return v;
}

type Tab = "checks" | "zones" | "moves";

export function ChecksRail({ model }: { model: SimulationModel }) {
  const [tab, setTab] = useState<Tab>("checks");
  const failed = model.checks.filter((c) => !c.pass).length;
  const stages = STAGE_ORDER.map((s) => ({
    stage: s,
    checks: model.checks.filter((c) => c.stage === s),
  })).filter((g) => g.checks.length > 0);

  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-l border-slate-800 bg-[#0e1116]">
      <div className="flex border-b border-slate-800">
        {(
          [
            ["checks", `Checks${failed ? ` (${failed} failed)` : ""}`],
            ["zones", `Zones (${model.results.interlocks.length})`],
            ["moves", `Moves (${model.results.moves.length})`],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex-1 px-2 py-2 text-[11px] font-semibold ${
              tab === id ? "bg-slate-800 text-slate-100" : "text-slate-500 hover:text-slate-300"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-2">
        {tab === "checks" &&
          stages.map((g) => (
            <section key={g.stage}>
              <h3 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">{g.stage}</h3>
              <div className="space-y-1">
                {g.checks.map((c, i) => (
                  <CheckRow key={`${c.stage}-${c.name}-${i}`} check={c} />
                ))}
              </div>
            </section>
          ))}
        {tab === "zones" && (
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-left text-[10px] uppercase text-slate-500">
                <th className="py-1 pr-2">Robot</th>
                <th className="py-1 pr-2">Zone</th>
                <th className="py-1 pr-2">Requests after</th>
                <th className="py-1">Released by</th>
              </tr>
            </thead>
            <tbody>
              {model.results.interlocks.map((il, i) => (
                <tr key={i} className="border-t border-slate-800/60 text-slate-300">
                  <td className="py-1 pr-2 font-mono">{il.robot}</td>
                  <td className="py-1 pr-2 font-mono">{il.zone}</td>
                  <td className="py-1 pr-2 font-mono">{il.request_after}</td>
                  <td className="py-1 font-mono">{il.released_by}</td>
                </tr>
              ))}
              {model.results.interlocks.length === 0 && (
                <tr><td colSpan={4} className="py-2 text-slate-500">no shared-zone interlocks in this plan</td></tr>
              )}
            </tbody>
          </table>
        )}
        {tab === "moves" && (
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-left text-[10px] uppercase text-slate-500">
                <th className="py-1 pr-2">Spot</th>
                <th className="py-1 pr-2">Move</th>
                <th className="py-1 pr-2">Makespan</th>
                <th className="py-1">Kept</th>
              </tr>
            </thead>
            <tbody>
              {model.results.moves.map((m, i) => (
                <tr key={i} className="border-t border-slate-800/60 text-slate-300">
                  <td className="py-1 pr-2 font-mono">{m.spot}</td>
                  <td className="py-1 pr-2 font-mono">{m.from} → {m.to}</td>
                  <td className="py-1 pr-2 font-mono">
                    {m.makespan_before_s.toFixed(1)} → {m.makespan_after_s.toFixed(1)} s
                  </td>
                  <td className={`py-1 font-semibold ${m.kept ? "text-emerald-400" : "text-slate-500"}`}>
                    {m.kept ? "kept" : "rejected"}
                  </td>
                </tr>
              ))}
              {model.results.moves.length === 0 && (
                <tr><td colSpan={4} className="py-2 text-slate-500">no rebalancing moves in this plan</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </aside>
  );
}
