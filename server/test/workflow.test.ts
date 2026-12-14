import request from "supertest";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/db/database.js";
import type { LlmProposal, Reasoner } from "../src/llm/reasoner.js";
import type { WorkflowState } from "../src/domain/workflow.js";

const samplesDir = fileURLToPath(new URL("../../samples", import.meta.url));
const NOW = new Date("2026-12-14T00:00:00Z");

function make(reasoner: Reasoner | null = null) {
  return createApp({
    db: openDatabase(":memory:"), clientOrigin: "*", samplesDir, reasoner,
    supervisor: { maxAttempts: 2, agentTimeoutMs: 2000, backoffMs: 0, autoApproveMinConfidence: 0.85, maxAgentInvocations: 10, now: () => NOW },
  });
}

async function run(app: ReturnType<typeof make>["app"], caseId: string, mode = "exception_only", fault?: object) {
  const res = await request(app).post("/api/runs").send({ caseId, mode, fault });
  expect(res.status).toBe(201);
  return res.body.data as { state: WorkflowState; events: { type: string; actor: string }[] };
}

describe("multi-agent workflow", () => {
  it("auto-approves a clean case in exception-only mode, through the action gateway", async () => {
    const { state, events } = await run(make().app, "case-001");
    expect(state.agents.recommendation.output?.decision).toBe("approve");
    expect(state.status).toBe("completed");
    expect(state.finalAction).toMatchObject({ type: "open_account", executedBy: "system" });
    // Audit trail shows hand-offs to every agent and the executed action.
    expect(events.filter((e) => e.type === "handoff")).toHaveLength(4);
    expect(events.some((e) => e.actor === "action_gateway" && e.type === "action_executed")).toBe(true);
  });

  it("always waits for a human in approval-required mode, even for a clean case", async () => {
    const { state } = await run(make().app, "case-001", "human_approval_required");
    expect(state.status).toBe("awaiting_human_review");
    expect(state.finalAction).toBeNull();
  });

  it.each([
    ["case-002", "refer", /missing|expired/i],
    ["case-003", "refer", /identity/i],
    ["case-005", "refer", /high financial-crime risk/i],
  ])("refers %s for manual review with an explanation", async (caseId, decision, why) => {
    const { state } = await run(make().app, caseId);
    const rec = state.agents.recommendation.output!;
    expect(rec.decision).toBe(decision);
    expect(rec.rationale.join(" ")).toMatch(why);
    expect(state.status).toBe("awaiting_human_review");
  });

  it("terminates early and recommends reject on a sanctions match", async () => {
    const { state } = await run(make().app, "case-004");
    expect(state.agents.identity_consistency.status).toBe("skipped");
    expect(state.agents.recommendation.output?.decision).toBe("reject");
    expect(state.status).toBe("awaiting_human_review"); // rejections are never automated
  });

  it("retries a transient agent failure and succeeds", async () => {
    const { state, events } = await run(make().app, "case-001", "exception_only", { agent: "identity_consistency", mode: "transient" });
    expect(state.agents.identity_consistency).toMatchObject({ status: "succeeded", attempts: 2 });
    expect(events.some((e) => e.type === "agent_attempt_failed")).toBe(true);
    expect(state.status).toBe("completed");
  });

  it("degrades safely when an agent fails permanently: refer, never auto-approve", async () => {
    const { state } = await run(make().app, "case-001", "exception_only", { agent: "risk_indicator", mode: "permanent" });
    expect(state.agents.risk_indicator).toMatchObject({ status: "failed", attempts: 2 });
    expect(state.agents.recommendation.output?.decision).toBe("refer");
    expect(state.status).toBe("awaiting_human_review");
  });

  it("rejects malformed agent output via the typed contract", async () => {
    const { state } = await run(make().app, "case-001", "exception_only", { agent: "document_completeness", mode: "malformed_output" });
    expect(state.agents.document_completeness.status).toBe("failed");
    expect(state.agents.document_completeness.error).toMatch(/contract/);
    expect(state.agents.identity_consistency.status).toBe("skipped");
  });

  it("escalates to a human with no recommendation if the recommendation agent fails", async () => {
    const { state } = await run(make().app, "case-001", "exception_only", { agent: "recommendation", mode: "permanent" });
    expect(state.status).toBe("awaiting_human_review");
    expect(state.escalationReasons.join(" ")).toMatch(/No recommendation/);
  });
});

describe("human in the loop and action control", () => {
  it("records a human decision, including an override", async () => {
    const { app } = make();
    const { state } = await run(app, "case-003");
    const res = await request(app).post(`/api/runs/${state.runId}/decision`).send({ decision: "approve", reviewer: "A. Analyst", comment: "Name variants verified by phone" });
    expect(res.status).toBe(200);
    expect(res.body.data.state.finalAction).toMatchObject({ type: "open_account", executedBy: "human", overrodeRecommendation: true });
  });

  it("refuses a second decision once the run is completed", async () => {
    const { app } = make();
    const { state } = await run(app, "case-001");
    const res = await request(app).post(`/api/runs/${state.runId}/decision`).send({ decision: "reject", reviewer: "A. Analyst" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("POLICY_VIOLATION");
  });

  it("never lets the LLM loosen policy: an 'approve' proposal on a sanctions case is overridden", async () => {
    const reckless: Reasoner = { name: "anthropic", propose: async (): Promise<LlmProposal> => ({ decision: "approve", confidence: 0.99, rationale: ["Looks fine"] }) };
    const { state } = await run(make(reckless).app, "case-004");
    const rec = state.agents.recommendation.output!;
    expect(rec.decision).toBe("reject");
    expect(rec.policyOverrides[0]).toMatch(/policy requires/);
  });

  it("validates uploaded cases", async () => {
    const res = await request(make().app).post("/api/cases").send({ id: "bad id!", title: "x" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});
