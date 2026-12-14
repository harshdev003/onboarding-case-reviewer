import type { Decision } from "../domain/contracts.js";
import type { ActionType, ExecutedAction, WorkflowState } from "../domain/workflow.js";

export class PolicyViolation extends Error {
  constructor(message: string) { super(message); this.name = "PolicyViolation"; }
}

const ACTIONS: Record<Decision, ActionType> = {
  approve: "open_account",
  reject: "decline_application",
  refer: "route_to_manual_review",
};

export interface GatewayPolicy { autoApproveMinConfidence: number }

/**
 * The ONLY component that can perform a business action. Agents produce recommendations;
 * this gateway decides whether an action may run, and by whom. In a real bank this would
 * call core banking / case-management APIs.
 */
export class ActionGateway {
  constructor(private readonly policy: GatewayPolicy) {}

  /** Why the system may NOT act on its own (empty = allowed). */
  autonomyBlockers(s: WorkflowState): string[] {
    const reasons: string[] = [];
    const rec = s.agents.recommendation.output;
    if (s.mode === "human_approval_required") reasons.push("Autonomy mode requires human approval for every case");
    if (!rec) { reasons.push("No recommendation was produced"); return reasons; }
    if (rec.decision !== "approve") reasons.push(`Recommendation is "${rec.decision}" - only clean approvals may be automated`);
    if (rec.confidence < this.policy.autoApproveMinConfidence) {
      reasons.push(`Confidence ${rec.confidence} is below the auto-approval threshold ${this.policy.autoApproveMinConfidence}`);
    }
    const failed = Object.values(s.agents).filter((a) => a.status === "failed").map((a) => a.agent);
    if (failed.length) reasons.push(`Agent failure: ${failed.join(", ")}`);
    if (rec.policyOverrides.length) reasons.push("Policy overrode the AI proposal");
    return reasons;
  }

  executeAutonomous(s: WorkflowState): ExecutedAction {
    const blockers = this.autonomyBlockers(s);
    if (blockers.length) throw new PolicyViolation(`Autonomous action refused: ${blockers.join("; ")}`);
    return this.record(s.agents.recommendation.output!.decision, "system", "supervisor", s);
  }

  executeHuman(s: WorkflowState, decision: Decision, reviewer: string, comment?: string): ExecutedAction {
    if (s.status !== "awaiting_human_review") throw new PolicyViolation(`Run is ${s.status}; no human decision is pending`);
    return this.record(decision, "human", reviewer, s, comment);
  }

  private record(decision: Decision, executedBy: ExecutedAction["executedBy"], actor: string, s: WorkflowState, comment?: string): ExecutedAction {
    return {
      type: ACTIONS[decision],
      decision,
      executedBy,
      actor,
      overrodeRecommendation: !!s.agents.recommendation.output && s.agents.recommendation.output.decision !== decision,
      comment,
      at: new Date().toISOString(),
    };
  }
}
