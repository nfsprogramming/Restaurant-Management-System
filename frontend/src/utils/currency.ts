/** Indian Rupee formatting. Server values are authoritative — this only formats. */
export function formatINR(value: number): string {
  if (!Number.isFinite(value)) return '₹0.00';
  return `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Compact display for big numbers on stat cards: ₹1.2L / ₹48.2K */
export function formatINRCompact(value: number): string {
  if (!Number.isFinite(value)) return '₹0';
  const abs = Math.abs(value);
  if (abs >= 10000000) return `₹${(value / 10000000).toFixed(2)}Cr`;
  if (abs >= 100000) return `₹${(value / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `₹${(value / 1000).toFixed(1)}K`;
  return `₹${Math.round(value)}`;
}

export function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return value.toLocaleString('en-IN');
}
