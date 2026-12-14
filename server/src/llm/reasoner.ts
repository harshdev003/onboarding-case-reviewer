import { z } from "zod";
import { DecisionSchema, type Decision, type RecommendationInput } from "../domain/contracts.js";

export const LlmProposalSchema = z.object({
  decision: DecisionSchema,
  confidence: z.number().min(0).max(1),
  rationale: z.array(z.string().max(400)).min(1).max(8),
});
export type LlmProposal = z.infer<typeof LlmProposalSchema>;

/** Optional LLM step used by the Recommendation agent. Its output is only a proposal. */
export interface Reasoner {
  readonly name: "anthropic";
  propose(input: RecommendationInput): Promise<LlmProposal>;
}

export class AnthropicReasoner implements Reasoner {
  readonly name = "anthropic" as const;
  constructor(private readonly apiKey: string, private readonly model: string, private readonly timeoutMs = 20_000) {}

  async propose(input: RecommendationInput): Promise<LlmProposal> {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { "content-type": "application/json", "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 800,
        system: `You are the recommendation agent in a bank onboarding review. You receive structured findings from
three specialist agents. Recommend "approve", "reject" or "refer" (manual review) with a confidence 0-1 and short
rationale bullets that cite the findings. Be conservative: when in doubt, refer. Reply ONLY with JSON:
{"decision":"approve|reject|refer","confidence":0.0,"rationale":["..."]}`,
        messages: [{ role: "user", content: JSON.stringify(input) }],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic API ${res.status}`);
    const body = (await res.json()) as { content?: { type: string; text?: string }[] };
    const json = body.content?.find((c) => c.type === "text")?.text?.match(/\{[\s\S]*\}/)?.[0];
    if (!json) throw new Error("LLM returned no JSON");
    return LlmProposalSchema.parse(JSON.parse(json));
  }
}

export type { Decision };
