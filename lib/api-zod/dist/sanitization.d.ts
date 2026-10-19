/**
 * Shared sanitization / refusal detection used by both the API server (retry
 * logic) and the frontend (fallback-quip gate).  A single source of truth so
 * adding a new refusal pattern covers both sides automatically.
 *
 * Catches:
 * - empty / whitespace-only output
 * - asterisk-censored words ("f***", "s**t", "****")
 * - apology / refusal boilerplate ("I'm sorry, but I can't...", "As an AI…")
 */
export declare function isSanitizedQuip(text: string): boolean;
//# sourceMappingURL=sanitization.d.ts.map