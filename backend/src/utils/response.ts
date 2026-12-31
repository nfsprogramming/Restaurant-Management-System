import type { ValidationIssue } from '../errors/AppError.js';

export interface ApiSuccess<T> {
  success: true;
  data: T;
}

export interface ApiErrorBody {
  success: false;
  /** Top-level message: read by the existing frontend API client. */
  message: string;
  /** Structured error for programmatic handling. */
  error: { code: string; message: string };
  details?: ValidationIssue[];
}

export function successResponse<T>(data: T): ApiSuccess<T> {
  return { success: true, data };
}

export function errorResponse(code: string, message: string, details?: ValidationIssue[]): ApiErrorBody {
  return {
    success: false,
    message,
    error: { code, message },
    ...(details ? { details } : {}),
  };
}
