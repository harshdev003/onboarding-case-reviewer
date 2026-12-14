import { z } from "zod";
import { DocumentTypeSchema } from "./case.js";

/**
 * Typed contracts between agents. Each agent's output is validated against its schema
 * by the supervisor before it is handed to the next agent. Malformed output = failed attempt.
 */
export const FindingSchema = z.object({
  code: z.string(),
  severity: z.enum(["info", "low", "medium", "high", "critical"]),
  message: z.string(),
  evidence: z.string().optional(),
});
export type Finding = z.infer<typeof FindingSchema>;

export const CompletenessOutputSchema = z.object({
  status: z.enum(["complete", "incomplete"]),
  requiredDocuments: z.array(DocumentTypeSchema),
  missingDocuments: z.array(DocumentTypeSchema),
  expiredDocuments: z.array(DocumentTypeSchema),
  usableDocuments: z.array(DocumentTypeSchema),
  findings: z.array(FindingSchema),
});
export type CompletenessOutput = z.infer<typeof CompletenessOutputSchema>;

export const IdentityOutputSchema = z.object({
  status: z.enum(["consistent", "minor_discrepancies", "inconsistent", "insufficient_evidence"]),
  matchScore: z.number().min(0).max(1),
  checksPerformed: z.array(z.string()),
  findings: z.array(FindingSchema),
});
export type IdentityOutput = z.infer<typeof IdentityOutputSchema>;

export const RiskOutputSchema = z.object({
  riskScore: z.number().min(0).max(100),
  riskLevel: z.enum(["low", "medium", "high", "prohibited"]),
  factors: z.array(z.object({ factor: z.string(), weight: z.number(), detail: z.string() })),
  findings: z.array(FindingSchema),
});
export type RiskOutput = z.infer<typeof RiskOutputSchema>;

export const DecisionSchema = z.enum(["approve", "reject", "refer"]);
export type Decision = z.infer<typeof DecisionSchema>;

export const RecommendationOutputSchema = z.object({
  decision: DecisionSchema,
  confidence: z.number().min(0).max(1),
  rationale: z.array(z.string()).min(1),
  policyOverrides: z.array(z.string()),
  reasoning: z.enum(["rules", "llm", "rules-fallback"]),
});
export type RecommendationOutput = z.infer<typeof RecommendationOutputSchema>;

export interface RecommendationInput {
  completeness: CompletenessOutput | null;
  identity: IdentityOutput | null;
  risk: RiskOutput | null;
  failedAgents: string[];
}

export type AgentName = "document_completeness" | "identity_consistency" | "risk_indicator" | "recommendation";
