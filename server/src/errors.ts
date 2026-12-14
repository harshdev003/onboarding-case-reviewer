export type ErrorCode = "VALIDATION_ERROR" | "NOT_FOUND" | "POLICY_VIOLATION" | "INTERNAL_ERROR";

export class AppError extends Error {
  constructor(public readonly code: ErrorCode, message: string, public readonly status = 400) {
    super(message);
    this.name = "AppError";
  }
}
