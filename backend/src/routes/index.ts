import { Router } from 'express';
import { authRouter } from './auth.routes.js';
import { billingRouter } from './billing.routes.js';
import { categoryRouter } from './category.routes.js';
import { commandCenterRouter } from './command-center.routes.js';
import { copilotRouter } from './copilot.routes.js';
import { healthRouter } from './health.routes.js';
import { kitchenRouter } from './kitchen.routes.js';
import { menuRouter } from './menu.routes.js';
import { notificationRouter } from './notification.routes.js';
import { orderRouter } from './order.routes.js';
import { orderFlowRouter } from './order-flow.routes.js';
import { paymentRouter } from './payment.routes.js';
import { pressureRouter } from './pressure.routes.js';
import { reportRouter } from './report.routes.js';
import { syncRouter } from './sync.routes.js';
import { tableRouter } from './table.routes.js';
import { userRouter } from './user.routes.js';

/** Central API router — every versioned module registers here. Mounted at /api/v1. */
import { reservationRouter } from './reservation.routes.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/users', userRouter);
apiRouter.use('/menu', menuRouter);
apiRouter.use('/categories', categoryRouter);
apiRouter.use('/tables', tableRouter);
// Billing registers the nested legacy path /orders/:orderId/bill and payments
// /orders/:orderId/pay first; the order router below defines neither nested
// path, so the mount order is explicit rather than coincidental. Novelty 3
// flow routes (/orders/flow/*) mount before the order router for the same
// reason — GET /orders/:orderId must never capture the static /flow prefix.
apiRouter.use('/orders', billingRouter);
apiRouter.use('/orders', paymentRouter);
apiRouter.use('/orders', orderFlowRouter);
apiRouter.use('/orders', orderRouter);
apiRouter.use('/kitchen', kitchenRouter);
apiRouter.use('/reports', reportRouter);
apiRouter.use('/notifications', notificationRouter);
// Novelty 9 (Queue Pressure Index) is mounted before Novelty 10 (Command
// Center) because the Command Center snapshot consumes the pressure service.
apiRouter.use('/pressure', pressureRouter);
apiRouter.use('/command-center', commandCenterRouter);
// Novelty 7 (Operations Copilot) — read-only, its own rate limit, never a
// route under /orders or /tables because it must never shadow an ID capture.
apiRouter.use('/copilot', copilotRouter);
// Novelty 8 (Offline Sync) — claims client idempotency keys per operation.
apiRouter.use('/sync', syncRouter);
apiRouter.use('/reservations', reservationRouter);
