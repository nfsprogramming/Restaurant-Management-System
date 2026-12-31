import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import * as service from '../services/reservation.service.js';

const future = z.iso
  .datetime()
  .transform((v) => new Date(v))
  .refine((d) => d.getTime() > Date.now() && d.getTime() < Date.now() + 60 * 86_400_000, 'must be within the next 60 days');
const createSchema = z.object({
  tableNumber: z.number().int().min(1).max(9999),
  guestName: z.string().trim().min(1).max(80),
  guests: z.number().int().min(1).max(50),
  startsAt: future,
});
const availabilitySchema = z.object({ startsAt: future });
const idSchema = z.object({ id: z.string().regex(/^\d{1,9}$/) });

export const reservationRouter = Router();
reservationRouter.use(authenticate);
reservationRouter.get('/', async (req, res) => {
  res.json(await service.listReservations(req.user!));
});
reservationRouter.get('/availability', validate({ query: availabilitySchema }), async (req, res) => {
  res.json(await service.availability(new Date(String(req.query.startsAt))));
});
reservationRouter.post('/', validate({ body: createSchema }), async (req, res) => {
  res.status(201).json(await service.createReservation(req.body as service.NewReservation, req.user!));
});
reservationRouter.delete('/:id', validate({ params: idSchema }), async (req, res) => {
  await service.cancelReservation(Number(req.params.id), req.user!);
  res.json({ success: true });
});
