import { readCandles, type CandleRead } from "./candles";
import type { Series } from "./indicators";
import { readMomentum, type MomentumRead } from "./momentum";
import type { SmcRead } from "./smc";
import type { Interval, MarketRead, Side } from "./types";

export type OmegaInterval = Extract<Interval, "1m" | "5m" | "15m">;

export interface OmegaFrameInput {
  interval: OmegaInterval;
  series: Series;
  i: number;
  smc: SmcRead;
  market: MarketRead;
}

export interface OmegaFrameRead {
  interval: OmegaInterval;
  price: number;
  closedAt: number;
  structure: SmcRead["bias"];
  event?: { kind: "BOS" | "CHoCH"; side: Side; fresh: boolean };
  momentum: Pick<MomentumRead, "dir" | "strength" | "phase" | "turn" | "noData">;
  candlePatterns: string[];
  candleBias: number;
  regime: MarketRead["regime"];
  trend: MarketRead["trend"];
  volatility: MarketRead["volatility"];
}

export interface OmegaZone {
  interval: OmegaInterval;
  label: string;
  side: Side;
  top: number;
  bottom: number;
  distance: number;
}

export interface OmegaAnalysis {
  signalSide?: Side;
  price: number;
  priceInterval: OmegaInterval;
  closedAt: number;
  range?: { low: number; high: number; position: number };
  alignment: "aligned" | "mixed" | "partial" | "unreadable";
  frames: OmegaFrameRead[];
  zones: OmegaZone[];
  smcEvidence: string[];
  nextCandle: {
    bias: "bullish" | "bearish" | "neutral";
    bullishScore: number;
    bearishScore: number;
    neutralScore: number;
    label: "Uncalibrated evidence scores — not probabilities";
  };
  explanation: string;
}

const INTERVAL_MS: Record<OmegaInterval, number> = { "1m": 60_000, "5m": 300_000, "15m": 900_000 };
const WEIGHT: Record<OmegaInterval, number> = { "1m": 1, "5m": 2, "15m": 2.5 };
const sideWord = (side: Side) => side === "BUY" ? "bullish" : "bearish";
const sideOfSign = (value: number): Side => value >= 0 ? "BUY" : "SELL";
const fmt = (value: number) => Number.isFinite(value) ? Number(value.toPrecision(6)).toString() : "unavailable";
const directionOf = (frame: OmegaFrameRead): Side | undefined => {
  if (frame.structure !== "neutral") return frame.structure === "bullish" ? "BUY" : "SELL";
  if (frame.momentum.dir !== 0 && !frame.momentum.noData) return sideOfSign(frame.momentum.dir);
  if (Math.abs(frame.candleBias) >= 0.2) return sideOfSign(frame.candleBias);
  return undefined;
};

function readFrame(frame: OmegaFrameInput): { report: OmegaFrameRead; smc: SmcRead; candle: CandleRead } | undefined {
  const candle = frame.series.candles[frame.i];
  if (!candle || !Number.isFinite(candle.c) || !Number.isFinite(candle.t) || !Number.isInteger(frame.i)) return undefined;
  const candleRead = readCandles(frame.series, frame.i);
  const momentum = readMomentum(frame.series, frame.i, frame.interval);
  return {
    smc: frame.smc,
    candle: candleRead,
    report: {
      interval: frame.interval,
      price: candle.c,
      closedAt: candle.t + INTERVAL_MS[frame.interval],
      structure: frame.smc.bias,
      ...(frame.smc.event ? { event: { kind: frame.smc.event.kind, side: frame.smc.event.dir, fresh: frame.smc.freshEvent } } : {}),
      momentum: { dir: momentum.dir, strength: momentum.strength, phase: momentum.phase, turn: momentum.turn, noData: momentum.noData },
      candlePatterns: candleRead.patterns.slice().sort((a, b) => b.weight - a.weight).slice(0, 3).map((pattern) => pattern.name),
      candleBias: candleRead.bias,
      regime: frame.market.regime,
      trend: frame.market.trend,
      volatility: frame.market.volatility,
    },
  };
}

