import type { OnboardingCase } from "./case.js";
import type { AgentName, CompletenessOutput, Decision, IdentityOutput, RecommendationOutput, RiskOutput } from "./contracts.js";

export type AutonomyMode = "human_approval_required" | "exception_only";

/** Explicit, finite workflow states. */
export type RunStatus =
  | "running"
  | "awaiting_human_review"   // supervisor stopped, a person must decide
  | "completed"               // an action was executed
  | "failed";                 // the workflow itself could not proceed (never silently)

export interface AgentRun<T = unknown> {
  agent: AgentName;
  status: "pending" | "running" | "succeeded" | "failed" | "skipped";
  attempts: number;
  output: T | null;
  error?: string;
  skippedReason?: string;
  durationMs: number;
}

export interface WorkflowState {
  runId: string;
  caseId: string;
  mode: AutonomyMode;
  status: RunStatus;
  stage: AgentName | "supervisor" | "done";
  agents: {
    document_completeness: AgentRun<CompletenessOutput>;
    identity_consistency: AgentRun<IdentityOutput>;
    risk_indicator: AgentRun<RiskOutput>;
    recommendation: AgentRun<RecommendationOutput>;
  };
  escalationReasons: string[];
  terminationReason: string;
  finalAction: ExecutedAction | null;
  createdAt: string;
  updatedAt: string;
}

export type ActionType = "open_account" | "decline_application" | "route_to_manual_review";

export interface ExecutedAction {
  type: ActionType;
  decision: Decision;
  executedBy: "system" | "human";
  actor: string;
  overrodeRecommendation: boolean;
  comment?: string;
  at: string;
}

export type EventActor = "supervisor" | AgentName | "human" | "action_gateway";

export interface AuditEvent {
  seq: number;
  at: string;
  actor: EventActor;
  type: string;
  message: string;
  data?: unknown;
}

/** For tests/demos: make an agent fail on purpose. */
export interface FaultInjection {
  agent: Exclude<AgentName, "recommendation"> | "recommendation";
  mode: "transient" | "permanent" | "malformed_output";
}

export interface RunRequest {
  caseData: OnboardingCase;
  mode: AutonomyMode;
  fault?: FaultInjection;
}
