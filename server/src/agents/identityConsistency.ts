import type { OnboardingCase } from "../domain/case.js";
import { IdentityOutputSchema, type CompletenessOutput, type Finding, type IdentityOutput } from "../domain/contracts.js";
import type { Agent, AgentContext } from "./agent.js";

export interface IdentityInput { caseData: OnboardingCase; completeness: CompletenessOutput }

const PERSONAL_DOCS = new Set(["passport", "pan_card", "aadhaar_masked"]);
const PAN_FORMAT = /^[A-Z]{5}\d{4}[A-Z]$/;

const tokens = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length]![b.length]!;
}

/** "exact" | "variant" (initials / middle name) | "spelling" (1-char differences) | "different". */
export function compareNames(a: string, b: string): "exact" | "variant" | "spelling" | "different" {
  const ta = tokens(a), tb = tokens(b);
  if (ta.join(" ") === tb.join(" ")) return "exact";
  const [first1, last1, first2, last2] = [ta[0], ta.at(-1), tb[0], tb.at(-1)];
  if (!first1 || !first2 || !last1 || !last2) return "different";
  if (first1 === first2 && last1 === last2) return "variant";
  if (editDistance(first1, first2) <= 1 && editDistance(last1, last2) <= 1) return "spelling";
  return "different";
}

export class IdentityConsistencyAgent implements Agent<IdentityInput, IdentityOutput> {
  readonly name = "identity_consistency" as const;
  readonly role = "Identity verification analyst";
  readonly goal = "Confirm the applicant's name, date of birth, PAN and address agree across all usable documents.";
  readonly consumes = "OnboardingCase + CompletenessOutput (only usable documents are trusted)";
  readonly produces = "IdentityOutput";
  readonly outputSchema = IdentityOutputSchema;

  async run({ caseData: c, completeness }: IdentityInput, ctx: AgentContext): Promise<IdentityOutput> {
    const usable = new Set(completeness.usableDocuments);
    const docs = c.documents.filter((d) => usable.has(d.type));
    const personal = docs.filter((d) => PERSONAL_DOCS.has(d.type));
    const findings: Finding[] = [];
    const checks: string[] = [];
    let penalty = 0;

    if (!personal.length) {
      ctx.log("No usable personal identity document - cannot verify identity");
      return {
        status: "insufficient_evidence", matchScore: 0, checksPerformed: [],
        findings: [{ code: "NO_USABLE_ID", severity: "high", message: "No valid identity document available to verify against" }],
      };
    }

    for (const d of personal) {
      checks.push(`name:${d.type}`);
      const r = compareNames(c.customer.fullName, d.nameOnDocument);
      if (r === "variant") { penalty += 0.05; findings.push({ code: "NAME_VARIANT", severity: "low", message: `Name on ${d.type} uses a different form: "${d.nameOnDocument}" vs "${c.customer.fullName}"` }); }
      if (r === "spelling") { penalty += 0.2; findings.push({ code: "NAME_SPELLING", severity: "medium", message: `Name spelling differs on ${d.type}: "${d.nameOnDocument}" vs "${c.customer.fullName}"` }); }
      if (r === "different") { penalty += 0.5; findings.push({ code: "NAME_MISMATCH", severity: "high", message: `Name on ${d.type} does not match: "${d.nameOnDocument}"` }); }

      if (d.dateOfBirth) {
        checks.push(`dob:${d.type}`);
        if (d.dateOfBirth !== c.customer.dateOfBirth) {
          penalty += 0.4;
          findings.push({ code: "DOB_MISMATCH", severity: "high", message: `Date of birth on ${d.type} (${d.dateOfBirth}) differs from application (${c.customer.dateOfBirth})` });
        }
      }
    }

    const panDoc = personal.find((d) => d.type === "pan_card");
    if (c.customer.pan) {
      checks.push("pan:format");
      if (!PAN_FORMAT.test(c.customer.pan)) { penalty += 0.3; findings.push({ code: "PAN_FORMAT", severity: "high", message: `PAN ${c.customer.pan} is not a valid format` }); }
      if (panDoc?.number) {
        checks.push("pan:match");
        if (panDoc.number !== c.customer.pan) { penalty += 0.4; findings.push({ code: "PAN_MISMATCH", severity: "high", message: "PAN on card differs from application" }); }
      }
    }

    if (c.customerType === "individual") {
      const proof = docs.find((d) => d.addressOnDocument && (d.type === "utility_bill" || d.type === "bank_statement"));
      if (proof?.addressOnDocument) {
        checks.push("address");
        const a = norm(proof.addressOnDocument);
        if (!a.includes(norm(c.address.postcode)) || !a.includes(norm(c.address.line1).slice(0, 12))) {
          penalty += 0.25;
          findings.push({ code: "ADDRESS_MISMATCH", severity: "medium", message: `Address on ${proof.type} ("${proof.addressOnDocument}") does not match application address` });
        }
      }
    }

    const score = Math.max(0, Math.round((1 - penalty) * 100) / 100);
    const worst = findings.some((f) => f.severity === "high") ? "inconsistent" : findings.some((f) => f.severity === "medium" || f.severity === "low") ? "minor_discrepancies" : "consistent";
    if (worst === "consistent") findings.push({ code: "IDENTITY_CONSISTENT", severity: "info", message: "Name, date of birth, PAN and address agree across documents" });
    ctx.log(`Ran ${checks.length} identity checks, score ${score}`);
    return { status: worst, matchScore: score, checksPerformed: checks, findings };
  }
}
