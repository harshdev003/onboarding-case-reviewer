/** Client-side copies of the server contracts (server/src/domain/*). Keep in sync. */
export type AgentName = "document_completeness" | "identity_consistency" | "risk_indicator" | "recommendation";
export type Decision = "approve" | "reject" | "refer";
export type AutonomyMode = "human_approval_required" | "exception_only";

export interface Finding { code: string; severity: "info" | "low" | "medium" | "high" | "critical"; message: string; evidence?: string }

export interface CompletenessOutput { status: string; requiredDocuments: string[]; missingDocuments: string[]; expiredDocuments: string[]; usableDocuments: string[]; findings: Finding[] }
export interface IdentityOutput { status: string; matchScore: number; checksPerformed: string[]; findings: Finding[] }
export interface RiskOutput { riskScore: number; riskLevel: string; factors: { factor: string; weight: number; detail: string }[]; findings: Finding[] }
export interface RecommendationOutput { decision: Decision; confidence: number; rationale: string[]; policyOverrides: string[]; reasoning: string }

export interface AgentRun<T = unknown> {
  agent: AgentName; status: "pending" | "running" | "succeeded" | "failed" | "skipped";
  attempts: number; output: T | null; error?: string; skippedReason?: string; durationMs: number;
}

export interface ExecutedAction {
  type: string; decision: Decision; executedBy: "system" | "human"; actor: string;
  overrodeRecommendation: boolean; comment?: string; at: string;
}

export interface WorkflowState {
  runId: string; caseId: string; mode: AutonomyMode;
  status: "running" | "awaiting_human_review" | "completed" | "failed";
  agents: {
    document_completeness: AgentRun<CompletenessOutput>;
    identity_consistency: AgentRun<IdentityOutput>;
    risk_indicator: AgentRun<RiskOutput>;
    recommendation: AgentRun<RecommendationOutput>;
  };
  escalationReasons: string[]; terminationReason: string; finalAction: ExecutedAction | null;
  createdAt: string; updatedAt: string;
}

export interface AuditEvent { seq: number; at: string; actor: string; type: string; message: string; data?: unknown }
export interface RunResult { state: WorkflowState; events: AuditEvent[] }
export interface CaseRecord { id: string; title: string; source: "sample" | "uploaded"; caseData: Record<string, unknown> & { customerType: string; customer: { fullName: string } } }
export interface AgentInfo { name: AgentName; role: string; goal: string; consumes: string; produces: string }
export interface Fault { agent: AgentName; mode: "transient" | "permanent" | "malformed_output" }

export type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