function scorePoints(frames: { report: OmegaFrameRead; smc: SmcRead; candle: CandleRead }[]) {
  let bullish = 0;
  let bearish = 0;
  const add = (side: Side, points: number) => { if (side === "BUY") bullish += points; else bearish += points; };
  for (const { report, smc, candle } of frames) {
    const weight = WEIGHT[report.interval];
    if (smc.bias !== "neutral") add(smc.bias === "bullish" ? "BUY" : "SELL", weight);
    if (smc.freshEvent && smc.event) add(smc.event.dir, weight * 0.8);
    if (smc.sweep) add(smc.sweep.side, weight * 0.8);
    if (smc.displacement) add(smc.displacement.dir, weight * Math.min(1, smc.displacement.bodyAtr / 2) * 0.55);
    if (smc.inZone) add(smc.inZone.side, weight * 0.35);
    if (!report.momentum.noData && report.momentum.dir !== 0) {
      add(sideOfSign(report.momentum.dir), weight * (report.momentum.strength / 100) * 0.65);
    }
    if (Math.abs(candle.bias) >= 0.1) add(sideOfSign(candle.bias), weight * Math.abs(candle.bias) * 0.7);
  }
  return { bullish, bearish };
}

function evidenceFor(frames: { report: OmegaFrameRead; smc: SmcRead }[], price: number): string[] {
  const evidence: string[] = [];
  for (const { report, smc } of frames) {
    const tf = report.interval;
    if (smc.event) evidence.push(`${tf} ${smc.event.kind} ${smc.event.dir}${smc.freshEvent ? " (fresh)" : ""}`);
    if (smc.sweep) evidence.push(`${tf} ${smc.sweep.text}`);
    if (smc.displacement) evidence.push(`${tf} ${smc.displacement.bodyAtr}×ATR ${smc.displacement.dir} displacement`);
    if (smc.inZone) evidence.push(`${tf} price inside ${smc.inZone.label}`);
    if (smc.inducement) evidence.push(`${tf} ${smc.inducement.text}`);
    if (smc.equalHighs !== undefined) evidence.push(`${tf} equal highs near ${fmt(smc.equalHighs)}`);
    if (smc.equalLows !== undefined) evidence.push(`${tf} equal lows near ${fmt(smc.equalLows)}`);
    const bsl = smc.bsl.filter((level) => Number.isFinite(level) && level > price).sort((a, b) => a - b)[0];
    const ssl = smc.ssl.filter((level) => Number.isFinite(level) && level < price).sort((a, b) => b - a)[0];
    if (bsl !== undefined) evidence.push(`${tf} nearest buy-side liquidity ${fmt(bsl)}`);
    if (ssl !== undefined) evidence.push(`${tf} nearest sell-side liquidity ${fmt(ssl)}`);
    if (report.candlePatterns.length) evidence.push(`${tf} candle: ${report.candlePatterns.join(", ")}`);
  }
  return [...new Set(evidence)].slice(0, 14);
}

function nearestZones(frames: { report: OmegaFrameRead; smc: SmcRead }[], price: number): OmegaZone[] {
  const found: OmegaZone[] = [];
  for (const { report, smc } of frames) {
    for (const zone of [smc.orderBlock, smc.breaker, smc.fvg, smc.ifvg]) {
      if (!zone || !Number.isFinite(zone.top) || !Number.isFinite(zone.bottom)) continue;
      const top = Math.max(zone.top, zone.bottom);
      const bottom = Math.min(zone.top, zone.bottom);
      const distance = price > top ? price - top : price < bottom ? bottom - price : 0;
      found.push({ interval: report.interval, label: zone.label, side: zone.side, top, bottom, distance });
    }
  }
  return found.sort((a, b) => a.distance - b.distance).slice(0, 4);
}

/**
 * One transparent, closed-candle report shared by AutoTrader Pro and the home robot.
 * Evidence indexes are deliberately not calibrated probabilities and never alter execution.
 */
