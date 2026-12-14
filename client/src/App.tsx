import { useEffect, useRef, useState } from "react";
import { getAgents, getCases, startRun, uploadCase } from "./api";
import { AgentCard } from "./components/AgentCard";
import { Outcome } from "./components/Outcome";
import { Trace } from "./components/Trace";
import type { AgentInfo, AgentName, AutonomyMode, CaseRecord, Fault, RunResult } from "./types";

const FAULT_AGENTS: AgentName[] = ["document_completeness", "identity_consistency", "risk_indicator", "recommendation"];

export default function App() {
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [caseId, setCaseId] = useState<string>("");
  const [mode, setMode] = useState<AutonomyMode>("exception_only");
  const [faultAgent, setFaultAgent] = useState<AgentName | "">("");
  const [faultMode, setFaultMode] = useState<Fault["mode"]>("transient");
  const [result, setResult] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCase, setShowCase] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const refreshCases = () => getCases().then((r) => {
    if (r.ok) { setCases(r.data); setCaseId((id) => id || r.data[0]?.id || ""); }
  });
  useEffect(() => { void refreshCases(); void getAgents().then((r) => r.ok && setAgents(r.data)); }, []);

  async function onUpload(file: File) {
    setError(null);
    if (file.size > 100_000) return setError("Case file is too large (max 100 KB)");
    let json: unknown;
    try { json = JSON.parse(await file.text()); } catch { return setError("That file is not valid JSON"); }
    const res = await uploadCase(json);
    if (!res.ok) return setError(`Case rejected - ${res.error.message}`);
    await refreshCases();
    setCaseId(res.data.id);
  }

  async function run() {
    setBusy(true); setError(null);
    const res = await startRun(caseId, mode, faultAgent ? { agent: faultAgent, mode: faultMode } : undefined);
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    setResult(res.data);
  }

  const selected = cases.find((c) => c.id === caseId);
  const info = (n: AgentName) => agents.find((a) => a.name === n);
  const s = result?.state;

  return (
    <div className="app">
      <header>
        <h1>Multi-Agent Onboarding Case Reviewer</h1>
        <span>Specialist AI agents review a synthetic onboarding case; a supervisor coordinates them and a policy gate controls every action.</span>
      </header>

      <div className="layout">
        <aside>
          <h3>1. Case</h3>
          <ul className="cases">
            {cases.map((c) => (
              <li key={c.id} className={c.id === caseId ? "on" : ""} onClick={() => setCaseId(c.id)}>
                <strong>{c.id}</strong> <span className="pill">{c.caseData.customerType}</span>{c.source === "uploaded" && <span className="pill">uploaded</span>}
                <div className="muted small">{c.title}</div>
              </li>
            ))}
          </ul>
          <button className="secondary full" onClick={() => fileRef.current?.click()}>Upload case (JSON)</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void onUpload(f); e.target.value = ""; }} />
          {selected && <button className="link small" onClick={() => setShowCase((v) => !v)}>{showCase ? "Hide" : "View"} case data</button>}
          {showCase && selected && <pre className="case-json">{JSON.stringify(selected.caseData, null, 2)}</pre>}

          <h3>2. Autonomy mode</h3>
          <label className="radio"><input type="radio" checked={mode === "human_approval_required"} onChange={() => setMode("human_approval_required")} />
            <span><strong>Human approval required</strong><br /><small className="muted">Agents recommend; a person decides every case.</small></span></label>
          <label className="radio"><input type="radio" checked={mode === "exception_only"} onChange={() => setMode("exception_only")} />
            <span><strong>Human review only on exception</strong><br /><small className="muted">Clean, high-confidence approvals execute automatically; everything else is escalated.</small></span></label>

          <h3>3. Failure simulation <small className="muted">(optional)</small></h3>
          <div className="row">
            <select value={faultAgent} onChange={(e) => setFaultAgent(e.target.value as AgentName | "")} aria-label="Agent to fail">
              <option value="">None</option>
              {FAULT_AGENTS.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
            <select value={faultMode} disabled={!faultAgent} onChange={(e) => setFaultMode(e.target.value as Fault["mode"])} aria-label="Failure type">
              <option value="transient">transient (retry works)</option>
              <option value="permanent">permanent</option>
              <option value="malformed_output">malformed output</option>
            </select>
          </div>

          <button className="primary" disabled={!caseId || busy} onClick={() => void run()}>{busy ? "Agents working…" : "Run review"}</button>
          {error && <div className="error">{error}</div>}
        </aside>

        <main>
          {!s ? (
            <div className="placeholder">
              <h3>How it works</h3>
              <ol className="how">
                {agents.map((a) => <li key={a.name}><strong>{a.role}</strong> - {a.goal}<br /><small className="muted">in: {a.consumes} → out: {a.produces}</small></li>)}
              </ol>
              <p className="muted">Supervisor plan: [Completeness ‖ Risk] → Identity → Recommendation → Action gateway</p>
            </div>
          ) : (
            <>
              <div className="run-head">
                <h2>{s.caseId}</h2>
                <span className={`badge ${s.status}`}>{s.status.replace(/_/g, " ")}</span>
                <span className="muted small">mode: {s.mode.replace(/_/g, " ")} · run {s.runId.slice(0, 8)}</span>
              </div>
              <section className="pipeline">
                <div className="stage"><div className="stage-label">Stage 1 · parallel</div>
                  <AgentCard run={s.agents.document_completeness} info={info("document_completeness")} />
                  <AgentCard run={s.agents.risk_indicator} info={info("risk_indicator")} />
                </div>
                <div className="arrow">→</div>
                <div className="stage"><div className="stage-label">Stage 2</div><AgentCard run={s.agents.identity_consistency} info={info("identity_consistency")} /></div>
                <div className="arrow">→</div>
                <div className="stage"><div className="stage-label">Stage 3</div><AgentCard run={s.agents.recommendation} info={info("recommendation")} /></div>
              </section>
              <Outcome result={result} onUpdate={setResult} />
              <section>
                <h3>Execution trace <small className="muted">(append-only audit log · {result.events.length} events)</small></h3>
                <Trace events={result.events} />
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
