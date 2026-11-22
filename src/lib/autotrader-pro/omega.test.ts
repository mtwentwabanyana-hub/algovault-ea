import { describe, expect, it } from "vitest";
import { omegaRisk, type OmegaRiskInput } from "./omega-risk";
import { omegaProtectionAllows } from "./omega-protection";
import { buildOmegaDecision } from "./omega";
import { buildSeries } from "./indicators";
import { runEngine, DEFAULT_ENGINE, INTERVAL_MS } from "./engine";
import { RISK_PRESETS } from "./risk";
import { EXECUTABLE_CONFIGURATIONS } from "./strategy-genome";
import { proToChart, scanProSignal } from "./pro-signal";
import { readMarketChange } from "./market-change";
import type { Candle, Interval, Signal } from "./types";

const input: OmegaRiskInput = { side: "BUY", entry: 100, stop: 99, target: 103, lot: 2, count: 1, spread: 0.01, spec: { tickSize: 0.01, tickValue: 1, contractSize: 100, minLot: 0.01, maxLot: 10, lotStep: 0.01, zarPerAccountUnit: 1, commissionPerLot: 2, slippageTicks: 2 } };
describe("Omega R100 budget / strict R120 firewall", () => {
  it("includes spread, commission and slippage in the default R100 planned budget", () => {
    const r = omegaRisk(input);
    if (!r.ok) throw new Error(r.reason);
    expect(r.lot).toBe(0.95);
    expect(r.plannedRiskZar).toBeCloseTo(99.75);
    expect(r.costZar).toBeCloseTo(4.75);
  });
  it("never accepts R120 even when an increased budget is supplied", () => {
    const r = omegaRisk({ ...input, budget: 120 });
    if (!r.ok) throw new Error(r.reason);
    expect(r.plannedRiskZar).toBeLessThan(120);
    expect(r.plannedRiskZar).toBeLessThanOrEqual(100);
  });
  it("permits users to lower the budget to R50", () => {
    const r = omegaRisk({ ...input, budget: 50 });
    if (!r.ok) throw new Error(r.reason);
    expect(r.plannedRiskZar).toBeCloseTo(49.35);
  });
  it("never forces a trade whose minimum lot exceeds R100", () => {
    expect(omegaRisk({ ...input, spec: { ...input.spec, minLot: 1 } }).ok).toBe(false);
  });
  it("fails closed without broker tick value", () => {
    expect(omegaRisk({ ...input, spec: { ...input.spec, tickValue: NaN } }).ok).toBe(false);
  });
  it("requires a BUY stop below entry", () => { expect(omegaRisk({ ...input, stop: 101 }).ok).toBe(false); });
  it("requires a SELL stop above entry", () => { expect(omegaRisk({ ...input, side: "SELL", stop: 99, target: 97 }).ok).toBe(false); });
  it("recalculates exposure after an entry change", () => {
    const a = omegaRisk({ ...input, lot: 0.1 }), b = omegaRisk({ ...input, lot: 0.1, entry: 100.5 });
    if (!a.ok || !b.ok) throw new Error("Expected two valid plans");
    expect(b.plannedRiskZar).toBeGreaterThan(a.plannedRiskZar);
  });
  it("rejects inadequate reward after costs", () => { expect(omegaRisk({ ...input, target: 100.5 }).ok).toBe(false); });
});

describe("Omega protection invariants", () => {
  it("never removes SL protection", () => { expect(omegaProtectionAllows("BUY", { sl: 99, tp: 103 }, { sl: 0, tp: 103 })).toBe(false); });
  it("never widens BUY stops", () => { expect(omegaProtectionAllows("BUY", { sl: 99, tp: 103 }, { sl: 98, tp: 103 })).toBe(false); });
  it("never widens SELL stops", () => { expect(omegaProtectionAllows("SELL", { sl: 101, tp: 97 }, { sl: 102, tp: 97 })).toBe(false); });
  it("does not move a weak trade's target farther away", () => { expect(omegaProtectionAllows("BUY", { sl: 99, tp: 103 }, { sl: 99, tp: 104 })).toBe(false); });
  it("allows tighter protection", () => { expect(omegaProtectionAllows("BUY", { sl: 99, tp: 103 }, { sl: 100, tp: 102 })).toBe(true); });
});

