import type { ZodType } from "zod";
import type { AgentName } from "../domain/contracts.js";

export interface AgentContext {
  /** Injected clock so date-based checks are deterministic in tests. */
  now: Date;
  /** Writes to the run's audit trail. */
  log: (message: string, data?: unknown) => void;
}

/**
 * An agent is more than a function: it has a declared role, goal, typed input,
 * and an output schema the supervisor enforces before any hand-off.
 */
export interface Agent<I, O> {
  readonly name: AgentName;
  readonly role: string;
  readonly goal: string;
  readonly consumes: string;
  readonly produces: string;
  readonly outputSchema: ZodType<O>;
  run(input: I, ctx: AgentContext): Promise<O>;
}

export const daysBetween = (a: Date, b: Date) => Math.floor((a.getTime() - b.getTime()) / 86_400_000);
