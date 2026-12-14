import { z } from "zod";

/** A synthetic onboarding case. Validated with zod on every entry point (seed, upload, create). */
export const DocumentTypeSchema = z.enum([
  "passport", "pan_card", "aadhaar_masked", "utility_bill", "bank_statement",
  "incorporation_certificate", "gst_certificate", "board_resolution",
]);
export type DocumentType = z.infer<typeof DocumentTypeSchema>;

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const SupportingDocumentSchema = z.object({
  type: DocumentTypeSchema,
  nameOnDocument: z.string().min(1).max(120),
  number: z.string().max(40).optional(),
  dateOfBirth: IsoDate.optional(),
  addressOnDocument: z.string().max(200).optional(),
  issueDate: IsoDate.optional(),
  expiryDate: IsoDate.optional(),
});
export type SupportingDocument = z.infer<typeof SupportingDocumentSchema>;

export const OnboardingCaseSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{3,40}$/, "id may contain letters, numbers, - and _ only"),
  title: z.string().min(1).max(120),
  customerType: z.enum(["individual", "business"]),
  customer: z.object({
    fullName: z.string().min(1).max(120),
    dateOfBirth: IsoDate,
    nationality: z.string().length(2, "ISO-3166 alpha-2 country code"),
    pan: z.string().max(10).optional(),
    email: z.string().email(),
    phone: z.string().min(6).max(20),
  }),
  address: z.object({
    line1: z.string().min(1).max(200),
    city: z.string().min(1).max(80),
    postcode: z.string().min(3).max(12),
    country: z.string().length(2),
  }),
  employment: z.object({
    status: z.enum(["employed", "self_employed", "director", "unemployed", "retired"]),
    employerOrCompany: z.string().max(120).optional(),
    occupation: z.string().max(80).optional(),
    annualIncome: z.number().nonnegative(),
    companyRegistrationNumber: z.string().max(40).optional(),
    incorporationDate: IsoDate.optional(),
    industry: z.string().max(80).optional(),
  }),
  documents: z.array(SupportingDocumentSchema).max(20),
  riskIndicators: z.object({
    pep: z.boolean(),
    sanctionsMatch: z.boolean(),
    adverseMedia: z.boolean(),
    highRiskJurisdiction: z.boolean(),
    cashIntensiveBusiness: z.boolean(),
    expectedMonthlyVolume: z.number().nonnegative(),
  }),
});
export type OnboardingCase = z.infer<typeof OnboardingCaseSchema>;
