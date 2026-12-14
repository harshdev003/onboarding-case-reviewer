import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { OnboardingCaseSchema } from "../domain/case.js";
import { DecisionSchema } from "../domain/contracts.js";
import type { Repository } from "../db/repository.js";
import { AppError } from "../errors.js";
import { PolicyViolation } from "../orchestrator/actionGateway.js";
import type { Supervisor } from "../orchestrator/supervisor.js";

const RunBody = z.object({
  caseId: z.string().min(1).max(40),
  mode: z.enum(["human_approval_required", "exception_only"]),
  fault: z.object({
    agent: z.enum(["document_completeness", "identity_consistency", "risk_indicator", "recommendation"]),
    mode: z.enum(["transient", "permanent", "malformed_output"]),
  }).optional(),
});

const DecisionBody = z.object({
  decision: DecisionSchema,
  reviewer: z.string().trim().min(2).max(60),
  comment: z.string().trim().max(1000).optional(),
});

type Handler = (req: Request, res: Response) => unknown | Promise<unknown>;
const wrap = (h: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try { await h(req, res); } catch (e) { next(e); }
};
const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ ok: true, data });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new AppError("VALIDATION_ERROR", `${i?.path.join(".") || "body"}: ${i?.message}`);
  }
  return r.data;
}

export function apiRouter(repo: Repository, supervisor: Supervisor): Router {
  const r = Router();

  r.get("/health", (_req, res) => ok(res, { status: "up" }));
  r.get("/agents", (_req, res) => ok(res, supervisor.describeAgents()));

  r.get("/cases", (_req, res) => ok(res, repo.listCases()));

  /** Create or upload a synthetic case (JSON). Fully schema-validated. */
  r.post("/cases", wrap((req, res) => {
    const c = parse(OnboardingCaseSchema, req.body);
    repo.upsertCase(c, "uploaded");
    ok(res, { id: c.id }, 201);
  }));

  r.post("/runs", wrap(async (req, res) => {
    const body = parse(RunBody, req.body);
    const rec = repo.getCase(body.caseId);
    if (!rec) throw new AppError("NOT_FOUND", `Case ${body.caseId} not found`, 404);
    const state = await supervisor.run(rec.caseData, body.mode, body.fault);
    ok(res, { state, events: supervisor.events(state.runId) }, 201);
  }));

  r.get("/runs", (req, res) => ok(res, repo.listRuns(typeof req.query.caseId === "string" ? req.query.caseId : undefined)));

  r.get("/runs/:id", wrap((req, res) => {
    const state = repo.getRun(req.params.id!);
    if (!state) throw new AppError("NOT_FOUND", "Run not found", 404);
    ok(res, { state, events: supervisor.events(state.runId) });
  }));

  r.post("/runs/:id/decision", wrap((req, res) => {
    const body = parse(DecisionBody, req.body);
    if (!repo.getRun(req.params.id!)) throw new AppError("NOT_FOUND", "Run not found", 404);
    const state = supervisor.decide(req.params.id!, body.decision, body.reviewer, body.comment);
    ok(res, { state, events: supervisor.events(state.runId) });
  }));

  return r;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.status).json({ ok: false, error: { code: err.code, message: err.message } });
  } else if (err instanceof PolicyViolation) {
    res.status(409).json({ ok: false, error: { code: "POLICY_VIOLATION", message: err.message } });
  } else if (err instanceof SyntaxError) {
    res.status(400).json({ ok: false, error: { code: "VALIDATION_ERROR", message: "Malformed JSON body" } });
  } else {
    console.error("[unhandled]", err);
    res.status(500).json({ ok: false, error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." } });
  }
}
