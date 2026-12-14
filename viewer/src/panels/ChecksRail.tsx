"use client";

// Side rail: checks table grouped by stage, plus the zone schedule
// (interlocks) and rebalancing history (moves) as compact tables.
import { useState } from "react";
import type { CheckRecord } from "@/contract/types";
import type { SimulationModel } from "@/data/adapt";
import { DroidPR } from "./DroidPR";

const STAGE_ORDER = ["inputs", "ik", "clearance", "allocation", "zones", "timing", "takt"];

function CheckRow({ check }: { check: CheckRecord }) {
  const [open, setOpen] = useState(false);
  const hasEvidence = check.evidence !== null && check.evidence !== undefined;
  return (
    <div className={`border-b border-rule-2 ${check.pass ? "" : "border-l-2 border-l-fail bg-fail-dim/60"}`}>
      <button
        className={`flex w-full items-start gap-2.5 py-1.5 pr-2 text-left ${check.pass ? "pl-2.5" : "pl-2"} ${hasEvidence ? "hover:bg-panel-2" : ""}`}
        onClick={() => hasEvidence && setOpen(!open)}
        disabled={!hasEvidence}
      >
        <span className={`mt-px w-8 shrink-0 font-mono text-[10px] font-semibold tracking-wider ${check.pass ? "text-ink-3" : "text-fail"}`}>
          {check.pass ? "PASS" : "FAIL"}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block text-[11.5px] leading-snug ${check.pass ? "text-ink-2" : "font-medium text-ink"}`}>
            {check.name}
          </span>
          <span className="num mt-0.5 block text-[10px] text-ink-3">
            val <span className={check.pass ? "text-ink-2" : "text-fail"}>{fmtVal(check.value)}</span> · lim {fmtVal(check.limit)}
          </span>
        </span>
        {hasEvidence && <span className="font-mono text-[10px] text-ink-3">{open ? "−" : "+"}</span>}
      </button>
      {open && hasEvidence && (
        <pre className="mx-2 mb-2 max-h-40 overflow-auto border border-rule-2 bg-well p-2 font-mono text-[10px] leading-tight text-ink-2">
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
    <aside className="flex max-h-[70svh] shrink-0 flex-col border-t border-rule bg-panel lg:max-h-none lg:w-[360px] lg:border-l lg:border-t-0">
      <DroidPR />
      <div className="flex border-b border-rule">
        {(
          [
            ["checks", `Checks ${model.checks.length - failed}/${model.checks.length}`],
            ["zones", `Interlocks ${model.results.interlocks.length}`],
            ["moves", `Moves ${model.results.moves.length}`],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex-1 border-b-2 px-2 py-2 font-mono text-[10.5px] uppercase tracking-wider ${
              tab === id ? "border-amber text-ink" : "border-transparent text-ink-3 hover:text-ink-2"
            } ${id === "checks" && failed ? "!text-fail" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto">
        {tab === "checks" &&
          stages.map((g) => (
            <section key={g.stage}>
              <h3 className="label sticky top-0 z-[1] flex justify-between border-b border-rule bg-panel-2 px-2.5 py-1">
                <span>{g.stage}</span>
                <span className="num">{g.checks.filter((c) => c.pass).length}/{g.checks.length}</span>
              </h3>
              <div>
                {g.checks.map((c, i) => (
                  <CheckRow key={`${c.stage}-${c.name}-${i}`} check={c} />
                ))}
              </div>
            </section>
          ))}
        {tab === "zones" && (
          <table className="w-full text-[11px]">
            <thead>
              <tr className="label text-left [&>th]:border-b [&>th]:border-rule [&>th]:bg-panel-2 [&>th]:px-2.5 [&>th]:font-normal">
                <th className="py-1 pr-2">Robot</th>
                <th className="py-1 pr-2">Zone</th>
                <th className="py-1 pr-2">Requests after</th>
                <th className="py-1">Released by</th>
              </tr>
            </thead>
            <tbody>
              {model.results.interlocks.map((il, i) => (
                <tr key={i} className="border-b border-rule-2 text-ink-2 [&>td]:px-2.5">
                  <td className="num py-1 pr-2">{il.robot}</td>
                  <td className="num py-1 pr-2">{il.zone}</td>
                  <td className="num py-1 pr-2">{il.request_after}</td>
                  <td className="num py-1">{il.released_by}</td>
                </tr>
              ))}
              {model.results.interlocks.length === 0 && (
                <tr><td colSpan={4} className="px-2.5 py-3 font-mono text-[11px] text-ink-3">no shared-zone interlocks in this plan</td></tr>
              )}
            </tbody>
          </table>
        )}
        {tab === "moves" && (
          <table className="w-full text-[11px]">
            <thead>
              <tr className="label text-left [&>th]:border-b [&>th]:border-rule [&>th]:bg-panel-2 [&>th]:px-2.5 [&>th]:font-normal">
                <th className="py-1 pr-2">Spot</th>
                <th className="py-1 pr-2">Move</th>
                <th className="py-1 pr-2">Makespan</th>
                <th className="py-1">Kept</th>
              </tr>
            </thead>
            <tbody>
              {model.results.moves.map((m, i) => (
                <tr key={i} className="border-b border-rule-2 text-ink-2 [&>td]:px-2.5">
                  <td className="num py-1 pr-2">{m.spot}</td>
                  <td className="num py-1 pr-2">{m.from} → {m.to}</td>
                  <td className="num py-1 pr-2">
                    {m.makespan_before_s.toFixed(1)} → {m.makespan_after_s.toFixed(1)} s
                  </td>
                  <td className={`py-1 font-mono text-[10px] uppercase tracking-wider ${m.kept ? "text-amber" : "text-ink-3"}`}>
                    {m.kept ? "kept" : "rejected"}
                  </td>
                </tr>
              ))}
              {model.results.moves.length === 0 && (
                <tr><td colSpan={4} className="px-2.5 py-3 font-mono text-[11px] text-ink-3">no rebalancing moves in this plan</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </aside>
  );
}
