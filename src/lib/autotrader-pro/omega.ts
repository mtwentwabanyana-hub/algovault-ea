/** Shared closed-candle approval. Evidence scores are not calibrated win probabilities. */
import { directionScores, type DirectionScores } from "./direction";
import { readCandles, candleCheck } from "./candles";
import { INTERVAL_MS, type ScanResult } from "./engine";
import { readSmc, type SmcRead } from "./smc";
import { BOOK } from "./strategy-book";
import { parentStrategyId } from "./strategy-genome";
import { fitsSymbol } from "./symbol-fit";
import { readMomentum, momentumQuality, type QualityGrade } from "./momentum";
import { marketSession } from "../market-session";
import type { Series } from "./indicators";
import type { Interval, Signal, Side } from "./types";

export type OmegaRegime = "STRONG BULL TREND" | "STRONG BEAR TREND" | "WEAK TREND" | "SIDEWAYS RANGE" | "COMPRESSION" | "VOLATILITY EXPANSION" | "REVERSAL TRANSITION" | "UNSTABLE MARKET" | "UNKNOWN REGIME";
export interface OmegaFrame { interval: Interval; series: Series; i: number; result: ScanResult; spread?: number }
export interface OmegaDecision {
  instrument: string; timestamp: number; currentPrice: number | null;
  m15Bias: string; m5Confirmation: string; m1Execution: string;
  regime: OmegaRegime; regimeConfidence: number; regimeStability: number;
  scores: DirectionScores; direction: Side | "NO TRADE";
  applicableStrategies: string[]; strategyAgreement: number;
  entryZone: [number, number] | null; stopLoss: number | null; takeProfit: number | null;
  plannedRiskZar: number | null; rewardRisk: number | null; expiresAt: number | null;
  marketEligible: boolean; executionEligible: boolean;
  analysis?: { side: Side; grade: QualityGrade; confidence: number; strategy: string; reason: string };
  reasons: string[]; evidence: string[]; unavailable: string[]; signal?: Signal;
}

export function omegaRegime(f?: OmegaFrame): OmegaRegime {
  if (!f || f.i < 50 || !Number.isFinite(f.series.atr[f.i])) return "UNKNOWN REGIME";
  const m = f.result.market, ch = f.result.change;
  if (m.volatility === "extreme" || ch?.chop.choppy) return "UNSTABLE MARKET";
  switch (ch?.regime) {
    case "strong_bull": return "STRONG BULL TREND";
    case "strong_bear": return "STRONG BEAR TREND";
    case "weak_bull": case "weak_bear": return "WEAK TREND";
    case "ranging": return "SIDEWAYS RANGE";
    case "vol_contraction": return "COMPRESSION";
    case "vol_expansion": case "breakout_transition": return "VOLATILITY EXPANSION";
    case "exhaustion": case "potential_reversal": return "REVERSAL TRANSITION";
    case "choppy": return "UNSTABLE MARKET";
  }
  return m.regime === "ranging" ? "SIDEWAYS RANGE" : m.regime === "low_volatility" ? "COMPRESSION" : m.regime === "high_volatility" || m.regime === "breakout" ? "VOLATILITY EXPANSION" : m.regime === "reversal" ? "REVERSAL TRANSITION" : m.regime === "strong_bull" ? "STRONG BULL TREND" : m.regime === "strong_bear" ? "STRONG BEAR TREND" : "WEAK TREND";
}

/** A validated reversal here means confirmed executable reversal logic + fresh M5 structure change, not proven profitability. */
export function countertrendAllowed(sig: Signal, macro: SmcRead, setup: SmcRead): boolean {
  const bias = macro.bias === "bullish" ? "BUY" : macro.bias === "bearish" ? "SELL" : null;
  if (!bias || bias === sig.side) return true;
  return BOOK.some((d) => d.id === parentStrategyId(sig.strategy) && d.reversal) && sig.stage === "confirmed" && setup.freshEvent && setup.event?.dir === sig.side;
}

