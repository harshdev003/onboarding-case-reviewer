import cors from "cors";
import express, { type Express } from "express";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { OnboardingCaseSchema } from "./domain/case.js";
import { Repository } from "./db/repository.js";
import type { Reasoner } from "./llm/reasoner.js";
import { Supervisor, type SupervisorConfig } from "./orchestrator/supervisor.js";
import { apiRouter, errorHandler } from "./routes/api.js";

export interface AppOptions {
  db: DatabaseSync; clientOrigin: string; samplesDir: string;
  supervisor: SupervisorConfig; reasoner: Reasoner | null;
}

export function loadSampleCases(repo: Repository, dir: string): void {
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    repo.upsertCase(OnboardingCaseSchema.parse(JSON.parse(readFileSync(join(dir, f), "utf8"))), "sample");
  }
}

export function createApp(o: AppOptions): { app: Express; supervisor: Supervisor; repo: Repository } {
  const repo = new Repository(o.db);
  loadSampleCases(repo, o.samplesDir);
  const supervisor = new Supervisor(repo, o.supervisor, o.reasoner);
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({ origin: o.clientOrigin }));
  app.use(express.json({ limit: "100kb" }));
  app.use((_req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("X-Frame-Options", "DENY"); next(); });
  app.use("/api", apiRouter(repo, supervisor));
  app.use((_req, res) => res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "Route not found" } }));
  app.use(errorHandler);
  return { app, supervisor, repo };
}
