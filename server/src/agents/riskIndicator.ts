import type { OnboardingCase } from "../domain/case.js";
import { RiskOutputSchema, type Finding, type RiskOutput } from "../domain/contracts.js";
import type { Agent, AgentContext } from "./agent.js";

export class RiskIndicatorAgent implements Agent<OnboardingCase, RiskOutput> {
  readonly name = "risk_indicator" as const;
  readonly role = "Financial crime risk analyst";
  readonly goal = "Score the customer's money-laundering and sanctions risk from screening and profile indicators.";
  readonly consumes = "OnboardingCase";
  readonly produces = "RiskOutput";
  readonly outputSchema = RiskOutputSchema;

  async run(c: OnboardingCase, ctx: AgentContext): Promise<RiskOutput> {
    const r = c.riskIndicators;
    const factors: RiskOutput["factors"] = [];
    const findings: Finding[] = [];
    const add = (factor: string, weight: number, detail: string, severity: Finding["severity"]) => {
      factors.push({ factor, weight, detail });
      findings.push({ code: factor.toUpperCase().replace(/\W+/g, "_"), severity, message: detail });
    };

    if (r.sanctionsMatch) add("Sanctions match", 100, "Customer matched a sanctions screening list", "critical");
    if (r.pep) add("Politically exposed person", 30, "Customer is a politically exposed person - enhanced due diligence required", "high");
    if (r.adverseMedia) add("Adverse media", 25, "Adverse media found in screening", "high");
    if (r.highRiskJurisdiction) add("High-risk jurisdiction", 20, `Nationality/connection to a high-risk jurisdiction (${c.customer.nationality})`, "medium");
    if (r.cashIntensiveBusiness) add("Cash-intensive business", 15, `Industry is cash intensive (${c.employment.industry ?? "unspecified"})`, "medium");

    const annualVolume = r.expectedMonthlyVolume * 12;
    const ratio = c.employment.annualIncome > 0 ? annualVolume / c.employment.annualIncome : Infinity;
    if (ratio > 10) add("Activity vs income", 15, `Expected annual activity is ${Number.isFinite(ratio) ? ratio.toFixed(1) + "x" : "far above"} declared income`, "medium");

    const score = Math.min(100, factors.reduce((s, f) => s + f.weight, 0));
    const level: RiskOutput["riskLevel"] = r.sanctionsMatch ? "prohibited" : score >= 50 ? "high" : score >= 25 ? "medium" : "low";
    if (!factors.length) findings.push({ code: "NO_RISK_FACTORS", severity: "info", message: "No risk indicators triggered" });
    ctx.log(`Risk score ${score} (${level}) from ${factors.length} factors`);
    return { riskScore: score, riskLevel: level, factors, findings };
  }
}
