/** Shared final live-order preflight. Missing broker facts fail closed; no guessed contract sizes or FX. */
import { mtSymbolInfo, mtAccountSummary, mtOpenedOrders, type Platform } from "./mtapi-online.server";
import { omegaRisk, type VerifiedRiskSpec } from "./autotrader-pro/omega-risk";
import { loadCandles } from "./market-data.server";
import { scanProSignal } from "./autotrader-pro/pro-signal";
import { homeRobotState } from "./autotrader-pro/shared-config";
import { specFor, roundToTick, validateOrder, type OrderType, type InstrumentSpec } from "./autotrader-pro/order-planner";

export interface OmegaOrderRequest {
  symbol: string; side: "BUY" | "SELL"; lot: number; count?: number;
  sl?: number | null; tp?: number | null; slDist?: number; tpDist?: number;
  riskBudgetZar?: number; expiresAt?: number; signalId?: string;
}

export async function liveOmegaSignal(symbol: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("app_settings").select("value").eq("key", "autotrader_pro_shared").maybeSingle();
  let shared: unknown = null;
  try { shared = data?.value ? JSON.parse(data.value) : null; } catch { /* recommended safe configuration */ }
  return scanProSignal(symbol, async ({ data: input }) => {
    const feed = await loadCandles(input.symbol, input.interval, input.limit);
    if (feed.ok && feed.delayed) return { ok: false, error: "Delayed source cannot authorize live execution" };
    return feed;
  }, Date.now(), homeRobotState(shared));
}

export async function brokerRiskSpec(platform: Platform, token: string, symbol: string, currency: string) {
  const info = await mtSymbolInfo(platform, token, symbol);
  const b = info.spec;
  let zarPerAccountUnit = currency === "ZAR" ? 1 : NaN;
  if (currency && currency !== "ZAR") {
    const fx = await mtSymbolInfo(platform, token, `${currency}ZAR`);
    if (fx.quote && fx.quote.bid > 0 && fx.quote.ask >= fx.quote.bid) zarPerAccountUnit = fx.quote.ask;
  }
  const riskSpec: VerifiedRiskSpec = {
    tickSize: b.tick ?? NaN, tickValue: b.tickValue ?? NaN, contractSize: b.contract ?? NaN,
    minLot: b.minLot ?? NaN, maxLot: b.maxLot ?? NaN, lotStep: b.lotStep ?? NaN,
    zarPerAccountUnit, commissionPerLot: b.commissionPerLot ?? NaN,
    slippageTicks: info.quote && b.tick ? Math.max(3, (info.quote.ask - info.quote.bid) / b.tick) : NaN,
  };
  const currencyVerified = b.tickValueCurrency?.toUpperCase() === currency.toUpperCase();
  return { info, riskSpec, currencyVerified };
}

