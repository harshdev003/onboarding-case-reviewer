import type { AgentInfo, ApiResponse, AutonomyMode, CaseRecord, Decision, Fault, RunResult } from "./types";

async function call<T>(url: string, init?: RequestInit): Promise<ApiResponse<T>> {
  try {
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
    return (await res.json()) as ApiResponse<T>;
  } catch {
    return { ok: false, error: { code: "INTERNAL_ERROR", message: "Can't reach the server. Is the API running?" } };
  }
}

export const getCases = () => call<CaseRecord[]>("/api/cases");
export const getAgents = () => call<AgentInfo[]>("/api/agents");
export const uploadCase = (json: unknown) => call<{ id: string }>("/api/cases", { method: "POST", body: JSON.stringify(json) });
export const startRun = (caseId: string, mode: AutonomyMode, fault?: Fault) =>
  call<RunResult>("/api/runs", { method: "POST", body: JSON.stringify({ caseId, mode, fault }) });
export const decide = (runId: string, decision: Decision, reviewer: string, comment: string) =>
  call<RunResult>(`/api/runs/${runId}/decision`, { method: "POST", body: JSON.stringify({ decision, reviewer, comment: comment || undefined }) });
