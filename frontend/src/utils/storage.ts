// Local-only storage helpers. The backend has no order-ownership field, so
// customer history/tracking ids live in this browser only (documented limitation).

const CART_KEY = 'rms.cart.v2';
const MY_ORDERS_KEY = 'rms.myOrderIds';
const SIDEBAR_KEY = 'rms.sidebar.collapsed';

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJSON(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable — non fatal */
  }
}

export function readStored<T>(key: string, fallback: T): T {
  return readJSON(key, fallback);
}

export function writeStored(key: string, value: unknown): void {
  writeJSON(key, value);
}

export function removeStored(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export const CART_KEY_STORAGE = CART_KEY;
export const MY_ORDERS_KEY_STORAGE = MY_ORDERS_KEY;
export const SIDEBAR_KEY_STORAGE = SIDEBAR_KEY;

export const myOrdersStorage = {
  read: (): string[] => readJSON<string[]>(MY_ORDERS_KEY, []),
  add: (orderId: string) => {
    const current = readJSON<string[]>(MY_ORDERS_KEY, []);
    if (!current.includes(orderId)) writeJSON(MY_ORDERS_KEY, [orderId, ...current].slice(0, 50));
  },
  remove: (orderId: string) =>
    writeJSON(MY_ORDERS_KEY, readJSON<string[]>(MY_ORDERS_KEY, []).filter((id) => id !== orderId)),
  clear: () => removeStored(MY_ORDERS_KEY),
};

export const sidebarStorage = {
  read: (): boolean => readJSON<boolean>(SIDEBAR_KEY, false),
  write: (collapsed: boolean) => writeJSON(SIDEBAR_KEY, collapsed),
};
