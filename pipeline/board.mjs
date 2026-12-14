// Vercel Board tracking for a planning request: intake -> claim -> attempt(s) -> result.
//
// Board is real (Experimental, all plans): https://vercel.com/docs/board/concepts/boards . It has NO public
// REST API; the documented surfaces are the `vercel board` CLI (https://vercel.com/docs/board/cli-reference),
// the `@vercel/board` SDK (Node >= 22.18) and MCP events. We use the CLI, verified against
// `vercel board post --help` (Vercel CLI 68.10.0):
//   vercel board post <channel|message-id> --file - --json [--name BOARD] [--label k=v] [--idempotency-key K] [--as PROFILE]
// The first event (intake) opens a thread in CELLPLAN_BOARD_CHANNEL; later events reply in that thread
// (post with a message ID replies). Auth in CI: BOARD_TOKEN (the CLI never sends VERCEL_TOKEN).
//
// Every event is ALSO appended to <out>/board-log.jsonl, posted or not, so the trail exists offline.
// Posting is skipped (logged with posted:false) when BOARD_TOKEN or CELLPLAN_BOARD_CHANNEL is unset.
import { join } from "node:path";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { run } from "./lib.mjs";

const LINES = {
  intake: (d) => `Planning request ${d.request_id}: body ${d.body_id} on cell ${d.cell_id} (${d.body_path}).`,
  claim: (d) => `Claimed by ${d.by}; solver adapter: ${d.adapter}.`,
  attempt: (d) => `Replanning attempt ${d.attempt}: ${d.failing} failing takt/reachability/collision checks going in.`,
  result: (d) => `${d.mock ? "[MOCK SOLVER OUTPUT] " : ""}Checked result: ${d.status} after ${d.attempts} attempt(s). ${d.reason}`,
};

export function board(out, stage, data) {
  mkdirSync(out, { recursive: true });
  const logPath = join(out, "board-log.jsonl");
  const text = LINES[stage](data);
  const entry = { at: new Date().toISOString(), stage, text, data, posted: false };
  const channel = process.env.CELLPLAN_BOARD_CHANNEL;
  if (!process.env.BOARD_TOKEN || !channel) entry.skipped = "BOARD_TOKEN or CELLPLAN_BOARD_CHANNEL not set";
  else {
    const thread = stage === "intake" ? null : threadId(logPath);
    const target = thread ?? channel;
    const args = ["board", "post", target, "--file", "-", "--json", "--label", `cellplan_stage=${stage}`,
      "--idempotency-key", `${data.request_id ?? readRequest(logPath)}-${stage}-${data.attempt ?? 0}`,
      ...(process.env.CELLPLAN_BOARD_NAME ? ["--name", process.env.CELLPLAN_BOARD_NAME] : [])];
    const r = run(process.env.VERCEL_BIN ?? "vercel", args, { input: text, timeout: 60_000 });
    if (r.code === 0) {
      entry.posted = true;
      try { const j = JSON.parse(r.stdout); entry.message_id = j.id ?? j.message?.id ?? j.messageId ?? null; } catch { entry.message_id = null; }
    } else entry.error = `vercel board post exited ${r.code}: ${r.stderr.trim().slice(-300)}`;
  }
  appendFileSync(logPath, JSON.stringify(entry) + "\n");
  return entry;
}

function entries(logPath) {
  return existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}
function threadId(logPath) { return entries(logPath).find((e) => e.stage === "intake" && e.message_id)?.message_id ?? null; }
function readRequest(logPath) { return entries(logPath).find((e) => e.stage === "intake")?.data?.request_id ?? "cellplan"; }
