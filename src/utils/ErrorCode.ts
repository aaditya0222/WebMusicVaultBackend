export enum ErrorCode {
  // Auth
  GOOGLE_ACCOUNT = "GOOGLE_ACCOUNT",
  EMAIL_EXISTS = "EMAIL_EXISTS",
  TOKEN_EXPIRED = "TOKEN_EXPIRED",
  TOKEN_REVOKED = "TOKEN_REVOKED",
  VALIDATION_ERROR = "VALIDATION_ERROR",
  EMAIL_NOT_VERIFIED = "EMAIL_NOT_VERIFIED",

  // OTP
  OTP_NOT_FOUND = "OTP_NOT_FOUND",
  OTP_EXPIRED = "OTP_EXPIRED",

  // System
  MAINTENANCE_MODE = "MAINTENANCE_MODE",
  RATE_LIMITED = "RATE_LIMITED",
  SERVICE_UNAVAILABLE = "SERVICE_UNAVAILABLE",

  // Duplicate-request idempotency (double-tap races) — frontend treats this
  // code as "desired end-state already holds", silently accepting
  DUPLICATE_REQUEST = "DUPLICATE_REQUEST",
}
