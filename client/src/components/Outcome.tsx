import { useState } from "react";
import { decide } from "../api";
import type { Decision, RunResult } from "../types";

const ACTION_LABEL: Record<string, string> = {
  open_account: "Account opened", decline_application: "Application declined", route_to_manual_review: "Routed to manual review (EDD team)",
};

export function Outcome({ result, onUpdate }: { result: RunResult; onUpdate: (r: RunResult) => void }) {
  const s = result.state;
  const rec = s.agents.recommendation.output;
  const [reviewer, setReviewer] = useState("");
  const [comment, setComment] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(d: Decision) {
    setBusy(true); setErr(null);
    const res = await decide(s.runId, d, reviewer, comment);
    setBusy(false);
    if (!res.ok) return setErr(res.error.message);
    onUpdate(res.data);
  }

  return (
    <div className="outcome">
      <div className="rec">
        <div className="rec-head">
          <span className="label">AI recommendation</span>
          {rec ? <span className={`decision ${rec.decision}`}>{rec.decision.toUpperCase()}</span> : <span className="decision none">NONE</span>}
          {rec && <span className="muted">confidence {Math.round(rec.confidence * 100)}% · {rec.reasoning}</span>}
        </div>
        {rec && <ul>{rec.rationale.map((r, i) => <li key={i}>{r}</li>)}</ul>}
        {rec?.policyOverrides.map((o, i) => <div key={i} className="override">⚖ {o}</div>)}
        <p className="muted small">A recommendation is advice only. Actions are executed solely by the action gateway, under the autonomy policy.</p>
      </div>

      <div className={`status-box ${s.status}`}>
        {s.status === "completed" && s.finalAction && (
          <>
            <strong>✅ {ACTION_LABEL[s.finalAction.type]}</strong>
            <div>
              Executed by {s.finalAction.executedBy === "system" ? "the system automatically" : `${s.finalAction.actor} (human)`}
              {s.finalAction.overrodeRecommendation && <span className="pill warn">overrode recommendation</span>}
            </div>
            {s.finalAction.comment && <div className="muted">“{s.finalAction.comment}”</div>}
          </>
        )}
        {s.status === "awaiting_human_review" && (
          <>
            <strong>👤 Awaiting human review</strong>
            <ul>{s.escalationReasons.map((r) => <li key={r}>{r}</li>)}</ul>
            <div className="decide">
              <input placeholder="Reviewer name" value={reviewer} onChange={(e) => setReviewer(e.target.value)} maxLength={60} />
              <input placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
              <div className="row">
                <button disabled={busy || reviewer.trim().length < 2} className="approve" onClick={() => void submit("approve")}>Approve</button>
                <button disabled={busy || reviewer.trim().length < 2} className="reject" onClick={() => void submit("reject")}>Reject</button>
                <button disabled={busy || reviewer.trim().length < 2} className="refer" onClick={() => void submit("refer")}>Refer to EDD</button>
              </div>
              {err && <div className="error">{err}</div>}
            </div>
          </>
        )}
        {s.status === "failed" && <strong>❌ {s.terminationReason}</strong>}
      </div>
    </div>
  );
}
