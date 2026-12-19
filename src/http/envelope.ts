/** The four error codes the contract allows, and the single way tools signal failure. */
export type ErrorCode = "forbidden" | "not_found" | "invalid_request" | "needs_clarification";

export type Ok<T> = { ok: true; data: T };
export type Fail = { ok: false; error: { code: ErrorCode; message: string } };
export type Envelope<T = unknown> = Ok<T> | Fail;

/** Thrown by tools and policies; the dispatcher turns it into an `ok:false` envelope. */
export class ToolError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ToolError";
  }
}

export const ok = <T>(data: T): Ok<T> => ({ ok: true, data });
export const fail = (code: ErrorCode, message: string): Fail => ({
  ok: false,
  error: { code, message },
});
