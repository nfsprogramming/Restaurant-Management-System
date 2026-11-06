import { v4 as uuidv4 } from 'uuid';

export enum Role { ADMIN = 'ADMIN', STAFF = 'STAFF', CUSTOMER = 'CUSTOMER' }
export enum TableStatus { AVAILABLE = 'AVAILABLE', OCCUPIED = 'OCCUPIED', RESERVED = 'RESERVED' }
export enum OrderStatus { PENDING = 'PENDING', PREPARING = 'PREPARING', READY = 'READY', SERVED = 'SERVED', COMPLETED = 'COMPLETED', CANCELLED = 'CANCELLED' }
export enum PaymentMethod { CASH = 'CASH', UPI = 'UPI', CARD = 'CARD' }

export const users = [
  { id: 1, username: 'admin', password: 'admin123', role: Role.ADMIN },
  { id: 2, username: 'staff', password: 'staff123', role: Role.STAFF },
  { id: 3, username: 'NFS', password: 'Nifras@2007', role: Role.ADMIN },
  { id: 4, username: 'customer', password: 'customer123', role: Role.CUSTOMER }
];

export const menu = [
  { id: 101, name: 'Chicken Biriyani', category: 'Main Course', price: 180, available: true },
  { id: 102, name: 'Fried Rice', category: 'Main Course', price: 140, available: true },
  { id: 103, name: 'Paneer Butter Masala', category: 'Main Course', price: 160, available: true },
  { id: 104, name: 'Chicken 65', category: 'Starter', price: 150, available: true },
  { id: 105, name: 'French Fries', category: 'Starter', price: 100, available: true },
  { id: 106, name: 'Fresh Lime', category: 'Beverage', price: 60, available: true },
  { id: 107, name: 'Coke', category: 'Beverage', price: 50, available: true }
];

export const tables = [
  { tableNumber: 1, capacity: 2, status: TableStatus.AVAILABLE },
  { tableNumber: 2, capacity: 2, status: TableStatus.OCCUPIED },
  { tableNumber: 3, capacity: 4, status: TableStatus.AVAILABLE },
  { tableNumber: 4, capacity: 4, status: TableStatus.RESERVED },
  { tableNumber: 5, capacity: 4, status: TableStatus.AVAILABLE },
  { tableNumber: 6, capacity: 4, status: TableStatus.AVAILABLE },
  { tableNumber: 7, capacity: 6, status: TableStatus.AVAILABLE },
  { tableNumber: 8, capacity: 6, status: TableStatus.AVAILABLE },
  { tableNumber: 9, capacity: 6, status: TableStatus.AVAILABLE },
  { tableNumber: 10, capacity: 6, status: TableStatus.AVAILABLE }
];

export let orders: any[] = [];
export let payments: any[] = [];

// Helper functions for orders
let orderCounter = 1000;
export const generateOrderId = () => `ORD${++orderCounter}`;

let txnCounter = 10000;
export const generateTxnId = () => `TXN${++txnCounter}`;
