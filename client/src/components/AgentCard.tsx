import { useState } from "react";
import type { AgentInfo, AgentRun, Finding } from "../types";

const LABEL: Record<string, string> = {
  document_completeness: "Document Completeness",
  identity_consistency: "Identity Consistency",
  risk_indicator: "Risk Indicator",
  recommendation: "Recommendation",
};

function headline(run: AgentRun): string {
  const o = run.output as Record<string, unknown> | null;
  if (run.status === "skipped") return run.skippedReason ?? "Skipped";
  if (run.status === "failed") return run.error ?? "Failed";
  if (!o) return "";
  switch (run.agent) {
    case "document_completeness": return `${o.status}${(o.missingDocuments as string[]).length ? ` · missing ${(o.missingDocuments as string[]).join(", ").replace(/_/g, " ")}` : ""}`;
    case "identity_consistency": return `${String(o.status).replace(/_/g, " ")} · match ${o.matchScore}`;
    case "risk_indicator": return `${o.riskLevel} risk · score ${o.riskScore}`;
    case "recommendation": return `${String(o.decision).toUpperCase()} · confidence ${o.confidence}`;
  }
}

export function AgentCard({ run, info }: { run: AgentRun; info?: AgentInfo }) {
  const [open, setOpen] = useState(run.status === "failed");
  const findings = ((run.output as { findings?: Finding[] } | null)?.findings ?? []);
  return (
    <div className={`agent ${run.status}`}>
      <div className="agent-head" onClick={() => setOpen((o) => !o)}>
        <span className={`dot ${run.status}`} />
        <strong>{LABEL[run.agent]}</strong>
        <span className="pill">{run.status}</span>
        {run.attempts > 1 && <span className="pill warn">{run.attempts} attempts</span>}
        <span className="muted small right">{run.durationMs} ms</span>
      </div>
      {info && <div className="goal">🎯 {info.goal}</div>}
      <div className="headline">{headline(run)}</div>
      {open && (
        <div className="agent-body">
          {info && <div className="io"><span>In: {info.consumes}</span><span>Out: {info.produces}</span></div>}
          {findings.length > 0 && (
            <ul className="findings">
              {findings.map((f, i) => <li key={i}><span className={`sev ${f.severity}`}>{f.severity}</span> {f.message}</li>)}
            </ul>
          )}
          {run.output != null && (
            <details><summary>Typed output (JSON)</summary><pre>{JSON.stringify(run.output, null, 2)}</pre></details>
          )}
        </div>
      )}
      <button className="link small" onClick={() => setOpen((o) => !o)}>{open ? "Hide details" : "Show details"}</button>
    </div>
  );
}
