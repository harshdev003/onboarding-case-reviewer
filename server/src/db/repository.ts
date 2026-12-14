import type { DatabaseSync } from "node:sqlite";
import type { OnboardingCase } from "../domain/case.js";
import type { AuditEvent, WorkflowState } from "../domain/workflow.js";

export interface CaseRecord { id: string; title: string; source: "sample" | "uploaded"; caseData: OnboardingCase }

export class Repository {
  constructor(private readonly db: DatabaseSync) {}

  upsertCase(c: OnboardingCase, source: CaseRecord["source"]): void {
    this.db.prepare(`INSERT INTO cases (id, title, source, case_json, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, case_json = excluded.case_json`)
      .run(c.id, c.title, source, JSON.stringify(c), new Date().toISOString());
  }

  listCases(): CaseRecord[] {
    return (this.db.prepare("SELECT id, title, source, case_json FROM cases ORDER BY id").all() as unknown as
      { id: string; title: string; source: CaseRecord["source"]; case_json: string }[])
      .map((r) => ({ id: r.id, title: r.title, source: r.source, caseData: JSON.parse(r.case_json) as OnboardingCase }));
  }

  getCase(id: string): CaseRecord | undefined {
    return this.listCases().find((c) => c.id === id);
  }

  saveRun(s: WorkflowState): void {
    this.db.prepare(`INSERT INTO runs (id, case_id, mode, status, state_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, state_json = excluded.state_json, updated_at = excluded.updated_at`)
      .run(s.runId, s.caseId, s.mode, s.status, JSON.stringify(s), s.createdAt, s.updatedAt);
  }

  getRun(id: string): WorkflowState | undefined {
    const r = this.db.prepare("SELECT state_json FROM runs WHERE id = ?").get(id) as { state_json: string } | undefined;
    return r ? (JSON.parse(r.state_json) as WorkflowState) : undefined;
  }

  listRuns(caseId?: string): WorkflowState[] {
    const rows = (caseId
      ? this.db.prepare("SELECT state_json FROM runs WHERE case_id = ? ORDER BY created_at DESC LIMIT 50").all(caseId)
      : this.db.prepare("SELECT state_json FROM runs ORDER BY created_at DESC LIMIT 50").all()) as unknown as { state_json: string }[];
    return rows.map((r) => JSON.parse(r.state_json) as WorkflowState);
  }

  appendEvent(runId: string, e: Omit<AuditEvent, "seq">): AuditEvent {
    const next = (this.db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM events WHERE run_id = ?").get(runId) as { seq: number }).seq;
    this.db.prepare("INSERT INTO events (run_id, seq, at, actor, type, message, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(runId, next, e.at, e.actor, e.type, e.message, e.data === undefined ? null : JSON.stringify(e.data));
    return { ...e, seq: next };
  }

  getEvents(runId: string): AuditEvent[] {
    return (this.db.prepare("SELECT seq, at, actor, type, message, data_json FROM events WHERE run_id = ? ORDER BY seq").all(runId) as unknown as
      { seq: number; at: string; actor: AuditEvent["actor"]; type: string; message: string; data_json: string | null }[])
      .map((r) => ({ seq: r.seq, at: r.at, actor: r.actor, type: r.type, message: r.message, data: r.data_json ? JSON.parse(r.data_json) : undefined }));
  }
}