export async function omegaPreflight(platform: Platform, token: string, x: OmegaOrderRequest, pending?: { type: OrderType; entry: number }) {
  const fail = (error: string) => ({ ok: false as const, error });
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const lock = await supabaseAdmin.from("app_settings").select("value").eq("key", "omega_stop_new_trades").maybeSingle();
  if (lock.error) return fail("Global entry-lock status unavailable — fail closed");
  if (lock.data?.value === "true") return fail("Omega emergency entry lock — new trades stopped; broker protection remains active");
  if (x.expiresAt !== undefined && Date.now() >= x.expiresAt) return fail("Signal expired — not sent");
  const signal = await liveOmegaSignal(x.symbol);
  if (!signal.ok) return fail(signal.error);
  if (signal.side === "WAIT") return fail(signal.reason);
  if (signal.analysisOnly) return fail("Directional analysis only — no confirmed entry; not sent");
  if (signal.side !== x.side) return fail("Omega direction changed — not sent");
  if (x.signalId && signal.id !== x.signalId) return fail("Signal changed since approval — not sent");
  const summary = await mtAccountSummary(platform, token);
  if (!summary.ok || !summary.info.currency) return fail("Broker account currency unavailable");
  const { info, riskSpec, currencyVerified } = await brokerRiskSpec(platform, token, x.symbol, summary.info.currency);
  if (!info.quote || !Number.isFinite(info.quote.ask) || !(info.quote.bid > 0) || info.quote.ask < info.quote.bid) return fail("Live broker quote unavailable or invalid");
  if (!currencyVerified) return fail("Broker tick-value currency is unverified — sizing blocked");
  const b = info.spec;
  if ([b.tick, b.digits, b.minStopTicks, b.freezeTicks, b.contract, b.lotStep, b.minLot, b.maxLot].some((v) => v === undefined)) return fail("Broker instrument rules incomplete — no defaults allowed for live orders");
  const spec = specFor(x.symbol, b as Partial<InstrumentSpec>);
  const entry = roundToTick(pending?.entry ?? (x.side === "BUY" ? info.quote.ask : info.quote.bid), spec);
  // Preserve absolute invalidation. Never move the stop farther away after a changed entry.
  const sl = roundToTick(x.sl ?? signal.stopLoss, spec), tp = roundToTick(x.tp ?? signal.takeProfit, spec);
  const d = x.side === "BUY" ? 1 : -1;
  if ((sl - signal.stopLoss) * d < -spec.tick || (tp - signal.takeProfit) * d > spec.tick) return fail("Stop widened or target extended beyond the approved plan");
  const errs = validateOrder(pending?.type ?? `${x.side}_MARKET`, entry, sl, [tp], info.quote, spec);
  if (errs.length) return fail(errs.join("; "));
  const spread = info.quote.ask - info.quote.bid;
  if (spread > Math.abs(entry - sl) * 0.2) return fail("Spread excessive relative to protective stop");
  if (!pending && signal.omega?.entryZone) {
    const [lo, hi] = signal.omega.entryZone;
    if (entry < lo - spec.tick * 2 || entry > hi + spec.tick * 2) return fail("Executable broker price left the approved entry zone");
  }
  const risk = omegaRisk({ side: x.side, entry, stop: sl, target: tp, lot: x.lot, count: x.count ?? 1, spread, budget: x.riskBudgetZar ?? 100, spec: riskSpec });
  if (!risk.ok) return fail(risk.reason);
  const open = await mtOpenedOrders(platform, token);
  if (!open.ok) return fail("Account exposure unreadable — new entries blocked");
  if (open.orders.length + risk.count > 3) return fail("Maximum three simultaneous orders/positions exceeded");
  const normalized = (symbol: string) => symbol.toUpperCase().replace(/[._#-].*$/, "");
  if (open.orders.some((o) => normalized(o.symbol) === normalized(x.symbol))) return fail("Instrument already has an order or position — duplicate exposure blocked");
  // Conservatively cap group concentration until measured pairwise exposure is available.
  const group = (symbol: string) => /BTC|ETH|SOL|XRP/i.test(symbol) ? "crypto" : /US30|NAS|SPX|GER|DAX/i.test(symbol) ? "index" : /USD|XAU|XAG|GOLD/i.test(symbol) ? "USD-linked" : symbol;
  if (open.orders.some((o) => group(o.symbol) === group(x.symbol))) return fail("Existing correlated asset-group exposure — new entry blocked");
  const freeMargin = Number(summary.info.freeMargin);
  const marginPerLot = b.marginPerLot;
  if (!Number.isFinite(freeMargin) || marginPerLot === undefined || !(marginPerLot >= 0)) return fail("Broker margin requirements unavailable — entry blocked");
  if (risk.lot * risk.count * marginPerLot > freeMargin) return fail("Insufficient broker free margin");
  let openRisk = 0;
  for (const position of open.orders) {
    const p = await brokerRiskSpec(platform, token, position.symbol, summary.info.currency);
    if (!p.currencyVerified || !position.sl || !Number.isFinite(p.riskSpec.tickValue) || !Number.isFinite(p.riskSpec.zarPerAccountUnit)) return fail("Existing position risk cannot be verified");
    openRisk += Math.abs(position.openPrice - position.sl) / p.riskSpec.tickSize * p.riskSpec.tickValue * position.lots * p.riskSpec.zarPerAccountUnit;
  }
  if (openRisk + risk.plannedRiskZar > 300) return fail("Maximum total planned open risk R300 exceeded");
  if (Date.now() >= (signal.expiresAt ?? 0) || (x.expiresAt !== undefined && Date.now() >= x.expiresAt)) return fail("Signal expired during broker checks");
  return { ok: true as const, entry, sl, tp, risk, riskSpec, spec, signal };
}