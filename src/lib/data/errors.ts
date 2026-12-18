// Typed error model mirroring the PRD recovery semantics:
// 401 expired, 403 denied, 409 stale/conflict, 422 invalid input.

export type ErrorKind =
  | "unauthorized" // 401
  | "forbidden" // 403
  | "conflict" // 409
  | "invalid" // 422
  | "not-found"; // 404

export interface FieldError {
  field: string;
  message: string;
}

export class AppError extends Error {
  kind: ErrorKind;
  code: string;
  fieldErrors?: FieldError[];

  constructor(kind: ErrorKind, code: string, message: string, fieldErrors?: FieldError[]) {
    super(message);
    this.name = "AppError";
    this.kind = kind;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }

  get httpStatus(): number {
    switch (this.kind) {
      case "unauthorized":
        return 401;
      case "forbidden":
        return 403;
      case "conflict":
        return 409;
      case "invalid":
        return 422;
      case "not-found":
        return 404;
    }
  }
}

export const unauthorized = (code = "SESSION_EXPIRED", message = "Session expired.") =>
  new AppError("unauthorized", code, message);

export const forbidden = (code = "ACCESS_DENIED", message = "Access denied.") =>
  new AppError("forbidden", code, message);

export const conflict = (code: string, message: string) =>
  new AppError("conflict", code, message);

export const invalid = (message: string, fieldErrors?: FieldError[], code = "INVALID_INPUT") =>
  new AppError("invalid", code, message, fieldErrors);

export const notFound = (code = "NOT_FOUND", message = "Not found.") =>
  new AppError("not-found", code, message);
