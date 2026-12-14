"use client";

// Collapsible card: what Droid did in response to the body change, with a link to its PR.
// Static snapshot of the latest planning PR (no GitHub API at runtime).
import { useState } from "react";

const PR = {
  number: 2,
  url: "https://github.com/amomack123/sleigh-cell-factory/pull/2",
  title: "Re-plan after body change",
  verdict: "NEEDS REVIEW",
  attempts: "5 / 5",
  summary:
    "Cycle time fits (36.6 s of 42 s available). Blockers are geometric: 10 tunnel spots are unreachable (gun collides with the tunnel, 66 mm short of the 20 mm margin) and R2/R4 path clearance needs a sampling planner. A human decides: different gun, another station, or a reviewed margin.",
};

export function DroidPR() {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-rule bg-panel-2">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left hover:bg-rule-2"
        aria-expanded={open}
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber/20 text-[13px]" aria-hidden>
          🤖
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="rounded bg-amber px-1.5 py-px font-mono text-[9px] font-semibold uppercase tracking-wider text-bg">Droid</span>
            <span className="text-[11.5px] font-medium text-ink">opened PR #{PR.number}</span>
          </span>
          <span className="mt-0.5 block text-[10.5px] text-ink-3">Purpose: re-plan weld assignment for the new body</span>
        </span>
        <span className="font-mono text-[10px] text-ink-3">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="space-y-2 px-2.5 pb-3 text-[11px] text-ink-2">
          <div className="flex flex-wrap gap-1.5 font-mono text-[10px] uppercase tracking-wider">
            <span className="rounded border border-fail px-1.5 py-px text-fail">{PR.verdict}</span>
            <span className="rounded border border-rule px-1.5 py-px text-ink-3">attempts {PR.attempts}</span>
            <span className="rounded border border-rule px-1.5 py-px text-ink-3">via GitHub Actions</span>
          </div>
          <p className="leading-snug">{PR.summary}</p>
          <a
            href={PR.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded border border-amber px-2 py-1 font-mono text-[10.5px] text-amber hover:bg-amber hover:text-bg"
          >
            View PR #{PR.number} on GitHub ↗
          </a>
          <p className="text-[10px] text-ink-3">AI proposes, solvers verify, engineers approve.</p>
        </div>
      )}
    </div>
  );
}
