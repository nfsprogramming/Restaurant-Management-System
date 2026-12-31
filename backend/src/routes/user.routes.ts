import { Router } from 'express';
import { createUserHandler, deleteUserHandler, getUserHandler, listUsersHandler, updateUserHandler } from '../controllers/user.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { idParamsSchema } from '../validators/common.validators.js';
import { createUserSchema, listUsersQuerySchema, updateUserSchema } from '../validators/user.validators.js';

/** User management: ADMIN only. Java has no user CRUD — Node addition. */
export const userRouter = Router();

userRouter.get('/', authenticate, authorize('ADMIN'), validate({ query: listUsersQuerySchema }), listUsersHandler);
userRouter.get('/:id', authenticate, authorize('ADMIN'), validate({ params: idParamsSchema }), getUserHandler);
userRouter.post('/', authenticate, authorize('ADMIN'), validate({ body: createUserSchema }), createUserHandler);
userRouter.patch(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  validate({ params: idParamsSchema, body: updateUserSchema }),
  updateUserHandler,
);
userRouter.delete('/:id', authenticate, authorize('ADMIN'), validate({ params: idParamsSchema }), deleteUserHandler);
