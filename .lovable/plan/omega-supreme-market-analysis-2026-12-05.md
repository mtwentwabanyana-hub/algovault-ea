# Omega Supreme market analysis

Unify the existing AutoTrader Pro analysis into one explainable, credit-free signal summary, preserving the existing trading features and execution safeguards.

## What will change
- Combine closed-candle SMC structure/liquidity/zones, candle-pattern reading, momentum and the existing 1m/5m/15m voting into a pure Omega analysis result.
- Include actual closed-candle price/time, active range location, nearest available zones, timeframe alignment/conflict, and supporting evidence in the signal explanation.
- Add next-candle bullish/bearish/neutral scenario scores only if they are clearly labeled as uncalibrated evidence scores, never probabilities or guaranteed forecasts.
- Keep pending-order planning, backtests, performance records and broker-managed exits on their existing paths; do not invent unavailable market data or performance.
- Add focused pure-function tests and run the AutoTrader Pro test suite and preview checks.

## Technical approach
- Extend the existing pure `pro-signal.ts` flow and add a small pure analysis helper; do not add services, paid AI calls, database changes, or new execution paths.
- Use only available closed candles and existing SMC/momentum/performance reads. Missing inputs remain unavailable; confidence remains a confluence score, not a win probability.
- Keep trade placement, sizing, TP/SL, and app-side trade-closing behavior unchanged.
