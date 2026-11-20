# AlgoVault Omega implementation audit

## Existing system preserved
The mentor portal, robot setup, MT4/MT5 account connections, Android/web entry flows, Trade Log, analysis/paper/live modes, manual execution, order board, SMC tools, TP/SL settings, walk-forward tests, appearance settings and stored records remain in place.

## Broker and data architecture
- Active broker adapter: mtapi.io, despite the historical `metaapi.functions.ts` filename. Market orders, pending orders, modifications, closes and open-order reads use this adapter.
- Market data: Coinbase crypto; Twelve Data when configured; Yahoo fallback. Delayed sources cannot approve live Omega orders. Closed M15/M5/M1 frames must all be current.
- Independent callers include Pro live/manual, the home robot and the scanner relay. Market and pending submissions now share server-side Omega preflight and a durable account/signal reservation ledger.

## Verified implementation versus evidence
- 220 original executable base configurations are preserved. Four executable filter profiles per base add 880 configurations: 1,100 unique executable definitions in total, not 1,100 independently profitable strategies. The inherited book currently has 22 implementation families, not all 27 requested categories.
- Existing contextual candles, structure, liquidity, regime, indicators, M15 TP/SL models and walk-forward logic are reused.
- Shared Omega decisions explain M15 context, M5 structure, M1 closed trigger, regime/stability, BUY/SELL/NO-TRADE evidence, strategy agreement, entry zone, invalidation, protection, reward/risk and expiry.
- No confirmed setup means NO TRADE. Weak grade C, unstable/unknown regimes, pending transitions, stale frames, unclear direction, opposing M5 structure, oversized M1 candles and chasing are rejected.
- Scores are evidence scores, never calibrated win probabilities. Stored backtest results do not grant a profitable/validated label.

## Capital and execution changes
- Default planned-risk budget is R100 including estimated spread, commission and slippage; users may reduce it. Every approved plan is strictly below R120, including all orders in a signal batch.
- Tick value/currency, tick size, contract size, lot rules, currency conversion, costs and margin must be broker verified. Missing values block orders rather than substitute estimates.
- Broker account exposure is read; default maximum is three simultaneous orders/positions, R300 total planned open risk and R300 daily committed planned risk. Matching instrument and conservative correlated asset-group exposure are blocked.
- SL/TP are submitted on the initial order. No naked fill followed by a wider-stop retry. Broker readback checks protection and recalculates fill risk; unexpected protection/risk requests emergency closure and marks uncertain outcomes unconfirmed.
- Durable signal uniqueness/account reservations prevent overlapping callers. Unknown outcomes are not automatically retried or cleared; reconciliation is required.
- Modification cannot remove/widen an existing stop or extend its target. Broker-side SL/TP remain active independently of the screen.
- Admin emergency entry lock affects both traders. Account emergency controls request close-all or cancel-pending and read broker state before confirming success.

## Not claimed complete or validated
The user explicitly chose **keep execution unverified**. No demo/live orders have been placed by this upgrade.

Broker-verified cost/specification fields may not be provided by the configured bridge. Until their real response shapes and currency conversion are demonstrated, live entries correctly remain blocked.

The full 27-family taxonomy, expanded candle taxonomy, calibrated probability modeling, all eight advanced TP/management modes, continuous unattended trailing/partial/reversal exits, complete broker-history reconciliation, detailed portfolio correlation and persistent broker-closed performance attribution are not complete. Existing paper management and walk-forward simulation remain available, but they do not prove live management. No strategy is promoted as demo validated, live tracked or profitable without actual evidence.

Actual losses can exceed planned risk because of gaps, slippage, market closure, rejected protection or execution failure. This is not a guaranteed loss ceiling or profit promise.