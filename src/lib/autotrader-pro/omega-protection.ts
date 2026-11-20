/** Tightening protection is allowed; removing/widening it or extending a target is not. */
export function omegaProtectionAllows(side: "BUY" | "SELL", previous: { sl: number; tp: number }, next: { sl: number; tp: number }) {
  if (![previous.sl, previous.tp, next.sl, next.tp].every((n) => Number.isFinite(n) && n > 0)) return false;
  const d = side === "BUY" ? 1 : -1;
  return (next.sl - previous.sl) * d >= 0 && (next.tp - previous.tp) * d <= 0;
}