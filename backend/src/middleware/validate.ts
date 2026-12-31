import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { ValidationError, type ValidationIssue } from '../errors/AppError.js';

interface ValidationSchemas {
  body?: ZodType;
  params?: ZodType;
  /** Validated but not assigned back (Express 5 exposes query as a getter). */
  query?: ZodType;
}

function collect(schema: ZodType | undefined, value: unknown, location: string, issues: ValidationIssue[]): unknown {
  if (!schema) return value;
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    const path = issue.path.length > 0 ? `${location}.${issue.path.join('.')}` : location;
    issues.push({ path, message: issue.message });
  }
  return value;
}

/** Zod request validation. Failures become 400 VALIDATION_ERROR via the error handler. */
export const validate = (schemas: ValidationSchemas): RequestHandler => {
  return (req, _res, next) => {
    const issues: ValidationIssue[] = [];

    if (schemas.body) req.body = collect(schemas.body, req.body, 'body', issues);
    if (schemas.params) req.params = collect(schemas.params, req.params, 'params', issues) as typeof req.params;
    if (schemas.query) collect(schemas.query, req.query, 'query', issues);

    if (issues.length > 0) {
      next(new ValidationError('Validation failed', issues));
      return;
    }
    next();
  };
};