const now = Date.UTC(2026, 10, 20, 10);
const candles = (interval: Interval): Candle[] => Array.from({ length: 100 }, (_, i) => ({ t: now - (100 - i) * INTERVAL_MS[interval], o: 100, h: 100.1, l: 99.9, c: 100, v: 0 }));
describe("Omega shared decision rules", () => {
  it("checks the next confirmed setup when the highest-ranked setup is outside its entry zone", () => {
    const frames = (["1m", "5m", "15m"] as const).map((interval) => {
      const bars = candles(interval).map((bar, i) => ({ ...bar, o: 100 + i * 0.01, c: 100 + i * 0.01 + 0.03, h: 100 + i * 0.01 + 0.07, l: 100 + i * 0.01 - 0.04 }));
      const series = buildSeries(bars);
      const result = runEngine(series, 99, { symbol: "EURUSD", interval, now, settings: DEFAULT_ENGINE, risk: RISK_PRESETS.balanced, ctx: {} });
      result.candidates = [];
      const entry = bars[99]?.c;
      if (entry === undefined) throw new Error("Missing test candle");
      const signal: Signal = { id: "valid", symbol: "EURUSD", strategy: "pb1", strategyName: "Confirmed pullback", interval, side: "BUY", stage: "confirmed", confidence: 80, strength: 4, entry, entryZone: [entry - 0.03, entry + 0.03], structuralStop: entry - 0.4, stopLoss: entry - 0.4, takeProfit: entry + 0.6, rr: 1.5, confirmations: ["Confirmed setup"], missing: [], invalidation: "Below structural stop", reason: "Test setup", validBars: 3, timestamp: now - 60000, expiresAt: now + 60000, market: result.market };
      if (interval === "5m") result.candidates = [{ ...signal, id: "extended", confidence: 95, entryZone: [entry + 1, entry + 1.1] }, signal];
      return { interval, series, i: 99, result };
    });
    const decision = buildOmegaDecision("EURUSD", frames, now);
    expect(decision.reasons).toEqual([]);
    expect(decision.signal?.id).toBe("valid");
    expect(decision.direction).toBe("BUY");
    const macro = frames.find((frame) => frame.interval === "15m");
    if (!macro) throw new Error("Missing M15 test context");
    const change = readMarketChange(macro.series, macro.i, "15m");
    macro.result.change = { ...change, regime: "strong_bull", raw: "weak_bull", pending: { regime: "weak_bull", bars: 1 }, chop: { ...change.chop, choppy: false } };
    expect(buildOmegaDecision("EURUSD", frames, now).signal?.id).toBe("valid");
    macro.result.change = { ...macro.result.change, pending: { regime: "strong_bear", bars: 1 } };
    expect(buildOmegaDecision("EURUSD", frames, now).signal).toBeUndefined();
  });
  it("does not turn absent evidence into a directional trade", () => {
    const decision = buildOmegaDecision("EURUSD", [], now);
    expect(decision.direction).toBe("NO TRADE");
    expect(decision.signal).toBeUndefined();
  });
  it("requires all M15/M5/M1 closed frames", () => {
    const series = buildSeries(candles("15m"));
    const result = runEngine(series, 99, { symbol: "EURUSD", interval: "15m", now, settings: DEFAULT_ENGINE, risk: RISK_PRESETS.balanced, ctx: {} });
    const decision = buildOmegaDecision("EURUSD", [{ interval: "15m", series, i: 99, result }], now);
    expect(decision.marketEligible).toBe(false);
    expect(decision.reasons).toContain("1m closed-candle history is insufficient");
    expect(decision.reasons).toContain("5m closed-candle history is insufficient");
  });
  it("expired data cannot authorize execution", () => {
    const frames = (["1m", "5m", "15m"] as const).map((interval) => { const series = buildSeries(candles(interval)); return { interval, series, i: 99, result: runEngine(series, 99, { symbol: "EURUSD", interval, now, settings: DEFAULT_ENGINE, risk: RISK_PRESETS.balanced, ctx: {} }) }; });
    const decision = buildOmegaDecision("EURUSD", frames, now + 3600000);
    expect(decision.marketEligible).toBe(false);
    expect(decision.reasons.filter((r) => r.includes("stale"))).toHaveLength(3);
  });
  it("the trading-app scan returns BUY/SELL analysis, not WAIT, without authorizing a flat-market entry", async () => {
    const out = await scanProSignal("EURUSD", async ({ data }) => ({ ok: true, candles: candles(data.interval) }), now);
    expect(out).toMatchObject({ ok: true, side: "BUY", analysisOnly: true, grade: "C" });
    if (!out.ok || out.side === "WAIT" || out.analysisOnly !== true) throw new Error("Expected a directional-only analysis");
    expect(out.omega.analysis).toMatchObject({ side: "BUY", grade: "C" });
    expect(out.omega.signal).toBeUndefined();
    expect(out.omega.marketEligible).toBe(false);
    const chart = proToChart("EURUSD", out);
    expect(chart).toMatchObject({ side: "BUY", analysisOnly: true, stopLoss: 0, takeProfit: 0 });
  });
  it("does not fabricate BUY/SELL analysis from stale prices", () => {
    const frames = (["1m", "5m", "15m"] as const).map((interval) => { const series = buildSeries(candles(interval)); return { interval, series, i: 99, result: runEngine(series, 99, { symbol: "EURUSD", interval, now, settings: DEFAULT_ENGINE, risk: RISK_PRESETS.balanced, ctx: {} }) }; });
    expect(buildOmegaDecision("EURUSD", frames, now + 3600000).analysis).toBeUndefined();
  });
  it("implements at least 900 unique executable configurations, not only library labels", () => {
    expect(EXECUTABLE_CONFIGURATIONS.length).toBe(1100);
    expect(new Set(EXECUTABLE_CONFIGURATIONS.map((c) => c.id)).size).toBe(1100);
    const series = buildSeries(candles("5m"));
    const result = runEngine(series, 99, { symbol: "EURUSD", interval: "5m", now, settings: DEFAULT_ENGINE, risk: RISK_PRESETS.balanced, ctx: {} });
    for (const config of EXECUTABLE_CONFIGURATIONS) {
      expect(config.evaluate(series, 99, config.defaults, result.market, { sessionOk: true, maxSpreadAtr: 0.2 }).blockers).toBeInstanceOf(Array);
    }
  });
});