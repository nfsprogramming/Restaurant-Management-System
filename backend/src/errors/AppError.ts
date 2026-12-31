export interface ValidationIssue {
  path: string;
  message: string;
}

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ValidationError extends AppError {
  readonly details?: ValidationIssue[];

  constructor(message = 'Validation failed', details?: ValidationIssue[]) {
    super(400, 'VALIDATION_ERROR', message);
    this.name = 'ValidationError';
    this.details = details;
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource') {
    super(404, 'NOT_FOUND', `${resource} not found`);
    this.name = 'NotFoundError';
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(401, 'UNAUTHORIZED', message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Insufficient role') {
    super(403, 'FORBIDDEN', message);
    this.name = 'ForbiddenError';
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource already exists') {
    super(409, 'CONFLICT', message);
    this.name = 'ConflictError';
  }
}

/** Java: "Invalid or unavailable table." — a table exists but is not AVAILABLE. */
export class TableUnavailableError extends AppError {
  constructor(message = 'Invalid or unavailable table.') {
    super(409, 'TABLE_UNAVAILABLE', message);
    this.name = 'TableUnavailableError';
  }
}

/**
 * Order status moved outside the documented lifecycle (docs 07/15 state machine).
 * The legacy API accepted any status string; this migration enforces the product rule.
 */
export class OrderStatusTransitionError extends AppError {
  constructor(from: string, to: string) {
    super(409, 'INVALID_ORDER_STATUS_TRANSITION', `Cannot change order status from ${from} to ${to}.`);
    this.name = 'OrderStatusTransitionError';
  }
}

/**
 * Legacy POST /orders/:orderId/pay failure — routes.ts:156-158 returns HTTP 400
 * with the exact message 'Invalid order or already paid' for BOTH an unknown
 * order and an already-COMPLETED order (one shared branch). Doc 14 line 53
 * tells the frontend to toast this message verbatim and refetch.
 */
export class PaymentNotAllowedError extends AppError {
  constructor() {
    super(400, 'PAYMENT_NOT_ALLOWED', 'Invalid order or already paid');
    this.name = 'PaymentNotAllowedError';
  }
}

/**
 * Novelty 2 — the prediction endpoint could not compute its result (current
 * kitchen state is unreadable). Per docs/novelty-2 requirement "never show
 * fake predictions as a fallback": the API fails honestly with 503 and the
 * frontend keeps pointing operators at the (still working) kitchen board.
 */
export class PredictionUnavailableError extends AppError {
  constructor(message = 'Kitchen load prediction is currently unavailable') {
    super(503, 'PREDICTION_UNAVAILABLE', message);
    this.name = 'PredictionUnavailableError';
  }
}

/**
 * Novelty 3 — the order-flow endpoints could not compute their result (live
 * order state unreadable). The API fails honestly with 503; the frontend
 * keeps pointing operators at the still-working kitchen board.
 */
export class FlowUnavailableError extends AppError {
  constructor(message = 'Order flow intelligence is currently unavailable') {
    super(503, 'FLOW_UNAVAILABLE', message);
    this.name = 'FlowUnavailableError';
  }
}
