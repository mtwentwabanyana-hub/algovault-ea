/** Executable configurations, not independent profitable strategies. Original 220 remain unchanged. */
import { BOOK } from "./strategy-book";
import type { StrategyDef } from "./strategies";

export const GENOME_PROFILES = [
  { key: "tight-location", body: 0.55, maxRange: 1.8, extension: 1.2, buffer: 0.12 },
  { key: "strong-close", body: 0.7, maxRange: 2.2, extension: 1.8, buffer: 0.18 },
  { key: "noise-buffer", body: 0.5, maxRange: 2, extension: 1.5, buffer: 0.25 },
  { key: "orderly-push", body: 0.6, maxRange: 1.5, extension: 1, buffer: 0.3 },
] as const;
export const parentStrategyId = (id: string) => id.split(":omega:")[0] ?? id;
export const OMEGA_GENOME: StrategyDef[] = BOOK.flatMap((base) => GENOME_PROFILES.map((profile) => {
  const id = `${base.id}:omega:${profile.key}`;
  return {
    ...base, id, name: `${base.name} · ${profile.key}`,
    description: `${base.description}; closed body ≥ ${profile.body * 100}%, candle ≤ ${profile.maxRange} ATR, extension ≤ ${profile.extension} ATR, structural buffer ${profile.buffer} ATR`,
    defaults: { ...base.defaults, buf: profile.buffer, maxExt: profile.extension },
    evaluate(s, i, p, market, ctx) {
      const c = s.candles[i], a = s.atr[i];
      if (!c || i < 60 || !Number.isFinite(a) || a <= 0) return { blockers: ["Insufficient closed history for genome configuration"] };
      const range = c.h - c.l;
      if (!(range > 0) || Math.abs(c.c - c.o) / range < profile.body) return { blockers: ["Genome requires a stronger closed candle body"] };
      if (range / a > profile.maxRange) return { blockers: ["Genome rejects late entries on oversized candles"] };
      if (!ctx.sessionOk) return { blockers: ["Genome outside permitted session"] };
      const out = base.evaluate(s, i, { ...p, buf: profile.buffer, maxExt: profile.extension }, market, ctx);
      if (!out.candidate) return out;
      return { ...out, candidate: { ...out.candidate, strategy: id, confirmations: [...out.candidate.confirmations, `Genome ${profile.key}: body, volatility, location and stop-buffer checks passed`] } };
    },
  };
}));
export const EXECUTABLE_CONFIGURATIONS = [...BOOK, ...OMEGA_GENOME];