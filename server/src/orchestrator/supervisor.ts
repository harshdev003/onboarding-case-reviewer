import { randomUUID } from "node:crypto";
import type { Agent, AgentContext } from "../agents/agent.js";
import { DocumentCompletenessAgent } from "../agents/documentCompleteness.js";
import { IdentityConsistencyAgent, type IdentityInput } from "../agents/identityConsistency.js";
import { RecommendationAgent } from "../agents/recommendation.js";
import { RiskIndicatorAgent } from "../agents/riskIndicator.js";
import type { OnboardingCase } from "../domain/case.js";
import type { AgentName, Decision, RecommendationInput } from "../domain/contracts.js";
import type { AgentRun, AuditEvent, AutonomyMode, EventActor, FaultInjection, WorkflowState } from "../domain/workflow.js";
import type { Repository } from "../db/repository.js";
import type { Reasoner } from "../llm/reasoner.js";
import { ActionGateway, PolicyViolation } from "./actionGateway.js";

export interface SupervisorConfig {
  maxAttempts: number;
  agentTimeoutMs: number;
  backoffMs: number;
  autoApproveMinConfidence: number;
  /** Hard cap on agent invocations per run - a defined termination condition. */
  maxAgentInvocations: number;
  now?: () => Date;
}

class AgentTimeout extends Error {}

const emptyRun = <T>(agent: AgentName): AgentRun<T> => ({ agent, status: "pending", attempts: 0, output: null, durationMs: 0 });

/**
 * Supervisor / orchestrator.
 *  Plan:   [completeness ‖ risk]  →  identity (needs completeness)  →  recommendation  →  gate
 *  Every hand-off passes a schema-validated, typed output. Every step is written to the audit trail.
 */
export class Supervisor {
  private readonly completeness = new DocumentCompletenessAgent();
  private readonly identity = new IdentityConsistencyAgent();
  private readonly risk = new RiskIndicatorAgent();
  private readonly recommendation: RecommendationAgent;
  readonly gateway: ActionGateway;

  constructor(private readonly repo: Repository, private readonly cfg: SupervisorConfig, reasoner: Reasoner | null = null) {
    this.recommendation = new RecommendationAgent(reasoner);
    this.gateway = new ActionGateway({ autoApproveMinConfidence: cfg.autoApproveMinConfidence });
  }

  describeAgents() {
    return [this.completeness, this.identity, this.risk, this.recommendation].map((a) => ({
      name: a.name, role: a.role, goal: a.goal, consumes: a.consumes, produces: a.produces,
    }));
  }

  async run(caseData: OnboardingCase, mode: AutonomyMode, fault?: FaultInjection): Promise<WorkflowState> {
    const now = new Date().toISOString();
    const s: WorkflowState = {
      runId: randomUUID(), caseId: caseData.id, mode, status: "running", stage: "supervisor",
      agents: {
        document_completeness: emptyRun("document_completeness"),
        identity_consistency: emptyRun("identity_consistency"),
        risk_indicator: emptyRun("risk_indicator"),
        recommendation: emptyRun("recommendation"),
      },
      escalationReasons: [], terminationReason: "", finalAction: null, createdAt: now, updatedAt: now,
    };
    let invocations = 0;
    this.save(s);
    this.emit(s, "supervisor", "workflow_started", `Review started for ${caseData.id} in "${mode}" mode`, { fault });

    try {
      // Stage 1: independent specialists in parallel.
      s.stage = "document_completeness";
      invocations += 2;
      await Promise.all([
        this.invoke(s, this.completeness, caseData, fault),
        this.invoke(s, this.risk, caseData, fault),
      ]);

      // Termination condition: a prohibited risk makes further identity checks pointless.
      const prohibited = s.agents.risk_indicator.output?.riskLevel === "prohibited";
      if (prohibited) {
        this.skip(s, "identity_consistency", "Terminated early: prohibited risk (sanctions) - identity checks cannot change the outcome");
      } else if (s.agents.document_completeness.status !== "succeeded") {
        this.skip(s, "identity_consistency", "Dependency failed: document completeness output unavailable");
      } else {
        // Stage 2: identity depends on which documents completeness judged usable.
        s.stage = "identity_consistency";
        invocations += 1;
        await this.invoke<IdentityInput, unknown>(s, this.identity, { caseData, completeness: s.agents.document_completeness.output! }, fault);
      }

      if (invocations >= this.cfg.maxAgentInvocations) throw new Error("Invocation budget exceeded");

      // Stage 3: recommendation always runs, and is told which agents failed.
      s.stage = "recommendation";
      const failedAgents = (["document_completeness", "identity_consistency", "risk_indicator"] as const)
        .filter((n) => s.agents[n].status === "failed");
      const recInput: RecommendationInput = {
        completeness: s.agents.document_completeness.output,
        identity: s.agents.identity_consistency.output,
        risk: s.agents.risk_indicator.output,
        failedAgents,
      };
      await this.invoke(s, this.recommendation, recInput, fault);

      // Gate: decide whether the system may act, or a human must.
      s.stage = "supervisor";
      const blockers = this.gateway.autonomyBlockers(s);
      if (!blockers.length) {
        s.finalAction = this.gateway.executeAutonomous(s);
        s.status = "completed";
        s.terminationReason = "Clean approval within autonomy policy - action executed automatically";
        this.emit(s, "action_gateway", "action_executed", `System executed ${s.finalAction.type}`, s.finalAction);
      } else {
        s.status = "awaiting_human_review";
        s.escalationReasons = blockers;
        s.terminationReason = "Escalated to human review";
        this.emit(s, "supervisor", "escalated", `Escalated to human review: ${blockers.join("; ")}`, { blockers });
      }
    } catch (err) {
      s.status = "failed";
      s.terminationReason = `Workflow error: ${(err as Error).message}`;
      this.emit(s, "supervisor", "workflow_failed", s.terminationReason);
    }
    s.stage = "done";
    this.save(s);
    this.emit(s, "supervisor", "workflow_finished", `Workflow ${s.status}`);
    return s;
  }

