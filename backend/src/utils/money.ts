/**
 * Exact monetary math on integer cents — no floating-point arithmetic on money.
 * Values stay identical to Java's printed results (%.2f) without float drift.
 * Inputs may be Prisma Decimal (toString), a numeric string, or a JSON number.
 */
export function toCents(value: number | string | { toString(): string }): number {
  const text = typeof value === 'number' ? value.toFixed(2) : String(value).trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error(`Cannot convert "${text}" to cents`);
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0') || '0');
  const cents = whole * 100 + fraction;
  if (!Number.isSafeInteger(cents)) throw new Error(`Money value "${text}" exceeds safe integer range`);
  return cents;
}

/** 14997 → "149.97" (Prisma Decimal string input). */
export function centsToDecimalString(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** 14997 → 149.97 (JSON number output; shortest round-trip repr keeps 2 decimals). */
export function centsToNumber(cents: number): number {
  return cents / 100;
}
