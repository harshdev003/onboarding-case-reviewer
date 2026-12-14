import { RecommendationOutputSchema, type Decision, type RecommendationInput, type RecommendationOutput } from "../domain/contracts.js";
import type { Reasoner } from "../llm/reasoner.js";
import type { Agent, AgentContext } from "./agent.js";

interface RuleVerdict { decision: Decision; confidence: number; rationale: string[]; floor: Decision | null }

const STRICTNESS: Record<Decision, number> = { approve: 0, refer: 1, reject: 2 };

/**
 * Deterministic policy. `floor` is the least-strict decision policy allows:
 * the LLM may be MORE cautious than policy, never less.
 */
export function applyPolicy(i: RecommendationInput): RuleVerdict {
  const r: string[] = [];
  if (i.risk?.riskLevel === "prohibited") {
    return { decision: "reject", confidence: 0.99, floor: "reject", rationale: ["Sanctions screening match - onboarding is prohibited by policy."] };
  }
  let decision: Decision = "approve";
  let confidence = 0.95;
  const refer = (why: string, conf: number) => { decision = "refer"; confidence = Math.min(confidence, conf); r.push(why); };

  if (i.failedAgents.length) refer(`Agent(s) failed to complete: ${i.failedAgents.join(", ")} - review cannot be relied on.`, 0.5);
  if (!i.completeness || i.completeness.status === "incomplete") {
    refer(`Documentation incomplete: missing ${i.completeness?.missingDocuments.join(", ") || "unknown"}${i.completeness?.expiredDocuments.length ? `; expired ${i.completeness.expiredDocuments.join(", ")}` : ""}.`, 0.6);
  }
  if (i.identity && (i.identity.status === "inconsistent" || i.identity.status === "insufficient_evidence")) {
    refer(`Identity could not be confirmed (match score ${i.identity.matchScore}): ${i.identity.findings.filter((f) => f.severity === "high").map((f) => f.message).join("; ") || i.identity.status}.`, 0.6);
  }
  if (i.risk?.riskLevel === "high") refer(`High financial-crime risk (score ${i.risk.riskScore}): ${i.risk.factors.map((f) => f.factor).join(", ")} - enhanced due diligence required.`, 0.7);

  if (decision === "approve") {
    if (i.identity?.status === "minor_discrepancies") { confidence = Math.min(confidence, 0.8); r.push(`Minor identity discrepancies noted (score ${i.identity.matchScore}).`); }
    if (i.risk?.riskLevel === "medium") { confidence = Math.min(confidence, 0.75); r.push(`Medium risk (score ${i.risk.riskScore}): ${i.risk.factors.map((f) => f.factor).join(", ")}.`); }
    r.unshift("All required documents are present and valid, identity is consistent, and no policy blockers were found.");
  }
  return { decision, confidence, rationale: r, floor: decision === "approve" ? null : decision };
}

export class RecommendationAgent implements Agent<RecommendationInput, RecommendationOutput> {
  readonly name = "recommendation" as const;
  readonly role = "Onboarding decision analyst";
  readonly goal = "Combine specialist findings into one recommendation (approve / reject / refer) with an explanation.";
  readonly consumes = "CompletenessOutput + IdentityOutput + RiskOutput (+ list of failed agents)";
  readonly produces = "RecommendationOutput";
  readonly outputSchema = RecommendationOutputSchema;

  constructor(private readonly reasoner: Reasoner | null = null) {}

  async run(input: RecommendationInput, ctx: AgentContext): Promise<RecommendationOutput> {
    const policy = applyPolicy(input);
    if (!this.reasoner) return { ...policy, policyOverrides: [], reasoning: "rules" };

    try {
      const p = await this.reasoner.propose(input);
      const overrides: string[] = [];
      let decision = p.decision;
      if (policy.floor && STRICTNESS[p.decision] < STRICTNESS[policy.floor]) {
        overrides.push(`LLM proposed "${p.decision}" but policy requires at least "${policy.floor}" - policy applied.`);
        decision = policy.floor;
      }
      if (!policy.floor && p.decision !== "approve") ctx.log(`LLM chose a more cautious "${p.decision}" than policy - accepted`);
      return {
        decision,
        confidence: overrides.length ? policy.confidence : Math.min(p.confidence, policy.confidence),
        rationale: [...p.rationale, ...(overrides.length ? policy.rationale : [])],
        policyOverrides: overrides,
        reasoning: "llm",
      };
    } catch (err) {
      ctx.log(`LLM reasoning unavailable (${(err as Error).message}) - using policy rules`);
      return { ...policy, policyOverrides: [], reasoning: "rules-fallback" };
    }
  }
}
