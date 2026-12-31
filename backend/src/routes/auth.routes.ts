import { Router } from 'express';
import { logoutHandler, loginHandler, meHandler } from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { loginRateLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { loginSchema } from '../validators/auth.validators.js';

export const authRouter = Router();

authRouter.post('/login', loginRateLimiter, validate({ body: loginSchema }), loginHandler);
authRouter.get('/me', authenticate, meHandler);
authRouter.post('/logout', authenticate, logoutHandler);