export function buildOmegaAnalysis(inputs: OmegaFrameInput[], signalSide?: Side): OmegaAnalysis | undefined {
  const reads = inputs
    .filter((frame) => frame.interval === "1m" || frame.interval === "5m" || frame.interval === "15m")
    .map(readFrame)
    .filter((frame): frame is NonNullable<typeof frame> => !!frame)
    .sort((a, b) => ["1m", "5m", "15m"].indexOf(a.report.interval) - ["1m", "5m", "15m"].indexOf(b.report.interval));
  if (!reads.length) return undefined;

  const current = reads.find((frame) => frame.report.interval === "1m")
    ?? reads.find((frame) => frame.report.interval === "5m")
    ?? reads[0];
  if (!current) return undefined;
  const reportFrames = reads.map((frame) => frame.report);
  const frameSides = reportFrames.map(directionOf).filter((side): side is Side => !!side);
  const alignment = frameSides.length < 2 ? "partial"
    : frameSides.every((side) => side === frameSides[0]) ? "aligned"
      : frameSides.some((side) => side === "BUY") && frameSides.some((side) => side === "SELL") ? "mixed" : "partial";
  const rangeFrame = reads.find((frame) => frame.report.interval === "15m");
  const rangeLow = rangeFrame?.smc.rangeLow;
  const rangeHigh = rangeFrame?.smc.rangeHigh;
  const range = rangeLow !== undefined && rangeHigh !== undefined && rangeHigh > rangeLow
    ? { low: rangeLow, high: rangeHigh, position: Math.max(0, Math.min(1, (current.report.price - rangeLow) / (rangeHigh - rangeLow))) }
    : undefined;

  const points = scorePoints(reads);
  const total = points.bullish + points.bearish;
  const gap = Math.abs(points.bullish - points.bearish);
  const bullishScore = Math.min(100, Math.round(points.bullish * 14));
  const bearishScore = Math.min(100, Math.round(points.bearish * 14));
  const neutralScore = total === 0 ? 100 : Math.max(0, Math.round(100 * (1 - gap / (total + 1)) * (1 - Math.min(1, total / 12))));
  const bias = gap < 0.65 ? "neutral" : points.bullish > points.bearish ? "bullish" : "bearish";
  const zones = nearestZones(reads, current.report.price);
  const smcEvidence = evidenceFor(reads, current.report.price);
  const alignmentText = alignment === "aligned" ? "available frames align" : alignment === "mixed" ? "timeframes conflict" : alignment === "partial" ? "partial timeframe evidence" : "unreadable";
  const rangeText = range ? `M15 range ${fmt(range.low)}–${fmt(range.high)}, price at ${Math.round(range.position * 100)}%` : "M15 range unavailable";
  const explanation = `${current.report.interval} latest closed price ${fmt(current.report.price)}; ${alignmentText}; ${rangeText}.`;

  return {
    ...(signalSide ? { signalSide } : {}),
    price: current.report.price,
    priceInterval: current.report.interval,
    closedAt: current.report.closedAt,
    ...(range ? { range } : {}),
    alignment,
    frames: reportFrames,
    zones,
    smcEvidence,
    nextCandle: {
      bias,
      bullishScore,
      bearishScore,
      neutralScore,
      label: "Uncalibrated evidence scores — not probabilities",
    },
    explanation,
  };
}

export function omegaExplanation(analysis: OmegaAnalysis): string {
  const top = analysis.smcEvidence.slice(0, 4);
  const scenarios = `next-candle evidence index BULL ${analysis.nextCandle.bullishScore} / BEAR ${analysis.nextCandle.bearishScore} / NEUTRAL ${analysis.nextCandle.neutralScore} (not probabilities)`;
  return [analysis.explanation, scenarios, top.length ? `SMC/candle evidence: ${top.join("; ")}` : "No distinct SMC or candle pattern confirmed"].join(" · ");
}