  /** Human-in-the-loop decision. Goes through the same gateway, and is audited. */
  decide(runId: string, decision: Decision, reviewer: string, comment?: string): WorkflowState {
    const s = this.repo.getRun(runId);
    if (!s) throw new PolicyViolation("Run not found");
    s.finalAction = this.gateway.executeHuman(s, decision, reviewer, comment);
    s.status = "completed";
    s.terminationReason = s.finalAction.overrodeRecommendation ? "Human decision (overrode recommendation)" : "Human decision (agreed with recommendation)";
    s.updatedAt = new Date().toISOString();
    this.save(s);
    this.emit(s, "human", "human_decision", `${reviewer} chose "${decision}"${s.finalAction.overrodeRecommendation ? " (override)" : ""}`, s.finalAction);
    this.emit(s, "action_gateway", "action_executed", `Executed ${s.finalAction.type} on behalf of ${reviewer}`);
    return s;
  }

  events(runId: string): AuditEvent[] { return this.repo.getEvents(runId); }

  // ---------------------------------------------------------------------------

  private async invoke<I, O>(s: WorkflowState, agent: Agent<I, O>, input: I, fault?: FaultInjection): Promise<void> {
    const run = s.agents[agent.name] as AgentRun<unknown>;
    run.status = "running";
    const started = Date.now();
    const ctx: AgentContext = {
      now: this.cfg.now?.() ?? new Date(),
      log: (message, data) => this.emit(s, agent.name, "agent_log", message, data),
    };
    this.emit(s, "supervisor", "handoff", `Hand-off to ${agent.name}: ${agent.goal}`, { consumes: agent.consumes });

    for (let attempt = 1; attempt <= this.cfg.maxAttempts; attempt++) {
      run.attempts = attempt;
      try {
        const raw = await this.withTimeout(this.execute(agent, input, ctx, fault, attempt));
        const parsed = agent.outputSchema.safeParse(raw);
        if (!parsed.success) throw new Error(`Output failed ${agent.produces} contract: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
        run.output = parsed.data;
        run.status = "succeeded";
        run.error = undefined;
        run.durationMs = Date.now() - started;
        this.emit(s, agent.name, "agent_succeeded", `${agent.name} completed on attempt ${attempt}`, parsed.data);
        this.save(s);
        return;
      } catch (err) {
        const msg = err instanceof AgentTimeout ? `timed out after ${this.cfg.agentTimeoutMs}ms` : (err as Error).message;
        run.error = msg;
        const willRetry = attempt < this.cfg.maxAttempts;
        this.emit(s, agent.name, "agent_attempt_failed", `Attempt ${attempt} failed: ${msg}${willRetry ? " - retrying" : ""}`);
        if (willRetry) await new Promise((r) => setTimeout(r, this.cfg.backoffMs * attempt));
      }
    }
    run.status = "failed";
    run.durationMs = Date.now() - started;
    this.emit(s, "supervisor", "agent_failed", `${agent.name} failed after ${this.cfg.maxAttempts} attempts - continuing with degraded information`);
    this.save(s);
  }

  private async execute<I, O>(agent: Agent<I, O>, input: I, ctx: AgentContext, fault: FaultInjection | undefined, attempt: number): Promise<unknown> {
    if (fault?.agent === agent.name) {
      if (fault.mode === "permanent") throw new Error("Simulated permanent failure (e.g. downstream service unavailable)");
      if (fault.mode === "transient" && attempt === 1) throw new Error("Simulated transient failure (e.g. network timeout)");
      if (fault.mode === "malformed_output") return { unexpected: "shape" };
    }
    return agent.run(input, ctx);
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout;
    return Promise.race([
      p.finally(() => clearTimeout(timer)),
      new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new AgentTimeout()), this.cfg.agentTimeoutMs); }),
    ]);
  }

  private skip(s: WorkflowState, name: AgentName, reason: string) {
    s.agents[name].status = "skipped";
    s.agents[name].skippedReason = reason;
    this.emit(s, "supervisor", "agent_skipped", `${name} skipped: ${reason}`);
  }

  private emit(s: WorkflowState, actor: EventActor, type: string, message: string, data?: unknown) {
    s.updatedAt = new Date().toISOString();
    this.repo.appendEvent(s.runId, { at: s.updatedAt, actor, type, message, data });
  }

  private save(s: WorkflowState) { this.repo.saveRun(s); }
}
