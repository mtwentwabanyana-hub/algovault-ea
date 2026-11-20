/** Money values here are ZAR; tick value supplied by broker in the account currency. No symbol guesses. */
export const OMEGA_DEFAULT_BUDGET = 100;
export const OMEGA_HARD_CEILING = 120;
export interface VerifiedRiskSpec {
  tickSize: number; tickValue: number; contractSize: number; minLot: number; maxLot: number; lotStep: number;
  zarPerAccountUnit: number; commissionPerLot: number; slippageTicks: number;
}
export interface OmegaRiskInput {
  side: "BUY" | "SELL"; entry: number; stop: number; target: number; lot: number; count: number;
  spread: number; budget?: number; spec: VerifiedRiskSpec;
}
export type OmegaRiskResult = { ok: false; reason: string } | { ok: true; lot: number; count: number; plannedRiskZar: number; costZar: number; netRewardRisk: number };

export function omegaRisk(x: OmegaRiskInput): OmegaRiskResult {
  const s = x.spec;
  const positives = [x.entry, x.stop, x.target, x.lot, s.tickSize, s.tickValue, s.contractSize, s.minLot, s.maxLot, s.lotStep, s.zarPerAccountUnit];
  if (!positives.every((v) => Number.isFinite(v) && v > 0) || ![x.spread, s.commissionPerLot, s.slippageTicks].every((v) => Number.isFinite(v) && v >= 0)) return { ok: false, reason: "Verified contract, tick value, currency conversion or cost inputs missing" };
  if (!Number.isInteger(x.count) || x.count < 1 || x.count > 20) return { ok: false, reason: "Invalid trade count" };
  if (x.budget !== undefined && (!Number.isFinite(x.budget) || x.budget <= 0)) return { ok: false, reason: "Risk budget must be positive" };
  if (s.maxLot < s.minLot || s.minLot < s.lotStep) return { ok: false, reason: "Invalid broker lot constraints" };
  const d = x.side === "BUY" ? 1 : -1;
  const stopDist = (x.entry - x.stop) * d, rewardDist = (x.target - x.entry) * d;
  if (!(stopDist > 0 && rewardDist > 0)) return { ok: false, reason: "SL/TP must protect the correct side of entry" };
  const budget = Math.min(OMEGA_DEFAULT_BUDGET, x.budget ?? OMEGA_DEFAULT_BUDGET);
  const costPerLot = ((x.spread / s.tickSize + s.slippageTicks) * s.tickValue + s.commissionPerLot) * s.zarPerAccountUnit;
  const stopPerLot = stopDist / s.tickSize * s.tickValue * s.zarPerAccountUnit;
  const perLot = stopPerLot + costPerLot;
  const roundLot = (lot: number) => Number((Math.floor(lot / s.lotStep + 1e-10) * s.lotStep).toFixed(8));
  let count = x.count;
  while (count > 1 && perLot * s.minLot * count > budget) count--;
  const lot = roundLot(Math.min(x.lot, s.maxLot, budget / (perLot * count)));
  if (lot < s.minLot) return { ok: false, reason: "Minimum broker lot exceeds the risk budget — no trade" };
  const plannedRiskZar = perLot * lot * count;
  if (!(plannedRiskZar <= budget + 1e-8 && plannedRiskZar < OMEGA_HARD_CEILING)) return { ok: false, reason: "R120 capital firewall: planned risk rejected" };
  const netRewardRisk = (rewardDist / s.tickSize * s.tickValue * s.zarPerAccountUnit - costPerLot) / perLot;
  if (netRewardRisk < 1) return { ok: false, reason: "Expected reward after costs is less than planned risk" };
  return { ok: true, lot, count, plannedRiskZar, costZar: costPerLot * lot * count, netRewardRisk };
}