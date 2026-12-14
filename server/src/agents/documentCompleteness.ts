import type { DocumentType, OnboardingCase } from "../domain/case.js";
import { CompletenessOutputSchema, type CompletenessOutput, type Finding } from "../domain/contracts.js";
import { daysBetween, type Agent } from "./agent.js";

interface Requirement { label: string; anyOf: DocumentType[]; maxAgeDays?: number }

const INDIVIDUAL: Requirement[] = [
  { label: "Photo identity", anyOf: ["passport", "aadhaar_masked"] },
  { label: "Tax identity (PAN)", anyOf: ["pan_card"] },
  { label: "Proof of address (< 90 days)", anyOf: ["utility_bill", "bank_statement"], maxAgeDays: 90 },
];
const BUSINESS: Requirement[] = [
  ...INDIVIDUAL,
  { label: "Certificate of incorporation", anyOf: ["incorporation_certificate"] },
  { label: "GST registration", anyOf: ["gst_certificate"] },
  { label: "Board resolution authorising the account", anyOf: ["board_resolution"] },
];

export class DocumentCompletenessAgent implements Agent<OnboardingCase, CompletenessOutput> {
  readonly name = "document_completeness" as const;
  readonly role = "KYC documentation analyst";
  readonly goal = "Confirm every document required for this customer type is present, in date and usable.";
  readonly consumes = "OnboardingCase";
  readonly produces = "CompletenessOutput";
  readonly outputSchema = CompletenessOutputSchema;

  async run(c: OnboardingCase, ctx: { now: Date; log: (m: string) => void }): Promise<CompletenessOutput> {
    const reqs = c.customerType === "business" ? BUSINESS : INDIVIDUAL;
    const findings: Finding[] = [];
    const missing: DocumentType[] = [];
    const expired: DocumentType[] = [];
    const usable = new Set<DocumentType>();

    for (const doc of c.documents) {
      if (doc.expiryDate && new Date(doc.expiryDate) < ctx.now) {
        expired.push(doc.type);
        findings.push({ code: "DOC_EXPIRED", severity: "high", message: `${doc.type} expired on ${doc.expiryDate}`, evidence: doc.number });
      } else usable.add(doc.type);
    }

    for (const r of reqs) {
      const candidates = c.documents.filter((d) => r.anyOf.includes(d.type) && usable.has(d.type));
      const fresh = r.maxAgeDays
        ? candidates.filter((d) => d.issueDate && daysBetween(ctx.now, new Date(d.issueDate)) <= r.maxAgeDays!)
        : candidates;
      if (candidates.length && !fresh.length) {
        findings.push({ code: "DOC_STALE", severity: "medium", message: `${r.label}: document is older than ${r.maxAgeDays} days` });
        candidates.forEach((d) => usable.delete(d.type));
      }
      if (!fresh.length) {
        missing.push(r.anyOf[0]!);
        findings.push({ code: "DOC_MISSING", severity: "high", message: `Missing requirement: ${r.label}` });
      }
    }

    ctx.log(`Checked ${reqs.length} requirements against ${c.documents.length} documents`);
    if (!missing.length && !expired.length) findings.push({ code: "DOCS_COMPLETE", severity: "info", message: "All required documents present and valid" });

    return {
      status: missing.length ? "incomplete" : "complete",
      requiredDocuments: reqs.map((r) => r.anyOf[0]!),
      missingDocuments: [...new Set(missing)],
      expiredDocuments: expired,
      usableDocuments: [...usable],
      findings,
    };
  }
}