export function buildOmegaDecision(instrument: string, frames: OmegaFrame[], now: number, threshold = 60): OmegaDecision {
  const f15 = frames.find((f) => f.interval === "15m"), f5 = frames.find((f) => f.interval === "5m"), f1 = frames.find((f) => f.interval === "1m");
  const usable = frames.filter((f) => f.i >= 50 && !!f.series.candles[f.i]);
  const smcs = new Map(usable.map((f) => [f.interval, readSmc(f.series, f.i)]));
  const scores = directionScores(usable.map((f) => ({ ...f, smc: smcs.get(f.interval) })));
  const reasons: string[] = [], evidence: string[] = [], unavailable: string[] = [];
  const session = marketSession(instrument, new Date(now));
  if (session.quality === "closed") reasons.push(session.reason);
  for (const iv of ["15m", "5m", "1m"] as const) {
    const f = usable.find((x) => x.interval === iv), c = f?.series.candles[f.i];
    if (!f || !c) reasons.push(`${iv} closed-candle history is insufficient`);
    else if (c.t > now || c.t + INTERVAL_MS[iv] > now || now - (c.t + INTERVAL_MS[iv]) > INTERVAL_MS[iv] * 2) reasons.push(`${iv} market data is stale or not closed`);
  }
  const regime = omegaRegime(f15);
  if (regime === "UNSTABLE MARKET" || regime === "UNKNOWN REGIME") reasons.push(regime === "UNSTABLE MARKET" ? "Unstable market — new entries blocked" : "Regime unknown — insufficient reliable evidence");
  const change = f15?.result.change;
  const stability = change ? Math.min(100, Math.round(((change.changedAgo ?? 10) / 10) * 100)) : 0;
  const regimeConfidence = change ? (change.pending ? 45 : change.raw === change.regime ? 75 : 50) : 0;
  if (change?.pending) {
    const pendingDirection = change.pending.regime.includes("bull") ? "bullish" : change.pending.regime.includes("bear") ? "bearish" : "neutral";
    const currentDirection = change.regime.includes("bull") ? "bullish" : change.regime.includes("bear") ? "bearish" : "neutral";
    if (pendingDirection === "neutral" || pendingDirection !== currentDirection) reasons.push(`Regime transition not stable: ${change.regime} → ${change.pending.regime}`);
    else evidence.push(`Same-direction regime adjustment: ${change.regime} → ${change.pending.regime}; confirmed setups still checked individually`);
  }
  const all = usable.flatMap((f) => f.result.candidates).filter((s) => fitsSymbol(instrument, s) && s.stage === "confirmed" && s.confidence >= threshold && now < s.expiresAt && s.missing.length === 0);
  // M5 validates setups first. A M15/M1 setup still needs M5 directional support and a closed M1 trigger.
  const rank = (s: Signal) => s.confidence + (s.interval === "5m" ? 8 : s.interval === "15m" ? 4 : 0);
  const candidates = all.filter((s) => {
    const macro = smcs.get("15m"), setup = smcs.get("5m");
    return !!macro && !!setup && countertrendAllowed(s, macro, setup);
  }).sort((a, b) => rank(b) - rank(a));
  // Evaluate each ranked setup: a rejected top setup must not hide a valid lower-ranked one.
  const evaluate = (sig: Signal) => {
    const reasons: string[] = [], evidence: string[] = [];
    const quality = momentumQuality(sig.side, usable.map((f) => readMomentum(f.series, f.i, f.interval)));
    if (quality.grade === "C") reasons.push("Weak momentum quality C — no entry");
    evidence.push(`Session: ${session.name}`, `Momentum quality ${quality.grade}: ${quality.notes.join("; ")}`);
    const macro = smcs.get("15m"), setup = smcs.get("5m");
    const d = sig.side === "BUY" ? 1 : -1;
    const sideScore = sig.side === "BUY" ? scores.buy : scores.sell;
    const reversal = !!macro && !!setup && macro.bias !== "neutral" && (macro.bias === "bullish" ? "BUY" : "SELL") !== sig.side && countertrendAllowed(sig, macro, setup);
    if (!reversal && sideScore < 60) reasons.push(`Direction evidence unclear: ${sig.side} ${sideScore}/100`);
    if (setup?.bias !== "neutral" && setup?.bias !== (sig.side === "BUY" ? "bullish" : "bearish")) reasons.push("M5 structure opposes the setup — M1 movement is not a reversal confirmation");
    const rival = candidates.find((s) => s.side !== sig.side);
    if (rival && rank(sig) - rank(rival) < 10) reasons.push("Conflicting confirmed strategies without a decisive lead");
    const c1 = f1?.series.candles[f1.i], a1 = f1?.series.atr[f1.i];
    if (f1 && c1 && a1 && a1 > 0) {
      const check = candleCheck(readCandles(f1.series, f1.i), d);
      if (check.missing) reasons.push(`M1 timing: ${check.missing}`);
      if ((c1.c - c1.o) * d <= 0) reasons.push("M1 closed candle does not confirm entry direction");
      if (c1.h - c1.l > a1 * 2.5) reasons.push("M1 candle is too extended — wait for a pullback");
      const spread = f1.spread;
      if (spread !== undefined && (!Number.isFinite(spread) || spread < 0 || spread / a1 > 0.2)) reasons.push("Spread excessive or invalid relative to M1 ATR");
      if (check.confirm) evidence.push(check.confirm);
      const lo = Math.min(...sig.entryZone), hi = Math.max(...sig.entryZone);
      if (c1.c < lo - 0.25 * a1 || c1.c > hi + 0.25 * a1) reasons.push("Price outside entry zone — no chasing");
      if (Math.abs(c1.c - f1.series.ema21[f1.i]) > 2.5 * a1) reasons.push("M1 price overextended from EMA 21");
    }
    if (!(sig.side === "BUY" ? sig.stopLoss < sig.entry && sig.takeProfit > sig.entry : sig.stopLoss > sig.entry && sig.takeProfit < sig.entry)) reasons.push("Invalid protective stop or target");
    if (!Number.isFinite(sig.rr) || sig.rr < 1) reasons.push("Insufficient reward-to-risk before execution costs");
    evidence.push(...sig.confirmations, ...scores.why[sig.side === "BUY" ? "buy" : "sell"].slice(0, 5));
    return { sig, reasons, evidence };
  };
  const checked = candidates.map(evaluate);
  const selected = checked.find((candidate) => candidate.reasons.length === 0) ?? checked[0];
  const sig = selected?.sig;
  if (!selected) reasons.push("No confirmed, regime-compatible strategy setup; direction scores alone never authorize a trade");
  else { reasons.push(...selected.reasons); evidence.push(...selected.evidence); }
  if (frames.some((f) => !f.series.hasVolume)) unavailable.push("Volume unavailable on one or more charts");
  unavailable.push("Broker quote, verified specifications, margin, costs and account exposure require server execution checks");
  const eligible = reasons.length === 0 && !!sig;
  const fresh = (["1m", "5m", "15m"] as const).every((interval) => {
    const frame = usable.find((f) => f.interval === interval), candle = frame?.series.candles[frame.i];
    return !!frame && !!candle && Number.isFinite(candle.c) && candle.c > 0 && candle.t + INTERVAL_MS[interval] <= now && now - (candle.t + INTERVAL_MS[interval]) <= INTERVAL_MS[interval] * 2;
  });
  const side = eligible && sig ? sig.side : scores.side;
  const setup = usable.flatMap((f) => [...f.result.candidates, ...f.result.early].filter((s) => f.result.active.includes(s.strategy))).filter((s) => s.side === side && fitsSymbol(instrument, s) && now < s.expiresAt).sort((a, b) => b.confidence - a.confidence)[0];
  const quality = momentumQuality(side, usable.map((f) => readMomentum(f.series, f.i, f.interval)));
  const analysis = fresh ? {
    side, grade: !setup || Math.abs(scores.buy - scores.sell) < 15 ? "C" as const : quality.grade,
    confidence: setup ? setup.confidence : Math.min(49, side === "BUY" ? scores.buy : scores.sell),
    strategy: setup?.strategyName ?? "Directional evidence only",
    reason: `${regime} · ${(side === "BUY" ? scores.why.buy : scores.why.sell).slice(0, 4).join("; ") || "Balanced evidence; closed-candle tie-break, low quality"}${eligible ? " · Confirmed entry setup" : ` · Analysis only; entry protection: ${reasons.join("; ")}`}`,
  } : undefined;
  return {
    instrument, timestamp: now, currentPrice: f1?.series.candles[f1.i]?.c ?? null,
    m15Bias: smcs.get("15m")?.bias ?? "unknown", m5Confirmation: smcs.get("5m")?.bias ?? "unknown",
    m1Execution: eligible ? "Closed trigger confirmed" : "Waiting for valid closed trigger",
    regime, regimeConfidence, regimeStability: stability, scores, direction: analysis?.side ?? "NO TRADE",
    applicableStrategies: [...new Set(usable.flatMap((f) => f.result.active))],
    strategyAgreement: sig ? new Set(all.filter((s) => s.side === sig.side).map((s) => s.strategy)).size : 0,
    entryZone: sig?.entryZone ?? null, stopLoss: sig?.stopLoss ?? null, takeProfit: sig?.takeProfit ?? null,
    plannedRiskZar: null, rewardRisk: sig?.rr ?? null, expiresAt: sig?.expiresAt ?? null,
    marketEligible: eligible, executionEligible: false, reasons, evidence, unavailable,
    ...(analysis ? { analysis } : {}),
    ...(eligible && sig ? { signal: sig } : {}),
  };
}