import { http } from './client';
import type { RestaurantTable } from './types';

export interface Reservation {
  id: number;
  tableNumber: number;
  guestName: string;
  guests: number;
  startsAt: string;
}

export const listReservations = () => http.get<Reservation[]>('/reservations');
export const availability = (startsAt: string) =>
  http.get<RestaurantTable[]>(`/reservations/availability?startsAt=${encodeURIComponent(startsAt)}`);
export const createReservation = (input: Omit<Reservation, 'id'>) => http.post<Reservation>('/reservations', input);
