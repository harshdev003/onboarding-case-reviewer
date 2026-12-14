import type { AuditEvent } from "../types";

const ICON: Record<string, string> = {
  workflow_started: "▶", handoff: "→", agent_log: "·", agent_succeeded: "✓", agent_attempt_failed: "↻",
  agent_failed: "✗", agent_skipped: "⤼", escalated: "👤", action_executed: "⚡", human_decision: "🧑‍⚖️",
  workflow_finished: "■", workflow_failed: "✗",
};

export function Trace({ events }: { events: AuditEvent[] }) {
  return (
    <ol className="trace">
      {events.map((e) => (
        <li key={e.seq} className={e.type}>
          <span className="t">{new Date(e.at).toLocaleTimeString()}</span>
          <span className="icon">{ICON[e.type] ?? "•"}</span>
          <span className="actor">{e.actor}</span>
          <span className="msg">{e.message}</span>
        </li>
      ))}
    </ol>
  );
}
