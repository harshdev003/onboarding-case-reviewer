# Multi-Agent Onboarding Case Reviewer

Specialised AI agents review a **synthetic** bank onboarding case, a **supervisor** coordinates them, and a separate **action gateway** decides whether anything actually happens, automatically or only after a human approves.

```
                  ┌───────────────────────────┐
case ──► Supervisor ─┬─► Document Completeness ─┐ (stage 1, parallel)
                     └─► Risk Indicator ────────┤
                                                ▼
                         Identity Consistency  (stage 2, needs completeness output)
                                                ▼
                         Recommendation        (stage 3, gets all outputs + list of failed agents)
                                                ▼
                         Action Gateway ──► auto-execute  OR  escalate to human ──► human decision ──► execute
                         (policy + autonomy mode)                                     
          every step ──► append-only audit trail (events table)
```

## Quick start

Requires **Node.js 22.13+** (uses the built-in `node:sqlite`).

```bash
npm install
cp .env.example .env    # optional, defaults work
npm run dev             # API on :4200, UI on http://localhost:5175
npm test                # 14 workflow / failure / policy tests
```

Pick a case, choose an autonomy mode, optionally simulate a failure, and click **Run review**. To use an LLM for the recommendation step, set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`.

## Agent responsibilities

Each agent declares a **role, goal, input type and output schema** (`server/src/agents/*`). The supervisor checks every output against its zod schema **before** handing it to the next agent.

| Agent | Goal | Input → Output | Key logic |
|---|---|---|---|
| **Document Completeness** | Every required document is present, in date and usable | `OnboardingCase` → `CompletenessOutput` | Requirements per customer type (individual / business); expired documents; proof of address must be < 90 days old; lists the **usable** documents |
| **Identity Consistency** | Name, DOB, PAN and address agree across documents | `OnboardingCase + CompletenessOutput` → `IdentityOutput` | Only trusts documents that completeness marked usable; name matching tells variants (initials) apart from spelling differences and different names; DOB, PAN format and match, address; match score |
| **Risk Indicator** | Score money-laundering and sanctions risk | `OnboardingCase` → `RiskOutput` | Weighted factors: sanctions (prohibited), PEP, adverse media, high-risk jurisdiction, cash-intensive business, activity much higher than income |
| **Recommendation** | One decision with an explanation | `Completeness + Identity + Risk + failedAgents` → `RecommendationOutput` | Deterministic policy sets a **floor**. An optional LLM may propose a decision, but it can only be **stricter**, never looser (overrides are recorded) |

## Workflow and orchestration (`server/src/orchestrator/supervisor.ts`)

- **State management:** a typed `WorkflowState` (status `running → awaiting_human_review | completed | failed`, current stage, a record per agent with status, attempts, output, error and duration), saved after every step.
- **Controlled hand-offs:** the supervisor alone builds each agent's input from earlier *validated* outputs, and logs a `handoff` event.
- **Failure and retry:** each agent gets `AGENT_MAX_ATTEMPTS` tries with a timeout (`AGENT_TIMEOUT_MS`) and backoff. Output that breaks its contract counts as a failed attempt. If an agent fails permanently, the workflow **continues in degraded mode**: the recommendation agent is told which agents failed and must refer, and auto-approval is blocked.
- **Termination conditions:** normal completion; **early stop** on a sanctions match (identity is skipped because it can't change the outcome); a dependency failure skips the dependent agent; a hard limit on agent invocations; any unexpected error → `failed` with a reason (never a silent pass).
- **Autonomy modes:**
  1. `human_approval_required`: every case waits for a person.
  2. `exception_only`: only a **clean approval** (approve, confidence ≥ `AUTO_APPROVE_MIN_CONFIDENCE`, no agent failures, no policy override) runs automatically. Rejects, refers, low confidence or any failure are escalated, and the reasons are listed.
- **Recommendations are kept apart from actions:** agents never perform actions. `ActionGateway` is the only component that maps a decision to an action (`open_account`, `decline_application`, `route_to_manual_review`). It enforces the autonomy policy, refuses decisions on runs that are not waiting for review, and records who acted and whether they overrode the AI.
- **Auditability:** an append-only `events` table covers start, hand-offs, agent logs, attempts, retries, skips, escalations, human decisions and executed actions. The UI shows it as the execution trace.

## Synthetic cases (`samples/`)

| Case | Scenario | Expected outcome |
|---|---|---|
| case-001 | Clean salaried individual | **Approve.** Auto-executed in exception-only mode |
| case-002 | SME director: passport expired, GST certificate and board resolution missing | **Refer** |
| case-003 | DOB mismatch on PAN, name spelling variants, address differs | **Refer** |
| case-004 | Sanctions match | **Reject.** Early stop; never automated |
| case-005 | PEP + cash-intensive business + activity much higher than income | **Refer** (enhanced due diligence) |

New cases can be uploaded as JSON in the UI (`POST /api/cases`). They are fully schema-validated.

**Failure simulation:** choose any agent and a failure type: *transient* (the retry succeeds), *permanent*, or *malformed output* (rejected by the contract).

## API

```
GET  /api/agents                      agent roster (role, goal, input, output)
GET  /api/cases       POST /api/cases (upload a case, zod-validated)
POST /api/runs        { caseId, mode, fault? } → { state, events }
GET  /api/runs/:id    → { state, events }
POST /api/runs/:id/decision  { decision, reviewer, comment? }   409 if no decision is pending
```

## Assumptions

- Screening results (sanctions, PEP, adverse media) arrive as flags on the case; real screening would be a tool the risk agent calls.
- Agents run in milliseconds, so a run is processed in one request; production would use a job queue (see below).
- Document *contents* are provided as structured fields (Round 2 covers extracting them from files).
- Indian KYC context: PAN, GST, day-first dates.

## Completed functionality

- 4 agents with explicit roles, typed contracts, and runtime-checked outputs
- A supervisor with parallel and sequential stages, dependency handling, retries, timeouts, early termination and a budget guard
- 2 autonomy modes and a policy-enforcing action gateway
- A human review step with approve, reject or refer, a comment, and override tracking
- Graceful degradation for transient, permanent and malformed-output failures
- A full execution trace, agent findings and the final outcome in the UI
- 14 automated tests covering every path above, including "an LLM proposing *approve* on a sanctions case is overridden"

## Known limitations

- Runs are synchronous (no background queue or live streaming of progress).
- There is no authentication; the reviewer name is free text.
- The agents' reasoning is rule-based by default; only the Recommendation agent has an LLM option.
- Workflow state is stored as JSON per run (fine at this scale; production would normalise it).

## Security considerations

- Synthetic data only. Uploaded cases are schema-validated with size limits, and IDs are restricted to a safe pattern.
- **The AI cannot take actions.** Policy gives a floor the LLM cannot go below, and the gateway enforces the autonomy rules on the server side (the UI can't bypass them).
- The audit trail is append-only. Human overrides are recorded explicitly.
- Parameterised SQL, JSON body limit, CORS limited to the client origin, `nosniff` / frame-deny headers, and no stack traces in responses.
- In LLM mode, only structured findings are sent (no raw documents). In production, PII would be minimised or masked first.

## Productionising

- Run workflows on a durable engine (Temporal or AWS Step Functions), or a queue with idempotent steps, so runs survive restarts and long human waits; stream progress to the UI over SSE.
- Make screening a real tool call (sanctions/PEP API); add document extraction (Round 2) as an upstream agent.
- SSO plus role-based access (maker-checker: the reviewer can't be the case creator; high-risk approvals need two people); a tamper-evident audit log (hash chain / WORM storage).
- Version policies and prompts, and record those versions on every run; build an evaluation set of labelled cases; add observability (OpenTelemetry traces per agent, metrics on retries, escalations and overrides).

## Increasing autonomy safely over time

1. **Shadow mode (now):** agents recommend and humans decide everything; measure agreement per decision type.
2. **Exception-only for the safest segment:** auto-approve only clean, low-risk retail cases above a confidence threshold; sample and audit a percentage of the automated decisions.
3. **Widen gradually, based on data:** lower thresholds or add segments only when the measured false-approve rate stays below an agreed limit; track overrides as the main quality signal.
4. **Keep hard limits permanently:** sanctions, PEP and high-risk cases always go to a human; a kill switch returns everything to human approval; policy changes need sign-off and are versioned.
5. **Monitor continuously:** drift alerts on escalation and override rates; periodic independent model and policy review.

## AI tools used & personal decisions

- **AI tools used:** Claude Code (Anthropic) was used to scaffold and write code.
- **Decisions made personally:** _fill in before submitting_. For example: the stage plan (parallel completeness and risk, identity depending on usable documents), the "policy floor" so the LLM can only be stricter, a separate action gateway, degrading to "refer" when an agent fails, early termination on sanctions, and auto-approving only clean, high-confidence approvals.
