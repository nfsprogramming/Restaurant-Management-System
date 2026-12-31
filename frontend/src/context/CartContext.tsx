import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { MenuItem } from '../api/types';
import { CART_KEY_STORAGE, readStored, removeStored, writeStored } from '../utils/storage';
/* oxlint-disable react/only-export-components -- provider + hook pair is idiomatic */

export interface CartLine {
  item: MenuItem;
  quantity: number;
}

interface CartContextValue {
  lines: CartLine[];
  count: number;
  subtotal: number; // estimate only — the server computes the authoritative total
  gstEstimate: number;
  totalEstimate: number;
  add: (item: MenuItem, quantity?: number) => void;
  setQuantity: (foodId: number, quantity: number) => void;
  remove: (foodId: number) => void;
  clear: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

function loadStoredLines(): CartLine[] {
  try {
    const stored = readStored<CartLine[]>(CART_KEY_STORAGE, []);
    if (!Array.isArray(stored)) return [];
    return stored.filter(
      (line) => line && line.item && typeof line.item.id === 'number' && typeof line.quantity === 'number',
    );
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>(loadStoredLines);

  useEffect(() => {
    writeStored(CART_KEY_STORAGE, lines);
  }, [lines]);

  const add = useCallback((item: MenuItem, quantity = 1) => {
    setLines((current) => {
      const existing = current.find((line) => line.item.id === item.id);
      if (existing) {
        return current.map((line) =>
          line.item.id === item.id ? { ...line, quantity: line.quantity + quantity } : line,
        );
      }
      return [...current, { item, quantity }];
    });
  }, []);

  const setQuantity = useCallback((foodId: number, quantity: number) => {
    setLines((current) =>
      quantity <= 0
        ? current.filter((line) => line.item.id !== foodId)
        : current.map((line) => (line.item.id === foodId ? { ...line, quantity } : line)),
    );
  }, []);

  const remove = useCallback((foodId: number) => {
    setLines((current) => current.filter((line) => line.item.id !== foodId));
  }, []);

  const clear = useCallback(() => {
    setLines([]);
    removeStored(CART_KEY_STORAGE);
  }, []);

  const value = useMemo<CartContextValue>(() => {
    const count = lines.reduce((sum, line) => sum + line.quantity, 0);
    const subtotal = lines.reduce((sum, line) => sum + line.item.price * line.quantity, 0);
    const gstEstimate = subtotal * 0.05;
    return {
      lines,
      count,
      subtotal,
      gstEstimate,
      totalEstimate: subtotal + gstEstimate,
      add,
      setQuantity,
      remove,
      clear,
    };
  }, [lines, add, setQuantity, remove, clear]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const context = useContext(CartContext);
  if (!context) throw new Error('useCart must be used within CartProvider');
  return context;
}
